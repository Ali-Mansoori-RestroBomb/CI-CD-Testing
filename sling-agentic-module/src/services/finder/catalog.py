"""FinderRestaurant catalog queries against MongoDB."""
from typing import Any
from motor.motor_asyncio import AsyncIOMotorDatabase
from src.models.finder import StructuredQuery


def _build_query(q: StructuredQuery) -> dict[str, Any]:
    filt: dict[str, Any] = {"city": "mumbai", "status": "active"}
    if q.cuisine:
        filt["cuisines"] = {"$in": q.cuisine}
    if q.budget_band:
        filt["priceBand"] = q.budget_band
    if q.dietary:
        filt["dietary"] = {"$in": q.dietary}
    if q.area:
        # Soft area filter — case-insensitive substring match against area or subArea
        filt["$or"] = [
            {"area": {"$regex": q.area, "$options": "i"}},
            {"subArea": {"$regex": q.area, "$options": "i"}},
        ]
    return filt


async def candidate_filter(
    db: AsyncIOMotorDatabase, q: StructuredQuery, limit: int = 100
) -> list[dict]:
    cursor = db.finderrestaurants.find(_build_query(q)).limit(limit)
    return await cursor.to_list(length=limit)


async def loosen_and_retry(
    db: AsyncIOMotorDatabase, q: StructuredQuery, limit: int = 100
) -> tuple[list[dict], str]:
    """If primary filter is empty, drop one constraint at a time.

    Returns (docs, confidence). Confidence is "public-only" when the original
    query matched, "low-match" when a constraint had to be loosened.
    """
    docs = await candidate_filter(db, q, limit)
    if docs:
        return docs, "public-only"
    # Drop price band
    relaxed = q.model_copy(update={"budget_band": None})
    docs = await candidate_filter(db, relaxed, limit)
    if docs:
        return docs, "low-match"
    # Drop cuisine
    relaxed = relaxed.model_copy(update={"cuisine": []})
    docs = await candidate_filter(db, relaxed, limit)
    if docs:
        return docs, "low-match"
    # Drop area
    relaxed = relaxed.model_copy(update={"area": None})
    return await candidate_filter(db, relaxed, limit), "low-match"
