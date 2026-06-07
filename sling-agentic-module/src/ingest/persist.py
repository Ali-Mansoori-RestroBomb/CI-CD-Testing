"""Persist merged restaurant docs to MongoDB FinderRestaurant collection."""
import logging
from datetime import datetime
from motor.motor_asyncio import AsyncIOMotorCollection

log = logging.getLogger(__name__)

async def upsert_restaurant(collection: AsyncIOMotorCollection, doc: dict) -> dict:
    # Defence-in-depth: refuse to persist a doc that carries a paid-placement
    # flag. The upstream promo_filter in seed_mumbai_catalog should have
    # caught this already; this is the backstop so any future bug in the
    # filter can't put paid listings into the catalog with platform bias.
    # See docs/finder/v0-ranking-spec.md §"What gets dropped at ingestion".
    if doc.get("is_promoted"):
        log.warning(
            "refusing to persist promoted listing: name=%s slug=%s",
            doc.get("name"), doc.get("finderSlug"),
        )
        return {"matched": 0, "upserted_id": None, "slug": doc.get("finderSlug"), "skipped": "promoted"}

    # Mongo refuses the same path in $set and $setOnInsert, so pull createdAt
    # out of the $set payload and let $setOnInsert own it (or fall back to now()).
    created_at = doc.pop("createdAt", None) or datetime.utcnow()
    doc["updatedAt"] = datetime.utcnow()
    res = await collection.update_one(
        {"finderSlug": doc["finderSlug"]},
        {"$set": doc, "$setOnInsert": {"createdAt": created_at}},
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
