"""Customer identity — profile upsert, memory load, segment computation, welcome message."""

from __future__ import annotations

import json

import structlog

from src.services.supabase_client import (
    get_customer_memories,
    get_customer_profile,
    update_customer_profile_memory,
    upsert_customer_profile,
)

log = structlog.get_logger()

# Segment thresholds by visit_count
SEGMENT_BY_VISITS = {
    1: "new",
    2: "casual",
    3: "casual",
    4: "casual",
    5: "regular",
}
SEGMENT_DEFAULT = "regular"  # 6+ visits


def _compute_segment(visit_count: int) -> str:
    """Compute customer segment from visit_count."""
    return SEGMENT_BY_VISITS.get(visit_count, SEGMENT_DEFAULT)


def _as_item_list(raw) -> list:
    if raw is None:
        return []
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except json.JSONDecodeError:
            return []
    return raw if isinstance(raw, list) else []


def build_greeting_payload(
    *,
    visit_count: int,
    display_name: str,
    restaurant_name: str,
    last_order_items: list,
) -> tuple[str, str, bool]:
    """Returns (greeting, subtext, is_returning_customer)."""
    name = (display_name or "").strip() or "there"
    items = _as_item_list(last_order_items)
    is_returning = visit_count > 1 or len(items) > 0
    rn = (restaurant_name or "").strip() or "us"

    if not is_returning:
        return (f"Welcome to {rn}!", "Let's get you something delicious.", False)
    if visit_count == 2:
        return (f"Welcome back, {name}!", "Great to see you again.", True)
    if visit_count < 6:
        return (
            f"Hey, {name}!",
            f"Visit #{visit_count} — good to have you back.",
            True,
        )
    return (
        f"Welcome back, {name}!",
        f"Visit #{visit_count} — one of our regulars.",
        True,
    )


async def identify_customer(
    restaurant_id: str,
    phone_hash: str,
    name: str | None = None,
    *,
    plan_tier: str = "growth",
    restaurant_name: str = "",
) -> dict:
    """
    Identity logic: upsert profile, load memories, compute segment.
    """
    profile = await upsert_customer_profile(restaurant_id, phone_hash, name)
    if not profile:
        return {
            "customer_profile_id": None,
            "segment": "new",
            "visit_count": 0,
            "welcome_message": None,
            "favorites": [],
            "suggestions": [],
            "greeting": None,
            "subtext": None,
            "last_order_items": [],
            "preferred_mood": None,
            "is_returning_customer": False,
        }

    profile_id = str(profile["id"])
    visit_count = int(profile.get("visit_count", 1))
    segment = _compute_segment(visit_count)

    last_order_items = _as_item_list(profile.get("last_order_items"))
    preferred_mood = profile.get("preferred_mood")
    if preferred_mood is not None:
        preferred_mood = str(preferred_mood).strip() or None

    memories = await get_customer_memories(
        profile_id,
        restaurant_id,
        memory_types=["favorite", "allergy", "dislike"],
    )

    favorites = []
    for m in memories:
        if m.get("memory_type") == "favorite":
            content = (m.get("content") or "").strip()
            if content:
                favorites.append(content)

    display_name_for_greeting = (profile.get("name") or name or "").strip()
    greeting, subtext, is_returning_customer = build_greeting_payload(
        visit_count=visit_count,
        display_name=display_name_for_greeting,
        restaurant_name=restaurant_name,
        last_order_items=last_order_items,
    )

    welcome_message = None
    if plan_tier in ("growth", "pro", "enterprise", "custom") and is_returning_customer:
        welcome_message = greeting

    suggestions = favorites[:5]

    return {
        "customer_profile_id": profile_id,
        "segment": segment,
        "visit_count": visit_count,
        "welcome_message": welcome_message,
        "favorites": favorites,
        "suggestions": suggestions,
        "greeting": greeting if plan_tier in ("growth", "pro", "enterprise", "custom") else None,
        "subtext": subtext if plan_tier in ("growth", "pro", "enterprise", "custom") else None,
        "last_order_items": last_order_items,
        "preferred_mood": preferred_mood,
        "is_returning_customer": is_returning_customer,
    }


async def apply_order_to_memory(
    restaurant_id: str,
    phone_hash: str,
    name: str | None,
    order_items: list[dict],
    preferred_mood: str | None = None,
) -> bool:
    """Persist order outcome to customer_profiles (no visit_count change)."""
    return await update_customer_profile_memory(
        restaurant_id,
        phone_hash,
        name,
        order_items,
        preferred_mood=preferred_mood,
    )
