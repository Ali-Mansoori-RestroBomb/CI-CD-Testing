"""One-shot Mumbai catalog seed runner.

Usage:
  python -m scripts.seed_mumbai_catalog --area "Bandra West" --limit 50
  python -m scripts.seed_mumbai_catalog --citywide
  python -m scripts.seed_mumbai_catalog --citywide --parallelism 3

Pipeline per area (per docs/finder/v0-ranking-spec.md):
  1. Google Maps via gosom (primary baseline)
  2. Zomato via cloudscraper → playwright-stealth → Apify fallback
  3. Instagram organic-buzz signal (cached separately, NOT a catalog source)
  4. Promo/paid-placement filter (drops sponsored listings)
  5. Cross-source dedup
  6. Persist merged docs to MongoDB

OSM was dropped in Task 55 — see v0-ranking-spec.md.
"""
import argparse
import asyncio
import logging
import os
from datetime import datetime, timezone

import certifi
from motor.motor_asyncio import AsyncIOMotorClient

from src.ingest import (
    apify_fallback,
    google_scrape,
    instagram_scrape,
    zomato_scrape,
)
from src.ingest.dedup import find_matches, merge_records
from src.ingest.persist import upsert_restaurant
from src.ingest.promo_filter import is_promoted

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("seed")

# Tier-1 (36 areas) — depth scrape at limit=500. Destinations where people go
# LOOKING for "the" place — exhaustive coverage matters most.
TIER_1_AREAS = [
    # Bandra cluster
    "Bandra West", "Bandra East", "Khar West", "Khar Danda", "Pali Hill",
    "Carter Road", "Bandra Kurla Complex",
    # Lower Parel / Worli mid-town
    "Lower Parel", "Worli", "Prabhadevi", "Parel", "Mahalaxmi",
    # Andheri / west coast
    "Andheri West", "Andheri East", "Versova", "JVPD", "Juhu", "Lokhandwala",
    # Powai
    "Powai", "Hiranandani",
    # South Mumbai — including the Bohri/Mughlai biryani capital
    "Colaba", "Fort", "Nariman Point", "Cuffe Parade", "Marine Lines", "Churchgate",
    "Mohammed Ali Road", "Bhendi Bazaar",
    # Western suburbs mid
    "Vile Parle", "Santacruz West", "Dadar West", "Dadar East",
    # Andheri-Powai corporate belt — office lunch demand is huge here
    "Sakinaka", "MIDC",
    # MMR cluster heads
    "Thane West", "Vasai West",
]

# Tier-2 (100 areas) — standard scrape at limit=200.
TIER_2_AREAS = [
    # South Mumbai gaps
    "Charni Road", "Grant Road", "Mumbai Central", "Byculla", "Sandhurst Road",
    "Masjid Bunder", "Chhatrapati Shivaji Terminus",
    # South Mumbai supplementary — Mazgaon/Tardeo/Dockyard/Antop Hill/Marine Drive
    "Mazgaon", "Tardeo", "Marine Drive", "Dockyard Road", "Antop Hill",
    # Bandra finer splits — Linking Road / Hill Road / Bandstand / Mount Mary
    "Linking Road", "Hill Road", "Bandstand", "Mount Mary", "Pali Naka",
    "Khar Road",
    # West coast clusters — Versova / Madh / Lokhandwala
    "7 Bungalows", "Yari Road", "4 Bungalows", "Lokhandwala Complex",
    "Madh Island",
    # Andheri-Powai corporate (tier-2 supporting)
    "Marol", "Chandivali", "IIT Powai",
    # Western Line north
    "Mahim", "Jogeshwari", "Goregaon West", "Goregaon East", "Malad West",
    "Malad East", "Kandivali West", "Kandivali East", "Borivali West",
    "Borivali East", "Dahisar West", "Dahisar East",
    # Central Line south + mid
    "Chinchpokli", "Currey Road", "Sion", "Matunga", "Kurla West", "Kurla East",
    # Central Line east of Sion
    "Vidyavihar", "Ghatkopar West", "Ghatkopar East", "Vikhroli", "Kanjurmarg",
    "Bhandup", "Nahur", "Mulund West", "Mulund East",
    # Harbour Line
    "Sewri", "Wadala", "Reay Road", "Cotton Green", "Tilak Nagar",
    "Chembur", "Govandi", "Mankhurd",
    # Navi Mumbai (deeper coverage — north to south)
    "Airoli", "Ghansoli", "Rabale", "Koparkhairane", "Turbhe",
    "Vashi", "Sanpada", "Jui Nagar", "Nerul", "Seawoods",
    "Belapur", "Kharghar", "Kamothe", "Kalamboli",
    "New Panvel", "Old Panvel", "Panvel", "Ulwe",
    # MMR continued — Thane
    "Thane East", "Naupada", "Ghodbunder Road",
    # Thane district eastern suburbs (close-in only)
    "Mumbra", "Diva", "Kalwa",
    # Mira-Bhayander finer
    "Mira Road", "Mira Road East", "Kashimira",
    "Bhayander West", "Bhayander East", "Bhayandar Pada", "Uttan",
    # Vasai-Virar finer
    "Naigaon", "Vasai Road", "Vasai East",
    "Nala Sopara", "Nalasopara West", "Nalasopara East",
    "Virar West", "Virar East",
]

# Combined ordered list — tier-1 first so the most important areas land earliest.
MUMBAI_AREAS = TIER_1_AREAS + TIER_2_AREAS

# Per-area scrape depth. Default 200 for any area not in the tier-1 set.
LIMIT_OVERRIDES = {area: 500 for area in TIER_1_AREAS}


def limit_for(area: str, default_limit: int) -> int:
    """Return the scrape depth for a given area. Tier-1 areas always get 500
    regardless of the --limit flag (override floor)."""
    if area in LIMIT_OVERRIDES:
        return max(LIMIT_OVERRIDES[area], default_limit)
    return default_limit


# Sample areas for Apify ground-truth cross-check (Phase 2.5).
GROUND_TRUTH_SAMPLE = [
    "Bandra West", "Andheri West", "Powai",
    "Bandra Kurla Complex", "Vasai West", "Mira Road",
]

# Legacy export kept for backward-compat with older callers
MMR_NEW_AREAS = [
    "Thane West", "Thane East", "Naupada", "Ghodbunder Road",
    "Mira Road", "Bhayander West", "Bhayander East", "Naigaon",
    "Vasai West", "Vasai Road", "Virar West",
]


async def _cache_ig_signals(db, area: str, signals: list[dict]) -> None:
    """Cache Instagram organic-buzz signals for the matchmaker to read at
    query time. Signals are NOT catalog rows — they live in a separate
    collection so the trust-score scorer can pull them by area.

    Idempotent: replaces the area's signal bundle on every run.
    """
    if not signals:
        return
    try:
        await db.finderinstagramsignals.update_one(
            {"area": area, "city": "mumbai"},
            {
                "$set": {
                    "area": area,
                    "city": "mumbai",
                    "signals": signals,
                    "refreshedAt": datetime.now(timezone.utc),
                }
            },
            upsert=True,
        )
    except Exception as e:
        log.warning("[ig-cache:%s] failed to cache %d signals: %s", area, len(signals), e)


async def seed_area(db, area: str, limit: int = 200) -> int:
    """Seed one area through the multi-source pipeline. Returns docs upserted."""
    log.info("[%s] starting", area)
    records: list = []

    # ── Source 1: Google Maps via gosom (primary baseline) ─────────────
    try:
        google_records = await asyncio.to_thread(
            google_scrape.scrape, f"restaurants in {area} mumbai", None, 15, "90s"
        )
        pre = len(google_records)
        google_records = [r for r in google_records if not is_promoted(r, "google")]
        records += google_records
        log.info(
            "[%s] google: %d (after promo filter, dropped %d)",
            area, len(google_records), pre - len(google_records),
        )
    except Exception as e:
        log.warning("[%s] google failed: %s", area, e)

    # ── Source 2: Zomato via cloudscraper → stealth → Apify fallback ────
    try:
        zomato_records = await zomato_scrape.scrape_zomato_area(area, limit=limit // 2)
        if zomato_records:
            records += zomato_records
            log.info("[%s] zomato (free): %d", area, len(zomato_records))
        else:
            log.warning("[%s] zomato free path empty — trying Apify", area)
            apify_records = await apify_fallback.apify_zomato_fallback(area, limit=limit // 2)
            records += apify_records
            log.info("[%s] zomato (apify): %d", area, len(apify_records))
    except Exception as e:
        log.warning("[%s] zomato free path failed: %s — trying Apify", area, e)
        try:
            apify_records = await apify_fallback.apify_zomato_fallback(area, limit=limit // 2)
            records += apify_records
            log.info("[%s] zomato (apify): %d", area, len(apify_records))
        except Exception as e2:
            log.warning("[%s] zomato apify also failed: %s", area, e2)

    # ── Source 3: Instagram organic-buzz signal (NOT primary catalog) ──
    try:
        ig_signals = await instagram_scrape.scrape_instagram_area(area)
        # These don't add NEW restaurants — they're a signal feed for ranking.
        await _cache_ig_signals(db, area, ig_signals)
    except Exception as e:
        log.warning("[%s] instagram skipped: %s", area, e)

    log.info("[%s] %d raw records collected (post-filter)", area, len(records))

    # ── Dedup + persist ────────────────────────────────────────────────
    groups = find_matches(records)
    log.info("[%s] deduped to %d unique restaurants", area, len(groups))

    written = 0
    for group in groups:
        doc = merge_records(group)
        await upsert_restaurant(db.finderrestaurants, doc)
        written += 1
    log.info("[%s] upserted %d docs", area, written)
    return written


async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--area", help="Specific area to seed")
    parser.add_argument("--citywide", action="store_true", help="Seed all Mumbai areas")
    parser.add_argument(
        "--limit", type=int, default=200,
        help="Per-area Google scrape limit (tier-1 areas override to 500)",
    )
    parser.add_argument(
        "--parallelism", type=int, default=3,
        help="Concurrent areas in citywide mode. gosom recommends ≤3.",
    )
    args = parser.parse_args()

    # MONGODB_URI is the canonical name across the brain module; accept
    # MONGO_URL as a legacy alias.
    mongo_uri = os.environ.get("MONGODB_URI") or os.environ.get("MONGO_URL")
    if not mongo_uri:
        parser.error("MONGODB_URI not set in env")

    client = AsyncIOMotorClient(mongo_uri, tlsCAFile=certifi.where())
    db = client.get_default_database()

    if args.citywide:
        sem = asyncio.Semaphore(max(1, args.parallelism))

        async def _bounded(area: str) -> int:
            async with sem:
                try:
                    return await seed_area(db, area, limit=limit_for(area, args.limit))
                except Exception as e:
                    log.error("[%s] seed_area crashed: %s", area, e)
                    return 0

        results = await asyncio.gather(*(_bounded(a) for a in MUMBAI_AREAS))
        log.info(
            "citywide complete: %d areas, %d total upserts",
            len(MUMBAI_AREAS), sum(results),
        )
    elif args.area:
        await seed_area(db, args.area, limit=limit_for(args.area, args.limit))
    else:
        parser.error("specify --area or --citywide")


if __name__ == "__main__":
    asyncio.run(main())
