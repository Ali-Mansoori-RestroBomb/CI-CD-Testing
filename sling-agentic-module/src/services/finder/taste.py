# sling-agentic-module/src/services/finder/taste.py
"""Per-device taste memory — learns silently from concierge usage.

One upsert doc per deviceId in `findertaste`. Every function called from a
request path is best-effort: it must never raise into the caller (memory is
never load-bearing). Location is intentionally NOT part of the ranking nudge —
live GPS owns location; remembered area feeds only the voice hint.
"""
from __future__ import annotations
from dataclasses import dataclass, field
from datetime import datetime
import logging

from motor.motor_asyncio import AsyncIOMotorClient

from src.models.finder import StructuredQuery

log = logging.getLogger(__name__)

_CUISINE_CAP = 12   # keep the top-N cuisine counters
_AREA_CAP = 8

_client_singleton: AsyncIOMotorClient | None = None


def taste_enabled() -> bool:
    from src.config.settings import settings
    return bool(getattr(settings, "finder_taste_memory", False))


def _db():
    global _client_singleton
    if _client_singleton is None:
        from src.config.settings import settings
        kwargs = {"serverSelectionTimeoutMS": 5000}
        if getattr(settings, "mongodb_tls_skip_verify", False):
            kwargs["tlsAllowInvalidCertificates"] = True
        _client_singleton = AsyncIOMotorClient(settings.mongodb_uri, **kwargs)
    return _client_singleton.get_default_database()


@dataclass
class TasteProfile:
    device_id: str
    dietary: list[str] = field(default_factory=list)
    cuisines: dict[str, int] = field(default_factory=dict)
    areas: dict[str, int] = field(default_factory=dict)
    budget_lean: dict[str, int] = field(default_factory=dict)
    loved: list[str] = field(default_factory=list)
    rejected: list[str] = field(default_factory=list)
    turn_count: int = 0


def _budget_bucket(q: StructuredQuery) -> str | None:
    b = getattr(q, "budget_band", None)
    return b if b in ("value", "mid", "premium") else None


async def observe(device_id: str, intent: StructuredQuery) -> None:
    """Increment counters from a parsed query. Best-effort, never raises."""
    if not device_id:
        return
    try:
        cuisines = [c.lower() for c in (getattr(intent, "cuisine_tokens", None) or []) if c]
        area = (getattr(intent, "area", None) or "").strip().lower() or None
        budget = _budget_bucket(intent)

        inc: dict[str, int] = {"turnCount": 1}
        for c in dict.fromkeys(cuisines):
            inc[f"cuisines.{c}"] = 1
        if area:
            inc[f"areas.{area}"] = 1
        if budget:
            inc[f"budgetLean.{budget}"] = 1

        now = datetime.utcnow()
        await _db().findertaste.update_one(
            {"deviceId": device_id},
            {"$inc": inc,
             "$set": {"lastSeen": now},
             "$setOnInsert": {"deviceId": device_id, "firstSeen": now}},
            upsert=True,
        )
    except Exception as e:  # noqa: BLE001 — memory is never load-bearing
        log.warning("taste.observe failed (ignored): %s", e)


def _trim(counter: dict, cap: int) -> dict:
    if not counter or len(counter) <= cap:
        return counter or {}
    top = sorted(counter.items(), key=lambda kv: kv[1], reverse=True)[:cap]
    return dict(top)


async def load(device_id: str) -> TasteProfile | None:
    """Read the profile. Best-effort — returns None on any error/miss."""
    if not device_id:
        return None
    try:
        doc = await _db().findertaste.find_one({"deviceId": device_id})
        if not doc:
            return None
        return TasteProfile(
            device_id=device_id,
            dietary=list(doc.get("dietary") or []),
            cuisines=_trim(doc.get("cuisines") or {}, _CUISINE_CAP),
            areas=_trim(doc.get("areas") or {}, _AREA_CAP),
            budget_lean=doc.get("budgetLean") or {},
            loved=list(doc.get("loved") or []),
            rejected=list(doc.get("rejected") or []),
            turn_count=int(doc.get("turnCount") or 0),
        )
    except Exception as e:  # noqa: BLE001
        log.warning("taste.load failed (ignored): %s", e)
        return None
