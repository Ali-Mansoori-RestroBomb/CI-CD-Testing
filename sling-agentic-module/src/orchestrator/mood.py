"""Smart Mood Engine — deterministic-first orchestrator for mood-based menu suggestions."""

from __future__ import annotations

import datetime
import structlog
from typing import Any

from src.tools.menu_tools import query_menu_items

log = structlog.get_logger()

# PRD mood keys -> keyword filters for category/description matching (from moodPresets.service.js)
MOOD_KEYWORDS = {
    "celebratory": ["special", "chef", "signature", "premium", "dessert", "sweet", "cake"],
    "light_easy": ["salad", "soup", "light", "fresh", "starter", "bowl"],
    "adventurous": ["spicy", "hot", "exotic", "fusion", "special", "chef"],
    "comfort_food": ["comfort", "classic", "mash", "pasta", "grill", "roast"],
    "healthy": ["salad", "soup", "vegan", "grill", "steam", "fresh", "organic"],
    "quick_bite": ["snack", "quick", "bite", "starter", "small", "light"],
}


def _matches_mood(item: dict, mood_key: str, mood_text: str | None) -> bool:
    """Check if item matches mood via keywords in category, name, description."""
    if mood_text and len(mood_text.strip()) > 0:
        # Custom text mood: simple keyword match
        terms = mood_text.lower().split()
        name = (item.get("name") or "").lower()
        desc = (item.get("description") or "").lower()
        cat = (item.get("category") or "").lower()
        for t in terms:
            if len(t) >= 2 and (t in name or t in desc or t in cat):
                return True
        return len(terms) == 0  # empty = match all

    keywords = MOOD_KEYWORDS.get(mood_key, [])
    if not keywords:
        return True

    name = (item.get("name") or "").lower()
    desc = (item.get("description") or "").lower()
    cat = (item.get("category") or "").lower()
    combined = f"{name} {desc} {cat}"
    return any(kw in combined for kw in keywords)


def _score_item(
    item: dict,
    mood_key: str,
    hour: int,
    is_today_special: bool = False,
) -> float:
    """Score item for mood relevance. Higher = better match."""
    score = 1.0
    if item.get("avgRating", 0) >= 4.0:
        score += 2.0
    if item.get("isTodaysSpecial") or is_today_special:
        score += 3.0
    if item.get("isChefSpecial"):
        score += 2.0
    if item.get("reviewCount", 0) > 5:
        score += 1.0
    # Time-of-day boost
    if 5 <= hour < 11 and _cat_matches(item.get("category", ""), ["breakfast", "tea", "coffee", "beverage"]):
        score += 2.0
    if hour >= 17 or hour < 22:
        if _cat_matches(item.get("category", ""), ["dessert", "sweet", "beverage", "drink"]):
            score += 2.0
    return score


def _cat_matches(cat: str, keywords: list[str]) -> bool:
    c = (cat or "").lower()
    return any(kw in c for kw in keywords)


async def get_mood_suggestions(
    restaurant_id: str,
    mood_key_or_text: str,
    dietary: list[str] | None = None,
    customer_phone_hash: str | None = None,
    plan_tier: str = "growth",
) -> tuple[list[dict], bool]:
    """
    Get mood-based menu suggestions. Deterministic-first with optional LLM fallback.
    Returns (suggestions, personalized).
    Each suggestion: { item_id, name, price, reason, score, imageUrl? }
    """
    dietary = dietary or []
    mood_key = mood_key_or_text.strip().lower().replace(" ", "_") if mood_key_or_text else ""
    is_custom_text = mood_key not in MOOD_KEYWORDS and len(mood_key_or_text.strip()) > 0

    items = await query_menu_items(
        restaurant_id,
        dietary=dietary if dietary else None,
        available_only=True,
        limit=80,
        sort_by_rating=True,
    )
    if not items:
        return [], False

    now = datetime.datetime.now()
    hour = now.hour
    tz = "Asia/Kolkata"

    # Filter by mood
    pool = [i for i in items if _matches_mood(i, mood_key, mood_key_or_text if is_custom_text else None)]
    if len(pool) < 3 and not is_custom_text:
        pool = items
    elif len(pool) < 3 and is_custom_text:
        pool = items

    # Score and sort
    scored = [
        (item, _score_item(item, mood_key, hour, item.get("isTodaysSpecial", False)))
        for item in pool
    ]
    scored.sort(key=lambda x: x[1], reverse=True)
    top = scored[:8]

    suggestions = []
    for item, sc in top[:4]:
        item_id = item.get("_id") or item.get("id")
        if isinstance(item_id, dict) and "$oid" in item_id:
            item_id = item_id["$oid"]
        price = item.get("price", 0)
        if item.get("priceVariants") and len(item["priceVariants"]) > 0:
            price = item["priceVariants"][0].get("price", price)
        suggestions.append({
            "item_id": str(item_id),
            "name": item.get("name", ""),
            "price": float(price),
            "reason": _make_reason(item, mood_key, is_custom_text),
            "score": round(sc, 2),
            "imageUrl": item.get("imageUrl"),
        })

    personalized = bool(customer_phone_hash and plan_tier and plan_tier.lower() in ("growth", "pro", "enterprise"))
    return suggestions, personalized


def _make_reason(item: dict, mood_key: str, is_custom: bool) -> str:
    """Generate short reason string for suggestion."""
    if item.get("avgRating", 0) >= 4.5:
        return "Loved by our guests"
    if item.get("isTodaysSpecial"):
        return "Today's special"
    if item.get("isChefSpecial"):
        return "Chef's recommendation"
    if mood_key == "celebratory":
        return "Perfect for celebrating"
    if mood_key == "light_easy":
        return "Light and satisfying"
    if mood_key == "healthy":
        return "Great healthy choice"
    if mood_key == "comfort_food":
        return "Comfort in every bite"
    if mood_key == "quick_bite":
        return "Quick and delicious"
    if mood_key == "adventurous":
        return "For the adventurous palate"
    return "Great for your mood"
