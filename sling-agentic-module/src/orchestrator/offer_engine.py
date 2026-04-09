"""Unified offer suggestions — expiring stock, slow-selling items, and dead hours."""

from __future__ import annotations

import json
import re
from datetime import datetime, timedelta, timezone

import structlog
from anthropic import AsyncAnthropic
from bson import ObjectId

from src.config.database import get_mongo_client
from src.config.settings import settings

log = structlog.get_logger()


def _get_db():
    client = get_mongo_client()
    return client.get_default_database() if client else None


def _parse_rid(r):
    try:
        return ObjectId(r) if len(str(r)) == 24 else r
    except Exception:
        return r


def _naive_utc():
    return datetime.now(timezone.utc).replace(tzinfo=None)


async def _check_expiring_stock_trigger(restaurant_id: str) -> list[dict]:
    """Menu items linked to ingredients expiring within 3 days.
    Falls back to matching ingredient names against menu item names if no recipes exist."""
    db = _get_db()
    if db is None:
        return []
    rid = _parse_rid(restaurant_id)
    cutoff = _naive_utc() + timedelta(days=3)

    ing_coll = db["ingredients"]
    expiring = await ing_coll.find(
        {
            "restaurantId": rid,
            "expiryDate": {"$exists": True, "$ne": None, "$lte": cutoff},
        },
        {"_id": 1, "name": 1},
    ).to_list(length=40)

    if not expiring:
        return []

    # Try recipe-based linking first
    exp_ids = [i["_id"] for i in expiring]
    recipe_coll = db["recipes"]
    recipes = await recipe_coll.find(
        {"restaurantId": rid, "ingredients.ingredientId": {"$in": exp_ids}},
        {"menuItemId": 1},
    ).to_list(length=80)

    menu_item_ids = list({r["menuItemId"] for r in recipes if r.get("menuItemId")})
    menu_coll = db["menuitems"]

    if menu_item_ids:
        items = await menu_coll.find(
            {"_id": {"$in": menu_item_ids}, "isAvailable": {"$ne": False}},
            {"name": 1, "price": 1},
        ).to_list(length=30)
        return [
            {"id": str(i["_id"]), "name": i.get("name") or "", "price": float(i.get("price") or 0)}
            for i in items
        ]

    # Fallback: fuzzy match ingredient names against menu item names
    exp_names = [i.get("name", "").lower().split()[0] for i in expiring if i.get("name")]
    exp_names = [n for n in exp_names if len(n) >= 3]
    if not exp_names:
        # No recipe links and no usable names — return ingredients directly as suggestions
        return [
            {"id": str(i["_id"]), "name": i.get("name") or "", "price": 0}
            for i in expiring[:5]
        ]
    regex_pattern = "|".join(re.escape(n) for n in exp_names[:10])
    items = await menu_coll.find(
        {
            "restaurantId": rid,
            "isAvailable": {"$ne": False},
            "name": {"$regex": regex_pattern, "$options": "i"},
        },
        {"name": 1, "price": 1},
    ).to_list(length=20)

    if items:
        return [
            {"id": str(i["_id"]), "name": i.get("name") or "", "price": float(i.get("price") or 0)}
            for i in items[:8]
        ]

    # Last resort: return the expiring ingredients themselves
    return [
        {"id": str(i["_id"]), "name": i.get("name") or "", "price": 0}
        for i in expiring[:5]
    ]


async def _check_slow_items_trigger(restaurant_id: str) -> list[dict]:
    """Items with low volume this week but decent volume over last 30 days."""
    db = _get_db()
    if db is None:
        return []
    rid = _parse_rid(restaurant_id)
    week_ago = _naive_utc() - timedelta(days=7)
    month_ago = _naive_utc() - timedelta(days=30)

    pipeline_week = [
        {
            "$match": {
                "restaurantId": rid,
                "status": {"$in": ["served", "delivered"]},
                "createdAt": {"$gte": week_ago},
            }
        },
        {"$unwind": "$items"},
        {
            "$group": {
                "_id": "$items.menuItemId",
                "name": {"$first": "$items.name"},
                "week_qty": {"$sum": "$items.quantity"},
            }
        },
        {"$match": {"week_qty": {"$lt": 3}}},
    ]
    pipeline_month = [
        {
            "$match": {
                "restaurantId": rid,
                "status": {"$in": ["served", "delivered"]},
                "createdAt": {"$gte": month_ago},
            }
        },
        {"$unwind": "$items"},
        {"$group": {"_id": "$items.menuItemId", "month_qty": {"$sum": "$items.quantity"}}},
        {"$match": {"month_qty": {"$gte": 5}}},
    ]
    coll = db["orders"]
    week_results = await coll.aggregate(pipeline_week).to_list(length=80)
    month_results = await coll.aggregate(pipeline_month).to_list(length=80)

    week_ids = {str(r["_id"]) for r in week_results if r.get("_id") is not None}
    month_ids = {str(r["_id"]) for r in month_results if r.get("_id") is not None}
    slow_ids = week_ids & month_ids

    slow_week = {str(r["_id"]): r for r in week_results if r.get("_id") is not None}
    out = []
    for iid in slow_ids:
        row = slow_week.get(iid)
        if not row:
            continue
        out.append(
            {
                "id": iid,
                "name": row.get("name") or "",
                "week_qty": int(row.get("week_qty") or 0),
            }
        )
    return out[:8]


async def _check_dead_hours_trigger(restaurant_id: str) -> list[dict]:
    """Detect low-traffic hours and suggest popular items to push during those slots."""
    db = _get_db()
    if db is None:
        return []
    rid = _parse_rid(restaurant_id)
    week_ago = _naive_utc() - timedelta(days=7)

    # Aggregate order counts by hour over last 7 days
    pipeline = [
        {
            "$match": {
                "restaurantId": rid,
                "status": {"$in": ["served", "delivered"]},
                "createdAt": {"$gte": week_ago},
            }
        },
        {
            "$group": {
                "_id": {"$hour": "$createdAt"},
                "count": {"$sum": 1},
            }
        },
        {"$sort": {"count": 1}},
    ]
    coll = db["orders"]
    hourly = await coll.aggregate(pipeline).to_list(length=24)
    if len(hourly) < 3:
        return []

    avg_count = sum(h["count"] for h in hourly) / len(hourly)
    dead_hours = [h for h in hourly if h["count"] < avg_count * 0.5]
    if not dead_hours:
        return []

    dead_hour_labels = [f"{h['_id']}:00-{h['_id']+1}:00" for h in dead_hours[:3]]

    # Get popular items to push during dead hours
    pop_pipeline = [
        {
            "$match": {
                "restaurantId": rid,
                "status": {"$in": ["served", "delivered"]},
                "createdAt": {"$gte": week_ago},
            }
        },
        {"$unwind": "$items"},
        {
            "$group": {
                "_id": "$items.menuItemId",
                "name": {"$first": "$items.name"},
                "qty": {"$sum": "$items.quantity"},
            }
        },
        {"$sort": {"qty": -1}},
        {"$limit": 5},
    ]
    popular = await coll.aggregate(pop_pipeline).to_list(length=5)
    if not popular:
        return []

    return [
        {
            "id": str(p["_id"]),
            "name": p.get("name") or "",
            "dead_hours": dead_hour_labels,
        }
        for p in popular[:3]
    ]


def _fallback_params(trigger: str, items: list[dict]) -> dict:
    discount = 22 if trigger == "expiring_stock" else 15 if trigger == "dead_hours" else 18
    duration = 480 if trigger != "dead_hours" else 180
    ids = [i["id"] for i in items[:3]]
    return {
        "label": "Limited-time special"[:40],
        "type": "percentage",
        "value": discount,
        "item_ids": ids,
        "trigger": trigger,
        "duration_minutes": duration,
    }


async def _generate_offer_params(
    trigger: str,
    items: list[dict],
    restaurant_name: str,
) -> dict:
    if not items:
        return {}

    if not settings.anthropic_api_key:
        return _fallback_params(trigger, items)

    item_list = "\n".join(f"- {i.get('name', '')}" for i in items[:5])
    trigger_context = {
        "expiring_stock": "ingredients for these dishes expire within a few days; move stock",
        "slow_items": "these dishes sold well last month but are slow this week",
        "dead_hours": "these popular items should be promoted during low-traffic hours to drive footfall",
    }.get(trigger, "")

    prompt = f"""Restaurant: {restaurant_name}
Situation: {trigger_context}
Items to promote:
{item_list}

Create one time-limited discount offer. Output JSON only (no markdown fences):
{{"label": "...", "type": "percentage"|"fixed", "value": <number>, "duration_hours": <1-8>, "whatsapp_teaser": "..."}}

Rules: label max 40 chars. If type is percentage, value 15-30. If fixed, value 20-60 (rupees off). whatsapp_teaser max 80 chars."""

    try:
        client_h = AsyncAnthropic(api_key=settings.anthropic_api_key)
        resp = await client_h.messages.create(
            model=settings.primary_model,
            max_tokens=220,
            messages=[{"role": "user", "content": prompt}],
        )
        raw = "".join(b.text for b in resp.content if hasattr(b, "text"))
        raw = raw.strip()
        if raw.startswith("```"):
            raw = re.sub(r"^```(?:json)?\s*", "", raw)
            raw = re.sub(r"\s*```$", "", raw)
        parsed = json.loads(raw)
        otype = parsed.get("type", "percentage")
        if otype not in ("percentage", "fixed"):
            otype = "percentage"
        val = int(parsed.get("value", 20))
        if otype == "percentage":
            val = max(15, min(30, val))
        else:
            val = max(20, min(60, val))
        hours = int(parsed.get("duration_hours", 4))
        hours = max(1, min(8, hours))
        label = str(parsed.get("label", "Special offer"))[:40]
        return {
            "label": label,
            "type": otype,
            "value": val,
            "item_ids": [i["id"] for i in items[:3]],
            "trigger": trigger,
            "duration_minutes": hours * 60,
            "whatsapp_teaser": str(parsed.get("whatsapp_teaser", ""))[:80],
        }
    except Exception as e:
        log.warning("offer_engine_llm_error", error=str(e))
        return _fallback_params(trigger, items)


async def generate_offer_suggestions(restaurant_id: str) -> list[dict]:
    """Return suggestion dicts for dashboard (not persisted)."""
    db = _get_db()
    restaurant_name = "your restaurant"
    if db is not None:
        r = await db["restaurants"].find_one({"_id": _parse_rid(restaurant_id)}, {"name": 1})
        if r:
            restaurant_name = r.get("name") or restaurant_name

    suggestions: list[dict] = []

    expiring_items = await _check_expiring_stock_trigger(restaurant_id)
    if expiring_items:
        params = await _generate_offer_params("expiring_stock", expiring_items, restaurant_name)
        if params:
            suggestions.append(
                {
                    **params,
                    "trigger_label": "Expiring stock",
                    "urgency": "high",
                }
            )

    slow_items = await _check_slow_items_trigger(restaurant_id)
    if slow_items:
        params = await _generate_offer_params("slow_items", slow_items, restaurant_name)
        if params:
            suggestions.append(
                {
                    **params,
                    "trigger_label": "Slow items",
                    "urgency": "medium",
                }
            )

    dead_hour_items = await _check_dead_hours_trigger(restaurant_id)
    if dead_hour_items:
        dead_hours_label = ", ".join(dead_hour_items[0].get("dead_hours", [])[:3])
        params = await _generate_offer_params("dead_hours", dead_hour_items, restaurant_name)
        if params:
            params["description"] = f"Low traffic hours: {dead_hours_label}" if dead_hours_label else None
            suggestions.append(
                {
                    **params,
                    "trigger_label": "Dead hours",
                    "urgency": "low",
                }
            )

    return suggestions
