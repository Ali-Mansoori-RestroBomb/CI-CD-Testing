# Sling Awareness Engine — Plan 2: Live State (read through the profile)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** "What's happening right now" for a restaurant — open spots, current pace, and **interpreted through the learned profile** so the same fact means the right thing (a 25-min-open spot = *forgotten tab* at a slot venue, a *normal diner* at a seat venue).

**Architecture:** On-demand computation from Mongo (open sessions + last-hour orders) + the Plan-1 profile, assembled into a live snapshot. Pure compute over fetched docs (unit-testable), a thin fetch layer, one brain GET route, a Node proxy. **No Redis, no event wiring** — see below.

**Tech Stack:** Python 3 / FastAPI (brain) · MongoDB · Node/Express (proxy) · `pytest`.

**Spec:** `docs/superpowers/specs/2026-07-08-sling-awareness-engine-design.md` (Plan 2 of §12). Consumes Plan 1 (`operating_profiles` + `get_profile`).

## Deliberate deviation from the spec (documented)

The spec named "live_state **on Redis**, updated from the event stream." Two findings change that for this slice:
- Order events live on the **Node** socket layer, not the brain; wiring them into the brain (or standing up brain-side Redis — which isn't a real dependency here, only a lazy import in one finder module) is infrastructure we don't need yet.
- Plan 1 proved **compute-on-read from Mongo** is simple, testable, and correct.

So Plan 2 computes live state **on demand** (a cheap Mongo query interpreted through the profile). This delivers the *capability* (know + interpret the present) with zero new infra. The **Redis fast-path (<10ms) is deferred to the floor-bubble phase**, when a high-frequency reader actually justifies it — added then as a cache in front of this same function. Noted so it isn't forgotten.

## Global Constraints
- **Deterministic, no LLM.** Mongo reads + plain Python.
- **Interpretation-through-profile is the point:** an open-spot's meaning depends on `profile.spotSemantics.kind` (slot → forgotten-tab risk; seat → normal). With **no profile yet, stay humble** — return raw counts, no interpretation/alerts.
- **Timezone-safe:** normalize any naive datetime from Mongo to UTC before subtracting from `now` (Plan 1 pattern). Compare current pace to `profile.rhythm.hourlyBaseline` using the **UTC clock hour** (the baseline was built from UTC `createdAt`/`placedAt` hours in Plan 1 — keep the indexing consistent).
- **Degrade quietly:** no Mongo → empty snapshot; no profile → counts only.
- **Collections:** `tablesessions` (open = `endedAt: null`), `orders`. Reuse `_get_db`, `_parse_rid` (owner_tools) and `get_profile` (Plan 1 `profile.py`).
- **`FORGOTTEN_TAB_MIN = 20`** (a slot spot open ≥ this is likely a forgotten/abandoned tab); a **seat** spot only flags at ≥ **180** min (probable unclosed session, matching Plan 1's dwell clip rationale).

## File Structure
- Create `sling-agentic-module/src/awareness/live_state.py` — interpret helpers + `compute_live_state` + `_fetch_live`.
- Modify `sling-agentic-module/src/routes/awareness.py` — add the live route.
- Modify `server/src/services/brainClient.js` — `awarenessLive` proxy.
- Tests: `sling-agentic-module/tests/test_awareness_live.py`; extend `tests/test_awareness_route.py`.

Test runner: `cd sling-agentic-module && /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <file> -q`

---

### Task 1: Interpretation helpers (pure — the hybrid magic)

**Files:** Create `sling-agentic-module/src/awareness/live_state.py`; Test `tests/test_awareness_live.py`.

**Interfaces — Produces:**
- `interpret_open_spot(minutes_open: float, spot_kind: str | None) -> dict | None` — the meaning of one open spot, given the venue's kind. `{"kind": "forgotten_tab"|"stale_session", "minutes": int, "message": str}` or `None`.
- `hour_pace(hour_orders: float, baseline_for_hour: float | None) -> str` — `"busy"|"normal"|"slow"|"unknown"`.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_awareness_live.py
from src.awareness.live_state import interpret_open_spot, hour_pace

def test_open_spot_at_slot_venue_is_forgotten_tab():
    a = interpret_open_spot(25, "slot")
    assert a and a["kind"] == "forgotten_tab" and a["minutes"] == 25

def test_open_spot_at_seat_venue_is_normal_until_extreme():
    assert interpret_open_spot(25, "seat") is None       # a diner sitting 25 min is normal
    a = interpret_open_spot(200, "seat")
    assert a and a["kind"] == "stale_session"            # 3h+ = probably never closed

def test_short_open_spot_never_flags():
    assert interpret_open_spot(5, "slot") is None
    assert interpret_open_spot(5, "seat") is None

def test_no_profile_kind_abstains():
    assert interpret_open_spot(25, None) is None         # unknown venue → no interpretation

def test_hour_pace():
    assert hour_pace(12, 6) == "busy"     # 2x baseline
    assert hour_pace(2, 6) == "slow"      # 0.33x
    assert hour_pace(6, 6) == "normal"
    assert hour_pace(5, None) == "unknown"
    assert hour_pace(5, 0) == "unknown"   # no baseline signal
```

- [ ] **Step 2: Run to verify fail** → FAIL (module missing).

- [ ] **Step 3: Implement**
```python
# src/awareness/live_state.py
"""Live state — 'what's happening right now', interpreted THROUGH the learned profile.

Computed on demand from Mongo (open sessions + last-hour orders) + the Plan-1 operating profile.
The same live fact means different things per venue: a long-open spot is a forgotten tab at a
slot venue, a normal diner at a seat venue — that interpretation is the whole point.
"""

from datetime import datetime, timedelta, timezone

import structlog

from src.awareness.profile import get_profile
from src.tools.owner_tools import _get_db, _parse_rid

log = structlog.get_logger()

FORGOTTEN_TAB_MIN = 20     # a SLOT spot open this long is likely a forgotten/abandoned tab
STALE_SEAT_MIN = 180       # a SEAT spot open this long is likely an unclosed session


def interpret_open_spot(minutes_open: float, spot_kind: str | None) -> dict | None:
    if spot_kind == "slot" and minutes_open >= FORGOTTEN_TAB_MIN:
        m = round(minutes_open)
        return {"kind": "forgotten_tab", "minutes": m,
                "message": f"Spot {m} min se open — bhula toh nahi? Close karo."}
    if spot_kind == "seat" and minutes_open >= STALE_SEAT_MIN:
        m = round(minutes_open)
        return {"kind": "stale_session", "minutes": m,
                "message": f"Table {m} min se open — session close karna bhool gaye?"}
    return None


def hour_pace(hour_orders: float, baseline_for_hour: float | None) -> str:
    if not baseline_for_hour or baseline_for_hour <= 0:
        return "unknown"
    ratio = hour_orders / baseline_for_hour
    if ratio >= 1.5:
        return "busy"
    if ratio <= 0.5:
        return "slow"
    return "normal"
```

- [ ] **Step 4: Run to verify pass** → passed.

- [ ] **Step 5: Commit**
```bash
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain add sling-agentic-module/src/awareness/live_state.py sling-agentic-module/tests/test_awareness_live.py
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain commit -m "feat(awareness): live-state interpret helpers — open-spot meaning by venue kind + hour pace (pure)"
```

---

### Task 2: `compute_live_state` (fetch + interpret through profile)

**Files:** Modify `sling-agentic-module/src/awareness/live_state.py`; extend `tests/test_awareness_live.py`.

**Interfaces — Consumes:** `interpret_open_spot`, `hour_pace` (T1), `get_profile` (Plan 1). **Produces:**
- `async def compute_live_state(restaurant_id: str, now: datetime | None = None) -> dict` → `{restaurantId, openSpots, oldestOpenSpotMinutes, spotKindNow, hourOrders, hourBaseline, mode, alerts: [...], hasProfile}`.
- `async def _fetch_live(restaurant_id, now) -> {"open_sessions": [...], "hour_orders": int, "profile": dict|None}`.
- `_aware(dt)` — normalize naive → UTC.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_awareness_live.py — append
import asyncio
from datetime import datetime, timedelta, timezone
from unittest.mock import patch, AsyncMock
from src.awareness import live_state as L

NOW = datetime(2026, 7, 9, 20, 0, tzinfo=timezone.utc)   # 20:00 UTC

def _open(mins_ago):
    return {"startedAt": NOW - timedelta(minutes=mins_ago), "tableId": "T1"}

def _profile(kind, baseline_at_20=6.0):
    hb = [0.0] * 24; hb[20] = baseline_at_20
    return {"spotSemantics": {"kind": kind}, "rhythm": {"hourlyBaseline": hb}}

def _run(open_sessions, hour_orders, profile):
    fetch = {"open_sessions": open_sessions, "hour_orders": hour_orders, "profile": profile}
    with patch.object(L, "_fetch_live", new=AsyncMock(return_value=fetch)):
        return asyncio.run(L.compute_live_state("r1", now=NOW))

def test_slot_venue_flags_forgotten_tabs_and_busy():
    ls = _run([_open(30), _open(5), _open(45)], hour_orders=12, profile=_profile("slot"))
    assert ls["openSpots"] == 3
    assert ls["oldestOpenSpotMinutes"] == 45
    assert ls["spotKindNow"] == "slot"
    assert ls["mode"] == "busy"                               # 12 vs baseline 6 → 2x
    assert len(ls["alerts"]) == 2                             # the 30- and 45-min spots
    assert all(a["kind"] == "forgotten_tab" for a in ls["alerts"])

def test_seat_venue_same_open_spots_no_alerts():
    ls = _run([_open(30), _open(45)], hour_orders=3, profile=_profile("seat"))
    assert ls["openSpots"] == 2 and ls["alerts"] == []        # diners sitting 30-45 min is normal
    assert ls["mode"] == "slow"                               # 3 vs 6 → 0.5x

def test_no_profile_returns_counts_without_interpretation():
    ls = _run([_open(30)], hour_orders=5, profile=None)
    assert ls["openSpots"] == 1 and ls["hasProfile"] is False
    assert ls["spotKindNow"] is None and ls["alerts"] == [] and ls["mode"] == "unknown"

def test_naive_datetime_from_mongo_does_not_crash():
    naive = {"startedAt": NOW.replace(tzinfo=None) - timedelta(minutes=30), "tableId": "T1"}
    ls = _run([naive], hour_orders=1, profile=_profile("slot"))
    assert ls["openSpots"] == 1 and ls["alerts"] and ls["alerts"][0]["minutes"] == 30
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement** — append to `live_state.py`:
```python
def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


async def _fetch_live(restaurant_id: str, now: datetime) -> dict:
    db = _get_db()
    if db is None:
        return {"open_sessions": [], "hour_orders": 0, "profile": None}
    rid = _parse_rid(restaurant_id)
    open_sessions = await db["tablesessions"].find(
        {"restaurantId": rid, "endedAt": None}, {"startedAt": 1, "tableId": 1}).to_list(length=1000)
    hour_orders = await db["orders"].count_documents(
        {"restaurantId": rid, "createdAt": {"$gte": now - timedelta(hours=1)}})
    profile = await get_profile(restaurant_id)
    return {"open_sessions": open_sessions, "hour_orders": hour_orders, "profile": profile}


async def compute_live_state(restaurant_id: str, now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    data = await _fetch_live(restaurant_id, now)
    profile = data["profile"]
    spot_kind = (profile or {}).get("spotSemantics", {}).get("kind") if profile else None

    open_minutes = []
    for s in data["open_sessions"]:
        st = s.get("startedAt")
        if st:
            open_minutes.append((now - _aware(st)).total_seconds() / 60.0)
    open_spots = len(open_minutes)
    oldest = round(max(open_minutes), 1) if open_minutes else 0

    alerts = []
    if spot_kind:
        for m in open_minutes:
            a = interpret_open_spot(m, spot_kind)
            if a:
                alerts.append(a)

    baseline = None
    if profile:
        hb = (profile.get("rhythm") or {}).get("hourlyBaseline")
        if isinstance(hb, list) and len(hb) == 24:
            baseline = hb[now.hour]   # UTC clock hour — matches Plan 1's baseline indexing
    mode = hour_pace(data["hour_orders"], baseline)

    return {
        "restaurantId": restaurant_id,
        "openSpots": open_spots, "oldestOpenSpotMinutes": oldest,
        "spotKindNow": spot_kind, "hourOrders": data["hour_orders"],
        "hourBaseline": round(baseline, 2) if baseline is not None else None,
        "mode": mode, "alerts": alerts, "hasProfile": profile is not None,
    }
```

- [ ] **Step 4: Run to verify pass** → passed.

- [ ] **Step 5: Commit** (`feat(awareness): compute_live_state — open spots + pace interpreted through the profile`)

---

### Task 3: Brain route `GET /brain/awareness/live/{rid}`

**Files:** Modify `sling-agentic-module/src/routes/awareness.py`; extend `tests/test_awareness_route.py`.

**Interfaces — Consumes:** `compute_live_state` (T2). Produces: `GET /brain/awareness/live/{restaurant_id}` → the live snapshot.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_awareness_route.py — append
from unittest.mock import patch as _patch, AsyncMock as _AM

def test_live_route_returns_snapshot(client):
    snap = {"restaurantId": "r1", "openSpots": 3, "mode": "busy", "alerts": [], "spotKindNow": "slot"}
    with _patch("src.routes.awareness.compute_live_state", new=_AM(return_value=snap)):
        resp = client.get("/brain/awareness/live/r1")
    assert resp.status_code == 200
    assert resp.json()["mode"] == "busy" and resp.json()["openSpots"] == 3
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement** — in `routes/awareness.py`, add the import `from src.awareness.live_state import compute_live_state` (alongside the existing profile imports) and:
```python
@router.get("/brain/awareness/live/{restaurant_id}")
async def get_live_route(restaurant_id: str) -> dict[str, Any]:
    return await compute_live_state(restaurant_id)
```
(No `app.py` change — the awareness router is already registered from Plan 1.)

- [ ] **Step 4: Run to verify pass** → passed. Also run the full awareness suite.

- [ ] **Step 5: Commit** (`feat(awareness): GET /brain/awareness/live route`)

---

### Task 4: Node proxy

**Files:** Modify `server/src/services/brainClient.js`.

**Interfaces — Produces:** `brain.awarenessLive(restaurantId)` → proxies the live snapshot (for the floor bubble / surfaces later).

- [ ] **Step 1: Implement** — next to the Plan-1 `awarenessProfile` proxy, add:
```js
awarenessLive: (restaurantId) => get(`/brain/awareness/live/${restaurantId}`),
```

- [ ] **Step 2: Verify** — `node --check server/src/services/brainClient.js` passes.

- [ ] **Step 3: Commit** (`feat(server): brain awarenessLive proxy`)

---

## Final verification
```bash
cd sling-agentic-module && /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_awareness_live.py tests/test_awareness_route.py -q
cd ../server && node --check src/services/brainClient.js
```
**Manual (read-only, real data):** `compute_live_state` for KEBABJI/K-Town (slot) during service → open spots sitting long surface as `forgotten_tab` alerts; for Sip & Kush (seat) the same open durations produce none. That's the hybrid working: *same fact, right meaning*.

## Notes / deferred
- **Redis fast-path** — add a short-TTL cache in front of `compute_live_state` when the floor bubble polls frequently (bubble phase).
- **Daypart flip** (`spotKindNow` changing peak vs off-peak) — deferred with Plan 1's `daypartModes`.
- **Learning loop (Plan 3)** — records outcomes; the bubble/voice/brain-page surfaces read both profile + live state.
