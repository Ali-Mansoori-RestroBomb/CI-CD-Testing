"""Dead Hour Offers — detect slow IST slots, generate offer params, create via Node internal API."""

from __future__ import annotations

import json
import re
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import httpx
import structlog
from anthropic import AsyncAnthropic
from bson import ObjectId

from src.config.database import get_mongo_client
from src.config.settings import settings

log = structlog.get_logger()

IST = ZoneInfo("Asia/Kolkata")

DEFAULT_THRESHOLD = 3
OFFER_DURATION_MINUTES = 90
COOLDOWN_HOURS = 3
HISTORY_DAYS = 98  # ~14 occurrences per weekday
SLOW_ITEMS_DAYS = 7
def _get_db():
    client = get_mongo_client()
    if client is None:
        return None
    return client.get_default_database()


def _parse_rid(restaurant_id: str) -> ObjectId | None:
    try:
        return ObjectId(restaurant_id) if len(restaurant_id) == 24 else None
    except Exception:
        return None


def _internal_headers() -> dict[str, str]:
    return {
        "Content-Type": "application/json",
        "X-Brain-Secret": settings.node_internal_secret,
    }


def _mongo_dow_from_ist(now_ist: datetime) -> int:
    """Mongo $dayOfWeek with Asia/Kolkata: Sunday=1 .. Saturday=7."""
    iso = now_ist.isoweekday()  # Monday=1 .. Sunday=7
    return (iso % 7) + 1


async def _is_dead_hour(rid: ObjectId, threshold: int) -> bool:
    """True if avg completed orders in this IST weekday+hour over HISTORY_DAYS is <= threshold."""
    db = _get_db()
    if db is None:
        return False

    now_utc_naive = datetime.now(timezone.utc).replace(tzinfo=None)
    since = now_utc_naive - timedelta(days=HISTORY_DAYS)
    now_ist = datetime.now(IST)
    target_hour = now_ist.hour
    target_dow = _mongo_dow_from_ist(now_ist)

    pipeline = [
        {
            "$match": {
                "restaurantId": rid,
                "status": {"$in": ["served", "delivered"]},
                "createdAt": {"$gte": since},
                "internal.isInternal": {"$ne": True},
            }
        },
        {
            "$addFields": {
                "hour_ist": {"$hour": {"date": "$createdAt", "timezone": "Asia/Kolkata"}},
                "dow_ist": {"$dayOfWeek": {"date": "$createdAt", "timezone": "Asia/Kolkata"}},
            }
        },
        {"$match": {"hour_ist": target_hour, "dow_ist": target_dow}},
        {"$count": "total"},
    ]
    coll = db["orders"]
    result = await coll.aggregate(pipeline).to_list(length=1)
    total = int(result[0]["total"]) if result else 0
    occurrences = HISTORY_DAYS // 7
    avg = total / max(occurrences, 1)
    return avg <= threshold


async def _recent_dead_hour_offer_exists(rid: ObjectId) -> bool:
    db = _get_db()
    if db is None:
        return False
    cutoff = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(hours=COOLDOWN_HOURS)
    found = await db["offers"].find_one(
        {
            "restaurantId": rid,
            "autoSource": "dead_hour",
            "createdAt": {"$gte": cutoff},
        },
        {"_id": 1},
    )
    return found is not None


async def _get_slow_items(restaurant_id: str, rid: ObjectId) -> list[dict]:
    db = _get_db()
    if db is None:
        return []
    since = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=SLOW_ITEMS_DAYS)
    pipeline = [
        {
            "$match": {
                "restaurantId": rid,
                "status": {"$in": ["served", "delivered"]},
                "createdAt": {"$gte": since},
                "internal.isInternal": {"$ne": True},
            }
        },
        {"$unwind": "$items"},
        {
            "$group": {
                "_id": "$items.menuItemId",
                "name": {"$first": "$items.name"},
                "qty": {"$sum": "$items.quantity"},
                "avg_price": {"$avg": "$items.price"},
            }
        },
        {"$sort": {"qty": 1}},
        {"$limit": 10},
    ]
    coll = db["orders"]
    items = await coll.aggregate(pipeline).to_list(length=10)
    out = []
    for d in items:
        oid = d.get("_id")
        if oid is None:
            continue
        out.append(
            {
                "id": str(oid),
                "name": d.get("name") or "",
                "avg_price": round(float(d.get("avg_price") or 0), 2),
            }
        )
    return out


async def _generate_offer_params(restaurant_name: str, slow_items: list[dict]) -> dict:
    if not settings.anthropic_api_key or not slow_items:
        return {
            "label": f"Dead Hour Special — {OFFER_DURATION_MINUTES} mins only!",
            "type": "percentage",
            "value": 20,
            "item_ids": [],
            "whatsapp_message": "",
            "reason": "auto_fallback",
        }

    item_list = "\n".join(f"- {d['name']} (avg ₹{d['avg_price']})" for d in slow_items[:5])
    prompt = f"""Restaurant: {restaurant_name}
Slow-selling items right now:
{item_list}

It's a quiet hour. Generate a time-limited offer to drive orders in the next {OFFER_DURATION_MINUTES} minutes.
Output JSON only (no markdown):
{{"label": "...", "type": "percentage|fixed", "value": <number>, "item_names": ["..."], "whatsapp_message": "..."}}

Rules: value between 15-30 for percentage, 20-50 for fixed. Label max 40 chars. WhatsApp message max 100 chars."""

    try:
        client = AsyncAnthropic(api_key=settings.anthropic_api_key)
        resp = await client.messages.create(
            model=settings.primary_model,
            max_tokens=200,
            messages=[{"role": "user", "content": prompt}],
        )
        raw = "".join(b.text for b in resp.content if hasattr(b, "text"))
        raw = raw.strip()
        if raw.startswith("```"):
            raw = re.sub(r"^```(?:json)?\s*", "", raw)
            raw = re.sub(r"\s*```$", "", raw)
        parsed = json.loads(raw)
        name_set = set(parsed.get("item_names") or [])
        item_ids = [d["id"] for d in slow_items if d["name"] in name_set]
        otype = parsed.get("type", "percentage")
        if otype not in ("percentage", "fixed"):
            otype = "percentage"
        val = int(parsed.get("value", 20))
        if otype == "percentage":
            val = max(15, min(30, val))
        else:
            val = max(20, min(50, val))
        label = str(parsed.get("label", "Dead Hour Special!"))[:40]
        return {
            "label": label,
            "type": otype,
            "value": val,
            "item_ids": item_ids,
            "whatsapp_message": str(parsed.get("whatsapp_message", ""))[:100],
            "reason": "dead_hour",
        }
    except Exception as e:
        log.warning("dead_hour_llm_error", error=str(e))
        return {
            "label": "Quiet Hour Special!",
            "type": "percentage",
            "value": 20,
            "item_ids": [],
            "whatsapp_message": "",
            "reason": "dead_hour",
        }


async def _call_node_create_offer(restaurant_id: str, offer_params: dict) -> bool:
    if not settings.node_internal_secret or not settings.node_internal_url:
        log.warning("dead_hour_no_node_config")
        return False
    base = settings.node_internal_url.rstrip("/")
    url = f"{base}/api/v1/internal/restaurants/{restaurant_id}/offers/auto-create"
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(
                url,
                json={"offer": offer_params, "duration_minutes": OFFER_DURATION_MINUTES},
                headers=_internal_headers(),
            )
            if resp.status_code != 200:
                log.warning(
                    "dead_hour_node_non_200",
                    status=resp.status_code,
                    body=resp.text[:300],
                )
            return resp.status_code == 200
    except Exception as e:
        log.warning("dead_hour_node_call_failed", error=str(e))
        return False


async def check_and_fire(restaurant_id: str) -> dict:
    """Detect dead hour (IST), build offer, POST Node internal. Returns fired/reason/offer."""
    rid = _parse_rid(restaurant_id)
    if rid is None:
        return {"fired": False, "offer": None, "reason": "invalid_restaurant_id"}

    now_ist = datetime.now(IST)
    ist_hour = now_ist.hour
    if ist_hour < 10 or ist_hour >= 23:
        return {"fired": False, "offer": None, "reason": "outside_operating_hours"}

    db = _get_db()
    if db is None:
        return {"fired": False, "offer": None, "reason": "mongodb_unavailable"}

    threshold = DEFAULT_THRESHOLD
    r = await db["restaurants"].find_one({"_id": rid}, {"name": 1, "settings": 1})
    if not r:
        return {"fired": False, "offer": None, "reason": "restaurant_not_found"}
    settings_doc = r.get("settings") or {}
    if isinstance(settings_doc.get("deadHourThreshold"), (int, float)):
        threshold = max(0, int(settings_doc["deadHourThreshold"]))

    restaurant_name = r.get("name") or "Your Restaurant"

    if await _recent_dead_hour_offer_exists(rid):
        return {"fired": False, "offer": None, "reason": "cooldown"}

    if not await _is_dead_hour(rid, threshold):
        return {"fired": False, "offer": None, "reason": "not_dead_hour"}

    slow_items = await _get_slow_items(restaurant_id, rid)
    offer_params = await _generate_offer_params(restaurant_name, slow_items)
    fired = await _call_node_create_offer(restaurant_id, offer_params)

    return {
        "fired": fired,
        "offer": offer_params if fired else None,
        "reason": "dead_hour_fired" if fired else "node_create_failed",
    }
