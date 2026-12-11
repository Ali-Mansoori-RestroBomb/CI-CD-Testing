"""Inventory alerts — low stock + near-expiry; persist to Supabase inventory_alerts."""

from __future__ import annotations

import asyncio
import json
from datetime import datetime, timedelta, timezone

import structlog
from anthropic import AsyncAnthropic
from bson import ObjectId

from src.config.database import get_mongo_client
from src.config.settings import settings
from src.orchestrator.inventory_source import inventory_source
from src.services.supabase_client import get_connection

log = structlog.get_logger()

EXPIRY_WARNING_DAYS = 3
LOW_STOCK_MULTIPLIER = 1.5
MAX_LLM_ACTIONS = 5  # LLM calls per refresh; remainder use deterministic copy


def _get_db():
    client = get_mongo_client()
    if client is None:
        return None
    return client.get_default_database()


def _parse_rid(restaurant_id: str):
    try:
        return ObjectId(restaurant_id) if len(restaurant_id) == 24 else restaurant_id
    except Exception:
        return None


def _utc_now_naive() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


async def _query_low_stock(restaurant_id: str) -> list[dict]:
    db = _get_db()
    if db is None:
        return []
    rid = _parse_rid(restaurant_id)
    if rid is None:
        return []
    src = await inventory_source(db, restaurant_id)
    coll = db[src["ingredients"]]
    cursor = coll.find(
        {
            "restaurantId": rid,
            "isActive": {"$ne": False},
            src["par"]: {"$exists": True, "$gt": 0},
            "$expr": {
                "$lt": [
                    f"${src['stock']}",
                    {"$multiply": [f"${src['par']}", LOW_STOCK_MULTIPLIER]},
                ]
            },
        },
        {"name": 1, src["stock"]: 1, src["par"]: 1, "unit": 1, src["cost"]: 1},
    )
    items = await cursor.to_list(length=100)
    out = []
    for i in items:
        cur = float(i.get(src["stock"]) or 0)
        sev = "critical" if cur <= 0 else "warning"
        out.append(
            {
                "id": str(i["_id"]),
                "name": i.get("name") or "Item",
                "current_stock": cur,
                "minimum_stock": float(i.get(src["par"]) or 0),
                "unit": i.get("unit", "unit"),
                "cost_per_unit": float(i.get(src["cost"]) or 0),
                "alert_type": "low_stock",
                "severity": sev,
            }
        )
    return out


def _expiry_to_naive_utc(expiry) -> datetime | None:
    if expiry is None:
        return None
    if isinstance(expiry, datetime):
        if expiry.tzinfo:
            return expiry.astimezone(timezone.utc).replace(tzinfo=None)
        return expiry
    return None


async def _query_expiring(restaurant_id: str) -> list[dict]:
    db = _get_db()
    if db is None:
        return []
    rid = _parse_rid(restaurant_id)
    if rid is None:
        return []
    now = _utc_now_naive()
    expiry_cutoff = now + timedelta(days=EXPIRY_WARNING_DAYS)

    src = await inventory_source(db, restaurant_id)
    coll = db[src["ingredients"]]
    cursor = coll.find(
        {
            "restaurantId": rid,
            "isActive": {"$ne": False},
            "expiryDate": {"$exists": True, "$ne": None, "$lte": expiry_cutoff},
        },
        {"name": 1, "expiryDate": 1, src["stock"]: 1, "unit": 1, src["cost"]: 1},
    )
    items = await cursor.to_list(length=100)
    out = []
    for i in items:
        raw_exp = i.get("expiryDate")
        exp = _expiry_to_naive_utc(raw_exp)
        if not exp:
            continue
        days_left = (exp - now).days
        if days_left <= 1:
            sev = "critical"
        else:
            sev = "warning"
        out.append(
            {
                "id": str(i["_id"]),
                "name": i.get("name") or "Item",
                "expiry_date": exp.isoformat() if exp else None,
                "days_until_expiry": max(0, days_left),
                "current_stock": float(i.get(src["stock"]) or 0),
                "unit": i.get("unit", "unit"),
                "cost_per_unit": float(i.get(src["cost"]) or 0),
                "alert_type": "expiring",
                "severity": sev,
            }
        )
    return out


def _fallback_action(alert: dict) -> str:
    if alert["alert_type"] == "expiring":
        return (
            f"Use {alert['name']} before it expires"
            + (
                f" ({alert.get('days_until_expiry', '?')} days)."
                if alert.get("days_until_expiry") is not None
                else "."
            )
        )
    return f"Reorder {alert['name']} — only {alert['current_stock']} {alert['unit']} left."


async def _generate_action(alert: dict, restaurant_name: str) -> str:
    fallback = _fallback_action(alert)

    if not settings.anthropic_api_key:
        return fallback

    if alert["alert_type"] == "expiring":
        prompt = (
            f"{alert['name']} expires in {alert.get('days_until_expiry', '?')} days at {restaurant_name}. "
            "One specific action (max 12 words), no punctuation at end:"
        )
    else:
        prompt = (
            f"{alert['name']} stock is low ({alert['current_stock']} {alert['unit']} left) at {restaurant_name}. "
            "One specific action (max 12 words), no punctuation at end:"
        )

    try:
        client = AsyncAnthropic(api_key=settings.anthropic_api_key)
        resp = await client.messages.create(
            model=settings.primary_model,
            max_tokens=60,
            messages=[{"role": "user", "content": prompt}],
        )
        text = "".join(b.text for b in resp.content if hasattr(b, "text")).strip()
        return text or fallback
    except Exception as e:
        log.warning("inventory_alert_llm_error", error=str(e))
        return fallback


async def _persist_alerts(restaurant_id: str, alerts: list[dict]) -> None:
    try:
        async with get_connection() as conn:
            if conn is None:
                return
            async with conn.cursor() as cur:
                await cur.execute(
                    "DELETE FROM inventory_alerts WHERE restaurant_id = %s AND status = 'pending'",
                    (restaurant_id,),
                )
                for a in alerts:
                    details = {
                        k: v
                        for k, v in a.items()
                        if k not in ("action", "name", "alert_type", "severity", "id")
                    }
                    await cur.execute(
                        """
                        INSERT INTO inventory_alerts (
                            restaurant_id, ingredient_name, mongo_ingredient_id,
                            alert_type, severity, details, suggested_action, status
                        )
                        VALUES (%s, %s, %s, %s::alert_type, %s::alert_severity, %s::jsonb, %s, 'pending')
                        """,
                        (
                            restaurant_id,
                            a.get("name") or "Item",
                            a.get("id") or "",
                            a["alert_type"],
                            a["severity"],
                            json.dumps(details),
                            (a.get("action") or "")[:500],
                        ),
                    )
    except Exception as e:
        log.warning("persist_inventory_alerts_failed", error=str(e))


async def compute_inventory_alerts(restaurant_id: str, *, generate_actions: bool = True) -> dict:
    """
    Load low-stock + expiring ingredients, optionally LLM actions. Does not write to Postgres.
    """
    db = _get_db()
    restaurant_name = "your restaurant"
    if db is not None:
        r = await db["restaurants"].find_one({"_id": _parse_rid(restaurant_id)}, {"name": 1})
        if r:
            restaurant_name = r.get("name") or restaurant_name

    low_stock = await _query_low_stock(restaurant_id)
    expiring = await _query_expiring(restaurant_id)
    all_raw = expiring + low_stock

    # LLM actions for the head of the list run CONCURRENTLY (bounded) — the
    # sequential awaits here used to cost ~1s × N alerts per request.
    all_alerts = [{**a} for a in all_raw]
    if generate_actions:
        sem = asyncio.Semaphore(5)

        async def _one(entry: dict) -> str:
            async with sem:
                return await _generate_action(entry, restaurant_name)

        head = all_alerts[:MAX_LLM_ACTIONS]
        actions = await asyncio.gather(*[_one(e) for e in head], return_exceptions=True)
        for entry, action in zip(head, actions):
            entry["action"] = action if isinstance(action, str) else _fallback_action(entry)
        for entry in all_alerts[MAX_LLM_ACTIONS:]:
            entry["action"] = _fallback_action(entry)
    else:
        for entry in all_alerts:
            entry["action"] = ""

    severity_rank = {"critical": 2, "warning": 1, "info": 0}

    def sort_key(x):
        return (-severity_rank.get(x.get("severity"), 0), x.get("name") or "")

    all_alerts.sort(key=sort_key)

    critical_ct = sum(1 for a in all_alerts if a.get("severity") == "critical")

    api_alerts = [
        {
            "name": a["name"],
            "action": a.get("action") or "",
            "alert_type": a["alert_type"],
            "severity": a["severity"],
            "id": a.get("id"),
            "days_until_expiry": a.get("days_until_expiry"),
            "current_stock": a.get("current_stock"),
            "unit": a.get("unit"),
        }
        for a in all_alerts
    ]

    return {
        "total": len(all_alerts),
        "critical": critical_ct,
        "expiring": [x for x in api_alerts if x["alert_type"] == "expiring"],
        "low_stock": [x for x in api_alerts if x["alert_type"] == "low_stock"],
        "all_alerts": api_alerts,
        "_internal_for_persist": all_alerts,
    }


async def get_inventory_alerts(restaurant_id: str, *, persist: bool = True) -> dict:
    """Compute alerts; optionally replace pending rows in Supabase."""
    result = await compute_inventory_alerts(restaurant_id, generate_actions=True)
    internal = result.pop("_internal_for_persist", [])
    if persist:
        if internal:
            await _persist_alerts(restaurant_id, internal)
        else:
            try:
                async with get_connection() as conn:
                    if conn is not None:
                        async with conn.cursor() as cur:
                            await cur.execute(
                                "DELETE FROM inventory_alerts WHERE restaurant_id = %s AND status = 'pending'",
                                (restaurant_id,),
                            )
            except Exception as e:
                log.warning("clear_inventory_alerts_failed", error=str(e))
    return result


def format_inventory_warnings_for_pulse(inv_result: dict) -> list[str]:
    lines: list[str] = []
    for a in (inv_result.get("all_alerts") or [])[:3]:
        name = a.get("name") or "Item"
        action = (a.get("action") or "").strip()
        if a.get("alert_type") == "expiring":
            d = a.get("days_until_expiry")
            suffix = f"expires in {d} days" if d is not None else "expiring soon"
            line = f"{name}: {suffix}"
        else:
            line = f"{name}: low stock"
        if action:
            line = f"{line} — {action}"
        lines.append(line)
    return lines
