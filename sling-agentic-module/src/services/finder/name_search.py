"""Finder name search — typo-tolerant as-you-type lookup (deep-dive P2, Task 1).

Atlas Search path: an `$search` autocomplete (edgeGram) + single-edit fuzzy
over the `finder_name_search` index on `finderrestaurants`, followed by a
`$match` that requires the doc to carry a Google source.

The Google-source filter is load-bearing: ~2,255 docs are OSM-only stubs
(name only, no reviews/detail) and ~39% of those duplicate a richer Google
doc by name. Filtering to `sources.google` exists means results are always
rich AND the thin OSM dups can never surface.

No LLM, no spend, no PII — pure index lookup.

Index setup (one-time, idempotent): `scripts/ensure_search_index.py`.
"""
from __future__ import annotations

from typing import Any

from src.services.finder.photos import hosted_or_raw_photos

SEARCH_INDEX_NAME = "finder_name_search"
_MIN_QUERY_LEN = 2


def _build_pipeline(q: str, limit: int) -> list[dict[str, Any]]:
    """Atlas Search autocomplete + fuzzy, filtered to Google-sourced docs.

    The `$match` for `sources.google` runs AFTER `$search` (simpler + reliable
    than encoding the existence check inside `$search`), so the thin OSM-only
    stubs/dups never surface.
    """
    return [
        {
            "$search": {
                "index": SEARCH_INDEX_NAME,
                "autocomplete": {
                    "query": q,
                    "path": "name",
                    "fuzzy": {"maxEdits": 1},
                },
            }
        },
        # Google-source filter — keep ONLY rich, Google-sourced docs.
        {"$match": {"sources.google": {"$exists": True}}},
        {"$limit": limit},
        {
            "$project": {
                "_id": 0,
                "finderSlug": 1,
                "name": 1,
                "area": 1,
                "priceBand": 1,
                "sources.google.rating": 1,
                "sources.google.photoUrlsHosted": {"$slice": ["$sources.google.photoUrlsHosted", 1]},
                "sources.google.photoUrls": {"$slice": ["$sources.google.photoUrls", 1]},
            }
        },
    ]


def _to_result(d: dict[str, Any]) -> dict[str, Any]:
    """Map a raw catalog doc to the public search-result shape.

    Defensive on every field — a malformed doc yields Nones, never raises.
    """
    g = ((d.get("sources") or {}).get("google")) or {}
    photos = hosted_or_raw_photos(g)
    return {
        "slug": d.get("finderSlug"),
        "name": d.get("name"),
        "area": d.get("area"),
        "rating": g.get("rating"),
        "photoUrl": photos[0] if photos else None,
        "priceBand": d.get("priceBand"),
    }


async def search_restaurants(coll, q: str, limit: int = 8) -> list[dict[str, Any]]:
    """Typo-tolerant name search, filtered to Google-sourced restaurants.

    Empty-guard: queries shorter than 2 chars return `[]` WITHOUT touching the
    DB. Otherwise issues the Atlas Search pipeline (autocomplete + fuzzy +
    google-source `$match`) and maps each survivor to the public shape.

    `coll` is the `finderrestaurants` collection (motor in prod; any object
    exposing `.aggregate(pipeline) -> cursor` with an async `.to_list()` in
    tests).
    """
    q = (q or "").strip()
    if len(q) < _MIN_QUERY_LEN:
        return []

    pipeline = _build_pipeline(q, limit)
    cursor = coll.aggregate(pipeline)
    docs = await cursor.to_list(length=limit)
    return [_to_result(d) for d in docs]
