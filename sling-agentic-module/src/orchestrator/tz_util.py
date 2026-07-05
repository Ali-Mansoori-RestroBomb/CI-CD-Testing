"""Business timezone for day/hour bucketing (per-outlet, default Asia/Kolkata).

Analytics/forecast pipelines must bucket orders by the OUTLET'S wall clock, not UTC.
Resolve the timezone with get_business_tz(), then pass it to MongoDB's
$hour / $dayOfWeek / $dateToString via the `timezone` arg, or use to_local() for
Python-side grouping of `createdAt` values.
"""
from __future__ import annotations

from datetime import datetime, timezone as _utc  # noqa: F401
from zoneinfo import ZoneInfo

from bson import ObjectId

DEFAULT_TZ = "Asia/Kolkata"


def _rid(restaurant_id):
    if isinstance(restaurant_id, ObjectId):
        return restaurant_id
    try:
        return ObjectId(str(restaurant_id))
    except Exception:
        return None


async def get_business_tz(db, restaurant_id) -> str:
    """The outlet's settings.timezone (default Asia/Kolkata)."""
    rid = _rid(restaurant_id)
    if db is None or rid is None:
        return DEFAULT_TZ
    try:
        r = await db["restaurants"].find_one({"_id": rid}, {"settings.timezone": 1})
    except Exception:
        return DEFAULT_TZ
    tz = ((r or {}).get("settings") or {}).get("timezone")
    return tz or DEFAULT_TZ


def to_local(dt, tz: str = DEFAULT_TZ):
    """Convert a Mongo UTC datetime (naive or aware) to the outlet's local wall-clock time."""
    if dt is None:
        return None
    if getattr(dt, "tzinfo", None) is None:
        dt = dt.replace(tzinfo=_utc.utc)
    try:
        return dt.astimezone(ZoneInfo(tz))
    except Exception:
        return dt.astimezone(ZoneInfo(DEFAULT_TZ))
