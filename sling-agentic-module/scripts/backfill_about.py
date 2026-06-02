"""SURGICAL no-clobber Google `about` metadata backfill.

⚠️  THE ONE RULE: NEVER clobber the deep review set.

`src/ingest/persist.py::upsert_restaurant` does `{"$set": doc}` which replaces the
ENTIRE `sources` subtree — that would WIPE `sources.google.reviews`,
`reviewHistogram`, `popularTimes`, and `photoUrls` (3 days of deep-review scraping).

This backfill therefore NEVER calls `upsert_restaurant`. It re-scrapes places
metadata-only (NO `-extra-reviews`), matches each returned record to an existing
doc by `sources.google.placeId`, and writes ONLY dotted-path `$set`s under
`sources.google.*` for the about-derived fields + `aboutFetchedAt`. Reviews /
histogram / popularTimes / photoUrls are left untouched, with `upsert=False` so a
non-match is a harmless no-op (never an insert).

Scrape-input mode (verified 2026-06-02 via `google-maps-scraper --help`):
  gosom's only input is `-input <file>` with one *query* per line. We store
  `sources.google.placeId` but NO place URL / CID, so the gosom "feed place URLs
  directly" 1:1 fast path is NOT available to us (we have nothing to feed it).
  We therefore fall back to per-area metadata-only re-scrape (the same shape as
  `scripts/rescrape_reviews.py`, but `extra_reviews=False` and matching by
  placeId instead of clobber-upserting). `scrape_fn` is injectable so tests mock
  it and a future URL-direct mode can be swapped in without touching the core
  surgical-update logic below.

Resumability / idempotency:
  Per-area checkpoint in `finder_ingest_runs` with category `__about_backfill__`
  (mirrors seed_categories). A crash + restart skips already-completed areas.
  Re-running is safe: `build_about_update` is deterministic and writes the same
  surgical paths.
"""
import argparse
import asyncio
import logging
import os
from datetime import datetime, timezone

import certifi
from motor.motor_asyncio import AsyncIOMotorClient

from src.ingest import google_scrape
from src.ingest.about_parser import parse_about
# Reuse the EXACT query strings + per-area query form that built the catalog so
# a full backfill re-surfaces every category-specific place. (seed_area_categories
# forms `f"{cat} in {area} mumbai"` — mirrored below in the full-matrix scrape.)
from scripts.seed_categories import CATEGORY_QUERIES, LUXURY_QUERIES

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("backfill_about")

_RUNS = "finder_ingest_runs"
_BACKFILL_CATEGORY = "__about_backfill__"


# ── Core surgical update (pure) ─────────────────────────────────────────────
def build_about_update(raw: dict, now: datetime | None = None) -> dict:
    """Build the dotted-path `$set` for one Google record's about-derived fields.

    Returns ONLY `sources.google.*` about keys + `aboutFetchedAt`. NEVER the
    review keys. Extraction mirrors EXACTLY the dedup google block
    (src/ingest/dedup.py merge_records) so capture is identical.
    """
    raw = raw or {}
    about = raw.get("about") or []

    oo = raw.get("order_online") or []
    order_online = (
        [x.get("link") for x in oo if isinstance(x, dict) and x.get("link")]
        if isinstance(oo, list)
        else []
    )
    rs = raw.get("reservations") or []
    reservation_links = (
        [x.get("link") for x in rs if isinstance(x, dict) and x.get("link")]
        if isinstance(rs, list)
        else []
    )
    m = raw.get("menu") or {}
    menu_link = (
        m.get("link") if isinstance(m, dict) else (m if isinstance(m, str) else "")
    ) or ""

    return {
        "sources.google.about": about,
        "sources.google.attributes": parse_about(about),
        "sources.google.completeAddress": raw.get("complete_address") or {},
        "sources.google.orderOnline": order_online,
        "sources.google.reservationLinks": reservation_links,
        "sources.google.menuLink": menu_link,
        # Maps place URL + CID — future-proofs a fast URL-direct re-scrape (feed
        # gosom the place URL instead of re-running area queries). Still under
        # sources.google.* — the no-clobber rule holds (never a review key).
        "sources.google.url": raw.get("link") or "",
        "sources.google.cid": raw.get("cid") or "",
        "sources.google.aboutFetchedAt": now or datetime.now(timezone.utc),
    }


# ── Default scrape_fn (live mode) ───────────────────────────────────────────
# Full backfill matrix: the SAME category + luxury queries that built the
# catalog (seed_categories). A single broad "restaurants in X" misses the
# category-specific place-types Google excludes (ice cream, dessert, fine dining,
# cocktail bar…), so a FULL re-scrape must iterate this matrix.
_FULL_MATRIX = list(CATEGORY_QUERIES) + list(LUXURY_QUERIES)


def _default_scrape_fn(zoom: int = 15, inactivity: str = "90s", queries: str = "full"):
    """Build a metadata-only (extra_reviews=False) per-area scrape callable.

    Runs the blocking gosom binary in a thread so callers stay async.

    queries:
      "full"  — iterate the full CATEGORY_QUERIES + LUXURY_QUERIES matrix
                (`f"{cat} in {area} mumbai"`, mirroring seed_area_categories),
                collect all records, and DEDUPE by place_id so a place found
                under multiple category queries is patched once. Best coverage.
      "broad" — single fast `f"restaurants in {area} mumbai"` query. Partial.
    """

    async def _scrape_broad(area: str):
        query = f"restaurants in {area} mumbai"
        return await asyncio.to_thread(
            google_scrape.scrape, query, None, zoom, inactivity, False  # extra_reviews=False
        )

    async def _scrape_full(area: str):
        # Run each category query metadata-only, then dedupe by place_id (first
        # win) so a place surfaced under N queries yields ONE surgical update.
        seen: dict[str, object] = {}
        for cat in _FULL_MATRIX:
            query = f"{cat} in {area} mumbai"
            recs = await asyncio.to_thread(
                google_scrape.scrape, query, None, zoom, inactivity, False  # extra_reviews=False
            )
            for rec in recs:
                pid = getattr(rec, "source_id", None)
                if not pid:
                    continue
                seen.setdefault(str(pid), rec)
        return list(seen.values())

    return _scrape_full if queries == "full" else _scrape_broad


# ── Apply (one area at a time) ──────────────────────────────────────────────
async def apply_backfill(coll, areas, *, scrape_fn=None, force=False) -> int:
    """Re-scrape each area metadata-only and surgically update matched docs.

    For each record carrying a place_id: update_one by `sources.google.placeId`
    with `{"$set": build_about_update(raw)}`, `upsert=False`. Records with no
    place_id are skipped. A place not matched in Mongo is a no-op (matched=0).
    Returns the number of update_one calls issued.
    """
    if scrape_fn is None:
        scrape_fn = _default_scrape_fn()
    updates = 0
    for area in areas:
        records = await scrape_fn(area)
        for rec in records:
            place_id = getattr(rec, "source_id", None)
            if not place_id:
                continue
            raw = getattr(rec, "raw", None) or {}
            await coll.update_one(
                {"sources.google.placeId": str(place_id)},
                {"$set": build_about_update(raw)},
                upsert=False,
            )
            updates += 1
    return updates


# ── Checkpoint helpers (mirror seed_categories) ─────────────────────────────
async def _is_done(db, area: str) -> bool:
    return (
        await db[_RUNS].find_one({"area": area, "category": _BACKFILL_CATEGORY})
        is not None
    )


async def _mark_done(db, area: str, count: int) -> None:
    await db[_RUNS].update_one(
        {"area": area, "category": _BACKFILL_CATEGORY},
        {
            "$set": {
                "area": area,
                "category": _BACKFILL_CATEGORY,
                "count": count,
                "completedAt": datetime.now(timezone.utc).isoformat(),
            }
        },
        upsert=True,
    )


async def backfill_area(db, area: str, *, scrape_fn=None, force: bool = False) -> int:
    """Backfill one area with per-area checkpointing. Skips already-done areas
    unless `force`. A failed area is logged and NOT checkpointed (so a resume
    retries it). Returns update count for the area."""
    if not force and await _is_done(db, area):
        log.info("[%s] skip (already done)", area)
        return 0
    n = await apply_backfill(db.finderrestaurants, [area], scrape_fn=scrape_fn, force=force)
    await _mark_done(db, area, n)
    log.info("[%s] about-backfill -> %d surgical updates", area, n)
    return n


async def _distinct_google_areas(db, limit: int | None = None) -> list[str]:
    """Distinct areas of docs that have a Google source AND are missing
    `sources.google.aboutFetchedAt` (i.e. still need backfill)."""
    q = {
        "sources.google.placeId": {"$exists": True},
        "sources.google.aboutFetchedAt": {"$exists": False},
    }
    areas = await db.finderrestaurants.distinct("area", q)
    areas = sorted(a for a in areas if a)
    if limit:
        areas = areas[:limit]
    return areas


async def main() -> None:
    parser = argparse.ArgumentParser(
        description="Surgical Google `about` metadata backfill (no-clobber)."
    )
    parser.add_argument("--area", help="Single area to backfill")
    parser.add_argument(
        "--all-areas",
        action="store_true",
        help="Backfill every distinct area with a Google source still missing aboutFetchedAt",
    )
    parser.add_argument(
        "--force", action="store_true", help="Re-run already-checkpointed areas"
    )
    parser.add_argument("--limit", type=int, help="Cap the number of areas processed")
    parser.add_argument(
        "--concurrency",
        type=int,
        default=2,
        help="gosom concurrency for the metadata-only scrape (no review rate-limit, "
        "so this can be higher than the deep-review path). Passed to gosom -c.",
    )
    parser.add_argument(
        "--zoom", type=int, default=15, help="gosom zoom level for the area scrape"
    )
    parser.add_argument(
        "--inactivity",
        default="90s",
        help="gosom -exit-on-inactivity for the metadata-only scrape",
    )
    parser.add_argument(
        "--queries",
        choices=("full", "broad"),
        default="full",
        help="full = CATEGORY+LUXURY matrix (best coverage, default); "
        "broad = single 'restaurants in X' query (fast, partial)",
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

    if args.all_areas:
        areas = await _distinct_google_areas(db, limit=args.limit)
    elif args.area:
        areas = [args.area]
    else:
        parser.error("specify --area or --all-areas")
        return

    if not areas:
        log.info("no areas need about-backfill")
        return

    # Surface concurrency to gosom via the env override google_scrape reads into
    # its `-c` flag. Metadata-only has no per-review rate-limit, so this can be
    # higher than the deep-review path. Set BEFORE building the scrape_fn.
    os.environ["GOOGLE_MAPS_SCRAPER_CONCURRENCY"] = str(args.concurrency)
    # Build the live scrape_fn once (metadata-only, extra_reviews=False).
    scrape_fn = _default_scrape_fn(
        zoom=args.zoom, inactivity=args.inactivity, queries=args.queries
    )

    grand = 0
    for area in areas:
        try:
            grand += await backfill_area(db, area, scrape_fn=scrape_fn, force=args.force)
        except Exception as e:  # one bad area must not abort the rest
            log.error("[%s] crashed: %s", area, e)
    log.info(
        "about-backfill complete: %d areas, %d surgical updates", len(areas), grand
    )


if __name__ == "__main__":
    asyncio.run(main())
