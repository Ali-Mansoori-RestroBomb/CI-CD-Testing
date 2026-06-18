"""Data-derived food-category grounding list for the LLM intent resolver.

The catalog's `cuisines` field is Google place categories (~1,459 distinct,
many non-food). This derives the canonical FOOD categories (most common first)
so the resolver can be told "map to categories that actually exist" — without us
hand-writing any phrasing map. Reuses the existing non-food filter.
"""
from src.services.finder.orchestrator import _NON_FOOD_CATEGORY_RE


def _is_food_category(c: str) -> bool:
    return bool(c) and not _NON_FOOD_CATEGORY_RE.search(c)


async def food_categories(db, limit: int = 60) -> list[str]:
    """Top `limit` food cuisine categories, lowercased, most-common-first.
    Best-effort: returns [] on any error (resolver still works without grounding)."""
    try:
        pipeline = [
            {"$unwind": "$cuisines"},
            {"$group": {"_id": "$cuisines", "n": {"$sum": 1}}},
            {"$sort": {"n": -1}},
        ]
        out: list[str] = []
        async for row in db.finderrestaurants.aggregate(pipeline):
            cat = row.get("_id")
            if _is_food_category(cat):
                out.append(cat.lower())
            if len(out) >= limit:
                break
        return out
    except Exception:  # noqa: BLE001 — grounding is never load-bearing
        return []
