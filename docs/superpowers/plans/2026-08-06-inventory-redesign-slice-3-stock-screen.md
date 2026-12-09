# Inventory Redesign — Slice 3 (Stock Screen) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give a v2 outlet a working stock screen — one list of everything held, with Count it · Add stock · Log waste · Produce · Edit details as row actions — so that stock can go *in* as well as out, which is what unblocks the per-outlet cutover.

**Architecture:** A v2 router mounted inside the existing inventory router (so it inherits the password-unlock gate and the `restaurantId` validation already there), behind a `requireInventoryV2` middleware. Every mutation resolves to a single `applyStockChange` call, so the ledger invariant holds by construction and nothing in this slice learns how to write `Ingredient.stock` itself. The client ships one list screen plus a shared sheet shell with five action sheets — phone-first, because counting happens standing in a walk-in with one hand.

**Tech Stack:** Node ≥20, ES modules, Mongoose 8, `node:test` + `mongodb-memory-server` (server); React 18 + Vite + Tailwind, vitest + `@testing-library/react` (client).

**Spec:** `docs/superpowers/specs/2026-08-06-inventory-redesign-design.md` §5.1, §5.2, §5.6, and the `deleteIngredient` / cost-history rows of §6
**Depends on:** Slice 1 (foundation) and Slice 2 (deduction) — both complete, merged to `test` as `d15a1eef`
**Worktree:** `/Users/dashdub/Documents/SaaS/inventory-redesign` · branch `feat/inventory-redesign`

## Global Constraints

- **ES modules** (`"type": "module"`). `import`/`export`, never `require`.
- **No live outlet may change behaviour in this slice.** Every new path is gated on `Restaurant.flags.inventoryV2`, which is `false` on all 49 outlets. Legacy behaviour with the flag off must stay byte-identical.
- **`applyStockChange` from `server/src/services/v2/stockLedger.service.js` is the only permitted writer of `Ingredient.stock`.** No `$set`/`$inc` on `stock` anywhere in this slice, including tests that set up fixtures for a *stock* assertion.
- **The invariant:** `Ingredient.stock === Σ(StockLog.quantity)`. Assert it with `verifyLedgerInvariant(rid)` after every stock-mutating operation in every test.
- **The five ledger `type` names are frozen:** `purchase`, `consumption`, `waste`, `adjustment`, `production`. They are Stock Report column headings.
- **`referenceType` is a validated enum.** The only legal values are `order`, `order_cancel`, `reconcile`, `purchase_order`, `preparation`, `waste_log`, `stock_take`, `manual`, `daily_stock`, `expense`, `expense_void`, `opening_balance`, `migration`. `applyStockChange` validates every row *before* writing, so an invented value is not a mislabelled row — it is a thrown `ValidationError` that loses the operator's entry.
- **User-facing vocabulary does not change.** *All stock · Take today's stock · Restock · Log waste · Ingredients · mixes* — every string on screen already exists in the product. One exception, from spec §5.5: count screens say **"should be"**, never "expected".
- **No emoji anywhere.** Icons are inline `<svg>`. The client has no icon library. Existing inventory tests assert this; keep asserting it.
- **Phone-first.** The list and every sheet must be usable at 360 px wide. Tap targets ≥ 44 px.
- **On this Mac:** prefix every server test command with `MONGOMS_ARCH=arm64` if `mongodb-memory-server` fails with `spawn Unknown system error -88`. Recent runs have not needed it; add it only on failure.
- **Server tests hang under parallelism.** If the suite stalls, re-run the file alone with `--test-concurrency=1` before believing a failure is real.
- **Add commits, never amend. Never push to `origin/main`.**

---

## What this slice closes, and what it leaves open

Slice 2's plan stopped with a hard **STOP** on cutover: precondition 4 was open because nothing on the v2 side could put stock *in*. `IngredientV2.stock` only ever fell, and no screen could correct it.

**This slice closes precondition 4.** After Task 6, a v2 outlet can count, add, waste, produce and create.

**But it does not open the gate on its own.** Three inbound writers stay legacy-only until later slices, and on a v2 outlet each one writes the *legacy* `Ingredient` collection — silently, with no error, diverging the two numbers:

| Inbound writer | Lands in | Status after this slice |
|---|---|---|
| Order deduction / restore, aggregator included | Slice 2 | v2 ✓ |
| Count (stock take) | **Slice 3, Task 2** | v2 ✓ |
| Add stock (restock) | **Slice 3, Task 3** | v2 ✓ |
| Log waste | **Slice 3, Task 4** | v2 ✓ |
| Produce a batch of a mix | **Slice 3, Task 5** | v2 ✓ |
| Create ingredient with an opening balance | Slice 1 + **Slice 3, Task 6** | v2 ✓ |
| **Daily register submit** | Slice 4 | legacy only |
| **Purchase-order receive** | Slice 6 | legacy only |
| **Quick purchase from an Expense** | Slice 6 | legacy only |

Task 7 exists precisely because of the bottom three: it makes each of them **refuse** on a v2 outlet rather than write a number nobody will ever reconcile. A refusal is recoverable; silent divergence is not. This is the same shape as the `resetAllStock` guard Slice 2 added to `menu.controller.js`.

**Producing a mix was missing from the spec's slice table.** §5.2 folds Preparations into the All stock list as mixes, and §3.1 says a mix "gains batch production, costing, par tracking and EOD counting" — but no slice row owns the production action, and legacy has one (`POST /inventory/items/:id/produce`). Without Task 5 a cut-over outlet loses a capability it has today, and every mix becomes a one-way ratchet down. It is parity work, not scope creep.

---

## File structure

**Server — created**

| File | Responsibility |
|---|---|
| `server/src/middleware/requireInventoryV2.js` | One gate: 403 unless `flags.inventoryV2` is set |
| `server/src/routes/v2/stock.routes.js` | The v2 router; mounted inside `inventory.routes.js` |
| `server/src/controllers/v2/stock.controller.js` | Reads — the list read model and per-ingredient history |
| `server/src/controllers/v2/stockActions.controller.js` | Count · Add · Waste · Produce |
| `server/src/controllers/v2/ingredient.controller.js` | Create · Edit details · Soft/hard delete |

**Server — modified**

| File | Change |
|---|---|
| `server/src/models/v2/Ingredient.js` | Add `costHistory[]` (§6 — cost changes stop being silent) |
| `server/src/routes/inventory.routes.js` | Mount the v2 router below the existing `router.use` guards |
| `server/src/controllers/dailyStock.controller.js` | Refuse submit/patch/reopen on a v2 outlet |
| `server/src/controllers/inventory.controller.js` | Refuse `receivePurchaseOrder` and `quickPurchase` on a v2 outlet |

**Client — created**

| File | Responsibility |
|---|---|
| `client/src/api/stockV2.js` | Every v2 stock call, one place |
| `client/src/pages/owner/inventory/v2/AllStockV2.jsx` | The home list |
| `client/src/pages/owner/inventory/v2/SheetShell.jsx` | Overlay, dialog role, Esc, focus — written once |
| `client/src/pages/owner/inventory/v2/StockRowSheet.jsx` | The action menu for a tapped row |
| `client/src/pages/owner/inventory/v2/CountItSheet.jsx` | "should be" + counted figure |
| `client/src/pages/owner/inventory/v2/AddStockSheet.jsx` | Quantity, unit, optional cost |
| `client/src/pages/owner/inventory/v2/LogWasteSheet.jsx` | Quantity, reason, note |
| `client/src/pages/owner/inventory/v2/ProduceSheet.jsx` | Batches, with a consume/produce preview |
| `client/src/pages/owner/inventory/v2/IngredientDetailsSheet.jsx` | Create and edit, one form |
| `client/src/components/inventory/InventoryV2Gate.jsx` | Plan feature + `inventoryV2` → v2 or legacy |

**Client — modified**

| File | Change |
|---|---|
| `client/src/App.jsx` | Wrap inventory routes in the gate; `/inventory/stock` picks v2 or legacy |

Legacy screens are **not deleted**. `AllStock.jsx`, `StockTakeToday.jsx`, `Restock.jsx` and `LogWaste.jsx` keep serving every flag-off outlet until Slice 7 retires them.

---

## Shared API contract

Every task below assumes these shapes. Base path: `/api/v1/restaurants/:restaurantId/inventory/v2`.

**List row** — returned by `GET /stock`:

```js
{
  _id: '65f…', name: 'Paneer', unit: 'kg', kind: 'bought', isPackaging: false,
  stock: 4.2, par: 5, cost: 320, location: 'walk-in',
  countCadence: 'daily', yieldPercent: 100,
  status: 'low',        // 'out' | 'low' | 'ok'
  value: 1344,          // stock × cost, rounded to 2dp
}
```

**List response:**

```js
{
  rows: [ …listRow ],
  summary: { total: 187, outCount: 3, lowCount: 8, valueOnShelf: 48210.5 },
}
```

**Every mutation** (`count`, `add`, `waste`) returns the same triple, so the client renders one confirmation:

```js
{ was: 4.2, now: 6.2, delta: 2, unit: 'kg' }
```

| Action | ledger `type` | `referenceType` |
|---|---|---|
| Count it | `adjustment` | `stock_take` |
| Add stock | `purchase` | `manual` |
| Log waste | `waste` | `waste_log` |
| Produce — inputs | `consumption` | `preparation` |
| Produce — output | `production` | `preparation` |
| Opening balance | `purchase` | `opening_balance` |

---

### Task 1: The gate, the router, and the list read model

**Files:**
- Create: `server/src/middleware/requireInventoryV2.js`
- Create: `server/src/controllers/v2/stock.controller.js`
- Create: `server/src/routes/v2/stock.routes.js`
- Modify: `server/src/routes/inventory.routes.js`
- Test: `server/src/controllers/v2/stock.controller.test.js`

**Interfaces:**
- Consumes: `isInventoryV2` from `server/src/services/v2/inventoryFlag.js`; `IngredientV2` and `StockLogV2` models.
- Produces: `requireInventoryV2` (Express middleware); `listStock(req, res, next)` and `ingredientHistory(req, res, next)`; a default-exported router mounted at `/:restaurantId/inventory/v2`.

**Why the router mounts inside `inventory.routes.js` rather than in `app.js`:** that file already carries two `router.use` guards — a blanket inventory-password unlock on every mutating method, and `validateObjectId('restaurantId')`. A sibling router mounted in `app.js` would inherit neither, so every v2 mutation would skip the password gate an outlet had deliberately switched on. Mount below both, with `mergeParams: true` so `:restaurantId` survives.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/v2/stock.controller.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, ctrl;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'stockControllerTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  ctrl = await import('./stock.controller.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Ingredient.deleteMany({});
  await StockLog.deleteMany({});
});

const RID = new mongoose.Types.ObjectId();

/** Minimal Express doubles — these controllers only ever call res.json / next. */
function mockRes() {
  return {
    body: null,
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}
const mockReq = (over = {}) => ({
  params: { restaurantId: String(RID), ...(over.params || {}) },
  query: over.query || {},
  body: over.body || {},
  user: { restaurantId: String(RID), id: String(new mongoose.Types.ObjectId()) },
});

const make = (fields) => Ingredient.create({ restaurantId: RID, unit: 'kg', ...fields });

describe('listStock', () => {
  it('(a) marks stock at or below par as low, and zero as out', async () => {
    await make({ name: 'Paneer', stock: 4, par: 5 });
    await make({ name: 'Rice', stock: 0, par: 2 });
    await make({ name: 'Salt', stock: 9, par: 1 });

    const res = mockRes();
    await ctrl.listStock(mockReq(), res, (e) => { throw e; });

    const byName = Object.fromEntries(res.body.rows.map((r) => [r.name, r.status]));
    assert.equal(byName.Paneer, 'low');
    assert.equal(byName.Rice, 'out');
    assert.equal(byName.Salt, 'ok');
  });

  it('(b) an ingredient with no par set is never low — only out', async () => {
    await make({ name: 'Bay leaf', stock: 0.2, par: 0 });
    const res = mockRes();
    await ctrl.listStock(mockReq(), res, (e) => { throw e; });
    assert.equal(res.body.rows[0].status, 'ok');
  });

  it('(c) out sorts before low, low before ok, then by name', async () => {
    await make({ name: 'Zucchini', stock: 0, par: 1 });
    await make({ name: 'Apple', stock: 50, par: 1 });
    await make({ name: 'Milk', stock: 1, par: 4 });

    const res = mockRes();
    await ctrl.listStock(mockReq(), res, (e) => { throw e; });
    assert.deepEqual(res.body.rows.map((r) => r.name), ['Zucchini', 'Milk', 'Apple']);
  });

  it('(d) summary counts and totals shelf value', async () => {
    await make({ name: 'Paneer', stock: 4, par: 5, cost: 300 });
    await make({ name: 'Rice', stock: 0, par: 2, cost: 60 });

    const res = mockRes();
    await ctrl.listStock(mockReq(), res, (e) => { throw e; });
    assert.equal(res.body.summary.total, 2);
    assert.equal(res.body.summary.outCount, 1);
    assert.equal(res.body.summary.lowCount, 1);
    assert.equal(res.body.summary.valueOnShelf, 1200);
  });

  it('(e) inactive ingredients are excluded', async () => {
    await make({ name: 'Retired', stock: 3, isActive: false });
    const res = mockRes();
    await ctrl.listStock(mockReq(), res, (e) => { throw e; });
    assert.equal(res.body.rows.length, 0);
  });

  it('(f) another restaurant\'s ingredients are never returned', async () => {
    await Ingredient.create({ restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs', unit: 'kg', stock: 5 });
    const res = mockRes();
    await ctrl.listStock(mockReq(), res, (e) => { throw e; });
    assert.equal(res.body.rows.length, 0);
  });

  it('(g) a restaurantId that is not the caller\'s own is refused', async () => {
    const req = mockReq({ params: { restaurantId: String(new mongoose.Types.ObjectId()) } });
    let caught = null;
    await ctrl.listStock(req, mockRes(), (e) => { caught = e; });
    assert.equal(caught?.status, 403);
  });
});

describe('ingredientHistory', () => {
  it('(h) returns this ingredient\'s ledger rows, newest first', async () => {
    const ing = await make({ name: 'Milk', stock: 0 });
    await StockLog.create([
      { restaurantId: RID, ingredientId: ing._id, type: 'purchase', quantity: 10, createdAt: new Date('2026-08-01') },
      { restaurantId: RID, ingredientId: ing._id, type: 'waste', quantity: -2, createdAt: new Date('2026-08-02') },
    ]);
    const res = mockRes();
    await ctrl.ingredientHistory(
      mockReq({ params: { ingredientId: String(ing._id) } }), res, (e) => { throw e; },
    );
    assert.equal(res.body.rows.length, 2);
    assert.equal(res.body.rows[0].type, 'waste');
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd server && node --test src/controllers/v2/stock.controller.test.js
```

Expected: FAIL — `Cannot find module './stock.controller.js'`.

- [ ] **Step 3: Write the gate**

Create `server/src/middleware/requireInventoryV2.js`:

```js
import { isInventoryV2 } from '../services/v2/inventoryFlag.js';

/**
 * Refuse anything on the v2 inventory router for an outlet still on legacy.
 *
 * 403 rather than 404: the route exists, the outlet is simply not cut over, and
 * an operator who has somehow reached a v2 screen deserves to be told which of
 * the two systems they are looking at. Mount AFTER requireActivePlan and
 * requirePlanFeature('inventory') so a plan problem is reported as a plan
 * problem.
 */
export async function requireInventoryV2(req, res, next) {
  try {
    if (await isInventoryV2(req.params.restaurantId)) return next();
    return res.status(403).json({ error: 'This outlet is not on the new inventory yet' });
  } catch (err) {
    return next(err);
  }
}

export default requireInventoryV2;
```

- [ ] **Step 4: Write the read controller**

Create `server/src/controllers/v2/stock.controller.js`:

```js
import Ingredient from '../../models/v2/Ingredient.js';
import StockLog from '../../models/v2/StockLog.js';

/**
 * Every v2 inventory controller starts here. Copied in shape from
 * inventory.controller.js so the two behave identically on a mismatch.
 */
export function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user?.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

/**
 * 'out' | 'low' | 'ok' for one ingredient.
 *
 * A par of 0 means "no par set", not "par is zero", so such an ingredient can
 * be out but never low — otherwise every unconfigured ingredient in the outlet
 * would sit permanently in the Low-or-out group and the group would be noise.
 */
export function stockStatus(stock, par) {
  const s = Number(stock) || 0;
  const p = Number(par) || 0;
  if (s <= 0) return 'out';
  if (p > 0 && s <= p) return 'low';
  return 'ok';
}

const STATUS_RANK = { out: 0, low: 1, ok: 2 };

/**
 * GET /stock — the All stock home list.
 *
 * Low-or-out first is the whole point of the screen (spec §5.2: the stock
 * dashboard and the alerts inbox both collapse into this one group), so the
 * ordering is the server's job, not a client sort that a filter could undo.
 */
export async function listStock(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);

    const docs = await Ingredient.find({ restaurantId, isActive: true })
      .select('name unit kind isPackaging stock par cost location countCadence yieldPercent')
      .lean();

    const rows = docs.map((d) => {
      const stock = round3(d.stock);
      return {
        _id: String(d._id),
        name: d.name,
        unit: d.unit,
        kind: d.kind || 'bought',
        isPackaging: !!d.isPackaging,
        stock,
        par: round3(d.par),
        cost: Number(d.cost) || 0,
        location: d.location || 'unassigned',
        countCadence: d.countCadence || 'weekly',
        yieldPercent: Number(d.yieldPercent) || 100,
        status: stockStatus(d.stock, d.par),
        value: round2(stock * (Number(d.cost) || 0)),
      };
    });

    rows.sort((a, b) =>
      STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
      a.name.localeCompare(b.name));

    res.json({
      rows,
      summary: {
        total: rows.length,
        outCount: rows.filter((r) => r.status === 'out').length,
        lowCount: rows.filter((r) => r.status === 'low').length,
        valueOnShelf: round2(rows.reduce((sum, r) => sum + r.value, 0)),
      },
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /stock/:ingredientId/history — the last N ledger rows.
 *
 * The count screen asks an operator to reconcile a number against a shelf. When
 * the two disagree the only useful next question is "what moved this?", and
 * Reports is two slices away. Fifty rows is a few days of a busy ingredient.
 */
export async function ingredientHistory(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const limit = Math.min(Number(req.query.limit) || 50, 200);

    const rows = await StockLog.find({ restaurantId, ingredientId: req.params.ingredientId })
      .sort({ createdAt: -1 })
      .limit(limit)
      .select('type quantity referenceType note createdAt performedBy')
      .lean();

    res.json({ rows });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 5: Write the router**

Create `server/src/routes/v2/stock.routes.js`:

```js
import express from 'express';
import { requireInventoryAccess } from '../../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../../middleware/planFeatures.js';
import { requireInventoryV2 } from '../../middleware/requireInventoryV2.js';
import * as stock from '../../controllers/v2/stock.controller.js';

/**
 * The v2 inventory router.
 *
 * mergeParams is required: this is mounted at '/:restaurantId/inventory/v2' on
 * the parent inventory router, and every controller reads req.params.restaurantId.
 *
 * The parent has already applied the inventory-password unlock to every mutating
 * method and validated :restaurantId. Do not re-apply either here, and do not
 * mount this router anywhere else — mounting it in app.js would skip both.
 */
const router = express.Router({ mergeParams: true });

const guards = [
  requireInventoryAccess,
  requireActivePlan,
  requirePlanFeature('inventory'),
  requireInventoryV2,
];

router.get('/stock', ...guards, stock.listStock);
router.get('/stock/:ingredientId/history', ...guards, stock.ingredientHistory);

export default router;
```

- [ ] **Step 6: Mount it**

In `server/src/routes/inventory.routes.js`, add the import beside the other controller imports:

```js
import v2StockRouter from './v2/stock.routes.js';
```

Then mount it immediately after `router.use(validateObjectId('restaurantId'));` and before the first legacy route, so it sits inside both `router.use` guards:

```js
router.use(validateObjectId('restaurantId'));

// Inventory v2 (spec §5). Mounted here rather than in app.js so it inherits the
// password-unlock gate and :restaurantId validation above. Every route inside is
// additionally gated on flags.inventoryV2, which is false on every outlet today.
router.use('/:restaurantId/inventory/v2', v2StockRouter);

const requireInventory = requirePlanFeature('inventory');
```

- [ ] **Step 7: Run the tests to verify they pass**

```bash
cd server && node --test src/controllers/v2/stock.controller.test.js
```

Expected: PASS, 8/8.

- [ ] **Step 8: Verify no legacy route was shadowed**

The v2 mount is a path prefix that legacy routes do not use, but prove it rather than assume it:

```bash
cd server && node --test src/routes/ src/controllers/ 2>&1 | tail -20
```

Expected: no new failures against the pre-task baseline.

- [ ] **Step 9: Commit**

```bash
git add server/src/middleware/requireInventoryV2.js \
        server/src/controllers/v2/stock.controller.js \
        server/src/controllers/v2/stock.controller.test.js \
        server/src/routes/v2/stock.routes.js \
        server/src/routes/inventory.routes.js
git commit -m "feat(inventory-v2): stock list read model behind the v2 gate"
```

---

### Task 2: Count it

**Files:**
- Create: `server/src/controllers/v2/stockActions.controller.js`
- Modify: `server/src/routes/v2/stock.routes.js`
- Test: `server/src/controllers/v2/stockActions.controller.test.js`

**Interfaces:**
- Consumes: `applyStockChange`, `verifyLedgerInvariant` from `services/v2/stockLedger.service.js`; `assertRestaurantMatch` from `controllers/v2/stock.controller.js`.
- Produces: `countStock(req, res, next)` — `POST /stock/:ingredientId/count` with body `{ counted, note? }`, responding `{ was, now, delta, unit }`.

**The one design decision:** a count is expressed as `set`, never as a delta the client computed. `applyStockChange` resolves `set` to `target − prior` against the row it just read, so two people counting the same shelf seconds apart cannot both apply their idea of the difference. The client never sends arithmetic.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/v2/stockActions.controller.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, ctrl, ledger;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'stockActionsTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  ctrl = await import('./stockActions.controller.js');
  ledger = await import('../../services/v2/stockLedger.service.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Ingredient.deleteMany({});
  await StockLog.deleteMany({});
});

const RID = new mongoose.Types.ObjectId();
const USER = new mongoose.Types.ObjectId();

function mockRes() {
  return {
    body: null,
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}
const mockReq = (ingredientId, body = {}) => ({
  params: { restaurantId: String(RID), ingredientId: String(ingredientId) },
  query: {},
  body,
  user: { restaurantId: String(RID), id: String(USER) },
});

const make = (fields) => Ingredient.create({ restaurantId: RID, unit: 'kg', ...fields });

/** The invariant is the spine — assert it after every mutation, in every test. */
async function assertInvariant() {
  const result = await ledger.verifyLedgerInvariant(RID);
  assert.equal(result.ok, true, `ledger drift: ${JSON.stringify(result.mismatches)}`);
}

describe('countStock', () => {
  it('(a) a count below the cached figure lowers stock and writes one adjustment row', async () => {
    const ing = await make({ name: 'Paneer', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 5 }], { type: 'purchase' });

    const res = mockRes();
    await ctrl.countStock(mockReq(ing._id, { counted: 4.2 }), res, (e) => { throw e; });

    assert.deepEqual(
      { was: res.body.was, now: res.body.now, delta: res.body.delta },
      { was: 5, now: 4.2, delta: -0.8 },
    );
    const rows = await StockLog.find({ ingredientId: ing._id, type: 'adjustment' }).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].referenceType, 'stock_take');
    assert.equal(rows[0].quantity, -0.8);
    await assertInvariant();
  });

  it('(b) a count above the cached figure raises stock', async () => {
    const ing = await make({ name: 'Rice', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 2 }], { type: 'purchase' });

    const res = mockRes();
    await ctrl.countStock(mockReq(ing._id, { counted: 9 }), res, (e) => { throw e; });

    assert.equal(res.body.now, 9);
    assert.equal(res.body.delta, 7);
    await assertInvariant();
  });

  it('(c) a count that confirms the figure is a no-op, not an error', async () => {
    const ing = await make({ name: 'Salt', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 3 }], { type: 'purchase' });

    const res = mockRes();
    await ctrl.countStock(mockReq(ing._id, { counted: 3 }), res, (e) => { throw e; });

    assert.equal(res.statusCode, 200);
    assert.deepEqual({ was: res.body.was, now: res.body.now, delta: res.body.delta }, { was: 3, now: 3, delta: 0 });
    const rows = await StockLog.find({ ingredientId: ing._id, type: 'adjustment' }).lean();
    assert.equal(rows.length, 0, 'a zero delta must not write a ledger row');
    await assertInvariant();
  });

  it('(d) counting to zero is allowed', async () => {
    const ing = await make({ name: 'Coriander', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 1 }], { type: 'purchase' });

    const res = mockRes();
    await ctrl.countStock(mockReq(ing._id, { counted: 0 }), res, (e) => { throw e; });
    assert.equal(res.body.now, 0);
    await assertInvariant();
  });

  it('(e) a negative count is refused', async () => {
    const ing = await make({ name: 'Milk', stock: 0 });
    const res = mockRes();
    await ctrl.countStock(mockReq(ing._id, { counted: -1 }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  it('(f) a non-numeric count is refused', async () => {
    const ing = await make({ name: 'Milk', stock: 0 });
    const res = mockRes();
    await ctrl.countStock(mockReq(ing._id, { counted: 'four' }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  it('(g) another restaurant\'s ingredient is not found', async () => {
    const other = await Ingredient.create({
      restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs', unit: 'kg', stock: 5,
    });
    const res = mockRes();
    await ctrl.countStock(mockReq(other._id, { counted: 1 }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 404);
  });

  it('(h) the note and the counting user are recorded', async () => {
    const ing = await make({ name: 'Paneer', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 5 }], { type: 'purchase' });

    await ctrl.countStock(mockReq(ing._id, { counted: 4, note: 'back shelf' }), mockRes(), (e) => { throw e; });

    const row = await StockLog.findOne({ ingredientId: ing._id, type: 'adjustment' }).lean();
    assert.equal(row.note, 'back shelf');
    assert.equal(String(row.performedBy), String(USER));
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd server && node --test src/controllers/v2/stockActions.controller.test.js
```

Expected: FAIL — `Cannot find module './stockActions.controller.js'`.

- [ ] **Step 3: Write the controller**

Create `server/src/controllers/v2/stockActions.controller.js`:

```js
import Ingredient from '../../models/v2/Ingredient.js';
import { applyStockChange } from '../../services/v2/stockLedger.service.js';
import { assertRestaurantMatch } from './stock.controller.js';

const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

/** 400 helper — these are operator input errors, not exceptions. */
function bad(res, message) {
  return res.status(400).json({ error: message });
}

/**
 * Load an ingredient that belongs to this restaurant, or null.
 *
 * Scoping the query by restaurantId rather than checking after the fetch means a
 * guessed id from another outlet is indistinguishable from one that does not
 * exist, which is the correct amount to tell a caller.
 */
async function loadOwned(restaurantId, ingredientId) {
  return Ingredient.findOne({ _id: ingredientId, restaurantId })
    .select('name unit stock cost isActive kind')
    .lean()
    .catch(() => null);
}

/**
 * POST /stock/:ingredientId/count — "Count it".
 *
 * The counted figure is passed to applyStockChange as `set`, never as a delta
 * the client worked out. The service resolves it against the row it reads at
 * write time, so two people counting the same shelf a few seconds apart cannot
 * each apply their own idea of the difference.
 */
export async function countStock(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);

    const counted = Number(req.body?.counted);
    if (!Number.isFinite(counted)) return bad(res, 'Enter a number');
    if (counted < 0) return bad(res, 'A count cannot be negative');

    const ing = await loadOwned(restaurantId, req.params.ingredientId);
    if (!ing) return res.status(404).json({ error: 'Ingredient not found' });

    const was = round3(ing.stock);
    const target = round3(counted);

    // A count that confirms the figure is the commonest outcome on a well-run
    // shelf and must read as success. applyStockChange declines a zero delta, so
    // no row is written and none should be.
    const { entries } = await applyStockChange(
      restaurantId,
      [{ ingredientId: ing._id, set: target }],
      {
        type: 'adjustment',
        referenceType: 'stock_take',
        performedBy: req.user?.id,
        note: req.body?.note || undefined,
      },
    );

    const delta = entries[0]?.delta ?? 0;
    res.json({ was, now: round3(was + delta), delta: round3(delta), unit: ing.unit });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 4: Wire the route**

In `server/src/routes/v2/stock.routes.js`, add the import and the route:

```js
import * as actions from '../../controllers/v2/stockActions.controller.js';
```

```js
router.post('/stock/:ingredientId/count', ...guards, actions.countStock);
```

- [ ] **Step 5: Run the tests to verify they pass**

```bash
cd server && node --test src/controllers/v2/stockActions.controller.test.js
```

Expected: PASS, 8/8.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/v2/stockActions.controller.js \
        server/src/controllers/v2/stockActions.controller.test.js \
        server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory-v2): Count it — a stock take through the ledger"
```

---

### Task 3: Add stock, and cost stops changing silently

**Files:**
- Modify: `server/src/models/v2/Ingredient.js`
- Modify: `server/src/controllers/v2/stockActions.controller.js`
- Modify: `server/src/routes/v2/stock.routes.js`
- Test: `server/src/controllers/v2/stockActions.controller.test.js` (append a describe block)

**Interfaces:**
- Consumes: `toBaseQuantity` from `server/src/utils/unitConvert.js` — signature `toBaseQuantity(quantity, entryUnit, baseUnit)`.
- Produces: `addStock(req, res, next)` — `POST /stock/:ingredientId/add`, body `{ quantity, unit?, cost?, note? }`, responding `{ was, now, delta, unit }`. Adds `costHistory[]` to the `IngredientV2` schema.

**Spec §6, second-to-last row:** "PO receive and quick purchase overwrite `costPerUnit` with no history → cost changes write a dated cost row". Add stock is the v2 successor to quick purchase, so the history lands here. Last-price-wins is kept — it is what every costing read expects — but it stops being invisible.

- [ ] **Step 1: Write the failing test**

Append to `server/src/controllers/v2/stockActions.controller.test.js`:

```js
describe('addStock', () => {
  it('(a) a delivery in the stock unit raises stock and writes a purchase row', async () => {
    const ing = await make({ name: 'Paneer', stock: 0 });
    const res = mockRes();
    await ctrl.addStock(mockReq(ing._id, { quantity: 6 }), res, (e) => { throw e; });

    assert.deepEqual({ was: res.body.was, now: res.body.now, delta: res.body.delta }, { was: 0, now: 6, delta: 6 });
    const rows = await StockLog.find({ ingredientId: ing._id, type: 'purchase' }).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].referenceType, 'manual');
    await assertInvariant();
  });

  it('(b) a quantity entered in a sub-unit is converted to the stock unit', async () => {
    const ing = await make({ name: 'Paneer', unit: 'kg', stock: 0 });
    const res = mockRes();
    await ctrl.addStock(mockReq(ing._id, { quantity: 500, unit: 'g' }), res, (e) => { throw e; });
    assert.equal(res.body.now, 0.5);
    await assertInvariant();
  });

  it('(c) zero and negative quantities are refused — this screen only adds', async () => {
    const ing = await make({ name: 'Rice', stock: 0 });
    for (const quantity of [0, -3]) {
      const res = mockRes();
      await ctrl.addStock(mockReq(ing._id, { quantity }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 400, `quantity ${quantity} should be refused`);
    }
  });

  it('(d) a new cost overwrites the current cost and appends one history row', async () => {
    const ing = await make({ name: 'Paneer', stock: 0, cost: 300 });
    await ctrl.addStock(mockReq(ing._id, { quantity: 2, cost: 340 }), mockRes(), (e) => { throw e; });

    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.cost, 340, 'last price still wins');
    assert.equal(after.costHistory.length, 1);
    assert.equal(after.costHistory[0].cost, 340);
    assert.equal(after.costHistory[0].source, 'add_stock');
  });

  it('(e) an unchanged cost writes no history row', async () => {
    const ing = await make({ name: 'Paneer', stock: 0, cost: 300 });
    await ctrl.addStock(mockReq(ing._id, { quantity: 2, cost: 300 }), mockRes(), (e) => { throw e; });
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal((after.costHistory || []).length, 0);
  });

  it('(f) omitting cost leaves the current cost untouched', async () => {
    const ing = await make({ name: 'Paneer', stock: 0, cost: 300 });
    await ctrl.addStock(mockReq(ing._id, { quantity: 2 }), mockRes(), (e) => { throw e; });
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.cost, 300);
    assert.equal((after.costHistory || []).length, 0);
  });

  it('(g) the cost history keeps only the 50 most recent rows', async () => {
    const ing = await make({ name: 'Paneer', stock: 0, cost: 0 });
    for (let i = 1; i <= 55; i += 1) {
      await ctrl.addStock(mockReq(ing._id, { quantity: 1, cost: i }), mockRes(), (e) => { throw e; });
    }
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.costHistory.length, 50);
    assert.equal(after.costHistory.at(-1).cost, 55, 'the newest row survives');
    await assertInvariant();
  });

  it('(h) another restaurant\'s ingredient is not found', async () => {
    const other = await Ingredient.create({
      restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs', unit: 'kg', stock: 5,
    });
    const res = mockRes();
    await ctrl.addStock(mockReq(other._id, { quantity: 1 }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 404);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd server && node --test src/controllers/v2/stockActions.controller.test.js
```

Expected: FAIL — `ctrl.addStock is not a function`.

- [ ] **Step 3: Add `costHistory` to the model**

In `server/src/models/v2/Ingredient.js`, define the sub-schema above `IngredientSchema`:

```js
/**
 * A dated record of every cost change (spec §6). Last-price-wins is kept — every
 * costing read expects `cost` to be current — but it stops being invisible, so
 * "why did our food cost jump" has an answer that is not a guess.
 */
const CostHistorySchema = new Schema(
  {
    cost: { type: Number, required: true },
    at: { type: Date, required: true },
    source: { type: String, enum: ['add_stock', 'purchase_order', 'edit'], required: true },
    performedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { _id: false },
);
```

Then add the field beside `cost`:

```js
    cost: { type: Number, default: 0 },      // per stock unit
    costHistory: { type: [CostHistorySchema], default: [] },
```

- [ ] **Step 4: Write `addStock`**

Append to `server/src/controllers/v2/stockActions.controller.js`, and add the import at the top:

```js
import { toBaseQuantity } from '../../utils/unitConvert.js';
```

```js
/** Cost rows past this are dropped oldest-first. A year of daily buying fits. */
const COST_HISTORY_LIMIT = 50;

/**
 * POST /stock/:ingredientId/add — "Add stock".
 *
 * The v2 successor to Restock and to quick purchase. Two things happen and they
 * are deliberately ordered: the ledger moves first, the cost second. A cost row
 * that lands without the stock behind it is a reporting oddity; stock that lands
 * without its cost is only a stale price. Ledger first, always.
 */
export async function addStock(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);

    const entered = Number(req.body?.quantity);
    if (!Number.isFinite(entered)) return bad(res, 'Enter a number');
    if (entered <= 0) return bad(res, 'Enter how much arrived');

    const ing = await loadOwned(restaurantId, req.params.ingredientId);
    if (!ing) return res.status(404).json({ error: 'Ingredient not found' });

    // An operator holding a 500 g pack should be able to type 500 g against a kg
    // ingredient. Missing units are exactly the legacy stockLink bug that
    // deducted 1 kg per sale, so an absent unit means "the stock unit", never
    // "whatever number you typed".
    const delta = round3(toBaseQuantity(entered, req.body?.unit || ing.unit, ing.unit));
    if (!Number.isFinite(delta) || delta <= 0) return bad(res, 'That quantity does not convert to ' + ing.unit);

    const was = round3(ing.stock);
    await applyStockChange(
      restaurantId,
      [{ ingredientId: ing._id, delta }],
      {
        type: 'purchase',
        referenceType: 'manual',
        performedBy: req.user?.id,
        note: req.body?.note || undefined,
      },
    );

    const newCost = Number(req.body?.cost);
    if (Number.isFinite(newCost) && newCost >= 0 && newCost !== (Number(ing.cost) || 0)) {
      await Ingredient.updateOne(
        { _id: ing._id, restaurantId },
        {
          $set: { cost: newCost },
          $push: {
            costHistory: {
              $each: [{ cost: newCost, at: new Date(), source: 'add_stock', performedBy: req.user?.id }],
              $slice: -COST_HISTORY_LIMIT,
            },
          },
        },
      );
    }

    res.json({ was, now: round3(was + delta), delta, unit: ing.unit });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 5: Wire the route**

In `server/src/routes/v2/stock.routes.js`:

```js
router.post('/stock/:ingredientId/add', ...guards, actions.addStock);
```

- [ ] **Step 6: Run the tests to verify they pass**

```bash
cd server && node --test src/controllers/v2/stockActions.controller.test.js
```

Expected: PASS, 16/16.

- [ ] **Step 7: Confirm the model change broke nothing**

`costHistory` defaults to `[]`, so existing documents and the migration are unaffected — prove it:

```bash
cd server && node --test src/models/v2/Ingredient.test.js src/scripts/*.test.js 2>&1 | tail -20
```

Expected: no new failures.

- [ ] **Step 8: Commit**

```bash
git add server/src/models/v2/Ingredient.js \
        server/src/controllers/v2/stockActions.controller.js \
        server/src/controllers/v2/stockActions.controller.test.js \
        server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory-v2): Add stock, with a dated cost history"
```

---

### Task 4: Log waste

**Files:**
- Modify: `server/src/controllers/v2/stockActions.controller.js`
- Modify: `server/src/routes/v2/stock.routes.js`
- Test: `server/src/controllers/v2/stockActions.controller.test.js` (append a describe block)

**Interfaces:**
- Produces: `wasteStock(req, res, next)` — `POST /stock/:ingredientId/waste`, body `{ quantity, unit?, reason, note? }`, responding `{ was, now, delta, unit }`.

**No `WasteLog` document is written on the v2 path.** The ledger row *is* the waste record: it carries the quantity, the reason, the note, who did it and when, and it is the row the Stock Report's Wasted column already sums. A second collection saying the same thing is the duplication this redesign exists to remove, and `wastelogs` is absent from the §7 migration table for that reason.

**Waste may drive stock negative and that is allowed.** Refusing would push staff to log less than they threw away, and an impossible number on a shelf is a truer signal than a tidy one. The count action is how it gets corrected.

- [ ] **Step 1: Write the failing test**

Append to `server/src/controllers/v2/stockActions.controller.test.js`:

```js
describe('wasteStock', () => {
  it('(a) waste lowers stock and writes one negative waste row', async () => {
    const ing = await make({ name: 'Milk', unit: 'litre', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 10 }], { type: 'purchase' });

    const res = mockRes();
    await ctrl.wasteStock(mockReq(ing._id, { quantity: 2, reason: 'spoilage' }), res, (e) => { throw e; });

    assert.deepEqual({ was: res.body.was, now: res.body.now, delta: res.body.delta }, { was: 10, now: 8, delta: -2 });
    const rows = await StockLog.find({ ingredientId: ing._id, type: 'waste' }).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].quantity, -2);
    assert.equal(rows[0].referenceType, 'waste_log');
    await assertInvariant();
  });

  it('(b) the reason is required', async () => {
    const ing = await make({ name: 'Milk', stock: 0 });
    const res = mockRes();
    await ctrl.wasteStock(mockReq(ing._id, { quantity: 1 }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  it('(c) an unrecognised reason is refused', async () => {
    const ing = await make({ name: 'Milk', stock: 0 });
    const res = mockRes();
    await ctrl.wasteStock(mockReq(ing._id, { quantity: 1, reason: 'vibes' }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  it('(d) the reason and note are both recorded on the ledger row', async () => {
    const ing = await make({ name: 'Milk', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 5 }], { type: 'purchase' });

    await ctrl.wasteStock(
      mockReq(ing._id, { quantity: 1, reason: 'cooking_error', note: 'dropped crate' }),
      mockRes(), (e) => { throw e; },
    );
    const row = await StockLog.findOne({ ingredientId: ing._id, type: 'waste' }).lean();
    assert.match(row.note, /cooking_error/);
    assert.match(row.note, /dropped crate/);
  });

  it('(e) a sub-unit quantity is converted', async () => {
    const ing = await make({ name: 'Paneer', unit: 'kg', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 2 }], { type: 'purchase' });

    const res = mockRes();
    await ctrl.wasteStock(mockReq(ing._id, { quantity: 250, unit: 'g', reason: 'spoilage' }), res, (e) => { throw e; });
    assert.equal(res.body.now, 1.75);
    await assertInvariant();
  });

  it('(f) waste beyond what is on hand is allowed and drives stock negative', async () => {
    const ing = await make({ name: 'Curd', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 1 }], { type: 'purchase' });

    const res = mockRes();
    await ctrl.wasteStock(mockReq(ing._id, { quantity: 3, reason: 'spoilage' }), res, (e) => { throw e; });
    assert.equal(res.body.now, -2);
    await assertInvariant();
  });

  it('(g) zero and negative quantities are refused', async () => {
    const ing = await make({ name: 'Curd', stock: 0 });
    for (const quantity of [0, -1]) {
      const res = mockRes();
      await ctrl.wasteStock(mockReq(ing._id, { quantity, reason: 'spoilage' }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 400, `quantity ${quantity} should be refused`);
    }
  });

  it('(h) no WasteLog document is written — the ledger row is the record', async () => {
    const WasteLog = (await import('../../models/WasteLog.js')).default;
    const before = await WasteLog.countDocuments({});
    const ing = await make({ name: 'Milk', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 5 }], { type: 'purchase' });
    await ctrl.wasteStock(mockReq(ing._id, { quantity: 1, reason: 'spoilage' }), mockRes(), (e) => { throw e; });
    assert.equal(await WasteLog.countDocuments({}), before);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd server && node --test src/controllers/v2/stockActions.controller.test.js
```

Expected: FAIL — `ctrl.wasteStock is not a function`.

- [ ] **Step 3: Write `wasteStock`**

Append to `server/src/controllers/v2/stockActions.controller.js`:

```js
/**
 * The reasons the legacy Log waste screen offers, unchanged — spec §2 freezes
 * user-facing vocabulary, and these strings are already in operators' heads.
 */
const WASTE_REASONS = new Set(['spoilage', 'cooking_error', 'over_portion', 'breakage', 'expired', 'other']);

/**
 * POST /stock/:ingredientId/waste — "Log waste".
 *
 * No WasteLog document is written. The ledger row carries quantity, reason,
 * note, who and when, and it is what the Stock Report's Wasted column already
 * sums; a second collection repeating it is the duplication this redesign
 * exists to remove.
 *
 * Waste is permitted to drive stock below zero. Refusing would teach staff to
 * log less than they threw away, and a negative figure is a louder, truer signal
 * than a tidy one — Count it is how it gets settled.
 */
export async function wasteStock(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);

    const entered = Number(req.body?.quantity);
    if (!Number.isFinite(entered)) return bad(res, 'Enter a number');
    if (entered <= 0) return bad(res, 'Enter how much was wasted');

    const reason = String(req.body?.reason || '').trim();
    if (!reason) return bad(res, 'Pick a reason');
    if (!WASTE_REASONS.has(reason)) return bad(res, 'Pick a reason from the list');

    const ing = await loadOwned(restaurantId, req.params.ingredientId);
    if (!ing) return res.status(404).json({ error: 'Ingredient not found' });

    const amount = round3(toBaseQuantity(entered, req.body?.unit || ing.unit, ing.unit));
    if (!Number.isFinite(amount) || amount <= 0) return bad(res, 'That quantity does not convert to ' + ing.unit);

    const was = round3(ing.stock);
    const note = req.body?.note ? `${reason} — ${String(req.body.note).slice(0, 400)}` : reason;

    await applyStockChange(
      restaurantId,
      [{ ingredientId: ing._id, delta: -amount }],
      { type: 'waste', referenceType: 'waste_log', performedBy: req.user?.id, note },
    );

    res.json({ was, now: round3(was - amount), delta: round3(-amount), unit: ing.unit });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 4: Wire the route**

In `server/src/routes/v2/stock.routes.js`:

```js
router.post('/stock/:ingredientId/waste', ...guards, actions.wasteStock);
```

- [ ] **Step 5: Run the tests to verify they pass**

```bash
cd server && node --test src/controllers/v2/stockActions.controller.test.js
```

Expected: PASS, 24/24.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/v2/stockActions.controller.js \
        server/src/controllers/v2/stockActions.controller.test.js \
        server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory-v2): Log waste — the ledger row is the record"
```

---

### Task 5: Produce a batch of a mix

**Files:**
- Modify: `server/src/controllers/v2/stockActions.controller.js`
- Modify: `server/src/routes/v2/stock.routes.js`
- Test: `server/src/controllers/v2/produce.test.js`

**Interfaces:**
- Consumes: `RecipeV2` (`scope: 'production'`, `match: String(ingredientId)`, `lines: [{ ingredientId, qty, unit }]`, `yield`); `toBaseQuantity`.
- Produces: `previewProduce(req, res, next)` — `GET /stock/:ingredientId/produce`, responding `{ yield, unit, lines: [{ ingredientId, name, unit, perBatch, available, short }] }`; `produceStock(req, res, next)` — `POST /stock/:ingredientId/produce`, body `{ batches, note? }`, responding `{ produced, consumed: [{ ingredientId, name, quantity, unit }], unit }`.

**Two `applyStockChange` calls, not one, and in this order:** the service takes one ledger `type` per call, and inputs are `consumption` while the output is `production`. Consume first. If the consume call throws, nothing has been produced and the operator retries; if it were the other way round a failure would leave a batch of sambar that no dal was ever spent on, and the invariant would hold while the kitchen's numbers lied.

**Insufficient inputs are refused.** Unlike waste — where an impossible number is the honest one — production is a claim about something that did not happen. If the dal is not there, the batch was not made.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/v2/produce.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, Recipe, ctrl, ledger;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'produceTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  Recipe = (await import('../../models/v2/Recipe.js')).default;
  ctrl = await import('./stockActions.controller.js');
  ledger = await import('../../services/v2/stockLedger.service.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Ingredient.deleteMany({});
  await StockLog.deleteMany({});
  await Recipe.deleteMany({});
});

const RID = new mongoose.Types.ObjectId();
const USER = new mongoose.Types.ObjectId();

function mockRes() {
  return {
    body: null,
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}
const mockReq = (ingredientId, body = {}) => ({
  params: { restaurantId: String(RID), ingredientId: String(ingredientId) },
  query: {},
  body,
  user: { restaurantId: String(RID), id: String(USER) },
});

const make = (fields) => Ingredient.create({ restaurantId: RID, unit: 'kg', ...fields });

async function stockUp(ing, qty) {
  await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: qty }], { type: 'purchase' });
}

async function assertInvariant() {
  const result = await ledger.verifyLedgerInvariant(RID);
  assert.equal(result.ok, true, `ledger drift: ${JSON.stringify(result.mismatches)}`);
}

/** Sambar: one batch yields 4 litre, consuming 0.5 kg dal and 0.2 kg tamarind. */
async function setupSambar() {
  const sambar = await make({ name: 'Sambar', unit: 'litre', kind: 'made', stock: 0 });
  const dal = await make({ name: 'Toor dal', unit: 'kg', stock: 0 });
  const tamarind = await make({ name: 'Tamarind', unit: 'kg', stock: 0 });
  await Recipe.create({
    restaurantId: RID,
    scope: 'production',
    match: String(sambar._id),
    yield: 4,
    lines: [
      { ingredientId: dal._id, qty: 0.5, unit: 'kg' },
      { ingredientId: tamarind._id, qty: 0.2, unit: 'kg' },
    ],
  });
  return { sambar, dal, tamarind };
}

describe('produceStock', () => {
  it('(a) one batch consumes each input once and produces the yield', async () => {
    const { sambar, dal, tamarind } = await setupSambar();
    await stockUp(dal, 5);
    await stockUp(tamarind, 1);

    const res = mockRes();
    await ctrl.produceStock(mockReq(sambar._id, { batches: 1 }), res, (e) => { throw e; });

    assert.equal(res.body.produced, 4);
    assert.equal((await Ingredient.findById(sambar._id).lean()).stock, 4);
    assert.equal((await Ingredient.findById(dal._id).lean()).stock, 4.5);
    assert.equal((await Ingredient.findById(tamarind._id).lean()).stock, 0.8);
    await assertInvariant();
  });

  it('(b) three batches scale every line and the yield', async () => {
    const { sambar, dal, tamarind } = await setupSambar();
    await stockUp(dal, 5);
    await stockUp(tamarind, 1);

    const res = mockRes();
    await ctrl.produceStock(mockReq(sambar._id, { batches: 3 }), res, (e) => { throw e; });

    assert.equal(res.body.produced, 12);
    assert.equal((await Ingredient.findById(dal._id).lean()).stock, 3.5);
    assert.equal((await Ingredient.findById(tamarind._id).lean()).stock, 0.4);
    await assertInvariant();
  });

  it('(c) inputs write consumption rows and the output writes a production row', async () => {
    const { sambar, dal, tamarind } = await setupSambar();
    await stockUp(dal, 5);
    await stockUp(tamarind, 1);
    await ctrl.produceStock(mockReq(sambar._id, { batches: 1 }), mockRes(), (e) => { throw e; });

    const consumed = await StockLog.find({ restaurantId: RID, type: 'consumption' }).lean();
    assert.equal(consumed.length, 2);
    assert.ok(consumed.every((r) => r.referenceType === 'preparation'));

    const produced = await StockLog.find({ restaurantId: RID, type: 'production' }).lean();
    assert.equal(produced.length, 1);
    assert.equal(produced[0].quantity, 4);
    assert.equal(String(produced[0].ingredientId), String(sambar._id));
  });

  it('(d) too little of one input refuses the whole batch and moves nothing', async () => {
    const { sambar, dal, tamarind } = await setupSambar();
    await stockUp(dal, 5);
    await stockUp(tamarind, 0.1);   // needs 0.2

    const res = mockRes();
    await ctrl.produceStock(mockReq(sambar._id, { batches: 1 }), res, (e) => { throw e; });

    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /Tamarind/);
    assert.equal((await Ingredient.findById(dal._id).lean()).stock, 5, 'nothing may move on a refusal');
    assert.equal((await Ingredient.findById(sambar._id).lean()).stock, 0);
    await assertInvariant();
  });

  it('(e) an ingredient with no production recipe is refused', async () => {
    const plain = await make({ name: 'Paneer', stock: 0 });
    const res = mockRes();
    await ctrl.produceStock(mockReq(plain._id, { batches: 1 }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /recipe/i);
  });

  it('(f) zero, negative and non-numeric batch counts are refused', async () => {
    const { sambar, dal, tamarind } = await setupSambar();
    await stockUp(dal, 5);
    await stockUp(tamarind, 1);
    for (const batches of [0, -2, 'two']) {
      const res = mockRes();
      await ctrl.produceStock(mockReq(sambar._id, { batches }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 400, `batches ${batches} should be refused`);
    }
  });

  it('(g) a line whose unit differs from its ingredient unit is converted', async () => {
    const mix = await make({ name: 'Masala', unit: 'kg', kind: 'made', stock: 0 });
    const chilli = await make({ name: 'Chilli powder', unit: 'kg', stock: 0 });
    await Recipe.create({
      restaurantId: RID, scope: 'production', match: String(mix._id), yield: 1,
      lines: [{ ingredientId: chilli._id, qty: 300, unit: 'g' }],
    });
    await stockUp(chilli, 1);

    await ctrl.produceStock(mockReq(mix._id, { batches: 2 }), mockRes(), (e) => { throw e; });
    assert.equal((await Ingredient.findById(chilli._id).lean()).stock, 0.4);
    await assertInvariant();
  });
});

describe('previewProduce', () => {
  it('(h) reports per-batch need, what is available, and what is short', async () => {
    const { sambar, dal, tamarind } = await setupSambar();
    await stockUp(dal, 5);
    await stockUp(tamarind, 0.1);

    const res = mockRes();
    await ctrl.previewProduce(mockReq(sambar._id), res, (e) => { throw e; });

    assert.equal(res.body.yield, 4);
    const byName = Object.fromEntries(res.body.lines.map((l) => [l.name, l]));
    assert.equal(byName['Toor dal'].perBatch, 0.5);
    assert.equal(byName['Toor dal'].available, 5);
    assert.equal(byName['Tamarind'].short, true);
    assert.equal(byName['Toor dal'].short, false);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd server && node --test src/controllers/v2/produce.test.js
```

Expected: FAIL — `ctrl.produceStock is not a function`.

- [ ] **Step 3: Write the production helpers and both handlers**

Append to `server/src/controllers/v2/stockActions.controller.js`, adding the import at the top:

```js
import Recipe from '../../models/v2/Recipe.js';
```

```js
/**
 * Resolve a mix's production recipe into per-batch requirements against live
 * stock. Shared by the preview and the write so the two can never disagree
 * about what a batch costs.
 *
 * @returns {Promise<{ error?: string, recipe?: object, target?: object,
 *   lines?: Array<{ ingredientId, name, unit, perBatch, available }> }>}
 */
async function resolveProduction(restaurantId, ingredientId) {
  const target = await loadOwned(restaurantId, ingredientId);
  if (!target) return { error: 'notfound' };

  const recipe = await Recipe.findOne({
    restaurantId, scope: 'production', match: String(ingredientId),
  }).lean();
  if (!recipe || !(recipe.lines || []).length) {
    return { error: 'This is not made in-house — it has no production recipe' };
  }

  const inputIds = recipe.lines.map((l) => l.ingredientId);
  const inputs = await Ingredient.find({ _id: { $in: inputIds }, restaurantId })
    .select('name unit stock')
    .lean();
  const byId = new Map(inputs.map((i) => [String(i._id), i]));

  const lines = [];
  for (const line of recipe.lines) {
    const ing = byId.get(String(line.ingredientId));
    // A recipe line pointing at a deleted ingredient must stop the batch rather
    // than quietly produce output from an input that no longer exists.
    if (!ing) return { error: 'This recipe refers to an ingredient that no longer exists' };
    const perBatch = round3(toBaseQuantity(Number(line.qty) || 0, line.unit || ing.unit, ing.unit));
    if (!Number.isFinite(perBatch) || perBatch <= 0) {
      return { error: `The recipe line for ${ing.name} has no usable quantity` };
    }
    lines.push({
      ingredientId: String(ing._id),
      name: ing.name,
      unit: ing.unit,
      perBatch,
      available: round3(ing.stock),
    });
  }

  return { recipe, target, lines };
}

/**
 * GET /stock/:ingredientId/produce — what one batch costs and whether it can be
 * made right now. Backs the sheet's preview so an operator sees the shortfall
 * before tapping, not after.
 */
export async function previewProduce(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const resolved = await resolveProduction(restaurantId, req.params.ingredientId);
    if (resolved.error === 'notfound') return res.status(404).json({ error: 'Ingredient not found' });
    if (resolved.error) return bad(res, resolved.error);

    res.json({
      yield: Number(resolved.recipe.yield) || 1,
      unit: resolved.target.unit,
      lines: resolved.lines.map((l) => ({ ...l, short: l.available < l.perBatch })),
    });
  } catch (err) {
    next(err);
  }
}

/**
 * POST /stock/:ingredientId/produce — make N batches of a mix.
 *
 * Two ledger calls, in this order and not the other: applyStockChange takes one
 * `type` per call, inputs are consumption and the output is production. Consume
 * first — a failure then leaves nothing produced and the operator simply retries.
 * Produce-first would leave a batch of sambar no dal was ever spent on, and the
 * invariant would hold while the kitchen's numbers lied.
 */
export async function produceStock(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);

    const batches = Number(req.body?.batches);
    if (!Number.isFinite(batches) || batches <= 0) return bad(res, 'Enter how many batches');

    const resolved = await resolveProduction(restaurantId, req.params.ingredientId);
    if (resolved.error === 'notfound') return res.status(404).json({ error: 'Ingredient not found' });
    if (resolved.error) return bad(res, resolved.error);

    const { recipe, target, lines } = resolved;

    // Unlike waste, a batch is a claim about something that happened. If the dal
    // is not on the shelf, it did not happen — so refuse before anything moves
    // rather than let production drive an input negative.
    const short = lines.filter((l) => l.available < round3(l.perBatch * batches));
    if (short.length) {
      return bad(res, `Not enough ${short.map((l) => l.name).join(', ')}`);
    }

    const note = req.body?.note || `Produced ${batches} batch${batches === 1 ? '' : 'es'} of ${target.name}`;

    await applyStockChange(
      restaurantId,
      lines.map((l) => ({ ingredientId: l.ingredientId, delta: -round3(l.perBatch * batches) })),
      { type: 'consumption', referenceType: 'preparation', performedBy: req.user?.id, note },
    );

    const produced = round3((Number(recipe.yield) || 1) * batches);
    await applyStockChange(
      restaurantId,
      [{ ingredientId: target._id, delta: produced }],
      { type: 'production', referenceType: 'preparation', performedBy: req.user?.id, note },
    );

    res.json({
      produced,
      unit: target.unit,
      consumed: lines.map((l) => ({
        ingredientId: l.ingredientId,
        name: l.name,
        quantity: round3(l.perBatch * batches),
        unit: l.unit,
      })),
    });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 4: Wire the routes**

In `server/src/routes/v2/stock.routes.js`:

```js
router.get('/stock/:ingredientId/produce', ...guards, actions.previewProduce);
router.post('/stock/:ingredientId/produce', ...guards, actions.produceStock);
```

- [ ] **Step 5: Run the tests to verify they pass**

```bash
cd server && node --test src/controllers/v2/produce.test.js
```

Expected: PASS, 8/8.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/v2/stockActions.controller.js \
        server/src/controllers/v2/produce.test.js \
        server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory-v2): produce a batch of a mix, consume-before-produce"
```

---

### Task 6: Create, edit details, and a delete that stops orphaning recipes

**Files:**
- Create: `server/src/controllers/v2/ingredient.controller.js`
- Modify: `server/src/routes/v2/stock.routes.js`
- Test: `server/src/controllers/v2/ingredient.controller.test.js`

**Interfaces:**
- Consumes: `createIngredient` from `services/v2/stockLedger.service.js` — writes the document at stock 0 and applies any opening balance through the ledger, so the §3.3 invariant holds from the first second.
- Produces: `createIngredientHandler`, `updateIngredient`, `deleteIngredient` — `POST /ingredients`, `PATCH /ingredients/:ingredientId`, `DELETE /ingredients/:ingredientId`.

**Spec §6:** "`deleteIngredient` is a hard delete, orphaning recipes and ledger rows → soft delete (`isActive: false`) when referenced; hard delete only when unreferenced." Referenced means *appears in a recipe line* or *has any ledger row*. An ingredient created by mistake and never stocked has neither, which is exactly the case where a hard delete is the kind thing to do.

**Edit details is where the three new v2 fields become reachable.** Migration defaults `yieldPercent: 100`, `location: 'unassigned'` and a seeded `countCadence`, "all editable after" (§7 step 1) — this is the after.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/v2/ingredient.controller.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, Recipe, ctrl, ledger;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'ingredientControllerTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  Recipe = (await import('../../models/v2/Recipe.js')).default;
  ctrl = await import('./ingredient.controller.js');
  ledger = await import('../../services/v2/stockLedger.service.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Ingredient.deleteMany({});
  await StockLog.deleteMany({});
  await Recipe.deleteMany({});
});

const RID = new mongoose.Types.ObjectId();
const USER = new mongoose.Types.ObjectId();

function mockRes() {
  return {
    body: null,
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}
const mockReq = (over = {}) => ({
  params: { restaurantId: String(RID), ...(over.params || {}) },
  query: {},
  body: over.body || {},
  user: { restaurantId: String(RID), id: String(USER) },
});

async function assertInvariant() {
  const result = await ledger.verifyLedgerInvariant(RID);
  assert.equal(result.ok, true, `ledger drift: ${JSON.stringify(result.mismatches)}`);
}

describe('createIngredientHandler', () => {
  it('(a) an opening balance arrives as a ledger row, not a bare stock figure', async () => {
    const res = mockRes();
    await ctrl.createIngredientHandler(
      mockReq({ body: { name: 'Paneer', unit: 'kg', stock: 5 } }), res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 201);

    const doc = await Ingredient.findById(res.body._id).lean();
    assert.equal(doc.stock, 5);
    const rows = await StockLog.find({ ingredientId: doc._id }).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].referenceType, 'opening_balance');
    await assertInvariant();
  });

  it('(b) no opening balance means no ledger row', async () => {
    const res = mockRes();
    await ctrl.createIngredientHandler(
      mockReq({ body: { name: 'Salt', unit: 'kg' } }), res, (e) => { throw e; },
    );
    assert.equal(await StockLog.countDocuments({}), 0);
    await assertInvariant();
  });

  it('(c) name and unit are required', async () => {
    for (const body of [{ unit: 'kg' }, { name: 'Paneer' }]) {
      const res = mockRes();
      await ctrl.createIngredientHandler(mockReq({ body }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 400);
    }
  });

  it('(d) the new v2 fields default when not supplied', async () => {
    const res = mockRes();
    await ctrl.createIngredientHandler(
      mockReq({ body: { name: 'Onion', unit: 'kg' } }), res, (e) => { throw e; },
    );
    const doc = await Ingredient.findById(res.body._id).lean();
    assert.equal(doc.yieldPercent, 100);
    assert.equal(doc.location, 'unassigned');
    assert.equal(doc.countCadence, 'weekly');
    assert.equal(doc.kind, 'bought');
  });

  it('(e) restaurantId in the body cannot redirect the write', async () => {
    const foreign = new mongoose.Types.ObjectId();
    const res = mockRes();
    await ctrl.createIngredientHandler(
      mockReq({ body: { name: 'Paneer', unit: 'kg', restaurantId: String(foreign) } }),
      res, (e) => { throw e; },
    );
    const doc = await Ingredient.findById(res.body._id).lean();
    assert.equal(String(doc.restaurantId), String(RID));
  });
});

describe('updateIngredient', () => {
  it('(f) the three new v2 fields are editable', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg' });
    const res = mockRes();
    await ctrl.updateIngredient(
      mockReq({
        params: { ingredientId: String(ing._id) },
        body: { yieldPercent: 85, location: 'dry-store', countCadence: 'monthly' },
      }), res, (e) => { throw e; },
    );
    const doc = await Ingredient.findById(ing._id).lean();
    assert.equal(doc.yieldPercent, 85);
    assert.equal(doc.location, 'dry-store');
    assert.equal(doc.countCadence, 'monthly');
  });

  it('(g) stock is NOT editable here — it moves only through the ledger', async () => {
    const ing = await ledger.createIngredient(RID, { name: 'Paneer', unit: 'kg', stock: 5 });
    const res = mockRes();
    await ctrl.updateIngredient(
      mockReq({ params: { ingredientId: String(ing._id) }, body: { stock: 999 } }),
      res, (e) => { throw e; },
    );
    const doc = await Ingredient.findById(ing._id).lean();
    assert.equal(doc.stock, 5, 'stock must be unreachable from the details form');
    await assertInvariant();
  });

  it('(h) a cost change from the details form appends a history row', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Paneer', unit: 'kg', cost: 300 });
    await ctrl.updateIngredient(
      mockReq({ params: { ingredientId: String(ing._id) }, body: { cost: 350 } }),
      mockRes(), (e) => { throw e; },
    );
    const doc = await Ingredient.findById(ing._id).lean();
    assert.equal(doc.cost, 350);
    assert.equal(doc.costHistory.length, 1);
    assert.equal(doc.costHistory[0].source, 'edit');
  });

  it('(i) an out-of-range yieldPercent is refused', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg' });
    for (const yieldPercent of [0, 101, -5]) {
      const res = mockRes();
      await ctrl.updateIngredient(
        mockReq({ params: { ingredientId: String(ing._id) }, body: { yieldPercent } }),
        res, (e) => { throw e; },
      );
      assert.equal(res.statusCode, 400, `yieldPercent ${yieldPercent} should be refused`);
    }
  });

  it('(j) an unknown countCadence is refused', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg' });
    const res = mockRes();
    await ctrl.updateIngredient(
      mockReq({ params: { ingredientId: String(ing._id) }, body: { countCadence: 'hourly' } }),
      res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 400);
  });

  it('(k) another restaurant\'s ingredient is not found', async () => {
    const other = await Ingredient.create({
      restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs', unit: 'kg',
    });
    const res = mockRes();
    await ctrl.updateIngredient(
      mockReq({ params: { ingredientId: String(other._id) }, body: { location: 'bar' } }),
      res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 404);
  });
});

describe('deleteIngredient', () => {
  it('(l) an ingredient used by a recipe is soft-deleted, not removed', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Paneer', unit: 'kg' });
    await Recipe.create({
      restaurantId: RID, scope: 'item', match: String(new mongoose.Types.ObjectId()),
      lines: [{ ingredientId: ing._id, qty: 0.2, unit: 'kg' }],
    });

    const res = mockRes();
    await ctrl.deleteIngredient(
      mockReq({ params: { ingredientId: String(ing._id) } }), res, (e) => { throw e; },
    );
    assert.equal(res.body.softDeleted, true);
    const doc = await Ingredient.findById(ing._id).lean();
    assert.ok(doc, 'the document must survive');
    assert.equal(doc.isActive, false);
  });

  it('(m) an ingredient with ledger history is soft-deleted', async () => {
    const ing = await ledger.createIngredient(RID, { name: 'Rice', unit: 'kg', stock: 3 });
    const res = mockRes();
    await ctrl.deleteIngredient(
      mockReq({ params: { ingredientId: String(ing._id) } }), res, (e) => { throw e; },
    );
    assert.equal(res.body.softDeleted, true);
    assert.equal((await Ingredient.findById(ing._id).lean()).isActive, false);
    await assertInvariant();
  });

  it('(n) an unreferenced, never-stocked ingredient is hard-deleted', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Typo', unit: 'kg' });
    const res = mockRes();
    await ctrl.deleteIngredient(
      mockReq({ params: { ingredientId: String(ing._id) } }), res, (e) => { throw e; },
    );
    assert.equal(res.body.softDeleted, false);
    assert.equal(await Ingredient.findById(ing._id).lean(), null);
  });

  it('(o) a mix with a production recipe of its own is soft-deleted', async () => {
    const mix = await Ingredient.create({ restaurantId: RID, name: 'Sambar', unit: 'litre', kind: 'made' });
    const dal = await Ingredient.create({ restaurantId: RID, name: 'Dal', unit: 'kg' });
    await Recipe.create({
      restaurantId: RID, scope: 'production', match: String(mix._id), yield: 4,
      lines: [{ ingredientId: dal._id, qty: 0.5, unit: 'kg' }],
    });

    const res = mockRes();
    await ctrl.deleteIngredient(
      mockReq({ params: { ingredientId: String(mix._id) } }), res, (e) => { throw e; },
    );
    assert.equal(res.body.softDeleted, true);
    assert.ok(await Ingredient.findById(mix._id).lean());
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd server && node --test src/controllers/v2/ingredient.controller.test.js
```

Expected: FAIL — `Cannot find module './ingredient.controller.js'`.

- [ ] **Step 3: Write the controller**

Create `server/src/controllers/v2/ingredient.controller.js`:

```js
import Ingredient from '../../models/v2/Ingredient.js';
import StockLog from '../../models/v2/StockLog.js';
import Recipe from '../../models/v2/Recipe.js';
import { createIngredient } from '../../services/v2/stockLedger.service.js';
import { assertRestaurantMatch } from './stock.controller.js';

const CADENCES = new Set(['daily', 'weekly', 'monthly', 'never']);
const COST_HISTORY_LIMIT = 50;

function bad(res, message) {
  return res.status(400).json({ error: message });
}

/**
 * POST /ingredients.
 *
 * Delegates to the ledger service rather than calling Ingredient.create: an
 * opening balance must arrive as a `purchase` row, because an ingredient with
 * stock and no ledger row is precisely the defect that made the legacy register
 * reopen destructive (spec §3.3).
 */
export async function createIngredientHandler(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);

    const name = String(req.body?.name || '').trim();
    const unit = String(req.body?.unit || '').trim();
    if (!name) return bad(res, 'Name is required');
    if (!unit) return bad(res, 'Unit is required');

    const cadence = req.body?.countCadence;
    if (cadence !== undefined && !CADENCES.has(cadence)) return bad(res, 'Unknown count cadence');

    const yieldPercent = req.body?.yieldPercent;
    if (yieldPercent !== undefined && !(Number(yieldPercent) >= 1 && Number(yieldPercent) <= 100)) {
      return bad(res, 'Yield must be between 1 and 100');
    }

    // Whitelisted, not spread: `restaurantId` from a request body must never be
    // able to redirect the write, and `stock` is an opening balance the service
    // turns into a ledger row, never a field written directly.
    const doc = await createIngredient(restaurantId, {
      name,
      unit,
      kind: req.body?.kind === 'made' ? 'made' : 'bought',
      purchaseUnit: req.body?.purchaseUnit,
      packSize: req.body?.packSize,
      packLabel: req.body?.packLabel,
      cost: Number(req.body?.cost) || 0,
      par: Number(req.body?.par) || 0,
      yieldPercent: yieldPercent === undefined ? 100 : Number(yieldPercent),
      location: req.body?.location || 'unassigned',
      countCadence: cadence || 'weekly',
      isPackaging: !!req.body?.isPackaging,
      category: req.body?.category || 'Other',
      categoryId: req.body?.categoryId || null,
      supplierId: req.body?.supplierId || undefined,
      stock: Number(req.body?.stock) || 0,
    });

    res.status(201).json({ _id: String(doc._id), name: doc.name, unit: doc.unit, stock: doc.stock });
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /ingredients/:ingredientId — "Edit details".
 *
 * `stock` is deliberately absent from the whitelist. A details form that could
 * set a number would be a second write path around the ledger, which is the one
 * thing this redesign exists to prevent — Count it is how a figure is corrected.
 */
export async function updateIngredient(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);

    const b = req.body || {};
    if (b.countCadence !== undefined && !CADENCES.has(b.countCadence)) {
      return bad(res, 'Unknown count cadence');
    }
    if (b.yieldPercent !== undefined && !(Number(b.yieldPercent) >= 1 && Number(b.yieldPercent) <= 100)) {
      return bad(res, 'Yield must be between 1 and 100');
    }
    if (b.name !== undefined && !String(b.name).trim()) return bad(res, 'Name is required');

    const existing = await Ingredient.findOne({ _id: req.params.ingredientId, restaurantId })
      .select('cost')
      .lean();
    if (!existing) return res.status(404).json({ error: 'Ingredient not found' });

    const set = {};
    for (const key of [
      'name', 'unit', 'purchaseUnit', 'packLabel', 'location',
      'countCadence', 'category', 'categoryId', 'supplierId',
    ]) {
      if (b[key] !== undefined) set[key] = b[key];
    }
    for (const key of ['packSize', 'par', 'yieldPercent']) {
      if (b[key] !== undefined) set[key] = Number(b[key]);
    }
    if (b.isPackaging !== undefined) set.isPackaging = !!b.isPackaging;

    const update = { $set: set };

    const newCost = Number(b.cost);
    if (b.cost !== undefined && Number.isFinite(newCost) && newCost >= 0
        && newCost !== (Number(existing.cost) || 0)) {
      set.cost = newCost;
      update.$push = {
        costHistory: {
          $each: [{ cost: newCost, at: new Date(), source: 'edit', performedBy: req.user?.id }],
          $slice: -COST_HISTORY_LIMIT,
        },
      };
    }

    await Ingredient.updateOne({ _id: req.params.ingredientId, restaurantId }, update);
    const doc = await Ingredient.findById(req.params.ingredientId).lean();
    res.json({ ok: true, ingredient: doc });
  } catch (err) {
    next(err);
  }
}

/**
 * DELETE /ingredients/:ingredientId (spec §6).
 *
 * Referenced means "a recipe line points at it" or "it has ledger history".
 * Either way the row has to survive, or a recipe silently loses a component and
 * the Stock Report grows rows attributed to nothing. What is left for a hard
 * delete is the genuinely disposable case: created by mistake, never stocked,
 * never used — where keeping a tombstone would just be clutter.
 */
export async function deleteIngredient(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const ingredientId = req.params.ingredientId;

    const existing = await Ingredient.findOne({ _id: ingredientId, restaurantId }).select('_id').lean();
    if (!existing) return res.status(404).json({ error: 'Ingredient not found' });

    const [usedAsLine, isMadeByRecipe, hasHistory] = await Promise.all([
      Recipe.exists({ restaurantId, 'lines.ingredientId': ingredientId }),
      Recipe.exists({ restaurantId, scope: 'production', match: String(ingredientId) }),
      StockLog.exists({ restaurantId, ingredientId }),
    ]);

    if (usedAsLine || isMadeByRecipe || hasHistory) {
      await Ingredient.updateOne({ _id: ingredientId, restaurantId }, { $set: { isActive: false } });
      return res.json({ ok: true, softDeleted: true });
    }

    await Ingredient.deleteOne({ _id: ingredientId, restaurantId });
    res.json({ ok: true, softDeleted: false });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 4: Wire the routes**

In `server/src/routes/v2/stock.routes.js`, add the import and three routes:

```js
import * as ingredients from '../../controllers/v2/ingredient.controller.js';
```

```js
router.post('/ingredients', ...guards, ingredients.createIngredientHandler);
router.patch('/ingredients/:ingredientId', ...guards, ingredients.updateIngredient);
router.delete('/ingredients/:ingredientId', ...guards, ingredients.deleteIngredient);
```

- [ ] **Step 5: Run the tests to verify they pass**

```bash
cd server && node --test src/controllers/v2/ingredient.controller.test.js
```

Expected: PASS, 15/15.

- [ ] **Step 6: Run every v2 server test together**

```bash
cd server && node --test --test-timeout=120000 src/controllers/v2/ src/services/v2/ src/models/v2/
```

Expected: all green. If it stalls, re-run the stalled file with `--test-concurrency=1`.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/v2/ingredient.controller.js \
        server/src/controllers/v2/ingredient.controller.test.js \
        server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory-v2): ingredient create/edit, and a delete that stops orphaning recipes"
```

---

### Task 7: Legacy inbound writers refuse on a v2 outlet

**Files:**
- Modify: `server/src/controllers/dailyStock.controller.js`
- Modify: `server/src/controllers/inventory.controller.js`
- Test: `server/src/controllers/v2/legacyRefusal.test.js`

**Interfaces:**
- Consumes: `isInventoryV2` from `services/v2/inventoryFlag.js`.
- Produces: no new exports — five existing handlers gain an early return.

**Why this is a task and not a footnote.** Slice 3 gives a v2 outlet four ways to put stock in. Three others still exist and still work: the daily register, purchase-order receive, and quick purchase from an Expense. On a v2 outlet each writes the **legacy** `Ingredient` collection, which nothing v2 reads. No error is raised, the screen says it saved, and the two numbers drift apart with no signal at all. A refusal is recoverable — the operator uses Add stock instead. Silent divergence is discovered weeks later, as a stocktake that cannot be explained.

The guard shape is the one Slice 2 established in `menu.controller.resetAllStock`: check the flag at the top, return a 409 naming the screen to use instead.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/v2/legacyRefusal.test.js`:

```js
import { describe, it, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, dailyStock, inv, flag;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'legacyRefusalTest' });
  Restaurant = (await import('../../models/Restaurant.js')).default;
  dailyStock = await import('../dailyStock.controller.js');
  inv = await import('../inventory.controller.js');
  flag = await import('../../services/v2/inventoryFlag.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Restaurant.deleteMany({});
  flag.__clearFlagCache();
});

function mockRes() {
  return {
    body: null,
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

/** A restaurant on v2, and the request shape every one of these handlers takes. */
async function v2Restaurant() {
  const r = await Restaurant.create({
    name: 'V2 Outlet', flags: { inventoryV2: true },
  });
  return r;
}

const reqFor = (rid, over = {}) => ({
  params: { restaurantId: String(rid), date: '2026-08-10', ...(over.params || {}) },
  query: {},
  body: over.body || {},
  user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()) },
});

const CASES = [
  ['patchDailyStock', () => dailyStock.patchDailyStock],
  ['submitDailyStock', () => dailyStock.submitDailyStock],
  ['reopenDailyStock', () => dailyStock.reopenDailyStock],
  ['receivePurchaseOrder', () => inv.receivePurchaseOrder],
  ['quickPurchase', () => inv.quickPurchase],
];

describe('legacy inbound writers on a v2 outlet', () => {
  for (const [name, get] of CASES) {
    it(`(${name}) refuses with 409 and names the replacement`, async () => {
      const r = await v2Restaurant();
      const res = mockRes();
      await get()(reqFor(r._id), res, (e) => { throw e; });
      assert.equal(res.statusCode, 409, `${name} must refuse on a v2 outlet`);
      assert.match(res.body.error, /new inventory/i);
    });
  }

  it('(legacy outlet) the same handlers are not blocked when the flag is off', async () => {
    const r = await Restaurant.create({ name: 'Legacy Outlet', flags: {} });
    const res = mockRes();
    // Reaching past the guard is enough — whatever it does next is legacy
    // behaviour this slice must not change. A 409 here would be the regression.
    await dailyStock.patchDailyStock(reqFor(r._id), res, () => {});
    assert.notEqual(res.statusCode, 409);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd server && node --test src/controllers/v2/legacyRefusal.test.js
```

Expected: FAIL — the handlers do not refuse; assertions on `409` fail.

- [ ] **Step 3: Add the guard to the daily-stock handlers**

In `server/src/controllers/dailyStock.controller.js`, add the import at the top:

```js
import { isInventoryV2 } from '../services/v2/inventoryFlag.js';
```

Then add this helper below the imports:

```js
/**
 * The daily register writes the LEGACY ingredient collection. On a v2 outlet
 * nothing reads it, so a submit here would report success and quietly drift the
 * two systems apart — the failure mode is a stocktake nobody can explain weeks
 * later. Refuse until Slice 4 rebuilds the register on v2.
 */
async function refuseIfInventoryV2(req, res) {
  if (!(await isInventoryV2(req.params.restaurantId))) return false;
  res.status(409).json({
    error: 'This outlet is on the new inventory. Use All stock — Count it — to record a count.',
  });
  return true;
}
```

Add the first line of the `try` block in `patchDailyStock`, `submitDailyStock` and `reopenDailyStock`:

```js
    if (await refuseIfInventoryV2(req, res)) return;
```

- [ ] **Step 4: Add the guard to the purchase handlers**

In `server/src/controllers/inventory.controller.js`, add the import:

```js
import { isInventoryV2 } from '../services/v2/inventoryFlag.js';
```

and the helper:

```js
/**
 * PO receive and quick purchase both raise LEGACY ingredient stock. On a v2
 * outlet that number is invisible to every v2 screen and to the deduction
 * engine, so the write is worse than useless — it is a silent divergence.
 * Refuse until Slice 6 moves purchasing onto v2.
 */
async function refuseIfInventoryV2(req, res) {
  if (!(await isInventoryV2(req.params.restaurantId))) return false;
  res.status(409).json({
    error: 'This outlet is on the new inventory. Use All stock — Add stock — to record a delivery.',
  });
  return true;
}
```

Add the same first line to the `try` blocks of `receivePurchaseOrder` and `quickPurchase`:

```js
    if (await refuseIfInventoryV2(req, res)) return;
```

- [ ] **Step 5: Run the tests to verify they pass**

```bash
cd server && node --test src/controllers/v2/legacyRefusal.test.js
```

Expected: PASS, 6/6.

- [ ] **Step 6: Prove legacy outlets are untouched**

This is the task with the largest blast radius if the guard is wrong — every outlet uses these handlers. Run the legacy suites that cover them:

```bash
cd server && node --test --test-timeout=120000 \
  src/controllers/dailyStock*.test.js src/controllers/inventory*.test.js src/controllers/quickPurchase*.test.js
```

Expected: no new failures against the pre-task baseline. `quickPurchase` has known pre-existing failures — confirm the count is unchanged, not zero.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/dailyStock.controller.js \
        server/src/controllers/inventory.controller.js \
        server/src/controllers/v2/legacyRefusal.test.js
git commit -m "fix(inventory-v2): legacy inbound writers refuse rather than diverge on a v2 outlet"
```

---

### Task 8: The client API module and the All stock list

**Files:**
- Create: `client/src/api/stockV2.js`
- Create: `client/src/pages/owner/inventory/v2/AllStockV2.jsx`
- Test: `client/src/pages/owner/inventory/v2/__tests__/allStockV2.test.jsx`

**Interfaces:**
- Consumes: `axiosInstance` (default export, `client/src/api/axiosInstance.js`); `useRestaurant` from `client/src/context/RestaurantContext.jsx`.
- Produces: from `stockV2.js` — `listStock(rid)`, `ingredientHistory(rid, id)`, `countStock(rid, id, body)`, `addStock(rid, id, body)`, `wasteStock(rid, id, body)`, `previewProduce(rid, id)`, `produceStock(rid, id, body)`, `createIngredient(rid, body)`, `updateIngredient(rid, id, body)`, `deleteIngredient(rid, id)`. From `AllStockV2.jsx` — the default-exported screen.

**The screen is one list, not a dashboard.** Spec §5.2 folds the stock overview *and* the alerts inbox into a single "Low or out" group at the top. The server already sorts that way (Task 1), so the client renders the order it is given and never re-sorts — a client sort is how the group silently stops being first when someone adds a filter.

- [ ] **Step 1: Write the failing test**

Create `client/src/pages/owner/inventory/v2/__tests__/allStockV2.test.jsx`:

```jsx
/**
 * All stock (v2) — the home list.
 *
 * Assertions:
 *   1. Rows render in the order the server returned them — no client re-sort
 *   2. The Low-or-out summary reflects the server's counts
 *   3. Search filters by name and reports "Showing N of M"
 *   4. A mix is marked; a bought ingredient is not
 *   5. Tapping a row opens the action sheet for that row
 *   6. No emoji in rendered output
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mockGet = vi.fn();
const mockPost = vi.fn(() => Promise.resolve({ data: {} }));

vi.mock('../../../../../api/axiosInstance.js', () => ({
  default: {
    get: (...args) => mockGet(...args),
    post: (...args) => mockPost(...args),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    delete: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

vi.mock('../../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'rest-1', name: 'Test Cafe', flags: { inventoryV2: true } }),
}));

const ROWS = [
  { _id: 'i1', name: 'Rice', unit: 'kg', kind: 'bought', stock: 0, par: 2, cost: 60, status: 'out', value: 0, location: 'dry-store', countCadence: 'weekly', yieldPercent: 100, isPackaging: false },
  { _id: 'i2', name: 'Paneer', unit: 'kg', kind: 'bought', stock: 4, par: 5, cost: 300, status: 'low', value: 1200, location: 'walk-in', countCadence: 'daily', yieldPercent: 100, isPackaging: false },
  { _id: 'i3', name: 'Sambar', unit: 'litre', kind: 'made', stock: 12, par: 4, cost: 40, status: 'ok', value: 480, location: 'prep-line', countCadence: 'daily', yieldPercent: 100, isPackaging: false },
];

const PAYLOAD = {
  rows: ROWS,
  summary: { total: 3, outCount: 1, lowCount: 1, valueOnShelf: 1680 },
};

import AllStockV2 from '../AllStockV2.jsx';

beforeEach(() => {
  vi.clearAllMocks();
  mockGet.mockResolvedValue({ data: PAYLOAD });
});

describe('AllStockV2', () => {
  it('renders rows in the server order', async () => {
    render(<AllStockV2 />);
    await waitFor(() => expect(screen.getByText('Rice')).toBeInTheDocument());
    const names = screen.getAllByTestId('stock-row-name').map((n) => n.textContent);
    expect(names).toEqual(['Rice', 'Paneer', 'Sambar']);
  });

  it('shows the low-or-out summary from the server', async () => {
    render(<AllStockV2 />);
    await waitFor(() => expect(screen.getByTestId('summary-out')).toHaveTextContent('1'));
    expect(screen.getByTestId('summary-low')).toHaveTextContent('1');
  });

  it('filters by name and reports how many of how many are showing', async () => {
    render(<AllStockV2 />);
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());

    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: 'pan' } });

    expect(screen.getByText('Paneer')).toBeInTheDocument();
    expect(screen.queryByText('Rice')).not.toBeInTheDocument();
    expect(screen.getByTestId('showing-count')).toHaveTextContent('Showing 1 of 3');
  });

  it('marks a mix and leaves a bought ingredient unmarked', async () => {
    render(<AllStockV2 />);
    await waitFor(() => expect(screen.getByText('Sambar')).toBeInTheDocument());
    expect(screen.getByTestId('kind-badge-i3')).toHaveTextContent(/mix/i);
    expect(screen.queryByTestId('kind-badge-i2')).not.toBeInTheDocument();
  });

  it('opens the action sheet for the row that was tapped', async () => {
    render(<AllStockV2 />);
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('stock-row-i2'));

    const sheet = await screen.findByRole('dialog');
    expect(sheet).toHaveTextContent('Paneer');
    expect(screen.getByRole('button', { name: /count it/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /add stock/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /log waste/i })).toBeInTheDocument();
  });

  it('renders no emoji', async () => {
    const { container } = render(<AllStockV2 />);
    await waitFor(() => expect(screen.getByText('Rice')).toBeInTheDocument());
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/allStockV2.test.jsx
```

Expected: FAIL — `Failed to resolve import "../AllStockV2.jsx"`.

- [ ] **Step 3: Write the API module**

Create `client/src/api/stockV2.js`:

```js
import axios from './axiosInstance.js';

/**
 * Every inventory v2 call, in one place.
 *
 * The base path carries the `/v2` segment because the legacy endpoints are still
 * live for flag-off outlets — the two must never be reachable through the same
 * helper, or a screen would silently read one system and write the other.
 */
const base = (rid) => `/restaurants/${rid}/inventory/v2`;

export const listStock = (rid) => axios.get(`${base(rid)}/stock`);
export const ingredientHistory = (rid, id) => axios.get(`${base(rid)}/stock/${id}/history`);

export const countStock = (rid, id, body) => axios.post(`${base(rid)}/stock/${id}/count`, body);
export const addStock = (rid, id, body) => axios.post(`${base(rid)}/stock/${id}/add`, body);
export const wasteStock = (rid, id, body) => axios.post(`${base(rid)}/stock/${id}/waste`, body);

export const previewProduce = (rid, id) => axios.get(`${base(rid)}/stock/${id}/produce`);
export const produceStock = (rid, id, body) => axios.post(`${base(rid)}/stock/${id}/produce`, body);

export const createIngredient = (rid, body) => axios.post(`${base(rid)}/ingredients`, body);
export const updateIngredient = (rid, id, body) => axios.patch(`${base(rid)}/ingredients/${id}`, body);
export const deleteIngredient = (rid, id) => axios.delete(`${base(rid)}/ingredients/${id}`);
```

- [ ] **Step 4: Write the list screen**

Create `client/src/pages/owner/inventory/v2/AllStockV2.jsx`:

```jsx
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRestaurant } from '../../../../context/RestaurantContext.jsx';
import { listStock } from '../../../../api/stockV2.js';
import StockRowSheet from './StockRowSheet.jsx';

/** Inline SVG — the client has no icon library and emoji are not permitted. */
function SearchIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6"
         className="h-4 w-4" aria-hidden="true">
      <circle cx="9" cy="9" r="6" />
      <path d="M13.5 13.5 17 17" strokeLinecap="round" />
    </svg>
  );
}

const STATUS_STYLE = {
  out: 'bg-red-50 text-red-700 border-red-200',
  low: 'bg-amber-50 text-amber-800 border-amber-200',
  ok: 'bg-slate-50 text-slate-600 border-slate-200',
};
const STATUS_LABEL = { out: 'Out', low: 'Low', ok: '' };

const fmt = (n) => {
  const v = Number(n) || 0;
  return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, '');
};

/**
 * All stock — the inventory home screen (spec §5).
 *
 * Phone-first: this is read standing in a walk-in. The server decides the order
 * (out, then low, then everything by name) and the client renders exactly that.
 * Re-sorting here is how the Low-or-out group stops being first the moment
 * someone adds a filter.
 */
export default function AllStockV2() {
  const restaurant = useRestaurant();
  const rid = restaurant?._id;

  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({ total: 0, outCount: 0, lowCount: 0, valueOnShelf: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [openRow, setOpenRow] = useState(null);

  const load = useCallback(async () => {
    if (!rid) return;
    setLoading(true);
    setError('');
    try {
      const { data } = await listStock(rid);
      setRows(data.rows || []);
      setSummary(data.summary || { total: 0, outCount: 0, lowCount: 0, valueOnShelf: 0 });
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not load stock');
    } finally {
      setLoading(false);
    }
  }, [rid]);

  useEffect(() => { load(); }, [load]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => r.name.toLowerCase().includes(q));
  }, [rows, query]);

  return (
    <div className="mx-auto w-full max-w-2xl px-3 pb-24 pt-4">
      <h1 className="text-lg font-semibold text-slate-900">All stock</h1>

      <div className="mt-3 grid grid-cols-3 gap-2">
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2">
          <div className="text-xs text-red-700">Out</div>
          <div data-testid="summary-out" className="text-lg font-semibold text-red-800">{summary.outCount}</div>
        </div>
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
          <div className="text-xs text-amber-800">Low</div>
          <div data-testid="summary-low" className="text-lg font-semibold text-amber-900">{summary.lowCount}</div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
          <div className="text-xs text-slate-500">On shelf</div>
          <div className="text-lg font-semibold text-slate-800">₹{fmt(summary.valueOnShelf)}</div>
        </div>
      </div>

      <label className="mt-3 flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
        <span className="text-slate-400"><SearchIcon /></span>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search stock"
          className="w-full bg-transparent text-sm outline-none"
        />
      </label>

      {query.trim() && (
        <p data-testid="showing-count" className="mt-2 text-xs text-slate-500">
          Showing {shown.length} of {rows.length}
        </p>
      )}

      {error && <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {loading && <p className="mt-4 text-sm text-slate-500">Loading…</p>}
      {!loading && !error && shown.length === 0 && (
        <p className="mt-6 text-sm text-slate-500">Nothing here yet.</p>
      )}

      <ul className="mt-3 space-y-2">
        {shown.map((row) => (
          <li key={row._id}>
            <button
              type="button"
              data-testid={`stock-row-${row._id}`}
              onClick={() => setOpenRow(row)}
              className="flex min-h-[56px] w-full items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left active:bg-slate-50"
            >
              <span className="min-w-0">
                <span className="flex items-center gap-2">
                  <span data-testid="stock-row-name" className="truncate text-sm font-medium text-slate-900">
                    {row.name}
                  </span>
                  {row.kind === 'made' && (
                    <span data-testid={`kind-badge-${row._id}`}
                          className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-slate-500">
                      mix
                    </span>
                  )}
                </span>
                <span className="mt-0.5 block text-xs text-slate-500">
                  {fmt(row.stock)} {row.unit}
                  {row.par > 0 && <> · par {fmt(row.par)}</>}
                </span>
              </span>
              {STATUS_LABEL[row.status] && (
                <span className={`shrink-0 rounded border px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[row.status]}`}>
                  {STATUS_LABEL[row.status]}
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>

      {openRow && (
        <StockRowSheet
          row={openRow}
          restaurantId={rid}
          onClose={() => setOpenRow(null)}
          onChanged={() => { setOpenRow(null); load(); }}
        />
      )}
    </div>
  );
}
```

- [ ] **Step 5: Run the test — it should still fail on the missing sheet**

```bash
cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/allStockV2.test.jsx
```

Expected: FAIL — `Failed to resolve import "./StockRowSheet.jsx"`. Task 9 supplies it; the list tests pass at the end of that task. Commit the list now so the two stay reviewable apart.

- [ ] **Step 6: Commit**

```bash
git add client/src/api/stockV2.js client/src/pages/owner/inventory/v2/AllStockV2.jsx \
        client/src/pages/owner/inventory/v2/__tests__/allStockV2.test.jsx
git commit -m "feat(inventory-v2): All stock list screen and the v2 client API"
```

---

### Task 9: The sheet shell and the row action menu

**Files:**
- Create: `client/src/pages/owner/inventory/v2/SheetShell.jsx`
- Create: `client/src/pages/owner/inventory/v2/StockRowSheet.jsx`
- Test: `client/src/pages/owner/inventory/v2/__tests__/stockRowSheet.test.jsx`

**Interfaces:**
- Produces: `SheetShell({ title, subtitle, onClose, children })` — bottom sheet on phones, centred dialog from `sm:` up, `role="dialog"`, Esc closes, backdrop click closes. `StockRowSheet({ row, restaurantId, onClose, onChanged })` — the action menu, which swaps itself for one of the five action sheets on selection.

**This is the collapsing move (spec §5.1).** Take stock, Restock and Log waste stop being screens because the operator already knew which ingredient they meant when they tapped the row. Everything below is one ingredient's menu.

**Produce appears only for a mix.** A bought ingredient has no production recipe, and offering the action would produce a 400 the operator cannot act on.

- [ ] **Step 1: Write the failing test**

Create `client/src/pages/owner/inventory/v2/__tests__/stockRowSheet.test.jsx`:

```jsx
/**
 * The row action sheet — the collapsing move (spec §5.1).
 *
 * Assertions:
 *   1. It names the ingredient and its current figure
 *   2. Four actions for a bought ingredient; five for a mix
 *   3. Produce is absent for a bought ingredient
 *   4. Esc and the backdrop both close it
 *   5. Choosing an action swaps the menu for that action's sheet
 *   6. No emoji
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('../../../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: { yield: 1, unit: 'litre', lines: [] } })),
    post: vi.fn(() => Promise.resolve({ data: {} })),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    delete: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

import StockRowSheet from '../StockRowSheet.jsx';

const BOUGHT = { _id: 'i2', name: 'Paneer', unit: 'kg', kind: 'bought', stock: 4, par: 5, cost: 300 };
const MIX = { _id: 'i3', name: 'Sambar', unit: 'litre', kind: 'made', stock: 12, par: 4, cost: 40 };

const noop = () => {};

beforeEach(() => vi.clearAllMocks());

describe('StockRowSheet', () => {
  it('names the ingredient and its current figure', () => {
    render(<StockRowSheet row={BOUGHT} restaurantId="rest-1" onClose={noop} onChanged={noop} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Paneer');
    expect(dialog).toHaveTextContent('4 kg');
  });

  it('offers four actions for a bought ingredient', () => {
    render(<StockRowSheet row={BOUGHT} restaurantId="rest-1" onClose={noop} onChanged={noop} />);
    expect(screen.getByRole('button', { name: /count it/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /add stock/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /log waste/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /edit details/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /produce/i })).not.toBeInTheDocument();
  });

  it('offers Produce as well for a mix', () => {
    render(<StockRowSheet row={MIX} restaurantId="rest-1" onClose={noop} onChanged={noop} />);
    expect(screen.getByRole('button', { name: /produce/i })).toBeInTheDocument();
  });

  it('closes on Escape', () => {
    const onClose = vi.fn();
    render(<StockRowSheet row={BOUGHT} restaurantId="rest-1" onClose={onClose} onChanged={noop} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('closes on a backdrop click', () => {
    const onClose = vi.fn();
    render(<StockRowSheet row={BOUGHT} restaurantId="rest-1" onClose={onClose} onChanged={noop} />);
    fireEvent.click(screen.getByTestId('sheet-backdrop'));
    expect(onClose).toHaveBeenCalled();
  });

  it('swaps the menu for the Count it sheet', () => {
    render(<StockRowSheet row={BOUGHT} restaurantId="rest-1" onClose={noop} onChanged={noop} />);
    fireEvent.click(screen.getByRole('button', { name: /count it/i }));
    expect(screen.getByText(/should be/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /log waste/i })).not.toBeInTheDocument();
  });

  it('renders no emoji', () => {
    const { container } = render(
      <StockRowSheet row={MIX} restaurantId="rest-1" onClose={noop} onChanged={noop} />,
    );
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/stockRowSheet.test.jsx
```

Expected: FAIL — `Failed to resolve import "../StockRowSheet.jsx"`.

- [ ] **Step 3: Write the shell**

Create `client/src/pages/owner/inventory/v2/SheetShell.jsx`:

```jsx
import { useEffect } from 'react';

/**
 * The chrome every action sheet shares — backdrop, dialog role, Esc, the
 * bottom-sheet-on-phone / centred-dialog-on-desktop split.
 *
 * Written once because five copies of modal chrome is five chances to forget the
 * Esc handler, and because a sheet that cannot be dismissed one-handed is
 * useless in a walk-in.
 */
export default function SheetShell({ title, subtitle, onClose, children }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <>
      <div
        data-testid="sheet-backdrop"
        onClick={onClose}
        className="fixed inset-0 z-40 bg-black/40"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="fixed inset-x-0 bottom-0 z-50 max-h-[85vh] overflow-y-auto rounded-t-2xl bg-white p-4 shadow-xl
                   sm:inset-0 sm:m-auto sm:h-fit sm:max-w-sm sm:rounded-2xl"
      >
        <div className="mb-3">
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
        </div>
        {children}
      </div>
    </>
  );
}
```

- [ ] **Step 4: Write the action menu**

Create `client/src/pages/owner/inventory/v2/StockRowSheet.jsx`:

```jsx
import { useState } from 'react';
import SheetShell from './SheetShell.jsx';
import CountItSheet from './CountItSheet.jsx';
import AddStockSheet from './AddStockSheet.jsx';
import LogWasteSheet from './LogWasteSheet.jsx';
import ProduceSheet from './ProduceSheet.jsx';
import IngredientDetailsSheet from './IngredientDetailsSheet.jsx';

const fmt = (n) => {
  const v = Number(n) || 0;
  return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, '');
};

/**
 * One ingredient's menu — the collapsing move of spec §5.1. Take stock, Restock
 * and Log waste stop being screens you navigate to and hunt inside, because by
 * the time this opens the operator has already said which ingredient they meant.
 *
 * Produce is offered only for a mix: a bought ingredient has no production
 * recipe, and the action would return a 400 nobody can act on.
 */
export default function StockRowSheet({ row, restaurantId, onClose, onChanged }) {
  const [action, setAction] = useState(null);

  const shared = { row, restaurantId, onClose, onChanged, onBack: () => setAction(null) };

  if (action === 'count') return <CountItSheet {...shared} />;
  if (action === 'add') return <AddStockSheet {...shared} />;
  if (action === 'waste') return <LogWasteSheet {...shared} />;
  if (action === 'produce') return <ProduceSheet {...shared} />;
  if (action === 'edit') return <IngredientDetailsSheet {...shared} />;

  const actions = [
    ['count', 'Count it'],
    ['add', 'Add stock'],
    ['waste', 'Log waste'],
    ...(row.kind === 'made' ? [['produce', 'Produce']] : []),
    ['edit', 'Edit details'],
  ];

  return (
    <SheetShell
      title={row.name}
      subtitle={`${fmt(row.stock)} ${row.unit}${row.par > 0 ? ` · par ${fmt(row.par)}` : ''}`}
      onClose={onClose}
    >
      <div className="space-y-2">
        {actions.map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setAction(key)}
            className="min-h-[48px] w-full rounded-lg border border-slate-200 bg-white px-3 text-left text-sm font-medium text-slate-800 active:bg-slate-50"
          >
            {label}
          </button>
        ))}
      </div>
    </SheetShell>
  );
}
```

- [ ] **Step 5: Run both client suites — they fail on the missing action sheets**

```bash
cd client && npx vitest run src/pages/owner/inventory/v2/
```

Expected: FAIL — `Failed to resolve import "./CountItSheet.jsx"`. Tasks 10–12 supply the five sheets; both suites go green at the end of Task 12.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/inventory/v2/SheetShell.jsx \
        client/src/pages/owner/inventory/v2/StockRowSheet.jsx \
        client/src/pages/owner/inventory/v2/__tests__/stockRowSheet.test.jsx
git commit -m "feat(inventory-v2): sheet shell and the row action menu"
```

---

### Task 10: Count it and Add stock sheets

**Files:**
- Create: `client/src/pages/owner/inventory/v2/CountItSheet.jsx`
- Create: `client/src/pages/owner/inventory/v2/AddStockSheet.jsx`
- Test: `client/src/pages/owner/inventory/v2/__tests__/countAndAddSheets.test.jsx`

**Interfaces:**
- Consumes: `countStock`, `addStock` from `client/src/api/stockV2.js`; `SheetShell`.
- Produces: `CountItSheet({ row, restaurantId, onClose, onChanged, onBack })` and `AddStockSheet(…)` with the same props.

**Spec §5.5 is binding here:** the count screen says **"should be"**, never "expected". *"Paneer, should be 4.20 kg."*

**Neither sheet does arithmetic.** Count sends the counted figure; the server resolves it to a delta at write time. Add sends what arrived. A client that computed differences would reintroduce the race the ledger service was written to close.

- [ ] **Step 1: Write the failing test**

Create `client/src/pages/owner/inventory/v2/__tests__/countAndAddSheets.test.jsx`:

```jsx
/**
 * Count it and Add stock.
 *
 * Assertions:
 *   1. Count says "should be" with the current figure (spec §5.5)
 *   2. Count posts { counted } — never a delta the client worked out
 *   3. Count shows the resulting difference and calls onChanged
 *   4. Add posts { quantity, unit } and offers the sub-unit
 *   5. Add sends cost only when the operator entered one
 *   6. A server error is shown, and onChanged is NOT called
 *   7. No emoji
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mockPost = vi.fn();
vi.mock('../../../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: {} })),
    post: (...args) => mockPost(...args),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    delete: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

import CountItSheet from '../CountItSheet.jsx';
import AddStockSheet from '../AddStockSheet.jsx';

const ROW = { _id: 'i2', name: 'Paneer', unit: 'kg', kind: 'bought', stock: 4.2, par: 5, cost: 300 };
const noop = () => {};

beforeEach(() => {
  vi.clearAllMocks();
  mockPost.mockResolvedValue({ data: { was: 4.2, now: 3.8, delta: -0.4, unit: 'kg' } });
});

describe('CountItSheet', () => {
  it('says "should be" with the current figure', () => {
    render(<CountItSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    expect(screen.getByTestId('should-be')).toHaveTextContent('should be 4.2 kg');
    expect(screen.queryByText(/expected/i)).not.toBeInTheDocument();
  });

  it('posts the counted figure, not a delta', async () => {
    const onChanged = vi.fn();
    render(<CountItSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={onChanged} onBack={noop} />);

    fireEvent.change(screen.getByLabelText(/counted/i), { target: { value: '3.8' } });
    fireEvent.click(screen.getByRole('button', { name: /save count/i }));

    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    const [url, body] = mockPost.mock.calls[0];
    expect(url).toBe('/restaurants/rest-1/inventory/v2/stock/i2/count');
    expect(body).toEqual({ counted: 3.8, note: undefined });
    expect(body.delta).toBeUndefined();
  });

  it('reports the difference and tells the list to reload', async () => {
    const onChanged = vi.fn();
    render(<CountItSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={onChanged} onBack={noop} />);
    fireEvent.change(screen.getByLabelText(/counted/i), { target: { value: '3.8' } });
    fireEvent.click(screen.getByRole('button', { name: /save count/i }));

    await waitFor(() => expect(screen.getByTestId('count-result')).toHaveTextContent('-0.4'));
    expect(onChanged).toHaveBeenCalled();
  });

  it('shows a server error and does not reload the list', async () => {
    mockPost.mockRejectedValueOnce({ response: { data: { error: 'A count cannot be negative' } } });
    const onChanged = vi.fn();
    render(<CountItSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={onChanged} onBack={noop} />);
    fireEvent.change(screen.getByLabelText(/counted/i), { target: { value: '-1' } });
    fireEvent.click(screen.getByRole('button', { name: /save count/i }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('A count cannot be negative'));
    expect(onChanged).not.toHaveBeenCalled();
  });
});

describe('AddStockSheet', () => {
  it('posts quantity with the chosen unit', async () => {
    render(<AddStockSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);

    fireEvent.change(screen.getByLabelText(/how much arrived/i), { target: { value: '500' } });
    fireEvent.change(screen.getByLabelText(/unit/i), { target: { value: 'g' } });
    fireEvent.click(screen.getByRole('button', { name: /add stock/i }));

    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    const [url, body] = mockPost.mock.calls[0];
    expect(url).toBe('/restaurants/rest-1/inventory/v2/stock/i2/add');
    expect(body.quantity).toBe(500);
    expect(body.unit).toBe('g');
  });

  it('omits cost when the operator did not enter one', async () => {
    render(<AddStockSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    fireEvent.change(screen.getByLabelText(/how much arrived/i), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: /add stock/i }));

    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    expect(mockPost.mock.calls[0][1].cost).toBeUndefined();
  });

  it('sends cost when entered', async () => {
    render(<AddStockSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    fireEvent.change(screen.getByLabelText(/how much arrived/i), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText(/cost/i), { target: { value: '340' } });
    fireEvent.click(screen.getByRole('button', { name: /add stock/i }));

    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    expect(mockPost.mock.calls[0][1].cost).toBe(340);
  });

  it('renders no emoji', () => {
    const { container } = render(
      <AddStockSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />,
    );
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/countAndAddSheets.test.jsx
```

Expected: FAIL — `Failed to resolve import "../CountItSheet.jsx"`.

- [ ] **Step 3: Write Count it**

Create `client/src/pages/owner/inventory/v2/CountItSheet.jsx`:

```jsx
import { useState } from 'react';
import SheetShell from './SheetShell.jsx';
import { countStock } from '../../../../api/stockV2.js';

const fmt = (n) => {
  const v = Number(n) || 0;
  return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, '');
};

/**
 * "Count it" — the row action that replaces the Take today's stock screen.
 *
 * The wording is fixed by spec §5.5: "should be", not "expected". It is what a
 * person says out loud at a shelf, and the difference in tone matters when the
 * next thing the screen does is ask why the number is wrong.
 *
 * The counted figure is posted as-is. The server turns it into a delta against
 * the row it reads at write time, so two people counting the same shelf seconds
 * apart cannot each apply their own idea of the difference.
 */
export default function CountItSheet({ row, restaurantId, onClose, onChanged, onBack }) {
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  async function save() {
    setBusy(true);
    setError('');
    try {
      const { data } = await countStock(restaurantId, row._id, {
        counted: Number(counted),
        note: note.trim() || undefined,
      });
      setResult(data);
      onChanged?.();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not save the count');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SheetShell title={`Count ${row.name}`} onClose={onClose}>
      <p data-testid="should-be" className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
        {row.name}, should be {fmt(row.stock)} {row.unit}
      </p>

      <label className="mt-3 block text-xs font-medium text-slate-600" htmlFor="counted">
        Counted
      </label>
      <div className="mt-1 flex items-center gap-2">
        <input
          id="counted"
          type="number"
          inputMode="decimal"
          step="any"
          value={counted}
          onChange={(e) => setCounted(e.target.value)}
          className="min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-base outline-none focus:border-slate-400"
        />
        <span className="text-sm text-slate-500">{row.unit}</span>
      </div>

      <label className="mt-3 block text-xs font-medium text-slate-600" htmlFor="count-note">
        Note (optional)
      </label>
      <input
        id="count-note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400"
      />

      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {result && (
        <p data-testid="count-result" className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
          Saved. {fmt(result.was)} → {fmt(result.now)} {result.unit} ({result.delta > 0 ? '+' : ''}{fmt(result.delta)})
        </p>
      )}

      <div className="mt-4 flex gap-2">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] flex-1 rounded-lg border border-slate-200 text-sm font-medium text-slate-700"
        >
          Back
        </button>
        <button
          type="button"
          onClick={save}
          disabled={busy || counted === ''}
          className="min-h-[44px] flex-1 rounded-lg bg-slate-900 text-sm font-medium text-white disabled:opacity-40"
        >
          {busy ? 'Saving…' : 'Save count'}
        </button>
      </div>
    </SheetShell>
  );
}
```

- [ ] **Step 4: Write Add stock**

Create `client/src/pages/owner/inventory/v2/AddStockSheet.jsx`:

```jsx
import { useState } from 'react';
import SheetShell from './SheetShell.jsx';
import { addStock } from '../../../../api/stockV2.js';
import { entryUnitOptions } from '../../../../utils/unitConvert.js';

const fmt = (n) => {
  const v = Number(n) || 0;
  return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, '');
};

/**
 * "Add stock" — the row action that replaces the Restock screen.
 *
 * The unit selector exists because an operator holding a 500 g pack should type
 * 500 and pick g, not divide by a thousand in their head at a delivery door. The
 * server converts; the client never does.
 *
 * Cost is optional and only sent when typed. Sending the unchanged current cost
 * on every delivery would fill the cost history with rows that record nothing.
 */
export default function AddStockSheet({ row, restaurantId, onClose, onChanged, onBack }) {
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState(row.unit);
  const [cost, setCost] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  const units = entryUnitOptions(row.unit);

  async function save() {
    setBusy(true);
    setError('');
    try {
      const body = { quantity: Number(quantity), unit, note: note.trim() || undefined };
      if (cost !== '') body.cost = Number(cost);
      const { data } = await addStock(restaurantId, row._id, body);
      setResult(data);
      onChanged?.();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not add stock');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SheetShell title={`Add stock — ${row.name}`} subtitle={`Now ${fmt(row.stock)} ${row.unit}`} onClose={onClose}>
      <label className="block text-xs font-medium text-slate-600" htmlFor="add-qty">
        How much arrived
      </label>
      <div className="mt-1 flex items-center gap-2">
        <input
          id="add-qty"
          type="number"
          inputMode="decimal"
          step="any"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          className="min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-base outline-none focus:border-slate-400"
        />
        <select
          aria-label="Unit"
          value={unit}
          onChange={(e) => setUnit(e.target.value)}
          className="min-h-[44px] rounded-lg border border-slate-200 px-2 text-sm"
        >
          {units.map((u) => <option key={u} value={u}>{u}</option>)}
        </select>
      </div>

      <label className="mt-3 block text-xs font-medium text-slate-600" htmlFor="add-cost">
        Cost per {row.unit} (optional)
      </label>
      <input
        id="add-cost"
        type="number"
        inputMode="decimal"
        step="any"
        value={cost}
        onChange={(e) => setCost(e.target.value)}
        placeholder={String(row.cost || '')}
        className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-base outline-none focus:border-slate-400"
      />

      <label className="mt-3 block text-xs font-medium text-slate-600" htmlFor="add-note">
        Note (optional)
      </label>
      <input
        id="add-note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400"
      />

      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {result && (
        <p data-testid="add-result" className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
          Added. {fmt(result.was)} → {fmt(result.now)} {result.unit}
        </p>
      )}

      <div className="mt-4 flex gap-2">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] flex-1 rounded-lg border border-slate-200 text-sm font-medium text-slate-700"
        >
          Back
        </button>
        <button
          type="button"
          onClick={save}
          disabled={busy || quantity === ''}
          className="min-h-[44px] flex-1 rounded-lg bg-slate-900 text-sm font-medium text-white disabled:opacity-40"
        >
          {busy ? 'Adding…' : 'Add stock'}
        </button>
      </div>
    </SheetShell>
  );
}
```

`entryUnitOptions(baseUnit)` is exported from `client/src/utils/unitConvert.js` and returns the units an operator may type against a stock unit — for `kg` that is `['kg', 'g']`. The client never converts; it only names the unit it is sending.

- [ ] **Step 5: Run the test to verify it passes**

```bash
cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/countAndAddSheets.test.jsx
```

Expected: PASS, 8/8.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/inventory/v2/CountItSheet.jsx \
        client/src/pages/owner/inventory/v2/AddStockSheet.jsx \
        client/src/pages/owner/inventory/v2/__tests__/countAndAddSheets.test.jsx
git commit -m "feat(inventory-v2): Count it and Add stock sheets"
```

---

### Task 11: Log waste and Produce sheets

**Files:**
- Create: `client/src/pages/owner/inventory/v2/LogWasteSheet.jsx`
- Create: `client/src/pages/owner/inventory/v2/ProduceSheet.jsx`
- Test: `client/src/pages/owner/inventory/v2/__tests__/wasteAndProduceSheets.test.jsx`

**Interfaces:**
- Consumes: `wasteStock`, `previewProduce`, `produceStock` from `client/src/api/stockV2.js`; `SheetShell`.
- Produces: `LogWasteSheet(…)` and `ProduceSheet(…)`, same prop shape as Task 10.

**Produce loads its preview on open.** The server's `GET .../produce` returns per-batch requirements and what is short, so the operator sees the shortfall before tapping rather than as a 400 afterwards.

- [ ] **Step 1: Write the failing test**

Create `client/src/pages/owner/inventory/v2/__tests__/wasteAndProduceSheets.test.jsx`:

```jsx
/**
 * Log waste and Produce.
 *
 * Assertions:
 *   1. Waste requires a reason before it will submit
 *   2. Waste posts { quantity, unit, reason, note }
 *   3. Produce loads the preview on open and lists each input
 *   4. Produce scales the preview with the batch count
 *   5. A short input is marked and the button is disabled
 *   6. Produce posts { batches }
 *   7. No emoji
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mockGet = vi.fn();
const mockPost = vi.fn();
vi.mock('../../../../../api/axiosInstance.js', () => ({
  default: {
    get: (...args) => mockGet(...args),
    post: (...args) => mockPost(...args),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    delete: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

import LogWasteSheet from '../LogWasteSheet.jsx';
import ProduceSheet from '../ProduceSheet.jsx';

const ROW = { _id: 'i2', name: 'Paneer', unit: 'kg', kind: 'bought', stock: 4, par: 5, cost: 300 };
const MIX = { _id: 'i3', name: 'Sambar', unit: 'litre', kind: 'made', stock: 12, par: 4, cost: 40 };
const noop = () => {};

const PREVIEW = {
  yield: 4,
  unit: 'litre',
  lines: [
    { ingredientId: 'd1', name: 'Toor dal', unit: 'kg', perBatch: 0.5, available: 5, short: false },
    { ingredientId: 'd2', name: 'Tamarind', unit: 'kg', perBatch: 0.2, available: 0.1, short: true },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  mockPost.mockResolvedValue({ data: { was: 4, now: 3, delta: -1, unit: 'kg' } });
  mockGet.mockResolvedValue({ data: PREVIEW });
});

describe('LogWasteSheet', () => {
  it('will not submit without a reason', () => {
    render(<LogWasteSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    fireEvent.change(screen.getByLabelText(/how much/i), { target: { value: '1' } });
    expect(screen.getByRole('button', { name: /log waste/i })).toBeDisabled();
  });

  it('posts quantity, unit, reason and note', async () => {
    render(<LogWasteSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    fireEvent.change(screen.getByLabelText(/how much/i), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText(/reason/i), { target: { value: 'cooking_error' } });
    fireEvent.change(screen.getByLabelText(/note/i), { target: { value: 'dropped crate' } });
    fireEvent.click(screen.getByRole('button', { name: /log waste/i }));

    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    const [url, body] = mockPost.mock.calls[0];
    expect(url).toBe('/restaurants/rest-1/inventory/v2/stock/i2/waste');
    expect(body).toMatchObject({ quantity: 1, reason: 'cooking_error', note: 'dropped crate' });
  });
});

describe('ProduceSheet', () => {
  it('loads the preview and lists every input', async () => {
    render(<ProduceSheet row={MIX} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    await waitFor(() => expect(screen.getByText('Toor dal')).toBeInTheDocument());
    expect(mockGet).toHaveBeenCalledWith('/restaurants/rest-1/inventory/v2/stock/i3/produce');
    expect(screen.getByText('Tamarind')).toBeInTheDocument();
  });

  it('scales the preview with the batch count', async () => {
    render(<ProduceSheet row={MIX} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    await waitFor(() => expect(screen.getByText('Toor dal')).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText(/batches/i), { target: { value: '3' } });

    expect(screen.getByTestId('need-d1')).toHaveTextContent('1.5 kg');
    expect(screen.getByTestId('produces')).toHaveTextContent('12 litre');
  });

  it('marks a short input and refuses to submit', async () => {
    render(<ProduceSheet row={MIX} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    await waitFor(() => expect(screen.getByText('Tamarind')).toBeInTheDocument());
    expect(screen.getByTestId('short-d2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^produce$/i })).toBeDisabled();
  });

  it('posts the batch count when everything is in stock', async () => {
    mockGet.mockResolvedValueOnce({
      data: { ...PREVIEW, lines: PREVIEW.lines.map((l) => ({ ...l, available: 99, short: false })) },
    });
    mockPost.mockResolvedValueOnce({ data: { produced: 4, unit: 'litre', consumed: [] } });

    render(<ProduceSheet row={MIX} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    await waitFor(() => expect(screen.getByText('Toor dal')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /^produce$/i }));

    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    const [url, body] = mockPost.mock.calls[0];
    expect(url).toBe('/restaurants/rest-1/inventory/v2/stock/i3/produce');
    expect(body).toMatchObject({ batches: 1 });
  });

  it('renders no emoji', async () => {
    const { container } = render(
      <ProduceSheet row={MIX} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />,
    );
    await waitFor(() => expect(screen.getByText('Toor dal')).toBeInTheDocument());
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/wasteAndProduceSheets.test.jsx
```

Expected: FAIL — `Failed to resolve import "../LogWasteSheet.jsx"`.

- [ ] **Step 3: Write Log waste**

Create `client/src/pages/owner/inventory/v2/LogWasteSheet.jsx`:

```jsx
import { useState } from 'react';
import SheetShell from './SheetShell.jsx';
import { wasteStock } from '../../../../api/stockV2.js';

/** The legacy screen's reasons, unchanged — spec §2 freezes this vocabulary. */
const REASONS = [
  ['spoilage', 'Spoilage'],
  ['cooking_error', 'Cooking Error'],
  ['over_portion', 'Over Portion'],
  ['expired', 'Expired'],
  ['breakage', 'Breakage'],
  ['other', 'Other'],
];

const fmt = (n) => {
  const v = Number(n) || 0;
  return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/\.?0+$/, '');
};

/**
 * "Log waste" — the row action that replaces the Log waste screen.
 *
 * The reason is required by the server and by the button, because waste with no
 * reason is a number nobody can act on. The screen does not stop an operator
 * logging more than is on the shelf: the server allows it deliberately, and a
 * client that refused would teach staff to under-report.
 */
export default function LogWasteSheet({ row, restaurantId, onClose, onChanged, onBack }) {
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  async function save() {
    setBusy(true);
    setError('');
    try {
      const { data } = await wasteStock(restaurantId, row._id, {
        quantity: Number(quantity),
        unit: row.unit,
        reason,
        note: note.trim() || undefined,
      });
      setResult(data);
      onChanged?.();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not log the waste');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SheetShell title={`Log waste — ${row.name}`} subtitle={`Now ${fmt(row.stock)} ${row.unit}`} onClose={onClose}>
      <label className="block text-xs font-medium text-slate-600" htmlFor="waste-qty">
        How much was wasted
      </label>
      <div className="mt-1 flex items-center gap-2">
        <input
          id="waste-qty"
          type="number"
          inputMode="decimal"
          step="any"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          className="min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-base outline-none focus:border-slate-400"
        />
        <span className="text-sm text-slate-500">{row.unit}</span>
      </div>

      <label className="mt-3 block text-xs font-medium text-slate-600" htmlFor="waste-reason">
        Reason
      </label>
      <select
        id="waste-reason"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm"
      >
        <option value="">Pick a reason</option>
        {REASONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>

      <label className="mt-3 block text-xs font-medium text-slate-600" htmlFor="waste-note">
        Note (optional)
      </label>
      <input
        id="waste-note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400"
      />

      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {result && (
        <p data-testid="waste-result" className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
          Logged. {fmt(result.was)} → {fmt(result.now)} {result.unit}
        </p>
      )}

      <div className="mt-4 flex gap-2">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] flex-1 rounded-lg border border-slate-200 text-sm font-medium text-slate-700"
        >
          Back
        </button>
        <button
          type="button"
          onClick={save}
          disabled={busy || quantity === '' || !reason}
          className="min-h-[44px] flex-1 rounded-lg bg-slate-900 text-sm font-medium text-white disabled:opacity-40"
        >
          {busy ? 'Logging…' : 'Log waste'}
        </button>
      </div>
    </SheetShell>
  );
}
```

- [ ] **Step 4: Write Produce**

Create `client/src/pages/owner/inventory/v2/ProduceSheet.jsx`:

```jsx
import { useEffect, useState } from 'react';
import SheetShell from './SheetShell.jsx';
import { previewProduce, produceStock } from '../../../../api/stockV2.js';

const fmt = (n) => {
  const v = Number(n) || 0;
  return Number.isInteger(v) ? String(v) : Number(v.toFixed(3)).toString();
};

/**
 * "Produce" — make N batches of a mix. Offered only for kind: 'made'.
 *
 * The preview is loaded on open rather than computed here, so the numbers on
 * screen come from the same resolver the write uses. A client that did its own
 * unit conversion would eventually disagree with the server, and the operator
 * would find out by having a batch refused after they had already made it.
 */
export default function ProduceSheet({ row, restaurantId, onClose, onChanged, onBack }) {
  const [preview, setPreview] = useState(null);
  const [batches, setBatches] = useState('1');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data } = await previewProduce(restaurantId, row._id);
        if (!cancelled) setPreview(data);
      } catch (err) {
        if (!cancelled) setError(err?.response?.data?.error || 'Could not load the recipe');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [restaurantId, row._id]);

  const n = Number(batches) || 0;
  const lines = (preview?.lines || []).map((l) => ({
    ...l,
    need: l.perBatch * n,
    isShort: l.available < l.perBatch * n,
  }));
  const anyShort = lines.some((l) => l.isShort);

  async function save() {
    setBusy(true);
    setError('');
    try {
      const { data } = await produceStock(restaurantId, row._id, { batches: n });
      setResult(data);
      onChanged?.();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not produce');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SheetShell title={`Produce ${row.name}`} onClose={onClose}>
      {loading && <p className="text-sm text-slate-500">Loading…</p>}

      {!loading && preview && (
        <>
          <label className="block text-xs font-medium text-slate-600" htmlFor="batches">
            Batches
          </label>
          <input
            id="batches"
            type="number"
            inputMode="numeric"
            min="1"
            step="1"
            value={batches}
            onChange={(e) => setBatches(e.target.value)}
            className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-base outline-none focus:border-slate-400"
          />

          <p data-testid="produces" className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
            Produces {fmt((preview.yield || 1) * n)} {preview.unit}
          </p>

          <ul className="mt-3 space-y-1">
            {lines.map((l) => (
              <li key={l.ingredientId} className="flex items-center justify-between gap-2 text-sm">
                <span className="truncate text-slate-700">{l.name}</span>
                <span className="flex items-center gap-2">
                  <span data-testid={`need-${l.ingredientId}`} className="text-slate-600">
                    {fmt(l.need)} {l.unit}
                  </span>
                  {l.isShort && (
                    <span data-testid={`short-${l.ingredientId}`}
                          className="rounded border border-red-200 bg-red-50 px-1.5 py-0.5 text-xs text-red-700">
                      short
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {result && (
        <p data-testid="produce-result" className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
          Produced {fmt(result.produced)} {result.unit}
        </p>
      )}

      <div className="mt-4 flex gap-2">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[44px] flex-1 rounded-lg border border-slate-200 text-sm font-medium text-slate-700"
        >
          Back
        </button>
        <button
          type="button"
          onClick={save}
          disabled={busy || loading || !preview || n <= 0 || anyShort}
          className="min-h-[44px] flex-1 rounded-lg bg-slate-900 text-sm font-medium text-white disabled:opacity-40"
        >
          {busy ? 'Producing…' : 'Produce'}
        </button>
      </div>
    </SheetShell>
  );
}
```

- [ ] **Step 5: Run the test to verify it passes**

```bash
cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/wasteAndProduceSheets.test.jsx
```

Expected: PASS, 7/7.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/inventory/v2/LogWasteSheet.jsx \
        client/src/pages/owner/inventory/v2/ProduceSheet.jsx \
        client/src/pages/owner/inventory/v2/__tests__/wasteAndProduceSheets.test.jsx
git commit -m "feat(inventory-v2): Log waste and Produce sheets"
```

---

### Task 12: Edit details, add an ingredient, and delete

**Files:**
- Create: `client/src/pages/owner/inventory/v2/IngredientDetailsSheet.jsx`
- Modify: `client/src/pages/owner/inventory/v2/AllStockV2.jsx` (an "Add ingredient" button)
- Test: `client/src/pages/owner/inventory/v2/__tests__/ingredientDetailsSheet.test.jsx`

**Interfaces:**
- Consumes: `createIngredient`, `updateIngredient`, `deleteIngredient` from `client/src/api/stockV2.js`; `SheetShell`.
- Produces: `IngredientDetailsSheet({ row, restaurantId, onClose, onChanged, onBack })` — `row` present means edit, `row` absent means create.

**One form, two modes.** A create form and an edit form that drift apart is how the legacy screens ended up writing `stockLink` in two incompatible shapes. The only differences are the title, whether an opening balance is offered, and whether Delete appears.

**Stock is not on this form in edit mode.** The server rejects it (Task 6), and offering a field the server ignores is worse than not offering it. An opening balance appears only when creating, because that is the one moment a figure can arrive without a prior ledger row to reconcile against.

- [ ] **Step 1: Write the failing test**

Create `client/src/pages/owner/inventory/v2/__tests__/ingredientDetailsSheet.test.jsx`:

```jsx
/**
 * Edit details / Add ingredient.
 *
 * Assertions:
 *   1. Edit mode pre-fills from the row and exposes the three v2 fields
 *   2. Edit mode has no stock field — stock moves only through the ledger
 *   3. Edit posts only what the operator changed
 *   4. Create mode offers an opening balance and posts name/unit/stock
 *   5. Delete asks first, then calls the API and reloads
 *   6. No emoji
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const mockPost = vi.fn(() => Promise.resolve({ data: { _id: 'new-1' } }));
const mockPatch = vi.fn(() => Promise.resolve({ data: { ok: true } }));
const mockDelete = vi.fn(() => Promise.resolve({ data: { ok: true, softDeleted: true } }));

vi.mock('../../../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: {} })),
    post: (...args) => mockPost(...args),
    patch: (...args) => mockPatch(...args),
    delete: (...args) => mockDelete(...args),
  },
}));

import IngredientDetailsSheet from '../IngredientDetailsSheet.jsx';

const ROW = {
  _id: 'i2', name: 'Paneer', unit: 'kg', kind: 'bought', stock: 4, par: 5, cost: 300,
  location: 'walk-in', countCadence: 'daily', yieldPercent: 100, isPackaging: false,
};
const noop = () => {};

beforeEach(() => vi.clearAllMocks());

describe('IngredientDetailsSheet — edit mode', () => {
  it('pre-fills and exposes yield, location and cadence', () => {
    render(<IngredientDetailsSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    expect(screen.getByLabelText(/^name$/i)).toHaveValue('Paneer');
    expect(screen.getByLabelText(/yield/i)).toHaveValue(100);
    expect(screen.getByLabelText(/location/i)).toHaveValue('walk-in');
    expect(screen.getByLabelText(/count cadence/i)).toHaveValue('daily');
  });

  it('has no stock field', () => {
    render(<IngredientDetailsSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    expect(screen.queryByLabelText(/current stock/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/opening balance/i)).not.toBeInTheDocument();
  });

  it('patches the changed fields', async () => {
    const onChanged = vi.fn();
    render(<IngredientDetailsSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={onChanged} onBack={noop} />);

    fireEvent.change(screen.getByLabelText(/yield/i), { target: { value: '85' } });
    fireEvent.change(screen.getByLabelText(/count cadence/i), { target: { value: 'weekly' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockPatch).toHaveBeenCalled());
    const [url, body] = mockPatch.mock.calls[0];
    expect(url).toBe('/restaurants/rest-1/inventory/v2/ingredients/i2');
    expect(body).toMatchObject({ yieldPercent: 85, countCadence: 'weekly' });
    expect(body.stock).toBeUndefined();
    expect(onChanged).toHaveBeenCalled();
  });

  it('confirms before deleting, then calls the API', async () => {
    const onChanged = vi.fn();
    render(<IngredientDetailsSheet row={ROW} restaurantId="rest-1" onClose={noop} onChanged={onChanged} onBack={noop} />);

    fireEvent.click(screen.getByRole('button', { name: /^delete$/i }));
    expect(mockDelete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /yes, delete/i }));
    await waitFor(() => expect(mockDelete).toHaveBeenCalledWith('/restaurants/rest-1/inventory/v2/ingredients/i2'));
    expect(onChanged).toHaveBeenCalled();
  });
});

describe('IngredientDetailsSheet — create mode', () => {
  it('offers an opening balance and posts the new ingredient', async () => {
    render(<IngredientDetailsSheet restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);

    fireEvent.change(screen.getByLabelText(/^name$/i), { target: { value: 'Onion' } });
    fireEvent.change(screen.getByLabelText(/^unit$/i), { target: { value: 'kg' } });
    fireEvent.change(screen.getByLabelText(/opening balance/i), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    const [url, body] = mockPost.mock.calls[0];
    expect(url).toBe('/restaurants/rest-1/inventory/v2/ingredients');
    expect(body).toMatchObject({ name: 'Onion', unit: 'kg', stock: 12 });
  });

  it('has no Delete button', () => {
    render(<IngredientDetailsSheet restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />);
    expect(screen.queryByRole('button', { name: /^delete$/i })).not.toBeInTheDocument();
  });

  it('renders no emoji', () => {
    const { container } = render(
      <IngredientDetailsSheet restaurantId="rest-1" onClose={noop} onChanged={noop} onBack={noop} />,
    );
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/ingredientDetailsSheet.test.jsx
```

Expected: FAIL — `Failed to resolve import "../IngredientDetailsSheet.jsx"`.

- [ ] **Step 3: Write the sheet**

Create `client/src/pages/owner/inventory/v2/IngredientDetailsSheet.jsx`:

```jsx
import { useState } from 'react';
import SheetShell from './SheetShell.jsx';
import { createIngredient, updateIngredient, deleteIngredient } from '../../../../api/stockV2.js';

const LOCATIONS = ['unassigned', 'walk-in', 'dry-store', 'bar', 'counter', 'prep-line'];
const CADENCES = [
  ['daily', 'Daily'],
  ['weekly', 'Weekly'],
  ['monthly', 'Monthly'],
  ['never', 'Never'],
];

/**
 * "Edit details", and the same form in create mode.
 *
 * One component for both because a create form and an edit form that drift apart
 * is exactly how the legacy screens ended up writing stockLink in two
 * incompatible shapes.
 *
 * There is no stock field in edit mode. The server refuses one, and a field the
 * server ignores is worse than no field at all — Count it is how a figure is
 * corrected. An opening balance appears only when creating, which is the single
 * moment a number can arrive with no prior ledger row to reconcile against.
 */
export default function IngredientDetailsSheet({ row, restaurantId, onClose, onChanged, onBack }) {
  const editing = !!row?._id;

  const [form, setForm] = useState({
    name: row?.name || '',
    unit: row?.unit || 'kg',
    kind: row?.kind || 'bought',
    par: row?.par ?? '',
    cost: row?.cost ?? '',
    yieldPercent: row?.yieldPercent ?? 100,
    location: row?.location || 'unassigned',
    countCadence: row?.countCadence || 'weekly',
    isPackaging: !!row?.isPackaging,
    stock: '',
  });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const set = (key) => (e) => {
    const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setForm((f) => ({ ...f, [key]: value }));
  };

  async function save() {
    setBusy(true);
    setError('');
    try {
      const body = {
        name: form.name.trim(),
        unit: form.unit.trim(),
        kind: form.kind,
        par: Number(form.par) || 0,
        cost: Number(form.cost) || 0,
        yieldPercent: Number(form.yieldPercent),
        location: form.location,
        countCadence: form.countCadence,
        isPackaging: form.isPackaging,
      };
      if (editing) {
        await updateIngredient(restaurantId, row._id, body);
      } else {
        if (form.stock !== '') body.stock = Number(form.stock);
        await createIngredient(restaurantId, body);
      }
      onChanged?.();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not save');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError('');
    try {
      await deleteIngredient(restaurantId, row._id);
      onChanged?.();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not delete');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SheetShell title={editing ? `Edit ${row.name}` : 'Add ingredient'} onClose={onClose}>
      <label className="block text-xs font-medium text-slate-600" htmlFor="ing-name">Name</label>
      <input id="ing-name" value={form.name} onChange={set('name')}
             className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400" />

      <div className="mt-3 grid grid-cols-2 gap-2">
        <div>
          <label className="block text-xs font-medium text-slate-600" htmlFor="ing-unit">Unit</label>
          <input id="ing-unit" value={form.unit} onChange={set('unit')}
                 className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400" />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600" htmlFor="ing-par">Par</label>
          <input id="ing-par" type="number" inputMode="decimal" step="any" value={form.par} onChange={set('par')}
                 className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400" />
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <div>
          <label className="block text-xs font-medium text-slate-600" htmlFor="ing-cost">Cost per unit</label>
          <input id="ing-cost" type="number" inputMode="decimal" step="any" value={form.cost} onChange={set('cost')}
                 className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400" />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600" htmlFor="ing-yield">Yield %</label>
          <input id="ing-yield" type="number" inputMode="numeric" min="1" max="100"
                 value={form.yieldPercent} onChange={set('yieldPercent')}
                 className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400" />
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <div>
          <label className="block text-xs font-medium text-slate-600" htmlFor="ing-location">Location</label>
          <select id="ing-location" value={form.location} onChange={set('location')}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-2 text-sm">
            {LOCATIONS.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600" htmlFor="ing-cadence">Count cadence</label>
          <select id="ing-cadence" value={form.countCadence} onChange={set('countCadence')}
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-2 text-sm">
            {CADENCES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
      </div>

      {!editing && (
        <>
          <label className="mt-3 block text-xs font-medium text-slate-600" htmlFor="ing-opening">
            Opening balance (optional)
          </label>
          <input id="ing-opening" type="number" inputMode="decimal" step="any"
                 value={form.stock} onChange={set('stock')}
                 className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400" />
        </>
      )}

      <label className="mt-3 flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={form.isPackaging} onChange={set('isPackaging')} className="h-4 w-4" />
        Packaging — excluded from food cost
      </label>

      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <div className="mt-4 flex gap-2">
        <button type="button" onClick={onBack || onClose}
                className="min-h-[44px] flex-1 rounded-lg border border-slate-200 text-sm font-medium text-slate-700">
          Back
        </button>
        <button type="button" onClick={save} disabled={busy || !form.name.trim() || !form.unit.trim()}
                className="min-h-[44px] flex-1 rounded-lg bg-slate-900 text-sm font-medium text-white disabled:opacity-40">
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>

      {editing && !confirmDelete && (
        <button type="button" onClick={() => setConfirmDelete(true)}
                className="mt-3 min-h-[44px] w-full rounded-lg border border-red-200 text-sm font-medium text-red-700">
          Delete
        </button>
      )}

      {editing && confirmDelete && (
        <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3">
          <p className="text-sm text-red-800">
            Delete {row.name}? If it is used in a recipe or has stock history it is kept and hidden instead.
          </p>
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={() => setConfirmDelete(false)}
                    className="min-h-[44px] flex-1 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-700">
              Cancel
            </button>
            <button type="button" onClick={remove} disabled={busy}
                    className="min-h-[44px] flex-1 rounded-lg bg-red-600 text-sm font-medium text-white disabled:opacity-40">
              Yes, delete
            </button>
          </div>
        </div>
      )}
    </SheetShell>
  );
}
```

- [ ] **Step 4: Add "Add ingredient" to the list**

In `client/src/pages/owner/inventory/v2/AllStockV2.jsx`, add the import:

```jsx
import IngredientDetailsSheet from './IngredientDetailsSheet.jsx';
```

Add state beside `openRow`:

```jsx
  const [creating, setCreating] = useState(false);
```

Put the button in the heading row — replace the bare `<h1>` with:

```jsx
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold text-slate-900">All stock</h1>
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="min-h-[36px] rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-700"
        >
          Add ingredient
        </button>
      </div>
```

And render the sheet beside the row sheet:

```jsx
      {creating && (
        <IngredientDetailsSheet
          restaurantId={rid}
          onClose={() => setCreating(false)}
          onChanged={() => { setCreating(false); load(); }}
        />
      )}
```

- [ ] **Step 5: Run every v2 client suite — all four should now pass**

```bash
cd client && npx vitest run src/pages/owner/inventory/v2/
```

Expected: PASS. The `allStockV2` and `stockRowSheet` suites, which have been failing on missing imports since Tasks 8 and 9, go green here.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/inventory/v2/IngredientDetailsSheet.jsx \
        client/src/pages/owner/inventory/v2/AllStockV2.jsx \
        client/src/pages/owner/inventory/v2/__tests__/ingredientDetailsSheet.test.jsx
git commit -m "feat(inventory-v2): ingredient details sheet — edit, create and delete"
```

---

### Task 13: Route wiring and the single inventory gate

**Files:**
- Create: `client/src/components/inventory/InventoryV2Gate.jsx`
- Modify: `client/src/App.jsx`
- Test: `client/src/components/inventory/__tests__/inventoryV2Gate.test.jsx`

**Interfaces:**
- Consumes: `useRestaurant`; `hasPlanFeature` and `isSubscriptionActive` from `client/src/config/plans.js`.
- Produces: `InventoryV2Gate({ v2, legacy })` — renders `v2` when the outlet is on `flags.inventoryV2`, `legacy` otherwise, and a plan notice instead of either when the `inventory` feature is off or the subscription is inactive.

**Spec §5.6:** "All inventory screens move behind a single gate honouring both the `inventory` plan feature and `flags.inventoryV2`. Today the Direction-D sub-routes are plain routes in `App.jsx` with no flag and no plan check — only the API refuses."

**Half of that lands here and half does not, deliberately.** The plan-feature check applies to *every* inventory route immediately — it is a real gap and it is cheap to close. The v2/legacy switch applies only to `/inventory/stock`, because that is the only route with a v2 screen behind it. `/inventory/take`, `/inventory/restock` and `/inventory/waste` keep pointing at their legacy screens for now — but on a v2 outlet those screens call endpoints that Task 7 now refuses, so they fail loudly rather than lying. They disappear entirely in Slice 7.

- [ ] **Step 1: Write the failing test**

Create `client/src/components/inventory/__tests__/inventoryV2Gate.test.jsx`:

```jsx
/**
 * The single inventory gate (spec §5.6).
 *
 * Assertions:
 *   1. Flag on  → the v2 screen
 *   2. Flag off → the legacy screen
 *   3. Plan feature off → neither; a notice instead
 *   4. Subscription inactive → neither; a notice instead
 *   5. Restaurant not loaded yet → neither screen, and no crash
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

let mockRestaurant = null;
vi.mock('../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => mockRestaurant,
}));

import InventoryV2Gate from '../InventoryV2Gate.jsx';

const V2 = <div>V2 SCREEN</div>;
const LEGACY = <div>LEGACY SCREEN</div>;

const withPlan = (over = {}) => ({
  _id: 'rest-1',
  plan: { tier: 'growth', isActive: true },
  flags: {},
  ...over,
});

beforeEach(() => { mockRestaurant = null; });

describe('InventoryV2Gate', () => {
  it('renders the v2 screen when the flag is on', () => {
    mockRestaurant = withPlan({ flags: { inventoryV2: true } });
    render(<InventoryV2Gate v2={V2} legacy={LEGACY} />);
    expect(screen.getByText('V2 SCREEN')).toBeInTheDocument();
  });

  it('renders the legacy screen when the flag is off', () => {
    mockRestaurant = withPlan();
    render(<InventoryV2Gate v2={V2} legacy={LEGACY} />);
    expect(screen.getByText('LEGACY SCREEN')).toBeInTheDocument();
  });

  it('renders neither when the plan lacks the inventory feature', () => {
    mockRestaurant = withPlan({ plan: { tier: 'starter', isActive: true }, flags: { inventoryV2: true } });
    render(<InventoryV2Gate v2={V2} legacy={LEGACY} />);
    expect(screen.queryByText('V2 SCREEN')).not.toBeInTheDocument();
    expect(screen.queryByText('LEGACY SCREEN')).not.toBeInTheDocument();
    expect(screen.getByText(/not included in your plan/i)).toBeInTheDocument();
  });

  it('renders neither when the subscription is inactive', () => {
    mockRestaurant = withPlan({ plan: { tier: 'growth', isActive: false } });
    render(<InventoryV2Gate v2={V2} legacy={LEGACY} />);
    expect(screen.queryByText('LEGACY SCREEN')).not.toBeInTheDocument();
  });

  it('renders nothing and does not crash before the restaurant loads', () => {
    mockRestaurant = null;
    const { container } = render(<InventoryV2Gate v2={V2} legacy={LEGACY} />);
    expect(container.textContent).not.toContain('SCREEN');
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd client && npx vitest run src/components/inventory/__tests__/inventoryV2Gate.test.jsx
```

Expected: FAIL — `Failed to resolve import "../InventoryV2Gate.jsx"`.

- [ ] **Step 3: Write the gate**

Create `client/src/components/inventory/InventoryV2Gate.jsx`:

```jsx
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { hasPlanFeature, isSubscriptionActive } from '../../config/plans.js';

/**
 * One gate for the inventory routes (spec §5.6).
 *
 * Two independent questions, in this order:
 *   1. May this outlet see inventory at all — the `inventory` plan feature and a
 *      live subscription? Until now nothing on the client asked; only the API
 *      refused, so an out-of-plan outlet reached a screen that then 403'd on
 *      every call.
 *   2. Which generation of the screen — flags.inventoryV2.
 *
 * Returning null while `restaurant` is still loading matters: rendering the
 * legacy screen first and swapping would fire a round of legacy API calls on an
 * outlet that is on v2.
 */
export default function InventoryV2Gate({ v2, legacy }) {
  const restaurant = useRestaurant();

  if (!restaurant) return null;

  if (!isSubscriptionActive(restaurant) || !hasPlanFeature(restaurant, 'inventory')) {
    return (
      <div className="mx-auto w-full max-w-2xl px-4 py-10 text-center">
        <h1 className="text-lg font-semibold text-slate-900">Inventory</h1>
        <p className="mt-2 text-sm text-slate-600">
          Inventory is not included in your plan. Talk to us about upgrading.
        </p>
      </div>
    );
  }

  return restaurant.flags?.inventoryV2 ? v2 : legacy;
}
```

- [ ] **Step 4: Wire the routes**

In `client/src/App.jsx`, add the lazy import beside the other inventory ones:

```jsx
const AllStockV2 = lazy(() => import('./pages/owner/inventory/v2/AllStockV2.jsx'));
```

and the gate (not lazy — it decides which lazy chunk to load):

```jsx
import InventoryV2Gate from './components/inventory/InventoryV2Gate.jsx';
```

Replace the `inventory/stock` route with the gated pair:

```jsx
          <Route
            path="inventory/stock"
            element={(
              <InventoryV2Gate
                v2={<div className="inv-fade"><AllStockV2 /></div>}
                legacy={<div className="inv-fade"><AllStock /></div>}
              />
            )}
          />
```

Wrap the remaining Direction-D routes in the plan half of the gate by passing the same screen to both props — a v2 outlet keeps the legacy screen for now, and Task 7 makes its writes refuse rather than diverge:

```jsx
          <Route path="inventory/take"       element={<InventoryV2Gate v2={<div className="inv-fade"><StockTakeToday /></div>} legacy={<div className="inv-fade"><StockTakeToday /></div>} />} />
          <Route path="inventory/restock"    element={<InventoryV2Gate v2={<div className="inv-fade"><Restock /></div>}       legacy={<div className="inv-fade"><Restock /></div>} />} />
          <Route path="inventory/waste"      element={<InventoryV2Gate v2={<div className="inv-fade"><LogWaste /></div>}      legacy={<div className="inv-fade"><LogWaste /></div>} />} />
          <Route path="inventory/order"      element={<InventoryV2Gate v2={<div className="inv-fade"><OrderSupplies /></div>} legacy={<div className="inv-fade"><OrderSupplies /></div>} />} />
          <Route path="inventory/recipes"    element={<InventoryV2Gate v2={<div className="inv-fade"><RecipesMixes /></div>}  legacy={<div className="inv-fade"><RecipesMixes /></div>} />} />
          <Route path="inventory/stock-links" element={<InventoryV2Gate v2={<div className="inv-fade"><StockLinkPage /></div>} legacy={<div className="inv-fade"><StockLinkPage /></div>} />} />
          <Route path="inventory/reports"    element={<InventoryV2Gate v2={<div className="inv-fade"><InventoryReports /></div>} legacy={<div className="inv-fade"><InventoryReports /></div>} />} />
          <Route path="inventory/packaging"  element={<InventoryV2Gate v2={<div className="inv-fade"><PackagingRules /></div>} legacy={<div className="inv-fade"><PackagingRules /></div>} />} />
```

Leave the `path="inventory"` route and its existing `InventoryRouteGate` alone. That gate's precedence rules (`?home`, `?new`, `?legacy`, `unifiedInventoryPage`) are load-bearing for outlets mid-rollout, and folding them together is Slice 7's job.

- [ ] **Step 5: Run the gate test and the existing route-wiring test**

```bash
cd client && npx vitest run src/components/inventory/__tests__/inventoryV2Gate.test.jsx \
  src/pages/owner/inventory/__tests__/routeWiring.test.jsx
```

Expected: the gate suite PASSES 5/5. If `routeWiring.test.jsx` asserts the old element shape it will fail — update its expectations to the gated element; do not revert the route.

- [ ] **Step 6: Run the whole client suite**

```bash
cd client && npx vitest run
```

Expected: no new failures against the pre-slice baseline.

- [ ] **Step 7: Run the whole server suite**

```bash
cd server && npm run test:node 2>&1 | tail -30
cd server && npm run test:vitest 2>&1 | tail -20
```

Do not append `--test-timeout` to `npm run test:node` — the script ends in a `$(grep …)` file list, so an extra argument lands after the positionals rather than as a node flag. If the run stalls, find the stalled file with `ps aux | grep node`, kill it, and run that file alone with `node --test --test-concurrency=1 <file>`.

Expected: the 12 node and 13 vitest failures that were pre-existing at `test` `d15a1eef`, and no others. Any new failure is this slice's.

- [ ] **Step 8: Commit**

```bash
git add client/src/components/inventory/InventoryV2Gate.jsx \
        client/src/components/inventory/__tests__/inventoryV2Gate.test.jsx \
        client/src/App.jsx \
        client/src/pages/owner/inventory/__tests__/routeWiring.test.jsx
git commit -m "feat(inventory-v2): single inventory gate — plan feature everywhere, v2 on the stock route"
```

---

## Cutover preconditions after this slice

Slice 2's precondition 4 is closed. Before any outlet gets `flags.inventoryV2`:

1. **Run the migration and check both abort gates** — `Σ ledger === stock` for every ingredient, and recipe count equal to the sum of the five old link types. `migrate-inventory-v2.js` refuses to run once the flag is on, so migrate first, flip second.
2. **Decide the sold-out question** — `set-inventory-v2-flag.js` refuses when an outlet has `stockTrackingEnabled` dishes while `autoDisableOnZeroStock` is off, because legacy had two sold-out mechanisms and cutting over would remove one. `--accept-no-sold-out` overrides deliberately.
3. **Accept that the daily register, purchase orders and expense-linked purchases stop working for that outlet** until Slices 4 and 6. Task 7 makes them refuse with a message naming the replacement. For a market-buying outlet (Benne Podi, Affocarto, Luscious, Radhe) that costs nothing. For 9 Teas or K-Town it does not — do not cut those over before Slice 6.
4. **Sip & Kush first** — the only non-live store. Then one live outlet, watched a week.

## Manual verification, on Sip & Kush and `restrobomb_test` only

Testing goes nowhere near another store, including a test-DB clone of one.

1. Migrate Sip & Kush in the test DB, flip the flag, open `/inventory/stock`.
2. Count an ingredient down — the list reorders and the ingredient joins Low or out.
3. Add stock back — it leaves the group. `verifyLedgerInvariant` stays clean throughout.
4. Log waste past zero — stock goes negative and the row shows Out. Count it back.
5. Produce a mix; check both the consumption rows and the production row land.
6. Try the legacy Daily register on the same outlet — it must refuse with a message naming Count it.
7. Delete an ingredient used in a recipe — it disappears from the list; the document survives with `isActive: false`.
8. Open the same screens on an outlet with the flag off — everything is the legacy screen, unchanged.
