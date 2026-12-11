"""Staff insights — performance analysis from order and complaint data."""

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


def _parse_rid(rid: str):
    try:
        return ObjectId(rid) if len(rid) == 24 else rid
    except Exception:
        return rid


async def get_staff_insights(restaurant_id: str) -> dict:
    """Aggregate staff performance from orders, complaints, and reviews."""
    db = _get_db()
    if db is None:
        return {"staff": [], "summary": "Database unavailable"}

    rid = _parse_rid(restaurant_id)
    since = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=30)

    # Staff members
    staff_col = db["staffs"]
    staff_docs = await staff_col.find(
        {"restaurantId": rid, "isActive": {"$ne": False}},
        {"name": 1, "role": 1, "email": 1},
    ).to_list(length=50)

    if not staff_docs:
        return {"staff": [], "summary": "No staff members found"}

    staff_map = {str(s["_id"]): s for s in staff_docs}

    # Orders per staff (waiter/server who took the order)
    orders_col = db["orders"]
    order_pipeline = [
        {"$match": {
            "restaurantId": rid,
            "createdAt": {"$gte": since},
            "takenBy": {"$exists": True},
            "internal.isInternal": {"$ne": True},
        }},
        {"$group": {
            "_id": "$takenBy",
            "orders_taken": {"$sum": 1},
            "total_revenue": {"$sum": "$total"},
            "avg_order_value": {"$avg": "$total"},
        }},
    ]
    order_stats = await orders_col.aggregate(order_pipeline).to_list(length=50)
    order_map = {str(o["_id"]): o for o in order_stats}

    # Complaints mentioning staff
    complaints_col = db["complaints"]
    complaint_pipeline = [
        {"$match": {
            "restaurantId": rid,
            "createdAt": {"$gte": since},
            "assignedTo": {"$exists": True},
        }},
        {"$group": {
            "_id": "$assignedTo",
            "complaint_count": {"$sum": 1},
        }},
    ]
    complaint_stats = await complaints_col.aggregate(complaint_pipeline).to_list(length=50)
    complaint_map = {str(c["_id"]): c["complaint_count"] for c in complaint_stats}

    # Build staff insights
    staff_list = []
    for sid, s in staff_map.items():
        os = order_map.get(sid, {})
        staff_list.append({
            "id": sid,
            "name": s.get("name", "Unknown"),
            "role": s.get("role", "staff"),
            "orders_taken": os.get("orders_taken", 0),
            "total_revenue": round(os.get("total_revenue", 0), 2),
            "avg_order_value": round(os.get("avg_order_value", 0), 2),
            "complaints": complaint_map.get(sid, 0),
        })

    staff_list.sort(key=lambda x: x["orders_taken"], reverse=True)

    # LLM suggestions
    suggestions = []
    if staff_list and settings.anthropic_api_key:
        try:
            client = AsyncAnthropic(api_key=settings.anthropic_api_key)
            top5 = staff_list[:5]
            prompt = (
                f"Staff performance (last 30 days):\n{json.dumps(top5, default=str)}\n"
                f"Provide 2-3 brief management suggestions. Return JSON: "
                f'[{{"suggestion": "...", "priority": "high|medium|low"}}]'
            )
            resp = await client.messages.create(
                model=settings.primary_model,
                max_tokens=300,
                messages=[{"role": "user", "content": prompt}],
            )
            text = resp.content[0].text
            match = re.search(r"\[.*\]", text, re.DOTALL)
            if match:
                suggestions = json.loads(match.group(0))
        except Exception as e:
            log.warning("staff_insights_llm_failed", error=str(e)[:80])

    return {
        "staff": staff_list,
        "suggestions": suggestions,
        "period_days": 30,
        "summary": f"{len(staff_list)} active staff members analyzed",
    }
