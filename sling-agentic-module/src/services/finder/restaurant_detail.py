"""GET /finder/restaurant/:slug — return the full FinderRestaurant doc."""
from motor.motor_asyncio import AsyncIOMotorClient

_client: AsyncIOMotorClient | None = None


def _db():
    global _client
    if _client is None:
        from src.config.settings import settings

        kwargs = {"serverSelectionTimeoutMS": 5000}
        if getattr(settings, "mongodb_tls_skip_verify", False):
            kwargs["tlsAllowInvalidCertificates"] = True
        _client = AsyncIOMotorClient(settings.mongodb_uri, **kwargs)
    return _client.get_default_database()


async def get_restaurant(slug: str) -> dict | None:
    doc = await _db().finderrestaurants.find_one({"finderSlug": slug})
    if not doc:
        return None
    doc["_id"] = str(doc["_id"])
    # v3.2 — attach bookingUrls for the action sheet. Same builder the
    # recommend response uses so the PWA renders the same buttons on the
    # detail page as on the recommendation card.
    from src.services.finder.orchestrator import _booking_urls
    doc["bookingUrls"] = _booking_urls(doc).model_dump(exclude_none=True)
    return doc
