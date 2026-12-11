"""Category backfill seeder.

The main catalog seed (`scripts/seed_mumbai_catalog.py`) scrapes only
"restaurants in {area}", which on Google Maps EXCLUDES ice-cream/dessert/
falooda/street-food/cafe place-types. This seeder backfills those categories
per area through the same Google -> dedup -> persist pipeline.

Google source ONLY — it deliberately does NOT import the Zomato path
(`zomato_scrape` needs `bs4`) or Instagram. A per-(area, category) checkpoint in
`finder_ingest_runs` makes long batches resumable; upserts are idempotent.
"""
import argparse
import asyncio
import logging
import os
from datetime import datetime, timezone

import certifi
from motor.motor_asyncio import AsyncIOMotorClient

from src.ingest import google_scrape
from src.ingest.dedup import find_matches, merge_records
from src.ingest.persist import upsert_restaurant
from src.ingest.promo_filter import is_promoted

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("seed_categories")

# Google Maps place-types the "restaurants" scrape misses. Ordered by night-craving
# value. Measured coverage gaps (2026-05-31). Adequately-covered types
# (bar/pub 14%, burger/QSR 14%, seafood, south indian) are intentionally absent.
CATEGORY_QUERIES = [
    # sweet / dessert
    "ice cream", "dessert", "falooda", "ice cream cake", "cafe", "coffee shop",
    "bakery", "juice and shakes", "sweet shop",
    # street food
    "street food", "chaat", "vada pav", "pav bhaji",
    # quick eats
    "sandwich and rolls", "frankie", "pizza", "food court",
    # value / home-style
    "thali", "mess and tiffin",
    # nightlife
    "hookah lounge",
]

# Premium / luxury place-types — restaurants the "restaurants" scrape misses because
# they present as bars, lounges, or upscale dining rather than casual "restaurants".
# All 18 entries are distinct (no duplicates).
LUXURY_QUERIES = [
    "fine dining",
    "rooftop restaurant",
    "cocktail bar",
    "lounge",
    "european restaurant",
    "italian restaurant",
    "japanese restaurant",
    "sushi",
    "steakhouse",
    "mediterranean restaurant",
    "pan asian",
    "thai restaurant",
    "wine bar",
    "microbrewery",
    "gastropub",
    "tapas",
    "patisserie",
    "buffet",
]

# Slice = the 5-area premium belt used for the luxury pilot run.
SLICE_AREAS = [
    "Bandra West",
    "Bandra East",
    "Khar West",
    "Juhu",
    "Powai",
]

# Full affluent-belt rollout for the luxury scrape (premium expansion Phase 2).
# The SLICE was the validation set; these are the remaining South-Mumbai /
# premium-dense belts that need fine-dining/cocktail/lounge coverage. Run via
# `--luxury --affluent`. (Slice areas omitted — already covered.)
AFFLUENT_AREAS = [
    # South Mumbai
    "Colaba", "Fort", "Churchgate", "Marine Lines", "Nariman Point", "Cuffe Parade",
    "Kala Ghoda", "Ballard Estate",
    # Worli / Lower Parel / Prabhadevi (the new-money dining belt)
    "Worli", "Lower Parel", "Prabhadevi", "Mahalaxmi",
    # Western suburbs premium pockets (Khar/Bandra/Juhu/Powai already in SLICE)
    "Andheri West", "Versova", "Lokhandwala", "Santacruz West", "Vile Parle West",
    # Central premium pockets
    "Dadar West", "Matunga", "Bandra Kurla Complex",
]

# Pilot = all MMR areas + the top dense zones. Validate Mira Road, then go citywide
# (just pass a wider area list — no code change).
PILOT_AREAS = [
    # MMR (Mira Road / Bhayander / Vasai-Virar / Thane belt)
    "Mira Road", "Mira Road East", "Kashimira", "Bhayander West", "Bhayander East",
    "Bhayandar Pada", "Uttan", "Naigaon", "Vasai West", "Vasai Road", "Virar West",
    "Nalasopara West", "Nalasopara East", "Thane West", "Thane East", "Ghodbunder Road",
    # dense destinations
    "Bandra West", "Bandra East", "Khar West", "Andheri West", "Andheri East",
    "Juhu", "Versova", "Lokhandwala", "Powai", "Lower Parel", "Worli", "Colaba",
    "Fort", "Dadar West", "Vile Parle", "Santacruz West", "Bandra Kurla Complex",
    "Matunga", "Ghatkopar West",
]

# Major population centers MISSING from PILOT_AREAS that are dessert/street-food
# UNDER-covered (audit 2026-06-02: Navi Mumbai 3%, Panvel 2%, Sion 1% vs ~8%
# baseline). Real sub-area search terms (not the broad "Navi Mumbai" string).
# Run via `--category-gaps` (composes with the pilot-remaining run).
CATEGORY_GAP_AREAS = [
    # Western suburbs not in pilot — PRIORITIZED FIRST (2026-06-04): denser and
    # closer to the launch user base than the harbour belt, so cover them first.
    "Malad West", "Borivali West", "Goregaon East", "Kandivali West", "Dahisar",
    # Navi Mumbai (916 docs, only 3% dessert)
    "Vashi", "Nerul", "Belapur", "Kharghar", "Airoli", "Sanpada", "Kopar Khairane",
    # Panvel belt
    "Panvel", "Kamothe", "Kalamboli",
    # Central / Harbour pockets
    "Sion", "Chembur", "Ghatkopar East", "Mulund West", "Wadala",
]

# Pilot + the gap centers — the "pilot + big gaps" category rollout.
CATEGORY_FULL_AREAS = PILOT_AREAS + CATEGORY_GAP_AREAS

_RUNS = "finder_ingest_runs"


async def _is_done(db, area: str, category: str) -> bool:
    """True if this (area, category) pair was already scraped (checkpointed)."""
    return await db[_RUNS].find_one({"area": area, "category": category}) is not None


async def _mark_done(db, area: str, category: str, count: int) -> None:
    """Record a completed (area, category) scrape so a resumed batch skips it."""
    await db[_RUNS].update_one(
        {"area": area, "category": category},
        {"$set": {
            "area": area, "category": category, "count": count,
            "completedAt": datetime.now(timezone.utc).isoformat(),
        }},
        upsert=True,
    )


async def should_insert(coll, place_id) -> bool:
    """Insert-only-new guard: True if this Google place_id is NOT yet in the
    catalog (safe to insert), False if it already exists (skip — never clobber a
    deep-reviewed doc with a shallow discovery scrape). A missing/None place_id is
    never used to block (returns True) — defensive, lets the upsert path decide.
    """
    if not place_id:
        return True
    existing = await coll.find_one(
        {"sources.google.placeId": place_id}, {"_id": 1}
    )
    return existing is None


async def seed_area_categories(
    db,
    area: str,
    force: bool = False,
    queries: list | None = None,
    extra_reviews: bool = False,
    insert_only_new: bool = False,
) -> int:
    """Scrape every missing category for one area through the Google -> dedup ->
    persist pipeline. Skips (area, category) pairs already checkpointed unless
    `force`. A single failed category is logged and skipped (NOT checkpointed, so a
    resume retries it) and never aborts the rest. Returns total docs upserted.

    queries: override the category list (defaults to CATEGORY_QUERIES).
    extra_reviews: pass True for luxury runs to pull deep review sets from Google.
    insert_only_new: discovery mode (category-gaps). When True, a scraped place
        whose `sources.google.placeId` already exists in the catalog is SKIPPED
        (not upserted) so the shallow scrape can't wipe an existing deep-reviewed
        doc. Only genuinely-new place_ids are inserted. Default False so the deep
        luxury/affluent runs keep re-scraping (WITH extra_reviews) unchanged.
    """
    active_queries = queries if queries is not None else CATEGORY_QUERIES
    total = 0
    for cat in active_queries:
        if not force and await _is_done(db, area, cat):
            log.info("[%s/%s] skip (already done)", area, cat)
            continue
        query = f"{cat} in {area} mumbai"
        try:
            records = await asyncio.to_thread(
                google_scrape.scrape, query, None, 15, "90s", extra_reviews
            )
        except Exception as e:
            log.warning("[%s/%s] scrape failed, will retry next run: %s", area, cat, e)
            continue
        records = [r for r in records if not is_promoted(r, "google")]
        groups = find_matches(records)
        written = 0
        for group in groups:
            doc = merge_records(group)
            if insert_only_new:
                place_id = (
                    (doc.get("sources") or {}).get("google") or {}
                ).get("placeId")
                if not await should_insert(db.finderrestaurants, place_id):
                    log.info("[%s/%s] skip existing %s", area, cat, place_id)
                    continue
            await upsert_restaurant(db.finderrestaurants, doc)
            written += 1
        await _mark_done(db, area, cat, written)
        total += written
        log.info("[%s/%s] %d scraped -> %d upserted", area, cat, len(records), written)
    return total


def pilot_areas() -> list[str]:
    return list(PILOT_AREAS)


async def main() -> None:
    parser = argparse.ArgumentParser(description="Backfill missing Google categories.")
    parser.add_argument("--area", help="Single area to backfill")
    parser.add_argument("--pilot", action="store_true", help="Run all PILOT_AREAS (MMR + dense)")
    parser.add_argument("--luxury", action="store_true",
                        help="Use LUXURY_QUERIES instead of CATEGORY_QUERIES (pulls deep reviews)")
    parser.add_argument("--slice", action="store_true",
                        help="Use SLICE_AREAS (5-area premium belt) instead of PILOT_AREAS")
    parser.add_argument("--affluent", action="store_true",
                        help="Use AFFLUENT_AREAS (full premium-belt rollout beyond the slice)")
    parser.add_argument("--category-gaps", action="store_true",
                        help="Use CATEGORY_FULL_AREAS (pilot + major under-covered population centers)")
    parser.add_argument("--gaps-first", dest="gaps_first", action="store_true",
                        help="With --category-gaps: scrape the under-served CATEGORY_GAP_AREAS "
                             "(Navi Mumbai / Panvel / suburb belt) BEFORE the pilot areas, so the "
                             "genuinely under-covered belt completes first even if the run stalls.")
    parser.add_argument("--insert-only-new", dest="insert_only_new",
                        action="store_true", default=None,
                        help="Discovery mode: skip any scraped place whose Google placeId "
                             "already exists (never clobber deep-reviewed docs). "
                             "DEFAULT ON for --category-gaps; OFF for luxury/affluent.")
    parser.add_argument("--force", action="store_true", help="Re-run already-checkpointed pairs")
    parser.add_argument("--extra-reviews", dest="extra_reviews", action="store_true",
                        help="Pull the deep review set (~60 diverse reviews + histogram) per place. "
                             "Always ON for --luxury. Use with --category-gaps to deep-scrape NEW "
                             "discovered places (still clobber-safe: insert-only-new skips existing).")
    parser.add_argument("--list-pilot", action="store_true", help="Print the pilot area list and exit")
    args = parser.parse_args()

    if args.list_pilot:
        print(f"{len(PILOT_AREAS)} pilot areas:")
        for a in PILOT_AREAS:
            print(" ", a)
        return

    # Sling keeps MONGODB_URI in .env (pydantic-settings), not os.environ — fall
    # back to settings so the runner works without an explicit export.
    mongo_uri = os.environ.get("MONGODB_URI") or os.environ.get("MONGO_URL")
    if not mongo_uri:
        from src.config.settings import settings
        mongo_uri = settings.mongodb_uri
    if not mongo_uri:
        parser.error("MONGODB_URI not set")
    client = AsyncIOMotorClient(mongo_uri, tlsCAFile=certifi.where())
    db = client.get_default_database()

    # --luxury swaps the query list; --slice swaps the area list. Composable.
    active_queries = LUXURY_QUERIES if args.luxury else None   # None → seed_area_categories uses CATEGORY_QUERIES
    extra_reviews = args.luxury or args.extra_reviews  # luxury always deep; --extra-reviews opts any run in

    # Insert-only-new is a DISCOVERY guard: default ON for --category-gaps (shallow
    # scrape must not clobber existing deep-reviewed docs), OFF for the deep
    # luxury/affluent runs which legitimately re-scrape WITH extra_reviews.
    # An explicit --insert-only-new always wins; otherwise default from the mode.
    if args.insert_only_new is None:
        insert_only_new = bool(args.category_gaps)
    else:
        insert_only_new = args.insert_only_new

    if args.slice:
        areas = list(SLICE_AREAS)
    elif args.affluent:
        areas = list(AFFLUENT_AREAS)
    elif args.category_gaps:
        # --gaps-first puts the under-served belt ahead of the pilot areas (which
        # are mostly checkpointed already and skip fast when reached later).
        areas = (list(CATEGORY_GAP_AREAS) + list(PILOT_AREAS)) if args.gaps_first \
            else list(CATEGORY_FULL_AREAS)
    elif args.pilot:
        areas = list(PILOT_AREAS)
    elif args.area:
        areas = [args.area]
    else:
        areas = None
    if not areas:
        parser.error("specify --area, --pilot, --slice, --affluent, --category-gaps, or --list-pilot")

    grand = 0
    for area in areas:
        try:
            n = await seed_area_categories(
                db, area,
                force=args.force,
                queries=active_queries,
                extra_reviews=extra_reviews,
                insert_only_new=insert_only_new,
            )
            grand += n
            log.info("[%s] done, %d upserted", area, n)
        except Exception as e:
            log.error("[%s] crashed: %s", area, e)
    log.info("category backfill complete: %d areas, %d total upserts", len(areas), grand)


if __name__ == "__main__":
    asyncio.run(main())
