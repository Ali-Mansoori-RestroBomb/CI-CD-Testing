# Inventory v2 Slice 7 — Reports: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give a v2 outlet true reports — stock report, theoretical-vs-actual variance with 3/5 % bands, value on shelf at a date, waste by reason — and make every legacy report that silently shrinks on v2 (P&L theoretical COGS, dish cost/margin, credit POs) read the v2 data.

**Architecture:** The v2 ledger (`stocklogs_v2`) is the only source. Migration already copied the full legacy history into it (`referenceType: 'migration'`, original `type` and `createdAt` kept), so v2 alone is complete for any date range. Every new ledger row carries the price of its moment (`unitCost`), and waste rows carry a structured `reason`. One cost book (`services/v2/ingredientCost.js`) owns "what does one usable unit of X cost", applying ingredient `yieldPercent` and costing mixes from their production recipe; dish cost, P&L COGS and report values all read it. Report builders are pure-ish services with one controller and three GET routes under the existing v2 router; the client gets one `Reports` screen with three tabs.

**Tech Stack:** Node ESM + Express + Mongoose (server tests: `node --test` + `mongodb-memory-server`), React + Vite + Tailwind (client tests: vitest + Testing Library).

**Spec:** `docs/superpowers/specs/2026-08-06-inventory-redesign-design.md` (§4.1 variance bands, §4.4 yield %, §5 Reports screen, §2 naming). Inputs: `docs/superpowers/handoffs/inventory-redesign-ledgers/slice-7-reports--legacy-survey.md` (R1–R10, data gotchas 1–6), handoff `docs/superpowers/handoffs/2026-09-24-inventory-redesign-handoff.md` §3.5.

## Decisions taken in this plan (read before building)

| # | Decision | Why |
|---|---|---|
| D1 | Scope: R1 stock report, R2 variance, R3 dated value on shelf, R4 P&L theoretical COGS, R5 dish cost/margin (Node readers), R6 waste by reason, R8 credit POs. **Out:** R7/R9/R10 (Slice 8), Brain Python readers, crons — they go on the cutover checklist (Task 13). | User chose "must-haves + R6/R8" on 2026-09-25. |
| D2 | P&L theoretical COGS reads `stocklogs_v2` when `flags.inventoryV2` is on (via `isInventoryV2`), legacy otherwise. | User chose "Slice 7, by flag". Correct from cutover day. Migrated history makes v2 complete on its own, so no cross-collection sum is needed. |
| D3 | Price at a past date: every new `StockLogV2` row stores `unitCost` (price per stock unit, raw — before yield). A caller that knows the price paid passes it; otherwise the ingredient's current `cost` is stamped. Cost at time T = latest stamped row before T, else `costHistory`, else current cost. | User chose "price on each ledger row". Removes the 50-row `costHistory` cap problem. |
| D4 | `StockLogV2.reason` (enum = the six Log waste reasons) is written on every new waste row. A one-off backfill parses existing `"reason — note"` prefixes. Reports fall back to parsing the prefix when `reason` is absent, and show "Reason not recorded" when that fails. | User chose "structured field". |
| D5 | Yield % is applied **in costing only**: cost per usable unit = raw cost × 100 ÷ `yieldPercent`. Deduction quantities do not change. | Spec §4.4 ("food cost is silently understated") and §8 ("yield % in costing"). Changing deduction is out of scope. |
| D6 | A mix (`kind: 'made'`) with a production recipe is costed from its inputs: Σ(input qty in input unit × input usable cost) ÷ `recipe.yield`, recursively, with a cycle guard. If that comes to 0, the mix's own `cost` is used. | Mix `cost` is usually unset on v2; a dish using a mix would otherwise read ₹0. |
| D7 | Dish cost = the dish's `item`-scope recipe only, lines with no `when.orderType` (channel lines are packaging for a channel, not the dish). `cost` = lines with no size condition; `byVariant[key]` also computed. Readers use `cost`. Option/category/bill scopes are not added. | Matches the legacy `Recipe.calculatedCost` meaning (one number per dish) so readers keep their shape. Variant-aware margins are a deferred follow-up. |
| D8 | Stock-report buckets (survey gotchas 1–6): `opening_balance` rows fold into **Opening**; `purchase` → Purchased (voids net it down); `production` + → Produced; `consumption`/`preparation` and migrated negative `production` → **Used in mixes**; `consumption` other → Sold, `adjustment`/`order_cancel` nets Sold; anything `reconcile` → **Order edits**; `waste` → Wasted; other `adjustment` → Adjusted. **Consumed = Sold + Order edits.** | Frozen column names (spec §2) stay: Purchased · Consumed · Wasted · Adjusted · Produced. "Used in mixes" keeps prep inputs out of Consumed. |
| D9 | Report windows use the outlet timezone and business-day start, exactly as P&L does (`dateRangeInTZ` + `businessDayOffsetMinutes`). Range ≤ 366 days. Variance uses register dates (`dailystocks_v2.date`, UTC-midnight of the YMD) instead, because a register *is* a day. | One day boundary for every money report. |
| D10 | Credit POs read **both** `PurchaseOrder` and `PurchaseOrderV2`, and drop a legacy PO whose `_id` is some v2 PO's `legacyId`. No flag branch. | A cutover month holds both; migration copied open legacy POs into v2 (Slice 6 D10), so without the de-dup a partial PO counts twice. |
| D11 | Variance ₹ is valued at the cost at the end of the range (one `costsAt` call), not per day. | Simple and stable; a per-day valuation is a refinement nobody has asked for. |

## Global Constraints

- Every change to `IngredientV2.stock` goes through `applyStockChange` (`server/src/services/v2/stockLedger.service.js`). No direct `$set`/`$inc` on `stock`. Report code is **read-only** on the ledger.
- Server tests that touch stock assert `verifyLedgerInvariant(RID).ok === true` after every stock operation.
- Ledger type names stay exactly `purchase | consumption | waste | adjustment | production`.
- User-facing names are frozen (spec §2): the screen is **Reports**; its first tab is **Stock report**; stock-report column names **Purchased · Consumed · Wasted · Adjusted · Produced** are kept verbatim. New labels in this slice are tab names *Variance* and *Waste* and the columns *Opening*, *Used in mixes*, *Closing* only.
- Variance bands: **under 3 % normal, 3–5 % investigate, 5 %+ a real problem** — use `AMBER_AT = 3`, `RED_AT = 5`, `bandFor()` from `server/src/services/v2/variance.js`. Do not re-implement them.
- Waste reasons, exact values and order: `spoilage, cooking_error, over_portion, breakage, expired, other`.
- Quantities round to 3 decimals, money to 2, unit costs to 6.
- Every query is scoped by `restaurantId`.
- Server tests use `node --test`, never vitest. Test helpers copy the shape of `server/src/controllers/v2/stockActions.controller.test.js` (`MongoMemoryServer`, `mockRes()`, `assertInvariant()`).
- Client v2 tests mock `api/axiosInstance.js` and `context/RestaurantContext.jsx` (pattern: `client/src/pages/owner/inventory/v2/__tests__/allStockV2.test.jsx`). No emoji in rendered output.
- Never write to any database outside tests. Scripts are run by the owner.

## Review Focus

1. **An ingredient created inside the range.** Its `opening_balance` row must show as Opening, not Purchased — else day one shows the whole shelf as bought. (Task 7 test `(b)`.)
2. **An order cancelled or edited inside the range.** A cancel's give-back nets Sold down; an edit shows under Order edits, never as a sale. (Task 7 tests `(d)`, `(e)`.)
3. **A dish whose recipe uses a mix with no cost set.** Dish cost must come from the mix's own recipe, and a mix that (by mistake) contains itself must not hang the request. (Task 3 tests `(c)`, `(e)`.)
4. **Business-day boundaries.** A sale at 01:30 local on an outlet whose day starts at 04:00 belongs to the previous day's report. (Task 7 test `(k)`.)
5. **A PO copied at cutover and then received in v2.** Master register and shift drawer must count it once. (Task 10 test `(c)`.)

---

### Task 1: The ledger remembers price and waste reason

**Files:**
- Create: `server/src/services/v2/wasteReason.js`
- Modify: `server/src/models/v2/StockLog.js` (add two fields)
- Modify: `server/src/services/v2/stockLedger.service.js` (`applyStockChange`)
- Modify: `server/src/controllers/v2/stockActions.controller.js` (`addStock`, `wasteStock`, the local `WASTE_REASONS`)
- Modify: `server/src/controllers/v2/purchaseReceive.controller.js` (the `changes` array before `stockApplier`)
- Modify: `server/src/controllers/expenses.controller.js` (v2 branches of create ~:181 and void ~:312)
- Test: `server/src/services/v2/stockLedger.service.test.js`, `server/src/controllers/v2/stockActions.controller.test.js`, `server/src/controllers/v2/purchaseReceive.controller.test.js`, `server/src/controllers/expenses.v2stock.test.js`

**Interfaces:**
- Produces: `WASTE_REASONS: string[]`, `parseWasteReason(note: string): string|null` from `services/v2/wasteReason.js`.
- Produces: `StockLogV2.unitCost?: number` (raw price per stock unit), `StockLogV2.reason?: string`.
- Produces: `applyStockChange(rid, changes, meta)` where each change may carry `unitCost?: number`, and `meta.reason?: string` (only with `meta.type === 'waste'`).

- [ ] **Step 1: Write the failing tests.** Add to `stockLedger.service.test.js` (use its existing `before`/`beforeEach` and `assertInvariant`):

```js
describe('applyStockChange — price and reason (Slice 7)', () => {
  it('(a) stamps the ingredient\'s current cost when the caller gives no price', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Rice', unit: 'kg', cost: 42 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -2 }], { type: 'consumption', referenceType: 'order' });
    const row = await StockLog.findOne({ ingredientId: ing._id }).lean();
    assert.equal(row.unitCost, 42);
    await assertInvariant();
  });

  it('(b) a caller-supplied price wins over the ingredient cost', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Rice', unit: 'kg', cost: 42 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 5, unitCost: 44.5 }], { type: 'purchase', referenceType: 'manual' });
    assert.equal((await StockLog.findOne({ ingredientId: ing._id }).lean()).unitCost, 44.5);
  });

  it('(c) a negative or non-numeric price falls back to the ingredient cost', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Rice', unit: 'kg', cost: 42 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 1, unitCost: -3 }], { type: 'purchase', referenceType: 'manual' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 1, unitCost: 'x' }], { type: 'purchase', referenceType: 'manual' });
    const rows = await StockLog.find({ ingredientId: ing._id }).lean();
    assert.deepEqual(rows.map((r) => r.unitCost), [42, 42]);
  });

  it('(d) a waste row records its reason', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', cost: 60 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 3 }], { type: 'purchase', referenceType: 'manual' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -1 }], { type: 'waste', referenceType: 'waste_log', reason: 'spoilage', note: 'spoilage — left out' });
    const row = await StockLog.findOne({ type: 'waste' }).lean();
    assert.equal(row.reason, 'spoilage');
    await assertInvariant();
  });

  it('(e) an unknown reason is refused before any row or stock moves', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', cost: 60, stock: 0 });
    await assert.rejects(() => ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -1 }], { type: 'waste', referenceType: 'waste_log', reason: 'eaten' }));
    assert.equal(await StockLog.countDocuments({}), 0);
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 0);
  });

  it('(f) a reason on a non-waste row is dropped, not stored', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', cost: 60 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 1 }], { type: 'purchase', referenceType: 'manual', reason: 'spoilage' });
    assert.equal((await StockLog.findOne({}).lean()).reason, undefined);
  });
});

describe('parseWasteReason', () => {
  it('reads the reason prefix and ignores anything else', async () => {
    const { parseWasteReason } = await import('./wasteReason.js');
    assert.equal(parseWasteReason('spoilage — left out overnight'), 'spoilage');
    assert.equal(parseWasteReason('expired'), 'expired');
    assert.equal(parseWasteReason('burnt it'), null);
    assert.equal(parseWasteReason(''), null);
    assert.equal(parseWasteReason(undefined), null);
  });
});
```

Add to `stockActions.controller.test.js`:
  - `wasteStock` with `{ amount: 1, reason: 'breakage', note: 'jar fell' }` writes a row with `reason: 'breakage'` and note `'breakage — jar fell'` (note format unchanged).
  - `addStock` with `{ quantity: 5, cost: 48 }` writes a row with `unitCost: 48`; without `cost` the row carries the ingredient's existing cost.

Add to `purchaseReceive.controller.test.js`: a receipt with an edited price `unitCost: 50` writes the purchase row with `unitCost: 50`; a receipt with no price sent writes `unitCost` equal to the PO line's `unitCost`.

Add to `expenses.v2stock.test.js`: a v2 stock-purchase expense line `{ quantity: 4, amount: 200 }` writes `unitCost: 50`; voiding it writes the negative row with `unitCost: 50`.

- [ ] **Step 2: Run them and confirm they fail.**

Run: `cd server && node --test src/services/v2/stockLedger.service.test.js src/controllers/v2/stockActions.controller.test.js src/controllers/v2/purchaseReceive.controller.test.js src/controllers/expenses.v2stock.test.js`
Expected: FAIL — `wasteReason.js` not found; `unitCost`/`reason` undefined.

- [ ] **Step 3: Implement.**

`server/src/services/v2/wasteReason.js`:

```js
/**
 * The Log waste reasons — one list for the server. Same values and order as
 * REASONS in client/src/pages/owner/inventory/v2/LogWasteSheet.jsx and the
 * legacy WasteLog enum.
 */
export const WASTE_REASONS = ['spoilage', 'cooking_error', 'over_portion', 'breakage', 'expired', 'other'];

/** Separator wasteStock has always written between reason and note. */
const SEP = ' — ';

/**
 * Recover the reason from a waste row written before `StockLogV2.reason`
 * existed. The note is either the bare reason or `${reason} — ${note}`.
 * Anything else returns null — never a guess.
 */
export function parseWasteReason(note) {
  const s = String(note || '').trim();
  if (!s) return null;
  const head = s.split(SEP)[0].trim();
  return WASTE_REASONS.includes(head) ? head : null;
}
```

`server/src/models/v2/StockLog.js` — import `WASTE_REASONS` from `../../services/v2/wasteReason.js` and add inside the schema, after `note`:

```js
    /**
     * Price per stock unit at the moment of the move, before yield. Stamped by
     * applyStockChange. Absent on rows written before Slice 7 and on migrated
     * rows — readers fall back (services/v2/ingredientCost.js costsAt).
     * No default: absence must stay distinguishable from a real 0.
     */
    unitCost: { type: Number, min: 0 },
    /** Waste rows only. Absent on older rows — see parseWasteReason. */
    reason: { type: String, enum: WASTE_REASONS },
```

`applyStockChange` changes (keep everything else byte-for-byte):

```js
import { WASTE_REASONS } from './wasteReason.js';
const round6 = (n) => Math.round((Number(n) || 0) * 1e6) / 1e6;
const validPrice = (v) => (v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0);

// in applyStockChange, right after the LEDGER_TYPES check:
  if (meta.type === 'waste' && meta.reason !== undefined && !WASTE_REASONS.includes(meta.reason)) {
    throw new Error(`applyStockChange: reason must be one of ${WASTE_REASONS.join(', ')}`);
  }

// the owned-ingredient read now also selects cost:
  const owned = await Ingredient.find({ _id: { $in: requestedIds }, restaurantId: rid })
    .select('_id stock cost')
    .lean();
  const priorById = new Map(owned.map((i) => [String(i._id), Number(i.stock) || 0]));
  const costById = new Map(owned.map((i) => [String(i._id), Number(i.cost) || 0]));

// when resolving each change, carry its price:
    entries.push({
      ingredientId: String(id),
      delta,
      unitCost: round6(validPrice(c.unitCost) ? Number(c.unitCost) : costById.get(String(id))),
    });

// each row gains two fields:
    unitCost: e.unitCost,
    ...(meta.type === 'waste' && meta.reason ? { reason: meta.reason } : {}),
```

The returned `entries` keeps its documented shape `{ ingredientId, delta }` — map `entries.map(({ ingredientId, delta }) => ({ ingredientId, delta }))` in the return so no caller sees the new key.

Callers:
- `stockActions.controller.js`: replace the local `WASTE_REASONS` Set with `const WASTE_REASON_SET = new Set(WASTE_REASONS)` (imported) and use it where the Set was used. In `wasteStock` pass `reason` in `meta`. In `addStock` pass `unitCost: parsedCost` on the change when `req.body.cost` was given and valid (the value already validated at ~:115); do not pass it otherwise.
- `purchaseReceive.controller.js`: `changes` becomes `receipt.filter((r) => r.arrived > 0).map((r) => ({ ingredientId: r.line.ingredientId, delta: r.arrived, unitCost: r.unitCost ?? r.line.unitCost }))`.
- `expenses.controller.js` create (v2 branch): `unitCost: i.quantity > 0 ? i.amount / i.quantity : undefined`. Void (v2 branch): carry the same per-item `unitCost` onto each `resolvedRows` entry from the matching expense item.

- [ ] **Step 4: Run them and confirm they pass**, plus the full v2 server suite:

`cd server && node --test $(grep -rl "from 'node:test'" src/services/v2 src/controllers/v2 src/models/v2 src/controllers/expenses.v2stock.test.js --include='*.test.js')`
Expected: 0 failures.

- [ ] **Step 5: Mutation check.** Temporarily change `validPrice(c.unitCost) ? Number(c.unitCost)` to `costById.get(String(id))` only; confirm test `(b)` goes red; revert.

- [ ] **Step 6: Commit**

```bash
git add server/src/services/v2/wasteReason.js server/src/models/v2/StockLog.js server/src/services/v2/stockLedger.service.js server/src/services/v2/stockLedger.service.test.js server/src/controllers/v2/stockActions.controller.js server/src/controllers/v2/stockActions.controller.test.js server/src/controllers/v2/purchaseReceive.controller.js server/src/controllers/v2/purchaseReceive.controller.test.js server/src/controllers/expenses.controller.js server/src/controllers/expenses.v2stock.test.js
git commit -m "feat(inventory-v2): every ledger row remembers its price, and waste rows their reason"
```

---

### Task 2: Backfill the waste reason on old rows

**Files:**
- Create: `server/src/scripts/backfill-waste-reason-v2.js`
- Test: `server/src/scripts/backfill-waste-reason-v2.test.js`

**Interfaces:**
- Consumes: `parseWasteReason`, `StockLogV2.reason` (Task 1).
- Produces: `backfillWasteReasons({ restaurantId?: string, apply?: boolean }) → { scanned, matched, unparsed, byReason: Record<string, number>, applied }`.

- [ ] **Step 1: Write the failing test** (node:test + MongoMemoryServer, same setup shape as `migrate-inventory-v2.purchasing.test.js`). Insert `StockLogV2` rows directly with `StockLog.collection.insertMany` (bypassing the ledger is fine here: the test only exercises the backfill, and no stock is involved):
  - `(a)` dry run (default) reports `{ scanned: 4, matched: 2, unparsed: 1 }` for rows: waste `'spoilage — left out'`, waste `'expired'`, waste `'burnt'`, waste already carrying `reason: 'other'` (not scanned), plus a purchase row (not scanned); writes nothing.
  - `(b)` `apply: true` sets `reason` on the two parseable rows only; the `'burnt'` row stays without `reason`.
  - `(c)` a second `apply` run reports `matched: 0` (idempotent).
  - `(d)` `restaurantId` limits the scan to that outlet.

- [ ] **Step 2: Run it and confirm it fails** (`cd server && node --test src/scripts/backfill-waste-reason-v2.test.js` → module not found).

- [ ] **Step 3: Implement.**

```js
import mongoose from 'mongoose';
import StockLog from '../models/v2/StockLog.js';
import { parseWasteReason } from '../services/v2/wasteReason.js';

/**
 * One-off: give old v2 waste rows the structured reason Slice 7 added.
 * Dry run by default. Idempotent: only rows with no reason are touched, and
 * each update re-checks that.
 */
export async function backfillWasteReasons({ restaurantId, apply = false } = {}) {
  const filter = { type: 'waste', reason: { $exists: false } };
  if (restaurantId) filter.restaurantId = new mongoose.Types.ObjectId(String(restaurantId));
  const rows = await StockLog.find(filter).select('_id note').lean();
  const byReason = {};
  const ops = [];
  let unparsed = 0;
  for (const r of rows) {
    const reason = parseWasteReason(r.note);
    if (!reason) { unparsed += 1; continue; }
    byReason[reason] = (byReason[reason] || 0) + 1;
    ops.push({ updateOne: { filter: { _id: r._id, reason: { $exists: false } }, update: { $set: { reason } } } });
  }
  if (apply && ops.length) await StockLog.bulkWrite(ops, { ordered: false });
  return { scanned: rows.length, matched: ops.length, unparsed, byReason, applied: apply ? ops.length : 0 };
}
```

Add a CLI entry point copying the exact `main`/`import.meta.url` guard and `MONGODB_URI` handling used by `server/src/scripts/migrate-inventory-v2.js` (same caveat: `MONGODB_URI` only, no `USE_DEV_DB`). Flags: `--apply`, `--restaurant=<id>`. Print the result as JSON and, without `--apply`, the line `Dry run — nothing written. Re-run with --apply.`

- [ ] **Step 4: Run it and confirm it passes.**
- [ ] **Step 5: Commit**

```bash
git add server/src/scripts/backfill-waste-reason-v2.js server/src/scripts/backfill-waste-reason-v2.test.js
git commit -m "feat(inventory-v2): backfill the waste reason on rows written before it was a field"
```

---

### Task 3: One cost book — usable cost with yield, mixes from their recipe, cost at a date

**Files:**
- Create: `server/src/services/v2/ingredientCost.js`
- Test: `server/src/services/v2/ingredientCost.test.js`

**Interfaces:**
- Consumes: `StockLogV2.unitCost` (Task 1), `IngredientV2` (`cost`, `yieldPercent`, `kind`, `unit`, `costHistory`), `RecipeV2` `scope: 'production'` (`match` = ingredientId string, `lines[{ingredientId, qty, unit}]`, `yield`), `toBaseQuantity` from `server/src/utils/unitConvert.js`.
- Produces:
  - `toUsableCost(rawCost: number, yieldPercent: number): number` — `raw × 100 ÷ clamp(yieldPercent, 1, 100)`, `yieldPercent` missing → 100.
  - `loadCostBook(restaurantId) → Promise<{ usableCost(id): number, yieldOf(id): number, isMissing(id): boolean, byId: Map<string, object> }>` — per usable stock unit, cached per call.
  - `costsAt(restaurantId, ingredientIds: string[], at: Date) → Promise<Map<string, number>>` — raw cost per stock unit at `at`.

- [ ] **Step 1: Write the failing tests** (node:test, MongoMemoryServer; create ingredients with `Ingredient.create` and ledger rows with `applyStockChange` so the invariant holds; assert it at the end of each stock-touching test).

```js
describe('toUsableCost', () => {
  it('(a) divides by yield', () => {
    assert.equal(toUsableCost(85, 85), 100);
    assert.equal(toUsableCost(40, 100), 40);
    assert.equal(toUsableCost(40, undefined), 40);
    assert.equal(toUsableCost(40, 0), 4000); // clamped to 1 %, never Infinity
  });
});

describe('loadCostBook', () => {
  it('(b) a bought ingredient costs cost × 100 ÷ yield per usable unit', async () => {
    const onion = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg', cost: 34, yieldPercent: 85 });
    const book = await loadCostBook(RID);
    assert.equal(book.usableCost(String(onion._id)), 40);
    assert.equal(book.isMissing(String(onion._id)), false);
  });

  it('(c) a mix with no cost is costed from its production recipe', async () => {
    const flour = await Ingredient.create({ restaurantId: RID, name: 'Flour', unit: 'kg', cost: 40 });
    const oil = await Ingredient.create({ restaurantId: RID, name: 'Oil', unit: 'litre', cost: 150 });
    const batter = await Ingredient.create({ restaurantId: RID, name: 'Batter', unit: 'kg', kind: 'made', cost: 0 });
    await Recipe.create({ restaurantId: RID, scope: 'production', match: String(batter._id), yield: 2,
      lines: [{ ingredientId: flour._id, qty: 1, unit: 'kg' }, { ingredientId: oil._id, qty: 200, unit: 'ml' }] });
    const book = await loadCostBook(RID);
    // (1 × 40 + 0.2 × 150) ÷ 2 = 35 per kg of batter
    assert.equal(book.usableCost(String(batter._id)), 35);
  });

  it('(d) a mix with no recipe uses its own cost; with neither it is marked missing', async () => {
    const a = await Ingredient.create({ restaurantId: RID, name: 'Chutney', unit: 'kg', kind: 'made', cost: 120 });
    const b = await Ingredient.create({ restaurantId: RID, name: 'Gravy', unit: 'kg', kind: 'made', cost: 0 });
    const book = await loadCostBook(RID);
    assert.equal(book.usableCost(String(a._id)), 120);
    assert.equal(book.usableCost(String(b._id)), 0);
    assert.equal(book.isMissing(String(b._id)), true);
  });

  it('(e) a mix that contains itself does not hang and is costed from what it can resolve', async () => {
    const x = await Ingredient.create({ restaurantId: RID, name: 'X', unit: 'kg', kind: 'made', cost: 0 });
    const salt = await Ingredient.create({ restaurantId: RID, name: 'Salt', unit: 'kg', cost: 20 });
    await Recipe.create({ restaurantId: RID, scope: 'production', match: String(x._id), yield: 1,
      lines: [{ ingredientId: x._id, qty: 1, unit: 'kg' }, { ingredientId: salt._id, qty: 1, unit: 'kg' }] });
    const book = await loadCostBook(RID);
    assert.equal(book.usableCost(String(x._id)), 20);
  });

  it('(f) another outlet\'s ingredients never enter the book', async () => {
    const other = await Ingredient.create({ restaurantId: OTHER, name: 'Theirs', unit: 'kg', cost: 999 });
    const book = await loadCostBook(RID);
    assert.equal(book.usableCost(String(other._id)), 0);
  });
});

describe('costsAt', () => {
  it('(g) uses the latest stamped row before the date, not one after it', async () => {
    const rice = await Ingredient.create({ restaurantId: RID, name: 'Rice', unit: 'kg', cost: 40 });
    await applyStockChange(RID, [{ ingredientId: rice._id, delta: 10, unitCost: 40 }], { type: 'purchase', referenceType: 'manual' });
    const mid = new Date();
    await new Promise((r) => setTimeout(r, 5));
    await applyStockChange(RID, [{ ingredientId: rice._id, delta: 10, unitCost: 48 }], { type: 'purchase', referenceType: 'manual' });
    assert.equal((await costsAt(RID, [String(rice._id)], mid)).get(String(rice._id)), 40);
    assert.equal((await costsAt(RID, [String(rice._id)], new Date())).get(String(rice._id)), 48);
    await assertInvariant();
  });

  it('(h) with no stamped row falls back to costHistory, then to current cost', async () => {
    const t0 = new Date('2026-01-10T00:00:00Z');
    const a = await Ingredient.create({ restaurantId: RID, name: 'Dal', unit: 'kg', cost: 90,
      costHistory: [{ cost: 80, at: new Date('2026-01-01T00:00:00Z'), source: 'edit' }, { cost: 90, at: new Date('2026-01-20T00:00:00Z'), source: 'edit' }] });
    const b = await Ingredient.create({ restaurantId: RID, name: 'Ghee', unit: 'kg', cost: 600 });
    const m = await costsAt(RID, [String(a._id), String(b._id)], t0);
    assert.equal(m.get(String(a._id)), 80);
    assert.equal(m.get(String(b._id)), 600);
  });
});
```

`OTHER` is a second `new mongoose.Types.ObjectId()` declared beside `RID`.

- [ ] **Step 2: Run them and confirm they fail** (`cd server && node --test src/services/v2/ingredientCost.test.js`).

- [ ] **Step 3: Implement.**

```js
import mongoose from 'mongoose';
import Ingredient from '../../models/v2/Ingredient.js';
import Recipe from '../../models/v2/Recipe.js';
import StockLog from '../../models/v2/StockLog.js';
import { toBaseQuantity } from '../../utils/unitConvert.js';

const round6 = (n) => Math.round((Number(n) || 0) * 1e6) / 1e6;
const oid = (id) => new mongoose.Types.ObjectId(String(id));

/** Spec §4.4: 1 kg of onion at 85 % yield gives 0.85 kg usable, so each usable kg costs cost ÷ 0.85. */
export function toUsableCost(rawCost, yieldPercent) {
  const y = Math.min(100, Math.max(1, Number(yieldPercent) || 100));
  return round6(((Number(rawCost) || 0) * 100) / y);
}

/**
 * What one usable stock unit of each ingredient costs, for one outlet.
 * A mix with a production recipe is costed from its inputs (D6); a mix that
 * contains itself is cut at the repeat rather than recursed forever.
 */
export async function loadCostBook(restaurantId) {
  const rid = oid(restaurantId);
  const [ingredients, productions] = await Promise.all([
    Ingredient.find({ restaurantId: rid }).select('name unit cost yieldPercent kind').lean(),
    Recipe.find({ restaurantId: rid, scope: 'production' }).select('match lines yield').lean(),
  ]);
  const byId = new Map(ingredients.map((i) => [String(i._id), i]));
  const recipeFor = new Map(productions.map((r) => [String(r.match), r]));
  const memo = new Map();

  function resolve(id, visiting) {
    if (memo.has(id)) return memo.get(id);
    const ing = byId.get(id);
    if (!ing) return 0;
    let raw = Number(ing.cost) || 0;
    const recipe = ing.kind === 'made' ? recipeFor.get(id) : null;
    if (recipe && (recipe.lines || []).length) {
      visiting.add(id);
      let batch = 0;
      for (const line of recipe.lines) {
        const inputId = String(line.ingredientId);
        const input = byId.get(inputId);
        if (!input || visiting.has(inputId)) continue;
        const qty = toBaseQuantity(Number(line.qty) || 0, line.unit || input.unit, input.unit);
        batch += qty * resolve(inputId, visiting);
      }
      visiting.delete(id);
      const perUnit = batch / (Number(recipe.yield) || 1);
      if (perUnit > 0) raw = perUnit;
    }
    const usable = toUsableCost(raw, ing.yieldPercent);
    memo.set(id, usable);
    return usable;
  }

  return {
    byId,
    usableCost: (id) => resolve(String(id), new Set()),
    yieldOf: (id) => Number(byId.get(String(id))?.yieldPercent) || 100,
    isMissing: (id) => byId.has(String(id)) && resolve(String(id), new Set()) === 0,
  };
}

/**
 * Raw price per stock unit of each ingredient at `at` (D3): the latest ledger
 * row before `at` that carries a price; else the newest costHistory entry at or
 * before `at` (else the oldest entry — the nearest price known); else the
 * current cost.
 */
export async function costsAt(restaurantId, ingredientIds, at) {
  const rid = oid(restaurantId);
  const ids = [...new Set(ingredientIds.map(String))];
  const out = new Map();
  if (!ids.length) return out;
  const stamped = await StockLog.aggregate([
    { $match: { restaurantId: rid, ingredientId: { $in: ids.map(oid) }, createdAt: { $lt: at }, unitCost: { $exists: true } } },
    { $sort: { createdAt: -1 } },
    { $group: { _id: '$ingredientId', unitCost: { $first: '$unitCost' } } },
  ]);
  for (const s of stamped) out.set(String(s._id), Number(s.unitCost) || 0);
  const rest = ids.filter((id) => !out.has(id));
  if (rest.length) {
    const ings = await Ingredient.find({ restaurantId: rid, _id: { $in: rest.map(oid) } }).select('cost costHistory').lean();
    for (const ing of ings) {
      const hist = [...(ing.costHistory || [])].sort((a, b) => new Date(a.at) - new Date(b.at));
      const before = hist.filter((h) => new Date(h.at) <= at);
      const pick = before.length ? before[before.length - 1] : hist[0];
      out.set(String(ing._id), Number(pick ? pick.cost : ing.cost) || 0);
    }
  }
  return out;
}
```

- [ ] **Step 4: Run them and confirm they pass.**
- [ ] **Step 5: Mutation check.** Replace `if (!input || visiting.has(inputId)) continue;` with `if (!input) continue;` and confirm `(e)` fails (hangs → use `--test-timeout=5000`); revert.
- [ ] **Step 6: Commit**

```bash
git add server/src/services/v2/ingredientCost.js server/src/services/v2/ingredientCost.test.js
git commit -m "feat(inventory-v2): one cost book — yield in costing, mixes costed from their recipe, price at a date"
```

---

### Task 4: Dish cost on v2, and one cost map for every reader

**Files:**
- Create: `server/src/services/v2/dishCost.js`
- Create: `server/src/services/dishCostMap.js`
- Test: `server/src/services/v2/dishCost.test.js`, `server/src/services/dishCostMap.test.js`

**Interfaces:**
- Consumes: `loadCostBook` (Task 3); `RecipeV2` `scope: 'item'`, `match` = menuItemId string; `resolveLineQuantity` from `server/src/utils/resolveLineQuantity.js`; `toBaseQuantity`; `isInventoryV2` from `services/v2/inventoryFlag.js`; legacy `Recipe` model (`models/Recipe.js`, `menuItemId`, `calculatedCost`).
- Produces:
  - `dishCosts(restaurantId, { menuItemIds?: string[] }) → Promise<Map<string, { cost: number, byVariant: Record<string, number>, missing: string[] }>>` (money to 2 dp; `missing` = names of ingredients costed at 0).
  - `dishCostMap(restaurantId, { menuItemIds?: string[] }) → Promise<Record<string, number>>` — menuItemId → cost per portion. v2 outlet → `dishCosts(...).cost`; legacy → `Recipe.calculatedCost`.

- [ ] **Step 1: Write the failing tests.**

`dishCost.test.js` (node:test, MongoMemoryServer, `MENU = new mongoose.Types.ObjectId()`):
  - `(a)` dish = 200 g onion (`cost 34/kg`, `yieldPercent 85`) + 1 piece bun (`cost 8`) → `cost` = 0.2 × 40 + 8 = **16**.
  - `(b)` a line with `when.orderType: 'delivery'` (a box) is not in the dish cost.
  - `(c)` sizes: line `qty 100` with `variants: [{ key: 'half', label: 'Half', qty: 50 }, { key: 'full', label: 'Full', qty: 100 }]` on paneer `cost 400/kg`, unit `g` → `cost` 40, `byVariant.half` 20, `byVariant.full` 40; a line with `when.variantKey: 'full'` counts in `byVariant.full` only, not in `cost` nor `byVariant.half`.
  - `(d)` a dish using a mix costed from its recipe (reuse the batter from Task 3 `(c)`, 100 g → 3.5).
  - `(e)` `missing` names an ingredient with cost 0; a dish with no item recipe is absent from the map.
  - `(f)` `menuItemIds` limits which dishes are returned.

`dishCostMap.test.js`:
  - `(a)` with `flags.inventoryV2: false` returns `{ [menuItemId]: calculatedCost }` from legacy `Recipe`.
  - `(b)` with `flags.inventoryV2: true` returns the v2 cost and ignores a legacy `Recipe` for the same dish. Call `__clearFlagCache()` (from `services/v2/inventoryFlag.js`) in `beforeEach`.

- [ ] **Step 2: Run them and confirm they fail.**

- [ ] **Step 3: Implement.**

`server/src/services/v2/dishCost.js`:

```js
import mongoose from 'mongoose';
import Recipe from '../../models/v2/Recipe.js';
import { loadCostBook } from './ingredientCost.js';
import { toBaseQuantity } from '../../utils/unitConvert.js';
import { resolveLineQuantity } from '../../utils/resolveLineQuantity.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function lineCost(line, variantKey, book) {
  const ing = book.byId.get(String(line.ingredientId));
  if (!ing) return 0;
  const raw = resolveLineQuantity(
    { quantity: line.qty, variantQuantities: (line.variants || []).map((v) => ({ variantKey: v.key, variantLabel: v.label, quantity: v.qty })) },
    variantKey ? { variantKey } : {},
  );
  const qty = toBaseQuantity(raw, line.unit || ing.unit, ing.unit);
  return qty * book.usableCost(String(line.ingredientId));
}

/**
 * Cost of one portion of each dish on a v2 outlet (D7): the dish's item-scope
 * recipe, channel-conditioned lines left out. `cost` is the unsized dish;
 * `byVariant` prices each size a line names.
 */
export async function dishCosts(restaurantId, { menuItemIds } = {}) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const filter = { restaurantId: rid, scope: 'item' };
  if (menuItemIds) filter.match = { $in: menuItemIds.map(String) };
  const [recipes, book] = await Promise.all([Recipe.find(filter).select('match lines').lean(), loadCostBook(rid)]);
  const out = new Map();
  for (const r of recipes) {
    const lines = (r.lines || []).filter((l) => !l.when?.orderType);
    const keys = new Set();
    for (const l of lines) {
      for (const v of l.variants || []) if (v.key) keys.add(v.key);
      if (l.when?.variantKey) keys.add(l.when.variantKey);
    }
    const cost = lines.filter((l) => !l.when?.variantKey).reduce((s, l) => s + lineCost(l, null, book), 0);
    const byVariant = {};
    for (const key of keys) {
      byVariant[key] = round2(lines
        .filter((l) => !l.when?.variantKey || l.when.variantKey === key)
        .reduce((s, l) => s + lineCost(l, key, book), 0));
    }
    const missing = [...new Set(lines.map((l) => String(l.ingredientId)).filter((id) => book.isMissing(id)))]
      .map((id) => book.byId.get(id)?.name).filter(Boolean);
    out.set(String(r.match), { cost: round2(cost), byVariant, missing });
  }
  return out;
}
```

`server/src/services/dishCostMap.js`:

```js
import Recipe from '../models/Recipe.js';
import { isInventoryV2 } from './v2/inventoryFlag.js';
import { dishCosts } from './v2/dishCost.js';

/**
 * menuItemId → cost of one portion, for whichever inventory this outlet runs.
 * The single place dish-margin readers get a cost from (analytics, bogus-punch
 * valuation, weekly digest). Legacy keeps Recipe.calculatedCost exactly as before.
 */
export async function dishCostMap(restaurantId, { menuItemIds } = {}) {
  if (await isInventoryV2(restaurantId)) {
    const costs = await dishCosts(restaurantId, { menuItemIds });
    return Object.fromEntries([...costs].map(([id, v]) => [id, v.cost]));
  }
  const q = { restaurantId };
  if (menuItemIds) q.menuItemId = { $in: menuItemIds };
  const recipes = await Recipe.find(q).select('menuItemId calculatedCost').lean();
  return Object.fromEntries(recipes.filter((r) => r.menuItemId).map((r) => [String(r.menuItemId), Number(r.calculatedCost) || 0]));
}
```

- [ ] **Step 4: Run them and confirm they pass.**
- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/dishCost.js server/src/services/v2/dishCost.test.js server/src/services/dishCostMap.js server/src/services/dishCostMap.test.js
git commit -m "feat(inventory-v2): dish cost with yield on v2, and one cost map for margin readers"
```

---

### Task 5: Margin readers use the cost map

**Files:**
- Modify: `server/src/controllers/analytics.controller.js` (`getDishProfitability` ~:561, `getMenuMatrix` ~:625)
- Modify: `server/src/utils/internalPunch.js` (`computeInternalValues`)
- Modify: `server/src/services/digest.service.js` (~:67-72 cost map)
- Test: `server/src/utils/internalPunch.test.js` (add cases), create `server/src/controllers/analytics.dishCost.v2.test.js`

**Interfaces:**
- Consumes: `dishCostMap(restaurantId, { menuItemIds? })` (Task 4).

- [ ] **Step 1: Write the failing tests.**
  - `internalPunch.test.js`: on a v2 outlet (`Restaurant.create({ ..., flags: { inventoryV2: true } })`, `__clearFlagCache()` in `beforeEach`) with a v2 item recipe costing 16 and a stale legacy `Recipe.calculatedCost: 99` for the same menu item, `computeInternalValues([{ menuItemId, price: 50, quantity: 2 }], rid)` → `{ menuValue: 100, costValue: 32 }`. Existing legacy cases still pass unchanged.
  - `analytics.dishCost.v2.test.js` (node:test, MongoMemoryServer): seed a v2 outlet, one MenuItem (price 120), one paid order selling it ×3 inside the default window the controller uses (read `getDishProfitability`'s filter to build the order so it matches), a v2 item recipe costing 16, and a legacy `Recipe` with `calculatedCost: 99`. Call `getDishProfitability(mockReq, mockRes, next)`; the dish's cost figure is 16 per portion (assert whichever field the response already exposes — read the handler, e.g. `cost`/`unitCost`/`totalCost`, and assert against 16 or 48 accordingly). Same for `getMenuMatrix`.

- [ ] **Step 2: Run them and confirm they fail.**

- [ ] **Step 3: Implement.** In each reader, replace the legacy cost-map build with the shared map — nothing else in the handler changes.

`analytics.controller.js`, both handlers:

```js
// before
    const [orders, recipes, menuItems] = await Promise.all([
      Order.find(filter).select('items').lean(),
      Recipe.find({ restaurantId }).lean(),
      MenuItem.find({ restaurantId }).select('_id name category price').lean(),
    ]);

    const costMap = {};
    for (const r of recipes) {
      costMap[r.menuItemId.toString()] = r.calculatedCost || 0;
    }
// after
    const [orders, costMap, menuItems] = await Promise.all([
      Order.find(filter).select('items').lean(),
      dishCostMap(restaurantId),
      MenuItem.find({ restaurantId }).select('_id name category price').lean(),
    ]);
```

`internalPunch.js`:

```js
// before
    const recipes = await Recipe.find({ restaurantId, menuItemId: { $in: ids } }).select('menuItemId calculatedCost').lean();
    const costMap = new Map(recipes.map((r) => [String(r.menuItemId), Number(r.calculatedCost) || 0]));
// after
    const costs = await dishCostMap(restaurantId, { menuItemIds: ids.map(String) });
    const costMap = new Map(Object.entries(costs));
```

`digest.service.js`:

```js
// before
    const recipes = await Recipe.find({ restaurantId }).lean();
    const costMap = {};
    for (const r of recipes) costMap[r.menuItemId.toString()] = r.calculatedCost || 0;
// after
    const costMap = await dishCostMap(restaurantId);
```

Import `{ dishCostMap } from '../services/dishCostMap.js'` (path relative to each file). Remove the `Recipe` import from a file only if nothing else in it uses `Recipe` (grep first). Update the `internalPunch.js` doc comment: "costValue = Σ dish cost × qty (dishCostMap; 0 when no recipe)".

- [ ] **Step 4: Run them and confirm they pass**, plus `cd server && node --test src/utils/internalPunch.test.js src/controllers/internalPunch.controller.test.js src/controllers/analytics.dishCost.v2.test.js src/services/dishCostMap.test.js`.
- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/analytics.controller.js server/src/utils/internalPunch.js server/src/services/digest.service.js server/src/utils/internalPunch.test.js server/src/controllers/analytics.dishCost.v2.test.js
git commit -m "fix(inventory-v2): dish margins, bogus-punch cost and the digest read v2 dish cost on v2 outlets"
```

---

### Task 6: P&L theoretical COGS reads the v2 ledger on v2 outlets

**Files:**
- Modify: `server/src/services/pnl.service.js` (`computeRecipeCogs`)
- Test: `server/src/services/pnl.service.test.js` (add a `describe`)

**Interfaces:**
- Consumes: `isInventoryV2`, `StockLogV2`, `loadCostBook`, `toUsableCost` (Task 3).
- Produces: `computeRecipeCogs(restaurantId, start, end) → Promise<{ theoretical: number } | null>` — unchanged signature; `buildPnlPeriod` is untouched.

- [ ] **Step 1: Write the failing tests** (add to `pnl.service.test.js`; seed v2 rows with `applyStockChange` so `unitCost` is stamped; `__clearFlagCache()` in `beforeEach`):
  - `(a)` v2 outlet: order consumption −2 kg of rice stamped at 40 (`yieldPercent 100`), and −1 kg of onion stamped at 34 with `yieldPercent 85` → `theoretical` = 80 + 40 = **120**.
  - `(b)` an `order_cancel` give-back +1 kg rice → theoretical drops by 40; a `reconcile` consumption −0.5 kg rice adds 20.
  - `(c)` prep inputs (`consumption`/`preparation`), waste, stock-take adjustments and purchases are not COGS.
  - `(d)` a migrated consumption row (`referenceType: 'migration'`, insert it with `StockLog.collection.insertOne` and a matching `Ingredient.stock` so the invariant holds — or through `applyStockChange` with `referenceType: 'migration'`) with no `unitCost` is valued at the cost book's usable cost.
  - `(e)` a mix consumed by an order, stamped `unitCost: 0`, is valued from its production recipe (cost book).
  - `(f)` a v2 outlet with no qualifying rows → `null`; legacy `StockLog` rows on a v2 outlet are ignored.
  - `(g)` a legacy outlet still uses the legacy path (the two existing tests keep passing).

- [ ] **Step 2: Run them and confirm they fail.**

- [ ] **Step 3: Implement.**

```js
import StockLogV2 from '../models/v2/StockLog.js';
import { isInventoryV2 } from './v2/inventoryFlag.js';
import { loadCostBook, toUsableCost } from './v2/ingredientCost.js';

// Consumption that an order caused — sales, cancels giving it back, and order
// edits. Prep inputs are NOT here: the mix they made is costed when an order
// consumes it, so counting both would charge the food twice.
const V2_COGS_MATCH = [
  { type: 'consumption', referenceType: { $in: ['order', 'reconcile', 'migration'] } },
  { type: 'adjustment', referenceType: { $in: ['order_cancel', 'reconcile'] } },
];

async function computeRecipeCogsV2(restaurantId, start, end) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const rows = await StockLogV2.find({ restaurantId: rid, createdAt: { $gte: start, $lt: end }, $or: V2_COGS_MATCH })
    .select('ingredientId quantity unitCost').lean();
  if (!rows.length) return null;
  const book = await loadCostBook(rid);
  let theoretical = 0;
  for (const r of rows) {
    const id = String(r.ingredientId);
    const stamped = Number(r.unitCost) || 0;
    const perUsable = stamped > 0 ? toUsableCost(stamped, book.yieldOf(id)) : book.usableCost(id);
    theoretical += -(Number(r.quantity) || 0) * perUsable;
  }
  return { theoretical: Math.round(theoretical * 100) / 100 };
}

export async function computeRecipeCogs(restaurantId, start, end) {
  if (await isInventoryV2(restaurantId)) return computeRecipeCogsV2(restaurantId, start, end);
  // …legacy body unchanged…
}
```

- [ ] **Step 4: Run them and confirm they pass** (`cd server && node --test src/services/pnl.service.test.js`).
- [ ] **Step 5: Mutation check.** Remove `'order_cancel'` from `V2_COGS_MATCH`; confirm `(b)` goes red; revert.
- [ ] **Step 6: Commit**

```bash
git add server/src/services/pnl.service.js server/src/services/pnl.service.test.js
git commit -m "fix(inventory-v2): P&L theoretical food cost reads the v2 ledger on v2 outlets, with yield"
```

---

### Task 7: Stock report service, window and route

**Files:**
- Create: `server/src/services/v2/reportWindow.js`
- Create: `server/src/services/v2/stockReport.js`
- Create: `server/src/controllers/v2/reports.controller.js`
- Modify: `server/src/routes/v2/stock.routes.js` (import `reports`, add the route)
- Test: `server/src/services/v2/stockReport.test.js`, `server/src/controllers/v2/reports.controller.test.js`

**Interfaces:**
- Consumes: `costsAt` (Task 3); `dateRangeInTZ` (`server/src/utils/dateRange.js`); `businessDayOffsetMinutes` (`server/src/utils/operatingHours.js`, reads `restaurant.settings.businessDayStart`); `assertRestaurantMatch` from `controllers/v2/stock.controller.js`.
- Produces:
  - `MAX_REPORT_DAYS = 366`; `validateYmdRange(from, to)` → throws `Error` with `.status = 400`; `reportWindow(restaurantId, from, to) → Promise<{ from, to, start: Date, end: Date, timezone }>`.
  - `buildStockReport(restaurantId, { start, end }) → Promise<{ rows, totals }>` with row shape
    `{ ingredientId, name, unit, kind, location, isActive, opening, purchased, produced, sold, orderEdits, consumed, usedInMixes, wasted, adjusted, closing, value: { opening, purchased, consumed, usedInMixes, wasted, closing }, costMissing }`
    and `totals: { value: { opening, purchased, consumed, usedInMixes, wasted, closing } }`. Quantities 3 dp, money 2 dp. Usage buckets (`sold`, `orderEdits`, `consumed`, `usedInMixes`, `wasted`) are positive for usage; `purchased` and `adjusted` are signed.
  - Route: `GET /restaurants/:rid/inventory/v2/reports/stock?from=YYYY-MM-DD&to=YYYY-MM-DD` → `{ from, to, timezone, rows, totals }`.

- [ ] **Step 1: Write the failing tests.**

`stockReport.test.js` (node:test, MongoMemoryServer). Seed through `applyStockChange` with explicit `unitCost` so values are exact. To place a row at a given time, write it and then set `createdAt` with `StockLog.collection.updateOne({ _id }, { $set: { createdAt } })` — this changes no quantity, so the invariant still holds. Window: `start = 2026-09-01T00:00Z`, `end = 2026-09-02T00:00Z` (pass Dates directly to `buildStockReport`).

  - `(a)` before-window purchase 10 kg @40 → `opening 10`, `value.opening 400`.
  - `(b)` an ingredient created in-window with opening balance 5 (`createIngredient` with `stock: 5`) → `opening 5`, `purchased 0`.
  - `(c)` in-window: purchase +4 @45 (`purchased 4`, `value.purchased 180`); expense void −1 (`purchased 3` net).
  - `(d)` sale −2 (`consumption`/`order`), cancel +1 (`adjustment`/`order_cancel`) → `sold 1`.
  - `(e)` reconcile −0.5 → `orderEdits 0.5`, `consumed = sold + orderEdits = 1.5`.
  - `(f)` Produce: input `consumption`/`preparation` −3 → `usedInMixes 3` on the input; output `production` +2 → `produced 2` on the mix.
  - `(g)` migrated rows by type: `migration` consumption −1 → `sold`; `migration` production −1 → `usedInMixes`; `migration` purchase +2 → `purchased`.
  - `(h)` waste −0.25 → `wasted 0.25`; stock-take adjustment −0.1 → `adjusted -0.1`.
  - `(i)` `closing === opening + purchased + produced + adjusted − consumed − usedInMixes − wasted` for every row, and equals Σ `quantity` of that ingredient's rows before `end`; a row after `end` is excluded from every figure.
  - `(j)` an inactive ingredient with in-window movement is listed with `isActive: false`; an inactive ingredient with all-zero figures is not listed; another outlet's rows never appear.
  - `(l)` a row with no `unitCost` is valued at `costsAt(end)`; `costMissing` is true when the closing cost is 0.

`reports.controller.test.js`:
  - `(k)` business day: `Restaurant` with `settings: { timezone: 'Asia/Kolkata', businessDayStart: '04:00' }`; a sale at `2026-09-02T01:30+05:30` appears in the report for `from=to=2026-09-01` and not in `2026-09-02`.
  - `(m)` 400 with `{ error }` for a missing date, `from > to`, and a 367-day range; 403 for another outlet (`assertRestaurantMatch`).

- [ ] **Step 2: Run them and confirm they fail.**

- [ ] **Step 3: Implement.**

`server/src/services/v2/reportWindow.js`:

```js
import Restaurant from '../../models/Restaurant.js';
import { dateRangeInTZ } from '../../utils/dateRange.js';
import { businessDayOffsetMinutes } from '../../utils/operatingHours.js';

export const MAX_REPORT_DAYS = 366;
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const bad = (message) => Object.assign(new Error(message), { status: 400 });

export function validateYmdRange(from, to) {
  if (!YMD.test(String(from || '')) || !YMD.test(String(to || ''))) throw bad('Pick a start and an end date');
  if (from > to) throw bad('The start date is after the end date');
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
  if (!Number.isFinite(days)) throw bad('Pick a start and an end date');
  if (days > MAX_REPORT_DAYS) throw bad('Pick a range of a year or less');
}

/** Same day boundary as P&L (D9): outlet timezone + business-day start. */
export async function reportWindow(restaurantId, from, to) {
  validateYmdRange(from, to);
  const restaurant = await Restaurant.findById(restaurantId).select('settings').lean();
  const timezone = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const offset = businessDayOffsetMinutes(restaurant);
  const { start } = dateRangeInTZ(from, timezone, undefined, offset);
  const { end } = dateRangeInTZ(to, timezone, undefined, offset);
  return { from, to, start, end, timezone };
}
```

`server/src/services/v2/stockReport.js`:

```js
import mongoose from 'mongoose';
import Ingredient from '../../models/v2/Ingredient.js';
import StockLog from '../../models/v2/StockLog.js';
import { costsAt } from './ingredientCost.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const BUCKETS = ['opening', 'purchased', 'produced', 'sold', 'orderEdits', 'usedInMixes', 'wasted', 'adjusted'];
const USAGE = new Set(['sold', 'orderEdits', 'usedInMixes', 'wasted']);

/** Survey gotchas 1–6, as one table (D8). */
export function bucketOf(type, referenceType, negative) {
  if (referenceType === 'opening_balance') return 'opening';
  if (referenceType === 'reconcile') return 'orderEdits';
  if (type === 'purchase') return 'purchased';
  if (type === 'production') return negative ? 'usedInMixes' : 'produced';
  if (type === 'consumption') return referenceType === 'preparation' ? 'usedInMixes' : 'sold';
  if (type === 'waste') return 'wasted';
  if (type === 'adjustment' && referenceType === 'order_cancel') return 'sold';
  return 'adjusted';
}

export async function buildStockReport(restaurantId, { start, end }) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const [groups, ingredients] = await Promise.all([
    StockLog.aggregate([
      { $match: { restaurantId: rid, createdAt: { $lt: end } } },
      { $group: {
        _id: {
          ingredientId: '$ingredientId',
          before: { $lt: ['$createdAt', start] },
          type: '$type',
          referenceType: '$referenceType',
          negative: { $lt: ['$quantity', 0] },
        },
        qty: { $sum: '$quantity' },
        valued: { $sum: { $cond: [{ $gt: ['$unitCost', null] }, { $multiply: ['$quantity', '$unitCost'] }, 0] } },
        unvaluedQty: { $sum: { $cond: [{ $gt: ['$unitCost', null] }, 0, '$quantity'] } },
      } },
    ]),
    Ingredient.find({ restaurantId: rid }).select('name unit kind location isActive').lean(),
  ]);

  const ids = ingredients.map((i) => String(i._id));
  const [costStart, costEnd] = await Promise.all([costsAt(rid, ids, start), costsAt(rid, ids, end)]);

  const acc = new Map(ids.map((id) => [id, Object.fromEntries(BUCKETS.map((b) => [b, { qty: 0, value: 0 }]))]));
  for (const g of groups) {
    const id = String(g._id.ingredientId);
    const a = acc.get(id);
    if (!a) continue;
    const bucket = g._id.before ? 'opening' : bucketOf(g._id.type, g._id.referenceType, g._id.negative);
    a[bucket].qty += g.qty;
    a[bucket].value += g.valued + g.unvaluedQty * (costEnd.get(id) || 0);
  }

  const rows = [];
  const totals = { opening: 0, purchased: 0, consumed: 0, usedInMixes: 0, wasted: 0, closing: 0 };
  for (const ing of ingredients) {
    const id = String(ing._id);
    const a = acc.get(id);
    const q = (b) => (USAGE.has(b) ? -a[b].qty : a[b].qty);
    const v = (b) => (USAGE.has(b) ? -a[b].value : a[b].value);
    const closing = BUCKETS.reduce((s, b) => s + a[b].qty, 0);
    const row = {
      ingredientId: id, name: ing.name, unit: ing.unit, kind: ing.kind, location: ing.location, isActive: ing.isActive !== false,
      opening: round3(q('opening')), purchased: round3(q('purchased')), produced: round3(q('produced')),
      sold: round3(q('sold')), orderEdits: round3(q('orderEdits')), consumed: round3(q('sold') + q('orderEdits')),
      usedInMixes: round3(q('usedInMixes')), wasted: round3(q('wasted')), adjusted: round3(q('adjusted')),
      closing: round3(closing),
      value: {
        opening: round2(q('opening') * (costStart.get(id) || 0)),
        purchased: round2(v('purchased')),
        consumed: round2(v('sold') + v('orderEdits')),
        usedInMixes: round2(v('usedInMixes')),
        wasted: round2(v('wasted')),
        closing: round2(closing * (costEnd.get(id) || 0)),
      },
      costMissing: (costEnd.get(id) || 0) === 0,
    };
    const moved = BUCKETS.some((b) => round3(a[b].qty) !== 0);
    if (!row.isActive && !moved) continue;
    rows.push(row);
    for (const k of Object.keys(totals)) totals[k] += row.value[k];
  }
  rows.sort((x, y) => x.name.localeCompare(y.name));
  for (const k of Object.keys(totals)) totals[k] = round2(totals[k]);
  return { rows, totals: { value: totals } };
}
```

Note on `(i)`: `closing` sums every bucket's *signed* `qty`, which is exactly Σ ledger rows before `end`; the displayed usage figures are only a sign flip of the same numbers, so the identity in `(i)` holds by construction and the test pins it.

`server/src/controllers/v2/reports.controller.js`:

```js
import { assertRestaurantMatch } from './stock.controller.js';
import { reportWindow } from '../../services/v2/reportWindow.js';
import { buildStockReport } from '../../services/v2/stockReport.js';

/** 400 for an operator's date input; anything else is a real error. */
export function handleReportError(err, res, next) {
  if (err?.status === 400) return res.status(400).json({ error: err.message });
  return next(err);
}

export async function stockReport(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const win = await reportWindow(restaurantId, req.query.from, req.query.to);
    const data = await buildStockReport(restaurantId, win);
    res.json({ from: win.from, to: win.to, timezone: win.timezone, ...data });
  } catch (err) { handleReportError(err, res, next); }
}
```

Check how `assertRestaurantMatch` signals a mismatch (thrown error with `status`?) and make the 403 path in `(m)` pass through `next`/the status it already uses — do not change `assertRestaurantMatch`.

Route (`stock.routes.js`, after the recipes block):

```js
import * as reports from '../../controllers/v2/reports.controller.js';
// Reports are read-only and ship with the v2 screens — the base guards only.
router.get('/reports/stock', ...guards, reports.stockReport);
```

- [ ] **Step 4: Run them and confirm they pass.**
- [ ] **Step 5: Mutation check.** In `bucketOf`, move the `opening_balance` line below the `purchase` line; confirm `(b)` goes red; revert.
- [ ] **Step 6: Commit**

```bash
git add server/src/services/v2/reportWindow.js server/src/services/v2/stockReport.js server/src/services/v2/stockReport.test.js server/src/controllers/v2/reports.controller.js server/src/controllers/v2/reports.controller.test.js server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory-v2): stock report from the v2 ledger, with value on shelf at both ends"
```

---

### Task 8: Variance report

**Files:**
- Create: `server/src/services/v2/varianceReport.js`
- Modify: `server/src/controllers/v2/reports.controller.js` (add `varianceReport`)
- Modify: `server/src/routes/v2/stock.routes.js`
- Test: `server/src/services/v2/varianceReport.test.js`, `server/src/controllers/v2/reports.controller.test.js` (add cases)

**Interfaces:**
- Consumes: `DailyStockV2` (`server/src/models/v2/DailyStock.js`: `date`, `status`, `entries[{ ingredientId, opening, purchases, theoretical, counted, band }]`); `parseRegisterDate` from `controllers/v2/register.controller.js`; `bandFor` from `services/v2/variance.js`; `costsAt` (Task 3); `validateYmdRange` (Task 7).
- Produces:
  - `buildVarianceReport(restaurantId, { from, to }) → Promise<{ registers: number, rows, totals }>`; row `{ ingredientId, name, unit, days, theoretical, actualUsage, variance, variancePercent, band, varianceValue, amberDays, redDays }`; `totals: { varianceValue, red, amber, green }`.
  - Route `GET …/inventory/v2/reports/variance?from&to` → `{ from, to, registers, rows, totals }`.

- [ ] **Step 1: Write the failing tests.** Create `DailyStockV2` documents directly (no stock moves, so no invariant needed; create the ingredients with `Ingredient.create`, cost via a stamped purchase or `cost`).
  - `(a)` two submitted days for rice: `{ opening 10, purchases 5, theoretical 4, counted 10.8 }` (actual 4.2) and `{ opening 10.8, purchases 0, theoretical 4, counted 6.6 }` (actual 4.2) → `theoretical 8`, `actualUsage 8.4`, `variance 0.4`, `variancePercent 5`, `band 'red'`, `days 2`, `varianceValue = 0.4 × cost`.
  - `(b)` an uncounted entry (`counted: null`) is skipped and does not add to `days`.
  - `(c)` a `draft` or `missed` register is ignored; dates outside `[from, to]` are ignored (inclusive both ends).
  - `(d)` `theoretical 0` and `actualUsage 0.2` → `variancePercent null`, `band 'red'` (per `bandFor`); both 0 → `band 'green'`.
  - `(e)` `amberDays`/`redDays` count the stored per-day `band`.
  - `(f)` rows sort red → amber → green, then by `|varianceValue|` descending.
  - `(g)` another outlet's registers never appear.
  - Controller: 400 on a bad range; the response carries `registers` (count of submitted registers in range).

- [ ] **Step 2: Run them and confirm they fail.**

- [ ] **Step 3: Implement.**

```js
import mongoose from 'mongoose';
import DailyStock from '../../models/v2/DailyStock.js';
import Ingredient from '../../models/v2/Ingredient.js';
import { parseRegisterDate } from '../../controllers/v2/register.controller.js';
import { bandFor } from './variance.js';
import { costsAt } from './ingredientCost.js';
import { validateYmdRange } from './reportWindow.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const BAND_ORDER = { red: 0, amber: 1, green: 2 };

/** Theoretical vs actual over submitted registers (spec §4.1), banded 3 / 5. */
export async function buildVarianceReport(restaurantId, { from, to }) {
  validateYmdRange(from, to);
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const regs = await DailyStock.find({
    restaurantId: rid, status: 'submitted',
    date: { $gte: parseRegisterDate(from), $lte: parseRegisterDate(to) },
  }).select('entries').lean();

  const acc = new Map();
  for (const reg of regs) {
    for (const e of reg.entries || []) {
      if (e.counted === null || e.counted === undefined || !Number.isFinite(Number(e.counted))) continue;
      const id = String(e.ingredientId);
      const a = acc.get(id) || { days: 0, theoretical: 0, actualUsage: 0, amberDays: 0, redDays: 0 };
      a.days += 1;
      a.theoretical += Number(e.theoretical) || 0;
      a.actualUsage += (Number(e.opening) || 0) + (Number(e.purchases) || 0) - Number(e.counted);
      if (e.band === 'amber') a.amberDays += 1;
      if (e.band === 'red') a.redDays += 1;
      acc.set(id, a);
    }
  }
  const ids = [...acc.keys()];
  const endOfRange = new Date(parseRegisterDate(to).getTime() + 86_400_000);
  const [ings, cost] = await Promise.all([
    Ingredient.find({ restaurantId: rid, _id: { $in: ids } }).select('name unit').lean(),
    costsAt(rid, ids, endOfRange),
  ]);
  const byId = new Map(ings.map((i) => [String(i._id), i]));

  const totals = { varianceValue: 0, red: 0, amber: 0, green: 0 };
  const rows = [];
  for (const [id, a] of acc) {
    const theoretical = round3(a.theoretical);
    const actualUsage = round3(a.actualUsage);
    const variance = round3(actualUsage - theoretical);
    const variancePercent = theoretical === 0 ? null : round3((variance / theoretical) * 100);
    const band = bandFor(variancePercent, variance);
    const varianceValue = round2(variance * (cost.get(id) || 0));
    const ing = byId.get(id);
    rows.push({ ingredientId: id, name: ing?.name || 'Deleted ingredient', unit: ing?.unit || '', days: a.days,
      theoretical, actualUsage, variance, variancePercent, band, varianceValue, amberDays: a.amberDays, redDays: a.redDays });
    totals.varianceValue += varianceValue;
    totals[band] += 1;
  }
  rows.sort((x, y) => (BAND_ORDER[x.band] - BAND_ORDER[y.band]) || (Math.abs(y.varianceValue) - Math.abs(x.varianceValue)));
  totals.varianceValue = round2(totals.varianceValue);
  return { registers: regs.length, rows, totals };
}
```

If importing `parseRegisterDate` from the controller creates an import cycle or pulls heavy deps, move `parseRegisterDate` into `services/v2/registerDate.js`, re-export it from `register.controller.js`, and import from the new file (no behaviour change).

Controller + route:

```js
export async function varianceReport(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { from, to } = req.query;
    const data = await buildVarianceReport(restaurantId, { from, to });
    res.json({ from, to, ...data });
  } catch (err) { handleReportError(err, res, next); }
}
// stock.routes.js
router.get('/reports/variance', ...guards, reports.varianceReport);
```

- [ ] **Step 4: Run them and confirm they pass.**
- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/varianceReport.js server/src/services/v2/varianceReport.test.js server/src/controllers/v2/reports.controller.js server/src/controllers/v2/reports.controller.test.js server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory-v2): variance report — theoretical vs actual over submitted registers, banded 3/5"
```

---

### Task 9: Waste-by-reason report

**Files:**
- Create: `server/src/services/v2/wasteReport.js`
- Modify: `server/src/controllers/v2/reports.controller.js`, `server/src/routes/v2/stock.routes.js`
- Test: `server/src/services/v2/wasteReport.test.js`, `server/src/controllers/v2/reports.controller.test.js` (add cases)

**Interfaces:**
- Consumes: `parseWasteReason`, `WASTE_REASONS` (Task 1); `costsAt` (Task 3); `reportWindow` (Task 7).
- Produces:
  - `NOT_RECORDED = 'not_recorded'`.
  - `buildWasteReport(restaurantId, { start, end }) → Promise<{ byReason: [{ reason, entries, value }], rows: [{ ingredientId, name, unit, reason, quantity, value, entries }], totals: { value, entries } }>` — `byReason` in `WASTE_REASONS` order then `not_recorded`, only reasons with entries; `rows` sorted by `value` descending.
  - Route `GET …/inventory/v2/reports/waste?from&to` → `{ from, to, timezone, ...data }`.

- [ ] **Step 1: Write the failing tests** (seed with `applyStockChange` + `reason`; place rows in time with the `createdAt` update trick from Task 7):
  - `(a)` two spoilage rows (−1 @60, −0.5 @60) on milk and one breakage row on a jar → `byReason` `[{ spoilage, entries 2, value 90 }, { breakage, … }]`; `rows` has one milk/spoilage row with `quantity 1.5`.
  - `(b)` a waste row with no `reason` but note `'expired — past date'` → counted as `expired`.
  - `(c)` a waste row with no `reason` and note `'burnt'` → `not_recorded`.
  - `(d)` a row with no `unitCost` is valued at `costsAt(end)`.
  - `(e)` non-waste rows and rows outside the window are excluded; another outlet's rows never appear.
  - Controller: 400 on a bad range.

- [ ] **Step 2: Run them and confirm they fail.**

- [ ] **Step 3: Implement.**

```js
import mongoose from 'mongoose';
import Ingredient from '../../models/v2/Ingredient.js';
import StockLog from '../../models/v2/StockLog.js';
import { WASTE_REASONS, parseWasteReason } from './wasteReason.js';
import { costsAt } from './ingredientCost.js';

export const NOT_RECORDED = 'not_recorded';
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

export async function buildWasteReport(restaurantId, { start, end }) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const logs = await StockLog.find({ restaurantId: rid, type: 'waste', createdAt: { $gte: start, $lt: end } })
    .select('ingredientId quantity unitCost reason note').lean();
  const ids = [...new Set(logs.map((l) => String(l.ingredientId)))];
  const [ings, fallback] = await Promise.all([
    Ingredient.find({ restaurantId: rid, _id: { $in: ids } }).select('name unit').lean(),
    costsAt(rid, ids, end),
  ]);
  const byId = new Map(ings.map((i) => [String(i._id), i]));

  const reasons = new Map();
  const cells = new Map();
  for (const l of logs) {
    const id = String(l.ingredientId);
    const reason = l.reason || parseWasteReason(l.note) || NOT_RECORDED;
    const qty = -(Number(l.quantity) || 0);
    const price = l.unitCost !== undefined && l.unitCost !== null ? Number(l.unitCost) : (fallback.get(id) || 0);
    const value = qty * price;
    const r = reasons.get(reason) || { reason, entries: 0, value: 0 };
    r.entries += 1; r.value += value; reasons.set(reason, r);
    const key = `${id}|${reason}`;
    const c = cells.get(key) || { ingredientId: id, name: byId.get(id)?.name || 'Deleted ingredient', unit: byId.get(id)?.unit || '', reason, quantity: 0, value: 0, entries: 0 };
    c.quantity += qty; c.value += value; c.entries += 1; cells.set(key, c);
  }
  const order = [...WASTE_REASONS, NOT_RECORDED];
  const byReason = order.filter((r) => reasons.has(r)).map((r) => ({ ...reasons.get(r), value: round2(reasons.get(r).value) }));
  const rows = [...cells.values()].map((c) => ({ ...c, quantity: round3(c.quantity), value: round2(c.value) }))
    .sort((a, b) => b.value - a.value);
  return {
    byReason,
    rows,
    totals: { value: round2(byReason.reduce((s, r) => s + r.value, 0)), entries: logs.length },
  };
}
```

Controller `wasteReport` mirrors `stockReport` (window → `buildWasteReport`). Route `router.get('/reports/waste', ...guards, reports.wasteReport);`.

- [ ] **Step 4: Run them and confirm they pass.**
- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/wasteReport.js server/src/services/v2/wasteReport.test.js server/src/controllers/v2/reports.controller.js server/src/controllers/v2/reports.controller.test.js server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory-v2): waste by reason, reading old notes where the reason field is missing"
```

---

### Task 10: Credit POs read both purchase-order collections

**Files:**
- Create: `server/src/services/creditPOs.service.js`
- Modify: `server/src/services/masterRegister.service.js` (~:83 query), `server/src/controllers/shift.controller.js` (~:323 query)
- Test: `server/src/services/creditPOs.service.test.js`; keep `server/src/services/masterRegister.service.test.js` green

**Interfaces:**
- Consumes: legacy `PurchaseOrder` (`models/PurchaseOrder.js`), `PurchaseOrderV2` (`models/v2/PurchaseOrder.js`: `paymentStatus`, `receivedAt`, `totalAmount`, `supplierId`, `status`, `legacyId`).
- Produces: `findCreditPOs(restaurantId, { from: Date, to: Date, toInclusive?: boolean, receivedOnly?: boolean }) → Promise<Array<{ _id, supplierId: { name } | null, totalAmount, receivedAt }>>` sorted by `receivedAt` — the same lean shape both callers already consume.

- [ ] **Step 1: Write the failing tests** (node:test, MongoMemoryServer; create a `Supplier`):
  - `(a)` a legacy unpaid received PO in range is returned with `supplierId.name` populated.
  - `(b)` a v2 unpaid PO with `receivedAt` in range is returned.
  - `(c)` a legacy partial PO and the v2 PO that migration copied from it (`legacyId` = legacy `_id`) → returned **once** (the v2 one).
  - `(d)` paid POs (either collection) are excluded; `receivedAt` outside range excluded; another outlet excluded.
  - `(e)` `receivedOnly: true` keeps legacy `status: 'received'` only and v2 `status ∈ {received, partial}`; without it, legacy has no status filter (unchanged master-register behaviour).
  - `(f)` `toInclusive: true` includes `receivedAt === to`; default excludes it.

- [ ] **Step 2: Run them and confirm they fail.**

- [ ] **Step 3: Implement.**

```js
import PurchaseOrder from '../models/PurchaseOrder.js';
import PurchaseOrderV2 from '../models/v2/PurchaseOrder.js';

/**
 * Received-but-unpaid purchase orders across both models (D10). A cutover
 * month holds both, and migration copied each open legacy PO into v2, so a
 * legacy PO that has a v2 twin is dropped in favour of the twin.
 */
export async function findCreditPOs(restaurantId, { from, to, toInclusive = false, receivedOnly = false }) {
  const receivedAt = { $gte: from, [toInclusive ? '$lte' : '$lt']: to };
  const [legacy, v2] = await Promise.all([
    PurchaseOrder.find({ restaurantId, paymentStatus: 'unpaid', receivedAt, ...(receivedOnly ? { status: 'received' } : {}) })
      .select('supplierId totalAmount receivedAt').populate('supplierId', 'name').lean(),
    PurchaseOrderV2.find({ restaurantId, paymentStatus: 'unpaid', receivedAt,
      status: receivedOnly ? { $in: ['received', 'partial'] } : { $ne: 'cancelled' } })
      .select('supplierId totalAmount receivedAt legacyId').populate('supplierId', 'name').lean(),
  ]);
  const twinned = new Set(v2.filter((p) => p.legacyId).map((p) => String(p.legacyId)));
  return [...legacy.filter((p) => !twinned.has(String(p._id))), ...v2]
    .sort((a, b) => new Date(a.receivedAt) - new Date(b.receivedAt));
}
```

`masterRegister.service.js` — replace the `PurchaseOrder.find({...}).select(...).populate(...).lean()` element of the `Promise.all` with `findCreditPOs(restaurantId, { from: start, to: end })`. `shift.controller.js` — replace its element with `findCreditPOs(rid, { from, to, toInclusive: true, receivedOnly: true })`. Remove each file's `PurchaseOrder` import only if nothing else in the file uses it.

- [ ] **Step 4: Run them and confirm they pass**, plus `cd server && node --test src/services/masterRegister.service.test.js src/controllers/shift.controller.test.js src/controllers/masterRegister.controller.test.js`.
- [ ] **Step 5: Commit**

```bash
git add server/src/services/creditPOs.service.js server/src/services/creditPOs.service.test.js server/src/services/masterRegister.service.js server/src/controllers/shift.controller.js
git commit -m "fix(inventory-v2): credit POs on the master register and drawer include v2 orders, counted once"
```

---

### Task 11: Reports screen and the Stock report tab

**Files:**
- Create: `client/src/api/reportsV2.js`
- Create: `client/src/pages/owner/inventory/v2/reports/range.js`
- Create: `client/src/pages/owner/inventory/v2/reports/csv.js`
- Create: `client/src/pages/owner/inventory/v2/reports/ReportsV2.jsx`
- Create: `client/src/pages/owner/inventory/v2/reports/StockReportTab.jsx`
- Modify: `client/src/App.jsx` (lazy import near :93-96; the `inventory/reports` route at :284 — `v2` prop only)
- Test: `client/src/pages/owner/inventory/v2/reports/__tests__/range.test.js`, `.../__tests__/csv.test.js`, `.../__tests__/ReportsV2.test.jsx`

**Interfaces:**
- Consumes: `GET …/inventory/v2/reports/stock` (Task 7) response `{ from, to, timezone, rows, totals }`; `fmt` from `client/src/pages/owner/inventory/v2/format.js`; `useRestaurant()` from `client/src/context/RestaurantContext.jsx`.
- Produces:
  - `stockReport(rid, from, to)`, `varianceReport(rid, from, to)`, `wasteReport(rid, from, to)` in `api/reportsV2.js`.
  - `PRESETS = ['today', 'yesterday', 'this_week', 'this_month', 'last_month']`; `presetRange(key, today: Date) → { from, to }` (local-date `YYYY-MM-DD`; week starts Monday); `ymdLocal(date) → 'YYYY-MM-DD'`.
  - `toCsv(headers: string[], rows: any[][]) → string` (quotes fields containing `,` `"` or newline; doubles `"`; prefixes `'` to a text cell starting with `=`, `+`, `-`, `@`; numbers are written as numbers).
  - `ReportsV2` default export; props none. Renders tabs `Stock report` · `Variance` · `Waste`, the range bar, and the active tab with `{ rid, from, to }` props. Variance/Waste tabs are placeholders rendered by Task 12 — in this task render `null` for them and keep the tab buttons.

- [ ] **Step 1: Write the failing tests.**

`range.test.js`:

```js
import { describe, it, expect } from 'vitest';
import { presetRange, ymdLocal } from '../range.js';

const today = new Date(2026, 8, 25); // Fri 25 Sep 2026, local
describe('presetRange', () => {
  it('today / yesterday', () => {
    expect(presetRange('today', today)).toEqual({ from: '2026-09-25', to: '2026-09-25' });
    expect(presetRange('yesterday', today)).toEqual({ from: '2026-09-24', to: '2026-09-24' });
  });
  it('this week starts Monday', () => {
    expect(presetRange('this_week', today)).toEqual({ from: '2026-09-21', to: '2026-09-25' });
  });
  it('this month and last month', () => {
    expect(presetRange('this_month', today)).toEqual({ from: '2026-09-01', to: '2026-09-25' });
    expect(presetRange('last_month', new Date(2026, 0, 15))).toEqual({ from: '2025-12-01', to: '2025-12-31' });
  });
  it('ymdLocal pads', () => { expect(ymdLocal(new Date(2026, 0, 5))).toBe('2026-01-05'); });
});
```

`csv.test.js`: quoting (`'a,b'` → `"a,b"`, `'say "hi"'` → `"say ""hi"""`), formula guard (`'=SUM(A1)'` → `'=SUM(A1)` quoted as needed), numbers unquoted, rows joined by `\n`.

`ReportsV2.test.jsx` (mock `axiosInstance.js` get and `RestaurantContext.jsx` → `{ _id: 'rest-1', flags: { inventoryV2: true } }`):
  - `(a)` on mount calls `GET /restaurants/rest-1/inventory/v2/reports/stock` with `params: { from: <1st of this month>, to: <today> }` (compute with `presetRange('this_month', new Date())`).
  - `(b)` renders the tabs `Stock report`, `Variance`, `Waste` and column headers `Opening`, `Purchased`, `Produced`, `Consumed`, `Used in mixes`, `Wasted`, `Adjusted`, `Closing`.
  - `(c)` a row shows its figures with `fmt` and a `Consumed` cell whose `title` reads `Sold 1 · order edits 0.5`.
  - `(d)` a row with `costMissing: true` shows the text `Cost not set`.
  - `(e)` choosing the `Yesterday` preset refetches with that range; typing a custom `From` later than `To` shows `The start date is after the end date` and does not fetch.
  - `(f)` a server `{ error }` shows in `role="alert"`; an empty `rows` shows `Nothing moved in this range.`
  - `(g)` `Download CSV` builds the file via `toCsv` with headers `Ingredient, Unit, Opening, Purchased, Produced, Sold, Order edits, Consumed, Used in mixes, Wasted, Adjusted, Closing, Opening value, Purchased value, Consumed value, Wasted value, Closing value` (spy on `URL.createObjectURL` / stub it; assert the Blob text's first line).
  - `(h)` no emoji in rendered output (copy the assertion from `allStockV2.test.jsx`).

- [ ] **Step 2: Run them and confirm they fail** (`cd client && npx vitest run src/pages/owner/inventory/v2/reports`).

- [ ] **Step 3: Implement.**

`client/src/api/reportsV2.js`:

```js
import axios from './axiosInstance.js';

const base = (rid) => `/restaurants/${rid}/inventory/v2/reports`;

export const stockReport = (rid, from, to) => axios.get(`${base(rid)}/stock`, { params: { from, to } });
export const varianceReport = (rid, from, to) => axios.get(`${base(rid)}/variance`, { params: { from, to } });
export const wasteReport = (rid, from, to) => axios.get(`${base(rid)}/waste`, { params: { from, to } });
```

`range.js`:

```js
export const PRESETS = ['today', 'yesterday', 'this_week', 'this_month', 'last_month'];
export const PRESET_LABEL = { today: 'Today', yesterday: 'Yesterday', this_week: 'This week', this_month: 'This month', last_month: 'Last month' };

const pad = (n) => String(n).padStart(2, '0');
export const ymdLocal = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function presetRange(key, today = new Date()) {
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const day = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  switch (key) {
    case 'yesterday': { const y = day(t, -1); return { from: ymdLocal(y), to: ymdLocal(y) }; }
    case 'this_week': { const back = (t.getDay() + 6) % 7; return { from: ymdLocal(day(t, -back)), to: ymdLocal(t) }; }
    case 'this_month': return { from: ymdLocal(new Date(t.getFullYear(), t.getMonth(), 1)), to: ymdLocal(t) };
    case 'last_month': return {
      from: ymdLocal(new Date(t.getFullYear(), t.getMonth() - 1, 1)),
      to: ymdLocal(new Date(t.getFullYear(), t.getMonth(), 0)),
    };
    default: return { from: ymdLocal(t), to: ymdLocal(t) };
  }
}
```

`csv.js`:

```js
const FORMULA = /^[=+\-@]/;
function cell(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  let s = String(v ?? '');
  if (FORMULA.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function toCsv(headers, rows) {
  return [headers, ...rows].map((r) => r.map(cell).join(',')).join('\n');
}
export function downloadCsv(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}
```

`ReportsV2.jsx` — page shell. State: `tab` (`'stock' | 'variance' | 'waste'`, default `'stock'`), `preset` (default `'this_month'`), `range` (`presetRange('this_month')`), `rangeError`. Range bar: one button per preset (`PRESET_LABEL`), then two `<input type="date">` labelled `From` and `To`; on a custom change, validate `from <= to` (set `rangeError` = `The start date is after the end date` and keep the last good range) and clear `preset`. Reads `rid` from `useRestaurant()` (`restaurant._id`, following `AllStockV2.jsx`). Renders `<StockReportTab rid from to />` for `'stock'`; `null` for the other two in this task. Page heading `Reports`. Follow `AllStockV2.jsx` for layout classes and heading style; desk-first table but the page must not scroll horizontally on a phone — wrap the table in `overflow-x-auto`.

`StockReportTab.jsx` — fetch `stockReport(rid, from, to)` on `[rid, from, to]` with the `load()` try/catch pattern from `AllStockV2.jsx` (`loading`, `error` from `err?.response?.data?.error`, fallback `Could not load the stock report.`). Table: `Ingredient` (name, then unit in muted text, then `Cost not set` tag when `costMissing`, `(inactive)` when `!isActive`), `Opening`, `Purchased`, `Produced`, `Consumed` (with `title={`Sold ${fmt(r.sold)} · order edits ${fmt(r.orderEdits)}`}`), `Used in mixes`, `Wasted`, `Adjusted`, `Closing`, `Closing value` (₹, 2 dp via `toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })`). Above the table, four figures from `totals.value`: `Opening value`, `Purchased`, `Consumed`, `Closing value`. Empty: `Nothing moved in this range.` Button `Download CSV` → `downloadCsv(`stock-report-${from}-to-${to}.csv`, toCsv(HEADERS, rows.map(...)))` with the header list from test `(g)`.

`App.jsx`:

```jsx
const ReportsV2 = lazy(() => import('./pages/owner/inventory/v2/reports/ReportsV2.jsx'));
// :284 — the v2 prop only; legacy stays InventoryReports
<Route path="inventory/reports" element={<InventoryV2Gate v2={<div className="inv-fade"><ReportsV2 /></div>} legacy={<div className="inv-fade"><InventoryReports /></div>} />} />
```

- [ ] **Step 4: Run them and confirm they pass**, plus `cd client && npx vitest run src/pages/owner/inventory/v2 src/components/inventory src/api/__tests__/recipesV2.test.js`.
- [ ] **Step 5: Commit**

```bash
git add client/src/api/reportsV2.js client/src/pages/owner/inventory/v2/reports client/src/App.jsx
git commit -m "feat(inventory-v2): Reports screen with the v2 stock report, date range and CSV"
```

---

### Task 12: Variance and Waste tabs

**Files:**
- Create: `client/src/pages/owner/inventory/v2/reports/VarianceTab.jsx`
- Create: `client/src/pages/owner/inventory/v2/reports/WasteTab.jsx`
- Create: `client/src/pages/owner/inventory/v2/wasteReasons.js`
- Modify: `client/src/pages/owner/inventory/v2/LogWasteSheet.jsx` (import `REASONS` from `wasteReasons.js` instead of declaring it)
- Modify: `client/src/pages/owner/inventory/v2/reports/ReportsV2.jsx` (render the two tabs)
- Test: `client/src/pages/owner/inventory/v2/reports/__tests__/VarianceTab.test.jsx`, `.../__tests__/WasteTab.test.jsx`; existing LogWasteSheet tests stay green

**Interfaces:**
- Consumes: `varianceReport`, `wasteReport` (Task 11 api); responses from Tasks 8 and 9.
- Produces: `REASONS: Array<[value, label]>` (moved verbatim from `LogWasteSheet.jsx`), `reasonLabel(value) → string` (`not_recorded` → `Reason not recorded`) in `v2/wasteReasons.js`; `VarianceTab({ rid, from, to })`, `WasteTab({ rid, from, to })`.

- [ ] **Step 1: Write the failing tests.**

`VarianceTab.test.jsx`:
  - `(a)` fetches `…/reports/variance` with the range; rows show `Should have used`, `Actually used`, `Variance`, `%`, `₹`, `Days counted` columns.
  - `(b)` band chips read `Normal` (green), `Investigate` (amber), `Problem` (red) — text, not colour alone; `variancePercent: null` shows `—` in the `%` cell.
  - `(c)` summary line from `totals`: `2 problems · 1 to investigate · 5 normal`, and the total ₹ variance.
  - `(d)` `registers: 0` shows `No daily registers were submitted in this range.`; when `useRestaurant()` returns `flags.dailyRegisterV2 !== true` it shows `The daily register is off for this outlet, so there are no counts to compare.` and does not fetch.
  - `(e)` error → `role="alert"`.

`WasteTab.test.jsx`:
  - `(a)` fetches `…/reports/waste`; `byReason` renders one card per reason with its label (`Spoilage`, …, `Reason not recorded`), entries and ₹.
  - `(b)` tapping a reason card filters the table to that reason; tapping it again clears the filter.
  - `(c)` empty `rows` → `No waste logged in this range.`
  - `(d)` error → `role="alert"`.

- [ ] **Step 2: Run them and confirm they fail.**

- [ ] **Step 3: Implement.** Both tabs follow `StockReportTab.jsx`'s fetch/loading/error pattern. `wasteReasons.js`:

```js
/**
 * Log waste reasons — same values and order as WASTE_REASONS in
 * server/src/services/v2/wasteReason.js.
 */
export const REASONS = [
  ['spoilage', 'Spoilage'],
  ['cooking_error', 'Cooking Error'],
  ['over_portion', 'Over Portion'],
  ['breakage', 'Breakage'],
  ['expired', 'Expired'],
  ['other', 'Other'],
];
const LABEL = Object.fromEntries(REASONS);
export const reasonLabel = (v) => (v === 'not_recorded' ? 'Reason not recorded' : LABEL[v] || v);
```

Move the doc comment above `REASONS` in `LogWasteSheet.jsx` to the new file and update its cross-reference to point at `server/src/services/v2/wasteReason.js`.

Band chip labels and classes: `green → 'Normal'`, `amber → 'Investigate'`, `red → 'Problem'`, using the same colour tokens the v2 register row uses for bands (read `RegisterRow.jsx` and reuse its classes).

- [ ] **Step 4: Run them and confirm they pass**, plus the full v2 client suite (Task 11 Step 4 command).
- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/inventory/v2/reports client/src/pages/owner/inventory/v2/wasteReasons.js client/src/pages/owner/inventory/v2/LogWasteSheet.jsx
git commit -m "feat(inventory-v2): variance and waste tabs on Reports"
```

---

### Task 13: Whole-slice verification, cutover checklist and handoff

**Files:**
- Create: `docs/superpowers/handoffs/inventory-redesign-ledgers/slice-7-reports--progress.md`
- Modify: `docs/superpowers/handoffs/2026-09-24-inventory-redesign-handoff.md` (§2 table Slice 7 row; §3.5; §5 test commands if new globs are needed)

- [ ] **Step 1: Run every suite this slice touches, in full, without `head`/`tail`:**

```bash
cd server && node --test $(grep -rl "from 'node:test'" src/services/v2 src/controllers/v2 src/models/v2 src/middleware/requirePurchasingV2.test.js src/controllers/expenses.v2stock.test.js src/scripts/migrate-inventory-v2.purchasing.test.js src/scripts/backfill-waste-reason-v2.test.js src/services/pnl.service.test.js src/services/dishCostMap.test.js src/services/creditPOs.service.test.js src/services/masterRegister.service.test.js src/utils/internalPunch.test.js src/controllers/analytics.dishCost.v2.test.js --include='*.test.js')
cd client && npx vitest run src/pages/owner/inventory/v2 src/components/inventory src/api/__tests__/recipesV2.test.js src/pages/owner/expenses src/pages/owner/cash-register
```

Expected: 0 failures. Known flake: `register.controller.test.js` `submitRegister` under parallel `node --test` — if it alone fails, re-run that file alone and record both runs.

- [ ] **Step 2: Do not touch any database.** Write the owner's manual walk into the progress note as an unchecked checklist (Sip & Kush on `restrobomb_test`, id `69a9a9afd8c7faa0e4f76bf3`, never a live store):
  1. Run `backfill-waste-reason-v2.js` dry-run with the dev `MONGODB_URI` passed explicitly (the script does not support `USE_DEV_DB` and would otherwise hit PROD); read `matched`/`unparsed`; re-run with `--apply`.
  2. Open **Reports → Stock report** for this month. Pick one ingredient and check Opening + Purchased + Produced + Adjusted − Consumed − Used in mixes − Wasted = Closing, and Closing equals All stock for "Today".
  3. Log waste with a reason; the Waste tab shows it under that reason.
  4. Submit a daily register with one line off by > 5 %; the Variance tab shows it as `Problem`.
  5. Set an onion `yieldPercent` to 85; the dish using it shows a higher cost on Analytics → profitability.
  6. Open the P&L for this month; `recipeCogs.theoretical` is non-null.
  7. Receive a PO on credit; the master register and drawer list it once.

- [ ] **Step 3: Write the progress note**: task-by-task commits, review findings and dispositions, mutation checks run, test counts, and the **cutover checklist** (not built here, must be handled before or at cutover):
  - Brain Python still reads legacy: `expected_stock.py`, `par_suggester.py` (writes legacy `suggestedMinimumStock`; v2 uses `suggestedPar`), `inventory_alerts.py`, `pulse.py`, `menu_doctor.py:87` (`Recipe.calculatedCost`).
  - Crons: `notificationCron.service.js:9,32` (low stock / expiring) and the 22:30 "register pending" WhatsApp (`cron.service.js:1153-1177`) read legacy — the latter **will nag v2 outlets**.
  - Unguarded legacy writes: `brain.internal.controller.js:309, 333, 357`.
  - `digest.service.js:80-84` low-stock lines still read legacy `Ingredient.currentStock`.
  - R7 analytics purchase suggestions, R9 `inventory.csv` data export, R10 unified inventory payload → Slice 8.
  - Variant-aware dish margins (D7) and per-day variance valuation (D11) are follow-ups.

- [ ] **Step 4: Update the handoff.** §2: Slice 7 → `Built — manual dev-DB walk pending`. §3.5: replace the Reports bullet with what was built, the decisions D1–D11 in one line each, and the cutover checklist above. §5: add the new server test globs to the server command.

- [ ] **Step 5: Commit**

```bash
git add docs/superpowers/handoffs
git commit -m "docs(inventory-v2): slice 7 progress note, cutover checklist for reports"
```

---

## Self-review (done while writing)

- **Spec §4.1 variance with bands:** Task 8 reuses `bandFor`/`AMBER_AT`/`RED_AT`; client labels in Task 12. **§4.4 yield % in costing:** Task 3 (`toUsableCost`), consumed by dish cost (Task 4), COGS (Task 6). Report *values* use raw cost (value on shelf is raw stock at raw price) — yield applies to cost of what is *used*, not to what sits on the shelf.
- **§5 Reports screen** (stock report, variance, value on shelf): Tasks 11–12; value on shelf at both ends of any range is the Stock report's Opening/Closing value (R3).
- **Survey R1–R6, R8** each map to a task: R1 T7/T11, R2 T8/T12, R3 T7, R4 T6, R5 T3–T5, R6 T1/T2/T9/T12, R8 T10. R7/R9/R10 and Brain/crons: T13 checklist.
- **Gotchas 1–6:** D8 table in `bucketOf` and Task 7 tests `(b)`–`(h)`; gotcha 5 (voids) `(c)`; gotcha 6 (PO receipts are `purchase`) covered by `purchased`.
- **Types:** `unitCost` (raw per stock unit) is defined in Task 1 and read in Tasks 3, 6, 7, 9. `usableCost` (with yield) exists only in the cost book. `costsAt` returns raw cost. `reportWindow` returns `{start, end}` consumed by Tasks 7 and 9; Task 8 takes `{from, to}` because registers are day-keyed (D9).
- **Out of scope, stated:** Brain Python, crons, data export, unified payload, analytics purchase suggestions, variant-aware margins.
