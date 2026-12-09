"""Daily Pulse — MongoDB queries, Supabase store, LLM summary."""

from __future__ import annotations

import json
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import structlog
from anthropic import AsyncAnthropic

from src.orchestrator.tz_util import get_business_tz
from bson import ObjectId

from src.config.database import get_mongo_client
from src.config.settings import settings
from src.orchestrator.inventory_alerts import compute_inventory_alerts, format_inventory_warnings_for_pulse
from src.services.supabase_client import get_connection

log = structlog.get_logger()

IST = ZoneInfo("Asia/Kolkata")


def today_ist() -> date:
    """Current calendar date in Asia/Kolkata."""
    return datetime.now(IST).date()


def _utc_naive_range_for_ist_calendar_day(d: date) -> tuple[datetime, datetime]:
    """IST midnight..midnight for calendar day d, as naive UTC datetimes for Mongo."""
    start_ist = datetime(d.year, d.month, d.day, tzinfo=IST)
    end_ist = start_ist + timedelta(days=1)
    start_utc = start_ist.astimezone(timezone.utc).replace(tzinfo=None)
    end_utc = end_ist.astimezone(timezone.utc).replace(tzinfo=None)
    return start_utc, end_utc


def _get_db():
    """Get MongoDB default database."""
    client = get_mongo_client()
    if client is None:
        return None
    return client.get_default_database()


def _parse_rid(restaurant_id: str):
    try:
        return ObjectId(restaurant_id) if len(restaurant_id) == 24 else restaurant_id
    except Exception:
        return None


async def _query_orders_for_day(restaurant_id: str, day: date) -> tuple[list[dict], float, int]:
    """Orders served/delivered on IST calendar day `day`."""
    db = _get_db()
    if db is None:
        return [], 0.0, 0
    rid = _parse_rid(restaurant_id)
    if rid is None:
        return [], 0.0, 0

    start_utc, end_utc = _utc_naive_range_for_ist_calendar_day(day)
    coll = db["orders"]
    cursor = coll.find(
        {
            "restaurantId": rid,
            "status": {"$in": ["served", "delivered"]},
            "createdAt": {"$gte": start_utc, "$lt": end_utc},
            "internal.isInternal": {"$ne": True},
        },
        {"items": 1, "total": 1},
    )
    orders = await cursor.to_list(length=500)
    total = sum(float(o.get("total") or 0) for o in orders)
    return orders, total, len(orders)


async def _query_reviews_for_day(restaurant_id: str, day: date) -> list[dict]:
    """Approved reviews submitted on IST calendar day `day`."""
    db = _get_db()
    if db is None:
        return []
    rid = _parse_rid(restaurant_id)
    if rid is None:
        return []

    start_utc, end_utc = _utc_naive_range_for_ist_calendar_day(day)
    coll = db["reviews"]
    cursor = coll.find(
        {
            "restaurantId": rid,
            "status": "approved",
            "createdAt": {"$gte": start_utc, "$lt": end_utc},
        },
        {"dishRatings": 1, "deliveryRating": 1},
    )
    return await cursor.to_list(length=100)


async def _query_complaints_for_day(restaurant_id: str, day: date) -> list[dict]:
    """Complaints created on IST calendar day `day`."""
    db = _get_db()
    if db is None:
        return []
    rid = _parse_rid(restaurant_id)
    if rid is None:
        return []

    start_utc, end_utc = _utc_naive_range_for_ist_calendar_day(day)
    coll = db["complaints"]
    cursor = coll.find(
        {
            "restaurantId": rid,
            "createdAt": {"$gte": start_utc, "$lt": end_utc},
        },
        {"description": 1, "status": 1},
    )
    return await cursor.to_list(length=50)


async def _query_previous_period_revenue(restaurant_id: str, pulse_date: date) -> tuple[float, int]:
    """Same weekday last week (IST full day) revenue and order count."""
    db = _get_db()
    if db is None:
        return 0.0, 0
    rid = _parse_rid(restaurant_id)
    if rid is None:
        return 0.0, 0

    compare_day = pulse_date - timedelta(days=7)
    start_utc, end_utc = _utc_naive_range_for_ist_calendar_day(compare_day)
    coll = db["orders"]
    cursor = coll.find(
        {
            "restaurantId": rid,
            "status": {"$in": ["served", "delivered"]},
            "createdAt": {"$gte": start_utc, "$lt": end_utc},
            "internal.isInternal": {"$ne": True},
        },
        {"total": 1},
    )
    orders = await cursor.to_list(length=500)
    total = sum(float(o.get("total") or 0) for o in orders)
    return total, len(orders)


async def _query_avg_star_rating(restaurant_id: str, day: date) -> float | None:
    """Average star from dish ratings on approved reviews for IST day `day`."""
    reviews = await _query_reviews_for_day(restaurant_id, day)
    all_stars: list[float] = []
    for r in reviews:
        for dr in r.get("dishRatings") or []:
            s = dr.get("stars")
            if s is not None:
                try:
                    all_stars.append(float(s))
                except (TypeError, ValueError):
                    continue
    return round(sum(all_stars) / len(all_stars), 1) if all_stars else None


async def _query_dead_hours(restaurant_id: str, pulse_date: date) -> list[str]:
    """Hours (outlet timezone) with low order volume over the 7 days ending at end of pulse_date."""
    db = _get_db()
    if db is None:
        return []
    rid = _parse_rid(restaurant_id)
    if rid is None:
        return []

    tz = await get_business_tz(db, restaurant_id)
    _, end_utc = _utc_naive_range_for_ist_calendar_day(pulse_date)
    week_start = end_utc - timedelta(days=7)

    coll = db["orders"]
    pipeline = [
        {
            "$match": {
                "restaurantId": rid,
                "createdAt": {"$gte": week_start, "$lt": end_utc},
                "status": {"$in": ["served", "delivered"]},
                "internal.isInternal": {"$ne": True},
            }
        },
        {"$group": {"_id": {"$hour": {"date": "$createdAt", "timezone": tz}}, "count": {"$sum": 1}}},
    ]
    result = await coll.aggregate(pipeline).to_list(length=24)
    hour_map = {r["_id"]: r["count"] for r in result}
    dead: list[str] = []
    for h in range(8, 22):
        avg = hour_map.get(h, 0) / 7.0
        if avg < 3:
            dead.append(f"{h:02d}:00-{(h + 1) % 24:02d}:00")
    return dead[:3]


def _build_dish_map(orders: list[dict]) -> dict[str, dict]:
    """Build dish_id -> { name, quantity, revenue }."""
    out: dict[str, dict] = {}
    for o in orders:
        for line in o.get("items") or []:
            name = line.get("name") or "Unknown"
            mid = line.get("menuItemId")
            id_str = str(mid) if mid else name
            if id_str not in out:
                out[id_str] = {"name": name, "quantity": 0, "revenue": 0.0}
            qty = int(line.get("quantity") or 0)
            price = float(line.get("price") or 0)
            out[id_str]["quantity"] += qty
            out[id_str]["revenue"] += price * qty
    return out


async def _store_pulse(restaurant_id: str, pulse_date: date, content: dict) -> bool:
    """Upsert pulse into daily_pulses."""
    try:
        async with get_connection() as conn:
            if conn is None:
                return False
            async with conn.cursor() as cur:
                await cur.execute(
                    """
                    INSERT INTO daily_pulses (restaurant_id, pulse_date, content)
                    VALUES (%s, %s, %s::jsonb)
                    ON CONFLICT (restaurant_id, pulse_date) DO UPDATE SET
                        content = EXCLUDED.content,
                        created_at = now()
                    """,
                    (restaurant_id, pulse_date.isoformat(), json.dumps(content)),
                )
        return True
    except Exception as e:
        log.warning("store_pulse_failed", error=str(e))
        return False


async def generate_pulse(restaurant_id: str, pulse_date: date | None = None) -> dict:
    """
    Generate daily pulse for IST calendar day `pulse_date` (metrics = that day's business in IST).
    Store in daily_pulses under that date key.
    """
    if pulse_date is None:
        pulse_date = today_ist()

    orders, revenue, order_count = await _query_orders_for_day(restaurant_id, pulse_date)
    reviews = await _query_reviews_for_day(restaurant_id, pulse_date)
    complaints = await _query_complaints_for_day(restaurant_id, pulse_date)

    prev_revenue, prev_order_count = await _query_previous_period_revenue(restaurant_id, pulse_date)
    avg_star = await _query_avg_star_rating(restaurant_id, pulse_date)
    dead_hours = await _query_dead_hours(restaurant_id, pulse_date)

    dish_map = _build_dish_map(orders)
    top_items = (
        sorted(dish_map.values(), key=lambda d: d["revenue"], reverse=True)[:5]
        if dish_map
        else []
    )
    low_performers = [d["name"] for d in dish_map.values() if d["quantity"] < 3]

    review_snippets = []
    for r in reviews:
        for dr in r.get("dishRatings") or []:
            if dr.get("comment"):
                review_snippets.append(f"{dr.get('menuItemName', 'Item')}: {dr['comment'][:60]}")

    complaint_count = len(complaints)
    complaint_preview = ""
    if complaints:
        complaint_preview = complaints[0].get("description", "")[:100]

    revenue_delta_pct: float | None = None
    if prev_revenue > 0:
        revenue_delta_pct = round(((revenue - prev_revenue) / prev_revenue) * 100, 1)

    highlights = []
    if order_count > 0:
        highlights.append(f"{order_count} orders, ₹{revenue:.0f} revenue on {pulse_date.isoformat()}")
    if top_items:
        highlights.append(
            "Top items: " + ", ".join(f"{d['name']} ({d['quantity']} sold)" for d in top_items)
        )
    if review_snippets:
        highlights.append(f"Review highlights: {review_snippets[0]}")
    if complaint_count > 0:
        highlights.append(f"{complaint_count} complaint(s) to address")

    actions = []
    if low_performers:
        actions.append(f"Consider promoting: {', '.join(low_performers[:3])}")
    if complaint_count > 0:
        actions.append("Review and resolve open complaints")

    try:
        inv_result = await compute_inventory_alerts(restaurant_id, generate_actions=True)
        inv_result.pop("_internal_for_persist", None)
        inventory_warnings = format_inventory_warnings_for_pulse(inv_result)
    except Exception as e:
        log.warning("pulse_inventory_warnings_failed", error=str(e))
        inventory_warnings = []

    summary_text = ""
    if settings.anthropic_api_key and (order_count > 0 or review_snippets or complaint_count > 0):
        delta_note = f"{revenue_delta_pct}%" if revenue_delta_pct is not None else "n/a"
        data_blob = f"""
Report date (IST): {pulse_date.isoformat()}
Orders: {order_count}, Revenue: ₹{revenue:.0f}
Vs same weekday prior week: ₹{prev_revenue:.0f} ({delta_note} delta) orders {prev_order_count}
Avg star (dish ratings): {avg_star}
Dead hours (UTC buckets): {dead_hours}
Top items: {top_items}
Low performers: {low_performers}
Reviews: {review_snippets[:3]}
Complaints: {complaint_count} - {complaint_preview}
"""
        try:
            client = AsyncAnthropic(api_key=settings.anthropic_api_key)
            resp = await client.messages.create(
                model=settings.primary_model,
                max_tokens=250,
                messages=[
                    {
                        "role": "user",
                        "content": (
                            "Summarize this restaurant day's performance in 2-3 sentences. Be specific.\n"
                            + data_blob
                        ),
                    }
                ],
            )
            for block in resp.content:
                if hasattr(block, "text"):
                    summary_text += block.text
        except Exception as e:
            log.warning("pulse_llm_error", error=str(e))

    # Serialize top_items for JSON (mongo-safe)
    top_items_out = [
        {"name": d["name"], "quantity": d["quantity"], "revenue": round(d["revenue"], 2)} for d in top_items
    ]

    content = {
        "date": pulse_date.isoformat(),
        "highlights": highlights,
        "predictions": [],
        "alerts": [],
        "actions": actions,
        "inventory_warnings": inventory_warnings,
        "summary": summary_text.strip() if summary_text else None,
        "order_count": order_count,
        "revenue": revenue,
        "prev_revenue": prev_revenue,
        "prev_order_count": prev_order_count,
        "revenue_delta_pct": revenue_delta_pct,
        "avg_star_rating": avg_star,
        "dead_hours": dead_hours,
        "complaint_count": complaint_count,
        "top_items": top_items_out,
        "low_performers": low_performers[:5],
    }

    await _store_pulse(restaurant_id, pulse_date, content)
    return content


async def get_pulse(restaurant_id: str, pulse_date: date | None = None) -> dict | None:
    """Fetch pulse from daily_pulses. Returns content or None."""
    if pulse_date is None:
        pulse_date = today_ist()
    try:
        async with get_connection() as conn:
            if conn is None:
                return None
            async with conn.cursor() as cur:
                await cur.execute(
                    """
                    SELECT content FROM daily_pulses
                    WHERE restaurant_id = %s AND pulse_date = %s
                    """,
                    (restaurant_id, pulse_date.isoformat()),
                )
                row = await cur.fetchone()
                return row["content"] if row and row.get("content") else None
    except Exception as e:
        log.warning("get_pulse_failed", error=str(e))
        return None
