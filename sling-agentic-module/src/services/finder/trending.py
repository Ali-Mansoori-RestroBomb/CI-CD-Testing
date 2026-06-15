"""Cold-start "trending in Mumbai" endpoint.

A3.2 from docs/finder/v0-roadmap.md. When a user opens the PWA without
typing anything, we need to show SOMETHING — top picks that feel
deliberate, not random.

Trending score per doc:
  - first_party_tag_count_30d    × 3.0   (community signal — strongest)
  - cross_source_consensus       × 1.5   (Google + Zomato + Instagram)
  - recency / scrape freshness   × 1.0
  - enrichment_quality           × 0.5
  - rating × log(reviewCount)    × 0.3   (popularity baseline)
  - festival_active_match        × 2.0   (calendar-aware bump during Diwali/Eid/etc.)
  - distance_from_user            penalty (when context lat/lng given)

Cache the top 50 per-area for 1 hour to avoid re-ranking on every cold open.
"""
from __future__ import annotations

import math
import os
import time
from datetime import datetime, timedelta, timezone
from typing import Optional

from motor.motor_asyncio import AsyncIOMotorClient

from src.services.finder.calendar import (
    current_festival, festival_boost_for_doc,
)
from src.services.finder.scoring import _distance_factor, _haversine_km  # reuse
from src.services.finder.photos import hosted_or_raw_photos

# Per-area cache: (area_lower, ts, results)
_TRENDING_CACHE: dict[str, tuple[float, list[dict]]] = {}
_CACHE_TTL_SECONDS = 3600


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


async def _first_party_tag_counts(slugs: list[str]) -> dict[str, int]:
    """Look up the finder_feedback_events 'tag' count in last 30 days per slug.
    Returns {} on any failure — first-party data is bonus signal."""
    if not slugs:
        return {}
    if os.environ.get("FINDER_ANALYTICS_STORE", "mongo").strip().lower() == "mongo":
        from src.services.finder import analytics_store
        return await analytics_store.tag_counts_30d(slugs)
    try:
        sb_url = os.environ.get("SUPABASE_URL")
        sb_key = os.environ.get("SUPABASE_SERVICE_KEY")
        if not (sb_url and sb_key):
            return {}
        from supabase import create_client
        sb = create_client(sb_url, sb_key)
        cutoff = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()
        res = (
            sb.table("finder_feedback_events")
            .select("restaurant_id, type, created_at, auth_user_id")
            .in_("restaurant_id", slugs)
            .eq("type", "tag")
            .gte("created_at", cutoff)
            .filter("auth_user_id", "not.is", "null")
            .execute()
        )
        counts: dict[str, int] = {}
        for row in (res.data or []):
            rid = row.get("restaurant_id")
            # Python-side guard: skip any nulls that slipped through
            if rid and row.get("auth_user_id"):
                counts[rid] = counts.get(rid, 0) + 1
        return counts
    except Exception:
        return {}


def _trending_score(
    doc: dict,
    tag_count: int,
    festival_key: str | None,
    user_lat: float | None,
    user_lng: float | None,
) -> float:
    """Compute the per-doc trending score."""
    attrs = doc.get("attributes") or {}
    sources = doc.get("sources") or {}
    google = sources.get("google") or {}

    score = 0.0

    # First-party community tags (last 30 days) — strongest signal
    score += 3.0 * tag_count

    # Cross-source consensus — count of {google, zomato, instagram} with data
    src_count = sum(
        1 for s in ("google", "zomato", "instagram")
        if sources.get(s) and (
            (sources[s] or {}).get("rating")
            or ((sources[s] or {}).get("reviewCount") or 0) > 0
        )
    )
    score += 1.5 * src_count

    # Scrape freshness — within 14 days = full credit
    fetched = google.get("fetchedAt")
    if fetched:
        try:
            if isinstance(fetched, str):
                fetched = datetime.fromisoformat(fetched.replace("Z", "+00:00"))
            if fetched.tzinfo is None:
                fetched = fetched.replace(tzinfo=timezone.utc)
            age_days = (datetime.now(timezone.utc) - fetched).days
            if age_days <= 14:
                score += 1.0
            elif age_days <= 60:
                score += 0.5
        except Exception:
            pass

    # Enrichment quality (Wave 3 confidence)
    enrich_conf = (attrs.get("enrichment") or {}).get("confidence", 0.5) or 0.5
    score += 0.5 * float(enrich_conf)

    # Popular baseline — rating × log(reviewCount)
    rating = google.get("rating") or 0
    rc = google.get("reviewCount") or 0
    if rating > 0 and rc > 0:
        score += 0.3 * (rating / 5.0) * math.log1p(rc) / math.log1p(1000)

    # Festival match (Diwali → mithai, Ramzan → biryani, etc.)
    if festival_key:
        score += 2.0 * festival_boost_for_doc(festival_key, attrs)

    # Distance penalty — only applied when user provided location
    if user_lat is not None and user_lng is not None:
        df, dkm = _distance_factor(doc, user_lat, user_lng)
        # Trending uses a softer penalty than search — calibrated lower
        # since the user didn't ask for "near me" specifically.
        score += df * 0.5

    return score


async def get_trending(
    area: Optional[str] = None,
    limit: int = 10,
    user_lat: Optional[float] = None,
    user_lng: Optional[float] = None,
) -> list[dict]:
    """Return top N trending docs.

    Caches per-area for 1 hour. Distance-aware queries skip the cache
    (need fresh ranking per location).
    """
    cache_key = (area or "ALL").lower()
    use_cache = user_lat is None  # don't cache distance-aware results

    if use_cache:
        cached = _TRENDING_CACHE.get(cache_key)
        if cached and (time.time() - cached[0]) < _CACHE_TTL_SECONDS:
            return cached[1][:limit]

    db = _db()
    # Mirror the /recommend base filter (orchestrator.build_base_filter):
    # city + status + has-google. Audit finding H2: the previous hard
    # `attributes.enrichment.schema_version: {$exists}` gate returned 0 docs
    # whenever enrichment lagged ingestion (the cold-start launch state),
    # leaving the landing screen empty while /recommend still worked on the
    # same catalog. Enrichment is a soft signal in _trending_score (defaults
    # to 0.5 confidence), so it must not be a hard filter here.
    base_q: dict = {
        "city": "mumbai",
        "status": "active",
        "sources.google": {"$exists": True},
    }
    if area:
        # Use the same spelling tolerance as the recommend orchestrator
        import re as _re
        base_q["$or"] = [
            {"area": {"$regex": _re.escape(area), "$options": "i"}},
            {"subArea": {"$regex": _re.escape(area), "$options": "i"}},
        ]

    # When user provides location, restrict to a 10km bounding box. The
    # /recommend endpoint uses 8km for "near me" — trending is slightly
    # more lenient since the user didn't specifically ask for "near me",
    # they just opened the app.
    if user_lat is not None and user_lng is not None:
        TRENDING_RADIUS_KM = 10.0
        lat_delta = TRENDING_RADIUS_KM / 111.0
        lng_delta = TRENDING_RADIUS_KM / (111.0 * math.cos(math.radians(user_lat)))
        base_q["geo.coordinates.0"] = {  # longitude
            "$gte": user_lng - lng_delta,
            "$lte": user_lng + lng_delta,
        }
        base_q["geo.coordinates.1"] = {  # latitude
            "$gte": user_lat - lat_delta,
            "$lte": user_lat + lat_delta,
        }

    # Pull a generous candidate pool — we rank all then trim
    candidates = await db.finderrestaurants.find(
        base_q,
        {
            "finderSlug": 1, "name": 1, "area": 1, "cuisines": 1,
            "priceBand": 1, "perHeadInr": 1, "geo": 1,
            "attributes": 1, "sources": 1,
        },
    ).limit(500).to_list(length=None)

    if not candidates:
        return []

    slugs = [c["finderSlug"] for c in candidates]
    tag_counts = await _first_party_tag_counts(slugs)
    festival_key = current_festival()

    scored = []
    for d in candidates:
        s = _trending_score(
            d,
            tag_counts.get(d["finderSlug"], 0),
            festival_key,
            user_lat,
            user_lng,
        )
        scored.append((s, d))

    scored.sort(key=lambda x: x[0], reverse=True)
    out = []
    for s, d in scored[:limit]:
        g = (d.get("sources") or {}).get("google") or {}
        photo_urls = hosted_or_raw_photos(g)
        out.append({
            "slug": d["finderSlug"],
            "name": d["name"],
            "area": d.get("area", ""),
            "cuisines": d.get("cuisines", []),
            "priceBand": d.get("priceBand", "mid"),
            "perHeadInr": d.get("perHeadInr"),
            "rating": g.get("rating"),
            "reviewCount": g.get("reviewCount"),
            "photoUrl": photo_urls[0] if photo_urls else None,
            "trendingScore": round(s, 2),
        })

    if use_cache:
        _TRENDING_CACHE[cache_key] = (time.time(), out)

    return out
