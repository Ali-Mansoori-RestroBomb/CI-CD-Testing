# Sling Floor-Signals — Plan 3: 3-Factor Upsell + Relearning Loop

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** The sales-coach's brain — an **upsell** signal that suggests the item worth pushing (scored on **margin + slow-mover + converts-here**), and a **relearning loop** that logs each suggestion, reconciles it against orders, and feeds the conversion rate back so it learns what actually sells at this venue.

**Architecture:** `upsell_learning.py` (log → reconcile → per-item stats, Mongo) + a pure `_score_upsell` (3-factor) + `_upsell_signals` (fetch menu margin via `menu_doctor._get_recipe_costs` + velocity + stats → score → suggest). Wired into `compute_floor_signals`; an explicit `POST /brain/floor/upsell/log` the client calls when it surfaces an upsell (writes are explicit events, not a side-effect of the read).

**Tech Stack:** Python 3 (brain) · MongoDB · `pytest`.

**Spec:** `docs/superpowers/specs/2026-07-10-sling-floor-signals-design.md`. Builds on Plan 1/2 (`floor_signals.py`).

## Data availability (verified) & honest scope
- **Margin** — reuse `menu_doctor._get_recipe_costs(restaurant_id) -> dict[dishId, cost]` (from `Ingredient.costPerUnit` + recipes); `margin = price - cost`. ✅
- **Velocity** — per-item sales count from `orders` (slow-mover = low). ✅
- **Converts** — the relearning loop this plan builds (`upsell_stats`). ✅
- **Pairs (co-occurrence)** — **no collection exists** → the 4th factor is **deferred** (a co-occurrence cron is a separate slice). This plan is the honest **3-factor** upsell.
- **Coach signals** (staff_streak / missed_upsell) — a quick follow-on (Plan 4), reading this plan's log.

## Global Constraints
- **Deterministic, no LLM.** Hinglish message.
- **Writes are explicit:** `compute_floor_signals` (a read) does NOT log. The client calls `POST /brain/floor/upsell/log` when it *shows/acts on* an upsell. Reconcile is a batch job.
- **Relearning outcome:** a logged suggestion is a **hit** if the suggested item appears in an order for that restaurant within a **30-min window** after `suggestedAt`, else a **miss**. Per-item `rate = hits / resolved`.
- **upsell signal:** roles `["floor"]`, severity "momentum". Restraint still caps the feed at 3.
- Reuse `_get_db`/`_parse_rid` (owner_tools), `_get_recipe_costs` (menu_doctor). Collections: `menuitems`, `orders`, `upsell_suggestions`.

## File Structure
- Create `sling-agentic-module/src/orchestrator/upsell_learning.py` — log + reconcile + stats.
- Modify `sling-agentic-module/src/orchestrator/floor_signals.py` — `_score_upsell` + `_upsell_signals` + wire.
- Modify `sling-agentic-module/src/routes/floor.py` — the log route.
- Modify `server/src/services/brainClient.js` — `logUpsell` proxy.
- Tests: `tests/test_upsell_learning.py`; extend `tests/test_floor_signals.py`, `tests/test_floor_route.py`.

Test runner: `cd sling-agentic-module && /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <file> -q`

---

### Task 1: Relearning store — log + reconcile + stats

**Files:** Create `sling-agentic-module/src/orchestrator/upsell_learning.py`; Test `tests/test_upsell_learning.py`.

**Interfaces — Produces:**
- `async def log_upsell(restaurant_id, item_id, item_name, now=None) -> None` — inserts a suggestion (deduped: skip if an unresolved suggestion for the same item < 1h old exists).
- `async def reconcile_upsells(restaurant_id, now=None) -> int` — resolves suggestions older than the 30-min window: hit if the item appeared in an order within the window, else miss. Returns count resolved.
- `async def get_upsell_stats(restaurant_id) -> dict` — `{itemId: {"suggested": int, "hits": int, "rate": float}}` over resolved suggestions.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_upsell_learning.py
import asyncio
from datetime import datetime, timedelta, timezone
from unittest.mock import patch, MagicMock, AsyncMock
from src.orchestrator import upsell_learning as UL

def _coll(docs=None):
    coll = MagicMock()
    cur = MagicMock(); cur.to_list = AsyncMock(return_value=docs or [])
    coll.find = MagicMock(return_value=cur)
    coll.find_one = AsyncMock(return_value=None)
    coll.insert_one = AsyncMock(); coll.update_one = AsyncMock()
    coll.count_documents = AsyncMock(return_value=0)
    return coll

def test_log_upsell_inserts_when_no_recent():
    coll = _coll()
    async def go():
        with patch.object(UL, "_coll", return_value=coll):
            await UL.log_upsell("r1", "i1", "Pancake")
    asyncio.run(go())
    coll.insert_one.assert_awaited_once()

def test_log_upsell_dedupes_recent():
    coll = _coll(); coll.find_one = AsyncMock(return_value={"_id": "x"})   # a recent unresolved exists
    async def go():
        with patch.object(UL, "_coll", return_value=coll):
            await UL.log_upsell("r1", "i1", "Pancake")
    asyncio.run(go())
    coll.insert_one.assert_not_awaited()

def test_get_upsell_stats_aggregates():
    now = datetime(2026, 7, 10, tzinfo=timezone.utc)
    docs = [{"itemId": "i1", "resolved": True, "hit": True},
            {"itemId": "i1", "resolved": True, "hit": False},
            {"itemId": "i2", "resolved": True, "hit": True}]
    coll = _coll(docs)
    async def go():
        with patch.object(UL, "_coll", return_value=coll):
            return await UL.get_upsell_stats("r1")
    stats = asyncio.run(go())
    assert stats["i1"]["suggested"] == 2 and stats["i1"]["hits"] == 1 and stats["i1"]["rate"] == 0.5
    assert stats["i2"]["rate"] == 1.0
```

- [ ] **Step 2: Run to verify fail** — `... -m pytest tests/test_upsell_learning.py -q` → FAIL.

- [ ] **Step 3: Implement**
```python
# src/orchestrator/upsell_learning.py
"""Upsell relearning loop — log a suggestion, reconcile it against orders, learn what converts.

The concrete instance of the awareness learning loop, on the floor's cleanest outcome: Sling
suggests an upsell → did the item end up sold. Per-item conversion rate feeds the upsell scoring.
"""

from datetime import datetime, timedelta, timezone

import structlog

from src.tools.owner_tools import _get_db, _parse_rid

log = structlog.get_logger()

OUTCOME_WINDOW_MIN = 30     # a suggested item counts as a hit if sold within this window
DEDUP_MIN = 60             # don't re-log the same item within this many minutes


def _coll():
    db = _get_db()
    return None if db is None else db["upsell_suggestions"]


async def log_upsell(restaurant_id, item_id, item_name, now=None):
    coll = _coll()
    if coll is None:
        return
    now = now or datetime.now(timezone.utc)
    try:
        recent = await coll.find_one({"restaurantId": restaurant_id, "itemId": item_id,
                                      "resolved": False, "suggestedAt": {"$gte": now - timedelta(minutes=DEDUP_MIN)}})
        if recent:
            return
        await coll.insert_one({"restaurantId": restaurant_id, "itemId": item_id, "itemName": item_name,
                               "suggestedAt": now, "resolved": False, "hit": False})
    except Exception as e:
        log.warning("log_upsell_failed", error=str(e)[:120])


async def reconcile_upsells(restaurant_id, now=None):
    coll = _coll()
    db = _get_db()
    if coll is None or db is None:
        return 0
    now = now or datetime.now(timezone.utc)
    rid = _parse_rid(restaurant_id)
    resolved = 0
    try:
        due = await coll.find({"restaurantId": restaurant_id, "resolved": False,
                               "suggestedAt": {"$lte": now - timedelta(minutes=OUTCOME_WINDOW_MIN)}}).to_list(length=500)
        for s in due:
            start = s["suggestedAt"]
            end = start + timedelta(minutes=OUTCOME_WINDOW_MIN)
            hit = await db["orders"].count_documents({
                "restaurantId": rid, "createdAt": {"$gte": start, "$lte": end},
                "items.menuItemId": _parse_rid(s["itemId"]),
            }) > 0
            await coll.update_one({"_id": s["_id"]}, {"$set": {"resolved": True, "hit": hit}})
            resolved += 1
    except Exception as e:
        log.warning("reconcile_upsells_failed", error=str(e)[:120])
    return resolved


async def get_upsell_stats(restaurant_id):
    coll = _coll()
    if coll is None:
        return {}
    try:
        docs = await coll.find({"restaurantId": restaurant_id, "resolved": True}).to_list(length=2000)
    except Exception as e:
        log.warning("upsell_stats_failed", error=str(e)[:120])
        return {}
    agg: dict = {}
    for d in docs:
        it = d.get("itemId")
        a = agg.setdefault(it, {"suggested": 0, "hits": 0})
        a["suggested"] += 1
        if d.get("hit"):
            a["hits"] += 1
    for it, a in agg.items():
        a["rate"] = round(a["hits"] / a["suggested"], 2) if a["suggested"] else 0.0
    return agg
```
(The order-item field is `items.menuItemId` — confirm against `Order.js` `OrderItemSchema`; if the field is named differently, match it.)

- [ ] **Step 4: Run to verify pass** → passed.

- [ ] **Step 5: Commit**
```bash
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain add sling-agentic-module/src/orchestrator/upsell_learning.py sling-agentic-module/tests/test_upsell_learning.py
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain commit -m "feat(upsell): relearning store — log + reconcile against orders + per-item conversion stats"
```

---

### Task 2: Upsell scoring (pure, 3-factor)

**Files:** Modify `sling-agentic-module/src/orchestrator/floor_signals.py`; extend `tests/test_floor_signals.py`.

**Interfaces — Produces:** `_score_upsell(candidates: list[dict], stats: dict) -> dict | None` — each candidate `{id, name, price, margin, velocity}`; returns the best `{**candidate, "score": float, "reason": str}` (Hinglish reason from the dominant factor), or `None`.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_floor_signals.py — append
def test_score_upsell_prefers_slow_high_margin():
    cands = [
        {"id": "i1", "name": "Pancake", "price": 129, "margin": 90, "velocity": 2},    # slow + high margin → best
        {"id": "i2", "name": "Chai", "price": 49, "margin": 15, "velocity": 80},        # fast + low margin
        {"id": "i3", "name": "Fries", "price": 119, "margin": 40, "velocity": 40},
    ]
    best = F._score_upsell(cands, stats={})
    assert best["id"] == "i1" and best["reason"]

def test_score_upsell_converts_breaks_tie():
    cands = [{"id": "a", "name": "A", "price": 100, "margin": 50, "velocity": 10},
             {"id": "b", "name": "B", "price": 100, "margin": 50, "velocity": 10}]
    best = F._score_upsell(cands, stats={"b": {"rate": 0.9}, "a": {"rate": 0.1}})
    assert best["id"] == "b"     # same margin/velocity → the one that converts wins

def test_score_upsell_empty_none():
    assert F._score_upsell([], {}) is None
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement** — append to `floor_signals.py`:
```python
def _score_upsell(candidates: list[dict], stats: dict) -> dict | None:
    if not candidates:
        return None
    max_m = max((c.get("margin", 0) for c in candidates), default=0) or 1
    max_v = max((c.get("velocity", 0) for c in candidates), default=0) or 1
    best, best_score, best_reason = None, -1.0, ""
    for c in candidates:
        margin_n = max(0.0, c.get("margin", 0)) / max_m           # high margin → high
        slow_n = 1 - (c.get("velocity", 0) / max_v)               # low velocity → high (slow-mover)
        rate = stats.get(c.get("id"), {}).get("rate", 0.5)        # converts here (unknown = neutral)
        score = 0.4 * margin_n + 0.35 * slow_n + 0.25 * rate
        if score > best_score:
            reason = ("slow item · margin high" if slow_n > 0.5 and margin_n > 0.5
                      else "high margin" if margin_n > 0.6
                      else "slow mover · move it" if slow_n > 0.6
                      else "yahan chalta hai")
            best, best_score, best_reason = c, score, reason
    return {**best, "score": round(best_score, 3), "reason": best_reason}
```

- [ ] **Step 4: Run to verify pass** → passed.

- [ ] **Step 5: Commit** (`feat(upsell): 3-factor scoring — margin + slow-mover + converts (pure)`)

---

### Task 3: Candidates fetch + `_upsell_signals`

**Files:** Modify `sling-agentic-module/src/orchestrator/floor_signals.py`; extend `tests/test_floor_signals.py`.

**Interfaces — Consumes:** `menu_doctor._get_recipe_costs`, `get_upsell_stats` (T1), `_score_upsell` (T2). **Produces:** `async def _upsell_candidates(rid) -> list[dict]` (menu × cost × velocity); `async def _upsell_signals(rid) -> list[dict]` (score → one upsell signal).

- [ ] **Step 1: Write the failing test** (patch `_upsell_candidates` + `get_upsell_stats`)
```python
# tests/test_floor_signals.py — append
def test_upsell_signals_builds_from_candidates():
    cands = [{"id": "i1", "name": "Pancake", "price": 129, "margin": 90, "velocity": 2}]
    async def go():
        with patch.object(F, "_upsell_candidates", new=AsyncMock(return_value=cands)), \
             patch.object(F, "get_upsell_stats", new=AsyncMock(return_value={})):
            return await F._upsell_signals("r1")
    sigs = asyncio.run(go())
    assert sigs and sigs[0]["type"] == "upsell" and sigs[0]["roles"] == ["floor"]
    assert "Pancake" in sigs[0]["message"] and sigs[0]["action"]["tool"] is None  # info coach signal, no write

def test_upsell_signals_empty_when_no_candidates():
    async def go():
        with patch.object(F, "_upsell_candidates", new=AsyncMock(return_value=[])), \
             patch.object(F, "get_upsell_stats", new=AsyncMock(return_value={})):
            return await F._upsell_signals("r1")
    assert asyncio.run(go()) == []
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement** — add imports to `floor_signals.py`: `from src.orchestrator.menu_doctor import _get_recipe_costs`, `from src.orchestrator.upsell_learning import get_upsell_stats`, `from src.tools.owner_tools import _get_db, _parse_rid`, `from datetime import datetime, timedelta, timezone`. Then:
```python
async def _upsell_candidates(restaurant_id: str) -> list[dict]:
    db = _get_db()
    if db is None:
        return []
    rid = _parse_rid(restaurant_id)
    items = await db["menuitems"].find(
        {"restaurantId": rid, "isAvailable": {"$ne": False}}, {"name": 1, "price": 1}).to_list(length=2000)
    try:
        cost_map = await _get_recipe_costs(restaurant_id)
    except Exception:
        cost_map = {}
    since = datetime.now(timezone.utc) - timedelta(days=14)
    vel_rows = await db["orders"].aggregate([
        {"$match": {"restaurantId": rid, "createdAt": {"$gte": since}}},
        {"$unwind": "$items"},
        {"$group": {"_id": "$items.menuItemId", "n": {"$sum": 1}}},
    ]).to_list(length=5000)
    vel = {str(r["_id"]): r["n"] for r in vel_rows if r.get("_id") is not None}
    out = []
    for it in items:
        iid = str(it["_id"])
        price = it.get("price", 0) or 0
        cost = cost_map.get(iid, 0) or 0
        out.append({"id": iid, "name": it.get("name", "?"), "price": price,
                    "margin": max(0.0, price - cost), "velocity": vel.get(iid, 0)})
    return out


async def _upsell_signals(restaurant_id: str) -> list[dict]:
    cands = await _upsell_candidates(restaurant_id)
    if not cands:
        return []
    stats = await get_upsell_stats(restaurant_id)
    best = _score_upsell(cands, stats)
    if not best:
        return []
    return [{
        "id": f"upsell:{best['id']}",
        "type": "upsell",
        "severity": "momentum",
        "roles": ["floor"],
        "urgency": 0.65,
        "message": f"💰 {best['name']} becho — {best['reason']}.",
        "sub": f"₹{round(best['price'])} · aaj push karo",
        "action": {"label": f"Suggest {best['name']}", "tool": None, "params": {"item_id": best["id"]}},
    }]
```
(`action.tool` is `None` — the upsell is a coaching prompt for the staff, not a one-tap write. `params.item_id` lets the client call the log endpoint when shown.)

- [ ] **Step 4: Run to verify pass** → passed.

- [ ] **Step 5: Commit** (`feat(upsell): candidates fetch (margin+velocity) + upsell signal builder`)

---

### Task 4: Wire upsell into `compute_floor_signals` + the log route

**Files:** Modify `sling-agentic-module/src/orchestrator/floor_signals.py`, `sling-agentic-module/src/routes/floor.py`, `server/src/services/brainClient.js`; extend `tests/test_floor_signals.py`, `tests/test_floor_route.py`.

**Interfaces — Consumes:** `_upsell_signals` (T3), `log_upsell` (T1). Adds the upsell to the engine (async gatherer, fault-tolerant) + `POST /brain/floor/upsell/log`.

- [ ] **Step 1: Write the failing tests**
```python
# tests/test_floor_signals.py — append
def test_compute_includes_upsell():
    live = {"mode": "normal", "openSpots": 1, "hourOrders": 4, "alerts": []}
    ups = [{"id": "upsell:i1", "type": "upsell", "severity": "momentum", "roles": ["floor"],
            "urgency": 0.65, "message": "💰 Pancake becho", "sub": "", "action": None}]
    async def go():
        with patch.object(F, "compute_live_state", new=AsyncMock(return_value=live)), \
             patch.object(F, "get_external_context", new=AsyncMock(return_value={})), \
             patch.object(F, "get_profile", new=AsyncMock(return_value=None)), \
             patch.object(F, "_upsell_signals", new=AsyncMock(return_value=ups)):
            return await F.compute_floor_signals("r1", "floor")
    out = asyncio.run(go())
    assert any(s["type"] == "upsell" for s in out["signals"])
```
```python
# tests/test_floor_route.py — append
from unittest.mock import AsyncMock as _AM
def test_upsell_log_route(client):
    with patch("src.routes.floor.log_upsell", new=_AM()) as lg:
        resp = client.post("/brain/floor/upsell/log", json={"restaurant_id": "r1", "item_id": "i1", "item_name": "Pancake"})
    assert resp.status_code == 200 and resp.json()["ok"] is True
    lg.assert_awaited_once()
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement**
- `floor_signals.py`: add `from src.orchestrator.upsell_learning import log_upsell` (for the route import chain is fine) — actually `log_upsell` is imported by the route, not here. In `compute_floor_signals`, add an upsell gatherer to the async builders (it's async, so run it separately, fault-tolerant):
```python
    try:
        signals.extend(await _upsell_signals(restaurant_id))
    except Exception as e:
        log.warning("floor_upsell_failed", error=str(e))
```
(place after the `_rush_prep_signals` block, before `_rank_and_cap`.)
- `routes/floor.py`: add
```python
from src.orchestrator.upsell_learning import log_upsell

class UpsellLogRequest(BaseModel):
    restaurant_id: str = Field(...)
    item_id: str = Field(...)
    item_name: str = Field("")

@router.post("/brain/floor/upsell/log")
async def upsell_log_route(req: UpsellLogRequest) -> dict:
    await log_upsell(req.restaurant_id, req.item_id, req.item_name)
    return {"ok": True}
```
- `brainClient.js`: next to `floorSignals`, add
```js
logUpsell: (restaurantId, itemId, itemName = '') => post('/brain/floor/upsell/log', { restaurant_id: restaurantId, item_id: itemId, item_name: itemName }),
```

- [ ] **Step 4: Run to verify pass** — `... -m pytest tests/test_floor_signals.py tests/test_floor_route.py tests/test_upsell_learning.py -q`; `node --check server/src/services/brainClient.js`.

- [ ] **Step 5: Commit** (`feat(floor): wire upsell into compute_floor_signals + POST /brain/floor/upsell/log`)

---

## Final verification
```bash
cd sling-agentic-module && /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_upsell_learning.py tests/test_floor_signals.py tests/test_floor_route.py tests/test_external_context.py -q
cd ../server && node --check src/services/brainClient.js
```
**Manual (read-only):** `_upsell_candidates(SipKush)` returns real items with margin (via `_get_recipe_costs`) + velocity; `_score_upsell` picks a slow, high-margin one; the upsell signal reads "💰 X becho — slow item · margin high."

## Notes / deferred
- **Reconcile cron** — a nightly `reconcile_upsells(rid)` per active restaurant (Node cron, like the profile cron) closes the loop; add when wiring the bubble client.
- **4th factor (pairs / co-occurrence)** — needs a co-occurrence cron/collection (doesn't exist) — a separate slice; scoring already leaves room (`_score_upsell` weights sum < 1 headroom).
- **Coach signals** (staff_streak, missed_upsell) — Plan 4, reading the `upsell_suggestions` log.
- **Cart-contextual upsell** ("iske saath X") — needs the client-passed cart; the ambient "push X today" ships first.
