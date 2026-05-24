"""Persist merged restaurant docs to MongoDB FinderRestaurant collection."""
from datetime import datetime
from motor.motor_asyncio import AsyncIOMotorCollection

async def upsert_restaurant(collection: AsyncIOMotorCollection, doc: dict) -> dict:
    doc["updatedAt"] = datetime.utcnow()
    res = await collection.update_one(
        {"finderSlug": doc["finderSlug"]},
        {"$set": doc, "$setOnInsert": {"createdAt": doc.get("createdAt", datetime.utcnow())}},
        upsert=True
    )
    return {
        "matched": res.matched_count,
        "upserted_id": str(res.upserted_id) if res.upserted_id else None,
        "slug": doc["finderSlug"]
    }

async def attach_enrichment(collection: AsyncIOMotorCollection, finder_slug: str, attrs) -> None:
    """attrs is an EnrichedAttributes instance — write to attributes field."""
    await collection.update_one(
        {"finderSlug": finder_slug},
        {"$set": {"attributes": attrs.model_dump()}}
    )
