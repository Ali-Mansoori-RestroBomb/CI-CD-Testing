"""GET /finder/restaurant/:slug — return the full FinderRestaurant doc."""
import os

import certifi
from motor.motor_asyncio import AsyncIOMotorClient

_client: AsyncIOMotorClient | None = None


def _db():
    global _client
    if _client is None:
        uri = (
            os.environ.get("MONGODB_URI")
            or os.environ.get("MONGO_URL", "mongodb://localhost:27017/restrobomb")
        )
        _client = AsyncIOMotorClient(uri, tlsCAFile=certifi.where())
    return _client.get_default_database()


async def get_restaurant(slug: str) -> dict | None:
    doc = await _db().finderrestaurants.find_one({"finderSlug": slug})
    if not doc:
        return None
    doc["_id"] = str(doc["_id"])
    return doc
