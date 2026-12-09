# Sling Phase 3D — Predictive (forecast → pre-drafted actions)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Sling stops waiting for problems and *predicts* them — a **depletion clock** ("Milk ~1.5 din mein khatam — abhi order karo," *before* it runs out, with a pre-drafted reorder) and a **tomorrow-demand heads-up** ("Kal Saturday busy — prep + staff ready"). Both surface as Advisor items, so they ride the existing dashboard card + WhatsApp brief for free.

**Architecture:** Two new predictive gatherers in a focused `advisor_predictive.py`, added to `compute_advisor`'s `asyncio.gather`. Depletion = a `stocklogs` drain aggregation → `days_left = currentStock / avg_daily_drain` (pure item-build). Demand = the existing `revenue_forecast` orchestrator (day-of-week). Deterministic, fault-tolerant.

**Tech Stack:** Python 3 (brain) · MongoDB · `pytest`.

**Context:** Extends the Advisor (`compute_advisor` in `src/orchestrator/advisor.py`, Phase 3A/3B) — new gatherers return the same AdvisorItem shape and are ranked/surfaced by the existing machinery. Reuses `revenue_forecast.get_revenue_forecast` (day-of-week forecast already in the brain).

## Why build depletion new but reuse forecast
There is **no depletion-ETA anywhere** in the codebase (verified) — no field, no function. So the depletion clock derives the drain rate fresh from `stocklogs` (the same pattern `par_suggester`/`expected_stock` use internally). Conversely, **day-of-week demand forecasting already exists** (`revenue_forecast.get_revenue_forecast(rid, days=N)`), and the profile has **no** day-of-week signal — so tomorrow-demand calls that orchestrator rather than re-deriving.

## Global Constraints
- **Predictive, not reactive:** the depletion item fires only for ingredients that **still have stock (`currentStock > 0`) but will run out within `LEAD_DAYS = 2`**. An already-empty ingredient (`≤ 0`) is the *reactive* low-stock item (Plan 1's `_low_stock_items`) — do NOT duplicate it here.
- **Deterministic, no LLM.** Pure item-build over fetched docs; the forecast orchestrator is called as-is.
- **Fault-tolerant:** each gatherer is wrapped by the existing `_gather(...)` in `compute_advisor`, so a failure yields `[]` and never sinks the Advisor.
- **AdvisorItem shape (exact):** `{id, category, title (Hinglish), impact_inr, urgency (0..1), confidence (0..1), action: {label, tool, params} | None}`.
- **One-tap reorder** reuses the Phase-2 write tool `tool_add_ingredient_stock` with params `{restaurant_id, ingredient_id, quantity, ingredient_name, unit}` (the confirm path forces the authed tenant id — Phase-3A hardening).
- **Collections:** `ingredients` (fields `_id, name, currentStock, unit, minimumStock`), `stocklogs` (`ingredientId, type ∈ {consumption,waste,...}, quantity` signed, `createdAt`). Reuse `_get_db`/`_parse_rid`.

## File Structure
- Create `sling-agentic-module/src/orchestrator/advisor_predictive.py` — depletion + demand gatherers.
- Modify `sling-agentic-module/src/orchestrator/advisor.py` — add both gatherers to `compute_advisor`.
- Tests: `sling-agentic-module/tests/test_advisor_predictive.py`; extend `tests/test_advisor.py`.

Test runner: `cd sling-agentic-module && /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <file> -q`

---

### Task 1: Depletion clock — pure item build

**Files:** Create `sling-agentic-module/src/orchestrator/advisor_predictive.py`; Test `tests/test_advisor_predictive.py`.

**Interfaces — Produces:** `days_left(current_stock, avg_daily_drain) -> float | None`; `_build_depletion(restaurant_id, ingredients, drain_by_id, lead_days=2) -> list[dict]` (AdvisorItems for ingredients still stocked but running out within `lead_days`).

- [ ] **Step 1: Write the failing test**
```python
# tests/test_advisor_predictive.py
from src.orchestrator.advisor_predictive import days_left, _build_depletion

def test_days_left():
    assert days_left(10, 5) == 2.0
    assert days_left(10, 0) is None      # no drain → unknown
    assert days_left(10, None) is None

def test_build_depletion_flags_soon_to_deplete_only():
    ingredients = [
        {"_id": "i1", "name": "Milk", "currentStock": 3, "unit": "litre"},   # drain 2/day → 1.5 days → FLAG
        {"_id": "i2", "name": "Rice", "currentStock": 50, "unit": "kg"},     # drain 2/day → 25 days → no
        {"_id": "i3", "name": "Paneer", "currentStock": 0, "unit": "kg"},    # already empty → reactive, skip
        {"_id": "i4", "name": "Salt", "currentStock": 5, "unit": "kg"},      # no drain data → skip
    ]
    drain = {"i1": 2.0, "i2": 2.0, "i3": 1.0}
    items = _build_depletion("r1", ingredients, drain, lead_days=2)
    assert len(items) == 1
    it = items[0]
    assert it["id"] == "depletion:i1" and it["category"] == "depletion"
    assert "Milk" in it["title"]
    assert it["action"]["tool"] == "tool_add_ingredient_stock"
    assert it["action"]["params"]["ingredient_id"] == "i1"
    assert it["action"]["params"]["quantity"] > 0        # ~a week of drain

def test_build_depletion_today_is_urgent():
    items = _build_depletion("r1", [{"_id": "i1", "name": "Milk", "currentStock": 1, "unit": "litre"}],
                             {"i1": 4.0}, lead_days=2)   # 0.25 days → today
    assert items[0]["urgency"] >= 0.9 and "aaj" in items[0]["title"].lower()
```

- [ ] **Step 2: Run to verify fail** → FAIL (module missing).

- [ ] **Step 3: Implement**
```python
# src/orchestrator/advisor_predictive.py
"""Predictive Advisor gatherers (Phase 3D) — forecast problems before they happen.

- Depletion clock: which ingredients (still stocked) will run out within LEAD_DAYS, from the
  stocklogs drain rate → a pre-drafted reorder.
- Tomorrow demand: a heads-up when the day-of-week forecast says tomorrow is notably busy.

Both return standard AdvisorItems and are wired into compute_advisor's gather list.
"""

from datetime import datetime, timedelta, timezone

import structlog

from src.orchestrator.revenue_forecast import get_revenue_forecast
from src.tools.owner_tools import _get_db, _parse_rid

log = structlog.get_logger()

LEAD_DAYS = 2      # warn when an ingredient will run out within this many days
DRAIN_WINDOW_DAYS = 28


def days_left(current_stock, avg_daily_drain):
    if not avg_daily_drain or avg_daily_drain <= 0:
        return None
    return current_stock / avg_daily_drain


def _build_depletion(restaurant_id, ingredients, drain_by_id, lead_days=LEAD_DAYS):
    items = []
    for ing in ingredients:
        ing_id = str(ing.get("_id") or ing.get("id") or "")
        cur = ing.get("currentStock", 0) or 0
        if cur <= 0:
            continue   # already empty → reactive low-stock item, not predictive
        dl = days_left(cur, drain_by_id.get(ing_id))
        if dl is None or dl > lead_days:
            continue
        name, unit = ing.get("name", "?"), ing.get("unit", "")
        reorder = round(drain_by_id[ing_id] * 7, 2)   # ~a week of runway
        when = "aaj" if dl < 1 else f"~{round(dl, 1)} din mein"
        items.append({
            "id": f"depletion:{ing_id}",
            "category": "depletion",
            "title": f"📉 {name} {when} khatam ho jayega — abhi order karo",
            "impact_inr": 300,
            "urgency": 0.9 if dl < 1 else 0.6,
            "confidence": 0.7,
            "action": {
                "label": f"Reorder {reorder} {unit} {name}",
                "tool": "tool_add_ingredient_stock",
                "params": {"restaurant_id": restaurant_id, "ingredient_id": ing_id,
                           "quantity": reorder, "ingredient_name": name, "unit": unit},
            },
        })
    return items
```

- [ ] **Step 4: Run to verify pass** → passed.

- [ ] **Step 5: Commit**
```bash
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain add sling-agentic-module/src/orchestrator/advisor_predictive.py sling-agentic-module/tests/test_advisor_predictive.py
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain commit -m "feat(advisor): depletion-clock item build (pure) — predict run-out before it happens"
```

---

### Task 2: Depletion fetch + gatherer (drain from stocklogs)

**Files:** Modify `sling-agentic-module/src/orchestrator/advisor_predictive.py`; extend `tests/test_advisor_predictive.py`.

**Interfaces — Produces:** `async def _fetch_depletion(restaurant_id, now) -> {"ingredients": [...], "drain_by_id": {ingId: float}}`; `async def depletion_items(restaurant_id) -> list[dict]` (the gatherer).

- [ ] **Step 1: Write the failing test** (patch `_fetch_depletion`)
```python
# tests/test_advisor_predictive.py — append
import asyncio
from unittest.mock import patch, AsyncMock
from src.orchestrator import advisor_predictive as AP

def test_depletion_items_gatherer():
    fetch = {"ingredients": [{"_id": "i1", "name": "Milk", "currentStock": 3, "unit": "litre"}],
             "drain_by_id": {"i1": 2.0}}
    async def go():
        with patch.object(AP, "_fetch_depletion", new=AsyncMock(return_value=fetch)):
            return await AP.depletion_items("r1")
    items = asyncio.run(go())
    assert len(items) == 1 and items[0]["category"] == "depletion"
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement** — append. **Confirm the drain aggregation before writing:** `stocklogs` docs have `ingredientId`, `type ∈ {consumption,waste,...}`, signed `quantity`, `createdAt` (verified in `server/src/models/StockLog.js`).
```python
async def _fetch_depletion(restaurant_id, now):
    db = _get_db()
    if db is None:
        return {"ingredients": [], "drain_by_id": {}}
    rid = _parse_rid(restaurant_id)
    ingredients = await db["ingredients"].find(
        {"restaurantId": rid},
        {"name": 1, "currentStock": 1, "unit": 1, "minimumStock": 1}).to_list(length=3000)
    since = now - timedelta(days=DRAIN_WINDOW_DAYS)
    drain_by_id = {}
    try:
        cursor = db["stocklogs"].aggregate([
            {"$match": {"restaurantId": rid, "createdAt": {"$gte": since},
                        "type": {"$in": ["consumption", "waste"]}}},
            {"$group": {"_id": "$ingredientId", "total": {"$sum": {"$abs": "$quantity"}}}},
        ])
        async for row in cursor:
            if row.get("_id") is not None:
                drain_by_id[str(row["_id"])] = row["total"] / float(DRAIN_WINDOW_DAYS)
    except Exception as e:
        log.warning("depletion_drain_agg_failed", error=str(e)[:120])
    return {"ingredients": ingredients, "drain_by_id": drain_by_id}


async def depletion_items(restaurant_id):
    now = datetime.now(timezone.utc)
    data = await _fetch_depletion(restaurant_id, now)
    return _build_depletion(restaurant_id, data["ingredients"], data["drain_by_id"])
```

- [ ] **Step 4: Run to verify pass** → passed.

- [ ] **Step 5: Commit** (`feat(advisor): depletion fetch + gatherer (28d stocklogs drain rate)`)

---

### Task 3: Tomorrow-demand heads-up gatherer

**Files:** Modify `sling-agentic-module/src/orchestrator/advisor_predictive.py`; extend `tests/test_advisor_predictive.py`.

**Interfaces — Consumes:** `get_revenue_forecast(restaurant_id, days=N)` → `{"forecast": [{date, day, predicted_revenue, predicted_orders, confidence}], ...}`. **Produces:** `async def demand_forecast_items(restaurant_id, now=None) -> list[dict]` — a single heads-up item when tomorrow is notably busier than the window average.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_advisor_predictive.py — append
from datetime import date

def _fc(rows):
    return {"forecast": rows}

def test_demand_item_when_tomorrow_notably_busy():
    now = datetime(2026, 7, 9, 12, 0, tzinfo=timezone.utc)   # tomorrow = 2026-07-10
    rows = [{"date": "2026-07-09", "day": "Thu", "predicted_revenue": 5000, "confidence": "high"},
            {"date": "2026-07-10", "day": "Fri", "predicted_revenue": 9000, "confidence": "high"},
            {"date": "2026-07-11", "day": "Sat", "predicted_revenue": 4000, "confidence": "high"}]
    async def go():
        with patch.object(AP, "get_revenue_forecast", new=AsyncMock(return_value=_fc(rows))):
            return await AP.demand_forecast_items("r1", now=now)
    items = asyncio.run(go())
    assert len(items) == 1
    assert items[0]["category"] == "forecast" and "Fri" in items[0]["title"]
    assert items[0]["action"] is None                       # heads-up, no one-tap action

def test_demand_item_silent_when_tomorrow_normal():
    now = datetime(2026, 7, 9, 12, 0, tzinfo=timezone.utc)
    rows = [{"date": "2026-07-09", "day": "Thu", "predicted_revenue": 5000, "confidence": "high"},
            {"date": "2026-07-10", "day": "Fri", "predicted_revenue": 5200, "confidence": "high"}]
    async def go():
        with patch.object(AP, "get_revenue_forecast", new=AsyncMock(return_value=_fc(rows))):
            return await AP.demand_forecast_items("r1", now=now)
    assert asyncio.run(go()) == []                           # not notably busier → silent

def test_demand_item_silent_without_tomorrow_row():
    now = datetime(2026, 7, 9, 12, 0, tzinfo=timezone.utc)
    async def go():
        with patch.object(AP, "get_revenue_forecast", new=AsyncMock(return_value=_fc([]))):
            return await AP.demand_forecast_items("r1", now=now)
    assert asyncio.run(go()) == []
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement** — append:
```python
BUSY_RATIO = 1.2   # tomorrow must beat the window average by this much to be worth flagging


async def demand_forecast_items(restaurant_id, now=None):
    now = now or datetime.now(timezone.utc)
    fc = await get_revenue_forecast(restaurant_id, days=3)
    forecast = (fc or {}).get("forecast", []) if fc else []
    if not forecast:
        return []
    tomorrow_str = (now.date() + timedelta(days=1)).isoformat()
    tmr = next((f for f in forecast if f.get("date") == tomorrow_str), None)
    if not tmr:
        return []
    preds = [f.get("predicted_revenue", 0) or 0 for f in forecast]
    avg = sum(preds) / len(preds) if preds else 0
    pr = tmr.get("predicted_revenue", 0) or 0
    if avg <= 0 or pr < avg * BUSY_RATIO:
        return []
    pct = round((pr / avg - 1) * 100)
    return [{
        "id": f"forecast:{tmr.get('date')}",
        "category": "forecast",
        "title": (f"📈 Kal ({tmr.get('day')}) busy rahega — ~₹{round(pr)} predicted "
                  f"(+{pct}% avg se). Prep aur staff ready rakho."),
        "impact_inr": pr,
        "urgency": 0.5,
        "confidence": 0.6 if tmr.get("confidence") == "high" else 0.4,
        "action": None,
    }]
```

- [ ] **Step 4: Run to verify pass** → passed.

- [ ] **Step 5: Commit** (`feat(advisor): tomorrow-demand heads-up gatherer (reuses revenue_forecast)`)

---

### Task 4: Wire both into `compute_advisor`

**Files:** Modify `sling-agentic-module/src/orchestrator/advisor.py`; extend `tests/test_advisor.py`.

**Interfaces — Consumes:** `depletion_items`, `demand_forecast_items` (T2–3). Added to `compute_advisor`'s `asyncio.gather` alongside the existing gatherers.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_advisor.py — append
from unittest.mock import patch as _p3, AsyncMock as _AM3

def test_compute_advisor_includes_predictive_gatherers():
    dep = [{"id":"depletion:i1","category":"depletion","impact_inr":300,"urgency":0.9,"confidence":0.7,"title":"Milk aaj khatam","action":None}]
    async def go():
        with _p3.object(adv, "_low_stock_items", new=_AM3(return_value=[])), \
             _p3.object(adv, "_unpaid_item", new=_AM3(return_value=[])), \
             _p3.object(adv, "_dead_hour_items", new=_AM3(return_value=[])), \
             _p3.object(adv, "_menu_dog_items", new=_AM3(return_value=[])), \
             _p3.object(adv, "depletion_items", new=_AM3(return_value=dep)), \
             _p3.object(adv, "demand_forecast_items", new=_AM3(return_value=[])), \
             _p3.object(adv, "review_and_record", new=_AM3(return_value={"acknowledgments": []})), \
             _p3.object(adv, "get_profile", new=_AM3(return_value=None)):
            return await adv.compute_advisor("r1")
    out = asyncio.run(go())
    assert any(i["category"] == "depletion" for i in out["items"])

def test_compute_advisor_survives_predictive_failure():
    async def boom(*a, **k):
        raise RuntimeError("forecast down")
    async def go():
        with _p3.object(adv, "_low_stock_items", new=_AM3(return_value=[{"id":"stock:i1","category":"stock","impact_inr":400,"urgency":1.0,"confidence":0.9,"title":"t","action":None}])), \
             _p3.object(adv, "_unpaid_item", new=_AM3(return_value=[])), \
             _p3.object(adv, "_dead_hour_items", new=_AM3(return_value=[])), \
             _p3.object(adv, "_menu_dog_items", new=_AM3(return_value=[])), \
             _p3.object(adv, "depletion_items", new=_AM3(side_effect=boom)), \
             _p3.object(adv, "demand_forecast_items", new=_AM3(side_effect=boom)), \
             _p3.object(adv, "review_and_record", new=_AM3(return_value={"acknowledgments": []})), \
             _p3.object(adv, "get_profile", new=_AM3(return_value=None)):
            return await adv.compute_advisor("r1")
    out = asyncio.run(go())
    assert out["items"] and out["items"][0]["category"] == "stock"   # list survives a predictive failure
```

- [ ] **Step 2: Run to verify fail** → FAIL (`depletion_items` not imported into `advisor`).

- [ ] **Step 3: Implement** — in `advisor.py`, add `from src.orchestrator.advisor_predictive import depletion_items, demand_forecast_items` and add two lines to the `asyncio.gather(...)` in `compute_advisor`:
```python
    results = await asyncio.gather(
        _gather(_low_stock_items(restaurant_id)),
        _gather(_unpaid_item(restaurant_id)),
        _gather(_dead_hour_items(restaurant_id)),
        _gather(_menu_dog_items(restaurant_id)),
        _gather(depletion_items(restaurant_id)),
        _gather(demand_forecast_items(restaurant_id)),
    )
```
(The existing `_gather` wrapper already catches per-gatherer exceptions → `[]`, so a predictive failure never sinks the list.)

- [ ] **Step 4: Run to verify pass** → all pass. Also run `tests/test_advisor_predictive.py` + `tests/test_advisor_route.py`.

- [ ] **Step 5: Commit** (`feat(advisor): wire depletion + demand-forecast gatherers into compute_advisor`)

---

## Final verification
```bash
cd sling-agentic-module && /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_advisor_predictive.py tests/test_advisor.py tests/test_advisor_route.py -q
```
**Manual (read-only, real data):** run `depletion_items` / `demand_forecast_items` for a real restaurant → ingredients with a real drain rate and < 2 days of runway surface as "abhi order karo" items with a pre-drafted reorder; a notably-busy forecasted tomorrow surfaces a heads-up. Both now appear in the dashboard card + WhatsApp brief automatically (they're Advisor items).

## Notes / deferred
- **Slow-day offer prediction** — `dead_hour.py` already has a full detect→generate→create pipeline; folding predictive slow-day offers in is a follow-on (decide reuse vs the cheap `_dead_hour_items`).
- **Festival/weather demand** — needs an external signal (like the Growth surface's trend feed); deferred.
- **Sharper depletion** — the flat `impact_inr=300` proxy can become recipe-linked affected-dish revenue later.
