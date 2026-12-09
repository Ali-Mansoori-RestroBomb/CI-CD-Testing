"""Pricing suggestions — AI-optimized menu pricing based on demand and margins."""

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


async def get_pricing_suggestions(restaurant_id: str) -> dict:
    """Analyze menu item performance and suggest price adjustments."""
    db = _get_db()
    if db is None:
        return {"suggestions": [], "summary": "Database unavailable"}

    rid = _parse_rid(restaurant_id)
    since = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=30)

    # Get menu items with prices
    menu_col = db["menuitems"]
    menu_items = await menu_col.find(
        {"restaurantId": rid, "isActive": {"$ne": False}},
        {"name": 1, "price": 1, "category": 1, "cost": 1},
    ).to_list(length=200)

    if not menu_items:
        return {"suggestions": [], "summary": "No menu items found"}

    menu_map = {str(m["_id"]): m for m in menu_items}

    # Order performance per item
    orders_col = db["orders"]
    pipeline = [
        {"$match": {
            "restaurantId": rid,
            "createdAt": {"$gte": since},
            "status": {"$in": ["served", "delivered"]},
            "internal.isInternal": {"$ne": True},
        }},
        {"$unwind": "$items"},
        {"$group": {
            "_id": "$items.name",
            "total_qty": {"$sum": "$items.quantity"},
            "total_revenue": {"$sum": {"$multiply": ["$items.price", "$items.quantity"]}},
            "avg_price_sold": {"$avg": "$items.price"},
            "order_count": {"$sum": 1},
        }},
        {"$sort": {"total_revenue": -1}},
        {"$limit": 30},
    ]
    item_stats = await orders_col.aggregate(pipeline).to_list(length=30)

    if not item_stats:
        return {"suggestions": [], "summary": "Not enough order data"}

    # Find menu price for each sold item and compute metrics
    analysis = []
    for stat in item_stats:
        name = stat["_id"]
        # Find matching menu item
        menu_item = next((m for m in menu_items if m.get("name") == name), None)
        current_price = menu_item.get("price", 0) if menu_item else stat["avg_price_sold"]
        cost = menu_item.get("cost", 0) if menu_item else 0
        margin = current_price - cost if cost else None

        analysis.append({
            "name": name,
            "current_price": round(current_price, 2),
            "cost": round(cost, 2) if cost else None,
            "margin": round(margin, 2) if margin is not None else None,
            "total_qty_sold": stat["total_qty"],
            "total_revenue": round(stat["total_revenue"], 2),
            "category": menu_item.get("category", "") if menu_item else "",
        })

    # LLM pricing suggestions
    suggestions = []
    if settings.anthropic_api_key and analysis:
        try:
            client = AsyncAnthropic(api_key=settings.anthropic_api_key)
            prompt = (
                f"Menu item performance (last 30 days):\n"
                f"{json.dumps(analysis[:15], default=str)}\n\n"
                f"Suggest 3-5 pricing changes to maximize revenue. Consider:\n"
                f"- High-demand items may support a small price increase\n"
                f"- Low-margin items should be repriced or promoted differently\n"
                f"- Low-demand items may need price reduction to drive volume\n"
                f"Return JSON: [{{"
                f'"item_name": "...", "current_price": N, "suggested_price": N, '
                f'"change_pct": N, "rationale": "...", "confidence": "high|medium|low"'
                f"}}]"
            )
            resp = await client.messages.create(
                model=settings.primary_model,
                max_tokens=500,
                messages=[{"role": "user", "content": prompt}],
            )
            text = resp.content[0].text
            match = re.search(r"\[.*\]", text, re.DOTALL)
            if match:
                suggestions = json.loads(match.group(0))
        except Exception as e:
            log.warning("pricing_suggestions_llm_failed", error=str(e)[:80])

    return {
        "suggestions": suggestions,
        "item_analysis": analysis[:15],
        "total_items_analyzed": len(analysis),
        "period_days": 30,
        "summary": f"{len(suggestions)} pricing suggestions based on {len(analysis)} items",
    }
