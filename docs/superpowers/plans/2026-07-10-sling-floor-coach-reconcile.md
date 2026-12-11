# Sling Floor-Signals — Plan 4: Coach Signals + Reconcile Cron

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Close two loops — the **motivation layer** (staff_streak / missed_upsell coach signals) and the **relearning loop's reconcile cron** that actually resolves suggestions in prod so the upsell keeps learning.

**Architecture:** `upsell_learning.py` gains `get_coach_metrics` (today's hits + last-hour orders/suggestions) + `reconcile_all_due` (reconcile every restaurant with due suggestions in one call). `floor_signals.py` gains `_coach_signals` (streak + missed), wired into `compute_floor_signals`. A brain `POST /brain/floor/upsell/reconcile` + Node hourly cron closes the learning loop.

**Tech Stack:** Python 3 (brain) · Node/Express (cron) · `pytest`, `node --check`.

**Spec:** `docs/superpowers/specs/2026-07-10-sling-floor-signals-design.md`. Builds on Plan 3 (`upsell_learning.py`).

## Global Constraints
- **Coach signals are low-urgency** (motivation, not operations): `staff_streak` urgency 0.3, `missed_upsell` urgency 0.35 — restraint ranks them *below* operational signals, so they only show when there's room in the top-3.
- **staff_streak roles `["floor"]`, severity "good"; missed_upsell roles `["floor"]`, severity "warn".**
- **Deterministic, no LLM.** Hinglish.
- **Reconcile runs hourly** (the outcome window is 30 min); `reconcile_all_due` reconciles every restaurant with due unresolved suggestions in one call (efficient — one cron call, not a per-restaurant loop).
- Reuse `_get_db`/`_parse_rid`, `reconcile_upsells` (Plan 3). "Today" = from UTC midnight (consistent with the rest of the brain's UTC-hour convention).

## File Structure
- Modify `sling-agentic-module/src/orchestrator/upsell_learning.py` — `get_coach_metrics` + `reconcile_all_due`.
- Modify `sling-agentic-module/src/orchestrator/floor_signals.py` — `_coach_signals` + wire.
- Modify `sling-agentic-module/src/routes/floor.py` — reconcile route.
- Modify `server/src/services/brainClient.js` + `server/src/services/cron.service.js` + `server/server.js` — proxy + hourly cron.
- Tests: extend `tests/test_upsell_learning.py`, `tests/test_floor_signals.py`, `tests/test_floor_route.py`.

Test runner: `cd sling-agentic-module && /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <file> -q`

---

### Task 1: `get_coach_metrics` + `reconcile_all_due`

**Files:** Modify `sling-agentic-module/src/orchestrator/upsell_learning.py`; extend `tests/test_upsell_learning.py`.

**Interfaces — Produces:**
- `async def get_coach_metrics(restaurant_id, now=None) -> dict` — `{"hits_today": int, "orders_last_hour": int, "suggestions_last_hour": int}`.
- `async def reconcile_all_due(now=None) -> int` — for every restaurant with an unresolved suggestion past the window, run `reconcile_upsells`; returns total resolved.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_upsell_learning.py — append
def test_get_coach_metrics_counts():
    now = datetime(2026, 7, 10, 15, 0, tzinfo=timezone.utc)
    sug = _coll()
    # suggestions coll count_documents used for hits_today + suggestions_last_hour
    sug.count_documents = AsyncMock(side_effect=[7, 2])   # hits_today=7, suggestions_last_hour=2
    orders = MagicMock(); orders.count_documents = AsyncMock(return_value=9)   # orders_last_hour=9
    db = MagicMock(); db.__getitem__ = MagicMock(return_value=orders)
    async def go():
        with patch.object(UL, "_coll", return_value=sug), patch.object(UL, "_get_db", return_value=db):
            return await UL.get_coach_metrics("r1", now=now)
    m = asyncio.run(go())
    assert m == {"hits_today": 7, "orders_last_hour": 9, "suggestions_last_hour": 2}

def test_reconcile_all_due_iterates_restaurants():
    sug = _coll()
    sug.distinct = AsyncMock(return_value=["r1", "r2"])
    async def go():
        with patch.object(UL, "_coll", return_value=sug), \
             patch.object(UL, "reconcile_upsells", new=AsyncMock(return_value=2)) as rec:
            total = await UL.reconcile_all_due(now=datetime(2026, 7, 10, tzinfo=timezone.utc))
            return total, rec
    total, rec = asyncio.run(go())
    assert total == 4 and rec.await_count == 2      # 2 restaurants × 2 resolved each
```

- [ ] **Step 2: Run to verify fail** — `... -m pytest tests/test_upsell_learning.py -q` → FAIL.

- [ ] **Step 3: Implement** — append to `upsell_learning.py`:
```python
async def get_coach_metrics(restaurant_id, now=None):
    coll = _coll()
    db = _get_db()
    if coll is None or db is None:
        return {"hits_today": 0, "orders_last_hour": 0, "suggestions_last_hour": 0}
    now = now or datetime.now(timezone.utc)
    day_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    hour_ago = now - timedelta(hours=1)
    rid = _parse_rid(restaurant_id)
    try:
        hits_today = await coll.count_documents({"restaurantId": restaurant_id, "resolved": True, "hit": True,
                                                 "suggestedAt": {"$gte": day_start}})
        suggestions_last_hour = await coll.count_documents({"restaurantId": restaurant_id,
                                                            "suggestedAt": {"$gte": hour_ago}})
        orders_last_hour = await db["orders"].count_documents({"restaurantId": rid, "createdAt": {"$gte": hour_ago}})
    except Exception as e:
        log.warning("coach_metrics_failed", error=str(e)[:120])
        return {"hits_today": 0, "orders_last_hour": 0, "suggestions_last_hour": 0}
    return {"hits_today": hits_today, "orders_last_hour": orders_last_hour,
            "suggestions_last_hour": suggestions_last_hour}


async def reconcile_all_due(now=None):
    coll = _coll()
    if coll is None:
        return 0
    now = now or datetime.now(timezone.utc)
    try:
        rids = await coll.distinct("restaurantId", {"resolved": False,
                                                    "suggestedAt": {"$lte": now - timedelta(minutes=OUTCOME_WINDOW_MIN)}})
    except Exception as e:
        log.warning("reconcile_all_failed", error=str(e)[:120])
        return 0
    total = 0
    for rid in rids:
        try:
            total += await reconcile_upsells(rid, now=now)
        except Exception as e:
            log.warning("reconcile_one_failed", rid=str(rid), error=str(e)[:120])
    return total
```

- [ ] **Step 4: Run to verify pass** → passed.

- [ ] **Step 5: Commit**
```bash
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain add sling-agentic-module/src/orchestrator/upsell_learning.py sling-agentic-module/tests/test_upsell_learning.py
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain commit -m "feat(upsell): coach metrics + reconcile_all_due (batch reconcile across restaurants)"
```

---

### Task 2: `_coach_signals` + wire into `compute_floor_signals`

**Files:** Modify `sling-agentic-module/src/orchestrator/floor_signals.py`; extend `tests/test_floor_signals.py`.

**Interfaces — Consumes:** `get_coach_metrics` (T1). **Produces:** `_coach_signals(metrics: dict) -> list[dict]` (staff_streak + missed_upsell), wired into `compute_floor_signals` (fault-tolerant).

- [ ] **Step 1: Write the failing test**
```python
# tests/test_floor_signals.py — append
def test_coach_streak_fires_above_threshold():
    sigs = F._coach_signals({"hits_today": 7, "orders_last_hour": 3, "suggestions_last_hour": 2})
    ss = [s for s in sigs if s["type"] == "staff_streak"]
    assert ss and "7" in ss[0]["message"] and ss[0]["roles"] == ["floor"]

def test_coach_missed_fires_when_orders_no_suggestions():
    sigs = F._coach_signals({"hits_today": 0, "orders_last_hour": 8, "suggestions_last_hour": 0})
    assert any(s["type"] == "missed_upsell" for s in sigs)

def test_coach_silent_when_normal():
    assert F._coach_signals({"hits_today": 1, "orders_last_hour": 2, "suggestions_last_hour": 1}) == []

def test_compute_includes_coach_signals():
    live = {"mode": "normal", "openSpots": 1, "hourOrders": 4, "alerts": []}
    async def go():
        with patch.object(F, "compute_live_state", new=AsyncMock(return_value=live)), \
             patch.object(F, "get_external_context", new=AsyncMock(return_value={})), \
             patch.object(F, "get_profile", new=AsyncMock(return_value=None)), \
             patch.object(F, "_upsell_signals", new=AsyncMock(return_value=[])), \
             patch.object(F, "get_coach_metrics", new=AsyncMock(return_value={"hits_today": 7, "orders_last_hour": 3, "suggestions_last_hour": 2})):
            return await F.compute_floor_signals("r1", "floor")
    out = asyncio.run(go())
    assert any(s["type"] == "staff_streak" for s in out["signals"])
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement** — add the import `from src.orchestrator.upsell_learning import get_coach_metrics` (alongside the existing `get_upsell_stats` import), and append:
```python
STREAK_MIN = 5          # celebrate at/above this many upsells today
MISSED_ORDERS_MIN = 5   # this many orders in the last hour with zero upsells = a nudge


def _coach_signals(metrics: dict) -> list[dict]:
    out = []
    hits = metrics.get("hits_today", 0)
    orders_hr = metrics.get("orders_last_hour", 0)
    sugg_hr = metrics.get("suggestions_last_hour", 0)
    if hits >= STREAK_MIN:
        out.append({
            "id": "staff_streak", "type": "staff_streak", "severity": "good", "roles": ["floor"],
            "urgency": 0.3, "message": f"Aaj {hits} upsell hue — badhiya team! 🔥",
            "sub": "kal se tez chal rahe ho", "action": None,
        })
    if orders_hr >= MISSED_ORDERS_MIN and sugg_hr == 0:
        out.append({
            "id": "missed_upsell", "type": "missed_upsell", "severity": "warn", "roles": ["floor"],
            "urgency": 0.35, "message": f"Pichhle ghante {orders_hr} orders, ek bhi upsell nahi — yaad rakho.",
            "sub": "har order pe ek suggestion", "action": None,
        })
    return out
```
Then in `compute_floor_signals`, after the upsell block, add a fault-tolerant coach block:
```python
    try:
        metrics = await get_coach_metrics(restaurant_id)
        signals.extend(_coach_signals(metrics))
    except Exception as e:
        log.warning("floor_coach_failed", error=str(e))
```

- [ ] **Step 4: Run to verify pass** → passed. Run the full floor suite.

- [ ] **Step 5: Commit** (`feat(floor): staff_streak + missed_upsell coach signals`)

---

### Task 3: Reconcile route + Node proxy + hourly cron

**Files:** Modify `sling-agentic-module/src/routes/floor.py`, `server/src/services/brainClient.js`, `server/src/services/cron.service.js`, `server/server.js`; extend `tests/test_floor_route.py`.

**Interfaces — Consumes:** `reconcile_all_due` (T1). Produces: `POST /brain/floor/upsell/reconcile` → `{resolved: int}`; `brain.reconcileUpsells()`; an hourly cron.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_floor_route.py — append
def test_reconcile_route(client):
    with patch("src.routes.floor.reconcile_all_due", new=_AM(return_value=5)):
        resp = client.post("/brain/floor/upsell/reconcile", json={})
    assert resp.status_code == 200 and resp.json()["resolved"] == 5
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement**
- `routes/floor.py`: add `from src.orchestrator.upsell_learning import reconcile_all_due` and:
```python
@router.post("/brain/floor/upsell/reconcile")
async def upsell_reconcile_route() -> dict:
    resolved = await reconcile_all_due()
    return {"resolved": resolved}
```
- `brainClient.js`: next to `logUpsell`, add
```js
reconcileUpsells: () => post('/brain/floor/upsell/reconcile', {}),
```
- `cron.service.js`: add and export `startUpsellReconcileCron()` (hourly, one call — the endpoint reconciles all restaurants):
```js
export function startUpsellReconcileCron() {
  cron.schedule('0 * * * *', async () => {
    try {
      const res = await brain.reconcileUpsells();
      if (res && res.resolved) console.log('[cron] upsell reconcile resolved', res.resolved);
    } catch (e) {
      console.error('[cron] upsell reconcile failed', e?.message);
    }
  }, { timezone: 'Asia/Kolkata' });
}
```
- `server/server.js`: call `startUpsellReconcileCron()` alongside `startAwarenessProfileCron()` (grep for that invocation and add next to it).

- [ ] **Step 4: Verify** — `... -m pytest tests/test_floor_route.py -q`; `node --check server/src/services/cron.service.js`, `server/src/services/brainClient.js`, `server/server.js`.

- [ ] **Step 5: Commit** (`feat(floor): reconcile route + hourly upsell-reconcile cron (closes the relearning loop)`)

---

## Final verification
```bash
cd sling-agentic-module && /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_upsell_learning.py tests/test_floor_signals.py tests/test_floor_route.py -q
cd ../server && node --check src/services/cron.service.js && node --check src/services/brainClient.js && node --check server.js
```
**Manual:** with today's hits ≥ 5, the floor feed (if there's room in the top-3) shows "Aaj N upsell hue — badhiya!"; the hourly cron resolves due suggestions so `get_upsell_stats` (and the upsell scorer) keep learning.

## Notes
- The floor-signals engine now speaks 8 signal types (forgotten_tab, pace, slow_hour, rush_prep, upsell, staff_streak, missed_upsell). The relearning loop is closed (log → hourly reconcile → stats → scoring).
- Remaining floor follow-ons: co-occurrence (4th upsell factor), cart-contextual upsell, and the **bubble client** that renders `floorSignals`.
