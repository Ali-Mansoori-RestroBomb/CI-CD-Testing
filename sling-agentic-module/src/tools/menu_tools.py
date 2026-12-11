"""Menu query tools — read-only MongoDB access for mood, chat, and other brain features."""

from __future__ import annotations

import re

from bson import ObjectId

from src.config.database import get_mongo_client


def _get_db():
    """Get the RestroBomb MongoDB database from connection string (e.g. restrobomb, tableos)."""
    client = get_mongo_client()
    if client is None:
        return None
    return client.get_default_database()


async def query_menu_items(
    restaurant_id: str,
    *,
    dietary: list[str] | None = None,
    category: str | None = None,
    available_only: bool = True,
    limit: int = 100,
    sort_by_rating: bool = True,
) -> list[dict]:
    """
    Query menu items from MongoDB for a restaurant. Read-only.
    Returns list of dicts with _id, name, description, price, priceVariants, category, imageUrl,
    isVeg, isJain, isVegan, spiceLevel, avgRating, reviewCount, isTodaysSpecial, etc.
    """
    db = _get_db()
    if db is None:
        return []

    try:
        rid = ObjectId(restaurant_id) if len(restaurant_id) == 24 else restaurant_id
    except Exception:
        return []

    # Mongoose MenuItem model -> "menuitems" collection
    collection = db["menuitems"]

    filt = {"restaurantId": rid}
    if available_only:
        filt["isAvailable"] = True
    if dietary:
        dlow = [d.lower() for d in dietary]
        if "jain" in dlow:
            filt["isJain"] = True
        elif "vegan" in dlow:
            filt["isVegan"] = True
        elif "veg" in dlow:
            filt["isVeg"] = True
        elif "non_veg" in dlow:
            filt["isVeg"] = False
    if category:
        filt["category"] = {"$regex": re.escape(category), "$options": "i"}

    sort = [("avgRating", -1), ("reviewCount", -1)] if sort_by_rating else [("category", 1), ("sortOrder", 1)]
    cursor = collection.find(filt).sort(sort).limit(limit)
    items = await cursor.to_list(length=limit)

    # Serialize ObjectId for JSON
    def _serialize(o):
        if isinstance(o, ObjectId):
            return str(o)
        if isinstance(o, dict):
            return {k: _serialize(v) for k, v in o.items()}
        if isinstance(o, list):
            return [_serialize(v) for v in o]
        return o

    return [_serialize(doc) for doc in items]


async def get_order_counts_by_item(restaurant_id: str, days: int = 30, top_n: int = 50) -> dict[str, int]:
    """Get order counts per menu item for served/delivered orders. Returns { item_id: count }."""
    db = _get_db()
    if db is None:
        return {}
    try:
        rid = ObjectId(restaurant_id) if len(restaurant_id) == 24 else restaurant_id
    except Exception:
        return {}
    from datetime import datetime, timedelta

    since = datetime.utcnow() - timedelta(days=days)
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
        {"$group": {"_id": "$items.menuItemId", "count": {"$sum": "$items.quantity"}}},
        {"$sort": {"count": -1}},
        {"$limit": top_n},
    ]
    cursor = db["orders"].aggregate(pipeline)
    rows = await cursor.to_list(length=top_n)
    out = {}
    for r in rows:
        mid = r.get("_id")
        if mid:
            out[str(mid)] = int(r.get("count", 0))
    return out
