# Finder Taste Memory Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A per-device taste profile that learns silently from concierge usage, soft-nudges ranking as a tiebreaker on vague queries only, and feeds the concierge voice a recognition hint — with phone fields declared for the Phase-2 number capture.

**Architecture:** One new module `services/finder/taste.py` owns a Mongo `findertaste` collection (upsert per `deviceId`) plus pure derivation helpers. Two integration seams — `orchestrator.recommend` (capture + ranking nudge) and `concierge._run_concierge_v2` (capture + voice hint + recognition beat). All taste calls in request paths are best-effort and flag-gated by `FINDER_TASTE_MEMORY`.

**Tech Stack:** Python 3 / FastAPI brain, Motor (async MongoDB), Pydantic v2, pytest. PII via existing `src/services/finder/pii_crypto.py`.

## Global Constraints

- **Scope = Phase 1 only.** Phone/WhatsApp capture UI + send path are Phase 2 — declare the storage fields, write nothing that sends a message.
- **Memory is never load-bearing.** Every `taste.*` call invoked from a request path MUST be wrapped so it can never raise into the caller; on error, log and continue as if no memory.
- **Location is GPS-only.** `_merge_taste` MUST NOT set any area/region/location field. Remembered area appears only in the voice hint string.
- **Soft = tiebreaker only.** The ranking nudge may only re-order candidates whose `match_strength` is within epsilon; it must never promote a relevance-gated-out candidate.
- **Work only in** `/Users/dashdub/Documents/SaaS/restrobomb-finder-study`. Never edit anything under `restrobomb.nosync` (its venv is used to run tests only).
- **MONGODB_URI is shared prod/dev** — any Mongo write hits PROD. Tests MUST use a fake/in-memory DB (monkeypatch `taste._db`), never the real client.
- **Stage explicit paths in commits** — never `git add -A`.
- **Test command (run from the worktree, using the main repo's venv):**
  ```bash
  cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
  PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <path> -q
  ```
- **Flag:** `FINDER_TASTE_MEMORY` (read via `src.config.settings.settings`, default off). When off, capture/nudge/voice-hint/recognition are all skipped.

---

### Task 1: `taste.py` — storage core (`observe`, `load`, model, flag)

**Files:**
- Create: `sling-agentic-module/src/services/finder/taste.py`
- Test: `sling-agentic-module/tests/test_finder_taste.py`

**Interfaces:**
- Consumes: `StructuredQuery` from `src.models.finder`; `settings` from `src.config.settings`.
- Produces:
  - `def taste_enabled() -> bool`
  - `def _db()` — returns the default Mongo database (mirrors `coverage._db`; monkeypatched in tests)
  - `async def observe(device_id: str, intent: StructuredQuery) -> None`
  - `async def load(device_id: str) -> TasteProfile | None`
  - `class TasteProfile` with fields: `device_id: str`, `dietary: list[str]`, `cuisines: dict[str,int]`, `areas: dict[str,int]`, `budget_lean: dict[str,int]`, `loved: list[str]`, `rejected: list[str]`, `turn_count: int`

- [ ] **Step 1: Write the failing test**

```python
# sling-agentic-module/tests/test_finder_taste.py
import asyncio
import pytest
from src.services.finder import taste
from src.models.finder import StructuredQuery


class FakeColl:
    def __init__(self):
        self.doc = None
    async def update_one(self, flt, update, upsert=False):
        if self.doc is None:
            self.doc = {"deviceId": flt["deviceId"]}
            self.doc.update(update.get("$setOnInsert", {}))
        for k, v in update.get("$set", {}).items():
            self.doc[k] = v
        for k, v in update.get("$inc", {}).items():
            if "." in k:                          # nest dotted keys like real Mongo
                parent, child = k.split(".", 1)
                self.doc.setdefault(parent, {})
                self.doc[parent][child] = self.doc[parent].get(child, 0) + v
            else:
                self.doc[k] = self.doc.get(k, 0) + v
    async def find_one(self, flt):
        return self.doc


class FakeDB:
    def __init__(self):
        self.findertaste = FakeColl()


def _patch(monkeypatch):
    db = FakeDB()
    monkeypatch.setattr(taste, "_db", lambda: db)
    return db


def test_observe_accumulates_then_loads(monkeypatch):
    _patch(monkeypatch)
    q = StructuredQuery(raw="bbq in bandra", cuisine_tokens=["bbq"],
                        area="Bandra West", budget_band="value")
    asyncio.run(taste.observe("dev-1", q))
    asyncio.run(taste.observe("dev-1", q))
    prof = asyncio.run(taste.load("dev-1"))
    assert prof is not None
    assert prof.cuisines.get("bbq") == 2
    assert prof.areas.get("bandra west") == 2
    assert prof.budget_lean.get("value") == 2
    assert prof.turn_count == 2


def test_observe_never_raises_on_bad_db(monkeypatch):
    class Boom:
        def __getattr__(self, _):
            raise RuntimeError("mongo down")
    monkeypatch.setattr(taste, "_db", lambda: Boom())
    # must swallow and return None — memory is never load-bearing
    asyncio.run(taste.observe("dev-1", StructuredQuery(raw="x")))


def test_load_missing_device_returns_none(monkeypatch):
    _patch(monkeypatch)
    assert asyncio.run(taste.load("nobody")) is None
```

- [ ] **Step 2: Run test to verify it fails**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_finder_taste.py -q
```
Expected: FAIL with `ModuleNotFoundError` / `AttributeError: module 'taste' has no attribute 'observe'`.

- [ ] **Step 3: Write minimal implementation**

```python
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
    except Exception as e:  # noqa: BLE001
        log.warning("taste.load failed (ignored): %s", e)
        return None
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
```

- [ ] **Step 4: Run test to verify it passes**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_finder_taste.py -q
```
Expected: PASS (3 passed).

- [ ] **Step 5: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study && \
git add sling-agentic-module/src/services/finder/taste.py sling-agentic-module/tests/test_finder_taste.py && \
git commit -m "feat(finder-taste): findertaste storage core — observe + load (best-effort)"
```

---

### Task 2: derivation helpers — `derive_nudge`, `taste_hint`, `is_known`

**Files:**
- Modify: `sling-agentic-module/src/services/finder/taste.py` (append)
- Test: `sling-agentic-module/tests/test_finder_taste_derive.py`

**Interfaces:**
- Consumes: `TasteProfile` from Task 1.
- Produces:
  - `@dataclass class Nudge: prefer_cuisines: list[str]; budget_lean: str | None` — `prefer_cuisines` ordered best-first, ≤2 items; **no area field by design**.
  - `def derive_nudge(profile: TasteProfile | None) -> Nudge`
  - `def taste_hint(profile: TasteProfile | None) -> str`
  - `def is_known(profile: TasteProfile | None) -> bool`

- [ ] **Step 1: Write the failing test**

```python
# sling-agentic-module/tests/test_finder_taste_derive.py
from src.services.finder.taste import (
    TasteProfile, derive_nudge, taste_hint, is_known,
)


def _profile(**kw):
    base = dict(device_id="d", turn_count=5)
    base.update(kw)
    return TasteProfile(**base)


def test_derive_nudge_picks_dominant_cuisine_and_budget():
    p = _profile(cuisines={"bbq": 5, "cafe": 1}, budget_lean={"value": 4, "mid": 1})
    n = derive_nudge(p)
    assert n.prefer_cuisines[0] == "bbq"
    assert n.budget_lean == "value"
    assert not hasattr(n, "prefer_areas")  # area is never a ranking nudge


def test_derive_nudge_empty_on_thin_data():
    n = derive_nudge(_profile(cuisines={"bbq": 1}, budget_lean={}))
    assert n.prefer_cuisines == []        # below the floor
    assert n.budget_lean is None


def test_derive_nudge_none_profile():
    n = derive_nudge(None)
    assert n.prefer_cuisines == [] and n.budget_lean is None


def test_taste_hint_compact_string():
    p = _profile(dietary=["veg"], cuisines={"cafe": 4}, areas={"mahavir nagar": 6},
                 budget_lean={"value": 5})
    h = taste_hint(p)
    assert "veg" in h and "mahavir nagar" in h.lower()


def test_taste_hint_empty_when_thin():
    assert taste_hint(_profile(turn_count=1)) == ""
    assert taste_hint(None) == ""


def test_is_known_requires_turns_and_signal():
    assert is_known(_profile(turn_count=3, cuisines={"bbq": 3})) is True
    assert is_known(_profile(turn_count=2, cuisines={"bbq": 3})) is False  # too few turns
    assert is_known(_profile(turn_count=9, cuisines={"bbq": 1})) is False  # no dominant signal
    assert is_known(None) is False
```

- [ ] **Step 2: Run test to verify it fails**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_finder_taste_derive.py -q
```
Expected: FAIL with `ImportError: cannot import name 'derive_nudge'`.

- [ ] **Step 3: Write minimal implementation** (append to `taste.py`)

```python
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
        parts.append({"value": "wallet-friendly", "mid": "mid-range",
                      "premium": "premium"}[n.budget_lean])
    if profile.areas:
        top_area = max(profile.areas.items(), key=lambda kv: kv[1])[0]
        parts.append(f"mostly {top_area}")
    return " · ".join(parts)


def is_known(profile: TasteProfile | None) -> bool:
    """Gate the recognition beat: enough turns AND a real signal to reference."""
    if profile is None or profile.turn_count < _KNOWN_MIN_TURNS:
        return False
    n = derive_nudge(profile)
    return bool(n.prefer_cuisines or n.budget_lean or profile.dietary)
```

- [ ] **Step 4: Run test to verify it passes**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_finder_taste_derive.py -q
```
Expected: PASS (6 passed).

- [ ] **Step 5: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study && \
git add sling-agentic-module/src/services/finder/taste.py sling-agentic-module/tests/test_finder_taste_derive.py && \
git commit -m "feat(finder-taste): derive_nudge + taste_hint + is_known (area is voice-only)"
```

---

### Task 3: `record_feedback` + wire feedback signals

**Files:**
- Modify: `sling-agentic-module/src/services/finder/taste.py` (append `record_feedback`)
- Modify: `sling-agentic-module/src/services/finder/feedback.py` (call `record_feedback` from the existing feedback entry point)
- Test: `sling-agentic-module/tests/test_finder_taste.py` (append)

**Interfaces:**
- Consumes: `_db` from Task 1.
- Produces: `async def record_feedback(device_id: str, slug: str, signal: str) -> None` where `signal ∈ {"loved","rejected"}`. Pushes `slug` onto the matching list (cap 24, most-recent-first) and pulls it from the opposite list. Best-effort.

- [ ] **Step 1: Write the failing test** (append to `tests/test_finder_taste.py`)

```python
def test_record_feedback_moves_slug_between_lists(monkeypatch):
    db = _patch(monkeypatch)
    # FakeColl needs $push/$pull/$slice support for this test:
    asyncio.run(taste.record_feedback("dev-2", "the-table", "loved"))
    prof = asyncio.run(taste.load("dev-2"))
    assert "the-table" in prof.loved
    asyncio.run(taste.record_feedback("dev-2", "the-table", "rejected"))
    prof = asyncio.run(taste.load("dev-2"))
    assert "the-table" in prof.rejected and "the-table" not in prof.loved


def test_record_feedback_bad_signal_noop(monkeypatch):
    _patch(monkeypatch)
    asyncio.run(taste.record_feedback("dev-2", "x", "bogus"))  # must not raise
```

Also extend `FakeColl` at the top of the file to support push/pull/slice:

```python
class FakeColl:
    def __init__(self):
        self.doc = None
    async def update_one(self, flt, update, upsert=False):
        if self.doc is None:
            self.doc = {"deviceId": flt["deviceId"]}
            self.doc.update(update.get("$setOnInsert", {}))
        for k, v in update.get("$set", {}).items():
            self.doc[k] = v
        for k, v in update.get("$inc", {}).items():
            if "." in k:
                parent, child = k.split(".", 1)
                self.doc.setdefault(parent, {})
                self.doc[parent][child] = self.doc[parent].get(child, 0) + v
            else:
                self.doc[k] = self.doc.get(k, 0) + v
        for k, v in update.get("$pull", {}).items():
            self.doc[k] = [x for x in self.doc.get(k, []) if x != v]
        for k, spec in update.get("$push", {}).items():
            cur = [spec["$each"][0]] + self.doc.get(k, [])   # prepend (most-recent-first)
            slc = spec.get("$slice")
            self.doc[k] = cur[:slc] if isinstance(slc, int) and slc >= 0 else cur
    async def find_one(self, flt):
        return self.doc
```

- [ ] **Step 2: Run test to verify it fails**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_finder_taste.py -q
```
Expected: FAIL with `AttributeError: module 'taste' has no attribute 'record_feedback'`.

- [ ] **Step 3: Write minimal implementation** (append to `taste.py`)

```python
_LOVED_CAP = 24


async def record_feedback(device_id: str, slug: str, signal: str) -> None:
    """signal ∈ {loved, rejected}. Push slug onto that list (most-recent-first,
    capped), pull from the opposite. Best-effort — never raises."""
    if not device_id or not slug or signal not in ("loved", "rejected"):
        return
    target, opposite = ("loved", "rejected") if signal == "loved" else ("rejected", "loved")
    try:
        await _db().findertaste.update_one(
            {"deviceId": device_id},
            {"$pull": {opposite: slug},
             "$push": {target: {"$each": [slug], "$position": 0, "$slice": _LOVED_CAP}},
             "$set": {"lastSeen": datetime.utcnow()},
             "$setOnInsert": {"deviceId": device_id, "firstSeen": datetime.utcnow()}},
            upsert=True,
        )
    except Exception as e:  # noqa: BLE001
        log.warning("taste.record_feedback failed (ignored): %s", e)
```

Then, in `src/services/finder/feedback.py`, after the existing feedback is
recorded, add a best-effort taste write. Locate the public feedback function
(the one that receives `device_id`, a place `slug`, and a signal/action), and
append, mapping the existing action vocabulary to loved/rejected:

```python
# at the end of the feedback-recording function, after the Supabase write:
from src.services.finder import taste as _taste
_signal = "loved" if action in ("save", "went", "share", "thumbs_up") else (
          "rejected" if action in ("hide", "thumbs_down", "not_this") else None)
if _signal:
    try:
        await _taste.record_feedback(device_id, slug, _signal)
    except Exception:  # noqa: BLE001 — never block feedback on memory
        pass
```

> If `feedback.py`'s entry function is sync, call via the same pattern already
> used there to schedule async work; if no slug/action is available at that
> site, wire `record_feedback` at the route handler in `src/routes/finder.py`
> where the feedback payload (slug + action + device) is in scope instead. Match
> the actual action enum values present in the code.

- [ ] **Step 4: Run test to verify it passes**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_finder_taste.py -q
```
Expected: PASS (5 passed).

- [ ] **Step 5: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study && \
git add sling-agentic-module/src/services/finder/taste.py sling-agentic-module/tests/test_finder_taste.py sling-agentic-module/src/services/finder/feedback.py && \
git commit -m "feat(finder-taste): record_feedback + wire loved/rejected from feedback events"
```

---

### Task 4: ranking nudge — `StructuredQuery` fields + `_merge_taste` + `score_v2` tiebreak

**Files:**
- Modify: `sling-agentic-module/src/models/finder.py` (add fields to `StructuredQuery`)
- Modify: `sling-agentic-module/src/services/finder/orchestrator.py` (add `_merge_taste`, `_is_vague`)
- Modify: `sling-agentic-module/src/services/finder/ranking/score_v2.py` (`score_one_v2` taste tiebreak)
- Test: `sling-agentic-module/tests/test_finder_taste_ranking.py`

**Interfaces:**
- Consumes: `Nudge` from Task 2.
- Produces:
  - `StructuredQuery.prefer_cuisines: list[str] = []` and `StructuredQuery.budget_lean: Optional[PriceBand] = None`
  - `orchestrator._is_vague(q: StructuredQuery) -> bool` — True when no cuisine/dish/specialty signal.
  - `orchestrator._merge_taste(q: StructuredQuery, nudge) -> StructuredQuery` — returns q with `prefer_*` set **only when `_is_vague(q)`**; never sets area.

- [ ] **Step 1: Write the failing test**

```python
# sling-agentic-module/tests/test_finder_taste_ranking.py
from src.models.finder import StructuredQuery
from src.services.finder.orchestrator import _is_vague, _merge_taste
from src.services.finder.taste import Nudge


def test_is_vague_true_for_bare_query():
    assert _is_vague(StructuredQuery(raw="i'm hungry")) is True


def test_is_vague_false_when_cuisine_present():
    # "something cheesy" expands to cuisine_tokens upstream → NOT vague
    assert _is_vague(StructuredQuery(raw="something cheesy",
                                     cuisine_tokens=["italian"])) is False
    assert _is_vague(StructuredQuery(raw="biryani",
                                     signature_dish_tokens=["biryani"])) is False
    assert _is_vague(StructuredQuery(raw="malvani",
                                     specialty_cuisine_token="malvani")) is False


def test_merge_taste_applies_on_vague():
    q = _merge_taste(StructuredQuery(raw="i'm hungry"),
                     Nudge(prefer_cuisines=["bbq"], budget_lean="value"))
    assert q.prefer_cuisines == ["bbq"]
    assert q.budget_lean == "value"


def test_merge_taste_sits_out_on_explicit():
    q = _merge_taste(StructuredQuery(raw="cheesy", cuisine_tokens=["italian"]),
                     Nudge(prefer_cuisines=["bbq"], budget_lean="value"))
    assert q.prefer_cuisines == []      # explicit query → nudge ignored
    assert q.budget_lean is None


def test_merge_taste_never_sets_area():
    q = _merge_taste(StructuredQuery(raw="i'm hungry"),
                     Nudge(prefer_cuisines=["bbq"], budget_lean="value"))
    assert q.area is None               # location is GPS-only, never from memory
```

- [ ] **Step 2: Run test to verify it fails**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_finder_taste_ranking.py -q
```
Expected: FAIL with `ImportError: cannot import name '_is_vague'` / unknown field `prefer_cuisines`.

- [ ] **Step 3: Write minimal implementation**

In `src/models/finder.py`, inside `class StructuredQuery`, add after `strict_mode` (near line 66):

```python
    # ── taste memory (soft nudge; set only on vague queries) ──────────────
    prefer_cuisines: list[str] = Field(
        default_factory=list,
        description="Remembered cuisine lean — ranking tiebreaker on vague queries only.",
    )
    budget_lean: Optional[PriceBand] = Field(
        default=None,
        description="Remembered budget lean — ranking tiebreaker on vague queries only.",
    )
```

In `src/services/finder/orchestrator.py`, add near `_merge_plate`:

```python
def _is_vague(q: StructuredQuery) -> bool:
    """A query is vague when it names no cuisine, dish, or specialty — e.g.
    'i'm hungry', 'suggest something'. 'something cheesy' is NOT vague (it
    carries cuisine_tokens). Area/location is handled separately by GPS and is
    irrelevant to vagueness here."""
    return not (
        (getattr(q, "cuisine_tokens", None) or [])
        or (getattr(q, "cuisine", None) or [])
        or (getattr(q, "signature_dish_tokens", None) or [])
        or getattr(q, "specialty_cuisine_token", None)
    )


def _merge_taste(q: StructuredQuery, nudge) -> StructuredQuery:
    """Set prefer_cuisines/budget_lean ONLY on vague queries. Never sets area —
    live GPS owns location."""
    if nudge is None or not _is_vague(q):
        return q
    updates = {}
    if getattr(nudge, "prefer_cuisines", None):
        updates["prefer_cuisines"] = list(nudge.prefer_cuisines)
    if getattr(nudge, "budget_lean", None):
        updates["budget_lean"] = nudge.budget_lean
    return q.model_copy(update=updates) if updates else q
```

In `src/services/finder/ranking/score_v2.py`, add a small taste tiebreaker
inside `score_one_v2`. After `score` is computed and before the return dict is
assembled, add the term (capped, only acts among relevant candidates):

```python
_TASTE_CUISINE_BONUS = 0.03   # tiebreaker only — must stay below specialist/quality terms
_TASTE_BUDGET_BONUS = 0.02


def _taste_tiebreak(doc: dict, q: StructuredQuery) -> float:
    pref = getattr(q, "prefer_cuisines", None) or []
    lean = getattr(q, "budget_lean", None)
    if not pref and not lean:
        return 0.0
    bonus = 0.0
    if pref:
        hay = " ".join(doc.get("cuisines") or []).lower()
        if any(c in hay for c in pref):
            bonus += _TASTE_CUISINE_BONUS
    if lean and (doc.get("priceBand") or doc.get("price_band")) == lean:
        bonus += _TASTE_BUDGET_BONUS
    return bonus
```

Then add `score += _taste_tiebreak(doc, q)` immediately after the existing
`score = ...` line in `score_one_v2` (before building the `v2` dict).

- [ ] **Step 4: Run test to verify it passes**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_finder_taste_ranking.py -q
```
Expected: PASS (6 passed).

- [ ] **Step 5: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study && \
git add sling-agentic-module/src/models/finder.py sling-agentic-module/src/services/finder/orchestrator.py sling-agentic-module/src/services/finder/ranking/score_v2.py sling-agentic-module/tests/test_finder_taste_ranking.py && \
git commit -m "feat(finder-taste): vague-only ranking tiebreaker (cuisine+budget, never area)"
```

---

### Task 5: wire capture + nudge into `orchestrator.recommend` (flag-gated)

**Files:**
- Modify: `sling-agentic-module/src/config/settings.py` (add `finder_taste_memory` setting)
- Modify: `sling-agentic-module/src/services/finder/orchestrator.py` (`recommend`)
- Test: `sling-agentic-module/tests/test_finder_taste_recommend.py`

**Interfaces:**
- Consumes: `taste.taste_enabled`, `taste.observe`, `taste.load`, `taste.derive_nudge` (Tasks 1–2); `_merge_taste` (Task 4).
- Produces: `recommend` calls observe + merge_taste when the flag is on; no behavior change when off.

- [ ] **Step 1: Write the failing test**

```python
# sling-agentic-module/tests/test_finder_taste_recommend.py
import asyncio
from src.services.finder import orchestrator, taste
from src.models.finder import StructuredQuery
from src.services.finder.taste import TasteProfile, Nudge


def test_recommend_observes_and_nudges_when_enabled(monkeypatch):
    seen = {}

    async def fake_observe(device_id, intent):
        seen["observed"] = device_id

    async def fake_load(device_id):
        return TasteProfile(device_id=device_id, cuisines={"bbq": 4},
                            budget_lean={"value": 4}, turn_count=5)

    captured = {}

    def fake_merge(q, nudge):
        captured["nudge"] = nudge
        return q

    monkeypatch.setattr(taste, "taste_enabled", lambda: True)
    monkeypatch.setattr(taste, "observe", fake_observe)
    monkeypatch.setattr(taste, "load", fake_load)
    monkeypatch.setattr(orchestrator, "_merge_taste", fake_merge)

    asyncio.run(orchestrator._apply_taste(
        StructuredQuery(raw="i'm hungry"), "dev-9"))
    assert seen["observed"] == "dev-9"
    assert captured["nudge"].prefer_cuisines == ["bbq"]


def test_apply_taste_noop_when_disabled(monkeypatch):
    monkeypatch.setattr(taste, "taste_enabled", lambda: False)
    # must return the query untouched and never touch the DB
    q = StructuredQuery(raw="i'm hungry")
    out = asyncio.run(orchestrator._apply_taste(q, "dev-9"))
    assert out is q
```

- [ ] **Step 2: Run test to verify it fails**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_finder_taste_recommend.py -q
```
Expected: FAIL with `AttributeError: module 'orchestrator' has no attribute '_apply_taste'`.

- [ ] **Step 3: Write minimal implementation**

In `src/config/settings.py`, add the setting (match the existing pydantic
`Settings` field style — boolean, default False, env `FINDER_TASTE_MEMORY`):

```python
    finder_taste_memory: bool = False
```

In `src/services/finder/orchestrator.py`, add a helper and call it from
`recommend` right after `_merge_plate(q, req)`:

```python
async def _apply_taste(q: StructuredQuery, device_id: str) -> StructuredQuery:
    """Capture this turn + apply the soft nudge. Flag-gated, best-effort —
    returns q unchanged when disabled or on any error."""
    from src.services.finder import taste
    if not taste.taste_enabled():
        return q
    try:
        await taste.observe(device_id, q)
        nudge = taste.derive_nudge(await taste.load(device_id))
        return _merge_taste(q, nudge)
    except Exception as e:  # noqa: BLE001 — memory is never load-bearing
        log.warning("taste apply failed (ignored): %s", e)
        return q
```

Then in `recommend`, replace the line `_merge_plate(q, req)` follow-up so it
becomes:

```python
    _merge_plate(q, req)
    q = await _apply_taste(q, device_id)
```

(Place it after `_merge_plate` and before the city-wide handling so the nudge
rides along with the rest of the parse. `log` is the module logger already used
in orchestrator; if absent, add `import logging; log = logging.getLogger(__name__)`.)

- [ ] **Step 4: Run test to verify it passes**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_finder_taste_recommend.py -q
```
Expected: PASS (2 passed).

- [ ] **Step 5: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study && \
git add sling-agentic-module/src/config/settings.py sling-agentic-module/src/services/finder/orchestrator.py sling-agentic-module/tests/test_finder_taste_recommend.py && \
git commit -m "feat(finder-taste): wire capture + nudge into recommend (FINDER_TASTE_MEMORY, off)"
```

---

### Task 6: concierge wiring — voice hint + recognition beat (flag-gated)

**Files:**
- Modify: `sling-agentic-module/src/services/finder/concierge.py` (`_run_concierge_v2`, `_facts_block`, `_stream_voiced`)
- Test: `sling-agentic-module/tests/test_finder_taste_concierge.py`

**Interfaces:**
- Consumes: `taste.taste_enabled`, `taste.observe`, `taste.load`, `taste.taste_hint`, `taste.is_known`.
- Produces:
  - `_facts_block(card, message, note="", taste_hint="")` — appends a `Your usual taste: <hint>` line when `taste_hint` non-empty (back-compatible default).
  - `concierge._recognition_line(profile) -> str` — short recognition string when `is_known`, else `""`.

- [ ] **Step 1: Write the failing test**

```python
# sling-agentic-module/tests/test_finder_taste_concierge.py
from src.services.finder.concierge import _facts_block, _recognition_line
from src.services.finder.taste import TasteProfile


def test_facts_block_includes_taste_hint_when_present():
    card = {"name": "X", "area": "Bandra", "cuisines": ["cafe"]}
    block = _facts_block(card, "i'm hungry", taste_hint="veg · mostly mahavir nagar")
    assert "veg · mostly mahavir nagar" in block


def test_facts_block_omits_taste_line_when_empty():
    card = {"name": "X", "area": "Bandra"}
    block = _facts_block(card, "i'm hungry")
    assert "usual taste" not in block.lower()


def test_recognition_line_present_when_known():
    p = TasteProfile(device_id="d", dietary=["veg"], cuisines={"cafe": 4},
                     areas={"mahavir nagar": 5}, turn_count=5)
    line = _recognition_line(p)
    assert line and ("veg" in line.lower() or "mahavir" in line.lower())


def test_recognition_line_empty_for_new_device():
    assert _recognition_line(TasteProfile(device_id="d", turn_count=1)) == ""
    assert _recognition_line(None) == ""
```

- [ ] **Step 2: Run test to verify it fails**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_finder_taste_concierge.py -q
```
Expected: FAIL with `ImportError: cannot import name '_recognition_line'`.

- [ ] **Step 3: Write minimal implementation**

In `concierge.py`, change `_facts_block` signature + body:

```python
def _facts_block(card: dict, message: str, note: str = "", taste_hint: str = "") -> str:
    """The real, grounded facts the voiced answer must stick to."""
    rating = card.get("rating")
    reviews = card.get("reviewCount")
    rating_str = (f"{rating}" + (f" from {reviews} reviews" if reviews else "")) if rating else "—"
    block = (
        f"Diner asked: {message}\n"
        f"Place: {card.get('name') or 'this spot'}\n"
        f"Area: {card.get('area') or '—'}\n"
        f"Rating: {rating_str}\n"
        f"Cuisines: {', '.join(card.get('cuisines') or []) or '—'}\n"
        f"Standout dishes: {', '.join(card.get('signatureDishes') or []) or '—'}\n"
        f"Price band: {card.get('priceBand') or '—'}"
    )
    if taste_hint:
        block += f"\nYour usual taste (reference naturally only if it fits): {taste_hint}"
    return block + (f"\n{note}" if note else "")
```

Update `_stream_voiced` to accept + forward `taste_hint`:

```python
async def _stream_voiced(sys_prompt: str, card: dict, message: str, fallback: str,
                         note: str = "", taste_hint: str = ""):
    from src.services.finder.llm_client import stream_complete
    facts = _facts_block(card, message, note, taste_hint)
    got = False
    try:
        async for chunk in stream_complete(sys_prompt, facts, max_tokens=140):
            if chunk:
                got = True
                yield sse_event("token", {"text": chunk})
    except Exception as e:  # noqa: BLE001
        log.warning("voiced stream failed: %s", e)
    if not got and fallback:
        yield sse_event("token", {"text": fallback})
```

Add the recognition helper:

```python
def _recognition_line(profile) -> str:
    """A short 'I remember you' opener — only when we genuinely know the diner.
    Empty for new/thin devices (gated by is_known)."""
    from src.services.finder.taste import is_known, taste_hint as _hint
    if not is_known(profile):
        return ""
    return f"(returning diner — {_hint(profile)})"
```

In `_run_concierge_v2`, after `understand()` produces `fresh`, add flag-gated
capture + hint load (best-effort), and thread `hint` into the `_stream_voiced`
calls in that function:

```python
    # taste memory — capture this turn + load the voice hint (best-effort)
    _taste_hint = ""
    try:
        from src.services.finder import taste as _taste
        if _taste.taste_enabled():
            await _taste.observe(device_id, fresh)
            _profile = await _taste.load(device_id)
            _taste_hint = _taste.taste_hint(_profile)
    except Exception as _e:  # noqa: BLE001
        log.warning("concierge taste load failed (ignored): %s", _e)
```

Then pass `taste_hint=_taste_hint` to the `_stream_voiced(...)` calls within
`_run_concierge_v2` (the answer-streaming sites). The recognition beat is
optional polish: when `history` is empty and `_recognition_line(_profile)` is
non-empty, prepend it as the first `token` event before the answer stream.

> Keep changes additive: `taste_hint` defaults to `""`, so untouched call sites
> compile unchanged. Only the v2 path is wired (the live path).

- [ ] **Step 4: Run test to verify it passes**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_finder_taste_concierge.py -q
```
Expected: PASS (4 passed).

- [ ] **Step 5: Run the full taste suite + a broad finder regression**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/ -q \
  --ignore=tests/test_boundary.py --ignore=tests/test_zomato_scrape.py
```
Expected: PASS (all taste tests + existing finder tests green; the two known-broken collection files are excluded).

- [ ] **Step 6: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study && \
git add sling-agentic-module/src/services/finder/concierge.py sling-agentic-module/tests/test_finder_taste_concierge.py && \
git commit -m "feat(finder-taste): concierge voice hint + recognition beat (flag-gated)"
```

---

## Deploy notes

- New `findertaste` collection — no migration; created on first upsert.
- Ship with `FINDER_TASTE_MEMORY` **off**. Turn on in the brain `.env` after a
  smoke test. Deploy = brain restart (no PWA build — Phase 1 is backend-only).
- Phase 2 (separate plan): the post-value, skippable name/phone capture card
  (finder-pwa) + `whatsapp.service.js` verify-by-send + re-engagement message.
  The `findertaste` doc already reserves `name`/`phone`/`waEnabled`/`waVerifiedAt`.
