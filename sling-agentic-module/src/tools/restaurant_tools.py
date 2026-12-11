"""Restaurant tools — read-only MongoDB access for chat, persona, etc."""

from __future__ import annotations

from bson import ObjectId

from src.config.database import get_mongo_client


def _get_db():
    """Get the RestroBomb MongoDB database."""
    client = get_mongo_client()
    if client is None:
        return None
    return client.get_default_database()


async def get_restaurant_info(restaurant_id: str) -> dict | None:
    """
    Fetch basic restaurant info from MongoDB for persona/chat.
    Returns { name, segment, cuisine? } or None.
    """
    db = _get_db()
    if db is None:
        return None
    try:
        rid = ObjectId(restaurant_id) if len(restaurant_id) == 24 else restaurant_id
    except Exception:
        return None
    coll = db["restaurants"]
    doc = await coll.find_one(
        {"_id": rid},
        {"name": 1, "segment": 1},
    )
    if not doc:
        return None
    out = {"name": doc.get("name", ""), "segment": doc.get("segment")}
    # Infer style from segment for persona
    segment = (doc.get("segment") or "").lower()
    if segment:
        style_map = {
            "cafe": "casual cafe",
            "qsr": "quick service",
            "cloud_kitchen": "cloud kitchen / delivery",
            "restro": "restaurant",
            "restro_hotel": "restaurant / hotel",
            "bar_restro": "bar & restaurant",
            "bar_restro_hotel": "bar & restaurant / hotel",
            "other": "restaurant",
        }
        out["style"] = style_map.get(segment, "restaurant")
    return out


async def get_restaurant_search_context(restaurant_id: str) -> dict:
    """Fetch restaurant context for search: priorityItemIds, timezone."""
    db = _get_db()
    if db is None:
        return {"priority_ids": [], "timezone": "Asia/Kolkata"}
    try:
        rid = ObjectId(restaurant_id) if len(restaurant_id) == 24 else restaurant_id
    except Exception:
        return {"priority_ids": [], "timezone": "Asia/Kolkata"}
    coll = db["restaurants"]
    doc = await coll.find_one(
        {"_id": rid},
        {"settings.upsell.priorityItemIds": 1, "settings.timezone": 1},
    )
    if not doc:
        return {"priority_ids": [], "timezone": "Asia/Kolkata"}
    ids = doc.get("settings", {}).get("upsell", {}).get("priorityItemIds") or []
    priority_ids = [str(x) if hasattr(x, "__str__") else x for x in ids]
    tz = doc.get("settings", {}).get("timezone") or "Asia/Kolkata"
    return {"priority_ids": priority_ids, "timezone": tz}


async def search_menu_items(
    restaurant_id: str,
    query: str,
    *,
    limit: int = 20,
    dietary: list[str] | None = None,
) -> list[dict]:
    """Search menu items by name, category, or description."""
    from src.tools.menu_tools import query_menu_items

    items = await query_menu_items(
        restaurant_id,
        dietary=dietary,
        available_only=True,
        limit=limit * 3,  # fetch more, then filter
        sort_by_rating=True,
    )
    if not query or not query.strip():
        return items[:limit]
    q = query.strip().lower()
    scored = []
    for i in items:
        name = (i.get("name") or "").lower()
        cat = (i.get("category") or "").lower()
        desc = (i.get("description") or "").lower()
        if q in name or q in cat or q in desc:
            scored.append(i)
    return scored[:limit]
