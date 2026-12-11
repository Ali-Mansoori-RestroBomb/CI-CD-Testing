"""Deep review re-scrape — pulls -extra-reviews (up to ~1000 reviews + histogram)
for a place query and upserts the deeper review sample. SLOW (gosom scrolls all
reviews), so it's a slow-cadence batch. Targets places missing a top-level
reviewHistogram (i.e. not yet deep-scraped). Google-only — no bs4.

  PYTHONPATH=. python -m scripts.rescrape_reviews --area "Mira Road East"
  PYTHONPATH=. python -m scripts.rescrape_reviews --area "Mira Road East" --limit 30
"""
import argparse
import asyncio
import logging
import os

import certifi
from motor.motor_asyncio import AsyncIOMotorClient

from src.ingest import google_scrape
from src.ingest.dedup import find_matches, merge_records
from src.ingest.persist import upsert_restaurant

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("rescrape_reviews")


async def rescrape_area(db, area_clause, label: str, limit: int | None = None,
                        shard: tuple[int, int] | None = None) -> int:
    """Deep-rescrape places matching `area_clause` (an exact string or a Mongo
    {$regex} dict, or None for all) whose stored review sample is shallow (no
    reviewHistogram). `shard=(i, n)` processes only every n-th place starting at i
    — a disjoint partition for running n workers in parallel with no overlap and
    full coverage. Returns count upserted."""
    q = {"city": "mumbai", "status": "active", "reviewHistogram": {"$exists": False}}
    if area_clause is not None:
        q["area"] = area_clause
    cursor = db.finderrestaurants.find(q, {"name": 1, "area": 1}).limit(limit or 0)
    targets = await cursor.to_list(length=limit or 100000)
    if shard is not None:
        i, n = shard
        targets = targets[i::n]
    log.info("[%s] %d places to deep-rescrape", label, len(targets))
    written = 0
    for t in targets:
        area = t.get("area", "")
        query = f"{t['name']} {area} mumbai"
        try:
            recs = await asyncio.to_thread(
                google_scrape.scrape, query, None, 15, "90s", True  # extra_reviews=True
            )
        except Exception as e:
            log.warning("[%s] scrape failed for %s: %s", label, t["name"], e)
            continue
        for group in find_matches(recs):
            doc = merge_records(group)
            await upsert_restaurant(db.finderrestaurants, doc)
            written += 1
        log.info("[%s] %s -> %d recs", label, t["name"][:30], len(recs))
    return written


async def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--area", help="Exact area, e.g. 'Mira Road East'")
    ap.add_argument("--area-regex", dest="area_regex",
                    help="Regex over the area field, e.g. 'mira|bhayand' (region-wide)")
    ap.add_argument("--all", action="store_true", help="All Mumbai (no area filter)")
    ap.add_argument("--shard", help="i/n — process disjoint shard i of n (parallel workers)")
    ap.add_argument("--limit", type=int, default=None)
    args = ap.parse_args()
    if not (args.area or args.area_regex or args.all):
        ap.error("specify --area, --area-regex, or --all")
    mongo_uri = os.environ.get("MONGODB_URI") or os.environ.get("MONGO_URL")
    if not mongo_uri:
        from src.config.settings import settings
        mongo_uri = settings.mongodb_uri
    db = AsyncIOMotorClient(mongo_uri, tlsCAFile=certifi.where()).get_default_database()
    if args.area_regex:
        area_clause, label = {"$regex": args.area_regex, "$options": "i"}, f"~{args.area_regex}"
    elif args.area:
        area_clause, label = args.area, args.area
    else:
        area_clause, label = None, "all"
    shard = None
    if args.shard:
        si, sn = (int(x) for x in args.shard.split("/"))
        shard = (si, sn)
        label = f"{label}#{si}/{sn}"
    n = await rescrape_area(db, area_clause, label, args.limit, shard)
    log.info("done: %d upserted", n)


if __name__ == "__main__":
    asyncio.run(main())
