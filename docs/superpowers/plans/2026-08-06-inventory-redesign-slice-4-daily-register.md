# Inventory Redesign — Slice 4 (Daily Register) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the end-of-day register from a 200-row, 20-minute ritual nobody completes into an 8-to-15-row, 3-minute one — showing only what is due today, grouped by where it physically sits, judging variance as a percentage with bands, applying stock once at close, and reopening without destroying anything.

**Architecture:** A new `dailystocks_v2` collection holds the register. The read model computes opening, purchases and theoretical usage from the v2 ledger, so the register never stores a second copy of the truth. Counts are saved to the register document and touch no stock until submit, which makes exactly one `applyStockChange` call tagged with a per-submission id. Reopen reverses precisely the rows that submission wrote, by writing compensating entries — it never deletes a ledger row and never recomputes stock from the whole ledger, which is what makes the legacy version destructive.

**Tech Stack:** Node ≥20, ES modules, Mongoose 8, `node:test` + `mongodb-memory-server` (server); React 18 + Vite + Tailwind, vitest + `@testing-library/react` (client).

**Spec:** `docs/superpowers/specs/2026-08-06-inventory-redesign-design.md` §4.1, §4.2, §4.3, §5.3, §5.4, and the register rows of §6 and §11
**Depends on:** Slices 1-2 (merged to `test` as `d15a1eef`) and Slice 3 (on this branch, head `910bab79`)
**Worktree:** `/Users/dashdub/Documents/SaaS/inventory-redesign` · branch `feat/inventory-redesign`

## Global Constraints

- **ES modules** (`"type": "module"`). `import`/`export`, never `require`.
- **No live outlet may change behaviour in this slice.** Every new path is gated on `Restaurant.flags.inventoryV2` AND, for the register specifically, `Restaurant.flags.dailyRegisterV2`. Both are false everywhere.
- **`applyStockChange` from `server/src/services/v2/stockLedger.service.js` is the ONLY permitted writer of `Ingredient.stock`.** No `$set`/`$inc` on `stock`, ever. The legacy reopen violated this and that is the bug this slice exists to not repeat.
- **The ledger is append-only.** Never `deleteMany` a `StockLogV2` row. A mistake is corrected by writing a compensating row, never by erasing history. Legacy `reopenDailyStock` deletes rows; do not copy it.
- **Never recompute stock from the whole ledger.** Legacy reopen does `$set currentStock = Σ(all rows)`, which wipes stock whenever the invariant does not hold. In v2 the invariant does hold, which makes the recomputation *look* safe — it is still forbidden, because it silently launders any drift into "correct" and destroys the evidence.
- **The invariant:** `Ingredient.stock === Σ(StockLog.quantity)`. Assert it with `verifyLedgerInvariant(rid)` after EVERY stock-mutating operation in EVERY test, without exception. Three tasks in Slice 3 shipped this missing and had to be fixed in review.
- **The five ledger `type` names are frozen:** `purchase`, `consumption`, `waste`, `adjustment`, `production`.
- **`referenceType` is a validated enum** — legal values only: `order`, `order_cancel`, `reconcile`, `purchase_order`, `preparation`, `waste_log`, `stock_take`, `manual`, `daily_stock`, `expense`, `expense_void`, `opening_balance`, `migration`. This slice uses `daily_stock`. An invented value throws at write time and loses the operator's entry.
- **The variance-reason vocabulary is FIXED and is NOT the waste-reason vocabulary.** The register's reasons are `wastage`, `theft`, `spillage`, `measurement_error`, `unrecorded_usage`, `received_unlogged`, `other` — from `server/src/models/DailyStock.js`. Do not reuse the Log-waste list; they are different fields with different words. An earlier slice shipped invented reasons and had to be corrected in review.
- **User-facing vocabulary does not change.** "Daily register", "Take today's stock", "Showing N of M · see all".
- **No emoji.** Icons are inline `<svg>`; the client has no icon library.
- **Phone-first.** The register is filled in standing in a walk-in, one-handed. Usable at 360 px, tap targets ≥ 44 px.
- **A comment must not claim more than the code does.** Three defects in Slice 3 came from exactly this — two comments and one report citing a convention that did not exist. If you state something about another file, open it, verify it, and cite it.
- **On this Mac:** `node --test <directory>` does NOT recurse (Node v22.12.0) — pass explicit globs. If `mongodb-memory-server` fails with `spawn Unknown system error -88`, prefix with `MONGOMS_ARCH=arm64`. If a suite stalls, re-run that file alone with `--test-concurrency=1`.
- **Add commits, never amend. Never push to `origin/main`.**

---

## What the legacy register does today, and why each part is wrong

Read `server/src/controllers/dailyStock.controller.js` before starting. The four defects this slice removes:

1. **`patchDailyStock` writes stock on every keystroke** (`:290`). Typing "4", then "4.2", moves stock twice. The register is a worksheet; it should touch nothing until it is closed.
2. **`submitDailyStock` uses a 0.01 absolute tolerance** (`:313`) and demands a reason past it. On a kg item that means explaining ten grams, every day, on every line. This is the single largest reason the feature is unused.
3. **`reopenDailyStock` is destructive** (`:377-388`). It `deleteMany`s the ledger rows, then for each ingredient recomputes `currentStock` as the sum of *all* remaining rows and `$set`s it directly — bypassing the stock mutator entirely. In legacy the invariant is false (ingredient creation wrote stock with no opening row), so this silently wipes stock to whatever the partial ledger happens to sum to.
4. **Every active ingredient appears**, sorted by category, so staff walk the kitchen once per category and face ~200 rows.

---

## File structure

**Server — created**

| File | Responsibility |
|---|---|
| `server/src/models/v2/DailyStock.js` | `DailyStockV2`, collection `dailystocks_v2` |
| `server/src/services/v2/variance.js` | Pure: variance, percentage, band. No I/O |
| `server/src/services/v2/countDue.js` | Pure + one query: which ingredients are due today |
| `server/src/controllers/v2/register.controller.js` | GET / PATCH / submit / reopen |
| `server/src/middleware/requireDailyRegisterV2.js` | The dark flag: the register is off unless switched on per outlet |
| `server/src/scripts/seed-count-cadence.js` | One-off per-outlet cadence seeding (§11) |

**Server — modified**

| File | Change |
|---|---|
| `server/src/models/v2/Ingredient.js` | Add `lastCountedAt` |
| `server/src/controllers/v2/stockActions.controller.js` | `countStock` stamps `lastCountedAt` |
| `server/src/routes/v2/stock.routes.js` | Four register routes |

**Client — created**

| File | Responsibility |
|---|---|
| `client/src/api/registerV2.js` | Every register call, one place |
| `client/src/pages/owner/inventory/v2/DailyRegisterV2.jsx` | The screen |
| `client/src/pages/owner/inventory/v2/RegisterRow.jsx` | One ingredient: count input, band, reason |
| `client/src/pages/owner/inventory/v2/RegisterSubmitBar.jsx` | Sticky footer: progress, submit, reopen |

**Client — modified**

| File | Change |
|---|---|
| `client/src/components/inventory/InventoryV2Gate.jsx` | Optional `alsoRequiresFlag`, for screens that ship dark |
| `client/src/App.jsx` | `/daily-stock` gated to the v2 register |

---

## Shared contract

Base path: `/api/v1/restaurants/:restaurantId/inventory/v2`.

**Register row:**

```js
{
  ingredientId: '65f…', name: 'Paneer', unit: 'kg', location: 'walk-in',
  opening: 12,            // stock when the register was opened
  purchases: 4,           // positive ledger movement since opening
  theoretical: 7.5,       // what recipes say was consumed since opening
  expected: 8.5,          // opening + purchases − theoretical  ("should be")
  counted: null,          // what the operator counted; null until entered
  variance: null,         // actualUsage − theoretical, once counted
  variancePercent: null,  // null when theoretical is 0
  band: null,             // 'green' | 'amber' | 'red', once counted
  varianceReason: null, varianceNote: null,
}
```

**Register response:**

```js
{
  date: '2026-08-11', status: 'draft',
  rows: [ …registerRow ],          // due today only, ordered by location then name
  locations: ['walk-in', 'dry-store'],
  summary: { due: 11, total: 187, counted: 3, amber: 1, red: 0 },
}
```

`summary.due` and `summary.total` drive the "Showing 11 of 187 · see all" line (spec §5.4).

---

### Task 1: `DailyStockV2`, and `lastCountedAt`

**Files:**
- Create: `server/src/models/v2/DailyStock.js`
- Modify: `server/src/models/v2/Ingredient.js`
- Test: `server/src/models/v2/DailyStock.test.js`

**Interfaces:**
- Produces: default export `DailyStockV2` (model name `DailyStockV2`, collection `dailystocks_v2`); `IngredientV2.lastCountedAt` (Date, default null).

**The one design decision that matters here: `submissions[]`.** A register can be submitted, reopened and submitted again. Reopen must reverse exactly the rows the *current* submission wrote — not all rows that ever carried this register's id. So each submit mints its own `submitId`, the ledger rows use that as `referenceId`, and reopen reverses precisely that generation and marks it reversed. Without this, a second reopen would double-reverse the first submission's rows.

- [ ] **Step 1: Write the failing test**

Create `server/src/models/v2/DailyStock.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, DailyStock, Ingredient;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'dailyStockV2Test' });
  DailyStock = (await import('./DailyStock.js')).default;
  Ingredient = (await import('./Ingredient.js')).default;
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await DailyStock.deleteMany({});
  await Ingredient.deleteMany({});
});

const RID = new mongoose.Types.ObjectId();

describe('DailyStockV2', () => {
  it('(a) writes to the dailystocks_v2 collection', () => {
    assert.equal(DailyStock.collection.name, 'dailystocks_v2');
  });

  it('(b) defaults to draft with no submissions', async () => {
    const doc = await DailyStock.create({ restaurantId: RID, date: new Date('2026-08-11') });
    assert.equal(doc.status, 'draft');
    assert.deepEqual(doc.submissions.toObject(), []);
  });

  it('(c) one register per restaurant per date', async () => {
    const date = new Date('2026-08-11');
    await DailyStock.create({ restaurantId: RID, date });
    await assert.rejects(
      () => DailyStock.create({ restaurantId: RID, date }),
      (err) => err.code === 11000,
    );
  });

  it('(d) two restaurants may hold the same date', async () => {
    const date = new Date('2026-08-11');
    await DailyStock.create({ restaurantId: RID, date });
    await DailyStock.create({ restaurantId: new mongoose.Types.ObjectId(), date });
    assert.equal(await DailyStock.countDocuments({}), 2);
  });

  it('(e) an entry carries the count, the variance and its reason', async () => {
    const ingredientId = new mongoose.Types.ObjectId();
    const doc = await DailyStock.create({
      restaurantId: RID,
      date: new Date('2026-08-11'),
      entries: [{
        ingredientId, location: 'walk-in', unit: 'kg',
        opening: 12, purchases: 4, theoretical: 7.5,
        counted: 8, variance: 0.5, variancePercent: 6.67, band: 'red',
        varianceReason: 'wastage', varianceNote: 'dropped a tray',
      }],
    });
    const e = doc.entries[0];
    assert.equal(e.counted, 8);
    assert.equal(e.band, 'red');
    assert.equal(e.varianceReason, 'wastage');
  });

  it('(f) counted defaults to null, not zero — an uncounted row is not a zero count', async () => {
    const doc = await DailyStock.create({
      restaurantId: RID, date: new Date('2026-08-11'),
      entries: [{ ingredientId: new mongoose.Types.ObjectId(), unit: 'kg', opening: 1, purchases: 0, theoretical: 0 }],
    });
    assert.equal(doc.entries[0].counted, null);
    assert.equal(doc.entries[0].band, null);
  });

  it('(g) the variance reason enum is the register vocabulary, not the waste one', async () => {
    const path = DailyStock.schema.path('entries').schema.path('varianceReason');
    assert.deepEqual(
      path.enumValues.filter(Boolean).sort(),
      ['measurement_error', 'other', 'received_unlogged', 'spillage', 'theft', 'unrecorded_usage', 'wastage'].sort(),
    );
  });

  it('(h) an unknown variance reason is rejected', async () => {
    await assert.rejects(() => DailyStock.create({
      restaurantId: RID, date: new Date('2026-08-11'),
      entries: [{ ingredientId: new mongoose.Types.ObjectId(), unit: 'kg', opening: 0, purchases: 0, theoretical: 0, varianceReason: 'cooking_error' }],
    }));
  });

  it('(i) a submission records its own id so reopen can reverse exactly it', async () => {
    const submitId = new mongoose.Types.ObjectId();
    const doc = await DailyStock.create({
      restaurantId: RID, date: new Date('2026-08-11'),
      submissions: [{ submitId, at: new Date(), by: new mongoose.Types.ObjectId() }],
    });
    assert.equal(String(doc.submissions[0].submitId), String(submitId));
    assert.equal(doc.submissions[0].reversedAt, null);
  });
});

describe('IngredientV2.lastCountedAt', () => {
  it('(j) defaults to null', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Paneer', unit: 'kg' });
    assert.equal(ing.lastCountedAt, null);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd server && node --test src/models/v2/DailyStock.test.js
```

Expected: FAIL — `Cannot find module './DailyStock.js'`.

- [ ] **Step 3: Write the model**

Create `server/src/models/v2/DailyStock.js`:

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * The register's own reason vocabulary. Deliberately NOT the Log-waste list —
 * these are the words `server/src/models/DailyStock.js` already uses for a
 * variance, and staff know them. Verified against that file.
 */
const VARIANCE_REASONS = [
  'wastage', 'theft', 'spillage', 'measurement_error',
  'unrecorded_usage', 'received_unlogged', 'other',
];

const EntrySchema = new Schema(
  {
    ingredientId: { type: Schema.Types.ObjectId, ref: 'IngredientV2', required: true },
    location: { type: String, default: 'unassigned', trim: true },
    unit: { type: String },

    /** Snapshotted when the register was opened, so a late delivery cannot rewrite history. */
    opening: { type: Number, default: 0 },
    purchases: { type: Number, default: 0 },
    theoretical: { type: Number, default: 0 },

    // null, not 0 — an uncounted row and a row counted as empty are different facts.
    counted: { type: Number, default: null },
    variance: { type: Number, default: null },
    variancePercent: { type: Number, default: null },
    band: { type: String, enum: ['green', 'amber', 'red', null], default: null },

    varianceReason: { type: String, enum: [...VARIANCE_REASONS, null], default: null },
    varianceNote: { type: String, maxlength: 200, default: null },
  },
  { _id: true },
);

/**
 * One submit generation. A register can be submitted, reopened and submitted
 * again; reopen must reverse exactly the rows THIS generation wrote, so each
 * submit mints its own id and the ledger rows carry it as `referenceId`.
 * Reversing by register id instead would double-reverse on the second reopen.
 */
const SubmissionSchema = new Schema(
  {
    submitId: { type: Schema.Types.ObjectId, required: true },
    at: { type: Date, required: true },
    by: { type: Schema.Types.ObjectId, ref: 'User' },
    reversedAt: { type: Date, default: null },
    reversedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { _id: false },
);

const DailyStockSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    date: { type: Date, required: true },
    status: { type: String, enum: ['draft', 'submitted'], default: 'draft' },
    entries: { type: [EntrySchema], default: [] },
    submissions: { type: [SubmissionSchema], default: [] },
  },
  { timestamps: true },
);

DailyStockSchema.index({ restaurantId: 1, date: 1 }, { unique: true });

export { VARIANCE_REASONS };
export default mongoose.model('DailyStockV2', DailyStockSchema, 'dailystocks_v2');
```

- [ ] **Step 4: Add `lastCountedAt` to the ingredient**

In `server/src/models/v2/Ingredient.js`, beside `countCadence`:

```js
    /** Set by a register submit or by the All-stock "Count it" action. Drives cadence. */
    lastCountedAt: { type: Date, default: null },
```

- [ ] **Step 5: Run the tests to verify they pass**

```bash
cd server && node --test src/models/v2/DailyStock.test.js src/models/v2/Ingredient.test.js
```

Expected: PASS, 10/10 plus the existing Ingredient suite.

- [ ] **Step 6: Commit**

```bash
git add server/src/models/v2/DailyStock.js server/src/models/v2/DailyStock.test.js server/src/models/v2/Ingredient.js
git commit -m "feat(inventory-v2): DailyStockV2 with per-submission ids, and lastCountedAt"
```

---

### Task 2: Variance, as a percentage with bands

**Files:**
- Create: `server/src/services/v2/variance.js`
- Test: `server/src/services/v2/variance.test.js`

**Interfaces:**
- Produces: `computeVariance({ opening, purchases, theoretical, counted })` → `{ actualUsage, variance, variancePercent, band }`; `bandFor(variancePercent, variance)` → `'green' | 'amber' | 'red'`; `requiresReason(band)` → boolean; constants `AMBER_AT = 3`, `RED_AT = 5`.

**This replaces the 0.01 absolute tolerance** that makes the legacy register unusable — on a kg item it demands an explanation for ten grams, every day, on every line (spec §4.1).

**The maths, from spec §4.1:**

```
actual usage = opening + purchases − counted
variance     = actual usage − theoretical
variance %   = variance / theoretical × 100
```

Bands: under 3% green, 3–5% amber, 5%+ red. **A reason is required only on amber and red.**

**The case the spec does not state, decided here: `theoretical === 0`.** A percentage of zero is undefined, and this is common — an ingredient nothing sold today consumed. Rule: if `theoretical === 0` and the variance is also zero, that is green and `variancePercent` is `null`. If `theoretical === 0` and the variance is non-zero, stock moved that no recipe accounts for, which is the *strongest* signal the register can produce — red, with `variancePercent` still `null`. Reporting it as green because a division is impossible would hide precisely the case worth investigating.

**Pure module, no I/O**, so the bands can be tested exhaustively without a database and reused by Slice 6's reports.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/v2/variance.test.js`:

```js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeVariance, bandFor, requiresReason, AMBER_AT, RED_AT } from './variance.js';

describe('computeVariance', () => {
  it('(a) a perfect count is green with zero variance', () => {
    const r = computeVariance({ opening: 12, purchases: 4, theoretical: 7.5, counted: 8.5 });
    assert.equal(r.actualUsage, 7.5);
    assert.equal(r.variance, 0);
    assert.equal(r.variancePercent, 0);
    assert.equal(r.band, 'green');
  });

  it('(b) using more than the recipes say is a positive variance', () => {
    const r = computeVariance({ opening: 10, purchases: 0, theoretical: 5, counted: 4 });
    assert.equal(r.actualUsage, 6);
    assert.equal(r.variance, 1);
    assert.equal(r.variancePercent, 20);
    assert.equal(r.band, 'red');
  });

  it('(c) using less than the recipes say is a negative variance', () => {
    const r = computeVariance({ opening: 10, purchases: 0, theoretical: 5, counted: 6 });
    assert.equal(r.variance, -1);
    assert.equal(r.variancePercent, -20);
    assert.equal(r.band, 'red', 'the band is on magnitude — under-use is as suspicious as over-use');
  });

  it('(d) purchases during the day are added to what was available', () => {
    const r = computeVariance({ opening: 2, purchases: 10, theoretical: 6, counted: 6 });
    assert.equal(r.actualUsage, 6);
    assert.equal(r.variance, 0);
    assert.equal(r.band, 'green');
  });

  it('(e) 2.9% is green, 3% is amber — the boundary is inclusive at the band it names', () => {
    assert.equal(computeVariance({ opening: 100, purchases: 0, theoretical: 100, counted: 2.9 }).band, 'green');
    assert.equal(computeVariance({ opening: 100, purchases: 0, theoretical: 100, counted: 3 }).band, 'green');
    // 3% variance means actualUsage 103 against theoretical 100
    assert.equal(computeVariance({ opening: 103, purchases: 0, theoretical: 100, counted: 0 }).band, 'amber');
  });

  it('(f) 4.9% is amber, 5% is red', () => {
    assert.equal(computeVariance({ opening: 104.9, purchases: 0, theoretical: 100, counted: 0 }).band, 'amber');
    assert.equal(computeVariance({ opening: 105, purchases: 0, theoretical: 100, counted: 0 }).band, 'red');
  });

  it('(g) a ten-gram discrepancy on a 10 kg item is green — the legacy 0.01 tolerance called this a failure', () => {
    const r = computeVariance({ opening: 10, purchases: 0, theoretical: 5, counted: 4.99 });
    assert.equal(r.band, 'green');
    assert.ok(Math.abs(r.variancePercent) < AMBER_AT);
  });

  it('(h) theoretical 0 with a matching count is green and has no percentage', () => {
    const r = computeVariance({ opening: 3, purchases: 0, theoretical: 0, counted: 3 });
    assert.equal(r.variance, 0);
    assert.equal(r.variancePercent, null);
    assert.equal(r.band, 'green');
  });

  it('(i) theoretical 0 with stock missing is RED, not green — nothing accounts for the movement', () => {
    const r = computeVariance({ opening: 3, purchases: 0, theoretical: 0, counted: 1 });
    assert.equal(r.variance, 2);
    assert.equal(r.variancePercent, null);
    assert.equal(r.band, 'red');
  });

  it('(j) an uncounted row yields nulls, not zeros', () => {
    const r = computeVariance({ opening: 3, purchases: 0, theoretical: 1, counted: null });
    assert.deepEqual(r, { actualUsage: null, variance: null, variancePercent: null, band: null });
  });

  it('(k) results are rounded to 3 decimals, matching the ledger', () => {
    const r = computeVariance({ opening: 1 / 3, purchases: 0, theoretical: 0.1, counted: 0 });
    assert.equal(r.actualUsage, 0.333);
    assert.equal(String(r.variance).split('.')[1].length <= 3, true);
  });
});

describe('requiresReason', () => {
  it('(l) only amber and red demand a reason', () => {
    assert.equal(requiresReason('green'), false);
    assert.equal(requiresReason('amber'), true);
    assert.equal(requiresReason('red'), true);
    assert.equal(requiresReason(null), false);
  });
});

describe('bandFor', () => {
  it('(m) thresholds are the spec values', () => {
    assert.equal(AMBER_AT, 3);
    assert.equal(RED_AT, 5);
    assert.equal(bandFor(0, 0), 'green');
    assert.equal(bandFor(-4, -1), 'amber');
    assert.equal(bandFor(-9, -1), 'red');
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd server && node --test src/services/v2/variance.test.js
```

Expected: FAIL — `Cannot find module './variance.js'`.

- [ ] **Step 3: Write the module**

Create `server/src/services/v2/variance.js`:

```js
/**
 * Variance as a percentage, with bands — spec §4.1.
 *
 * Replaces the legacy register's 0.01 ABSOLUTE tolerance, which on a kg item
 * demanded an explanation for ten grams on every line every day, and is the
 * single largest reason that feature went unused.
 *
 * Pure: no I/O, no database. Slice 6's reports reuse it.
 */

/** Under this, green. At or above, amber. Spec §4.1. */
export const AMBER_AT = 3;
/** At or above this, red. Spec §4.1. */
export const RED_AT = 5;

const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

/**
 * @param {number|null} variancePercent - null when theoretical usage was zero
 * @param {number} variance - the signed absolute variance, used when percent is null
 * @returns {'green'|'amber'|'red'}
 */
export function bandFor(variancePercent, variance) {
  if (variancePercent === null || variancePercent === undefined) {
    // No theoretical usage to divide by. A zero variance is genuinely fine;
    // anything else is stock that moved with nothing to account for it, which
    // is the strongest signal this register produces — never dilute it to green
    // merely because a percentage cannot be formed.
    return round3(variance) === 0 ? 'green' : 'red';
  }
  const magnitude = Math.abs(variancePercent);
  if (magnitude >= RED_AT) return 'red';
  if (magnitude >= AMBER_AT) return 'amber';
  return 'green';
}

/** A reason is demanded only on amber and red — spec §4.1. */
export function requiresReason(band) {
  return band === 'amber' || band === 'red';
}

/**
 * theoretical usage = what the recipes say was consumed
 * actual usage      = opening + purchases − counted
 * variance          = actual − theoretical
 *
 * The band is taken on the MAGNITUDE: consuming less than the recipes predict
 * is as much a signal as consuming more — it usually means an unrecorded
 * delivery or a miscount, not good news.
 *
 * @param {{opening:number, purchases:number, theoretical:number, counted:number|null}} input
 * @returns {{actualUsage:number|null, variance:number|null, variancePercent:number|null, band:string|null}}
 */
export function computeVariance({ opening, purchases, theoretical, counted }) {
  if (counted === null || counted === undefined || !Number.isFinite(Number(counted))) {
    return { actualUsage: null, variance: null, variancePercent: null, band: null };
  }

  const theo = round3(theoretical);
  const actualUsage = round3(Number(opening) + Number(purchases) - Number(counted));
  const variance = round3(actualUsage - theo);
  const variancePercent = theo === 0 ? null : round3((variance / theo) * 100);

  return { actualUsage, variance, variancePercent, band: bandFor(variancePercent, variance) };
}
```

- [ ] **Step 4: Run the tests to verify they pass**

```bash
cd server && node --test src/services/v2/variance.test.js
```

Expected: PASS, 13/13.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/variance.js server/src/services/v2/variance.test.js
git commit -m "feat(inventory-v2): variance as a percentage with 3/5 bands"
```

---

### Task 3: Which ingredients are due today

**Files:**
- Create: `server/src/services/v2/countDue.js`
- Test: `server/src/services/v2/countDue.test.js`

**Interfaces:**
- Consumes: `IngredientV2` (`countCadence`, `lastCountedAt`, `isActive`, `location`); `dateRangeInTZ(raw, timeZone, period, startOffsetMinutes)` from `server/src/utils/dateRange.js`.
- Produces: `isDue(ingredient, now, timeZone)` → boolean; `dueIngredients(restaurantId, { now, timeZone })` → `Promise<Array<IngredientDoc>>` sorted by `location` then `name`.

**This is the single biggest adoption lever in the spec** (§4.2). Today the register lists every active ingredient — often 200 rows. Showing only what is due turns that into 8–15.

**The cadence rules:**

| `countCadence` | Due when |
|---|---|
| `daily` | it has not already been counted today, in the outlet's own timezone |
| `weekly` | never counted, or last counted 7 or more days ago |
| `monthly` | never counted, or last counted 30 or more days ago |
| `never` | never — the operator has opted this ingredient out entirely |

**Timezone matters and is not optional.** "Counted today" for a restaurant closing at 1am is a business-day question, not a UTC one. Use `dateRangeInTZ` — the same helper `inventory.controller.js` and `todayReport.controller.js` already use — rather than comparing raw dates. An outlet's zone lives at `restaurant.settings.timezone`; default to `Asia/Kolkata` when unset, which is what the rest of this codebase does.

**Ordering is by location, then name** (§4.3): staff count one physical pass per shelf. Sorting by category — which is what legacy does — sends them round the kitchen once per category.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/v2/countDue.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, due;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'countDueTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  due = await import('./countDue.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => { await Ingredient.deleteMany({}); });

const RID = new mongoose.Types.ObjectId();
const TZ = 'Asia/Kolkata';
/** A fixed "now": 2026-08-11 20:00 IST, i.e. an evening close. */
const NOW = new Date('2026-08-11T14:30:00.000Z');

const make = (fields) => Ingredient.create({ restaurantId: RID, unit: 'kg', ...fields });
const daysBefore = (n) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);

describe('isDue', () => {
  it('(a) a daily ingredient never counted is due', () => {
    assert.equal(due.isDue({ countCadence: 'daily', lastCountedAt: null }, NOW, TZ), true);
  });

  it('(b) a daily ingredient counted earlier the same business day is NOT due again', () => {
    // 2026-08-11 09:00 IST — same IST day as NOW
    const earlierToday = new Date('2026-08-11T03:30:00.000Z');
    assert.equal(due.isDue({ countCadence: 'daily', lastCountedAt: earlierToday }, NOW, TZ), false);
  });

  it('(c) a daily ingredient counted yesterday is due', () => {
    const yesterday = new Date('2026-08-10T14:30:00.000Z');
    assert.equal(due.isDue({ countCadence: 'daily', lastCountedAt: yesterday }, NOW, TZ), true);
  });

  it('(d) business day, not UTC day — 23:30 IST is still today, though it is already tomorrow in UTC terms for some zones', () => {
    // 2026-08-11 23:30 IST == 2026-08-11T18:00Z. Counting then, and asking at
    // 2026-08-11 20:00 IST, must read as the same business day.
    const lateToday = new Date('2026-08-11T18:00:00.000Z');
    assert.equal(due.isDue({ countCadence: 'daily', lastCountedAt: lateToday }, NOW, TZ), false);
  });

  it('(e) weekly is due at 7 days, not before', () => {
    assert.equal(due.isDue({ countCadence: 'weekly', lastCountedAt: daysBefore(6) }, NOW, TZ), false);
    assert.equal(due.isDue({ countCadence: 'weekly', lastCountedAt: daysBefore(7) }, NOW, TZ), true);
  });

  it('(f) monthly is due at 30 days, not before', () => {
    assert.equal(due.isDue({ countCadence: 'monthly', lastCountedAt: daysBefore(29) }, NOW, TZ), false);
    assert.equal(due.isDue({ countCadence: 'monthly', lastCountedAt: daysBefore(30) }, NOW, TZ), true);
  });

  it('(g) never is never due, however long it has been', () => {
    assert.equal(due.isDue({ countCadence: 'never', lastCountedAt: null }, NOW, TZ), false);
    assert.equal(due.isDue({ countCadence: 'never', lastCountedAt: daysBefore(400) }, NOW, TZ), false);
  });

  it('(h) an unset cadence falls back to weekly, the schema default', () => {
    assert.equal(due.isDue({ lastCountedAt: daysBefore(8) }, NOW, TZ), true);
    assert.equal(due.isDue({ lastCountedAt: daysBefore(1) }, NOW, TZ), false);
  });
});

describe('dueIngredients', () => {
  it('(i) returns only what is due, and only this restaurant\'s', async () => {
    await make({ name: 'Paneer', countCadence: 'daily', location: 'walk-in' });
    await make({ name: 'Rice', countCadence: 'never', location: 'dry-store' });
    await make({ name: 'Cloves', countCadence: 'monthly', lastCountedAt: daysBefore(2), location: 'dry-store' });
    await Ingredient.create({ restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs', unit: 'kg', countCadence: 'daily' });

    const rows = await due.dueIngredients(RID, { now: NOW, timeZone: TZ });
    assert.deepEqual(rows.map((r) => r.name), ['Paneer']);
  });

  it('(j) inactive ingredients are excluded', async () => {
    await make({ name: 'Retired', countCadence: 'daily', isActive: false });
    const rows = await due.dueIngredients(RID, { now: NOW, timeZone: TZ });
    assert.equal(rows.length, 0);
  });

  it('(k) ordered by location then name, so counting is one pass per shelf', async () => {
    await make({ name: 'Yoghurt', countCadence: 'daily', location: 'walk-in' });
    await make({ name: 'Atta', countCadence: 'daily', location: 'dry-store' });
    await make({ name: 'Butter', countCadence: 'daily', location: 'walk-in' });
    await make({ name: 'Gin', countCadence: 'daily', location: 'bar' });

    const rows = await due.dueIngredients(RID, { now: NOW, timeZone: TZ });
    assert.deepEqual(rows.map((r) => `${r.location}/${r.name}`), [
      'bar/Gin', 'dry-store/Atta', 'walk-in/Butter', 'walk-in/Yoghurt',
    ]);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd server && node --test src/services/v2/countDue.test.js
```

Expected: FAIL — `Cannot find module './countDue.js'`.

- [ ] **Step 3: Write the module**

Create `server/src/services/v2/countDue.js`:

```js
import Ingredient from '../../models/v2/Ingredient.js';
import { dateRangeInTZ } from '../../utils/dateRange.js';

/** Days after which a cadence comes due again. `daily` is handled separately. */
const INTERVAL_DAYS = { weekly: 7, monthly: 30 };
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Is this ingredient due to be counted right now? — spec §4.2.
 *
 * Showing only what is due is the single biggest adoption lever in the spec:
 * it turns a 200-row nightly ritual into 8-15 rows. Everything else about the
 * register is secondary to staff actually finishing it.
 *
 * `daily` is a BUSINESS-day question, not a 24-hour one. A restaurant closing
 * at 1am counts "today" by its own calendar, so this compares business days in
 * the outlet's zone rather than subtracting timestamps.
 *
 * @param {{countCadence?: string, lastCountedAt?: Date|null}} ingredient
 * @param {Date} now
 * @param {string} timeZone - IANA zone, e.g. 'Asia/Kolkata'
 */
export function isDue(ingredient, now, timeZone) {
  const cadence = ingredient?.countCadence || 'weekly';
  if (cadence === 'never') return false;

  const last = ingredient?.lastCountedAt ? new Date(ingredient.lastCountedAt) : null;
  if (!last) return true;

  if (cadence === 'daily') {
    const { start } = dateRangeInTZ(now, timeZone, 'day');
    return last < start;
  }

  const days = INTERVAL_DAYS[cadence] ?? INTERVAL_DAYS.weekly;
  return now.getTime() - last.getTime() >= days * DAY_MS;
}

/**
 * Every active ingredient this outlet owes a count on, ordered by where it
 * physically sits then by name — spec §4.3, so counting is one pass per shelf.
 * Legacy sorts by category, which sends staff round the kitchen once per
 * category.
 *
 * The cadence filter runs in JS rather than in the query because `daily`
 * depends on a timezone-resolved business-day boundary; the candidate set is
 * one outlet's ingredient list, so the cost is trivial.
 *
 * @param {string|ObjectId} restaurantId
 * @param {{ now?: Date, timeZone?: string }} opts
 */
export async function dueIngredients(restaurantId, { now = new Date(), timeZone = 'Asia/Kolkata' } = {}) {
  const all = await Ingredient.find({ restaurantId, isActive: true })
    .select('name unit location countCadence lastCountedAt stock cost')
    .lean();

  return all
    .filter((ing) => isDue(ing, now, timeZone))
    .sort((a, b) =>
      String(a.location || 'unassigned').localeCompare(String(b.location || 'unassigned')) ||
      String(a.name).localeCompare(String(b.name)));
}
```

- [ ] **Step 4: Verify `dateRangeInTZ`'s contract before trusting it**

It is at `server/src/utils/dateRange.js:12` with signature `dateRangeInTZ(raw, timeZone, period, startOffsetMinutes = 0)`. Read it and confirm it returns an object exposing `start`. If the property is named differently, use the real name — do not adapt the helper.

```bash
cd server && sed -n '1,60p' src/utils/dateRange.js
```

- [ ] **Step 5: Run the tests to verify they pass**

```bash
cd server && node --test src/services/v2/countDue.test.js
```

Expected: PASS, 11/11.

- [ ] **Step 6: Commit**

```bash
git add server/src/services/v2/countDue.js server/src/services/v2/countDue.test.js
git commit -m "feat(inventory-v2): show only what is due today, ordered by location"
```

---

### Task 4: The register read model

**Files:**
- Create: `server/src/controllers/v2/register.controller.js`
- Create: `server/src/middleware/requireDailyRegisterV2.js`
- Modify: `server/src/routes/v2/stock.routes.js`
- Test: `server/src/controllers/v2/register.controller.test.js`

**Interfaces:**
- Consumes: `dueIngredients` (Task 3); `computeVariance` (Task 2); `DailyStockV2` (Task 1); `assertRestaurantMatch` from `server/src/controllers/v2/stock.controller.js`; `StockLogV2`.
- Produces: `getRegister(req, res, next)` — `GET /register/:date`; `requireDailyRegisterV2` middleware.

**The register ships DARK** (spec §5.3). Purchase orders, Suppliers and the Daily register are enabled per outlet, because shipping them on for everyone is precisely how a four-screen product grows back into a twelve-tab one. Benne Podi, Affocarto, Luscious and Radhe buy from the market and note it; a nightly full-register ritual is ceremony they will skip. So this needs a **second** flag, `Restaurant.flags.dailyRegisterV2`, on top of `flags.inventoryV2`.

**Opening is snapshotted once, at creation.** The first `GET` of a date creates the register and records each due ingredient's stock as `opening`. Every later `GET` recomputes `purchases` and `theoretical` from ledger rows written **after the register's `createdAt`**. This is why no historical stock reconstruction is needed: anything before the snapshot is already inside `opening`.

**`purchases` and `theoretical` come from the ledger, never from a second stored copy:**
- `purchases` = Σ of `purchase` and `production` rows since `createdAt` (stock arriving)
- `theoretical` = Σ of |`consumption` rows| since `createdAt` (what recipes say went out)

`waste` and `adjustment` rows are deliberately in neither. Waste is stock leaving for a reason the operator already recorded, and an adjustment is a previous count — folding either into `theoretical` would make the register explain away exactly the discrepancies it exists to surface.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/v2/register.controller.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, DailyStock, Restaurant, ctrl, ledger;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'registerControllerTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  DailyStock = (await import('../../models/v2/DailyStock.js')).default;
  Restaurant = (await import('../../models/Restaurant.js')).default;
  ctrl = await import('./register.controller.js');
  ledger = await import('../../services/v2/stockLedger.service.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([
    Ingredient.deleteMany({}), StockLog.deleteMany({}),
    DailyStock.deleteMany({}), Restaurant.deleteMany({}),
  ]);
});

const RID = new mongoose.Types.ObjectId();
const USER = new mongoose.Types.ObjectId();

function mockRes() {
  return {
    body: null, statusCode: 200,
    status(c) { this.statusCode = c; return this; },
    json(p) { this.body = p; return this; },
  };
}
const mockReq = (over = {}) => ({
  params: { restaurantId: String(RID), date: '2026-08-11', ...(over.params || {}) },
  query: over.query || {},
  body: over.body || {},
  user: { restaurantId: String(RID), id: String(USER), role: over.role || 'owner' },
});

const make = (fields) => Ingredient.create({ restaurantId: RID, unit: 'kg', ...fields });

async function assertInvariant() {
  const r = await ledger.verifyLedgerInvariant(RID);
  assert.equal(r.ok, true, `ledger drift: ${JSON.stringify(r.mismatches)}`);
}

describe('getRegister', () => {
  it('(a) creates the register on first call and snapshots opening from live stock', async () => {
    const ing = await make({ name: 'Paneer', countCadence: 'daily', location: 'walk-in' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 12 }], { type: 'purchase' });

    const res = mockRes();
    await ctrl.getRegister(mockReq(), res, (e) => { throw e; });

    assert.equal(res.body.status, 'draft');
    assert.equal(res.body.rows.length, 1);
    assert.equal(res.body.rows[0].opening, 12);
    assert.equal(res.body.rows[0].counted, null);
    assert.equal(await DailyStock.countDocuments({ restaurantId: RID }), 1);
    await assertInvariant();
  });

  it('(b) a second call returns the same register, not a new one', async () => {
    const ing = await make({ name: 'Paneer', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 12 }], { type: 'purchase' });

    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    assert.equal(await DailyStock.countDocuments({ restaurantId: RID }), 1);
  });

  it('(c) opening does not move when stock changes after the register was opened', async () => {
    const ing = await make({ name: 'Paneer', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 12 }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });

    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 5 }], { type: 'purchase' });
    const res = mockRes();
    await ctrl.getRegister(mockReq(), res, (e) => { throw e; });

    assert.equal(res.body.rows[0].opening, 12, 'opening is a snapshot, not a live read');
    assert.equal(res.body.rows[0].purchases, 5);
    await assertInvariant();
  });

  it('(d) theoretical is the consumption since opening, as a positive number', async () => {
    const ing = await make({ name: 'Paneer', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 12 }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });

    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -4.5 }], { type: 'consumption', referenceType: 'order' });
    const res = mockRes();
    await ctrl.getRegister(mockReq(), res, (e) => { throw e; });

    assert.equal(res.body.rows[0].theoretical, 4.5);
    assert.equal(res.body.rows[0].expected, 7.5, 'opening + purchases - theoretical');
    await assertInvariant();
  });

  it('(e) waste and adjustments are in NEITHER purchases nor theoretical', async () => {
    const ing = await make({ name: 'Paneer', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 12 }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });

    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -1 }], { type: 'waste', referenceType: 'waste_log' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -2 }], { type: 'adjustment', referenceType: 'stock_take' });

    const res = mockRes();
    await ctrl.getRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.body.rows[0].theoretical, 0);
    assert.equal(res.body.rows[0].purchases, 0);
    await assertInvariant();
  });

  it('(f) only ingredients due today appear, and the summary names the rest', async () => {
    await make({ name: 'Paneer', countCadence: 'daily' });
    await make({ name: 'Rice', countCadence: 'never' });
    await make({ name: 'Salt', countCadence: 'never' });

    const res = mockRes();
    await ctrl.getRegister(mockReq(), res, (e) => { throw e; });
    assert.deepEqual(res.body.rows.map((r) => r.name), ['Paneer']);
    assert.equal(res.body.summary.due, 1);
    assert.equal(res.body.summary.total, 3);
  });

  it('(g) rows are grouped by location, in location then name order', async () => {
    await make({ name: 'Yoghurt', countCadence: 'daily', location: 'walk-in' });
    await make({ name: 'Atta', countCadence: 'daily', location: 'dry-store' });
    await make({ name: 'Butter', countCadence: 'daily', location: 'walk-in' });

    const res = mockRes();
    await ctrl.getRegister(mockReq(), res, (e) => { throw e; });
    assert.deepEqual(res.body.rows.map((r) => r.name), ['Atta', 'Butter', 'Yoghurt']);
    assert.deepEqual(res.body.locations, ['dry-store', 'walk-in']);
  });

  it('(h) a counted row carries its variance and band back', async () => {
    const ing = await make({ name: 'Paneer', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 10 }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -5 }], { type: 'consumption', referenceType: 'order' });

    const doc = await DailyStock.findOne({ restaurantId: RID });
    doc.entries[0].counted = 4;   // used 6 against a theoretical 5 → +20%
    await doc.save();

    const res = mockRes();
    await ctrl.getRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.body.rows[0].variance, 1);
    assert.equal(res.body.rows[0].variancePercent, 20);
    assert.equal(res.body.rows[0].band, 'red');
  });

  it('(i) another restaurant\'s register is refused', async () => {
    const req = mockReq({ params: { restaurantId: String(new mongoose.Types.ObjectId()), date: '2026-08-11' } });
    let caught = null;
    await ctrl.getRegister(req, mockRes(), (e) => { caught = e; });
    assert.equal(caught?.status, 403);
  });

  it('(j) a malformed date is refused', async () => {
    const res = mockRes();
    await ctrl.getRegister(mockReq({ params: { date: 'yesterday' } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd server && node --test src/controllers/v2/register.controller.test.js
```

Expected: FAIL — `Cannot find module './register.controller.js'`.

- [ ] **Step 3: Write the register flag gate**

Create `server/src/middleware/requireDailyRegisterV2.js`:

```js
import Restaurant from '../models/Restaurant.js';

/**
 * The Daily register ships DARK — spec §5.3. Purchase orders, Suppliers and
 * this register are enabled per outlet, because shipping them on for everyone
 * is exactly how a four-screen product grows back into a twelve-tab one. A
 * market-buying outlet will skip a nightly full-register ritual, and a screen
 * they skip is worse than a screen they do not have.
 *
 * Mount AFTER requireInventoryV2 — an outlet cannot have the register without
 * the inventory it counts.
 */
export async function requireDailyRegisterV2(req, res, next) {
  try {
    const r = await Restaurant.findById(req.params.restaurantId).select('flags.dailyRegisterV2').lean();
    if (r?.flags?.dailyRegisterV2 === true) return next();
    return res.status(403).json({ error: 'The daily register is not switched on for this outlet' });
  } catch (err) {
    return next(err);
  }
}

export default requireDailyRegisterV2;
```

- [ ] **Step 4: Write the read model**

Create `server/src/controllers/v2/register.controller.js`:

```js
import mongoose from 'mongoose';
import DailyStock from '../../models/v2/DailyStock.js';
import StockLog from '../../models/v2/StockLog.js';
import Ingredient from '../../models/v2/Ingredient.js';
import Restaurant from '../../models/Restaurant.js';
import { dueIngredients } from '../../services/v2/countDue.js';
import { computeVariance } from '../../services/v2/variance.js';
import { assertRestaurantMatch } from './stock.controller.js';

const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

function bad(res, message) {
  return res.status(400).json({ error: message });
}

/** `YYYY-MM-DD` → a UTC midnight Date, or null. The register is keyed by calendar date. */
export function parseRegisterDate(raw) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(raw || ''))) return null;
  const d = new Date(`${raw}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

async function timeZoneFor(restaurantId) {
  const r = await Restaurant.findById(restaurantId).select('settings.timezone').lean();
  return r?.settings?.timezone || 'Asia/Kolkata';
}

/**
 * Ledger movement for these ingredients since the register was opened.
 *
 * `waste` and `adjustment` are deliberately in neither bucket. Waste is stock
 * leaving for a reason the operator already recorded, and an adjustment is a
 * previous count — folding either into `theoretical` would let the register
 * explain away the very discrepancies it exists to surface.
 *
 * @returns {Promise<Map<string, {purchases:number, theoretical:number}>>}
 */
async function movementSince(restaurantId, ingredientIds, since) {
  const rows = await StockLog.aggregate([
    {
      $match: {
        restaurantId: new mongoose.Types.ObjectId(String(restaurantId)),
        ingredientId: { $in: ingredientIds.map((id) => new mongoose.Types.ObjectId(String(id))) },
        createdAt: { $gte: since },
        type: { $in: ['purchase', 'production', 'consumption'] },
      },
    },
    {
      $group: {
        _id: { ingredientId: '$ingredientId', type: '$type' },
        total: { $sum: '$quantity' },
      },
    },
  ]);

  const byId = new Map();
  for (const r of rows) {
    const key = String(r._id.ingredientId);
    const acc = byId.get(key) || { purchases: 0, theoretical: 0 };
    if (r._id.type === 'consumption') acc.theoretical += Math.abs(r.total);
    else acc.purchases += r.total;
    byId.set(key, acc);
  }
  return byId;
}

/**
 * GET /register/:date — open the register, creating it on first call.
 *
 * `opening` is snapshotted once, at creation, and never re-read. Everything
 * that moved before the snapshot is already inside it, which is why no
 * historical stock reconstruction is needed: purchases and theoretical are
 * simply the ledger since `createdAt`.
 */
export async function getRegister(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const date = parseRegisterDate(req.params.date);
    if (!date) return bad(res, 'Date must be YYYY-MM-DD');

    const timeZone = await timeZoneFor(restaurantId);

    let doc = await DailyStock.findOne({ restaurantId, date });
    if (!doc) {
      const due = await dueIngredients(restaurantId, { now: new Date(), timeZone });
      doc = await DailyStock.create({
        restaurantId,
        date,
        entries: due.map((i) => ({
          ingredientId: i._id,
          location: i.location || 'unassigned',
          unit: i.unit,
          opening: round3(i.stock),
          purchases: 0,
          theoretical: 0,
        })),
      });
    }

    const ingredientIds = doc.entries.map((e) => e.ingredientId);
    const [names, movement] = await Promise.all([
      Ingredient.find({ _id: { $in: ingredientIds }, restaurantId }).select('name').lean(),
      movementSince(restaurantId, ingredientIds, doc.createdAt),
    ]);
    const nameById = new Map(names.map((n) => [String(n._id), n.name]));

    const rows = doc.entries.map((e) => {
      const m = movement.get(String(e.ingredientId)) || { purchases: 0, theoretical: 0 };
      const purchases = round3(m.purchases);
      const theoretical = round3(m.theoretical);
      const v = computeVariance({
        opening: e.opening, purchases, theoretical, counted: e.counted,
      });
      return {
        ingredientId: String(e.ingredientId),
        name: nameById.get(String(e.ingredientId)) || '(deleted)',
        unit: e.unit,
        location: e.location || 'unassigned',
        opening: round3(e.opening),
        purchases,
        theoretical,
        expected: round3(e.opening + purchases - theoretical),
        counted: e.counted,
        variance: v.variance,
        variancePercent: v.variancePercent,
        band: v.band,
        varianceReason: e.varianceReason,
        varianceNote: e.varianceNote,
      };
    });

    const totalActive = await Ingredient.countDocuments({ restaurantId, isActive: true });

    res.json({
      date: req.params.date,
      status: doc.status,
      rows,
      locations: [...new Set(rows.map((r) => r.location))].sort(),
      summary: {
        due: rows.length,
        total: totalActive,
        counted: rows.filter((r) => r.counted !== null && r.counted !== undefined).length,
        amber: rows.filter((r) => r.band === 'amber').length,
        red: rows.filter((r) => r.band === 'red').length,
      },
    });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 5: Wire the route**

In `server/src/routes/v2/stock.routes.js`, add the imports and one route. The register gets its own guard array — it needs the dark flag on top of everything the stock routes need:

```js
import { requireDailyRegisterV2 } from '../../middleware/requireDailyRegisterV2.js';
import * as register from '../../controllers/v2/register.controller.js';
```

```js
const registerGuards = [...guards, requireDailyRegisterV2];

router.get('/register/:date', ...registerGuards, register.getRegister);
```

- [ ] **Step 6: Run the tests to verify they pass**

```bash
cd server && node --test src/controllers/v2/register.controller.test.js
```

Expected: PASS, 10/10.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/v2/register.controller.js \
        server/src/controllers/v2/register.controller.test.js \
        server/src/middleware/requireDailyRegisterV2.js \
        server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory-v2): the daily register read model, behind its own dark flag"
```

---

### Task 5: Saving counts touches no stock

**Files:**
- Modify: `server/src/controllers/v2/register.controller.js`
- Modify: `server/src/routes/v2/stock.routes.js`
- Test: `server/src/controllers/v2/register.controller.test.js` (append a describe block)

**Interfaces:**
- Produces: `patchRegister(req, res, next)` — `PATCH /register/:date`, body `{ entries: [{ ingredientId, counted?, varianceReason?, varianceNote? }] }`, responding `{ ok: true, rows, summary }` in the same shape `getRegister` returns.

**This is the fix for spec §6's "Register writes stock per keystroke".** Legacy `patchDailyStock` calls `updateIngredientStock` on every save, so typing "4" then "4.2" moves stock twice and leaves two ledger rows. **This handler must not call `applyStockChange` at all.** The register is a worksheet; it touches stock once, at close, in Task 6.

**A count of `null` clears the entry.** An operator who typed a figure by mistake must be able to unset it, and `null` is distinct from `0` — one means "not counted", the other means "counted, and the shelf was empty".

- [ ] **Step 1: Write the failing test**

Append to `server/src/controllers/v2/register.controller.test.js`:

```js
describe('patchRegister', () => {
  async function openRegisterWith(stock = 10) {
    const ing = await make({ name: 'Paneer', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: stock }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    return ing;
  }

  it('(a) saves a count and returns the recomputed band, without moving stock', async () => {
    const ing = await openRegisterWith(10);
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -5 }], { type: 'consumption', referenceType: 'order' });
    const before = (await Ingredient.findById(ing._id).lean()).stock;

    const res = mockRes();
    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: 4 }] } }),
      res, (e) => { throw e; },
    );

    assert.equal(res.body.rows[0].counted, 4);
    assert.equal(res.body.rows[0].band, 'red');
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, before, 'a patch must not move stock');
    await assertInvariant();
  });

  it('(b) writes NO ledger row — this is the per-keystroke bug the slice removes', async () => {
    const ing = await openRegisterWith(10);
    const before = await StockLog.countDocuments({ restaurantId: RID });

    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: 9 }] } }),
      mockRes(), (e) => { throw e; },
    );
    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: 9.5 }] } }),
      mockRes(), (e) => { throw e; },
    );

    assert.equal(await StockLog.countDocuments({ restaurantId: RID }), before);
    await assertInvariant();
  });

  it('(c) a null count clears the entry, and is not the same as zero', async () => {
    const ing = await openRegisterWith(10);
    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: 0 }] } }),
      mockRes(), (e) => { throw e; },
    );
    let doc = await DailyStock.findOne({ restaurantId: RID });
    assert.equal(doc.entries[0].counted, 0);

    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: null }] } }),
      mockRes(), (e) => { throw e; },
    );
    doc = await DailyStock.findOne({ restaurantId: RID });
    assert.equal(doc.entries[0].counted, null);
    assert.equal(doc.entries[0].band, null);
  });

  it('(d) the reason and note are saved', async () => {
    const ing = await openRegisterWith(10);
    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: 2, varianceReason: 'theft', varianceNote: 'back door open' }] } }),
      mockRes(), (e) => { throw e; },
    );
    const doc = await DailyStock.findOne({ restaurantId: RID });
    assert.equal(doc.entries[0].varianceReason, 'theft');
    assert.equal(doc.entries[0].varianceNote, 'back door open');
  });

  it('(e) an unknown variance reason is refused before anything is written', async () => {
    const ing = await openRegisterWith(10);
    const res = mockRes();
    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: 2, varianceReason: 'cooking_error' }] } }),
      res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 400);
    const doc = await DailyStock.findOne({ restaurantId: RID });
    assert.equal(doc.entries[0].counted, null, 'nothing may be saved on a rejected patch');
  });

  it('(f) a negative count is refused', async () => {
    const ing = await openRegisterWith(10);
    const res = mockRes();
    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: -1 }] } }),
      res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 400);
  });

  it('(g) an ingredient that is not on this register is ignored, not an error', async () => {
    await openRegisterWith(10);
    const stranger = await make({ name: 'Rice', countCadence: 'never' });
    const res = mockRes();
    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(stranger._id), counted: 3 }] } }),
      res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.rows.length, 1);
  });

  it('(h) a submitted register refuses edits until it is reopened', async () => {
    await openRegisterWith(10);
    await DailyStock.updateOne({ restaurantId: RID }, { $set: { status: 'submitted' } });
    const res = mockRes();
    await ctrl.patchRegister(
      mockReq({ body: { entries: [] } }), res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /reopen/i);
  });

  it('(i) a register that does not exist yet is a 404, not a silent create', async () => {
    const res = mockRes();
    await ctrl.patchRegister(
      mockReq({ params: { date: '2026-08-09' }, body: { entries: [] } }), res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 404);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd server && node --test src/controllers/v2/register.controller.test.js
```

Expected: FAIL — `ctrl.patchRegister is not a function`.

- [ ] **Step 3: Write the handler**

Append to `server/src/controllers/v2/register.controller.js`. Add the import at the top:

```js
import { VARIANCE_REASONS } from '../../models/v2/DailyStock.js';
```

Refactor the response building in `getRegister` into a shared helper so both handlers return an identical shape — extract the block that builds `rows`, `locations` and `summary` into:

```js
/**
 * Build the response body from a register document. Shared by every handler so
 * the client sees one shape whatever it just did, and so the variance maths has
 * exactly one implementation.
 */
async function buildRegisterBody(restaurantId, doc, dateParam) {
  const ingredientIds = doc.entries.map((e) => e.ingredientId);
  const [names, movement, totalActive] = await Promise.all([
    Ingredient.find({ _id: { $in: ingredientIds }, restaurantId }).select('name').lean(),
    movementSince(restaurantId, ingredientIds, doc.createdAt),
    Ingredient.countDocuments({ restaurantId, isActive: true }),
  ]);
  const nameById = new Map(names.map((n) => [String(n._id), n.name]));

  const rows = doc.entries.map((e) => {
    const m = movement.get(String(e.ingredientId)) || { purchases: 0, theoretical: 0 };
    const purchases = round3(m.purchases);
    const theoretical = round3(m.theoretical);
    const v = computeVariance({ opening: e.opening, purchases, theoretical, counted: e.counted });
    return {
      ingredientId: String(e.ingredientId),
      name: nameById.get(String(e.ingredientId)) || '(deleted)',
      unit: e.unit,
      location: e.location || 'unassigned',
      opening: round3(e.opening),
      purchases,
      theoretical,
      expected: round3(e.opening + purchases - theoretical),
      counted: e.counted,
      variance: v.variance,
      variancePercent: v.variancePercent,
      band: v.band,
      varianceReason: e.varianceReason,
      varianceNote: e.varianceNote,
    };
  });

  return {
    date: dateParam,
    status: doc.status,
    rows,
    locations: [...new Set(rows.map((r) => r.location))].sort(),
    summary: {
      due: rows.length,
      total: totalActive,
      counted: rows.filter((r) => r.counted !== null && r.counted !== undefined).length,
      amber: rows.filter((r) => r.band === 'amber').length,
      red: rows.filter((r) => r.band === 'red').length,
    },
  };
}
```

Then have `getRegister` end with `res.json(await buildRegisterBody(restaurantId, doc, req.params.date));`, and add:

```js
/**
 * PATCH /register/:date — save counts and reasons. Moves NO stock.
 *
 * Legacy `patchDailyStock` called the stock mutator on every save, so typing
 * "4" and then "4.2" moved stock twice and left two ledger rows behind. The
 * register is a worksheet: it touches stock exactly once, at submit.
 *
 * Do not add a stock write here. If you find yourself wanting one, the bug is
 * elsewhere.
 */
export async function patchRegister(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const date = parseRegisterDate(req.params.date);
    if (!date) return bad(res, 'Date must be YYYY-MM-DD');

    const updates = req.body?.entries;
    if (!Array.isArray(updates)) return bad(res, 'entries array required');

    // Validate everything before writing anything, so a bad reason on the
    // fourth row cannot leave the first three saved.
    for (const u of updates) {
      if (u.counted !== undefined && u.counted !== null) {
        const n = Number(u.counted);
        if (!Number.isFinite(n)) return bad(res, 'Counts must be numbers');
        if (n < 0) return bad(res, 'A count cannot be negative');
      }
      if (u.varianceReason !== undefined && u.varianceReason !== null && u.varianceReason !== ''
          && !VARIANCE_REASONS.includes(u.varianceReason)) {
        return bad(res, 'Pick a reason from the list');
      }
    }

    const doc = await DailyStock.findOne({ restaurantId, date });
    if (!doc) return res.status(404).json({ error: 'No register open for that date' });
    if (doc.status === 'submitted') {
      return bad(res, 'This register is closed. Reopen it before editing.');
    }

    for (const u of updates) {
      const entry = doc.entries.find((e) => String(e.ingredientId) === String(u.ingredientId));
      if (!entry) continue;   // not on this register — silently ignored, not an error
      if (u.counted !== undefined) {
        entry.counted = u.counted === null ? null : round3(u.counted);
        if (entry.counted === null) {
          entry.variance = null;
          entry.variancePercent = null;
          entry.band = null;
        }
      }
      if (u.varianceReason !== undefined) {
        entry.varianceReason = u.varianceReason === '' ? null : u.varianceReason;
      }
      if (u.varianceNote !== undefined) entry.varianceNote = u.varianceNote;
    }

    await doc.save();
    res.json({ ok: true, ...(await buildRegisterBody(restaurantId, doc, req.params.date)) });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 4: Wire the route**

```js
router.patch('/register/:date', ...registerGuards, register.patchRegister);
```

- [ ] **Step 5: Run the tests to verify they pass**

```bash
cd server && node --test src/controllers/v2/register.controller.test.js
```

Expected: PASS, 19/19.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/v2/register.controller.js \
        server/src/controllers/v2/register.controller.test.js \
        server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory-v2): register counts save without touching stock"
```

---

### Task 6: Submit — one write, at close

**Files:**
- Modify: `server/src/controllers/v2/register.controller.js`
- Modify: `server/src/controllers/v2/stockActions.controller.js`
- Modify: `server/src/routes/v2/stock.routes.js`
- Test: `server/src/controllers/v2/register.controller.test.js` (append a describe block)

**Interfaces:**
- Consumes: `applyStockChange`.
- Produces: `submitRegister(req, res, next)` — `POST /register/:date/submit`, responding `{ ok: true, applied, amber, red, submitId }`.

**One `applyStockChange` call for the whole register**, with `set` per counted ingredient — so the ledger records one coherent close, not a scatter of keystrokes.

**Every row it writes carries `referenceType: 'daily_stock'` and `referenceId: submitId`**, where `submitId` is minted fresh for this submission and recorded in `doc.submissions`. That is what makes Task 7's reopen exact: it reverses that generation and nothing else. Using the register's own `_id` would make a second reopen re-reverse the first submission's rows.

**A reason is required only on amber and red** (spec §4.1) — via `requiresReason` from the variance module, never a re-implementation of the thresholds.

**Submit also stamps `lastCountedAt`**, which is what makes the cadence work: an ingredient counted tonight will not be asked for again until its cadence comes round. For the same reason, **Slice 3's `countStock` must stamp it too** — counting Paneer from the All stock screen at 9am should stop the register asking again at 11pm.

- [ ] **Step 1: Write the failing test**

Append to `server/src/controllers/v2/register.controller.test.js`:

```js
describe('submitRegister', () => {
  async function openWith(stock, consumed) {
    const ing = await make({ name: 'Paneer', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: stock }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    if (consumed) {
      await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -consumed }], { type: 'consumption', referenceType: 'order' });
    }
    return ing;
  }
  const count = (ing, counted, extra = {}) => ctrl.patchRegister(
    mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted, ...extra }] } }),
    mockRes(), (e) => { throw e; },
  );

  it('(a) applies each count once and closes the register', async () => {
    const ing = await openWith(10, 5);
    await count(ing, 5);

    const res = mockRes();
    await ctrl.submitRegister(mockReq(), res, (e) => { throw e; });

    assert.equal(res.body.ok, true);
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 5);
    assert.equal((await DailyStock.findOne({ restaurantId: RID })).status, 'submitted');
    await assertInvariant();
  });

  it('(b) writes exactly ONE ledger row per counted ingredient, tagged with the submit id', async () => {
    const ing = await openWith(10, 5);
    await count(ing, 4);
    const res = mockRes();
    await ctrl.submitRegister(mockReq(), res, (e) => { throw e; });

    const rows = await StockLog.find({ restaurantId: RID, referenceType: 'daily_stock' }).lean();
    assert.equal(rows.length, 1);
    assert.equal(String(rows[0].referenceId), String(res.body.submitId));
    assert.equal(rows[0].type, 'adjustment');
    await assertInvariant();
  });

  it('(c) a count matching the shelf writes no row, and is still a valid close', async () => {
    const ing = await openWith(10, 5);
    await count(ing, 5);   // stock is already 5
    const res = mockRes();
    await ctrl.submitRegister(mockReq(), res, (e) => { throw e; });

    assert.equal(res.statusCode, 200);
    assert.equal(await StockLog.countDocuments({ restaurantId: RID, referenceType: 'daily_stock' }), 0);
    assert.equal((await DailyStock.findOne({ restaurantId: RID })).status, 'submitted');
    await assertInvariant();
  });

  it('(d) an uncounted row blocks the close and names what is missing', async () => {
    await openWith(10, 5);
    const res = mockRes();
    await ctrl.submitRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /count/i);
  });

  it('(e) a green variance needs no reason — the legacy 0.01 tolerance demanded one', async () => {
    const ing = await openWith(100, 50);
    await count(ing, 49.5);   // 1% off
    const res = mockRes();
    await ctrl.submitRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200);
    await assertInvariant();
  });

  it('(f) an amber variance without a reason is refused', async () => {
    const ing = await openWith(100, 50);
    await count(ing, 48);   // 4% off
    const res = mockRes();
    await ctrl.submitRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /reason/i);
  });

  it('(g) an amber variance WITH a reason closes', async () => {
    const ing = await openWith(100, 50);
    await count(ing, 48, { varianceReason: 'measurement_error' });
    const res = mockRes();
    await ctrl.submitRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.amber, 1);
    await assertInvariant();
  });

  it('(h) submitting stamps lastCountedAt, so the cadence stops asking', async () => {
    const ing = await openWith(10, 5);
    await count(ing, 5);
    await ctrl.submitRegister(mockReq(), mockRes(), (e) => { throw e; });
    const after = await Ingredient.findById(ing._id).lean();
    assert.ok(after.lastCountedAt instanceof Date);
  });

  it('(i) an already-submitted register cannot be submitted twice', async () => {
    const ing = await openWith(10, 5);
    await count(ing, 5);
    await ctrl.submitRegister(mockReq(), mockRes(), (e) => { throw e; });
    const res = mockRes();
    await ctrl.submitRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  it('(j) the submission is recorded, unreversed', async () => {
    const ing = await openWith(10, 5);
    await count(ing, 4);
    await ctrl.submitRegister(mockReq(), mockRes(), (e) => { throw e; });
    const doc = await DailyStock.findOne({ restaurantId: RID });
    assert.equal(doc.submissions.length, 1);
    assert.equal(doc.submissions[0].reversedAt, null);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd server && node --test src/controllers/v2/register.controller.test.js
```

Expected: FAIL — `ctrl.submitRegister is not a function`.

- [ ] **Step 3: Write the handler**

Append to `server/src/controllers/v2/register.controller.js`. Add imports:

```js
import { applyStockChange } from '../../services/v2/stockLedger.service.js';
import { computeVariance, requiresReason } from '../../services/v2/variance.js';
```

(`computeVariance` is already imported — extend the existing line rather than adding a second import.)

```js
/**
 * POST /register/:date/submit — close the register.
 *
 * One applyStockChange for the whole register, so the ledger records a single
 * coherent close rather than a scatter of keystrokes. Each row carries a
 * freshly minted `submitId` as its referenceId, and that id is recorded on the
 * document — which is what lets reopen reverse exactly this generation. Using
 * the register's own _id instead would make a second reopen re-reverse the
 * first submission's rows.
 */
export async function submitRegister(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const date = parseRegisterDate(req.params.date);
    if (!date) return bad(res, 'Date must be YYYY-MM-DD');

    const doc = await DailyStock.findOne({ restaurantId, date });
    if (!doc) return res.status(404).json({ error: 'No register open for that date' });
    if (doc.status === 'submitted') return bad(res, 'This register is already closed');

    const body = await buildRegisterBody(restaurantId, doc, req.params.date);

    const uncounted = body.rows.filter((r) => r.counted === null || r.counted === undefined);
    if (uncounted.length) {
      return bad(res, `Still to count: ${uncounted.map((r) => r.name).join(', ')}`);
    }

    // A reason is demanded only on amber and red — spec §4.1. The thresholds
    // live in variance.js; never re-implement them here.
    const needReason = body.rows.filter((r) => requiresReason(r.band) && !r.varianceReason);
    if (needReason.length) {
      return bad(res, `A reason is needed for: ${needReason.map((r) => r.name).join(', ')}`);
    }

    const submitId = new mongoose.Types.ObjectId();
    const changes = body.rows.map((r) => ({ ingredientId: r.ingredientId, set: r.counted }));

    const { applied } = await applyStockChange(restaurantId, changes, {
      type: 'adjustment',
      referenceType: 'daily_stock',
      referenceId: submitId,
      performedBy: req.user?.id,
      note: `Daily register ${req.params.date}`,
    });

    // Freeze the computed figures onto the document, so the closed register is
    // a record of what was decided rather than something that re-derives later.
    for (const row of body.rows) {
      const entry = doc.entries.find((e) => String(e.ingredientId) === row.ingredientId);
      if (!entry) continue;
      entry.purchases = row.purchases;
      entry.theoretical = row.theoretical;
      entry.variance = row.variance;
      entry.variancePercent = row.variancePercent;
      entry.band = row.band;
    }
    doc.status = 'submitted';
    doc.submissions.push({ submitId, at: new Date(), by: req.user?.id });
    await doc.save();

    await Ingredient.updateMany(
      { _id: { $in: body.rows.map((r) => r.ingredientId) }, restaurantId },
      { $set: { lastCountedAt: new Date() } },
    );

    res.json({
      ok: true,
      applied,
      submitId: String(submitId),
      amber: body.summary.amber,
      red: body.summary.red,
    });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 4: Make `countStock` stamp `lastCountedAt` too**

In `server/src/controllers/v2/stockActions.controller.js`, in `countStock`, after the `applyStockChange` call and before the response:

```js
    // A count from the All stock screen IS a count — the register must not ask
    // for this ingredient again until its cadence comes round. Slice 4 reads
    // this field in services/v2/countDue.js.
    await Ingredient.updateOne(
      { _id: ing._id, restaurantId },
      { $set: { lastCountedAt: new Date() } },
    );
```

Add a test for it in `server/src/controllers/v2/stockActions.controller.test.js`:

```js
  it('(k) a count stamps lastCountedAt so the register stops asking', async () => {
    const ing = await make({ name: 'Paneer', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 5 }], { type: 'purchase' });
    await ctrl.countStock(mockReq(ing._id, { counted: 4 }), mockRes(), (e) => { throw e; });
    const after = await Ingredient.findById(ing._id).lean();
    assert.ok(after.lastCountedAt instanceof Date);
    await assertInvariant();
  });
```

- [ ] **Step 5: Wire the route**

```js
router.post('/register/:date/submit', ...registerGuards, register.submitRegister);
```

- [ ] **Step 6: Run the tests to verify they pass**

```bash
cd server && node --test src/controllers/v2/register.controller.test.js src/controllers/v2/stockActions.controller.test.js
```

Expected: PASS — 29/29 register, and the actions suite one test larger than before.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/v2/register.controller.js \
        server/src/controllers/v2/register.controller.test.js \
        server/src/controllers/v2/stockActions.controller.js \
        server/src/controllers/v2/stockActions.controller.test.js \
        server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory-v2): the register applies stock once, at close"
```

---

### Task 7: Reopen reverses its own rows

**Files:**
- Modify: `server/src/controllers/v2/register.controller.js`
- Modify: `server/src/routes/v2/stock.routes.js`
- Test: `server/src/controllers/v2/register.controller.test.js` (append a describe block)

**Interfaces:**
- Produces: `reopenRegister(req, res, next)` — `POST /register/:date/reopen`, owner only, responding `{ ok: true, reversed }`.

**This is the headline fix of the slice.** Read `reopenDailyStock` in `server/src/controllers/dailyStock.controller.js:364-406` first, and then do none of it:

| Legacy does | Why it is wrong | This task does |
|---|---|---|
| `StockLog.deleteMany({ referenceType, referenceId })` | The ledger is append-only. Deleting history means the register's effect can never be audited | Writes compensating rows |
| Recomputes `currentStock` as Σ of ALL remaining rows | Wipes stock wherever the invariant does not hold — which in legacy is everywhere, because ingredient creation never wrote an opening row | Reverses only this submission's deltas |
| `Ingredient.updateOne({ $set: { currentStock } })` | Bypasses the stock mutator entirely | Goes through `applyStockChange` |

**Reverse the exact generation.** Find the latest submission with `reversedAt: null`, read the ledger rows carrying its `submitId`, and apply the negation of each as one `applyStockChange`. Then stamp `reversedAt`. A register submitted, reopened, and submitted again has two generations; each reopen must touch only its own.

**Owner only**, matching legacy (`:366`).

- [ ] **Step 1: Write the failing test**

Append to `server/src/controllers/v2/register.controller.test.js`:

```js
describe('reopenRegister', () => {
  async function submittedRegister() {
    const ing = await make({ name: 'Paneer', countCadence: 'daily' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 10 }], { type: 'purchase' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -5 }], { type: 'consumption', referenceType: 'order' });
    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: 4, varianceReason: 'wastage' }] } }),
      mockRes(), (e) => { throw e; },
    );
    await ctrl.submitRegister(mockReq(), mockRes(), (e) => { throw e; });
    return ing;
  }

  it('(a) puts stock back exactly where it was before the close', async () => {
    const ing = await submittedRegister();
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 4);

    const res = mockRes();
    await ctrl.reopenRegister(mockReq(), res, (e) => { throw e; });

    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 5, 'back to the pre-submit figure');
    assert.equal((await DailyStock.findOne({ restaurantId: RID })).status, 'draft');
    await assertInvariant();
  });

  it('(b) DELETES NOTHING — the ledger is append-only', async () => {
    const ing = await submittedRegister();
    const before = await StockLog.countDocuments({ restaurantId: RID });

    await ctrl.reopenRegister(mockReq(), mockRes(), (e) => { throw e; });

    const after = await StockLog.countDocuments({ restaurantId: RID });
    assert.equal(after, before + 1, 'a compensating row is ADDED, none removed');
    await assertInvariant();
  });

  it('(c) does not recompute stock from the whole ledger', async () => {
    // A pre-existing row that the register never touched. Legacy reopen would
    // fold this into a full recomputation; this one must ignore it entirely.
    const other = await make({ name: 'Rice', countCadence: 'never' });
    await ledger.applyStockChange(RID, [{ ingredientId: other._id, delta: 99 }], { type: 'purchase' });
    await submittedRegister();

    await ctrl.reopenRegister(mockReq(), mockRes(), (e) => { throw e; });
    assert.equal((await Ingredient.findById(other._id).lean()).stock, 99, 'an untouched ingredient must not move');
    await assertInvariant();
  });

  it('(d) the counts survive the reopen, so the operator corrects rather than retypes', async () => {
    await submittedRegister();
    await ctrl.reopenRegister(mockReq(), mockRes(), (e) => { throw e; });
    const doc = await DailyStock.findOne({ restaurantId: RID });
    assert.equal(doc.entries[0].counted, 4);
  });

  it('(e) the submission is marked reversed', async () => {
    await submittedRegister();
    await ctrl.reopenRegister(mockReq(), mockRes(), (e) => { throw e; });
    const doc = await DailyStock.findOne({ restaurantId: RID });
    assert.ok(doc.submissions[0].reversedAt instanceof Date);
  });

  it('(f) submit, reopen, submit, reopen — each reverses only its own generation', async () => {
    const ing = await submittedRegister();
    await ctrl.reopenRegister(mockReq(), mockRes(), (e) => { throw e; });

    await ctrl.patchRegister(
      mockReq({ body: { entries: [{ ingredientId: String(ing._id), counted: 3, varianceReason: 'wastage' }] } }),
      mockRes(), (e) => { throw e; },
    );
    await ctrl.submitRegister(mockReq(), mockRes(), (e) => { throw e; });
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 3);

    await ctrl.reopenRegister(mockReq(), mockRes(), (e) => { throw e; });
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 5, 'not double-reversed');

    const doc = await DailyStock.findOne({ restaurantId: RID });
    assert.equal(doc.submissions.length, 2);
    assert.ok(doc.submissions.every((s) => s.reversedAt instanceof Date));
    await assertInvariant();
  });

  it('(g) reopening a draft register is refused', async () => {
    await make({ name: 'Paneer', countCadence: 'daily' });
    await ctrl.getRegister(mockReq(), mockRes(), (e) => { throw e; });
    const res = mockRes();
    await ctrl.reopenRegister(mockReq(), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  it('(h) only an owner may reopen', async () => {
    await submittedRegister();
    const res = mockRes();
    await ctrl.reopenRegister(mockReq({ role: 'manager' }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 403);
  });

  it('(i) the role check runs before anything else, so a non-owner learns nothing', async () => {
    const res = mockRes();
    await ctrl.reopenRegister(
      mockReq({ role: 'cashier', params: { date: '2026-08-09' } }), res, (e) => { throw e; },
    );
    assert.equal(res.statusCode, 403, 'not the 404 an owner would get for a missing register');
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd server && node --test src/controllers/v2/register.controller.test.js
```

Expected: FAIL — `ctrl.reopenRegister is not a function`.

- [ ] **Step 3: Write the handler**

Append to `server/src/controllers/v2/register.controller.js`:

```js
/**
 * POST /register/:date/reopen — owner only.
 *
 * Reverses exactly the rows the latest unreversed submission wrote, by writing
 * their negation through applyStockChange.
 *
 * What this deliberately does NOT do, all of which legacy `reopenDailyStock`
 * does (`server/src/controllers/dailyStock.controller.js:377-388`):
 *   - it does not delete ledger rows. The ledger is append-only; a mistake is
 *     corrected by writing the opposite, never by erasing the evidence.
 *   - it does not recompute stock as the sum of the whole ledger. That is what
 *     makes the legacy version destructive, and it would remain wrong here even
 *     though the v2 invariant holds, because it launders drift into "correct".
 *   - it does not write `stock` directly. Only applyStockChange may.
 *
 * The role check is first, before the register is even looked up, so a
 * non-owner cannot distinguish a register that exists from one that does not.
 */
export async function reopenRegister(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (req.user?.role !== 'owner') {
      return res.status(403).json({ error: 'Only the owner can reopen a closed register' });
    }

    const date = parseRegisterDate(req.params.date);
    if (!date) return bad(res, 'Date must be YYYY-MM-DD');

    const doc = await DailyStock.findOne({ restaurantId, date });
    if (!doc) return res.status(404).json({ error: 'No register for that date' });
    if (doc.status !== 'submitted') return bad(res, 'This register is not closed');

    const submission = [...doc.submissions].reverse().find((s) => !s.reversedAt);
    if (!submission) return bad(res, 'Nothing to reverse');

    const rows = await StockLog.find({
      restaurantId,
      referenceType: 'daily_stock',
      referenceId: submission.submitId,
    }).select('ingredientId quantity').lean();

    if (rows.length) {
      await applyStockChange(
        restaurantId,
        rows.map((r) => ({ ingredientId: r.ingredientId, delta: -r.quantity })),
        {
          type: 'adjustment',
          referenceType: 'daily_stock',
          referenceId: submission.submitId,
          performedBy: req.user?.id,
          note: `Reopened the ${req.params.date} register`,
        },
      );
    }

    submission.reversedAt = new Date();
    submission.reversedBy = req.user?.id;
    doc.status = 'draft';
    await doc.save();

    res.json({ ok: true, reversed: rows.length });
  } catch (err) {
    next(err);
  }
}
```

**Note for the implementer:** the reversal rows carry the same `referenceId` as the rows they reverse. That is intentional — the pair belongs to one generation — but it means the `StockLog.find` above would pick up its own reversal on a second run. It cannot, because `reversedAt` is stamped and the submission is never selected again. Verify that reasoning holds in test (f); if it does not, prefer minting a separate `reversalId` over weakening the test.

- [ ] **Step 4: Wire the route**

```js
router.post('/register/:date/reopen', ...registerGuards, register.reopenRegister);
```

- [ ] **Step 5: Run the tests to verify they pass**

```bash
cd server && node --test src/controllers/v2/register.controller.test.js
```

Expected: PASS, 38/38.

- [ ] **Step 6: Prove the legacy destructive path is untouched**

This slice must not change the legacy register at all:

```bash
cd server && git diff --stat HEAD -- src/controllers/dailyStock.controller.js
```

Expected: no output — the file is unmodified by this slice.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/v2/register.controller.js \
        server/src/controllers/v2/register.controller.test.js \
        server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory-v2): reopen reverses its own rows instead of destroying the ledger"
```

---

### Task 8: Seeding the count cadence

**Files:**
- Create: `server/src/scripts/seed-count-cadence.js`
- Create: `server/src/scripts/seed-count-cadence.test.js`

**Interfaces:**
- Produces: `scoreIngredients(restaurantId, { now })` → `Promise<Array<{ ingredientId, name, score, cadence }>>`; `seedCadence(restaurantId, { apply, now })` → `Promise<{ scanned, changed, byCadence }>`. Plus a CLI entry point.

**This closes the spec's own open item** (§11): *"Cadence seeding heuristic — value × turnover, thresholds to be set in slice 4."* The thresholds are set here.

**The heuristic.** Standard practice (§4.2) is weekly for high-value fast movers — proteins, seafood, spirits — and monthly for dry goods. The proxy for "worth counting often" is **money moving through the ingredient**, not money sitting on the shelf: a ₹4000 sack of rice that lasts a month matters less than ₹800 of paneer that turns over daily.

```
score = cost per unit × units consumed in the last 30 days
```

**The thresholds, decided here:** rank by score descending, then

| Rank | Cadence |
|---|---|
| Top 20% | `daily` |
| Next 30% | `weekly` |
| The rest | `monthly` |
| Score of 0 (nothing consumed in 30 days) | `monthly`, regardless of rank |
| `isPackaging: true` | `monthly`, regardless of rank |

Percentiles rather than absolute rupee cut-offs, because a cloud kitchen and a 200-cover restaurant have different scales and an absolute threshold would put every ingredient in one band for one of them.

**`never` is never assigned by this script.** It is an explicit opt-out an operator chooses; a heuristic must not silently stop counting something.

**Dry-run by default**, like every other script in this repo — it prints the plan and changes nothing unless `--apply` is passed.

- [ ] **Step 1: Write the failing test**

Create `server/src/scripts/seed-count-cadence.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, seed;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'seedCadenceTest' });
  Ingredient = (await import('../models/v2/Ingredient.js')).default;
  StockLog = (await import('../models/v2/StockLog.js')).default;
  seed = await import('./seed-count-cadence.js');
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
const NOW = new Date('2026-08-11T12:00:00.000Z');
const daysAgo = (n) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);

async function ingredientConsuming(name, cost, unitsPer30Days, extra = {}) {
  const ing = await Ingredient.create({ restaurantId: RID, name, unit: 'kg', cost, ...extra });
  if (unitsPer30Days > 0) {
    await StockLog.create({
      restaurantId: RID, ingredientId: ing._id, type: 'consumption',
      quantity: -unitsPer30Days, createdAt: daysAgo(5),
    });
  }
  return ing;
}

describe('scoreIngredients', () => {
  it('(a) scores on money MOVING, not money sitting on the shelf', async () => {
    await ingredientConsuming('Paneer', 300, 20);   // 6000
    await ingredientConsuming('Rice', 60, 10);      // 600
    const rows = await seed.scoreIngredients(RID, { now: NOW });
    const byName = Object.fromEntries(rows.map((r) => [r.name, r.score]));
    assert.equal(byName.Paneer, 6000);
    assert.equal(byName.Rice, 600);
  });

  it('(b) consumption older than 30 days does not count', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Cloves', unit: 'kg', cost: 1000 });
    await StockLog.create({
      restaurantId: RID, ingredientId: ing._id, type: 'consumption',
      quantity: -5, createdAt: daysAgo(45),
    });
    const rows = await seed.scoreIngredients(RID, { now: NOW });
    assert.equal(rows.find((r) => r.name === 'Cloves').score, 0);
  });

  it('(c) only consumption counts — purchases and waste do not inflate the score', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Oil', unit: 'litre', cost: 100 });
    await StockLog.create([
      { restaurantId: RID, ingredientId: ing._id, type: 'purchase', quantity: 50, createdAt: daysAgo(3) },
      { restaurantId: RID, ingredientId: ing._id, type: 'waste', quantity: -8, createdAt: daysAgo(3) },
    ]);
    const rows = await seed.scoreIngredients(RID, { now: NOW });
    assert.equal(rows.find((r) => r.name === 'Oil').score, 0);
  });

  it('(d) the top 20% become daily, the next 30% weekly, the rest monthly', async () => {
    // Ten ingredients, scores 1000 down to 100.
    for (let i = 10; i >= 1; i -= 1) {
      await ingredientConsuming(`I${String(i).padStart(2, '0')}`, 100, i);
    }
    const rows = await seed.scoreIngredients(RID, { now: NOW });
    const cadence = Object.fromEntries(rows.map((r) => [r.name, r.cadence]));
    assert.equal(cadence.I10, 'daily');
    assert.equal(cadence.I09, 'daily');
    assert.equal(cadence.I08, 'weekly');
    assert.equal(cadence.I06, 'weekly');
    assert.equal(cadence.I05, 'monthly');
    assert.equal(cadence.I01, 'monthly');
  });

  it('(e) a zero score is monthly however few ingredients exist', async () => {
    await ingredientConsuming('Dormant', 500, 0);
    const rows = await seed.scoreIngredients(RID, { now: NOW });
    assert.equal(rows[0].cadence, 'monthly');
  });

  it('(f) packaging is monthly whatever it scores', async () => {
    await ingredientConsuming('Carry bag', 5, 4000, { isPackaging: true });
    await ingredientConsuming('Paneer', 300, 1);
    const rows = await seed.scoreIngredients(RID, { now: NOW });
    assert.equal(rows.find((r) => r.name === 'Carry bag').cadence, 'monthly');
  });

  it('(g) never is NEVER assigned by the heuristic — it is an operator opt-out', async () => {
    for (let i = 1; i <= 10; i += 1) await ingredientConsuming(`I${i}`, 10, i);
    const rows = await seed.scoreIngredients(RID, { now: NOW });
    assert.equal(rows.some((r) => r.cadence === 'never'), false);
  });

  it('(h) another restaurant\'s ingredients are not scored', async () => {
    await Ingredient.create({ restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs', unit: 'kg', cost: 10 });
    await ingredientConsuming('Ours', 10, 1);
    const rows = await seed.scoreIngredients(RID, { now: NOW });
    assert.deepEqual(rows.map((r) => r.name), ['Ours']);
  });
});

describe('seedCadence', () => {
  it('(i) dry run changes nothing', async () => {
    await ingredientConsuming('Paneer', 300, 20, { countCadence: 'weekly' });
    const result = await seed.seedCadence(RID, { apply: false, now: NOW });
    assert.equal(result.scanned, 1);
    assert.equal((await Ingredient.findOne({ name: 'Paneer' }).lean()).countCadence, 'weekly');
  });

  it('(j) apply writes the cadence', async () => {
    await ingredientConsuming('Paneer', 300, 20, { countCadence: 'monthly' });
    const result = await seed.seedCadence(RID, { apply: true, now: NOW });
    assert.equal(result.changed, 1);
    assert.equal((await Ingredient.findOne({ name: 'Paneer' }).lean()).countCadence, 'daily');
  });

  it('(k) an operator\'s explicit `never` is left alone', async () => {
    await ingredientConsuming('Paneer', 300, 20, { countCadence: 'never' });
    await seed.seedCadence(RID, { apply: true, now: NOW });
    assert.equal((await Ingredient.findOne({ name: 'Paneer' }).lean()).countCadence, 'never');
  });

  it('(l) it does not touch stock', async () => {
    const ing = await ingredientConsuming('Paneer', 300, 20);
    const before = (await Ingredient.findById(ing._id).lean()).stock;
    await seed.seedCadence(RID, { apply: true, now: NOW });
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, before);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd server && node --test src/scripts/seed-count-cadence.test.js
```

Expected: FAIL — `Cannot find module './seed-count-cadence.js'`.

- [ ] **Step 3: Write the script**

Create `server/src/scripts/seed-count-cadence.js`:

```js
import mongoose from 'mongoose';
import Ingredient from '../models/v2/Ingredient.js';
import StockLog from '../models/v2/StockLog.js';

/**
 * Seed `countCadence` per ingredient — closes spec §11's open item,
 * "value × turnover, thresholds to be set in slice 4".
 *
 * The proxy for "worth counting often" is money MOVING, not money sitting: a
 * ₹4000 sack of rice that lasts a month matters less than ₹800 of paneer that
 * turns over daily.
 *
 *     score = cost per unit × units consumed in the last 30 days
 *
 * Thresholds are percentiles, not absolute rupee cut-offs, because a cloud
 * kitchen and a 200-cover restaurant differ by an order of magnitude and any
 * fixed figure would drop every ingredient into one band for one of them.
 */
const WINDOW_DAYS = 30;
const DAILY_TOP = 0.20;    // top 20% by score
const WEEKLY_TOP = 0.50;   // next 30%

/**
 * @param {string|ObjectId} restaurantId
 * @param {{ now?: Date }} opts
 * @returns {Promise<Array<{ingredientId: string, name: string, score: number, cadence: string}>>}
 */
export async function scoreIngredients(restaurantId, { now = new Date() } = {}) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const since = new Date(now.getTime() - WINDOW_DAYS * 24 * 60 * 60 * 1000);

  const ingredients = await Ingredient.find({ restaurantId: rid, isActive: true })
    .select('name cost isPackaging countCadence')
    .lean();
  if (!ingredients.length) return [];

  // Only `consumption`. A purchase is money arriving, and waste is money lost —
  // neither says how often the shelf needs checking.
  const used = await StockLog.aggregate([
    { $match: { restaurantId: rid, type: 'consumption', createdAt: { $gte: since } } },
    { $group: { _id: '$ingredientId', units: { $sum: '$quantity' } } },
  ]);
  const usedById = new Map(used.map((u) => [String(u._id), Math.abs(u.units)]));

  const scored = ingredients.map((i) => ({
    ingredientId: String(i._id),
    name: i.name,
    isPackaging: !!i.isPackaging,
    currentCadence: i.countCadence,
    score: Math.round((Number(i.cost) || 0) * (usedById.get(String(i._id)) || 0) * 100) / 100,
  }));

  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  const n = scored.length;
  return scored.map((row, index) => {
    let cadence;
    if (row.score <= 0 || row.isPackaging) {
      // Nothing moved, or it is packaging — neither earns a nightly count.
      cadence = 'monthly';
    } else if (index < Math.ceil(n * DAILY_TOP)) {
      cadence = 'daily';
    } else if (index < Math.ceil(n * WEEKLY_TOP)) {
      cadence = 'weekly';
    } else {
      cadence = 'monthly';
    }
    return { ingredientId: row.ingredientId, name: row.name, score: row.score, cadence };
  });
}

/**
 * @param {string|ObjectId} restaurantId
 * @param {{ apply?: boolean, now?: Date }} opts - dry run unless `apply` is true
 */
export async function seedCadence(restaurantId, { apply = false, now = new Date() } = {}) {
  const rows = await scoreIngredients(restaurantId, { now });

  // `never` is an operator's explicit opt-out. A heuristic must never silently
  // start counting something the owner deliberately switched off.
  const current = await Ingredient.find({ restaurantId, isActive: true })
    .select('countCadence')
    .lean();
  const cadenceById = new Map(current.map((c) => [String(c._id), c.countCadence]));

  const changes = rows.filter((r) =>
    cadenceById.get(r.ingredientId) !== 'never' && cadenceById.get(r.ingredientId) !== r.cadence);

  if (apply && changes.length) {
    await Ingredient.bulkWrite(changes.map((c) => ({
      updateOne: {
        filter: { _id: new mongoose.Types.ObjectId(c.ingredientId), restaurantId },
        update: { $set: { countCadence: c.cadence } },
      },
    })), { ordered: false });
  }

  const byCadence = rows.reduce((acc, r) => {
    acc[r.cadence] = (acc[r.cadence] || 0) + 1;
    return acc;
  }, {});

  return { scanned: rows.length, changed: changes.length, byCadence, changes };
}

/* ─── CLI ─────────────────────────────────────────────────────────────────
 * node src/scripts/seed-count-cadence.js <restaurantId> [--apply]
 * Dry run unless --apply is passed, matching every other script in this repo.
 */
if (process.argv[1] && process.argv[1].endsWith('seed-count-cadence.js')) {
  const [, , restaurantId] = process.argv;
  const apply = process.argv.includes('--apply');
  if (!restaurantId) {
    console.error('usage: node src/scripts/seed-count-cadence.js <restaurantId> [--apply]');
    process.exit(1);
  }
  const { default: dotenv } = await import('dotenv');
  dotenv.config();
  await mongoose.connect(process.env.MONGODB_URI);
  const result = await seedCadence(restaurantId, { apply });
  console.log(apply ? 'APPLIED' : 'DRY RUN — pass --apply to write');
  console.log(`scanned ${result.scanned}, would change ${result.changed}`);
  console.log(result.byCadence);
  for (const c of result.changes) console.log(`  ${c.name} → ${c.cadence} (score ${c.score})`);
  await mongoose.disconnect();
}
```

- [ ] **Step 4: Run the tests to verify they pass**

```bash
cd server && node --test src/scripts/seed-count-cadence.test.js
```

Expected: PASS, 12/12.

- [ ] **Step 5: Commit**

```bash
git add server/src/scripts/seed-count-cadence.js server/src/scripts/seed-count-cadence.test.js
git commit -m "feat(inventory-v2): seed count cadence from value x turnover"
```

---

### Task 9: The register screen

**Files:**
- Create: `client/src/api/registerV2.js`
- Create: `client/src/pages/owner/inventory/v2/DailyRegisterV2.jsx`
- Test: `client/src/pages/owner/inventory/v2/__tests__/dailyRegisterV2.test.jsx`

**Interfaces:**
- Consumes: `axiosInstance` (default export of `client/src/api/axiosInstance.js`); `useRestaurant` from `client/src/context/RestaurantContext.jsx`; `fmt` from `client/src/pages/owner/inventory/v2/format.js` (Slice 3 — one shared formatter, do not write a sixth copy).
- Produces: from `registerV2.js` — `getRegister(rid, date)`, `patchRegister(rid, date, body)`, `submitRegister(rid, date)`, `reopenRegister(rid, date)`. From `DailyRegisterV2.jsx` — the default-exported screen.

**The screen's whole job is to feel short.** Spec §5.4: 8–15 rows instead of 200, grouped by location so counting is one pass per shelf, and a **"Showing 11 of 187 · see all"** line so a short list reads as *"this is what's due"* rather than *"stock has gone missing"*. That line is not decoration — without it the screen looks broken.

**Rows are rendered in the order the server returns them**, grouped under location headings. No client-side sort: the server already orders by location then name, and a client sort is how that ordering silently stops holding.

- [ ] **Step 1: Write the failing test**

Create `client/src/pages/owner/inventory/v2/__tests__/dailyRegisterV2.test.jsx`:

```jsx
/**
 * Daily register (v2).
 *
 * Assertions:
 *   1. Rows render grouped under location headings, in server order
 *   2. "Showing N of M" tells the operator the short list is deliberate
 *   3. Each row shows what it should be
 *   4. A loading state, and a server error surfaced
 *   5. The dark-flag 403 reads as "not switched on", not as a crash
 *   6. No emoji
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mockGet = vi.fn();
vi.mock('../../../../../api/axiosInstance.js', () => ({
  default: {
    get: (...a) => mockGet(...a),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    post: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

vi.mock('../../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'rest-1', name: 'Test Cafe', flags: { inventoryV2: true, dailyRegisterV2: true } }),
}));

import DailyRegisterV2 from '../DailyRegisterV2.jsx';

const PAYLOAD = {
  date: '2026-08-11',
  status: 'draft',
  rows: [
    { ingredientId: 'i1', name: 'Gin', unit: 'litre', location: 'bar', opening: 4, purchases: 0, theoretical: 1, expected: 3, counted: null, variance: null, variancePercent: null, band: null, varianceReason: null, varianceNote: null },
    { ingredientId: 'i2', name: 'Atta', unit: 'kg', location: 'dry-store', opening: 20, purchases: 5, theoretical: 6, expected: 19, counted: null, variance: null, variancePercent: null, band: null, varianceReason: null, varianceNote: null },
    { ingredientId: 'i3', name: 'Paneer', unit: 'kg', location: 'walk-in', opening: 12, purchases: 0, theoretical: 7.5, expected: 4.5, counted: null, variance: null, variancePercent: null, band: null, varianceReason: null, varianceNote: null },
  ],
  locations: ['bar', 'dry-store', 'walk-in'],
  summary: { due: 3, total: 187, counted: 0, amber: 0, red: 0 },
};

beforeEach(() => {
  vi.clearAllMocks();
  mockGet.mockResolvedValue({ data: PAYLOAD });
});

/** The screen renders a <Link> for "see all", so it needs a router in scope. */
const renderScreen = () => render(<MemoryRouter><DailyRegisterV2 /></MemoryRouter>);

describe('DailyRegisterV2', () => {
  it('groups rows under location headings, in server order', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());

    const headings = screen.getAllByTestId('location-heading').map((h) => h.textContent);
    expect(headings).toEqual(['bar', 'dry-store', 'walk-in']);

    const barGroup = screen.getByTestId('location-group-bar');
    expect(within(barGroup).getByText('Gin')).toBeInTheDocument();
    expect(within(barGroup).queryByText('Paneer')).not.toBeInTheDocument();
  });

  it('says how many of how many are showing, so a short list is not alarming', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByTestId('showing-count')).toHaveTextContent('Showing 3 of 187'));
  });

  it('offers a way out of the short list — spec §5.4 "see all"', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());
    const link = screen.getByRole('link', { name: /see all/i });
    expect(link).toHaveAttribute('href', '/inventory/stock');
  });

  it('shows what each ingredient should be', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByTestId('expected-i3')).toHaveTextContent('4.5'));
  });

  it('surfaces a server error', async () => {
    mockGet.mockRejectedValueOnce({ response: { data: { error: 'No register open for that date' } } });
    renderScreen();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('No register open'));
  });

  it('reads a dark-flag 403 as not switched on', async () => {
    mockGet.mockRejectedValueOnce({
      response: { status: 403, data: { error: 'The daily register is not switched on for this outlet' } },
    });
    renderScreen();
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/not switched on/i));
  });

  it('renders no emoji', async () => {
    const { container } = renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/dailyRegisterV2.test.jsx
```

Expected: FAIL — `Failed to resolve import "../DailyRegisterV2.jsx"`.

- [ ] **Step 3: Write the API module**

Create `client/src/api/registerV2.js`:

```js
import axios from './axiosInstance.js';

/** Every daily-register call, in one place. Base path matches the v2 stock API. */
const base = (rid, date) => `/restaurants/${rid}/inventory/v2/register/${date}`;

export const getRegister = (rid, date) => axios.get(base(rid, date));
export const patchRegister = (rid, date, body) => axios.patch(base(rid, date), body);
export const submitRegister = (rid, date) => axios.post(`${base(rid, date)}/submit`);
export const reopenRegister = (rid, date) => axios.post(`${base(rid, date)}/reopen`);
```

- [ ] **Step 4: Write the screen**

Create `client/src/pages/owner/inventory/v2/DailyRegisterV2.jsx`:

```jsx
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useRestaurant } from '../../../../context/RestaurantContext.jsx';
import { getRegister } from '../../../../api/registerV2.js';
import { fmt } from './format.js';

/** Today in the browser's own calendar, as YYYY-MM-DD. */
function todayKey() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * The Daily register — spec §5.4.
 *
 * Its whole job is to feel short. Only what is due today, grouped by where it
 * physically sits so counting is one pass per shelf, and a "Showing N of M"
 * line so a three-row list reads as "this is what's due" rather than "stock has
 * gone missing". That line is load-bearing, not decoration.
 *
 * The server orders rows by location then name; this renders that order and
 * never re-sorts.
 */
export default function DailyRegisterV2() {
  const restaurant = useRestaurant();
  const rid = restaurant?._id;
  const [date] = useState(todayKey);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!rid) return;
    setLoading(true);
    setError('');
    try {
      const res = await getRegister(rid, date);
      setData(res.data);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not open the register');
    } finally {
      setLoading(false);
    }
  }, [rid, date]);

  useEffect(() => { load(); }, [load]);

  const groups = (data?.locations || []).map((location) => ({
    location,
    rows: (data?.rows || []).filter((r) => r.location === location),
  }));

  return (
    <div className="mx-auto w-full max-w-2xl px-3 pb-32 pt-4">
      <h1 className="text-lg font-semibold text-slate-900">Daily register</h1>

      {data && (
        <p data-testid="showing-count" className="mt-1 text-xs text-slate-500">
          Showing {data.summary.due} of {data.summary.total}
          {' · '}
          {/* Spec §5.4 names this affordance explicitly. Without a way out of
              the short list, an operator who believes something is missing has
              nowhere to check, and the count they do not trust is the count
              they stop doing. All stock is the list of everything held. */}
          <Link to="/inventory/stock" className="underline">see all</Link>
        </p>
      )}

      {loading && <p className="mt-4 text-sm text-slate-500">Opening…</p>}
      {error && (
        <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      )}

      {data && data.rows.length === 0 && !loading && (
        <p className="mt-6 text-sm text-slate-500">Nothing is due to be counted today.</p>
      )}

      {groups.map(({ location, rows }) => (
        <section key={location} data-testid={`location-group-${location}`} className="mt-5">
          <h2
            data-testid="location-heading"
            className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500"
          >
            {location}
          </h2>
          <ul className="space-y-2">
            {rows.map((row) => (
              <li
                key={row.ingredientId}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2"
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="truncate text-sm font-medium text-slate-900">{row.name}</span>
                  <span data-testid={`expected-${row.ingredientId}`} className="shrink-0 text-xs text-slate-500">
                    should be {fmt(row.expected)} {row.unit}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
```

- [ ] **Step 5: Run the tests to verify they pass**

```bash
cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/dailyRegisterV2.test.jsx
```

Expected: PASS, 6/6.

- [ ] **Step 6: Confirm `format.js` exists and exports `fmt`**

Slice 3 consolidated five drifted copies of this formatter into one module. Verify rather than assume:

```bash
cd client && grep -n "export" src/pages/owner/inventory/v2/format.js
```

If the export is named differently, use the real name. Do not add a local copy.

- [ ] **Step 7: Commit**

```bash
git add client/src/api/registerV2.js \
        client/src/pages/owner/inventory/v2/DailyRegisterV2.jsx \
        client/src/pages/owner/inventory/v2/__tests__/dailyRegisterV2.test.jsx
git commit -m "feat(inventory-v2): the daily register screen, grouped by location"
```

---

### Task 10: Counting a row — the band and the reason

**Files:**
- Create: `client/src/pages/owner/inventory/v2/RegisterRow.jsx`
- Modify: `client/src/pages/owner/inventory/v2/DailyRegisterV2.jsx`
- Test: `client/src/pages/owner/inventory/v2/__tests__/registerRow.test.jsx`

**Interfaces:**
- Consumes: `patchRegister(rid, date, body)` from `client/src/api/registerV2.js`; `fmt` from `./format.js`.
- Produces: `RegisterRow({ row, onSave })` where `onSave(entry)` is called with `{ ingredientId, counted?, varianceReason?, varianceNote? }`.

**The reason field appears only on amber and red.** That is the whole point of §4.1 — legacy demanded a reason for a ten-gram discrepancy on a kg item, every day, on every line, which is why nobody finished the register. A green row must show no reason control at all: an optional field that is usually irrelevant still reads as work.

**The band comes from the server, never recomputed here.** `variance.js` owns the 3/5 thresholds; a client that re-derived them would drift the moment either side changed. The row renders `row.band` as given.

**Saving is debounced.** The operator types "4", "4.", "4.2" — three renders. The server no longer writes stock on a patch (Task 5), so a stray save is cheap, but three round-trips per row on a phone in a walk-in is not. Debounce ~600 ms.

- [ ] **Step 1: Write the failing test**

Create `client/src/pages/owner/inventory/v2/__tests__/registerRow.test.jsx`:

```jsx
/**
 * A register row.
 *
 * Assertions:
 *   1. Shows what it should be, and takes a count
 *   2. Green shows NO reason control — the legacy nag is gone
 *   3. Amber and red show the reason control
 *   4. The reason list is the register vocabulary, not the waste one
 *   5. The band is rendered as given, not recomputed
 *   6. Typing saves once, debounced, not once per keystroke
 *   7. No emoji
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

import RegisterRow from '../RegisterRow.jsx';

const base = {
  ingredientId: 'i3', name: 'Paneer', unit: 'kg', location: 'walk-in',
  opening: 12, purchases: 0, theoretical: 7.5, expected: 4.5,
  counted: null, variance: null, variancePercent: null, band: null,
  varianceReason: null, varianceNote: null,
};

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('RegisterRow', () => {
  it('shows what it should be and accepts a count', () => {
    render(<RegisterRow row={base} onSave={vi.fn()} />);
    expect(screen.getByText(/should be 4.5 kg/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/counted/i)).toBeInTheDocument();
  });

  it('a green row shows no reason control at all', () => {
    render(<RegisterRow row={{ ...base, counted: 4.5, variance: 0, variancePercent: 0, band: 'green' }} onSave={vi.fn()} />);
    expect(screen.queryByLabelText(/reason/i)).not.toBeInTheDocument();
  });

  it('an amber row asks for a reason', () => {
    render(<RegisterRow row={{ ...base, counted: 4.2, variance: 0.3, variancePercent: 4, band: 'amber' }} onSave={vi.fn()} />);
    expect(screen.getByLabelText(/reason/i)).toBeInTheDocument();
  });

  it('a red row asks for a reason', () => {
    render(<RegisterRow row={{ ...base, counted: 3, variance: 1.5, variancePercent: 20, band: 'red' }} onSave={vi.fn()} />);
    expect(screen.getByLabelText(/reason/i)).toBeInTheDocument();
  });

  it('offers the register vocabulary, not the Log-waste one', () => {
    render(<RegisterRow row={{ ...base, counted: 3, variance: 1.5, variancePercent: 20, band: 'red' }} onSave={vi.fn()} />);
    const values = Array.from(screen.getByLabelText(/reason/i).querySelectorAll('option'))
      .map((o) => o.value).filter(Boolean);
    expect(values).toEqual([
      'wastage', 'theft', 'spillage', 'measurement_error',
      'unrecorded_usage', 'received_unlogged', 'other',
    ]);
    expect(values).not.toContain('cooking_error');
    expect(values).not.toContain('over_portion');
  });

  it('renders the band the server gave, and the percentage with it', () => {
    render(<RegisterRow row={{ ...base, counted: 3, variance: 1.5, variancePercent: 20, band: 'red' }} onSave={vi.fn()} />);
    const chip = screen.getByTestId('band-i3');
    expect(chip).toHaveAttribute('data-band', 'red');
    expect(chip).toHaveTextContent('20');
  });

  it('saves once after typing settles, not once per keystroke', () => {
    const onSave = vi.fn();
    render(<RegisterRow row={base} onSave={onSave} />);
    const input = screen.getByLabelText(/counted/i);

    fireEvent.change(input, { target: { value: '4' } });
    fireEvent.change(input, { target: { value: '4.' } });
    fireEvent.change(input, { target: { value: '4.2' } });
    expect(onSave).not.toHaveBeenCalled();

    act(() => { vi.advanceTimersByTime(700); });

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({ ingredientId: 'i3', counted: 4.2 });
  });

  it('a cleared input saves null, not zero', () => {
    const onSave = vi.fn();
    render(<RegisterRow row={{ ...base, counted: 4 }} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText(/counted/i), { target: { value: '' } });
    act(() => { vi.advanceTimersByTime(700); });
    expect(onSave).toHaveBeenCalledWith({ ingredientId: 'i3', counted: null });
  });

  it('choosing a reason saves immediately — it is a decision, not typing', () => {
    const onSave = vi.fn();
    render(<RegisterRow row={{ ...base, counted: 3, variance: 1.5, variancePercent: 20, band: 'red' }} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText(/reason/i), { target: { value: 'theft' } });
    expect(onSave).toHaveBeenCalledWith({ ingredientId: 'i3', varianceReason: 'theft' });
  });

  it('renders no emoji', () => {
    const { container } = render(
      <RegisterRow row={{ ...base, counted: 3, variance: 1.5, variancePercent: 20, band: 'red' }} onSave={vi.fn()} />,
    );
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/registerRow.test.jsx
```

Expected: FAIL — `Failed to resolve import "../RegisterRow.jsx"`.

- [ ] **Step 3: Write the row**

Create `client/src/pages/owner/inventory/v2/RegisterRow.jsx`:

```jsx
import { useEffect, useRef, useState } from 'react';
import { fmt } from './format.js';

/**
 * The register's own reason vocabulary — spec §2 freezes these words, and they
 * are NOT the Log-waste list. Verified against `server/src/models/v2/DailyStock.js`
 * (VARIANCE_REASONS) and the legacy `server/src/models/DailyStock.js` enum.
 */
const VARIANCE_REASONS = [
  ['wastage', 'Wastage'],
  ['theft', 'Theft'],
  ['spillage', 'Spillage'],
  ['measurement_error', 'Measurement error'],
  ['unrecorded_usage', 'Unrecorded usage'],
  ['received_unlogged', 'Received unlogged'],
  ['other', 'Other'],
];

const BAND_STYLE = {
  green: 'border-slate-200 bg-slate-50 text-slate-600',
  amber: 'border-amber-200 bg-amber-50 text-amber-800',
  red: 'border-red-200 bg-red-50 text-red-700',
};

/** Long enough that "4.2" is one save, short enough to feel immediate. */
const SAVE_DEBOUNCE_MS = 600;

/**
 * One ingredient on the register.
 *
 * The reason control appears ONLY on amber and red — spec §4.1. Legacy demanded
 * a reason past a 0.01 absolute tolerance, which on a kg item meant explaining
 * ten grams every day on every line, and is the single largest reason that
 * screen went unused. A green row must show no reason control at all: an
 * optional field that is usually irrelevant still reads as work.
 *
 * The band is rendered exactly as the server sent it. The 3/5 thresholds live
 * in `server/src/services/v2/variance.js`; recomputing them here would drift the
 * moment either side changed.
 */
export default function RegisterRow({ row, onSave }) {
  const [counted, setCounted] = useState(row.counted ?? '');
  const timer = useRef(null);

  // Keep in step when the parent reloads the register (after a submit or reopen).
  useEffect(() => { setCounted(row.counted ?? ''); }, [row.counted]);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  function onCountChange(e) {
    const next = e.target.value;
    setCounted(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      // An empty box means "not counted", which is not the same fact as a
      // count of zero — the server stores null for one and 0 for the other.
      onSave?.({ ingredientId: row.ingredientId, counted: next === '' ? null : Number(next) });
    }, SAVE_DEBOUNCE_MS);
  }

  const showReason = row.band === 'amber' || row.band === 'red';

  return (
    <li className="rounded-lg border border-slate-200 bg-white px-3 py-2">
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-slate-900">{row.name}</span>
          <span className="mt-0.5 block text-xs text-slate-500">
            should be {fmt(row.expected)} {row.unit}
          </span>
        </span>

        {row.band && (
          <span
            data-testid={`band-${row.ingredientId}`}
            data-band={row.band}
            className={`shrink-0 rounded border px-2 py-0.5 text-xs font-medium ${BAND_STYLE[row.band]}`}
          >
            {row.variancePercent === null
              ? `${fmt(row.variance)} ${row.unit}`
              : `${row.variancePercent > 0 ? '+' : ''}${fmt(row.variancePercent)}%`}
          </span>
        )}
      </div>

      <div className="mt-2 flex items-center gap-2">
        <label className="text-xs text-slate-600" htmlFor={`counted-${row.ingredientId}`}>Counted</label>
        <input
          id={`counted-${row.ingredientId}`}
          type="number"
          inputMode="decimal"
          step="any"
          value={counted}
          onChange={onCountChange}
          className="min-h-[44px] w-28 rounded-lg border border-slate-200 px-2 text-base outline-none focus:border-slate-400"
        />
        <span className="text-xs text-slate-500">{row.unit}</span>
      </div>

      {showReason && (
        <div className="mt-2">
          <label className="block text-xs text-slate-600" htmlFor={`reason-${row.ingredientId}`}>Reason</label>
          <select
            id={`reason-${row.ingredientId}`}
            value={row.varianceReason || ''}
            onChange={(e) => onSave?.({ ingredientId: row.ingredientId, varianceReason: e.target.value })}
            className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-2 text-sm"
          >
            <option value="">Pick a reason</option>
            {VARIANCE_REASONS.map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </div>
      )}
    </li>
  );
}
```

- [ ] **Step 4: Render rows through the new component**

In `DailyRegisterV2.jsx`, import it and replace the inline `<li>` with `<RegisterRow>`, wiring saves back to the server:

```jsx
import RegisterRow from './RegisterRow.jsx';
import { getRegister, patchRegister } from '../../../../api/registerV2.js';
```

Add the save handler beside `load`:

```jsx
  const saveEntry = useCallback(async (entry) => {
    if (!rid) return;
    setError('');
    try {
      const res = await patchRegister(rid, date, { entries: [entry] });
      setData((prev) => ({ ...prev, ...res.data }));
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not save that count');
    }
  }, [rid, date]);
```

and render:

```jsx
            {rows.map((row) => (
              <RegisterRow key={row.ingredientId} row={row} onSave={saveEntry} />
            ))}
```

- [ ] **Step 5: Run both client suites to verify they pass**

```bash
cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/registerRow.test.jsx src/pages/owner/inventory/v2/__tests__/dailyRegisterV2.test.jsx
```

Expected: PASS, 16/16.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/inventory/v2/RegisterRow.jsx \
        client/src/pages/owner/inventory/v2/DailyRegisterV2.jsx \
        client/src/pages/owner/inventory/v2/__tests__/registerRow.test.jsx
git commit -m "feat(inventory-v2): register rows ask for a reason only on amber and red"
```

---

### Task 11: Closing the register, and the route

**Files:**
- Create: `client/src/pages/owner/inventory/v2/RegisterSubmitBar.jsx`
- Modify: `client/src/pages/owner/inventory/v2/DailyRegisterV2.jsx`
- Modify: `client/src/components/inventory/InventoryV2Gate.jsx`
- Modify: `client/src/App.jsx`
- Test: `client/src/pages/owner/inventory/v2/__tests__/registerSubmit.test.jsx`

**Interfaces:**
- Consumes: `submitRegister(rid, date)`, `reopenRegister(rid, date)`; `InventoryV2Gate` from Slice 3.
- Produces: `RegisterSubmitBar({ summary, status, busy, canSubmit, onSubmit, onReopen, isOwner })`.

**The bar is sticky at the bottom** because the register is filled in one-handed while walking a walk-in; a submit button at the end of a scrolling list is a submit button nobody reaches.

**Reopen shows only for an owner.** The server enforces it (Task 7); the client hides it so a manager is not offered a button that will refuse.

**Route wiring:** `/daily-stock` currently routes through the older `InventoryRouteGate` to the legacy page. Send it through Slice 3's `InventoryV2Gate` instead, so a v2 outlet with the dark register flag gets this screen and everyone else keeps exactly what they have. The v2 branch must additionally respect `flags.dailyRegisterV2` — an outlet on v2 without the register flag keeps the legacy page, because the register ships dark (§5.3).

**Do not touch `InventoryRouteGate` itself** — its `?home`/`?new`/`?legacy`/`unifiedInventoryPage` precedence is load-bearing for an earlier rollout.

- [ ] **Step 1: Write the failing test**

Create `client/src/pages/owner/inventory/v2/__tests__/registerSubmit.test.jsx`:

```jsx
/**
 * Closing and reopening the register.
 *
 * Assertions:
 *   1. Submit is blocked until everything due is counted, and says why
 *   2. Submit posts and reloads
 *   3. A server refusal (missing reason) is surfaced, and the register stays open
 *   4. A submitted register shows Reopen instead of Submit
 *   5. Reopen shows only for an owner
 *   6. No emoji
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mockGet = vi.fn();
const mockPost = vi.fn();
vi.mock('../../../../../api/axiosInstance.js', () => ({
  default: {
    get: (...a) => mockGet(...a),
    patch: vi.fn(() => Promise.resolve({ data: {} })),
    post: (...a) => mockPost(...a),
  },
}));

let mockRestaurant = { _id: 'rest-1', flags: { inventoryV2: true, dailyRegisterV2: true }, role: 'owner' };
vi.mock('../../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => mockRestaurant,
}));

const mockUser = { role: 'owner' };
vi.mock('../../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: mockUser }),
}));

import DailyRegisterV2 from '../DailyRegisterV2.jsx';

const row = (over = {}) => ({
  ingredientId: 'i1', name: 'Paneer', unit: 'kg', location: 'walk-in',
  opening: 12, purchases: 0, theoretical: 7.5, expected: 4.5,
  counted: null, variance: null, variancePercent: null, band: null,
  varianceReason: null, varianceNote: null, ...over,
});

const payload = (over = {}) => ({
  date: '2026-08-11', status: 'draft',
  rows: [row()], locations: ['walk-in'],
  summary: { due: 1, total: 187, counted: 0, amber: 0, red: 0 },
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  mockUser.role = 'owner';
  mockGet.mockResolvedValue({ data: payload() });
  mockPost.mockResolvedValue({ data: { ok: true } });
});

/** The screen renders a <Link> for "see all", so it needs a router in scope. */
const renderScreen = () => render(<MemoryRouter><DailyRegisterV2 /></MemoryRouter>);

describe('closing the register', () => {
  it('will not submit while something is still to count, and says so', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /submit/i })).toBeDisabled();
    expect(screen.getByTestId('submit-hint')).toHaveTextContent('0 of 1');
  });

  it('submits once everything is counted', async () => {
    mockGet.mockResolvedValue({
      data: payload({
        rows: [row({ counted: 4.5, variance: 0, variancePercent: 0, band: 'green' })],
        summary: { due: 1, total: 187, counted: 1, amber: 0, red: 0 },
      }),
    });
    renderScreen();
    await waitFor(() => expect(screen.getByRole('button', { name: /submit/i })).toBeEnabled());

    fireEvent.click(screen.getByRole('button', { name: /submit/i }));
    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    expect(mockPost.mock.calls[0][0]).toBe('/restaurants/rest-1/inventory/v2/register/2026-08-11/submit');
  });

  it('surfaces a server refusal and leaves the register open', async () => {
    mockGet.mockResolvedValue({
      data: payload({
        rows: [row({ counted: 4, variance: 0.5, variancePercent: 6.7, band: 'red' })],
        summary: { due: 1, total: 187, counted: 1, amber: 0, red: 1 },
      }),
    });
    mockPost.mockRejectedValueOnce({ response: { data: { error: 'A reason is needed for: Paneer' } } });

    renderScreen();
    await waitFor(() => expect(screen.getByRole('button', { name: /submit/i })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: /submit/i }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('A reason is needed for: Paneer'));
  });

  it('a closed register offers Reopen, not Submit', async () => {
    mockGet.mockResolvedValue({
      data: payload({
        status: 'submitted',
        rows: [row({ counted: 4.5, variance: 0, variancePercent: 0, band: 'green' })],
        summary: { due: 1, total: 187, counted: 1, amber: 0, red: 0 },
      }),
    });
    renderScreen();
    await waitFor(() => expect(screen.getByRole('button', { name: /reopen/i })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /submit/i })).not.toBeInTheDocument();
  });

  it('a manager is not offered Reopen', async () => {
    mockUser.role = 'manager';
    mockGet.mockResolvedValue({
      data: payload({
        status: 'submitted',
        rows: [row({ counted: 4.5, band: 'green' })],
        summary: { due: 1, total: 187, counted: 1, amber: 0, red: 0 },
      }),
    });
    renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /reopen/i })).not.toBeInTheDocument();
  });

  it('renders no emoji', async () => {
    const { container } = renderScreen();
    await waitFor(() => expect(screen.getByText('Paneer')).toBeInTheDocument());
    expect(container.textContent).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
```

**Before writing the component, confirm how the client reads the signed-in user's role.** The test above mocks `client/src/store/authStore.js` with a `useAuthStore(selector)` shape. Open that file and check the real export and shape; if it differs, fix the mock and the component to match the real one rather than inventing an API.

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/registerSubmit.test.jsx
```

Expected: FAIL — no submit bar is rendered.

- [ ] **Step 3: Write the bar**

Create `client/src/pages/owner/inventory/v2/RegisterSubmitBar.jsx`:

```jsx
/**
 * Sticky footer for the register.
 *
 * Sticky because the register is filled in one-handed while walking a walk-in;
 * a submit button at the bottom of a scrolling list is one nobody reaches.
 *
 * Reopen is shown only to an owner. The server enforces that too
 * (`reopenRegister` in `server/src/controllers/v2/register.controller.js`);
 * hiding it here just avoids offering a button that will refuse.
 */
export default function RegisterSubmitBar({ summary, status, busy, onSubmit, onReopen, isOwner }) {
  const counted = summary?.counted ?? 0;
  const due = summary?.due ?? 0;
  const canSubmit = due > 0 && counted >= due;

  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white px-3 py-2">
      <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3">
        <span data-testid="submit-hint" className="text-xs text-slate-600">
          {status === 'submitted'
            ? 'Closed for today'
            : `${counted} of ${due} counted${summary?.red ? ` · ${summary.red} to explain` : ''}`}
        </span>

        {status === 'submitted' ? (
          isOwner && (
            <button
              type="button"
              onClick={onReopen}
              disabled={busy}
              className="min-h-[44px] rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 disabled:opacity-40"
            >
              {busy ? 'Reopening…' : 'Reopen'}
            </button>
          )
        ) : (
          <button
            type="button"
            onClick={onSubmit}
            disabled={busy || !canSubmit}
            className="min-h-[44px] rounded-lg bg-slate-900 px-4 text-sm font-medium text-white disabled:opacity-40"
          >
            {busy ? 'Submitting…' : 'Submit'}
          </button>
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Wire it into the screen**

In `DailyRegisterV2.jsx`, add the imports and handlers:

```jsx
import RegisterSubmitBar from './RegisterSubmitBar.jsx';
import { getRegister, patchRegister, submitRegister, reopenRegister } from '../../../../api/registerV2.js';
import { useAuthStore } from '../../../../store/authStore.js';
```

```jsx
  const role = useAuthStore((s) => s.user?.role);
  const [busy, setBusy] = useState(false);

  const close = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      await submitRegister(rid, date);
      await load();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not close the register');
    } finally {
      setBusy(false);
    }
  }, [rid, date, load]);

  const reopen = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      await reopenRegister(rid, date);
      await load();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not reopen the register');
    } finally {
      setBusy(false);
    }
  }, [rid, date, load]);
```

and render below the groups:

```jsx
      {data && (
        <RegisterSubmitBar
          summary={data.summary}
          status={data.status}
          busy={busy}
          onSubmit={close}
          onReopen={reopen}
          isOwner={role === 'owner'}
        />
      )}
```

- [ ] **Step 5: Route `/daily-stock` to the v2 register**

`InventoryV2Gate` currently picks on `flags.inventoryV2` alone. The register ships dark, so it needs a second condition. Add an optional prop rather than a second component:

In `client/src/components/inventory/InventoryV2Gate.jsx`, extend the signature and the final branch:

```jsx
export default function InventoryV2Gate({ v2, legacy, alsoRequiresFlag }) {
```

```jsx
  const onV2 = restaurant.flags?.inventoryV2 === true;
  const extraOk = !alsoRequiresFlag || restaurant.flags?.[alsoRequiresFlag] === true;
  return onV2 && extraOk ? v2 : legacy;
```

Then in `client/src/App.jsx`, add the lazy import beside the other v2 one:

```jsx
const DailyRegisterV2 = lazy(() => import('./pages/owner/inventory/v2/DailyRegisterV2.jsx'));
```

and replace the `daily-stock` route, keeping its existing legacy element exactly as it is today:

```jsx
          <Route
            path="daily-stock"
            element={(
              <InventoryV2Gate
                alsoRequiresFlag="dailyRegisterV2"
                v2={<div className="inv-fade"><DailyRegisterV2 /></div>}
                legacy={<InventoryRouteGate legacy={<InventoryPage />} next={<UnifiedInventoryPage />} legacyQuery="tab=daily-stock" newQuery="view=register" />}
              />
            )}
          />
```

Read the current `daily-stock` route before editing and preserve its legacy props verbatim — `legacyQuery` and `newQuery` carry an outlet mid-rollout to the right tab, and dropping them would strand them on the wrong screen.

- [ ] **Step 6: Run everything**

```bash
cd client && npx vitest run src/pages/owner/inventory/v2/ src/components/inventory/__tests__/inventoryV2Gate.test.jsx
```

Expected: all green, including Slice 3's suites — `InventoryV2Gate`'s existing tests must still pass, since `alsoRequiresFlag` is optional and absent on every Slice 3 call site.

- [ ] **Step 7: Confirm the legacy register is untouched**

```bash
cd server && git diff --stat HEAD~11 -- src/controllers/dailyStock.controller.js
cd ../client && git diff --stat HEAD~11 -- src/pages/owner/inventory/InventoryPage.jsx
```

Expected: no output from either. This slice adds a v2 register beside the legacy one and changes neither.

- [ ] **Step 8: Commit**

```bash
git add client/src/pages/owner/inventory/v2/RegisterSubmitBar.jsx \
        client/src/pages/owner/inventory/v2/DailyRegisterV2.jsx \
        client/src/pages/owner/inventory/v2/__tests__/registerSubmit.test.jsx \
        client/src/components/inventory/InventoryV2Gate.jsx \
        client/src/App.jsx
git commit -m "feat(inventory-v2): close and reopen the register, wired behind the dark flag"
```

---

## Cutover notes after Slice 4

Slice 3 left the daily register refusing (409) on a v2 outlet, because nothing on the v2 side could run it. **That gap closes here**, for any outlet given `flags.dailyRegisterV2`.

Still open after this slice, and still blocking a v2 cutover for a purchasing outlet:

- **Purchase-order receive** and **expense-linked quick purchase** remain legacy-only and still refuse on a v2 outlet. Slice 6.
- So **9 Teas and K-Town still must not be cut over before Slice 6.** Sip & Kush and the market-buying outlets — Benne Podi, Affocarto, Luscious, Radhe — are unaffected, and for them the register is optional anyway.

**Order of operations for the first outlet:**

1. Migrate, verify both abort gates, flip `flags.inventoryV2`.
2. Run `node src/scripts/seed-count-cadence.js <restaurantId>` and read the dry run. The heuristic is a starting point, not a verdict — an owner who knows the kitchen should move a few lines before it is applied.
3. Re-run with `--apply`.
4. **STOP — CUTOVER GATE (Finding 12, whole-slice review). Do not set `flags.dailyRegisterV2` on ANY outlet until this is closed.** `submitRegister` and `reopenRegister` (`server/src/controllers/v2/register.controller.js`) each claim their own register atomically before touching stock, which closes submit-vs-submit, reopen-vs-reopen, and a submit landing after a reopen's claim has already won. What is still open is the reverse interleaving: a submit that reads the register and computes its variance WHILE a reopen is mid-flight can apply its compensating change on top of stock the reopen has not finished reversing yet. `Ingredient.stock === Σ(StockLog.quantity)` holds throughout — this is a wrong number on that day's register, not ledger corruption — but it is real. Closing it needs a transaction or a shared lock spanning both handlers. The same gate is written into `server/src/middleware/requireDailyRegisterV2.js`, at the code that actually controls the flag.
5. Only once that gate is closed, set `flags.dailyRegisterV2`, and only for an outlet that actually wants a nightly ritual.

## Manual verification, on Sip & Kush and `restrobomb_test` only

Testing goes nowhere near another store, including a test-DB clone of one.

1. Seed cadence dry-run, check the daily/weekly/monthly split looks sane for the menu.
2. Apply, set `dailyRegisterV2`, open `/daily-stock`. Confirm the row count is 8–15, not 200, and that "Showing N of M" matches.
3. Confirm rows are grouped by location, one heading per shelf.
4. Type a count and watch the network tab: **one** PATCH after typing settles, and **no** stock movement — check the ingredient's stock on the All stock screen is unchanged.
5. Enter a count 1% off. No reason is asked for. Enter one 6% off — a reason appears and submit refuses without it.
6. Submit. Stock moves once. Check `stocklogs_v2` has exactly one `daily_stock` row per counted ingredient.
7. Reopen as the owner. Stock returns to its pre-submit figure, **no ledger row is deleted**, and a compensating row appears instead.
8. Reopen as a manager — refused.
9. Submit again, reopen again, and confirm stock lands back on the same figure rather than drifting.
10. On an outlet with `inventoryV2` but not `dailyRegisterV2`, confirm `/daily-stock` still shows the legacy page.

---

## Added after Sip & Kush testing — missed registers

A draft nobody submitted used to sit in `draft` forever. Two consequences, one
cosmetic and one not.

The cosmetic one: a skipped day had no closing record at all, so "nobody counted
the 14th" and "the 14th never existed" were indistinguishable in the data. A run
of missed days is the management signal this register exists to produce.

The real one: `submitRegister` is deliberately **not** guarded to the current
business day — a count starting at 23:50 must still submit at 00:05, and the
create-path guard says so explicitly. With nothing else bounding it, a draft left
open on the 14th could be submitted on the 17th, applying a variance computed
against a three-day-old `opening` snapshot onto current stock. That is the shape
of the legacy reopen bug this rebuild exists to kill.

**What was built.** `DailyStock.status` gains `missed` (+ `missedAt`), written
only by `services/v2/closeMissedRegisters.js`. An hourly cron marks any draft
whose business day has passed, with a **06:00 local grace hour** so a late shift
still counting yesterday at 01:00 is not closed out from under it. Hourly rather
than nightly because the grace hour is local to each outlet and a fixed UTC run
would hit some zones early and others late; the sweep claims on
`status: 'draft'`, so extra runs cost a query and change nothing.

**It writes no stock, and that is the point.** An auto-submit would apply
variance adjustments nobody verified, and on a half-counted register it would
compute them from counts that were never finished. Whatever was typed stays on
the document as a partial record.

The submit hole closes as a *consequence*: submit already claims on
`status: 'draft'`, so a missed register stops being submittable without a second
date rule on the submit path.

**Opening balances were never at risk** — `opening` is snapshotted from live
stock at creation (`opening: round3(i.stock)`), and stock is always `Σ ledger`.
A skipped day costs the reconciliation, never the opening.
