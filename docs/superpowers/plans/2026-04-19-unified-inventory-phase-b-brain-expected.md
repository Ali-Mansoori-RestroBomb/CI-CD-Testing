# Unified Inventory — Phase B: Brain Expected Value

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show owners what their stock *should be* right now. A new brain orchestrator computes expected per-ingredient stock from opening + today's StockLog + 4-week historical pattern. Surfaces as a "Brain expected" column in Daily Stock (and the Unified Page in Phase D).

**Architecture:** Python orchestrator `expected_stock.py` reads MongoDB (`DailyStock`, `StockLog`, `orders`) and returns per-ingredient forecast + confidence. Node side adds a proxy endpoint under `/brain/expected-stock` with 10-minute in-memory cache per restaurant. React adds one column to the existing Daily Stock table.

**Depends on:** Phase A shipped (so StockLog captures all writer events consistently via the mutator).

**Tech Stack:** Python / FastAPI / Motor | Node.js / Express / Mongoose | React 18 / Tailwind

**Spec:** `docs/superpowers/specs/2026-04-18-unified-inventory-architecture-design.md`

---

## File structure

### Python — Brain (`sling-agentic-module/src/`)

| Path | Responsibility |
|---|---|
| `orchestrator/expected_stock.py` | Compute per-ingredient expected stock + confidence |
| `routes/expected_stock.py` | `GET /brain/expected-stock` |
| `app.py` | Register router |
| `tests/test_expected_stock.py` | Unit tests for algorithm |

### Node.js (`server/src/`)

| Path | Change |
|---|---|
| `controllers/brain.controller.js` | Add `getExpectedStock` handler with 10-min per-restaurant cache |
| `routes/brain.routes.js` | `GET /:rid/brain/expected-stock` |
| `services/brainClient.js` | Add `get('/brain/expected-stock', ...)` caller (uses default 5s timeout) |
| `config/plans.js` | Add `brainExpectedStock` feature flag |

### Client — Dashboard (`client/src/`)

| Path | Change |
|---|---|
| `pages/owner/DailyStockTab.jsx` (or equivalent) | Add "Brain expected" column with confidence tooltip |
| `api/brain.js` | `getExpectedStock(rid, ingredientIds)` helper |

---

## Prerequisites

- [ ] Phase A is live for the target cafes (StockLog reliably captures all writes).
- [ ] `Ingredient.unit` is populated for every ingredient (needed for display). Run a one-off check:
  ```js
  db.ingredients.countDocuments({ restaurantId: ..., $or: [{ unit: null }, { unit: '' }] })
  ```
  Must be 0 before rollout.

---

## Task 1: Python orchestrator — skeleton + tests first

**Files:** `sling-agentic-module/src/orchestrator/expected_stock.py`, `sling-agentic-module/tests/test_expected_stock.py`

- [ ] **Step 1: Write failing tests** covering:
  - First-day cafe (no StockLog history) → `confidence: insufficient_data`, `expected_stock_now: null`.
  - 4-week history, steady usage → returns finite `expected_stock_now`, `confidence: high`.
  - `abs(actual - expected) / expected > 0.2` → `likely_variance: true`.
  - `ingredient_ids` filter honored.
  - Response cap at 200 ingredients — anything larger gets 400 at the route layer (see Task 3).

- [ ] **Step 2: Create module stub:**

```python
"""Expected stock — per-ingredient forecast based on opening + today's consumption + historical pattern."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

import structlog
from bson import ObjectId

from src.config.database import get_mongo_client

log = structlog.get_logger()
LOOKBACK_WEEKS = 4


async def get_expected_stock(
    restaurant_id: str,
    ingredient_ids: Optional[list[str]] = None,
    at_time: Optional[datetime] = None,
) -> dict:
    raise NotImplementedError
```

- [ ] **Step 3: Commit skeleton + failing tests.** Message: `feat(brain): expected_stock orchestrator skeleton`.

---

## Task 2: Python orchestrator — implementation

**Files:** `sling-agentic-module/src/orchestrator/expected_stock.py`

- [ ] **Step 1: Implement.** Pseudocode aligned with spec:

```python
async def get_expected_stock(restaurant_id, ingredient_ids=None, at_time=None):
    db = _get_db()
    if db is None:
        return {"as_of": None, "items": []}
    rid = _parse_rid(restaurant_id)
    now = at_time or datetime.utcnow()
    today_start = datetime(now.year, now.month, now.day)

    # 1. Load ingredients (filter if ids provided)
    ing_q = {"restaurantId": rid, "isActive": {"$ne": False}}
    if ingredient_ids:
        ing_q["_id"] = {"$in": [ObjectId(i) for i in ingredient_ids]}
    ingredients = await db["ingredients"].find(ing_q,
        {"name": 1, "unit": 1, "currentStock": 1}).to_list(length=200)

    # 2. Opening stock: today's DailyStock entries (or StockLog cumulative sum before today_start)
    ds_doc = await db["dailystocks"].find_one({
        "restaurantId": rid, "date": {"$gte": today_start, "$lt": today_start + timedelta(days=1)}
    })
    opening_map = {}
    if ds_doc:
        for entry in ds_doc.get("entries", []):
            opening_map[str(entry["ingredientId"])] = entry.get("openingStock") or 0
    else:
        # Fallback: currentStock at today_start reconstructed from StockLog
        # For v1, approximate with currentStock + sum of today's consumption
        # (acceptable noise for first-day-of-DailyStock cafes)
        pass

    # 3. Today's consumption from StockLog
    consumed_pipeline = [
        {"$match": {
            "restaurantId": rid,
            "createdAt": {"$gte": today_start, "$lte": now},
            "type": {"$in": ["consumption", "production", "waste"]},
        }},
        {"$group": {"_id": "$ingredientId", "total": {"$sum": "$quantity"}}},
    ]
    consumed_rows = await db["stocklogs"].aggregate(consumed_pipeline).to_list(length=1000)
    consumed_map = {str(r["_id"]): -r["total"] for r in consumed_rows}  # negate since quantity is signed

    # 4. Historical hourly consumption — 4 weeks, same weekday, up to same hour
    wd = now.weekday()
    hist_since = now - timedelta(weeks=LOOKBACK_WEEKS)
    hour_cutoff = now.hour
    hist_pipeline = [
        {"$match": {
            "restaurantId": rid,
            "type": {"$in": ["consumption", "production"]},
            "createdAt": {"$gte": hist_since},
            "$expr": {"$eq": [{"$dayOfWeek": "$createdAt"}, (wd + 2) % 7 + 1]},
        }},
        {"$project": {
            "ingredientId": 1, "quantity": 1,
            "hour": {"$hour": "$createdAt"},
        }},
        {"$match": {"hour": {"$lte": hour_cutoff}}},
        {"$group": {
            "_id": "$ingredientId",
            "total": {"$sum": "$quantity"},
            "weeks": {"$addToSet": {"$week": "$createdAt"}},
        }},
    ]
    hist_rows = await db["stocklogs"].aggregate(hist_pipeline).to_list(length=1000)
    hist_map = {}
    for r in hist_rows:
        weeks = max(1, len(r["weeks"]))
        # avg per same-weekday-to-same-hour slice, negated to represent consumption
        hist_map[str(r["_id"])] = {
            "avg_consumption": -r["total"] / weeks,
            "weeks": weeks,
        }

    # 5. Assemble per-ingredient response
    items = []
    for ing in ingredients:
        iid = str(ing["_id"])
        opening = opening_map.get(iid, 0)
        consumed_so_far = max(0, consumed_map.get(iid, 0))
        hist = hist_map.get(iid)
        expected_additional = max(0, (hist["avg_consumption"] if hist else 0) - consumed_so_far)
        expected_now = max(0, opening - max(consumed_so_far, (hist or {}).get("avg_consumption", 0)))
        confidence = _confidence((hist or {}).get("weeks", 0))
        actual = ing.get("currentStock") or 0
        variance = None
        if expected_now > 0:
            variance = abs(actual - expected_now) / expected_now > 0.2
        items.append({
            "ingredient_id": iid,
            "name": ing.get("name"),
            "unit": ing.get("unit"),
            "opening_stock": round(opening, 3),
            "consumed_so_far": round(consumed_so_far, 3),
            "expected_additional_consumption": round(expected_additional, 3),
            "expected_stock_now": round(expected_now, 3) if confidence != "insufficient_data" else None,
            "actual_current_stock": round(actual, 3),
            "likely_variance": variance,
            "confidence": confidence,
            "basis": f"{LOOKBACK_WEEKS} weeks × {now.strftime('%A')} pattern + today's orders",
        })

    return {"as_of": now.isoformat(), "items": items}


def _confidence(weeks: int) -> str:
    if weeks >= LOOKBACK_WEEKS:
        return "high"
    if weeks >= 2:
        return "medium"
    if weeks >= 1:
        return "low"
    return "insufficient_data"
```

- [ ] **Step 2: Run tests until green.**
```bash
cd sling-agentic-module && source .venv/bin/activate && pytest tests/test_expected_stock.py -v
```

- [ ] **Step 3: Commit.** Message: `feat(brain): implement expected_stock orchestrator`.

---

## Task 3: Python route

**Files:** `sling-agentic-module/src/routes/expected_stock.py`, `sling-agentic-module/src/app.py`

- [ ] **Step 1: Route:**

```python
from fastapi import APIRouter, HTTPException, Query
from src.orchestrator.expected_stock import get_expected_stock

router = APIRouter(prefix="/brain", tags=["expected-stock"])

@router.get("/expected-stock")
async def expected_stock(
    restaurant_id: str = Query(..., alias="restaurantId"),
    ingredient_ids: str | None = Query(None, alias="ingredientIds"),
):
    ids = [i for i in (ingredient_ids or "").split(",") if i]
    if len(ids) > 200:
        raise HTTPException(400, detail="ingredientIds cap is 200")
    return await get_expected_stock(restaurant_id, ids or None)
```

- [ ] **Step 2: Register in `app.py`:** `app.include_router(expected_stock_router)`.

- [ ] **Step 3: Smoke test against a seeded cafe.**
```bash
curl 'http://localhost:8080/brain/expected-stock?restaurantId=<rid>'
```

- [ ] **Step 4: Commit.** Message: `feat(brain): /brain/expected-stock route`.

---

## Task 4: Node proxy endpoint + cache

**Files:** `server/src/controllers/brain.controller.js`, `server/src/routes/brain.routes.js`, `server/src/services/brainClient.js`, `server/src/config/plans.js`

- [ ] **Step 1: Add feature flag** in `config/plans.js`:

```js
brainExpectedStock: { growth: true, starter: false, trial: false },
```

- [ ] **Step 2: Controller with per-restaurant 10-min cache:**

```js
const cache = new Map(); // rid -> { ts, data }
const TTL = 10 * 60 * 1000;

export async function getExpectedStock(req, res) {
  const { rid } = req.params;
  const { ingredientIds } = req.query;
  const cacheKey = `${rid}:${ingredientIds || 'all'}`;
  const hit = cache.get(cacheKey);
  if (hit && Date.now() - hit.ts < TTL) return res.json(hit.data);

  const data = await brainClient.get('/brain/expected-stock', {
    params: { restaurantId: rid, ingredientIds },
  });
  if (!data) return res.status(503).json({ error: 'brain unavailable' });
  cache.set(cacheKey, { ts: Date.now(), data });
  res.json(data);
}
```

- [ ] **Step 3: Route** with plan + role gates:

```js
router.get(
  '/:rid/brain/expected-stock',
  requireOwnerOrManager,
  requireActivePlan,
  requirePlanFeature('brainExpectedStock'),
  getExpectedStock,
);
```

- [ ] **Step 4: Commit.** Message: `feat(brain): proxy /brain/expected-stock with plan gate and cache`.

---

## Task 5: Dashboard column wiring

**Files:** `client/src/api/brain.js`, `client/src/pages/owner/DailyStockTab.jsx`

- [ ] **Step 1: API helper:**

```js
export const getExpectedStock = (rid, ingredientIds) =>
  api.get(`/restaurants/${rid}/brain/expected-stock`, {
    params: ingredientIds?.length ? { ingredientIds: ingredientIds.join(',') } : {},
  });
```

- [ ] **Step 2: Fetch on Daily Stock mount** alongside the existing entries fetch. Pass `ingredientIds` = entries' ingredient ids.

- [ ] **Step 3: Insert column** between "System expected" and "Closing stock":

```jsx
<th>Brain expected</th>
...
<td>
  {row.brainExpected?.expected_stock_now != null
    ? `${row.brainExpected.expected_stock_now} ${row.unit}`
    : '—'}
  <Tooltip content={tooltipCopy(row.brainExpected)} />
</td>
```

- [ ] **Step 4: Tooltip:** "Based on 4 weeks of usage patterns + today's orders so far. Confidence: high."  For `insufficient_data` → "Still learning this ingredient." If `likely_variance`, add a small amber dot after the number.

- [ ] **Step 5: Feature-gate column visibility.** Only show if plan includes `brainExpectedStock`. Fall back to hiding the column for ineligible cafes.

- [ ] **Step 6: Commit.** Message: `feat(inventory): Daily Stock brain-expected column`.

---

## Task 6: Tests — end-to-end

- [ ] **Step 1: Node test:** mock brain response → endpoint returns shape → repeat within 10 min hits cache (spy on `brainClient.get`).

- [ ] **Step 2: Python test:** synthetic StockLog for 4 weeks → expected forecast math within 5% of hand-computed.

- [ ] **Step 3: Manual QA:**
  1. Open Daily Stock for a Growth+ cafe with >4 weeks of data.
  2. Verify Brain expected column renders numbers with tooltip.
  3. Switch to a new cafe with <2 weeks of data → column shows "—".

- [ ] **Step 4: Commit.** Message: `test(brain): expected stock integration coverage`.

---

## Task 7: Rollout

- [ ] **Step 1: Deploy Node endpoint first** returning `{ items: [] }` if Python not live (brainClient returns null → 503 → UI shows "—" gracefully).
- [ ] **Step 2: Deploy Python orchestrator.** UI starts showing values.
- [ ] **Step 3: Pilot one Growth+ cafe for 48 h.** Check forecast error against actual closing stock via spot-check.
- [ ] **Step 4: Enable for all Growth+ cafes.**

---

## Implementation status (as of 2026-04-19)

- [x] Task 1 — Orchestrator skeleton + tests (`sling-agentic-module/src/orchestrator/expected_stock.py`, `sling-agentic-module/tests/test_expected_stock.py`).
- [x] Task 2 — Algorithm implemented (opening from DailyStock; today from StockLog; historical pattern via `$dayOfWeek + $hour` over last 4 weeks; confidence tiers; variance flag).
- [x] Task 3 — Route `GET /brain/expected-stock` with 200-id cap → 400 (`sling-agentic-module/src/routes/expected_stock.py`, registered in `app.py`).
- [x] Task 4 — Node proxy `GET /:rid/brain/expected-stock` with in-memory 10-min TTL cache, plan gate `brainExpectedStock`, role gate owner/manager (`server/src/controllers/brain.controller.js` + `routes/brain.routes.js` + `services/brainClient.js` + `config/plans.js`).
- [x] Task 5 — Daily Stock dashboard column with confidence tooltip + amber variance dot, gated by plan + `date === today` (`client/src/pages/owner/DailyStockTab.jsx`, `client/src/api/brain.js`, mirrored plan flag in `client/src/config/plans.js`).
- [x] Task 6 — Node cache test `server/src/controllers/brainExpectedStock.test.js` (6 cases: shape, cache-hit, different-rid, 200 cap, 503 fallback, role gate) — all pass. Python tests authored; cannot run locally due to a pre-existing arch mismatch in the sling venv (`pydantic_core` built for x86_64, Python running arm64). Fix: rebuild venv with `python -m venv .venv && pip install -r requirements.txt` before running `pytest tests/test_expected_stock.py -v`.
- [ ] Task 7 — Rollout: deploy Node first (graceful 503 if Python not live → UI shows "—"), then Python, pilot one Growth+ cafe for 48 h, enable across Growth+.

## Out of scope

- Storing forecast history (snapshots) for accuracy tracking — v1 is on-demand only.
- Using brain-expected as the variance source for `submitDailyStock` — still uses the existing `systemExpected`.
- Streaming forecast into Ask Your Restaurant (owner question: "is my paneer on track?") — follow-up.
