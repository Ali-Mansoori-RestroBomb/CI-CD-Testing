"""Customer nudge and reorder suggestions."""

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


async def generate_nudge(
    restaurant_id: str,
    customer_phone_hash: str | None = None,
    cart_items: list[dict] | None = None,
    trigger: str = "idle",
) -> dict:
    """Generate a contextual nudge suggestion for the customer PWA waiter widget.

    Triggers:
    - idle: Customer hasn't interacted for a while → suggest popular items
    - first_add: Customer just added first item → suggest pairing
    - pre_checkout: About to checkout with few items → upsell
    - post_order: Order placed → suggest dessert/drink for next time
    """
    db = _get_db()
    if db is None:
        return {"nudge": None, "reason": "database_unavailable"}

    rid = _parse_rid(restaurant_id)

    # Get popular items for context
    orders_col = db["orders"]
    since = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=14)

    popular_pipeline = [
        {
            "$match": {
                "restaurantId": rid,
                "createdAt": {"$gte": since},
                "status": {"$in": ["served", "delivered"]},
                "internal.isInternal": {"$ne": True},
            }
        },
        {"$unwind": "$items"},
        {"$group": {"_id": "$items.name", "qty": {"$sum": "$items.quantity"}, "price": {"$first": "$items.price"}}},
        {"$sort": {"qty": -1}},
        {"$limit": 8},
    ]
    popular = await orders_col.aggregate(popular_pipeline).to_list(length=8)
    popular_names = [p["_id"] for p in popular]

    cart_names = [i.get("name", "") for i in (cart_items or [])]

    if not settings.anthropic_api_key:
        # Deterministic fallback
        suggestions = [n for n in popular_names if n not in cart_names][:2]
        return {
            "nudge": {
                "message": f"Customers also love {suggestions[0]}" if suggestions else "Check out our popular items!",
                "items": suggestions,
                "trigger": trigger,
            }
        }

    try:
        client = AsyncAnthropic(api_key=settings.anthropic_api_key)
        prompt = (
            f"Restaurant waiter nudge. Trigger: {trigger}\n"
            f"Cart: {cart_names or 'empty'}\n"
            f"Popular items: {popular_names}\n"
            f"Generate a friendly, short (max 15 words) suggestion. "
            f'Return JSON: {{"message": "...", "items": ["item1", "item2"]}}'
        )
        resp = await client.messages.create(
            model=settings.primary_model,
            max_tokens=150,
            messages=[{"role": "user", "content": prompt}],
        )
        text = resp.content[0].text
        match = re.search(r"\{.*\}", text, re.DOTALL)
        if match:
            parsed = json.loads(match.group(0))
            return {"nudge": {**parsed, "trigger": trigger}}
    except Exception as e:
        log.warning("nudge_llm_failed", error=str(e)[:80])

    return {"nudge": {"message": "Check out our popular items!", "items": popular_names[:2], "trigger": trigger}}


async def generate_reorder(restaurant_id: str, customer_phone_hash: str) -> dict:
    """Suggest items for a returning customer based on their order history."""
    db = _get_db()
    if db is None:
        return {"suggestions": [], "reason": "database_unavailable"}

    rid = _parse_rid(restaurant_id)
    orders_col = db["orders"]

    # Find customer's past orders — try phone hash first, fall back to raw phone
    query = {
        "restaurantId": rid,
        "status": {"$in": ["served", "delivered"]},
        "internal.isInternal": {"$ne": True},
    }
    if len(customer_phone_hash) > 20:
        query["customerPhoneHash"] = customer_phone_hash
    else:
        query["customerPhone"] = customer_phone_hash
    past_orders = await orders_col.find(
        query,
        {"items": 1, "createdAt": 1},
    ).sort("createdAt", -1).to_list(length=10)

    if not past_orders:
        return {"suggestions": [], "reason": "no_order_history"}

    # Count item frequency
    from collections import Counter
    item_freq: Counter = Counter()
    for order in past_orders:
        for item in order.get("items", []):
            item_freq[item.get("name", "")] += item.get("quantity", 1)

    top_items = [{"name": name, "times_ordered": count} for name, count in item_freq.most_common(5)]

    return {
        "suggestions": top_items,
        "total_past_orders": len(past_orders),
        "message": f"Welcome back! You've enjoyed {top_items[0]['name']} before." if top_items else "",
    }
