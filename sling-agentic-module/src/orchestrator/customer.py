"""Customer identity — profile upsert, memory load, segment computation, welcome message."""

from __future__ import annotations

import structlog

from src.services.supabase_client import get_customer_memories, get_customer_profile, upsert_customer_profile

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


async def identify_customer(
    restaurant_id: str,
    phone_hash: str,
    name: str | None = None,
    *,
    plan_tier: str = "growth",
) -> dict:
    """
    Identity logic: upsert profile, load memories, compute segment.
    Returns { customer_profile_id, segment, visit_count, welcome_message?, favorites[], suggestions[] }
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
        }

    profile_id = str(profile["id"])
    visit_count = int(profile.get("visit_count", 1))
    segment = _compute_segment(visit_count)

    # Update segment in DB if we computed it (optional optimization)
    # For now we don't persist segment from this logic - it could be done by a separate job.

    # Load memories (favorites, allergies, dislikes)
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
                favorites.append(content)  # Could be item name or ID

    welcome_message = None
    if plan_tier in ("growth", "pro", "enterprise") and visit_count > 1:
        welcome_message = f"Welcome back! We're glad to see you again."

    # Suggestions: from favorites for now; Node can merge order-based suggestions
    suggestions = favorites[:5]

    return {
        "customer_profile_id": profile_id,
        "segment": segment,
        "visit_count": visit_count,
        "welcome_message": welcome_message,
        "favorites": favorites,
        "suggestions": suggestions,
    }
