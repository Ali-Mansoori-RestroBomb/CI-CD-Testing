"""MongoDB-backed finder analytics — the single interface for the event stream,
recommendation log, feedback, and users. Replaces the Supabase analytics path.
Backend selected by FINDER_ANALYTICS_STORE ('mongo' default | 'supabase')."""
import os
import logging
from datetime import datetime, timezone

log = logging.getLogger("finder.analytics_store")

EVENTS = "finder_events"
RECLOG = "finder_recommendation_log"
FEEDBACK = "finder_feedback_events"
USERS = "finder_users"

EVENTS_TTL_DAYS = 90
RECLOG_TTL_DAYS = 90


def store_backend() -> str:
    """'mongo' (default) | 'supabase' — single-flag rollback."""
    return os.environ.get("FINDER_ANALYTICS_STORE", "mongo").strip().lower()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _db():
    from src.services.finder.locations import _db as _finder_db
    return _finder_db()


async def ensure_indexes() -> None:
    """Create the analytics indexes idempotently. Safe to call at startup."""
    db = _db()
    try:
        await db[EVENTS].create_index([("eventType", 1), ("createdAt", -1)])
        await db[EVENTS].create_index([("restaurantId", 1), ("eventType", 1)])
        await db[EVENTS].create_index([("area", 1), ("createdAt", -1)])
        await db[EVENTS].create_index([("deviceId", 1), ("createdAt", -1)])
        await db[EVENTS].create_index([("sessionId", 1)])
        await db[EVENTS].create_index("createdAt", expireAfterSeconds=EVENTS_TTL_DAYS * 86400)
        await db[RECLOG].create_index([("createdAt", -1)])
        await db[RECLOG].create_index([("noMatch", 1)])
        await db[RECLOG].create_index([("deviceId", 1)])
        await db[RECLOG].create_index("createdAt", expireAfterSeconds=RECLOG_TTL_DAYS * 86400)
        await db[FEEDBACK].create_index(
            [("deviceId", 1), ("restaurantId", 1), ("occasion", 1), ("type", 1)], unique=True)
        await db[FEEDBACK].create_index([("restaurantId", 1), ("occasion", 1)])
        await db[FEEDBACK].create_index([("createdAt", -1)])
        await db[USERS].create_index([("deviceId", 1)], unique=True)
    except Exception as e:  # never let index setup break startup
        log.warning("analytics ensure_indexes failed: %s", e)
