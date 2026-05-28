"""One-shot Mumbai catalog seed runner.

Usage:
  python -m scripts.seed_mumbai_catalog --area "Bandra West" --limit 50
  python -m scripts.seed_mumbai_catalog --citywide

Pipeline per area:
  1. OSM Overpass fetch
  2. Google Maps scrape (binary required)
  3. Zomato listing scrape (Playwright fallback if needed)
  4. Swiggy listing scrape (operator-supplied JSON)
  5. Dedup across sources
  6. Persist merged docs
"""
import asyncio
import argparse
import logging
import os
from motor.motor_asyncio import AsyncIOMotorClient

from src.ingest import osm_fetch, google_scrape, zomato_scrape
from src.ingest.dedup import find_matches, merge_records
from src.ingest.persist import upsert_restaurant

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("seed")

# Tier-1 (30 areas) — depth scrape at limit=500. These are the destinations
# where people go LOOKING for "the" place — exhaustive coverage matters most.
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
    # South Mumbai
    "Colaba", "Fort", "Nariman Point", "Cuffe Parade", "Marine Lines", "Churchgate",
    # Western suburbs mid
    "Vile Parle", "Santacruz West", "Dadar West", "Dadar East",
    # MMR cluster heads
    "Thane West", "Vasai West",
]

# Tier-2 (~50 areas) — standard scrape at limit=200.
TIER_2_AREAS = [
    # South Mumbai gaps
    "Charni Road", "Grant Road", "Mumbai Central", "Byculla", "Sandhurst Road",
    "Masjid Bunder", "Chhatrapati Shivaji Terminus",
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
    "Sewri", "Wadala", "Reay Road", "Cotton Green", "Chembur", "Govandi", "Mankhurd",
    # Navi Mumbai (entirely missing today)
    "Vashi", "Sanpada", "Jui Nagar", "Nerul", "Belapur", "Kharghar", "Panvel",
    # MMR continued
    "Thane East", "Naupada", "Ghodbunder Road", "Mira Road",
    "Bhayander West", "Bhayander East", "Naigaon", "Vasai Road", "Virar West",
    "Virar East",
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


# Sample areas for Apify ground-truth cross-check (Phase 2.5). These should
# cover one tier-1 dense area, one mid suburb, one specialty cluster, and
# one MMR-expansion area so any systematic gosom failure modes surface.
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

async def seed_area(db, area: str, limit: int = 200):
    log.info("[%s] starting", area)
    records = []
    try:
        records += osm_fetch.fetch_area(area, city="mumbai")
    except Exception as e:
        log.warning("[%s] OSM failed: %s", area, e)
    try:
        records += google_scrape.scrape(f"restaurants in {area} mumbai", limit=limit)
    except Exception as e:
        log.warning("[%s] Google failed: %s", area, e)
    try:
        zomato_url = f"https://www.zomato.com/mumbai/{area.lower().replace(' ', '-')}-restaurants"
        html = await zomato_scrape.scrape_with_playwright(zomato_url)
        records += list(zomato_scrape.parse_listing_page(html, area=area))
    except Exception as e:
        log.warning("[%s] Zomato failed: %s", area, e)
    log.info("[%s] %d raw records collected", area, len(records))

    groups = find_matches(records)
    log.info("[%s] deduped to %d unique restaurants", area, len(groups))

    written = 0
    for group in groups:
        doc = merge_records(group)
        await upsert_restaurant(db.finderrestaurants, doc)
        written += 1
    log.info("[%s] upserted %d docs", area, written)

async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--area", help="Specific area to seed")
    parser.add_argument("--citywide", action="store_true", help="Seed all Mumbai areas")
    parser.add_argument("--limit", type=int, default=200, help="Per-area Google scrape limit")
    args = parser.parse_args()

    client = AsyncIOMotorClient(os.environ["MONGO_URL"])
    db = client.get_default_database()

    if args.citywide:
        for area in MUMBAI_AREAS:
            # Tier-1 areas override --limit floor (always >= 500)
            await seed_area(db, area, limit=limit_for(area, args.limit))
    elif args.area:
        await seed_area(db, args.area, limit=limit_for(args.area, args.limit))
    else:
        parser.error("specify --area or --citywide")

if __name__ == "__main__":
    asyncio.run(main())
