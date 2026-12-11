"""DPDP data-subject rights: export + delete, device-scoped.

A device_id is the anonymous handle for finder users (no login required).
This module fulfils DPDP-3: a user may request export or erasure of all
data tied to their device.

Schema facts (verified against migrations):
  finder_users            — device_id column (direct key)
  finder_feedback_events  — user_id FK to finder_users (NOT device_id)
  finder_recommendation_log — user_id FK to finder_users (NOT device_id)
  finder_events           — device_id column (direct key)
  MongoDB finder_sessions — deviceId field (camelCase)

Delete strategy:
  1. Resolve the user's UUID from finder_users by device_id (may be None).
  2. Delete finder_users + finder_events by device_id (direct).
  3. Delete finder_feedback_events + finder_recommendation_log by user_id (FK)
     — skipped if no finder_users row found (nothing to cascade).
     Note: the schema has ON DELETE CASCADE on feedback_events, but we also
     do an explicit delete before deleting finder_users so audit logs capture
     the intent cleanly and the result dict accurately reflects what was touched.
  4. Delete MongoDB finder_sessions by deviceId.

All Supabase calls are best-effort: a failure on one table is logged + skipped
so the caller still gets a 200 with whatever could be done.
"""
from __future__ import annotations

import logging
from typing import Any

logger = logging.getLogger("finder.data_rights")

# ── Supabase client (lazy, same pattern as feedback.py) ──────────────────────

_sb_client = None


def _sb():
    """Lazy Supabase client. Tests monkeypatch this function."""
    global _sb_client
    if _sb_client is None:
        from supabase import create_client
        from src.config.settings import settings

        _sb_client = create_client(
            settings.supabase_url, settings.supabase_service_key
        )
    return _sb_client


# ── MongoDB accessor (lazy, same pattern as session.py) ──────────────────────

_mongo_client = None


def _get_db():
    """Lazy MongoDB accessor. Tests monkeypatch this function."""
    global _mongo_client
    if _mongo_client is None:
        from motor.motor_asyncio import AsyncIOMotorClient
        from src.config.settings import settings

        kwargs: dict[str, Any] = {"serverSelectionTimeoutMS": 5000}
        if getattr(settings, "mongodb_tls_skip_verify", False):
            kwargs["tlsAllowInvalidCertificates"] = True
        _mongo_client = AsyncIOMotorClient(settings.mongodb_uri, **kwargs)
    # Return the default database from the URI
    if hasattr(_mongo_client, "get_default_database"):
        return _mongo_client.get_default_database()
    # Fallback: the fake DB injected in tests has no get_default_database
    return _mongo_client


# ── Internal helpers ─────────────────────────────────────────────────────────


def _resolve_user_id(device_id: str) -> str | None:
    """Look up the finder_users UUID for this device_id. Returns None if not found."""
    try:
        sb = _sb()
        res = sb.table("finder_users").select("id").eq("device_id", device_id).execute()
        if res.data:
            return res.data[0]["id"]
        return None
    except Exception as exc:
        logger.warning("data_rights: could not resolve user_id for device %s: %s", device_id, exc)
        return None


def _select_rows(table: str, col: str, val: str) -> list[dict]:
    """Select all rows from `table` where `col` = `val`. Returns [] on error."""
    try:
        sb = _sb()
        res = sb.table(table).select("*").eq(col, val).execute()
        return res.data or []
    except Exception as exc:
        logger.warning("data_rights: select from %s failed: %s", table, exc)
        return []


def _delete_rows(table: str, col: str, val: str) -> str:
    """Delete rows from `table` where `col` = `val`. Returns 'ok' or 'error'."""
    try:
        sb = _sb()
        sb.table(table).delete().eq(col, val).execute()
        return "ok"
    except Exception as exc:
        logger.warning("data_rights: delete from %s failed: %s", table, exc)
        return "error"


# ── Mongo path (FINDER_ANALYTICS_STORE=mongo) ────────────────────────────────
# When analytics live in Mongo, all four analytics collections are keyed by
# deviceId (camelCase) — there is no user_id UUID FK; deviceId is the universal
# join key (see the analytics-mongodb design spec).


def _mongo_store() -> bool:
    from src.services.finder import analytics_store
    return analytics_store.store_backend() == "mongo"


async def _mongo_find(coll: str, device_id: str) -> list[dict]:
    """Find all docs in a Mongo analytics collection for this deviceId."""
    try:
        from src.services.finder import analytics_store
        db = analytics_store._db()
        out: list[dict] = []
        async for doc in db[coll].find({"deviceId": device_id}):
            doc.pop("_id", None)
            out.append(doc)
        return out
    except Exception as exc:
        logger.warning("data_rights: mongo find from %s failed: %s", coll, exc)
        return []


async def _mongo_delete(coll: str, device_id: str) -> str:
    """Delete all docs in a Mongo analytics collection for this deviceId."""
    try:
        from src.services.finder import analytics_store
        db = analytics_store._db()
        await db[coll].delete_many({"deviceId": device_id})
        return "ok"
    except Exception as exc:
        logger.warning("data_rights: mongo delete from %s failed: %s", coll, exc)
        return "error"


async def _export_device_data_mongo(device_id: str) -> dict:
    """Collect all Mongo analytics docs for this device (keys mirror the
    Supabase shape so the PWA export view is store-agnostic)."""
    from src.services.finder import analytics_store as A
    return {
        "device_id": device_id,
        "finder_users": await _mongo_find(A.USERS, device_id),
        "finder_feedback_events": await _mongo_find(A.FEEDBACK, device_id),
        "finder_recommendation_log": await _mongo_find(A.RECLOG, device_id),
        "finder_events": await _mongo_find(A.EVENTS, device_id),
    }


# ── Public API ────────────────────────────────────────────────────────────────


async def export_device_data(device_id: str) -> dict:
    """Collect all analytics rows for this device and return them.

    Routes to Mongo (deviceId-keyed) or Supabase by FINDER_ANALYTICS_STORE.
    """
    if _mongo_store():
        return await _export_device_data_mongo(device_id)
    return _export_device_data_supabase(device_id)


def _export_device_data_supabase(device_id: str) -> dict:
    """Collect all Supabase rows for this device and return them.

    Returns:
        {
          "device_id": <str>,
          "finder_users": [...],
          "finder_feedback_events": [...],
          "finder_recommendation_log": [...],
          "finder_events": [...],
        }

    Best-effort: a failing table contributes an empty list rather than
    raising so the caller always gets a usable response.
    """
    # 1. finder_users — direct device_id
    users = _select_rows("finder_users", "device_id", device_id)

    # 2. Resolve FK tables via user_id (may be None if no user row exists)
    user_id: str | None = users[0]["id"] if users else _resolve_user_id(device_id)

    feedback = _select_rows("finder_feedback_events", "user_id", user_id) if user_id else []
    reclog = _select_rows("finder_recommendation_log", "user_id", user_id) if user_id else []

    # 3. finder_events — direct device_id
    events = _select_rows("finder_events", "device_id", device_id)

    return {
        "device_id": device_id,
        "finder_users": users,
        "finder_feedback_events": feedback,
        "finder_recommendation_log": reclog,
        "finder_events": events,
    }


async def delete_device_data(device_id: str) -> dict:
    """Erase all data tied to this device_id across Supabase and MongoDB.

    Delete order:
      1. FK-keyed tables first (feedback_events, recommendation_log) by user_id
         so the ON DELETE CASCADE on finder_users doesn't race with our audit.
      2. finder_users by device_id.
      3. finder_events by device_id.
      4. MongoDB finder_sessions by deviceId.

    Returns:
        {"ok": True, "deleted": {"finder_users": "ok"|"error", ...}}

    Idempotent — deleting a device with no rows is a no-op returning ok=True.
    """
    deleted: dict[str, str] = {}

    if _mongo_store():
        # Analytics live in Mongo, all keyed by deviceId (no UUID FK).
        from src.services.finder import analytics_store as A
        deleted["finder_feedback_events"] = await _mongo_delete(A.FEEDBACK, device_id)
        deleted["finder_recommendation_log"] = await _mongo_delete(A.RECLOG, device_id)
        deleted["finder_users"] = await _mongo_delete(A.USERS, device_id)
        deleted["finder_events"] = await _mongo_delete(A.EVENTS, device_id)
    else:
        # Resolve UUID before we delete finder_users (cascade would drop it)
        user_id = _resolve_user_id(device_id)

        # 1. FK-keyed tables — only attempt if we have a user_id
        if user_id:
            deleted["finder_feedback_events"] = _delete_rows(
                "finder_feedback_events", "user_id", user_id
            )
            deleted["finder_recommendation_log"] = _delete_rows(
                "finder_recommendation_log", "user_id", user_id
            )
        else:
            # No user row — nothing to cascade; mark as ok (idempotent)
            deleted["finder_feedback_events"] = "ok"
            deleted["finder_recommendation_log"] = "ok"

        # 2. finder_users by device_id
        deleted["finder_users"] = _delete_rows("finder_users", "device_id", device_id)

        # 3. finder_events by device_id
        deleted["finder_events"] = _delete_rows("finder_events", "device_id", device_id)

    # 4. MongoDB finder_sessions by deviceId
    try:
        db = _get_db()
        await db.finder_sessions.delete_many({"deviceId": device_id})
        deleted["finder_sessions_mongo"] = "ok"
    except Exception as exc:
        logger.warning("data_rights: mongo finder_sessions delete failed: %s", exc)
        deleted["finder_sessions_mongo"] = "error"

    # 5. MongoDB finderwaitlists by deviceId (carries the most identifying PII:
    #    phone/email). Encrypted at rest, but erasure must still remove the row.
    try:
        db = _get_db()
        await db.finderwaitlists.delete_many({"deviceId": device_id})
        deleted["finderwaitlists_mongo"] = "ok"
    except Exception as exc:
        logger.warning("data_rights: mongo finderwaitlists delete failed: %s", exc)
        deleted["finderwaitlists_mongo"] = "error"

    return {"ok": True, "deleted": deleted}
