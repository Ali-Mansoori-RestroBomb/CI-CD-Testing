"""Smart Search — semantic keyword expansion, enhanced scoring, upsell pairing."""

from __future__ import annotations

import structlog
from anthropic import AsyncAnthropic

from src.config.settings import settings
from src.tools.menu_tools import get_order_counts_by_item, query_menu_items
from src.tools.restaurant_tools import get_restaurant_search_context

log = structlog.get_logger()

# Semantic keyword expansion: query term -> item field matching
SEMANTIC_MAP = {
    "spicy": {"spice_levels": ["medium", "hot"], "keywords": ["spicy", "chilli", "mirch", "hot"]},
    "spice": {"spice_levels": ["medium", "hot"], "keywords": ["spicy", "chilli"]},
    "mild": {"spice_levels": ["none", "mild"], "keywords": ["mild", "light"]},
    "healthy": {"categories": ["salad", "soup", "healthy", "grilled", "steamed"], "keywords": ["healthy", "light"]},
    "light": {"categories": ["salad", "soup", "smoothie"], "keywords": ["light", "healthy"]},
    "sweet": {"categories": ["dessert", "sweet", "cake", "ice cream"], "keywords": ["sweet", "dessert"]},
    "kids": {"spice_levels": ["none", "mild"], "keywords": ["kids", "child", "mild"]},
    "refreshing": {"categories": ["beverage", "drink", "juice"], "keywords": ["refreshing", "cool", "cold"]},
    "comfort": {"keywords": ["comfort", "warm", "cozy", "hearty"]},
    "crunchy": {"keywords": ["crunchy", "crispy", "fried"]},
}


def _get_current_minutes_utc() -> int:
    """Current minute of day (0-1439) in UTC. Caller can adjust for timezone."""
    from datetime import datetime

    now = datetime.utcnow()
    return now.hour * 60 + now.minute


def _category_matches(cat: str, keywords: list[str]) -> bool:
    if not cat or not isinstance(cat, str):
        return False
    c = cat.lower()
    return any(k in c for k in keywords)


def _apply_semantic_score(item: dict, q: str, semantic: dict) -> int:
    """Add score based on semantic expansion (spiceLevel, category, keywords)."""
    score = 0
    name = (item.get("name") or "").lower()
    desc = (item.get("description") or "").lower()
    cat = (item.get("category") or "").lower()
    ingredients = (item.get("ingredients") or "").lower()
    taste = (item.get("tasteProfile") or "").lower()
    spice = (item.get("spiceLevel") or "none").lower()

    if "spice_levels" in semantic and spice in semantic["spice_levels"]:
        score += 5
    if "categories" in semantic and any(k in cat for k in semantic["categories"]):
        score += 5
    for kw in semantic.get("keywords", []):
        if kw in name or kw in desc or kw in ingredients or kw in taste:
            score += 4
    return score


def _is_semantic_query(q: str) -> bool:
    """Query looks semantic (multi-word, mood-like) vs simple keyword."""
    words = q.strip().split()
    if len(words) < 2:
        return False
    semantic_words = {"spicy", "healthy", "light", "sweet", "mild", "something", "good", "want", "looking"}
    return any(w in semantic_words for w in words) or len(words) >= 3


async def smart_search(
    restaurant_id: str,
    query: str,
    *,
    cart_item_ids: list[str] | None = None,
    dietary: list[str] | None = None,
    timezone: str = "Asia/Kolkata",
) -> dict:
    """
    Enhanced menu search with semantic understanding.
    Returns { suggestedItemIds, upsellItemIds, reply }.
    """
    cart_ids = cart_item_ids or []
    q = (query or "").strip().lower()

    ctx = await get_restaurant_search_context(restaurant_id)
    priority_ids = ctx.get("priority_ids", [])

    items = await query_menu_items(
        restaurant_id,
        dietary=dietary,
        available_only=True,
        limit=150,
        sort_by_rating=True,
    )
    order_counts = await get_order_counts_by_item(restaurant_id)

    if not items:
        return {
            "suggestedItemIds": [],
            "upsellItemIds": [],
            "reply": "No menu items available right now." if q else "Type something to search the menu.",
        }

    # Normalize IDs
    for i in items:
        i["_id"] = str(i.get("_id") or i.get("id", ""))
    filtered = items

    item_by_id = {i["_id"]: i for i in filtered}
    cart_categories = set()
    for cid in cart_ids:
        it = item_by_id.get(cid)
        if it and it.get("category"):
            cart_categories.add(it["category"].lower())

    # Time-of-day (simplified: use UTC offset for IST ~5:30)
    minutes = _get_current_minutes_utc()
    ist_minutes = (minutes + 5 * 60 + 30) % (24 * 60)  # rough IST
    is_morning = 5 * 60 <= ist_minutes < 11 * 60
    is_evening = ist_minutes >= 17 * 60 or ist_minutes < 22 * 60

    scored = []
    for item in filtered:
        score = 0
        name = (item.get("name") or "").lower()
        desc = (item.get("description") or "").lower()
        cat = (item.get("category") or "").lower()
        ingredients = (item.get("ingredients") or "").lower()
        taste = (item.get("tasteProfile") or "").lower()
        iid = item["_id"]

        if q:
            if name.startswith(q):
                score += 10
            elif name.find(q) >= 0:
                score += 5
            if desc.find(q) >= 0:
                score += 2
            if ingredients.find(q) >= 0 or taste.find(q) >= 0:
                score += 3

        if order_counts.get(iid):
            score += 3
        if (item.get("avgRating") or 0) > 4.0:
            score += 2
        if iid in priority_ids:
            score += 4
        if item.get("isTodaysSpecial"):
            score += 3

        if is_morning and _category_matches(item.get("category", ""), ["breakfast", "tea", "coffee", "beverage"]):
            score += 2
        if is_evening and _category_matches(item.get("category", ""), ["dessert", "sweet", "beverage", "drink"]):
            score += 2

        if cart_categories and item.get("category") and cat not in cart_categories:
            score += 3

        for term, semantic in SEMANTIC_MAP.items():
            if term in q:
                score += _apply_semantic_score(item, q, semantic)

        scored.append((item, score))

    scored.sort(key=lambda x: x[1], reverse=True)
    suggested_item_ids = [s[0]["_id"] for s in scored if s[1] > 0][:10]
    suggested_set = set(suggested_item_ids)

    cart_cat_list = list(cart_categories)
    has_starters = any(
        any(k in c for k in ["starter", "starters", "appetizer", "snack"])
        for c in cart_cat_list
    )
    has_mains = any(
        any(k in c for k in ["main", "mains", "curry", "biryani", "rice", "bread"])
        for c in cart_cat_list
    )

    upsell_candidates = []
    if not cart_ids:
        upsell_candidates = [
            i for i in filtered
            if order_counts.get(i["_id"]) or i.get("isTodaysSpecial")
        ]
        upsell_candidates.sort(key=lambda x: order_counts.get(x["_id"], 0), reverse=True)
        upsell_candidates = upsell_candidates[:8]
    elif has_starters:
        upsell_candidates = [
            i for i in filtered
            if any(k in (i.get("category") or "").lower() for k in ["main", "mains", "curry", "biryani", "beverage", "drink"])
        ]
    elif has_mains:
        upsell_candidates = [
            i for i in filtered
            if any(k in (i.get("category") or "").lower() for k in ["side", "bread", "naan", "beverage", "drink"])
        ]
    else:
        upsell_candidates = [i for i in filtered if order_counts.get(i["_id"]) or i.get("isTodaysSpecial")]

    for pid in priority_ids:
        it = item_by_id.get(pid)
        if it and not any(c["_id"] == pid for c in upsell_candidates):
            upsell_candidates.insert(0, it)

    upsell_item_ids = [i["_id"] for i in upsell_candidates if i["_id"] not in suggested_set][:5]

    first_cart_cat = cart_cat_list[0] if cart_cat_list else "order"

    reply = ""
    if not suggested_item_ids:
        reply = f"Hmm, I couldn't find anything for '{q}'. Try something else?" if q else "Type something to search the menu, or ask me what's good!"
    elif len(suggested_item_ids) <= 3:
        reply = f"I found a few options for '{q}' 👇" if q else "Here's what I'd suggest 👇"
    else:
        reply = f"Here's what I'd suggest for '{q}' 🔍" if q else "Here's what I'd suggest 🔍"
    if cart_ids and upsell_item_ids:
        reply += f"\n\nThese pair well with your {first_cart_cat} →"

    if _is_semantic_query(q) and settings.anthropic_api_key and suggested_item_ids:
        try:
            client = AsyncAnthropic(api_key=settings.anthropic_api_key)
            top_names = [item_by_id.get(sid, {}).get("name", "") for sid in suggested_item_ids[:3] if sid in item_by_id]
            resp = await client.messages.create(
                model=settings.primary_model,
                max_tokens=80,
                messages=[{
                    "role": "user",
                    "content": f"User searched: '{q}'. Top matches: {', '.join(top_names)}. Write one friendly sentence (under 15 words) as a restaurant assistant reply. No emojis.",
                }],
            )
            text = ""
            for block in resp.content:
                if hasattr(block, "text"):
                    text += block.text
            if text.strip():
                reply = text.strip()
                if cart_ids and upsell_item_ids:
                    reply += f"\n\nThese pair well with your {first_cart_cat} →"
        except Exception as e:
            log.warning("search_llm_reply_failed", error=str(e))

    return {
        "suggestedItemIds": suggested_item_ids,
        "upsellItemIds": upsell_item_ids,
        "reply": reply,
    }
