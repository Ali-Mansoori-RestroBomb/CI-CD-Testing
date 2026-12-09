"""Mongo-backed TTL cache for heavy brain report endpoints.

The fast brain tabs (pulse / churn / offers / prep) read a stored result and
regenerate via an explicit POST. The slow tabs (pricing / staff insights /
inventory alerts) recomputed everything — including live LLM calls — on every
page view, which is why those pages took ~8-12s to paint. This gives the heavy
GETs the same read-stored behaviour with a freshness window:

    data = await cached_report(rid, "pricing_suggestions", ttl_seconds=6*3600,
                               compute=lambda: get_pricing_suggestions(rid))

First view (or expired / ?refresh=1) computes + stores; every other view is a
single indexed Mongo read. Stored in `brain_report_cache` (Mongo is the main
operational DB). Error payloads are never cached. Returned cached payloads
carry `_cached: True` + `_computedAt` so the UI can show freshness.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Awaitable, Callable

import structlog

log = structlog.get_logger()

_indexed = False


def _coll():
    from src.config.database import get_mongo_client
    client = get_mongo_client()
    return None if client is None else client.get_default_database()["brain_report_cache"]


async def _ensure_index(coll) -> None:
    global _indexed
    if _indexed:
        return
    try:
        await coll.create_index([("restaurantId", 1), ("kind", 1)], unique=True)
        _indexed = True
    except Exception:
        pass


def _looks_like_error(payload: Any) -> bool:
    return not isinstance(payload, dict) or bool(payload.get("error"))


async def cached_report(
    restaurant_id: str,
    kind: str,
    ttl_seconds: int,
    compute: Callable[[], Awaitable[dict]],
    refresh: bool = False,
) -> dict:
    """Return the stored report when fresh; else compute, store, return.

    Degrades gracefully: with no Mongo (or a read/write failure) it simply
    computes — never raises because of the cache itself.
    """
    coll = _coll()
    now = datetime.now(timezone.utc)

    if coll is not None and not refresh:
        try:
            doc = await coll.find_one({"restaurantId": restaurant_id, "kind": kind})
            if doc:
                computed_at = doc.get("computedAt")
                if computed_at is not None and computed_at.tzinfo is None:
                    computed_at = computed_at.replace(tzinfo=timezone.utc)
                if computed_at and (now - computed_at).total_seconds() < ttl_seconds:
                    payload = doc.get("payload") or {}
                    return {**payload, "_cached": True,
                            "_computedAt": computed_at.isoformat()}
        except Exception as e:
            log.warning("report_cache_read_failed", kind=kind, error=str(e)[:120])

    data = await compute()

    if coll is not None and not _looks_like_error(data):
        try:
            await _ensure_index(coll)
            await coll.update_one(
                {"restaurantId": restaurant_id, "kind": kind},
                {"$set": {"payload": data, "computedAt": now}},
                upsert=True,
            )
        except Exception as e:
            log.warning("report_cache_write_failed", kind=kind, error=str(e)[:120])

    return data


async def invalidate(restaurant_id: str, kind: str) -> None:
    """Drop a cached report so the next read recomputes (e.g. after a write changes the data)."""
    coll = _coll()
    if coll is None:
        return
    try:
        await coll.delete_one({"restaurantId": restaurant_id, "kind": kind})
    except Exception as e:
        log.warning("report_cache_invalidate_failed", kind=kind, error=str(e)[:120])
