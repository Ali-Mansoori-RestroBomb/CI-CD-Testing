"""Nightly par-suggester cron.

Runs once per restaurant at ~02:00 Asia/Kolkata, staggered by `hash(rid) % 60`
minutes so that the scan load is spread across the hour. Fleet-safe: MongoDB
only, no LLM cost.
"""

from __future__ import annotations

import asyncio
from datetime import datetime
from typing import Optional

import structlog
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
from bson import ObjectId

from src.config.database import get_mongo_client
from src.orchestrator.par_suggester import compute_and_store_par_suggestions

log = structlog.get_logger()

_scheduler: Optional[AsyncIOScheduler] = None


def _db():
    client = get_mongo_client()
    return client.get_default_database() if client else None


async def _list_active_restaurants() -> list[str]:
    db = _db()
    if db is None:
        return []
    rows = await db["restaurants"].find(
        {
            "plan.isActive": True,
            "$or": [
                {"plan.features.brainSuggestedPar": True},
                {"plan.featureOverrides.brainSuggestedPar": True},
                {"plan.tier": {"$in": ["growth", "pro", "enterprise"]}},
            ],
        },
        {"_id": 1},
    ).to_list(length=10000)
    return [str(r["_id"]) for r in rows]


async def _run_for_restaurant(restaurant_id: str) -> None:
    try:
        result = await compute_and_store_par_suggestions(restaurant_id)
        log.info(
            "par_cron_restaurant_done",
            restaurant_id=restaurant_id,
            updated=result.get("updated"),
            skipped=result.get("skipped"),
        )
    except Exception as e:
        log.error(
            "par_cron_restaurant_failed",
            restaurant_id=restaurant_id,
            error=str(e),
        )


async def run_par_suggester_fleet() -> dict:
    """Run par suggester across every eligible restaurant, staggered by hash."""
    rids = await _list_active_restaurants()
    if not rids:
        log.info("par_cron_no_eligible_restaurants")
        return {"restaurants": 0}

    log.info("par_cron_started", restaurants=len(rids))

    # Group by stagger-minute so each batch starts 60s apart.
    buckets: dict[int, list[str]] = {}
    for rid in rids:
        buckets.setdefault(hash(rid) % 60, []).append(rid)

    for minute in sorted(buckets.keys()):
        for rid in buckets[minute]:
            await _run_for_restaurant(rid)
        # sleep until the next bucket (best-effort; if the batch ran long we skip ahead)
        if minute != max(buckets.keys()):
            await asyncio.sleep(60)

    log.info("par_cron_finished", restaurants=len(rids))
    return {"restaurants": len(rids)}


def start_par_cron() -> None:
    """Attach the 02:00 IST cron job. Idempotent."""
    global _scheduler
    if _scheduler is not None:
        return

    scheduler = AsyncIOScheduler(timezone="Asia/Kolkata")
    scheduler.add_job(
        run_par_suggester_fleet,
        CronTrigger(hour=2, minute=0, timezone="Asia/Kolkata"),
        id="par_suggester_fleet",
        replace_existing=True,
    )
    scheduler.start()
    _scheduler = scheduler
    log.info("par_cron_scheduled", when="02:00 Asia/Kolkata daily")


def stop_par_cron() -> None:
    global _scheduler
    if _scheduler is not None:
        _scheduler.shutdown(wait=False)
        _scheduler = None
        log.info("par_cron_stopped")
