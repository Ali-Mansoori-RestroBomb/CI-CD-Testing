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
    """Record a budget LEAN only when the diner EXPLICITLY signalled price.
    budget_band defaults to 'mid' and is always set by the parser, so it is NOT
    an expressed preference — using it would pin every device to 'mid'. price_intent
    and an explicit per-head cap are the real signals; unstated price → no lean."""
    pi = getattr(q, "price_intent", None)
    if pi == "cheap":
        return "value"
    if pi == "premium":
        return "premium"
    if getattr(q, "budget_max_per_head_inr", None):
        return "value"
    return None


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


# ── derivation (pure; safe on None) ──────────────────────────────────────────
_CUISINE_FLOOR = 2   # need ≥2 sightings before a cuisine counts as a preference
_BUDGET_FLOOR = 2
_KNOWN_MIN_TURNS = 3


@dataclass
class Nudge:
    prefer_cuisines: list[str] = field(default_factory=list)  # best-first, ≤2
    budget_lean: str | None = None
    # NOTE: deliberately no area/location field — live GPS owns location.


def _top_over(counter: dict, floor: int, n: int) -> list[str]:
    items = [(k, v) for k, v in (counter or {}).items() if v >= floor]
    items.sort(key=lambda kv: kv[1], reverse=True)
    return [k for k, _ in items[:n]]


def derive_nudge(profile: TasteProfile | None) -> Nudge:
    if profile is None:
        return Nudge()
    cuisines = _top_over(profile.cuisines, _CUISINE_FLOOR, 2)
    budget = None
    if profile.budget_lean:
        k, v = max(profile.budget_lean.items(), key=lambda kv: kv[1])
        if v >= _BUDGET_FLOOR:
            budget = k
    return Nudge(prefer_cuisines=cuisines, budget_lean=budget)


def taste_hint(profile: TasteProfile | None) -> str:
    """Compact human string for the voice. '' when too thin to be worth saying."""
    if profile is None or profile.turn_count < _KNOWN_MIN_TURNS:
        return ""
    parts: list[str] = []
    if profile.dietary:
        parts.append(" & ".join(profile.dietary))
    n = derive_nudge(profile)
    if n.prefer_cuisines:
        parts.append("likes " + " / ".join(n.prefer_cuisines))
    if n.budget_lean:
        budget_label = {"value": "wallet-friendly", "mid": "mid-range",
                        "premium": "premium"}.get(n.budget_lean, n.budget_lean)
        parts.append(budget_label)
    if profile.areas:
        top_area, top_count = max(profile.areas.items(), key=lambda kv: kv[1])
        if top_count >= _CUISINE_FLOOR:
            parts.append(f"mostly {top_area}")
    return " · ".join(parts)


def is_known(profile: TasteProfile | None) -> bool:
    """Gate the recognition beat: enough turns AND a real signal to reference."""
    if profile is None or profile.turn_count < _KNOWN_MIN_TURNS:
        return False
    n = derive_nudge(profile)
    return bool(n.prefer_cuisines or n.budget_lean or profile.dietary)


# ── explicit feedback signals ─────────────────────────────────────────────────
_LOVED_CAP = 24


async def record_feedback(device_id: str, slug: str, signal: str) -> None:
    """signal ∈ {loved, rejected}. Push slug onto that list (most-recent-first,
    capped at _LOVED_CAP), pull from the opposite. Best-effort — never raises."""
    if not device_id or not slug or signal not in ("loved", "rejected"):
        return
    # "rejected" has no Phase-1 caller; feedback route only sends positive types (tag/share/return → "loved"); reserved for future negative signal.
    target, opposite = ("loved", "rejected") if signal == "loved" else ("rejected", "loved")
    try:
        now = datetime.utcnow()
        await _db().findertaste.update_one(
            {"deviceId": device_id},
            {"$pull": {opposite: slug},
             "$push": {target: {"$each": [slug], "$position": 0, "$slice": _LOVED_CAP}},
             "$set": {"lastSeen": now},
             "$setOnInsert": {"deviceId": device_id, "firstSeen": now}},
            upsert=True,
        )
    except Exception as e:  # noqa: BLE001
        log.warning("taste.record_feedback failed (ignored): %s", e)
