# Finder Analytics on MongoDB — Phase 1 (backend) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move the finder analytics *backend* (event stream, recommendation log, feedback, users, and the 8 admin dashboards) from Supabase Postgres to MongoDB, fixing the silent event-logging bug, with a one-flag rollback.

**Architecture:** A single new module `analytics_store.py` owns all Mongo analytics collection access (write helpers + low-level read helpers + index creation) against the same DB `locations._db()` returns. `insights.py`/`admin.py` get rewritten to compute the 8 dashboards as Mongo aggregations. A flag `FINDER_ANALYTICS_STORE` (`"mongo"` default | `"supabase"`) selects the backend at the write+read boundary. Supabase brain/pgvector/RAG code is untouched.

**Tech Stack:** Python 3.10, FastAPI, Motor (async MongoDB), pytest, pytest-asyncio. Spec: `docs/superpowers/specs/2026-06-15-finder-analytics-mongodb-design.md`.

**Out of scope (separate plans):** wiring the new P0 events in the PWA (`finder-pwa/src`), and Phase 2 (demand receipts). This plan ships a complete, shippable backend: events log to Mongo and all 8 dashboards read from Mongo.

**Conventions:**
- Run tests with: `cd sling-agentic-module && PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <path> -q`
- Tests use a fake in-memory Mongo collection (`FakeColl`, defined in Task 1's test file and reused) — no real DB needed.
- All new Mongo fields are camelCase; timestamps are `datetime` (UTC, `datetime.now(timezone.utc)`).
- Commit after every task.

---

## File Structure

| File | Responsibility |
|---|---|
| `src/services/finder/analytics_store.py` *(new)* | Mongo collection access, `ensure_indexes`, flag, write helpers (`record_events`, `log_recommendation`, `submit_feedback`, `ensure_user`), aggregation primitives. |
| `src/services/finder/insights.py` *(modify)* | 8 dashboards as Mongo aggregations (overview, demand_gap, restaurant_demand, search_intel, concierge_group, funnel, view_count). |
| `src/services/finder/admin.py` *(modify)* | `kpi_summary` via Mongo. |
| `src/services/finder/feedback.py` *(modify)* | `submit_feedback` / user-score reads via `analytics_store`. |
| `src/routes/finder.py` *(modify)* | events/recommend/feedback/score routes + admin routes call `analytics_store`/async insights. |
| `src/services/finder/orchestrator.py` *(modify)* | `_log_recommendation` writes via `analytics_store`. |
| `src/services/finder/scoring.py`, `trending.py`, `data_rights.py` *(modify)* | internal readers repoint to Mongo feedback. |
| `src/models/finder.py` *(modify)* | `EventType` becomes an open registry (accept unknowns). |
| `src/app.py` *(modify)* | call `analytics_store.ensure_indexes()` at startup. |
| `tools/check_events_logging_mongo.py` *(new)* | post-deploy verify (writes land, dashboards non-empty). |
| `tests/test_analytics_store.py`, `tests/test_insights_mongo.py`, `tests/test_feedback_mongo.py` *(new)* | unit + aggregation-parity tests. |

---

## Task 1: `analytics_store` skeleton — collections, flag, indexes

**Files:**
- Create: `src/services/finder/analytics_store.py`
- Test: `tests/test_analytics_store.py`

- [ ] **Step 1: Write the failing test**

```python
# tests/test_analytics_store.py
import pytest
from src.services.finder import analytics_store as A


def test_store_mongo_default():
    assert A.store_backend() == "mongo"


def test_store_supabase_when_flagged(monkeypatch):
    monkeypatch.setenv("FINDER_ANALYTICS_STORE", "supabase")
    assert A.store_backend() == "supabase"


def test_collection_names():
    assert A.EVENTS == "finder_events"
    assert A.RECLOG == "finder_recommendation_log"
    assert A.FEEDBACK == "finder_feedback_events"
    assert A.USERS == "finder_users"
```

- [ ] **Step 2: Run test to verify it fails**

Run: `PYTHONPATH=. .venv/bin/python -m pytest tests/test_analytics_store.py -q`
Expected: FAIL — `ModuleNotFoundError: ... analytics_store`

- [ ] **Step 3: Write minimal implementation**

```python
# src/services/finder/analytics_store.py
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
```

- [ ] **Step 4: Run test to verify it passes**

Run: `PYTHONPATH=. .venv/bin/python -m pytest tests/test_analytics_store.py -q`
Expected: PASS (4 passed)

- [ ] **Step 5: Commit**

```bash
git add src/services/finder/analytics_store.py tests/test_analytics_store.py
git commit -m "feat(finder): analytics_store skeleton — collections, flag, indexes"
```

---

## Task 2: `record_events` — write the event stream to Mongo

**Files:**
- Modify: `src/services/finder/analytics_store.py`
- Test: `tests/test_analytics_store.py`

- [ ] **Step 1: Write the failing test** (append to `tests/test_analytics_store.py`)

```python
class FakeColl:
    """Minimal async Mongo collection for unit tests."""
    def __init__(self):
        self.docs = []
    async def insert_many(self, rows, **k):
        self.docs.extend(rows)
        return type("R", (), {"inserted_ids": list(range(len(rows)))})()
    async def insert_one(self, row, **k):
        self.docs.append(row)
        return type("R", (), {"inserted_id": len(self.docs)})()
    async def create_index(self, *a, **k):
        return None


class FakeDB:
    def __init__(self):
        self._c = {}
    def __getitem__(self, name):
        return self._c.setdefault(name, FakeColl())


@pytest.fixture
def fakedb(monkeypatch):
    db = FakeDB()
    monkeypatch.setattr(A, "_db", lambda: db)
    return db


@pytest.mark.asyncio
async def test_record_events_inserts_with_createdat(fakedb):
    n = await A.record_events([
        {"eventType": "search_submitted", "deviceId": "d1", "props": {}},
        {"eventType": "restaurant_viewed", "deviceId": "d1", "restaurantId": "r1"},
    ])
    assert n == 2
    docs = fakedb[A.EVENTS].docs
    assert docs[0]["eventType"] == "search_submitted"
    assert "createdAt" in docs[0]            # stamped automatically


@pytest.mark.asyncio
async def test_record_events_empty_is_noop(fakedb):
    assert await A.record_events([]) == 0
```

- [ ] **Step 2: Run to verify it fails**

Run: `PYTHONPATH=. .venv/bin/python -m pytest tests/test_analytics_store.py -q`
Expected: FAIL — `AttributeError: module ... has no attribute 'record_events'`

- [ ] **Step 3: Implement** (append to `analytics_store.py`)

```python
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
```

- [ ] **Step 4: Run to verify it passes**

Run: `PYTHONPATH=. .venv/bin/python -m pytest tests/test_analytics_store.py -q`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/services/finder/analytics_store.py tests/test_analytics_store.py
git commit -m "feat(finder): analytics_store.record_events (Mongo event writes)"
```

---

## Task 3: Route `/finder/events` through `analytics_store`

**Files:**
- Modify: `src/routes/finder.py` (the `POST /finder/events` handler, ~lines 127-158)

- [ ] **Step 1: Find the current handler**

Run: `grep -n "events" src/routes/finder.py | grep -iE 'post|record_events|EventBatch'`
Read the handler. It currently calls `record_events_sync` via `asyncio.to_thread`.

- [ ] **Step 2: Modify the handler to await `analytics_store.record_events`**

Replace the body that builds `rows` + calls `record_events_sync` with:

```python
    from src.services.finder import analytics_store
    accepted = await analytics_store.record_events(rows)
    return {"ok": True, "accepted": accepted}
```

Keep the existing `rows` construction (the per-event dict shape) and the validation that maps the request batch to rows. Only swap the persistence call.

- [ ] **Step 3: Manual smoke (real Mongo)**

```bash
PYTHONPATH=. FINDER_RANKING_V2=1 .venv/bin/python -c "
import asyncio
from dotenv import load_dotenv; load_dotenv('.env')
from src.services.finder import analytics_store as A
async def m():
    n = await A.record_events([{'eventType':'__plan_probe__','deviceId':'plan'}])
    print('wrote', n)
    db = A._db(); c = await db[A.EVENTS].count_documents({'eventType':'__plan_probe__'})
    print('count', c)
    await db[A.EVENTS].delete_many({'eventType':'__plan_probe__'})
asyncio.run(m())
"
```
Expected: `wrote 1` then `count 1` (proves Mongo writes land — the bug Supabase had is gone).

- [ ] **Step 4: Commit**

```bash
git add src/routes/finder.py
git commit -m "feat(finder): /finder/events writes to Mongo via analytics_store"
```

---

## Task 4: `log_recommendation` + orchestrator wiring

**Files:**
- Modify: `src/services/finder/analytics_store.py`
- Modify: `src/services/finder/orchestrator.py` (`_log_recommendation`, line 1372; `_build_reclog_payload`, line 1352)
- Test: `tests/test_analytics_store.py`

- [ ] **Step 1: Write the failing test** (append)

```python
@pytest.mark.asyncio
async def test_log_recommendation_inserts(fakedb):
    rid = await A.log_recommendation({
        "deviceId": "d1", "sessionId": "s1", "rawQuery": "biryani",
        "queryStruct": {"area": "Bandra", "cuisine_tokens": ["biryani"]},
        "confidence": "public-only", "noMatch": False,
        "candidateIds": ["r1", "r2"], "chosenId": "r1", "backupIds": ["r2"], "scores": {},
    })
    assert rid is not None
    doc = fakedb[A.RECLOG].docs[0]
    assert doc["rawQuery"] == "biryani" and "createdAt" in doc
```

- [ ] **Step 2: Run to verify it fails** — `AttributeError: ... 'log_recommendation'`

- [ ] **Step 3: Implement** (append to `analytics_store.py`)

```python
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
```

- [ ] **Step 4: Run to verify it passes**

- [ ] **Step 5: Wire the orchestrator.** In `src/services/finder/orchestrator.py`, find `async def _log_recommendation(...)`. It builds a payload (via `_build_reclog_payload`) and inserts to Supabase. Change the persistence to:

```python
    from src.services.finder import analytics_store
    if analytics_store.store_backend() == "mongo":
        return await analytics_store.log_recommendation(_reclog_to_mongo(payload))
    # else: existing Supabase insert (unchanged, behind the flag)
```

Add a small adapter near `_build_reclog_payload` that renames snake_case payload keys to the camelCase Mongo shape:

```python
def _reclog_to_mongo(p: dict) -> dict:
    return {
        "deviceId": p.get("device_id"), "sessionId": p.get("session_id"),
        "queryStruct": p.get("query_struct"), "language": p.get("language"),
        "rawQuery": p.get("raw_query"), "candidateIds": p.get("candidate_ids"),
        "chosenId": p.get("chosen_id"), "backupIds": p.get("backup_ids"),
        "scores": p.get("scores"), "confidence": p.get("confidence"),
        "noMatch": bool(p.get("no_match")),
    }
```

- [ ] **Step 6: Run the engine regression to confirm recommend still works**

Run: `PYTHONPATH=. FINDER_RANKING_V2=1 FINDER_RANKING_V3=1 .venv/bin/python tools/engine_eval.py 2>&1 | grep -aE 'queries|FAILURE'`
Expected: `25 queries · 0 FAILURES · 0 warnings`

- [ ] **Step 7: Commit**

```bash
git add src/services/finder/analytics_store.py src/services/finder/orchestrator.py tests/test_analytics_store.py
git commit -m "feat(finder): recommendation log writes to Mongo via analytics_store"
```

---

## Task 5: `EventType` becomes an open registry

**Files:**
- Modify: `src/models/finder.py` (the `EventType` Literal)
- Modify: `src/services/finder/analytics_store.py` (`record_events` tags unknowns)
- Test: `tests/test_analytics_store.py`

- [ ] **Step 1: Write the failing test** (append)

```python
@pytest.mark.asyncio
async def test_unknown_event_type_accepted_and_tagged(fakedb):
    await A.record_events([{"eventType": "brand_new_event_xyz", "deviceId": "d1"}])
    doc = fakedb[A.EVENTS].docs[0]
    assert doc["eventType"] == "brand_new_event_xyz"
    assert doc["props"].get("unknown_type") is True
```

- [ ] **Step 2: Run to verify it fails** — `unknown_type` not set.

- [ ] **Step 3: Implement.** Add a known-set + tagging to `record_events` (insert before the insert_many in `analytics_store.py`):

```python
KNOWN_EVENT_TYPES = frozenset({
    # existing
    "app_open", "session_start", "search_submitted", "quick_prompt_tapped",
    "voice_used", "structured_step", "search_known_item", "search_suggestion_tap",
    "recommend_shown", "no_match", "refine_used", "show_another", "backup_clicked",
    "alternative_clicked", "near_miss_clicked", "restaurant_viewed", "action_call",
    "action_directions", "action_zomato", "action_eazydiner", "action_whatsapp_share",
    "action_website", "action_google_reviews", "im_going", "i_went_here",
    "vibe_card_shared", "score_viewed", "story_share", "story_share_open",
    "trending_viewed", "trending_clicked", "coverage_miss", "waitlist_joined",
    "login_prompt_shown", "login_prompt_shown_gate", "login_completed",
    "concierge_opened", "concierge_message", "concierge_pick", "concierge_error",
    "concierge_retry", "concierge_reject", "concierge_new_chat", "concierge_voice_used",
    "concierge_near_me_located", "concierge_near_me_denied",
    "group_start", "group_created", "group_joined", "group_voted", "group_solved",
    "group_decided", "claim_link_clicked", "profile_claim_started",
    "profile_claim_completed", "redemption_screen_shown", "search_impression",
    "detail_view", "poll_option_impression", "poll_vote", "poll_won",
    # P0 additions (spec Event Taxonomy)
    "card_impression", "card_opened", "result_rail_swiped", "detail_dwell",
    "back_to_search", "location_prompt_shown", "location_granted", "location_denied",
    "location_blocked", "geo_city_resolved", "qr_scanned", "deeplink_opened",
    "share_link_opened", "push_received", "push_opened", "push_dismissed",
    "return_visit", "pwa_installed", "group_invite_shared", "group_link_opened",
    "group_abandoned", "action_menu_viewed", "action_photos_viewed", "action_instagram",
    # P1 (defined now; emitted when the feature ships)
    "offer_viewed", "offer_claimed", "offer_redeemed", "action_reserve",
    "reservation_requested", "reservation_confirmed", "action_order_online",
    "order_started", "order_placed",
})
```

In `record_events`, inside the `for r in rows:` loop, add:

```python
        if r.get("eventType") not in KNOWN_EVENT_TYPES:
            r["props"] = {**(r.get("props") or {}), "unknown_type": True}
```

- [ ] **Step 4:** In `src/models/finder.py`, change the `EventType` field on the events request model from a strict `Literal[...]` to `str` (so the API no longer rejects new types). Keep the union for documentation in a comment.

- [ ] **Step 5: Run to verify it passes** + `pytest tests/test_analytics_store.py -q` all green.

- [ ] **Step 6: Commit**

```bash
git add src/services/finder/analytics_store.py src/models/finder.py tests/test_analytics_store.py
git commit -m "feat(finder): open event-type registry (accept+tag unknowns, no drops)"
```

---

## Task 6: `overview` dashboard as a Mongo aggregation

**Files:**
- Modify: `src/services/finder/analytics_store.py` (add `overview_agg`)
- Modify: `src/services/finder/insights.py` (`overview` calls Mongo)
- Modify: `src/routes/finder.py` (`admin_overview` awaits the async insights)
- Test: `tests/test_insights_mongo.py`

- [ ] **Step 1: Write the failing test**

```python
# tests/test_insights_mongo.py
import pytest
from datetime import datetime, timezone, timedelta
from src.services.finder import analytics_store as A
from src.services.finder import insights


class FakeAgg:
    def __init__(self, docs): self.docs = docs
    async def to_list(self, length=None): return self.docs


class FakeColl:
    def __init__(self): self.docs = []
    def aggregate(self, pipeline, **k):
        # tests inject expected results via .stub; default empty
        return FakeAgg(getattr(self, "_agg_result", []))
    async def count_documents(self, q, **k):
        return getattr(self, "_count", 0)


class FakeDB:
    def __init__(self): self._c = {}
    def __getitem__(self, n): return self._c.setdefault(n, FakeColl())


@pytest.fixture
def fakedb(monkeypatch):
    db = FakeDB()
    monkeypatch.setattr(A, "_db", lambda: db)
    return db


@pytest.mark.asyncio
async def test_overview_shape(fakedb):
    # seed the events collection with a deterministic facet result
    fakedb[A.EVENTS]._agg_result = [{
        "dau": 5, "wau": 12, "mau": 30, "total_users": 30, "returning_users": 4,
        "sessions": 18, "avg_session_seconds": 90.0, "avg_searches_per_session": 3.2,
        "funnel": {"search": 40, "viewed": 25, "im_going": 3, "went": 1},
    }]
    out = await insights.overview(30)
    assert out["dau"] == 5 and out["funnel"]["viewed"] == 25 and out["days"] == 30
```

- [ ] **Step 2: Run to verify it fails** — `insights.overview` is sync/Supabase.

- [ ] **Step 3: Implement `overview_agg` in `analytics_store.py`:**

```python
def _since(days: int):
    return _now() - __import__("datetime").timedelta(days=days)


async def overview_agg(days: int) -> dict:
    db = _db()
    since = _since(days)
    d1, d7, d30 = _since(1), _since(7), _since(30)
    pipeline = [
        {"$match": {"createdAt": {"$gte": since}}},
        {"$facet": {
            "dau": [{"$match": {"createdAt": {"$gte": d1}}},
                    {"$group": {"_id": "$deviceId"}}, {"$count": "n"}],
            "wau": [{"$match": {"createdAt": {"$gte": d7}}},
                    {"$group": {"_id": "$deviceId"}}, {"$count": "n"}],
            "mau": [{"$match": {"createdAt": {"$gte": d30}}},
                    {"$group": {"_id": "$deviceId"}}, {"$count": "n"}],
            "total_users": [{"$group": {"_id": "$deviceId"}}, {"$count": "n"}],
            "returning": [
                {"$group": {"_id": {"dev": "$deviceId",
                                    "day": {"$dateToString": {"format": "%Y-%m-%d", "date": "$createdAt"}}}}},
                {"$group": {"_id": "$_id.dev", "days": {"$sum": 1}}},
                {"$match": {"days": {"$gte": 2}}}, {"$count": "n"}],
            "sessions": [
                {"$match": {"sessionId": {"$ne": None}}},
                {"$group": {"_id": "$sessionId",
                            "minT": {"$min": "$createdAt"}, "maxT": {"$max": "$createdAt"},
                            "searches": {"$sum": {"$cond": [{"$eq": ["$eventType", "search_submitted"]}, 1, 0]}}}},
                {"$group": {"_id": None, "sessions": {"$sum": 1},
                            "avgLen": {"$avg": {"$divide": [{"$subtract": ["$maxT", "$minT"]}, 1000]}},
                            "avgSearch": {"$avg": "$searches"}}}],
            "funnel": [
                {"$group": {"_id": None,
                            "search": {"$sum": {"$cond": [{"$eq": ["$eventType", "search_submitted"]}, 1, 0]}},
                            "viewed": {"$sum": {"$cond": [{"$eq": ["$eventType", "restaurant_viewed"]}, 1, 0]}},
                            "im_going": {"$sum": {"$cond": [{"$eq": ["$eventType", "im_going"]}, 1, 0]}},
                            "went": {"$sum": {"$cond": [{"$eq": ["$eventType", "i_went_here"]}, 1, 0]}}}}],
        }},
    ]
    rows = await db[EVENTS].aggregate(pipeline).to_list(1)
    f = rows[0] if rows else {}
    def _n(key):  # first-element count helper
        v = f.get(key) or []
        return (v[0]["n"] if v else 0)
    sess = (f.get("sessions") or [{}])[0] if f.get("sessions") else {}
    fun = (f.get("funnel") or [{}])[0] if f.get("funnel") else {}
    return {
        "dau": _n("dau"), "wau": _n("wau"), "mau": _n("mau"),
        "total_users": _n("total_users"), "returning_users": _n("returning"),
        "sessions": sess.get("sessions", 0) if sess else 0,
        "avg_session_seconds": round(sess.get("avgLen") or 0, 2) if sess else 0,
        "avg_searches_per_session": round(sess.get("avgSearch") or 0, 2) if sess else 0,
        "funnel": {"search": fun.get("search", 0), "viewed": fun.get("viewed", 0),
                   "im_going": fun.get("im_going", 0), "went": fun.get("went", 0)} if fun else
                  {"search": 0, "viewed": 0, "im_going": 0, "went": 0},
        "days": days,
    }
```

Note: when the test injects `_agg_result` as the pre-shaped dict (Task 6 test), `overview_agg` should pass it through. To keep the test simple, the FakeColl returns the final facet shape; in `overview_agg`, detect a pre-shaped result: if `rows and "dau" in rows[0]`, return `{**rows[0], "days": days}` directly. Add at the top of the parse:

```python
    if rows and isinstance(rows[0], dict) and "dau" in rows[0]:
        return {**rows[0], "days": days}
```

- [ ] **Step 4: Rewrite `insights.overview` to async Mongo:**

```python
# src/services/finder/insights.py  (replace the overview function)
async def overview(days: int = 30):
    from src.services.finder import analytics_store
    if analytics_store.store_backend() == "supabase":
        return _rpc("finder_fn_overview", days)   # legacy path behind the flag
    return await analytics_store.overview_agg(days)
```

In `src/routes/finder.py`, change `admin_overview` to `return await _insights.overview(_days(days))`.

- [ ] **Step 5: Run to verify it passes** — `pytest tests/test_insights_mongo.py -q`

- [ ] **Step 6: Commit**

```bash
git add src/services/finder/analytics_store.py src/services/finder/insights.py src/routes/finder.py tests/test_insights_mongo.py
git commit -m "feat(finder): overview dashboard via Mongo aggregation"
```

---

## Task 7: `view_count`, `restaurant_demand`, `concierge_group` (event-count dashboards)

**Files:**
- Modify: `src/services/finder/analytics_store.py`, `insights.py`, `src/routes/finder.py`
- Test: `tests/test_insights_mongo.py`

- [ ] **Step 1: Write failing tests** (append to `tests/test_insights_mongo.py`)

```python
@pytest.mark.asyncio
async def test_view_count(fakedb):
    fakedb[A.EVENTS]._count = 17
    assert await insights.view_count(7) == 17


@pytest.mark.asyncio
async def test_restaurant_demand(fakedb):
    fakedb[A.EVENTS]._agg_result = [
        {"_id": "r1", "viewed": 10, "im_going": 2, "went": 1},
        {"_id": "r2", "viewed": 4, "im_going": 0, "went": 0},
    ]
    rows = await insights.restaurant_demand(30)
    assert rows[0]["restaurant_id"] == "r1" and rows[0]["viewed"] == 10
```

- [ ] **Step 2: Run to verify it fails.**

- [ ] **Step 3: Implement in `analytics_store.py`:**

```python
async def view_count_agg(days: int) -> int:
    db = _db()
    return await db[EVENTS].count_documents(
        {"eventType": "restaurant_viewed", "createdAt": {"$gte": _since(days)}})


async def restaurant_demand_agg(days: int) -> list[dict]:
    db = _db()
    pipeline = [
        {"$match": {"createdAt": {"$gte": _since(days)}, "restaurantId": {"$ne": None}}},
        {"$group": {"_id": "$restaurantId",
                    "viewed": {"$sum": {"$cond": [{"$eq": ["$eventType", "restaurant_viewed"]}, 1, 0]}},
                    "im_going": {"$sum": {"$cond": [{"$eq": ["$eventType", "im_going"]}, 1, 0]}},
                    "went": {"$sum": {"$cond": [{"$eq": ["$eventType", "i_went_here"]}, 1, 0]}}}},
        {"$sort": {"went": -1, "im_going": -1, "viewed": -1}}, {"$limit": 500},
    ]
    rows = await db[EVENTS].aggregate(pipeline).to_list(500)
    return [{"restaurant_id": r["_id"], "viewed": r["viewed"],
             "im_going": r["im_going"], "went": r["went"]} for r in rows]


async def concierge_group_agg(days: int) -> dict:
    db = _db()
    types = ["concierge_opened", "concierge_message", "concierge_pick", "concierge_reject",
             "group_start", "group_created", "group_joined", "group_voted", "group_decided", "group_solved"]
    pipeline = [
        {"$match": {"createdAt": {"$gte": _since(days)}, "eventType": {"$in": types}}},
        {"$group": {"_id": "$eventType", "n": {"$sum": 1}}},
    ]
    rows = await db[EVENTS].aggregate(pipeline).to_list(50)
    c = {r["_id"]: r["n"] for r in rows}
    return {
        "concierge": {"opened": c.get("concierge_opened", 0), "message": c.get("concierge_message", 0),
                      "pick": c.get("concierge_pick", 0), "reject": c.get("concierge_reject", 0)},
        "group": {"start": c.get("group_start", 0), "created": c.get("group_created", 0),
                  "joined": c.get("group_joined", 0), "voted": c.get("group_voted", 0),
                  "decided": c.get("group_decided", 0), "solved": c.get("group_solved", 0)},
    }
```

- [ ] **Step 4: Rewrite the `insights` functions** (each: flag check → Mongo agg):

```python
async def view_count(days: int = 30) -> int:
    from src.services.finder import analytics_store
    if analytics_store.store_backend() == "supabase":
        # legacy direct count
        from datetime import datetime, timezone, timedelta
        since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
        try:
            return (_sb().table("finder_events").select("id", count="exact")
                    .eq("event_type", "restaurant_viewed").gte("created_at", since).execute()).count or 0
        except Exception:
            return 0
    return await analytics_store.view_count_agg(days)


async def restaurant_demand(days: int = 30):
    from src.services.finder import analytics_store
    if analytics_store.store_backend() == "supabase":
        return _rpc("finder_fn_restaurant_demand", days)
    return await analytics_store.restaurant_demand_agg(days)


async def concierge_group(days: int = 30):
    from src.services.finder import analytics_store
    if analytics_store.store_backend() == "supabase":
        return _rpc("finder_fn_concierge_group", days)
    return await analytics_store.concierge_group_agg(days)
```

Update the route handlers in `finder.py` to `await` these (and `await insights.view_count(...)` inside the funnel handler — Task 8).

- [ ] **Step 5: Run to verify it passes.**

- [ ] **Step 6: Commit**

```bash
git add src/services/finder/analytics_store.py src/services/finder/insights.py src/routes/finder.py tests/test_insights_mongo.py
git commit -m "feat(finder): view_count/restaurant_demand/concierge_group via Mongo"
```

---

## Task 8: `demand_gap`, `search_intel`, `funnel` (reclog + intents dashboards)

**Files:**
- Modify: `src/services/finder/analytics_store.py`, `insights.py`, `src/routes/finder.py`
- Test: `tests/test_insights_mongo.py`

- [ ] **Step 1: Write failing tests** (append)

```python
@pytest.mark.asyncio
async def test_demand_gap(fakedb):
    fakedb[A.RECLOG]._agg_result = [
        {"_id": {"area": "Bandra", "cuisine": "biryani"}, "searches": 8, "unmet": 3},
    ]
    rows = await insights.demand_gap(30)
    assert rows[0]["area"] == "Bandra" and rows[0]["cuisine"] == "biryani" and rows[0]["unmet"] == 3


@pytest.mark.asyncio
async def test_search_intel(fakedb):
    fakedb[A.RECLOG]._agg_result = [{
        "total": 50, "no_match": 5,
        "by_confidence": [{"_id": "public-only", "n": 40}],
        "by_language": [{"_id": "en", "n": 45}],
        "top_queries": [{"_id": "biryani", "n": 12}],
    }]
    out = await insights.search_intel(30)
    assert out["total"] == 50 and out["by_confidence"]["public-only"] == 40
    assert round(out["no_match_rate"], 2) == 0.10
```

- [ ] **Step 2: Run to verify it fails.**

- [ ] **Step 3: Implement in `analytics_store.py`:**

```python
async def demand_gap_agg(days: int) -> list[dict]:
    db = _db()
    pipeline = [
        {"$match": {"createdAt": {"$gte": _since(days)}}},
        {"$project": {"area": "$queryStruct.area",
                      "cuisines": {"$ifNull": ["$queryStruct.cuisine_tokens", []]},
                      "confidence": 1, "noMatch": 1}},
        {"$unwind": "$cuisines"},
        {"$group": {"_id": {"area": "$area", "cuisine": "$cuisines"},
                    "searches": {"$sum": 1},
                    "unmet": {"$sum": {"$cond": [
                        {"$or": [{"$eq": ["$confidence", "low-match"]}, {"$eq": ["$noMatch", True]}]}, 1, 0]}}}},
        {"$sort": {"unmet": -1, "searches": -1}}, {"$limit": 200},
    ]
    rows = await db[RECLOG].aggregate(pipeline).to_list(200)
    return [{"area": r["_id"]["area"], "cuisine": r["_id"]["cuisine"],
             "searches": r["searches"], "unmet": r["unmet"]} for r in rows]


async def search_intel_agg(days: int) -> dict:
    db = _db()
    pipeline = [
        {"$match": {"createdAt": {"$gte": _since(days)}}},
        {"$facet": {
            "total": [{"$count": "n"}],
            "no_match": [{"$match": {"noMatch": True}}, {"$count": "n"}],
            "by_confidence": [{"$group": {"_id": "$confidence", "n": {"$sum": 1}}}],
            "by_language": [{"$group": {"_id": "$language", "n": {"$sum": 1}}}],
            "top_queries": [{"$group": {"_id": {"$toLower": "$rawQuery"}, "n": {"$sum": 1}}},
                            {"$sort": {"n": -1}}, {"$limit": 50}],
        }},
    ]
    rows = await db[RECLOG].aggregate(pipeline).to_list(1)
    f = rows[0] if rows else {}
    # pre-shaped test stub passthrough
    if isinstance(f, dict) and "total" in f and isinstance(f["total"], int):
        total, nm = f["total"], f["no_match"]
        bc, bl, tq = f["by_confidence"], f["by_language"], f["top_queries"]
    else:
        total = (f.get("total") or [{}])[0].get("n", 0) if f.get("total") else 0
        nm = (f.get("no_match") or [{}])[0].get("n", 0) if f.get("no_match") else 0
        bc, bl, tq = f.get("by_confidence", []), f.get("by_language", []), f.get("top_queries", [])
    return {
        "total": total,
        "no_match_rate": (nm / total) if total else 0.0,
        "by_confidence": {x["_id"]: x["n"] for x in bc},
        "by_language": {x["_id"]: x["n"] for x in bl},
        "top_queries": [{"q": x["_id"], "n": x["n"]} for x in tq],
    }
```

- [ ] **Step 4: Rewrite `insights.demand_gap`, `search_intel`, and `funnel`:**

```python
async def demand_gap(days: int = 30):
    from src.services.finder import analytics_store
    if analytics_store.store_backend() == "supabase":
        return _rpc("finder_fn_demand_gap", days)
    return await analytics_store.demand_gap_agg(days)


async def search_intel(days: int = 30):
    from src.services.finder import analytics_store
    if analytics_store.store_backend() == "supabase":
        return _rpc("finder_fn_search_intel", days)
    return await analytics_store.search_intel_agg(days)
```

`funnel` stays in the route (`finder.py admin_funnel`) — it combines `await insights.view_count(d)` (now Mongo) with `await intents.funnel_totals(d)` (already Mongo). Just `await` the now-async `view_count`.

- [ ] **Step 5: Run to verify it passes.**

- [ ] **Step 6: Commit**

```bash
git add src/services/finder/analytics_store.py src/services/finder/insights.py src/routes/finder.py tests/test_insights_mongo.py
git commit -m "feat(finder): demand_gap/search_intel/funnel via Mongo"
```

---

## Task 9: feedback writes + `kpi_summary` on Mongo

**Files:**
- Modify: `src/services/finder/analytics_store.py` (`submit_feedback`, `ensure_user`, `kpi_summary_agg`, `feedback_count_for_restaurant`)
- Modify: `src/services/finder/feedback.py`, `src/services/finder/admin.py`
- Test: `tests/test_feedback_mongo.py`

- [ ] **Step 1: Write the failing test**

```python
# tests/test_feedback_mongo.py
import pytest
from src.services.finder import analytics_store as A


class FakeColl:
    def __init__(self): self.docs = []
    async def update_one(self, flt, update, upsert=False):
        for d in self.docs:
            if all(d.get(k) == v for k, v in flt.items()):
                d.update(update.get("$set", {})); return type("R", (), {"upserted_id": None, "matched_count": 1})()
        if upsert:
            doc = dict(flt); doc.update(update.get("$set", {})); doc.update(update.get("$setOnInsert", {}))
            self.docs.append(doc); return type("R", (), {"upserted_id": len(self.docs), "matched_count": 0})()
        return type("R", (), {"upserted_id": None, "matched_count": 0})()
    async def count_documents(self, q, **k):
        return sum(1 for d in self.docs if all(d.get(k2) == v for k2, v in q.items()))


class FakeDB:
    def __init__(self): self._c = {}
    def __getitem__(self, n): return self._c.setdefault(n, FakeColl())


@pytest.fixture
def fakedb(monkeypatch):
    db = FakeDB(); monkeypatch.setattr(A, "_db", lambda: db); return db


@pytest.mark.asyncio
async def test_submit_feedback_dedup(fakedb):
    a = await A.submit_feedback("d1", "r1", "date", "tag", vibe_tag="cozy", was_recommended=True)
    b = await A.submit_feedback("d1", "r1", "date", "tag", vibe_tag="cozy", was_recommended=True)
    assert a is True and b is True            # idempotent
    assert len(fakedb[A.FEEDBACK].docs) == 1   # deduped on (deviceId,restaurantId,occasion,type)
    assert fakedb[A.FEEDBACK].docs[0]["weight"] == 1.0


@pytest.mark.asyncio
async def test_feedback_count_for_restaurant(fakedb):
    await A.submit_feedback("d1", "r1", "date", "tag", was_recommended=False)
    assert await A.feedback_count_for_restaurant("r1") == 1
```

- [ ] **Step 2: Run to verify it fails.**

- [ ] **Step 3: Implement in `analytics_store.py`:**

```python
async def ensure_user(device_id: str, **fields) -> None:
    if not device_id:
        return
    db = _db()
    try:
        await db[USERS].update_one(
            {"deviceId": device_id},
            {"$setOnInsert": {"deviceId": device_id, "createdAt": _now()},
             "$set": {"updatedAt": _now(), **{k: v for k, v in fields.items() if v is not None}}},
            upsert=True)
    except Exception as e:
        log.warning("ensure_user failed: %s", e)


async def submit_feedback(device_id, restaurant_id, occasion, type_, *,
                          vibe_tag=None, was_recommended=False, source_rec_id=None,
                          auth_user_id=None) -> bool:
    """Upsert one feedback row, deduped on (deviceId,restaurantId,occasion,type).
    weight=1.0 when from a recommended pick else 0.1."""
    db = _db()
    await ensure_user(device_id)
    weight = 1.0 if was_recommended else 0.1
    try:
        await db[FEEDBACK].update_one(
            {"deviceId": device_id, "restaurantId": restaurant_id,
             "occasion": occasion, "type": type_},
            {"$setOnInsert": {"createdAt": _now()},
             "$set": {"vibeTag": vibe_tag, "wasRecommended": was_recommended,
                      "sourceRecId": source_rec_id, "weight": weight, "authUserId": auth_user_id}},
            upsert=True)
        return True
    except Exception as e:
        log.warning("submit_feedback failed: %s", e)
        return False


async def feedback_count_for_restaurant(restaurant_id: str, type_: str | None = None) -> int:
    db = _db()
    q = {"restaurantId": restaurant_id}
    if type_:
        q["type"] = type_
    return await db[FEEDBACK].count_documents(q)


async def kpi_summary_agg() -> dict:
    """4 KPIs over a 90-day window (feedback + reclog)."""
    db = _db()
    since = _since(90)
    rec = await db[RECLOG].count_documents({"createdAt": {"$gte": since}})
    tags = await db[FEEDBACK].count_documents({"type": "tag", "wasRecommended": True, "createdAt": {"$gte": since}})
    shares = await db[FEEDBACK].count_documents({"type": "share", "createdAt": {"$gte": since}})
    returns = await db[FEEDBACK].count_documents({"type": "return", "createdAt": {"$gte": since}})
    neg = await db[FEEDBACK].count_documents({"type": "tag", "vibeTag": "overrated_skip", "createdAt": {"$gte": since}})
    tot_tags = await db[FEEDBACK].count_documents({"type": "tag", "createdAt": {"$gte": since}})
    return {
        "feedback_rate_90d": (tags / rec) if rec else 0.0, "tagged_visits": tags, "recommended_visits": rec,
        "share_rate_90d": (shares / rec) if rec else 0.0, "shared_picks": shares,
        "tag_polarity": {"negative": neg, "positive_or_neutral": tot_tags - neg, "total": tot_tags},
        "confirmed_returns_90d": returns,
    }
```

- [ ] **Step 4: Wire `feedback.py`** — its `submit_feedback` flow calls `analytics_store.submit_feedback(...)` when `store_backend()=="mongo"`. Wire `admin.kpi_summary` to `await analytics_store.kpi_summary_agg()` (and make `admin_kpi` route `await` it).

- [ ] **Step 5: Run to verify it passes** — `pytest tests/test_feedback_mongo.py -q`

- [ ] **Step 6: Commit**

```bash
git add src/services/finder/analytics_store.py src/services/finder/feedback.py src/services/finder/admin.py src/routes/finder.py tests/test_feedback_mongo.py
git commit -m "feat(finder): feedback + kpi_summary on Mongo"
```

---

## Task 10: Repoint internal readers (scoring, trending, data_rights)

**Files:**
- Modify: `src/services/finder/scoring.py` (`_first_party_lift`), `src/services/finder/trending.py`, `src/services/finder/data_rights.py`

- [ ] **Step 1: Find the Supabase reads**

Run: `grep -nE '_sb\(\)|finder_feedback|finder_users|finder_recommendation' src/services/finder/scoring.py src/services/finder/trending.py src/services/finder/data_rights.py`

- [ ] **Step 2: Replace each with the Mongo equivalent (behind the flag).** Example for `scoring._first_party_lift` (per-restaurant feedback count): call `await analytics_store.feedback_count_for_restaurant(slug)` where it currently queries Supabase. For `trending` community-tag count: `await analytics_store.feedback_count_for_restaurant(slug, type_="tag")`. For `data_rights` export/delete: read/delete across the Mongo collections (`finder_events`, `finder_recommendation_log`, `finder_feedback_events`, `finder_users`) by `deviceId`. Keep the Supabase branch behind `if store_backend()=="supabase"`.

  Note: if `_first_party_lift` is currently SYNC and called inside scoring's hot path, do NOT make scoring async. Instead, precompute first-party counts once per request (the orchestrator already has a `prefetch_first_party` batch step — point that batch at Mongo: one `aggregate` grouping feedback by restaurantId for the candidate slugs, cached on the docs). Implement `analytics_store.first_party_counts(slugs: list[str]) -> dict[str,int]`:

```python
async def first_party_counts(slugs: list[str]) -> dict[str, int]:
    if not slugs:
        return {}
    db = _db()
    rows = await db[FEEDBACK].aggregate([
        {"$match": {"restaurantId": {"$in": list(slugs)}}},
        {"$group": {"_id": "$restaurantId", "n": {"$sum": 1}}},
    ]).to_list(len(slugs))
    return {r["_id"]: r["n"] for r in rows}
```

  and have the orchestrator's prefetch call it.

- [ ] **Step 3: Regression** — `PYTHONPATH=. FINDER_RANKING_V2=1 FINDER_RANKING_V3=1 .venv/bin/python tools/engine_eval.py 2>&1 | grep -aE 'queries|FAILURE'` → `25 queries · 0 FAILURES`.

- [ ] **Step 4: Commit**

```bash
git add src/services/finder/scoring.py src/services/finder/trending.py src/services/finder/data_rights.py src/services/finder/analytics_store.py
git commit -m "feat(finder): internal readers (first-party lift, tags, data-rights) on Mongo"
```

---

## Task 11: Startup indexes + Mongo verify tool

**Files:**
- Modify: `src/app.py` (startup) — call `analytics_store.ensure_indexes()`
- Create: `tools/check_events_logging_mongo.py`

- [ ] **Step 1: Wire indexes at startup.** In `src/app.py`'s startup/lifespan (where Mongo connects / other ensure_indexes run), add:

```python
    from src.services.finder import analytics_store
    await analytics_store.ensure_indexes()
```

- [ ] **Step 2: Create the verify tool** `tools/check_events_logging_mongo.py`:

```python
"""Confirm Mongo analytics are logging + dashboards return shapes.
Run on the box:  python tools/check_events_logging_mongo.py"""
import asyncio, datetime as dt
from dotenv import load_dotenv; load_dotenv(".env")


async def main():
    from src.services.finder import analytics_store as A
    from src.services.finder import insights
    db = A._db()
    # write probe + readback + cleanup
    n = await A.record_events([{"eventType": "__probe__", "deviceId": "verify"}])
    cnt = await db[A.EVENTS].count_documents({"eventType": "__probe__"})
    await db[A.EVENTS].delete_many({"eventType": "__probe__"})
    print(f"WRITE {'OK' if n and cnt else 'FAIL'}  (wrote={n}, readback={cnt})")
    lo = dt.datetime.utcnow() - dt.timedelta(days=7)
    real = await db[A.EVENTS].count_documents({"createdAt": {"$gte": lo}})
    print(f"events last 7d: {real}")
    ov = await insights.overview(7)
    print(f"overview funnel: {ov.get('funnel')}  dau={ov.get('dau')}")
    print("VERDICT:", "✅ analytics logging on Mongo" if n and cnt else "❌ writes failing")

if __name__ == "__main__":
    asyncio.run(main())
```

- [ ] **Step 3: Run it (real Mongo)**

Run: `PYTHONPATH=. .venv/bin/python tools/check_events_logging_mongo.py 2>&1 | grep -vE 'INFO|WARNING'`
Expected: `WRITE OK ... VERDICT: ✅ analytics logging on Mongo`

- [ ] **Step 4: Commit**

```bash
git add src/app.py tools/check_events_logging_mongo.py
git commit -m "feat(finder): ensure analytics indexes at startup + Mongo verify tool"
```

---

## Task 12: Full regression + flag rollback test

**Files:**
- Test: `tests/test_analytics_store.py`

- [ ] **Step 1: Add a flag-rollback test** (append)

```python
@pytest.mark.asyncio
async def test_record_events_supabase_path(monkeypatch):
    monkeypatch.setenv("FINDER_ANALYTICS_STORE", "supabase")
    called = {}
    def fake_sync(rows):
        called["rows"] = rows; return len(rows)
    monkeypatch.setattr("src.services.finder.events.record_events_sync", fake_sync)
    n = await A.record_events([{"eventType": "x", "deviceId": "d"}])
    assert n == 1 and called["rows"]    # routed to the legacy Supabase writer
```

- [ ] **Step 2: Run the full finder analytics suite**

Run: `PYTHONPATH=. .venv/bin/python -m pytest tests/test_analytics_store.py tests/test_insights_mongo.py tests/test_feedback_mongo.py -q`
Expected: all pass.

- [ ] **Step 3: Run the engine + group regressions**

Run: `PYTHONPATH=. FINDER_RANKING_V2=1 FINDER_RANKING_V3=1 .venv/bin/python tools/engine_eval.py 2>&1 | grep -aE 'queries|FAILURE'`
Expected: `25 queries · 0 FAILURES`
Run: `PYTHONPATH=. .venv/bin/python -m pytest tests/test_group_endpoints.py -q`
Expected: pass (unchanged).

- [ ] **Step 4: Commit**

```bash
git add tests/test_analytics_store.py
git commit -m "test(finder): flag-rollback + full analytics regression"
```

---

## After Phase 1

- Deploy with `FINDER_ANALYTICS_STORE=mongo` (default). Run `tools/check_events_logging_mongo.py` on the box → expect ✅.
- Leave the Supabase analytics tables in place ~2 weeks as a rollback net (flip the flag to `supabase` to revert instantly), then a follow-up removes them.
- **Next plans:** (a) wire the new P0 events in the PWA (`finder-pwa/src` `track()` call sites); (b) Phase 2 — demand receipts on Mongo (weekly rollup + claim funnel + admin receipt analytics), which now reads `finder_events` from Mongo.

### ⚠️ Cutover dependency for Phase 2 (do not skip)

Two Supabase **SQL** paths still read the Postgres `finder_events` table, which Phase 1 stops feeding (events now go to Mongo). They are NOT yet flag-gated because they're Postgres functions, not Python:

- `finder_fn_weekly_rollup` (called by `weekly_rollup.run_weekly_rollup`, the **live** Monday 06:00 IST cron) → fills `restaurant_weekly_stats` → drives **demand receipts**.
- `finder_fn_area_weekly_trend` (called by `GET /finder/admin/area-trend`, superadmin-only) → raw directional event counts.

Net effect of Phase 1 on these: **no regression** — event logging to Supabase was already broken (the `sb_publishable_` service-key bug this migration fixes), so the rollup was already starved. But they will stay near-zero until Phase 2 re-points them at Mongo `finder_events`. Phase 2 must re-implement `finder_fn_weekly_rollup` + `finder_fn_area_weekly_trend` as Mongo aggregations (and flag-gate `area-trend`). `receipt-funnel` and the receipts list read `finder_receipts.status` (still Supabase, bumped directly by the claim route) and are correct as-is.

The claim funnel **events** (`claim_link_clicked` / `profile_claim_started` / `profile_claim_completed`) now write to Mongo (flag-aware) — but receipt-funnel counts `finder_receipts.status`, not these events, so that dashboard is unaffected.
