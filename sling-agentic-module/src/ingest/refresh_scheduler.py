"""Periodic catalog refresh — weekly delta + monthly full.

Run via existing scheduler (cron, APScheduler, or Sling-internal
background task). v0 keeps it as a function callable from a cron job.
"""
import logging
from datetime import datetime, timedelta

from scripts.seed_mumbai_catalog import seed_area, MUMBAI_AREAS

log = logging.getLogger("refresh")

async def weekly_delta(db, days: int = 7):
    """Refresh restaurants queried in the last `days` days."""
    cutoff = datetime.utcnow() - timedelta(days=days)
    cursor = db.finderrestaurants.find({"updatedAt": {"$lt": cutoff}}, {"area": 1}).limit(500)
    areas_seen = set()
    async for doc in cursor:
        areas_seen.add(doc["area"])
    log.info("weekly delta touching %d areas", len(areas_seen))
    for area in areas_seen:
        await seed_area(db, area, limit=200)

async def monthly_full(db):
    for area in MUMBAI_AREAS:
        await seed_area(db, area, limit=400)
