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
    # Compute the action-sheet URLs first — _booking_urls reads placeId/geo,
    # which we then strip from the public payload.
    from src.services.finder.orchestrator import _booking_urls
    booking = _booking_urls(doc).model_dump(exclude_none=True)
    return _public_doc(doc, booking)


# Internal scraping-methodology / bookkeeping fields that the anonymous PWA
# never renders. Stripped from /finder/restaurant/:slug so we don't disclose
# Google placeIds, scrape timestamps, the enrichment model, or sampled review
# IDs to the public (audit L1). Blacklist (not whitelist) so a field the detail
# page DOES render is never accidentally dropped.
def _public_doc(doc: dict, booking: dict) -> dict:
    out = dict(doc)
    for k in ("_id", "city", "status", "createdAt", "updatedAt"):
        out.pop(k, None)

    sources = out.get("sources")
    if isinstance(sources, dict):
        g = sources.get("google")
        if isinstance(g, dict):
            g = dict(g)
            g.pop("placeId", None)
            g.pop("fetchedAt", None)
            out["sources"] = {**sources, "google": g}

    attrs = out.get("attributes")
    if isinstance(attrs, dict):
        attrs = dict(attrs)
        enr = attrs.get("enrichment")
        if isinstance(enr, dict):
            # Keep only the confidence the PWA renders; drop source (model),
            # sampled_review_ids, enriched_at, schema_version internals.
            attrs["enrichment"] = {"confidence": enr.get("confidence")}
        out["attributes"] = attrs

    out["bookingUrls"] = booking
    return out
