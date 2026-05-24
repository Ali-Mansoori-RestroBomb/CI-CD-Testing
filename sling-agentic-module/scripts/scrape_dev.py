"""Dev scrape runner — OSM + Zomato per Mumbai area → JSON files + Mongo.

Usage:
  python -m scripts.scrape_dev --area "Bandra West"
  python -m scripts.scrape_dev --areas "Bandra West,Khar West,Lower Parel"
  python -m scripts.scrape_dev --area "Bandra West" --no-zomato
  python -m scripts.scrape_dev --area "Bandra West" --no-mongo

Reads MONGODB_URI from env (falls back to MONGO_URL).
JSON output: data/scraped/<area-slug>.json (one file per area).
Mongo destination: db.finderrestaurants (whatever DB the URI selects).
"""
import argparse
import asyncio
import json
import logging
import os
import re
import sys
from datetime import datetime
from pathlib import Path

# Load .env if python-dotenv is around; otherwise rely on already-exported vars.
try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

import certifi
from motor.motor_asyncio import AsyncIOMotorClient

from src.ingest import osm_fetch, zomato_scrape, google_scrape
from src.ingest.dedup import find_matches, merge_records
from src.ingest.persist import upsert_restaurant

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("scrape-dev")

OUT_DIR = Path(__file__).resolve().parents[2] / "data" / "scraped"


def _slug(s: str) -> str:
    return re.sub(r"[^a-z0-9-]", "", re.sub(r"\s+", "-", s.lower())).strip("-")


def _mongo_uri() -> str | None:
    return os.environ.get("MONGODB_URI") or os.environ.get("MONGO_URL")


def _serialize(records: list) -> list[dict]:
    """IngestedRestaurant → JSON-friendly dict."""
    return [r.model_dump() for r in records]


async def scrape_area(area: str, do_zomato: bool, do_google: bool, do_mongo: bool, db=None, do_osm: bool = True) -> dict:
    log.info("[%s] starting", area)
    records = []
    is_bbox = area.startswith("__BBOX__")
    label = area.removeprefix("__BBOX__").title() + " (bbox)" if is_bbox else area

    # 1. OSM (live Overpass)
    if do_osm:
        try:
            if is_bbox:
                city = area.removeprefix("__BBOX__")
                osm_records = osm_fetch.fetch_city(city)
            else:
                osm_records = osm_fetch.fetch_area(area, city="mumbai")
            log.info("[%s] OSM: %d records", label, len(osm_records))
            records += osm_records
        except Exception as e:
            log.warning("[%s] OSM failed: %s", label, e)

    # 2. Google Maps (gosom binary — slow, ~1.5s per place + ~30s query setup)
    if do_google and not is_bbox:
        try:
            query = f"restaurants in {area} Mumbai"
            google_records = google_scrape.scrape(query, zoom=15)
            log.info("[%s] Google: %d records", label, len(google_records))
            records += google_records
        except Exception as e:
            log.warning("[%s] Google failed: %s", label, e)

    # 3. Zomato (Playwright — currently blocked by anti-bot, kept for future)
    if do_zomato and not is_bbox:
        try:
            slug = area.lower().replace(" ", "-")
            url = f"https://www.zomato.com/mumbai/{slug}-restaurants"
            html = await zomato_scrape.scrape_with_playwright(url)
            zomato_records = list(zomato_scrape.parse_listing_page(html, area=area))
            log.info("[%s] Zomato: %d records (from %d-byte page)", label, len(zomato_records), len(html))
            records += zomato_records
        except Exception as e:
            log.warning("[%s] Zomato failed: %s", label, e)

    # 3. Dedup + merge
    groups = find_matches(records)
    merged = [merge_records(g) for g in groups]
    log.info("[%s] %d raw → %d unique after dedup", label, len(records), len(merged))

    # 4. JSON dump (always)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_slug = "mumbai-bbox" if is_bbox else _slug(area)
    out_path = OUT_DIR / f"{out_slug}.json"
    out_path.write_text(json.dumps({
        "area": label,
        "scrapedAt": datetime.utcnow().isoformat(),
        "rawCount": len(records),
        "uniqueCount": len(merged),
        "restaurants": [
            {k: (v.isoformat() if isinstance(v, datetime) else v) for k, v in d.items()}
            for d in merged
        ],
    }, indent=2, default=str))
    log.info("[%s] wrote %s", label, out_path)

    # 5. Mongo upsert
    written = 0
    if do_mongo and db is not None:
        for doc in merged:
            await upsert_restaurant(db.finderrestaurants, doc)
            written += 1
        log.info("[%s] upserted %d docs to Mongo", label, written)

    return {"area": label, "raw": len(records), "unique": len(merged), "mongo_written": written}


async def main():
    parser = argparse.ArgumentParser()
    g = parser.add_mutually_exclusive_group(required=True)
    g.add_argument("--area", help="Single area name (e.g. 'Bandra West')")
    g.add_argument("--areas", help="Comma-separated list of areas")
    g.add_argument("--city", help="Bbox query for a known city (e.g. 'mumbai') — much better coverage than area-name queries")
    parser.add_argument("--no-osm", action="store_true", help="Skip OSM")
    parser.add_argument("--no-zomato", action="store_true", help="Skip Zomato (default: skipped)")
    parser.add_argument("--google", action="store_true", help="Enable gosom Google Maps scraper (slow, ~3-5 min per area)")
    parser.add_argument("--no-mongo", action="store_true", help="Skip Mongo upsert (JSON only)")
    args = parser.parse_args()

    if args.city:
        areas = [f"__BBOX__{args.city}"]   # special marker; scrape_area treats it as bbox
    else:
        areas = [args.area] if args.area else [a.strip() for a in args.areas.split(",") if a.strip()]

    db = None
    if not args.no_mongo:
        uri = _mongo_uri()
        if not uri:
            log.error("No MONGODB_URI or MONGO_URL set. Use --no-mongo or export the env var.")
            sys.exit(2)
        # macOS Python often lacks the system cert chain — point pymongo at certifi.
        client = AsyncIOMotorClient(uri, tlsCAFile=certifi.where(), serverSelectionTimeoutMS=15000)
        db = client.get_default_database()
        # Ping to fail fast if Atlas isn't reachable.
        await db.command("ping")
        log.info("Mongo connected: db=%s (atlas via certifi cert chain)", db.name)

    summary = []
    for area in areas:
        s = await scrape_area(
            area,
            do_osm=not args.no_osm,
            do_zomato=not args.no_zomato,
            do_google=args.google,
            do_mongo=not args.no_mongo,
            db=db,
        )
        summary.append(s)

    log.info("=== SUMMARY ===")
    for s in summary:
        log.info("  %-25s raw=%4d  unique=%4d  mongo=%4d", s["area"], s["raw"], s["unique"], s["mongo_written"])


if __name__ == "__main__":
    asyncio.run(main())
