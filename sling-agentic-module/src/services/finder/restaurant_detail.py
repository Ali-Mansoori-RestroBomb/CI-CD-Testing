"""GET /finder/restaurant/:slug — return the full FinderRestaurant doc."""
from urllib.parse import quote_plus

from motor.motor_asyncio import AsyncIOMotorClient

from src.services.finder.photos import hosted_or_raw_photos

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
    return public_detail(doc, booking)


# ---------------------------------------------------------------------------
# public_detail — explicit WHITELIST (replaces the old blacklist _public_doc).
#
# Only fields the PWA actually renders are included. Internal signals
# (placeId, geo/coordinates, raw scrape sources, enrichment model metadata,
# ranking scores, raw review IDs) are NEVER returned to anonymous callers.
#
# SECURITY (audit EXPOSURE-1): This is the canonical output shape for
# GET /finder/restaurant/{slug}. Any new field added to FinderRestaurant MUST
# be explicitly added here before it appears in the public response.
# ---------------------------------------------------------------------------
def public_detail(doc: dict, booking: dict | None = None) -> dict:
    """Build the public-safe whitelist response for a single restaurant doc.

    Parameters
    ----------
    doc:
        Raw MongoDB FinderRestaurant document (may include _id, geo, placeId,
        sources with full scrape data, enrichment internals, etc.).
    booking:
        Pre-computed BookingUrls dict (tel/directions/zomato/whatsapp/…).
        When omitted the bookingUrls key is set to {}.
    """
    if booking is None:
        booking = {}

    g: dict = {}
    raw_sources = doc.get("sources")
    if isinstance(raw_sources, dict):
        raw_g = raw_sources.get("google")
        if isinstance(raw_g, dict):
            g = raw_g

    attrs: dict = doc.get("attributes") or {}

    # ── Google-sourced public fields ────────────────────────────────────────
    # photoUrls — full list for PhotoGallery; no placeId is in this list.
    photo_urls: list = hosted_or_raw_photos(g)

    # ── Review synthesis (folded enrichment field) ──────────────────────────
    # Added later by the v7 enrichment fold — NOT yet in the schema. Read it
    # DEFENSIVELY so the page works NOW with synthesis absent and lights up
    # later. Null when absent or not a dict.
    rs = attrs.get("review_synthesis")
    review_synthesis = None
    if isinstance(rs, dict):
        review_synthesis = {
            "whatPeopleSay": rs.get("what_people_say") or None,
            "whatToOrder": [
                {"dish": x.get("dish"), "why": x.get("why")}
                for x in (rs.get("what_to_order") or [])
                if isinstance(x, dict) and x.get("dish")
            ],
            "headsUp": [s for s in (rs.get("heads_up") or []) if isinstance(s, str)],
            "basedOnReviewCount": rs.get("based_on_review_count"),
        }

    # Google reviews deep-link: prefer the stored place URL (from the
    # about-backfill, sources.google.url), else a name+area Maps search URL.
    google_reviews_url = g.get("url") or (
        "https://www.google.com/maps/search/?api=1&query="
        + quote_plus(f"{doc.get('name', '')} {doc.get('area', '')}".strip())
    )

    # reviews — NOT included in the public whitelist.
    # Raw scrape reviews can contain Google reviewer IDs, profile URLs, and
    # other PII that we have no licence to re-publish (audit EXPOSURE-1).
    # The PWA's review preview block (RestaurantRoute.jsx lines 376-397) will
    # silently hide when google.reviews is absent — it guards on
    # `google.reviews?.length > 0`. This is an intentional trade-off: the
    # security benefit outweighs the cosmetic loss of 3 short review snippets.

    # ── Build the whitelisted output ────────────────────────────────────────
    out: dict = {
        # Identity
        "slug": doc.get("finderSlug"),
        "name": doc.get("name"),
        "area": doc.get("area"),
        "cuisines": doc.get("cuisines") or [],

        # Pricing
        "priceBand": doc.get("priceBand"),
        "perHeadInr": doc.get("perHeadInr"),

        # Google ratings (hoisted to top-level for convenience + test compat)
        "rating": g.get("rating"),
        "reviewCount": g.get("reviewCount"),

        # First photo (used by VibeCard as top-level photoUrl)
        "photoUrl": photo_urls[0] if photo_urls else None,

        # Review synthesis (null until the v7 fold populates it) + Google deep-link
        "reviewSynthesis": review_synthesis,
        "googleReviewsUrl": google_reviews_url,

        # Action-sheet URLs (built server-side from placeId/geo; never leak
        # the raw coordinates or placeId in this object)
        "bookingUrls": booking,

        # ── Public attributes (LLM-enriched, non-sensitive) ─────────────────
        "signatureDishes": (attrs.get("signature_dishes") or [])[:5],
        "ambience": (attrs.get("ambience") or [])[:8],

        # Boolean/categorical vibe attributes the PWA renders as pills
        "bar": attrs.get("bar"),
        "live_music": attrs.get("live_music"),
        "outdoor": attrs.get("outdoor"),
        "noise_level": attrs.get("noise_level"),
        "group_friendly": attrs.get("group_friendly"),
        "serves_as": attrs.get("serves_as") or [],
        "must_try_dish": attrs.get("must_try_dish"),

        # Enrichment confidence (rendered as "confidence N%" in the PWA).
        # Only confidence is public; schema_version / enriched_at / model
        # artifacts are internal and intentionally excluded.
        "enrichmentConfidence": (attrs.get("enrichment") or {}).get("confidence"),

        # ── Google public display data ───────────────────────────────────────
        # These are exposed under a top-level "google" key (not "sources") so
        # the raw sources blob (incl. placeId, fetchedAt, raw review IDs) can
        # never be accidentally leaked by future blacklist gaps.
        #
        # PWA migration note: RestaurantRoute.jsx reads these as
        #   `const google = doc?.sources?.google || {}`
        # After this whitelist change the PWA must read `doc?.google || {}`
        # instead. All other access paths (doc.sources?.google?.X) become
        # doc.google?.X. See EXPOSURE-1 in the audit notes.
        "google": {
            "rating": g.get("rating"),
            "reviewCount": g.get("reviewCount"),
            "priceRange": g.get("priceRange"),
            "description": g.get("description"),
            "photoUrls": photo_urls,
            "openHours": g.get("openHours") or {},
            "website": g.get("website"),
            # reviews intentionally omitted — see comment above.
        },
    }

    # Drop None-valued optional fields to keep the payload lean, but keep
    # falsy booleans (False is meaningful) and empty lists/dicts.
    return {k: v for k, v in out.items() if v is not None or k in (
        "bookingUrls", "google", "cuisines", "ambience", "signatureDishes",
        "serves_as", "reviews", "reviewSynthesis",
    )}


# ---------------------------------------------------------------------------
# _public_doc — DEPRECATED.  Kept only for any callers outside this module
# that haven't been migrated yet.  New code must call public_detail() directly.
# ---------------------------------------------------------------------------
def _public_doc(doc: dict, booking: dict) -> dict:  # pragma: no cover
    return public_detail(doc, booking)
