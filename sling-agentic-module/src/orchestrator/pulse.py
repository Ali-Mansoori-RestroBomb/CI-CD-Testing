"""Daily Pulse — MongoDB queries, Supabase store, LLM summary."""

from __future__ import annotations

import json
from datetime import date, datetime, timedelta

import structlog
from anthropic import AsyncAnthropic
from bson import ObjectId

from src.config.database import get_mongo_client
from src.config.settings import settings
from src.services.supabase_client import _get_pool

log = structlog.get_logger()


def _get_db():
    """Get MongoDB default database."""
    client = get_mongo_client()
    if not client:
        return None
    return client.get_default_database()


async def _query_yesterday_orders(restaurant_id: str) -> tuple[list[dict], float, int]:
    """Query yesterday's orders (served/delivered). Returns (orders, total_revenue, count)."""
    db = _get_db()
    if not db:
        return [], 0.0, 0
    try:
        rid = ObjectId(restaurant_id) if len(restaurant_id) == 24 else restaurant_id
    except Exception:
        return [], 0.0, 0

    tz_offset = 5.5 * 3600  # IST
    now = datetime.utcnow()
    today_start = datetime(now.year, now.month, now.day)
    yesterday_start = today_start - timedelta(days=1)
    yesterday_end = today_start

    coll = db["orders"]
    cursor = coll.find(
        {
            "restaurantId": rid,
            "status": {"$in": ["served", "delivered"]},
            "createdAt": {"$gte": yesterday_start, "$lt": yesterday_end},
        },
        {"items": 1, "total": 1},
    )
    orders = await cursor.to_list(length=500)
    total = sum(float(o.get("total") or 0) for o in orders)
    return orders, total, len(orders)


async def _query_yesterday_reviews(restaurant_id: str) -> list[dict]:
    """Query yesterday's approved reviews."""
    db = _get_db()
    if not db:
        return []
    try:
        rid = ObjectId(restaurant_id) if len(restaurant_id) == 24 else restaurant_id
    except Exception:
        return []

    now = datetime.utcnow()
    today_start = datetime(now.year, now.month, now.day)
    yesterday_start = today_start - timedelta(days=1)
    yesterday_end = today_start

    coll = db["reviews"]
    cursor = coll.find(
        {
            "restaurantId": rid,
            "status": "approved",
            "createdAt": {"$gte": yesterday_start, "$lt": yesterday_end},
        },
        {"dishRatings": 1, "deliveryRating": 1},
    )
    return await cursor.to_list(length=100)


async def _query_yesterday_complaints(restaurant_id: str) -> list[dict]:
    """Query yesterday's complaints."""
    db = _get_db()
    if not db:
        return []
    try:
        rid = ObjectId(restaurant_id) if len(restaurant_id) == 24 else restaurant_id
    except Exception:
        return []

    now = datetime.utcnow()
    today_start = datetime(now.year, now.month, now.day)
    yesterday_start = today_start - timedelta(days=1)
    yesterday_end = today_start

    coll = db["complaints"]
    cursor = coll.find(
        {
            "restaurantId": rid,
            "createdAt": {"$gte": yesterday_start, "$lt": yesterday_end},
        },
        {"description": 1, "status": 1},
    )
    return await cursor.to_list(length=50)


def _build_dish_map(orders: list[dict]) -> dict[str, dict]:
    """Build dish_id -> { name, quantity, revenue }."""
    out = {}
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
    pool = await _get_pool()
    if not pool:
        return False
    try:
        async with pool.connection() as conn:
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
    Generate daily pulse: query MongoDB, LLM summary, store in daily_pulses.
    Returns { date, highlights[], predictions[], alerts[], actions[], inventory_warnings[], summary? }
    """
    if pulse_date is None:
        pulse_date = date.today()

    orders, revenue, order_count = await _query_yesterday_orders(restaurant_id)
    reviews = await _query_yesterday_reviews(restaurant_id)
    complaints = await _query_yesterday_complaints(restaurant_id)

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

    highlights = []
    if order_count > 0:
        highlights.append(f"{order_count} orders, ₹{revenue:.0f} revenue yesterday")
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

    inventory_warnings = []  # Could query inventory_alerts from Supabase

    summary_text = ""
    if settings.anthropic_api_key and (order_count > 0 or review_snippets or complaint_count > 0):
        data_blob = f"""
Orders: {order_count}, Revenue: ₹{revenue:.0f}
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
                        "content": f"Summarize yesterday's restaurant performance in 2-3 sentences. Be specific.\n{data_blob}",
                    }
                ],
            )
            for block in resp.content:
                if hasattr(block, "text"):
                    summary_text += block.text
        except Exception as e:
            log.warning("pulse_llm_error", error=str(e))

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
    }

    await _store_pulse(restaurant_id, pulse_date, content)
    return content


async def get_pulse(restaurant_id: str, pulse_date: date | None = None) -> dict | None:
    """Fetch pulse from daily_pulses. Returns content or None."""
    if pulse_date is None:
        pulse_date = date.today()
    pool = await _get_pool()
    if not pool:
        return None
    try:
        async with pool.connection() as conn:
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
