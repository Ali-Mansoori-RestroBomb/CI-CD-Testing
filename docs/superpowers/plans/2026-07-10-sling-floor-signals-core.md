# Sling Floor-Signals Engine — Plan 1: Core + Self-Contained Ambient Signals

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** The brain behind the floor bubble — `compute_floor_signals(rid, role)` returns the **top-3 role-gated** real-time signals a floor person should see now, starting with the three that need no external data: **forgotten_tab · pace · slow_hour** (all from the live-state we already ship).

**Architecture:** Pure signal builders over `compute_live_state` (Plan 2 of the awareness engine) + `get_profile` — each returns `FloorSignal`s tagged with the roles they're for; a ranker applies restraint (score → sort → **cap at 3**). Exposed as `POST /brain/floor/signals` + a Node proxy. Deterministic, no LLM, Hinglish messages.

**Tech Stack:** Python 3 / FastAPI (brain) · Node/Express (proxy) · `pytest`, `node --test`.

**Spec:** `docs/superpowers/specs/2026-07-10-sling-floor-signals-design.md`. This is the first buildable slice; the 4-factor upsell + relearning loop, external-context (weather/festivals → `rush_prep`), and the cart-contextual signals are follow-on plans.

## Global Constraints (from the spec)
- **Restraint is the whole game:** score every candidate, return the **top 3**, drop the rest. Never dump the catalog.
- **Role-gated:** each signal is tagged with the role buckets it's for; the caller passes `role ∈ {"floor","manager"}` and only gets its bucket. `floor` = counter/cashier/kitchen/waiter; `manager` = owner/manager (a superset that also sees floor signals). Node maps the JWT role → bucket; the brain takes `role` as a param.
- **Deterministic, no LLM.** Hinglish message templates.
- **Degrade humbly:** no live data / no profile → fewer signals, never wrong ones.
- **Reuse `compute_live_state`** (`src/awareness/live_state.py`) and `get_profile` (`src/awareness/profile.py`) — do not re-query what they already compute.
- **FloorSignal shape (exact):** `{ "id": str, "type": str, "severity": "crit"|"warn"|"good"|"momentum", "roles": list[str], "urgency": float(0..1), "message": str (Hinglish), "sub": str, "action": {label,tool,params}|None }`. The public response strips `roles` after filtering.
- **live_state fields available** (from Plan 2): `openSpots`, `oldestOpenSpotMinutes`, `spotKindNow`, `hourOrders`, `hourBaseline`, `mode ∈ {"busy","normal","slow","unknown"}`, `alerts: [{kind, minutes, message}]`, `hasProfile`.

## File Structure
- Create `sling-agentic-module/src/orchestrator/floor_signals.py` — signal builders + ranker + `compute_floor_signals`.
- Create `sling-agentic-module/src/routes/floor.py` — `POST /brain/floor/signals`.
- Modify `sling-agentic-module/src/app.py` — register the router.
- Modify `server/src/services/brainClient.js` — `floorSignals` proxy.
- Tests: `sling-agentic-module/tests/test_floor_signals.py`, `tests/test_floor_route.py`.

Test runner: `cd sling-agentic-module && /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <file> -q`

---

### Task 1: Signal ranker + role filter (pure)

**Files:** Create `sling-agentic-module/src/orchestrator/floor_signals.py`; Test `tests/test_floor_signals.py`.

**Interfaces — Produces:** `_rank_and_cap(signals: list[dict], role: str, cap: int = 3) -> list[dict]` — filters to signals whose `roles` include `role`, sorts by `urgency` desc, truncates to `cap`, and strips the internal `roles` key from the output.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_floor_signals.py
from src.orchestrator.floor_signals import _rank_and_cap

def _sig(id, urg, roles):
    return {"id": id, "type": "t", "severity": "warn", "roles": roles,
            "urgency": urg, "message": "m", "sub": "s", "action": None}

def test_rank_filters_by_role_sorts_and_caps():
    sigs = [_sig("a", 0.3, ["floor"]), _sig("b", 0.9, ["floor", "manager"]),
            _sig("c", 0.7, ["manager"]), _sig("d", 0.5, ["floor"])]
    out = _rank_and_cap(sigs, "floor", cap=3)
    assert [s["id"] for s in out] == ["b", "d", "a"]     # floor-only, urgency desc, top 3
    assert "c" not in [s["id"] for s in out]             # manager-only excluded
    assert "roles" not in out[0]                          # internal key stripped

def test_manager_sees_floor_and_manager():
    sigs = [_sig("a", 0.4, ["floor"]), _sig("c", 0.6, ["manager"])]
    out = _rank_and_cap(sigs, "manager", cap=3)
    assert {s["id"] for s in out} == {"a", "c"}           # manager is a superset

def test_cap_truncates():
    sigs = [_sig(str(i), i / 10, ["floor"]) for i in range(6)]
    assert len(_rank_and_cap(sigs, "floor", cap=3)) == 3
```

- [ ] **Step 2: Run to verify fail** — `... -m pytest tests/test_floor_signals.py -q` → FAIL.

- [ ] **Step 3: Implement**
```python
# src/orchestrator/floor_signals.py
"""Floor-signals engine — the brain behind the floor bubble.

Builds the top-N role-gated real-time signals a floor person should see now, from the awareness
engine's live state + profile. Deterministic, Hinglish, restraint-capped. This module holds the
self-contained ambient signals (forgotten_tab / pace / slow_hour); the 4-factor upsell, external
context (rush_prep), and cart-contextual signals arrive in follow-on plans.
"""

import structlog

from src.awareness.live_state import compute_live_state
from src.awareness.profile import get_profile

log = structlog.get_logger()

CAP = 3


def _rank_and_cap(signals: list[dict], role: str, cap: int = CAP) -> list[dict]:
    keep = [s for s in signals if role in s.get("roles", [])]
    keep.sort(key=lambda s: s.get("urgency", 0), reverse=True)
    out = []
    for s in keep[:cap]:
        s = dict(s)
        s.pop("roles", None)
        out.append(s)
    return out
```

- [ ] **Step 4: Run to verify pass** → passed.

- [ ] **Step 5: Commit**
```bash
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain add sling-agentic-module/src/orchestrator/floor_signals.py sling-agentic-module/tests/test_floor_signals.py
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain commit -m "feat(floor): signal ranker + role filter (restraint cap, pure)"
```

---

### Task 2: The three self-contained signal builders (pure)

**Files:** Modify `sling-agentic-module/src/orchestrator/floor_signals.py`; extend `tests/test_floor_signals.py`.

**Interfaces — Produces:** `_forgotten_tab_signals(live)`, `_pace_signals(live)`, `_slow_hour_signals(live)` — each `(live_state: dict) -> list[dict]` of `FloorSignal`s. Consumes the `live_state` shape (Global Constraints).

- [ ] **Step 1: Write the failing test**
```python
# tests/test_floor_signals.py — append
from src.orchestrator import floor_signals as F

def test_forgotten_tab_signals_from_alerts():
    live = {"alerts": [{"kind": "forgotten_tab", "minutes": 25, "message": "Spot 25 min se open — bhula toh nahi?"},
                       {"kind": "stale_session", "minutes": 200, "message": "..."}]}
    sigs = F._forgotten_tab_signals(live)
    assert len(sigs) == 2                                  # both alert kinds surface
    ft = [s for s in sigs if s["type"] == "forgotten_tab"][0]
    assert ft["severity"] == "warn" and "floor" in ft["roles"] and "manager" in ft["roles"]
    assert "bhula" in ft["message"] and ft["action"] is None

def test_pace_busy_is_manager_and_floor():
    sigs = F._pace_signals({"mode": "busy", "openSpots": 5, "hourOrders": 12})
    assert sigs and sigs[0]["type"] == "pace"
    assert "manager" in sigs[0]["roles"]

def test_pace_normal_silent():
    assert F._pace_signals({"mode": "normal", "openSpots": 2, "hourOrders": 5}) == []

def test_slow_hour_is_manager_only():
    sigs = F._slow_hour_signals({"mode": "slow", "hourOrders": 2})
    assert sigs and sigs[0]["type"] == "slow_hour"
    assert sigs[0]["roles"] == ["manager"] and "slow" in sigs[0]["message"].lower()

def test_slow_hour_silent_when_not_slow():
    assert F._slow_hour_signals({"mode": "busy"}) == []
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement** — append to `floor_signals.py`:
```python
def _forgotten_tab_signals(live: dict) -> list[dict]:
    out = []
    for a in live.get("alerts", []):
        mins = a.get("minutes", 0)
        out.append({
            "id": f"forgotten:{a.get('kind')}:{mins}",
            "type": a.get("kind", "forgotten_tab"),
            "severity": "warn",
            "roles": ["floor", "manager"],
            "urgency": min(1.0, 0.5 + mins / 60.0),   # older → more urgent
            "message": a.get("message", ""),
            "sub": "slot venue · open spot",
            "action": None,
        })
    return out


def _pace_signals(live: dict) -> list[dict]:
    mode = live.get("mode")
    if mode == "busy":
        spots = live.get("openSpots", 0)
        return [{
            "id": "pace:busy",
            "type": "pace",
            "severity": "momentum",
            "roles": ["manager", "floor"],
            "urgency": 0.6,
            "message": f"Peak chal raha hai — abhi {spots} spots active.",
            "sub": "ek aur haath counter pe rakho",
            "action": None,
        }]
    return []


def _slow_hour_signals(live: dict) -> list[dict]:
    if live.get("mode") == "slow":
        return [{
            "id": "slow_hour",
            "type": "slow_hour",
            "severity": "warn",
            "roles": ["manager"],
            "urgency": 0.4,
            "message": "Abhi slow hai — ek quick offer bhej do, dead time bharo.",
            "sub": "pace baseline se neeche",
            "action": None,
        }]
    return []
```
(The `action` is `None` for these three — they're heads-ups, not one-tap writes. The upsell/stock plans add actioned signals.)

- [ ] **Step 4: Run to verify pass** → passed.

- [ ] **Step 5: Commit** (`feat(floor): forgotten_tab + pace + slow_hour signal builders (pure)`)

---

### Task 3: `compute_floor_signals` (fetch + build + rank)

**Files:** Modify `sling-agentic-module/src/orchestrator/floor_signals.py`; extend `tests/test_floor_signals.py`.

**Interfaces — Consumes:** the three builders (T2), `_rank_and_cap` (T1), `compute_live_state`, `get_profile`. **Produces:** `async def compute_floor_signals(restaurant_id: str, role: str) -> dict` → `{"signals": [ ...top-3 for this role... ]}`. Fault-tolerant: a failure in fetch/build yields `{"signals": []}`, never raises.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_floor_signals.py — append
import asyncio
from unittest.mock import patch, AsyncMock

def test_compute_floor_signals_role_gated_and_capped():
    live = {"mode": "busy", "openSpots": 5, "hourOrders": 12,
            "alerts": [{"kind": "forgotten_tab", "minutes": 40, "message": "Spot 40 min open"}]}
    async def go(role):
        with patch.object(F, "compute_live_state", new=AsyncMock(return_value=live)), \
             patch.object(F, "get_profile", new=AsyncMock(return_value={"spotSemantics": {"kind": "slot"}})):
            return await F.compute_floor_signals("r1", role)
    floor = asyncio.run(go("floor"))
    mgr = asyncio.run(go("manager"))
    assert len(floor["signals"]) <= 3
    # slow_hour is manager-only → never in floor; manager gets forgotten+pace (slow_hour absent since busy)
    assert all(s["type"] != "slow_hour" for s in floor["signals"])
    assert any(s["type"] == "forgotten_tab" for s in floor["signals"])
    assert any(s["type"] == "pace" for s in mgr["signals"])

def test_compute_floor_signals_survives_failure():
    async def boom(*a, **k):
        raise RuntimeError("live down")
    async def go():
        with patch.object(F, "compute_live_state", new=AsyncMock(side_effect=boom)), \
             patch.object(F, "get_profile", new=AsyncMock(return_value=None)):
            return await F.compute_floor_signals("r1", "floor")
    assert asyncio.run(go()) == {"signals": []}
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement** — append:
```python
async def compute_floor_signals(restaurant_id: str, role: str) -> dict:
    try:
        live = await compute_live_state(restaurant_id)
    except Exception as e:
        log.warning("floor_live_failed", error=str(e))
        return {"signals": []}
    signals: list[dict] = []
    for builder in (_forgotten_tab_signals, _pace_signals, _slow_hour_signals):
        try:
            signals.extend(builder(live))
        except Exception as e:
            log.warning("floor_builder_failed", builder=builder.__name__, error=str(e))
    return {"signals": _rank_and_cap(signals, role)}
```

- [ ] **Step 4: Run to verify pass** → passed. Run the full `tests/test_floor_signals.py`.

- [ ] **Step 5: Commit** (`feat(floor): compute_floor_signals — fetch live state, build, role-gate, cap`)

---

### Task 4: Brain route `POST /brain/floor/signals`

**Files:** Create `sling-agentic-module/src/routes/floor.py`; Modify `sling-agentic-module/src/app.py`; Test `tests/test_floor_route.py`.

**Interfaces — Consumes:** `compute_floor_signals` (T3). Produces: `POST /brain/floor/signals` with body `{restaurant_id, role}` → the signals dict. `role` defaults to `"floor"` and is coerced to `"manager"` only when exactly `"manager"`.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_floor_route.py
from unittest.mock import patch, AsyncMock

def test_floor_route_returns_signals(client):
    payload = {"signals": [{"id": "pace:busy", "type": "pace", "severity": "momentum",
                            "urgency": 0.6, "message": "Peak chal raha hai", "sub": "", "action": None}]}
    with patch("src.routes.floor.compute_floor_signals", new=AsyncMock(return_value=payload)):
        resp = client.post("/brain/floor/signals", json={"restaurant_id": "r1", "role": "manager"})
    assert resp.status_code == 200
    assert resp.json()["signals"][0]["type"] == "pace"

def test_floor_route_defaults_role_floor(client):
    seen = {}
    async def fake(rid, role):
        seen["role"] = role
        return {"signals": []}
    with patch("src.routes.floor.compute_floor_signals", new=fake):
        client.post("/brain/floor/signals", json={"restaurant_id": "r1"})
    assert seen["role"] == "floor"
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement**
```python
# src/routes/floor.py
from typing import Any
from fastapi import APIRouter
from pydantic import BaseModel, Field
from src.orchestrator.floor_signals import compute_floor_signals

router = APIRouter()


class FloorSignalsRequest(BaseModel):
    restaurant_id: str = Field(...)
    role: str = Field("floor")


@router.post("/brain/floor/signals")
async def floor_signals_route(req: FloorSignalsRequest) -> dict[str, Any]:
    role = "manager" if req.role == "manager" else "floor"
    return await compute_floor_signals(req.restaurant_id, role)
```
In `src/app.py`, near the other brain routers: `from src.routes.floor import router as floor_router` and `app.include_router(floor_router, tags=["brain"])`.

- [ ] **Step 4: Run to verify pass** → passed.

- [ ] **Step 5: Commit** (`feat(floor): POST /brain/floor/signals route`)

---

### Task 5: Node proxy

**Files:** Modify `server/src/services/brainClient.js`.

**Interfaces — Produces:** `brain.floorSignals(restaurantId, role)` → POSTs to the floor route (for the bubble client later).

- [ ] **Step 1: Implement** — next to the `awarenessLive` proxy, add:
```js
floorSignals: (restaurantId, role = 'floor') => post('/brain/floor/signals', { restaurant_id: restaurantId, role }),
```

- [ ] **Step 2: Verify** — `node --check server/src/services/brainClient.js` passes.

- [ ] **Step 3: Commit** (`feat(server): brain floorSignals proxy`)

---

## Final verification
```bash
cd sling-agentic-module && /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_floor_signals.py tests/test_floor_route.py -q
cd ../server && node --check src/services/brainClient.js
```
**Manual (read-only, real data):** `compute_floor_signals(KEBABJI, "manager")` during service → a slot venue with an open spot surfaces `forgotten_tab`; a busy hour surfaces `pace`; a slow hour surfaces `slow_hour` (manager-only). Never more than 3.

## Notes / deferred (follow-on plans)
- **External-Context** (weather + Indian festival calendar) → the `rush_prep` ambient signal.
- **Contextual signals** (needs the client-passed cart): the **4-factor upsell** + `out_of_stock_catch` + `discount_guardrail`.
- **Relearning loop**: `upsell_suggestions` log → reconcile against punched orders → `upsell_stats` → feeds the upsell + the `staff_streak` / `missed_upsell` coach signals.
- **The bubble client** (draggable pill, pop, grow-on-voice, history) renders `brain.floorSignals` — separate client slice.
