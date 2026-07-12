"""Prep Quantity Predictor — forecast per-dish demand by time slot for today."""

from __future__ import annotations

import json
from collections import defaultdict
from datetime import date, datetime, timedelta
from math import ceil

import structlog

from src.orchestrator.tz_util import get_business_tz
from bson import ObjectId

from src.config.database import get_mongo_client
from src.services.supabase_client import get_connection

log = structlog.get_logger()

LOOKBACK_WEEKS = 4
PREP_BUFFER_PCT = 15
TIME_SLOTS = [
    ("Breakfast", 7, 11),
    ("Lunch", 11, 15),
    ("Evening", 15, 18),
    ("Dinner", 18, 22),
    ("Late Night", 22, 24),
]


def _get_db():
    client = get_mongo_client()
    return client.get_default_database() if client else None


def _parse_rid(r):
    try:
        return ObjectId(r) if len(str(r)) == 24 else r
    except Exception:
        return r


def _get_slot(hour: int) -> str:
    for name, start, end in TIME_SLOTS:
        if start <= hour < end:
            return name
    return "Other"


async def _get_historical_orders(restaurant_id: str, weekday: int) -> list[dict]:
    """
    Orders from the last LOOKBACK_WEEKS weeks on the same weekday.
    weekday: 0=Monday ... 6=Sunday (Python).
    Weekday match and hour bucket are computed in the outlet's timezone.
    """
    db = _get_db()
    if db is None:
        return []
    rid = _parse_rid(restaurant_id)
    tz = await get_business_tz(db, restaurant_id)
    since = datetime.utcnow() - timedelta(weeks=LOOKBACK_WEEKS)

    # MongoDB $dayOfWeek: 1=Sunday ... 7=Saturday
    mongo_dow = (weekday + 2) % 7 + 1

    pipeline = [
        {
            "$match": {
                "restaurantId": rid,
                "status": {"$in": ["served", "delivered"]},
                "createdAt": {"$gte": since},
                "internal.isInternal": {"$ne": True},
                "$expr": {"$eq": [{"$dayOfWeek": {"date": "$createdAt", "timezone": tz}}, mongo_dow]},
            }
        },
        {"$unwind": "$items"},
        {
            "$project": {
                "name": "$items.name",
                "menuItemId": "$items.menuItemId",
                "qty": "$items.quantity",
                "hour": {"$hour": {"date": "$createdAt", "timezone": tz}},
                # Business date — predictions are per-DAY totals, not per order line.
                "day": {"$dateToString": {"format": "%Y-%m-%d", "date": "$createdAt", "timezone": tz}},
            }
        },
    ]
    coll = db["orders"]
    return await coll.aggregate(pipeline).to_list(length=5000)


def _build_predictions(orders: list[dict]) -> dict:
    """Forecast per-dish demand per slot as an average of DAILY TOTALS.

    Regression guard: averaging items.quantity across order LINES predicts the
    typical line size (~1-2) regardless of daily volume — a dish selling 40/day
    in qty-1 lines read 'Make 2'. So: sum per business day, then average across
    the days the store actually traded in that slot (an item that sold on 1 of
    3 active days averages over all 3 — rare items must not look like daily
    staples).
    """
    # slot → item → {name, per-day totals}; slot → set of active business days.
    slot_item: dict[str, dict[str, dict]] = defaultdict(
        lambda: defaultdict(lambda: {"name": "", "by_day": defaultdict(int)})
    )
    slot_days: dict[str, set] = defaultdict(set)

    for o in orders:
        hour = int(o.get("hour") or 0) % 24
        slot = _get_slot(hour)
        iid = str(o.get("menuItemId") or o.get("name") or "unknown")
        name = o.get("name") or "Unknown"
        qty = int(o.get("qty") or 1)
        day = str(o.get("day") or "")
        slot_item[slot][iid]["name"] = name
        slot_item[slot][iid]["by_day"][day] += qty
        slot_days[slot].add(day)

    predictions: dict[str, list] = {}
    for slot_name, _, _ in TIME_SLOTS:
        items = slot_item.get(slot_name, {})
        active_days = max(1, len(slot_days.get(slot_name, set())))
        slot_preds = []
        for iid, data in items.items():
            by_day = data["by_day"]
            if not by_day:
                continue
            total = sum(by_day.values())
            avg = total / active_days
            days_sold = len(by_day)
            confidence = "high" if days_sold >= 3 else "medium" if days_sold >= 2 else "low"
            predicted = ceil(avg * (1 + PREP_BUFFER_PCT / 100))
            slot_preds.append(
                {
                    "id": iid,
                    "name": data["name"],
                    "predicted_qty": predicted,
                    "avg_qty": round(avg, 1),
                    "confidence": confidence,
                }
            )
        slot_preds = [p for p in slot_preds if p["avg_qty"] >= 0.5]
        slot_preds.sort(key=lambda x: x["predicted_qty"], reverse=True)
        predictions[slot_name] = slot_preds[:15]

    return predictions


async def _store_prediction(restaurant_id: str, pred_date: date, content: dict) -> None:
    try:
        async with get_connection() as conn:
            if conn is None:
                return
            async with conn.cursor() as cur:
                await cur.execute(
                    """
                    INSERT INTO prep_predictions (restaurant_id, pred_date, content)
                    VALUES (%s, %s, %s::jsonb)
                    ON CONFLICT (restaurant_id, pred_date) DO UPDATE SET
                        content = EXCLUDED.content, generated_at = now()
                    """,
                    (restaurant_id, pred_date, json.dumps(content)),
                )
    except Exception as e:
        log.warning("store_prep_prediction_failed", error=str(e))


async def generate_prep_prediction(restaurant_id: str, for_date: date | None = None) -> dict:
    """Generate and store prep prediction for the given calendar day (default: today)."""
    if for_date is None:
        for_date = date.today()

    weekday = for_date.weekday()
    orders = await _get_historical_orders(restaurant_id, weekday)

    predictions = _build_predictions(orders)

    total_items = sum(len(v) for v in predictions.values())
    total_qty = sum(p["predicted_qty"] for slot_preds in predictions.values() for p in slot_preds)

    content = {
        "date": for_date.isoformat(),
        "weekday": for_date.strftime("%A"),
        "predictions": predictions,
        "summary": {
            "total_unique_items": total_items,
            "total_predicted_qty": total_qty,
            "data_weeks": LOOKBACK_WEEKS,
            "buffer_pct": PREP_BUFFER_PCT,
        },
    }
    await _store_prediction(restaurant_id, for_date, content)
    return content


async def get_prep_prediction(restaurant_id: str, for_date: date | None = None) -> dict | None:
    """Fetch prep prediction JSON from Supabase (content column only)."""
    if for_date is None:
        for_date = date.today()
    try:
        async with get_connection() as conn:
            if conn is None:
                return None
            async with conn.cursor() as cur:
                await cur.execute(
                    "SELECT content FROM prep_predictions WHERE restaurant_id = %s AND pred_date = %s",
                    (restaurant_id, for_date),
                )
                row = await cur.fetchone()
                return row["content"] if row else None
    except Exception as e:
        log.warning("get_prep_prediction_failed", error=str(e))
        return None
