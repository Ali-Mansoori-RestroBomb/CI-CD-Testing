# Unified Inventory — Phase C: Suggested Par

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every ingredient gets a brain-computed `suggestedMinimumStock` value, refreshed nightly. Owner accepts with one tap, copying it into `minimumStock`. Fixes the "par = 0 so inventory alerts never fire" problem that silently breaks Inventory Alerts across the fleet.

**Architecture:** Python orchestrator `par_suggester.py` runs nightly per restaurant (Growth+, staggered by hash). Reads 4 weeks of StockLog, fetches supplier lead time, computes `ceil(avg_daily_usage × lead_time × 1.2)`. Writes back to `Ingredient.suggestedMinimumStock` directly in MongoDB. Node exposes Accept endpoints (one + bulk). UI shows an inline suggestion next to each ingredient's Par field plus a bulk-accept banner.

**Depends on:** Phase A (StockLog reliability). Does **not** depend on Phase B.

**Tech Stack:** Python / FastAPI / Motor / APScheduler | Node.js / Express / Mongoose | React 18 / Tailwind

**Spec:** `docs/superpowers/specs/2026-04-18-unified-inventory-architecture-design.md`

---

## File structure

### Python — Brain (`sling-agentic-module/src/`)

| Path | Responsibility |
|---|---|
| `orchestrator/par_suggester.py` | Compute + write suggestedMinimumStock |
| `services/par_cron.py` | APScheduler wiring for nightly job |
| `app.py` | Start scheduler on startup |
| `tests/test_par_suggester.py` | Algorithm tests |

### Node.js (`server/src/`)

| Path | Change |
|---|---|
| `models/Ingredient.js` | Add `suggestedMinimumStock`, `suggestedMinimumStockAt`, `suggestedMinimumStockBasis` |
| `controllers/inventory.controller.js` | Add `acceptSuggestedPar` + `acceptAllSuggestedPars` |
| `routes/inventory.routes.js` (or wherever) | New endpoints |
| `config/plans.js` | `brainSuggestedPar` feature flag |

### Client (`client/src/`)

| Path | Change |
|---|---|
| `pages/owner/InventoryPage.jsx` (or equivalent) | Inline suggestion row + bulk banner |
| `api/inventory.js` | Accept helpers |

---

## Prerequisites

- [ ] Phase A live (StockLog captures all writer events).
- [ ] `Ingredient.supplierId` populated where suppliers exist. If missing, `leadTimeDays` falls back to 2.
- [ ] Confirm `Supplier` model has `leadTimeDays` (or plan a fallback): grep `leadTimeDays` in `server/src/models/`.

---

## Task 1: Data model — Ingredient fields

**Files:** `server/src/models/Ingredient.js`

- [ ] **Step 1: Add fields** after `minimumStock`:

```js
suggestedMinimumStock: { type: Number, default: null },
suggestedMinimumStockAt: { type: Date, default: null },
suggestedMinimumStockBasis: { type: String, default: null },
```

- [ ] **Step 2: Verify server starts.**
```bash
cd server && npm run dev 2>&1 | head -10
```

- [ ] **Step 3: Commit.** Message: `feat(inventory): add suggested par fields on Ingredient`.

---

## Task 2: Feature flag

**Files:** `server/src/config/plans.js`

- [ ] **Step 1:** Add `brainSuggestedPar: { growth: true, starter: false, trial: false }`.

- [ ] **Step 2: Commit.** Message: `feat(plans): brainSuggestedPar feature flag`.

---

## Task 3: Python orchestrator — skeleton + tests first

**Files:** `sling-agentic-module/src/orchestrator/par_suggester.py`, `sling-agentic-module/tests/test_par_suggester.py`

- [ ] **Step 1: Failing tests** for:
  - 4-week synthetic StockLog with avg 2 kg/day, 2-day lead → suggested ≥ ceil(2 × 2 × 1.2) = 5.
  - Ingredient with <14 days of data → skipped (returns null).
  - Supplier lookup missing → defaults to 2-day lead.
  - Idempotent — running twice in a row produces identical writes (same `suggestedMinimumStockAt` refreshed but `suggestedMinimumStock` identical).

- [ ] **Step 2: Create stub:**

```python
"""Par suggester — nightly computation of Ingredient.suggestedMinimumStock."""
from __future__ import annotations

from datetime import datetime, timedelta
from math import ceil

import structlog
from bson import ObjectId

from src.config.database import get_mongo_client

log = structlog.get_logger()
LOOKBACK_DAYS = 28
SAFETY_PCT = 0.2
DEFAULT_LEAD_TIME_DAYS = 2


async def compute_and_store_par_suggestions(restaurant_id: str) -> dict:
    raise NotImplementedError
```

- [ ] **Step 3: Commit.** Message: `feat(brain): par_suggester orchestrator skeleton`.

---

## Task 4: Python orchestrator — implement

**Files:** `sling-agentic-module/src/orchestrator/par_suggester.py`

- [ ] **Step 1: Implement** core algorithm:

```python
async def compute_and_store_par_suggestions(restaurant_id):
    db = _get_db()
    if db is None:
        return {"updated": 0, "skipped": 0}
    rid = _parse_rid(restaurant_id)
    since = datetime.utcnow() - timedelta(days=LOOKBACK_DAYS)

    # 1. Aggregate consumption by ingredient over lookback
    pipeline = [
        {"$match": {
            "restaurantId": rid,
            "type": {"$in": ["consumption", "production"]},
            "createdAt": {"$gte": since},
        }},
        {"$group": {
            "_id": "$ingredientId",
            "total": {"$sum": "$quantity"},  # negative for consumption
            "days": {"$addToSet": {"$dateToString": {"format": "%Y-%m-%d", "date": "$createdAt"}}},
        }},
    ]
    rows = await db["stocklogs"].aggregate(pipeline).to_list(length=5000)

    # 2. Load ingredients (active) + their suppliers (for lead time)
    ings = await db["ingredients"].find({"restaurantId": rid, "isActive": {"$ne": False}},
        {"name": 1, "supplierId": 1, "unit": 1}).to_list(length=1000)

    supplier_ids = [i["supplierId"] for i in ings if i.get("supplierId")]
    suppliers = {}
    if supplier_ids:
        cur = db["suppliers"].find({"_id": {"$in": supplier_ids}}, {"leadTimeDays": 1})
        async for s in cur:
            suppliers[str(s["_id"])] = s.get("leadTimeDays") or DEFAULT_LEAD_TIME_DAYS

    usage_map = {}
    for r in rows:
        days_with_data = max(1, len(r["days"]))
        daily_avg = abs(r["total"]) / LOOKBACK_DAYS  # spread over full window, not just active days
        usage_map[str(r["_id"])] = {"avg": daily_avg, "days_with_data": days_with_data}

    # 3. Compute + bulk write
    updated = 0
    skipped = 0
    ops = []
    now = datetime.utcnow()
    for ing in ings:
        iid = str(ing["_id"])
        u = usage_map.get(iid)
        if not u or u["days_with_data"] < 14:
            skipped += 1
            continue
        lead = suppliers.get(str(ing.get("supplierId") or ""), DEFAULT_LEAD_TIME_DAYS)
        suggested = ceil(u["avg"] * lead * (1 + SAFETY_PCT))
        basis = f"{round(u['avg'], 2)}/day × {lead}d lead × {int(SAFETY_PCT*100)}% buffer"
        ops.append({
            "updateOne": {
                "filter": {"_id": ing["_id"], "restaurantId": rid},
                "update": {"$set": {
                    "suggestedMinimumStock": suggested,
                    "suggestedMinimumStockAt": now,
                    "suggestedMinimumStockBasis": basis,
                }},
            }
        })
        updated += 1

    if ops:
        # Motor bulk_write expects pymongo UpdateOne objects — translate:
        from pymongo import UpdateOne
        pm_ops = [UpdateOne(o["updateOne"]["filter"], o["updateOne"]["update"]) for o in ops]
        await db["ingredients"].bulk_write(pm_ops)

    return {"updated": updated, "skipped": skipped}
```

- [ ] **Step 2: Run tests until green.**

- [ ] **Step 3: Commit.** Message: `feat(brain): implement par_suggester`.

---

## Task 5: Nightly cron

**Files:** `sling-agentic-module/src/services/par_cron.py`, `sling-agentic-module/src/app.py`

- [ ] **Step 1: APScheduler integration.** If project already has a scheduler, add a job; otherwise install APScheduler + start in FastAPI `startup` event.

```python
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger

from src.config.database import get_mongo_client
from src.orchestrator.par_suggester import compute_and_store_par_suggestions


scheduler = AsyncIOScheduler(timezone="Asia/Kolkata")


async def _run_all():
    db = get_mongo_client().get_default_database()
    cur = db["restaurants"].find(
        {"plan.tier": {"$in": ["growth", "elite"]}, "plan.isActive": True},
        {"_id": 1},
    )
    async for r in cur:
        rid = str(r["_id"])
        # Stagger by hash to spread over 02:00–02:59
        delay_min = hash(rid) % 60
        scheduler.add_job(
            compute_and_store_par_suggestions,
            "date",
            args=[rid],
            run_date=datetime.now() + timedelta(minutes=delay_min),
            id=f"par_{rid}_{datetime.now().date()}",
            replace_existing=True,
        )


def start_par_cron():
    scheduler.add_job(_run_all, CronTrigger(hour=2, minute=0))
    scheduler.start()
```

- [ ] **Step 2: Wire in `app.py`:** `@app.on_event('startup') async def _(): start_par_cron()`.

- [ ] **Step 3: Verify local run** by temporarily changing the cron to every 1 minute and watching MongoDB for updates.

- [ ] **Step 4: Commit.** Message: `feat(brain): nightly cron for par_suggester`.

---

## Task 6: Node Accept endpoints

**Files:** `server/src/controllers/inventory.controller.js`, `server/src/routes/inventory.routes.js`

- [ ] **Step 1: Single-accept:**

```js
export async function acceptSuggestedPar(req, res) {
  const { restaurantId, ingredientId } = req.params;
  const ing = await Ingredient.findOne({ _id: ingredientId, restaurantId }).select('suggestedMinimumStock');
  if (!ing) return res.status(404).json({ error: 'not found' });
  if (ing.suggestedMinimumStock == null)
    return res.status(400).json({ error: 'no suggestion available' });
  await Ingredient.updateOne(
    { _id: ingredientId, restaurantId },
    { $set: { minimumStock: ing.suggestedMinimumStock } },
  );
  getIO()?.to(`restaurant:${restaurantId}:inventory`).emit('inventory:par_accepted', {
    ingredientId,
    minimumStock: ing.suggestedMinimumStock,
  });
  res.json({ success: true });
}
```

- [ ] **Step 2: Bulk-accept:**

```js
export async function acceptAllSuggestedPars(req, res) {
  const { restaurantId } = req.params;
  const { onlyUnset = true } = req.body || {};
  const filter = { restaurantId, suggestedMinimumStock: { $ne: null } };
  if (onlyUnset) filter.$or = [{ minimumStock: 0 }, { minimumStock: null }];
  const ings = await Ingredient.find(filter).select('_id suggestedMinimumStock').lean();
  const ops = ings.map((i) => ({
    updateOne: {
      filter: { _id: i._id, restaurantId },
      update: { $set: { minimumStock: i.suggestedMinimumStock } },
    },
  }));
  if (ops.length) await Ingredient.bulkWrite(ops, { ordered: false });
  res.json({ success: true, updated: ops.length });
}
```

- [ ] **Step 3: Routes** (gated with `requireOwnerOrManager` + `requirePlanFeature('brainSuggestedPar')`):

```js
router.post('/restaurants/:restaurantId/inventory/ingredients/:ingredientId/accept-suggested-par',
  requireOwnerOrManager, requirePlanFeature('brainSuggestedPar'), acceptSuggestedPar);
router.post('/restaurants/:restaurantId/inventory/accept-all-suggested-pars',
  requireOwnerOrManager, requirePlanFeature('brainSuggestedPar'), acceptAllSuggestedPars);
```

- [ ] **Step 4: Commit.** Message: `feat(inventory): accept suggested par endpoints`.

---

## Task 7: UI — inline suggestion + bulk banner

**Files:** `client/src/pages/owner/InventoryPage.jsx`, `client/src/api/inventory.js`

- [ ] **Step 1: API helpers:**

```js
export const acceptSuggestedPar = (rid, iid) =>
  api.post(`/restaurants/${rid}/inventory/ingredients/${iid}/accept-suggested-par`);

export const acceptAllSuggestedPars = (rid, onlyUnset = true) =>
  api.post(`/restaurants/${rid}/inventory/accept-all-suggested-pars`, { onlyUnset });
```

- [ ] **Step 2: Inline row** beside each ingredient's Par cell:

```jsx
{row.suggestedMinimumStock != null && row.suggestedMinimumStock !== row.minimumStock && (
  <div className="mt-1 text-xs text-amber-700">
    Suggested: {row.suggestedMinimumStock} {row.unit}
    <button onClick={() => onAccept(row._id)} className="ml-1 underline">Accept</button>
    <Tooltip content={row.suggestedMinimumStockBasis} />
  </div>
)}
```

- [ ] **Step 3: Bulk banner** at the top of the page — if ≥5 ingredients have unaccepted suggestions:

```jsx
<Banner>
  Brain suggests par levels for {count} ingredients.
  <button onClick={onAcceptAll}>Accept all</button>
  <button onClick={() => setShowReview(true)}>Review</button>
</Banner>
```

- [ ] **Step 4: Gate UI** on plan feature flag — if not Growth+, hide banner and suggestion pills.

- [ ] **Step 5: Commit.** Message: `feat(inventory): suggested-par UX on Inventory page`.

---

## Task 8: Tests

- [ ] **Step 1: Python:** synthetic StockLog → correct math verified to 2 decimals.
- [ ] **Step 2: Python:** ingredient with 10 days of data → `skipped` (null suggestion).
- [ ] **Step 3: Node:** accept endpoint copies value; bulk with `onlyUnset: true` skips ingredients with existing `minimumStock`.
- [ ] **Step 4: Integration:** after accept, Inventory Alerts (existing feature) fires for ingredients now below par.

- [ ] **Step 5: Commit.** Message: `test(brain): par_suggester coverage`.

---

## Task 9: Rollout

- [ ] **Step 1: Ship Node model migration + feature flag.** Safe (default null).
- [ ] **Step 2: Ship Python cron + orchestrator.** Let it populate fields for all Growth+ cafes over 1–3 nights.
- [ ] **Step 3: Ship UI.** Once fields populated, banner appears automatically.
- [ ] **Step 4: Monitor accept rate metric** — if <30% after 14 days, revisit the math (possibly too generous / too conservative buffer).

---

## Out of scope

- Auto-accepting suggestions (always owner-driven).
- Supplier lead-time editor UX — uses default 2 days if supplier missing.
- Seasonality / weekday-split par (flat 28-day avg for v1; may revisit in v1.1).
- Backfilling `suggestedMinimumStock` from pre-Phase-A aggregate data — brain only computes once Phase A has seeded 4 weeks of StockLog.
