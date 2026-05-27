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

MUMBAI_AREAS = [
    # South + central Mumbai
    "Colaba", "Fort", "Marine Lines",
    "Lower Parel", "Worli", "Dadar West", "Matunga",
    # Western suburbs
    "Bandra West", "Bandra East", "Khar West", "Santacruz West", "Juhu",
    "Andheri West", "Andheri East", "Vile Parle", "Goregaon",
    # Central / eastern suburbs
    "Powai", "Sion", "Chembur", "Kurla",
    # MMR expansion — Thane + Vasai/Virar + Mira-Bhayander
    "Thane West", "Thane East", "Naupada", "Ghodbunder Road",
    "Mira Road", "Bhayander West", "Bhayander East", "Naigaon",
    "Vasai West", "Vasai Road", "Virar West",
]

# New MMR areas — useful if you want to scrape just the expansion delta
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
            await seed_area(db, area, limit=args.limit)
    elif args.area:
        await seed_area(db, args.area, limit=args.limit)
    else:
        parser.error("specify --area or --citywide")

if __name__ == "__main__":
    asyncio.run(main())
