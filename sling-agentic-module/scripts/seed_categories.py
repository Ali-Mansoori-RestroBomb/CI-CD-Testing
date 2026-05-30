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


async def seed_area_categories(db, area: str, force: bool = False) -> int:
    """Scrape every missing category for one area through the Google -> dedup ->
    persist pipeline. Skips (area, category) pairs already checkpointed unless
    `force`. A single failed category is logged and skipped (NOT checkpointed, so a
    resume retries it) and never aborts the rest. Returns total docs upserted."""
    total = 0
    for cat in CATEGORY_QUERIES:
        if not force and await _is_done(db, area, cat):
            log.info("[%s/%s] skip (already done)", area, cat)
            continue
        query = f"{cat} in {area} mumbai"
        try:
            records = await asyncio.to_thread(google_scrape.scrape, query, None, 15, "90s")
        except Exception as e:
            log.warning("[%s/%s] scrape failed, will retry next run: %s", area, cat, e)
            continue
        records = [r for r in records if not is_promoted(r, "google")]
        groups = find_matches(records)
        written = 0
        for group in groups:
            doc = merge_records(group)
            await upsert_restaurant(db.finderrestaurants, doc)
            written += 1
        await _mark_done(db, area, cat, written)
        total += written
        log.info("[%s/%s] %d scraped -> %d upserted", area, cat, len(records), written)
    return total
