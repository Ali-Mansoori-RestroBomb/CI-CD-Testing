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


async def record_events(rows: list[dict]) -> int:
    """Bulk-insert event rows into finder_events. Stamps createdAt if absent.
    Fire-and-forget semantics — returns count written, 0 on any failure."""
    if not rows:
        return 0
    if store_backend() == "supabase":
        from src.services.finder.events import record_events_sync
        import asyncio
        return await asyncio.to_thread(record_events_sync, rows)
    db = _db()
    now = _now()
    for r in rows:
        r.setdefault("createdAt", now)
        r.setdefault("props", {})
    try:
        res = await db[EVENTS].insert_many(rows, ordered=False)
        return len(res.inserted_ids)
    except Exception as e:
        log.warning("record_events failed: %s", e)
        return 0


async def log_recommendation(payload: dict):
    """Insert one finder_recommendation_log row. Returns the doc's id (or None)."""
    if store_backend() == "supabase":
        return 0  # legacy Supabase path handled by the old orchestrator code
    db = _db()
    payload = dict(payload)
    payload.setdefault("createdAt", _now())
    payload.setdefault("noMatch", bool(payload.get("noMatch")))
    try:
        res = await db[RECLOG].insert_one(payload)
        return res.inserted_id
    except Exception as e:
        log.warning("log_recommendation failed: %s", e)
        return None
