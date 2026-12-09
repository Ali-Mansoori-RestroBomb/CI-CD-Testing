"""Suppress OSM-only stubs that DUPLICATE a co-located Google-sourced doc.

⚠️  THE ONE RULE: a dup requires BOTH a normalized-name match AND geo proximity
    (~150m). Name alone is too loose — two "Starbucks" in different areas are NOT
    duplicates. We only suppress when the SAME physical place was scraped twice.

`finderrestaurants` holds ~2,255 OSM-only stubs (`sources.osm` present,
`sources.google` absent) — thin docs (name + area + geo, no reviews). When one
sits within ~150m of a same-named Google-sourced doc, it's the poorer twin of the
same place. We SOFT-suppress the OSM stub:

    status      -> "inactive"
    supersededBy -> <google finderSlug or str(_id)>
    supersededAt -> utcnow
    inactiveReason -> "osm_dup_of_google"   (mirrors backfill_areas convention)

This is REVERSIBLE (a later pass could un-suppress by clearing these fields) and
NEVER hard-deletes. Existing active queries (`status: "active"`) immediately stop
returning the stub.

NON-NEGOTIABLES:
  • NEVER modify the Google doc — it's the richer twin we keep.
  • NEVER suppress without BOTH name + geo match (no geo, or name-only → leave it;
    it may be genuine coverage Google missed).
  • DRY-RUN FIRST: default mode counts + samples + writes NOTHING. The operator
    must pass `--apply` to write.

Geo shape (verified against a real doc 2026-06-03):
    geo = {"type": "Point", "coordinates": [lng, lat]}   # NOTE: [lng, lat] order

Efficiency: `name` isn't indexed, so for each OSM stub we run a coarse
case-insensitive exact-name `find` filtered to Google docs, then re-check the
match in Python with `_norm_name` (exact) + `_haversine_m` (geo gate). Correct
over fast — 2,255 stubs is fine for a one-shot maintenance pass.
"""
import argparse
import asyncio
import logging
import math
import os
import re
import unicodedata
from datetime import datetime, timezone

import certifi
from motor.motor_asyncio import AsyncIOMotorClient

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("dedup_osm_stubs")

DEFAULT_RADIUS_M = 150
INACTIVE_REASON = "osm_dup_of_google"

_PUNCT_RE = re.compile(r"[^a-z0-9]+")


# ── Pure helpers ────────────────────────────────────────────────────────────
def _norm_name(s: str | None) -> str:
    """Lowercase, strip diacritics + punctuation, collapse whitespace.

    "  Café Andora!! " and "cafe andora" both -> "cafe andora".
    """
    if not s:
        return ""
    # decompose accents then drop the combining marks
    s = unicodedata.normalize("NFKD", str(s))
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = s.lower()
    s = _PUNCT_RE.sub(" ", s)
    return " ".join(s.split())


def _haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Great-circle distance in METERS between two lat/lng points."""
    r = 6371000.0  # earth radius (m)
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


def _coords(doc: dict) -> tuple[float, float] | None:
    """Return (lat, lng) from a doc's GeoJSON `geo`, or None if absent/zero.

    geo.coordinates is [lng, lat]. Treats (0,0) as "no geo" (the Zomato JSON-LD
    no-geo sentinel) so we never proximity-match against a degenerate point.
    """
    geo = doc.get("geo") or {}
    coords = geo.get("coordinates") if isinstance(geo, dict) else None
    if not coords or len(coords) < 2:
        return None
    lng, lat = coords[0], coords[1]
    if lat is None or lng is None:
        return None
    if lat == 0.0 and lng == 0.0:
        return None
    return float(lat), float(lng)


# ── Candidate match ─────────────────────────────────────────────────────────
def find_duplicate_google(coll, osm_doc: dict, radius_m: int = DEFAULT_RADIUS_M):
    """Return the Google-sourced doc that duplicates `osm_doc`, or None.

    A match requires BOTH:
      • `_norm_name` equality, AND
      • `_haversine_m` <= radius_m.

    Returns None immediately if the OSM doc has no usable geo (no geo, or (0,0)).
    Queries Google candidates by a case-insensitive exact-name filter, then
    re-verifies name (normalized, exact) + geo (haversine) in Python so chains
    in different areas never collapse.
    """
    osm_geo = _coords(osm_doc)
    if osm_geo is None:
        return None  # no geo → never suppress (might be genuine coverage)
    osm_lat, osm_lng = osm_geo

    norm = _norm_name(osm_doc.get("name"))
    if not norm:
        return None

    name = osm_doc.get("name") or ""
    # Coarse candidate query: google docs whose name matches case-insensitively.
    # We anchor (^...$) on the escaped raw name; exactness is then re-confirmed
    # with _norm_name below (the regex is just a cheap pre-filter).
    name_re = {"$regex": f"^{re.escape(name)}$", "$options": "i"}
    query = {"sources.google": {"$exists": True}, "name": name_re}

    cursor = coll.find(query)
    # support both sync (list) and async (cursor.to_list) collections
    if hasattr(cursor, "to_list"):
        candidates = None  # filled by caller via async path; see _iter_candidates
        raise RuntimeError(
            "find_duplicate_google given an async collection; use the async helper"
        )
    candidates = list(cursor)

    return _pick_match(candidates, norm, osm_lat, osm_lng, radius_m)


def _pick_match(candidates, norm, osm_lat, osm_lng, radius_m):
    """Among google candidates, return the first whose normalized name matches
    AND is within radius_m. Pure — shared by the sync + async paths."""
    for g in candidates:
        if _norm_name(g.get("name")) != norm:
            continue
        g_geo = _coords(g)
        if g_geo is None:
            continue
        if _haversine_m(osm_lat, osm_lng, g_geo[0], g_geo[1]) <= radius_m:
            return g
    return None


async def _find_duplicate_google_async(coll, osm_doc, radius_m):
    """Async twin of find_duplicate_google for motor/async-mock collections."""
    osm_geo = _coords(osm_doc)
    if osm_geo is None:
        return None
    osm_lat, osm_lng = osm_geo
    norm = _norm_name(osm_doc.get("name"))
    if not norm:
        return None

    name = osm_doc.get("name") or ""
    name_re = {"$regex": f"^{re.escape(name)}$", "$options": "i"}
    query = {"sources.google": {"$exists": True}, "name": name_re}
    cursor = coll.find(query)
    candidates = await cursor.to_list(length=None)
    return _pick_match(candidates, norm, osm_lat, osm_lng, radius_m)


# ── Orchestration ───────────────────────────────────────────────────────────
async def suppress_osm_duplicates(
    coll, *, dry_run: bool = True, limit: int | None = None, radius_m: int = DEFAULT_RADIUS_M
) -> dict:
    """Scan OSM-only stubs; soft-suppress those duplicating a co-located Google doc.

    Iterates docs with `sources.osm` present, `sources.google` absent, and
    `status != "inactive"`. For each, find the co-located same-name Google doc.
    When found and NOT dry_run, issue exactly ONE update_one against the OSM
    stub's _id setting status/supersededBy/supersededAt/inactiveReason. The
    Google doc is NEVER updated.

    dry_run=True (default) detects + reports but writes NOTHING (suppressed=0).

    Returns {scanned, duplicates, suppressed} and logs a sample loudly.
    """
    osm_query = {
        "sources.osm": {"$exists": True},
        "sources.google": {"$exists": False},
        "status": {"$ne": "inactive"},
    }
    cursor = coll.find(osm_query)
    if limit:
        cursor = cursor.limit(limit)
    osm_docs = await cursor.to_list(length=None)

    scanned = 0
    duplicates = 0
    suppressed = 0
    sample: list[dict] = []

    for osm in osm_docs:
        scanned += 1
        g = await _find_duplicate_google_async(coll, osm, radius_m)
        if g is None:
            continue
        duplicates += 1
        superseded_by = g.get("finderSlug") or str(g["_id"])
        if len(sample) < 20:
            sample.append(
                {
                    "osm_id": str(osm["_id"]),
                    "name": osm.get("name"),
                    "area": osm.get("area"),
                    "supersededBy": superseded_by,
                }
            )
        if not dry_run:
            await coll.update_one(
                {"_id": osm["_id"]},
                {
                    "$set": {
                        "status": "inactive",
                        "supersededBy": superseded_by,
                        "supersededAt": datetime.now(timezone.utc),
                        "inactiveReason": INACTIVE_REASON,
                    }
                },
            )
            suppressed += 1

    mode = "APPLY" if not dry_run else "DRY-RUN"
    log.info(
        "[%s] scanned=%d duplicates=%d suppressed=%d (radius=%dm)",
        mode,
        scanned,
        duplicates,
        suppressed,
        radius_m,
    )
    if sample:
        log.info("[%s] sample of OSM stubs that %s:", mode, "WOULD be suppressed" if dry_run else "were suppressed")
        for s in sample:
            log.info(
                "  - %s (%s, %s)  ->  supersededBy=%s",
                s["name"],
                s["area"],
                s["osm_id"],
                s["supersededBy"],
            )
    if dry_run and duplicates:
        log.warning(
            "[DRY-RUN] %d OSM stub(s) WOULD be suppressed. Re-run with --apply to write.",
            duplicates,
        )

    return {"scanned": scanned, "duplicates": duplicates, "suppressed": suppressed}


async def main() -> None:
    parser = argparse.ArgumentParser(
        description="Suppress OSM-only stubs that duplicate a co-located Google doc "
        "(name + geo match, reversible soft-suppress, dry-run by default)."
    )
    parser.add_argument(
        "--apply",
        action="store_true",
        help="WRITE the suppressions. Default is DRY-RUN (writes nothing).",
    )
    parser.add_argument(
        "--limit", type=int, help="Cap the number of OSM stubs scanned (testing)."
    )
    parser.add_argument(
        "--radius",
        type=int,
        default=DEFAULT_RADIUS_M,
        help=f"Geo-proximity radius in meters (default {DEFAULT_RADIUS_M}).",
    )
    args = parser.parse_args()

    mongo_uri = os.environ.get("MONGODB_URI") or os.environ.get("MONGO_URL")
    if not mongo_uri:
        from src.config.settings import settings

        mongo_uri = settings.mongodb_uri
    if not mongo_uri:
        parser.error("MONGODB_URI not set")

    client = AsyncIOMotorClient(mongo_uri, tlsCAFile=certifi.where())
    db = client.get_default_database()

    if not args.apply:
        log.warning("DRY-RUN mode — no writes. Pass --apply to suppress for real.")

    res = await suppress_osm_duplicates(
        db.finderrestaurants,
        dry_run=not args.apply,
        limit=args.limit,
        radius_m=args.radius,
    )
    log.info("done: %s", res)


if __name__ == "__main__":
    asyncio.run(main())
