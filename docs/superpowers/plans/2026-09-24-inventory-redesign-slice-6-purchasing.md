# Inventory Redesign — Slice 6: Purchasing & Vendors (Part B) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A v2 outlet can be told what to order, draft one PO per supplier, send it, and receive it line by line — with every unit of stock going through the ledger and every price change recorded — so 9 Teas and K-Town can cut over to inventory v2.

**Architecture:** A new `purchaseorders_v2` collection whose lines point at `ingredients_v2`. A pure reorder function (`suggestQuantity`) plus a DB wrapper that groups suggestions by `Ingredient.supplierId`. Receiving calls `applyStockChange` once per receipt with `referenceType: 'purchase_order'` and appends `costHistory` only on a changed price. Everything mounts on the existing v2 router behind a new dark flag `flags.purchasingV2`, on top of `inventoryV2`. Expense stock lines, which 409 today on v2, route through the same ledger.

**Tech Stack:** Node 20 ESM, Express, Mongoose, `node:test` + `mongodb-memory-server` (server). React + Vite + Tailwind, Vitest + Testing Library (client).

**Spec:** `docs/superpowers/specs/2026-08-11-rule-conditions-and-purchasing-design.md` §4, §5, §7, §8, §9 (Part B). Parent spec: `docs/superpowers/specs/2026-08-06-inventory-redesign-design.md`. Handoff: `docs/superpowers/handoffs/2026-09-24-inventory-redesign-handoff.md`.

**Slice numbering:** This is **Slice 6**. The owner confirmed the order Purchasing → Reports → Retire on 2026-08-18, and re-confirmed it on 2026-09-24. GitHub issue #58 is labelled "Slice 7" and #55 (Reports) "Slice 6". The issue titles are wrong, not this plan.

## Decisions taken in this plan (read before building)

| # | Decision | Why |
|---|---|---|
| D1 | Spec §9 #2–#5 are **confirmed** (2026-09-24): nothing auto-sent, no standing orders, conditions are order type + variant only, no invoice photo. | The user confirmed all four when this plan was commissioned. Task 1 records that in the spec. |
| D2 | **Sending defaults to a share link** (`wa.me` / `mailto:`). The server only sends WhatsApp itself when `META_WA_PO_TEMPLATE` is set. | `sendWhatsApp()` (free-form text) works only inside Meta's 24-hour customer-service window (`server/src/services/whatsapp.service.js:31-35`). A supplier who has never messaged the business number is outside that window, so a free-form send fails. Business-initiated messages need a pre-approved template. The owner's own phone has no such restriction. |
| D3 | A PO is marked `sent` **only** after a confirmed send: a template send that returned `ok`, or the owner tapping "Yes, it went" after the share sheet. | Spec §10 risk: "a PO is never marked `sent` on an unconfirmed send". |
| D4 | **No PDF in this slice.** | A `wa.me` link cannot carry an attachment, and a template document header needs a hosted file URL. The text message carries every line. The PDF becomes a follow-up once the template route is live. |
| D5 | Quantities and `unitCost` on a PO line are stored in **stock units** (the ingredient's `unit`). The client converts packs ↔ stock units using `packSize`. | This matches `Ingredient.cost` ("per stock unit") and `applyStockChange`. One unit system on the server means no conversion bugs in the ledger. |
| D6 | Receiving is **incremental**: the body says what arrived *now*; `receivedQty += arrived`. A monotonic `receiveSeq` claim refuses a stale or double submit with 409. | Legacy overwrote `receivedQty` and re-added the full figure. A second partial receive double-counted stock. |
| D7 | Reversing a voided expense stock line writes a **negative `purchase` row** with `referenceType: 'expense_void'`. | The Purchased column then nets to what was really bought. Slice 1 chose `adjustment` for a *reconciling opening* (a different case: there was no purchase to reverse). |
| D8 | Suppliers keep the legacy `Supplier` collection and its CRUD endpoints unchanged. v2 links ingredient → supplier with `IngredientV2.supplierId` only, and ignores `Supplier.items[]`. | Spec §7: "No change to `Supplier`". `Supplier.items[]` refs legacy ingredient ids and would need a migration for no gain. |
| D9 | Purchasing is a **new dark flag `flags.purchasingV2`**, mounted after `requireInventoryV2`. | Spec §5.3: purchase orders and suppliers ship dark, enabled per outlet. Market-buying outlets never see them. |
| D10 | **Open** legacy POs (`draft`/`sent`/`partial`) are copied into `purchaseorders_v2` during migration. Received and cancelled POs stay in legacy. | An order that is still on its way at cutover must be receivable afterwards. History is read-only and belongs to Reports (Slice 7). |

## Global Constraints

- Every change to `IngredientV2.stock` goes through `applyStockChange` (`server/src/services/v2/stockLedger.service.js:35`). No direct `$set`/`$inc` on `stock`.
- Tests assert `verifyLedgerInvariant(RID).ok === true` after every purchasing operation (spec §8).
- Ledger type names stay exactly `purchase | consumption | waste | adjustment | production`. PO stock uses `type: 'purchase'`, `referenceType: 'purchase_order'`, `referenceId: po._id`.
- A price change appends one `costHistory` row with `source: 'purchase_order'`, capped with `$slice: -50` (`COST_HISTORY_LIMIT` = 50). An unchanged price writes none.
- User-facing names are frozen (parent spec §2): *Order supplies · Purchase orders · Suppliers*. No new screen label.
- Average daily usage = `|Σ consumption StockLogV2.quantity|` over the trailing **30 days** ÷ 30. This is the same source as `seed-count-cadence.js` (`WINDOW_DAYS = 30`), shared through one function.
- Reorder rule (spec §4.2, verbatim): `projected at lead time = stock − (average daily usage × leadTimeDays)`; `suggest when projected < par`; `suggested quantity = round up to whole purchase units, to reach par + one lead time of cover`.
- Vendors get no login and no portal. There is no vendor callback.
- `source: 'manual' | 'suggested'`; `sentVia: 'whatsapp' | 'email' | 'manual' | null` (spec §7).
- Server tests use `node --test`, never vitest (parent spec §9).
- Test helpers copy the shape of `server/src/controllers/v2/stockActions.controller.test.js`: `MongoMemoryServer`, `mockRes()`, `assertInvariant()`.

## Review Focus

1. **Double-tap on Receive.** A slow network plus a second tap must not add stock twice. Expect the second submit to get 409 "This order changed — reopen it" and the ledger to show one row per line. (Task 7, test `(g)`.)
2. **An ingredient deleted or deactivated between draft and receive.** Expect a 400 that names the line. No stock moves for any line, and no 500 partway through a receipt. (Task 7, test `(h)`.)
3. **A supplier with no phone and no email.** Expect the draft to show and to offer the share sheet; the PO never becomes `sent` on its own. An ingredient with no supplier appears in an "No supplier set" group that cannot be sent, and is not hidden. (Task 4 test `(e)`, Task 6 test `(c)`.)
4. **Price typed per pack, stored per unit.** ₹480 for a 9.6 kg sack must store `unitCost` 50 per kg, not 480 per kg, or food cost is out by 9.6×. (Task 11 test `(b)`.)
5. **Receive against a cancelled or fully received PO**, e.g. from a stale tab. Expect 409, and no ledger row. (Task 7, test `(i)`.)

---

## File Structure

**Server — create**
- `server/src/models/v2/PurchaseOrder.js` — `purchaseorders_v2` schema plus `nextPoNumber()`.
- `server/src/services/v2/usage.js` — `averageDailyConsumption(restaurantId, { now, days })`. The single usage source.
- `server/src/services/v2/reorder.js` — pure `suggestQuantity()` plus `buildSuggestions(restaurantId)`.
- `server/src/services/v2/poMessage.js` — pure `poMessageText()`, `waLink()`, `mailtoLink()`.
- `server/src/controllers/v2/purchasing.controller.js` — suggestions, CRUD, send/mark-sent/confirm/cancel.
- `server/src/controllers/v2/purchaseReceive.controller.js` — receive only. It is the one handler that moves stock, so it gets its own file and its own review.
- `server/src/middleware/requirePurchasingV2.js` — dark-flag gate.
- A test file next to each of the above.

**Server — modify**
- `server/src/models/Restaurant.js` (flags block near `dailyRegisterV2`, ~line 1201) — add `purchasingV2`.
- `server/src/routes/v2/stock.routes.js` — mount the purchasing routes.
- `server/src/scripts/seed-count-cadence.js:37-51` — use `averageDailyConsumption`.
- `server/src/controllers/expenses.controller.js` — v2 branch for stock lines on create and void.
- `server/src/controllers/inventory.controller.js:33` — update the refusal message so it points at the new screen.
- `server/src/scripts/migrate-inventory-v2.js` — `migratePurchaseOrders()`, wired into `runMigration` and `rollback`.
- `docs/superpowers/specs/2026-08-11-rule-conditions-and-purchasing-design.md` §9 — mark #2–#5 confirmed.

**Client — create**
- `client/src/api/purchasingV2.js`
- `client/src/pages/owner/inventory/v2/purchasing/OrderSuppliesV2.jsx` — tabs: To order · Orders · Suppliers.
- `client/src/pages/owner/inventory/v2/purchasing/PoSheet.jsx` — edit a draft, send, confirm.
- `client/src/pages/owner/inventory/v2/purchasing/ReceiveSheet.jsx`
- `client/src/pages/owner/inventory/v2/purchasing/packMath.js` — pack ↔ stock-unit conversion.
- `client/src/pages/owner/inventory/v2/purchasing/PurchasingGate.jsx`
- Tests under `client/src/pages/owner/inventory/v2/purchasing/__tests__/`.

**Client — modify**
- `client/src/App.jsx:276` — `inventory/order` v2 branch → `PurchasingGate`.
- `client/src/pages/owner/inventory/v2/IngredientDetailsSheet.jsx` — "Buying" fields: supplier, purchase unit, pack size, pack label.
- `client/src/pages/owner/expenses/RecordExpenseForm.jsx:68` and `client/src/pages/owner/cash-register/QuickAdd.jsx:49` — load the v2 ingredient list on a v2 outlet.

---

### Task 1: Flag, gate, and the spec record

**Files:**
- Modify: `server/src/models/Restaurant.js` (after `dailyRegisterV2`, ~line 1201)
- Create: `server/src/middleware/requirePurchasingV2.js`
- Create: `server/src/middleware/requirePurchasingV2.test.js`
- Modify: `docs/superpowers/specs/2026-08-11-rule-conditions-and-purchasing-design.md` §9

**Interfaces:**
- Produces: `requirePurchasingV2(req, res, next)`. Returns 403 `{ error: 'Purchase orders are not switched on for this outlet' }` unless `flags.purchasingV2 === true`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/middleware/requirePurchasingV2.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, gate;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'requirePurchasingV2Test' });
  Restaurant = (await import('../models/Restaurant.js')).default;
  gate = (await import('./requirePurchasingV2.js')).requirePurchasingV2;
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Restaurant.deleteMany({}); });

const owner = () => ({ name: 'O', email: `o-${Math.random()}@x.com`, phone: '9999999999', passwordHash: 'x' });
const res = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });

describe('requirePurchasingV2', () => {
  it('(a) refuses with 403 when the flag is off (the default)', async () => {
    const r = await Restaurant.create({ name: 'A', owner: owner(), flags: { inventoryV2: true } });
    const out = res(); let called = false;
    await gate({ params: { restaurantId: String(r._id) } }, out, () => { called = true; });
    assert.equal(called, false);
    assert.equal(out.statusCode, 403);
    assert.equal(out.body.error, 'Purchase orders are not switched on for this outlet');
  });

  it('(b) passes when the flag is on', async () => {
    const r = await Restaurant.create({ name: 'B', owner: owner(), flags: { inventoryV2: true, purchasingV2: true } });
    let called = false;
    await gate({ params: { restaurantId: String(r._id) } }, res(), () => { called = true; });
    assert.equal(called, true);
  });

  it('(c) the schema default is false', async () => {
    const r = await Restaurant.create({ name: 'C', owner: owner() });
    assert.equal(r.flags.purchasingV2, false);
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `cd server && node --test src/middleware/requirePurchasingV2.test.js`
Expected: FAIL with `Cannot find module './requirePurchasingV2.js'`

- [ ] **Step 3: Add the flag to `Restaurant.js`**, directly after `dailyRegisterV2: { type: Boolean, default: false },`:

```js
      /**
       * Purchase orders and suppliers on inventory v2 (Slice 6). They ship DARK,
       * per spec §5.3: market-buying outlets never raise a PO and should not see
       * the screen. Requires `inventoryV2`; requirePurchasingV2 is mounted after
       * requireInventoryV2 for that reason, and it is not enforced here.
       */
      purchasingV2: { type: Boolean, default: false },
```

- [ ] **Step 4: Write the middleware**

```js
// server/src/middleware/requirePurchasingV2.js
import Restaurant from '../models/Restaurant.js';

/**
 * Purchase orders ship DARK (spec §5.3), enabled per outlet: 9 Teas and K-Town,
 * not the market-buying outlets. Mount AFTER requireInventoryV2. That middleware
 * has already done the tenant check, so this one does not repeat it.
 */
export async function requirePurchasingV2(req, res, next) {
  try {
    const r = await Restaurant.findById(req.params.restaurantId).select('flags.purchasingV2').lean();
    if (r?.flags?.purchasingV2 === true) return next();
    return res.status(403).json({ error: 'Purchase orders are not switched on for this outlet' });
  } catch (err) {
    return next(err);
  }
}

export default requirePurchasingV2;
```

- [ ] **Step 5: Run it and confirm it passes**

Run: `cd server && node --test src/middleware/requirePurchasingV2.test.js`
Expected: 3 pass, 0 fail.

- [ ] **Step 6: Record D1 in the spec.** In §9, change the paragraph under the list to:

```markdown
#1 was confirmed by the owner on 2026-08-18. #2–#5 were confirmed on 2026-09-24, when Slice 6 was planned.
```

Then add ` ✅ **CONFIRMED 2026-09-24.**` after the bold lead-in of items 2, 3, 4 and 5.

- [ ] **Step 7: Commit**

```bash
git add server/src/models/Restaurant.js server/src/middleware/requirePurchasingV2.js server/src/middleware/requirePurchasingV2.test.js docs/superpowers/specs/2026-08-11-rule-conditions-and-purchasing-design.md
git commit -m "feat(inventory-v2): purchasingV2 dark flag and its gate"
```

---

### Task 2: `purchaseorders_v2` model

**Files:**
- Create: `server/src/models/v2/PurchaseOrder.js`
- Create: `server/src/models/v2/PurchaseOrder.test.js`

**Interfaces:**
- Produces: default export `PurchaseOrderV2` (model `'PurchaseOrderV2'`, collection `'purchaseorders_v2'`).
- Produces: `PO_STATUSES = ['draft','sent','partial','received','cancelled']`, `OPEN_STATUSES = ['draft','sent','partial']`.
- Produces: `createWithNumber(fields)`. It allocates `PO-0001`-style numbers per restaurant and retries on a duplicate key.
- Line shape: `{ _id, ingredientId, name, unit, purchaseUnit, packSize, orderedQty, receivedQty, damagedQty, unitCost, suggestedQty }`. All quantities are in stock units (D5).

- [ ] **Step 1: Write the failing test**

```js
// server/src/models/v2/PurchaseOrder.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, PO, mod;
const RID = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'poV2ModelTest' });
  mod = await import('./PurchaseOrder.js');
  PO = mod.default;
  await PO.init(); // build the unique index before the race test relies on it
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await PO.deleteMany({}); });

const line = () => ({ ingredientId: new mongoose.Types.ObjectId(), name: 'Milk', unit: 'litre', orderedQty: 10, unitCost: 60 });

describe('PurchaseOrderV2', () => {
  it('(a) numbers are per restaurant and sequential', async () => {
    const a = await mod.createWithNumber({ restaurantId: RID, lines: [line()] });
    const b = await mod.createWithNumber({ restaurantId: RID, lines: [line()] });
    const other = await mod.createWithNumber({ restaurantId: new mongoose.Types.ObjectId(), lines: [line()] });
    assert.deepEqual([a.poNumber, b.poNumber, other.poNumber], ['PO-0001', 'PO-0002', 'PO-0001']);
  });

  it('(b) five concurrent creates get five distinct numbers', async () => {
    const made = await Promise.all(Array.from({ length: 5 }, () => mod.createWithNumber({ restaurantId: RID, lines: [line()] })));
    assert.equal(new Set(made.map((p) => p.poNumber)).size, 5);
  });

  it('(c) continues after the highest existing number, including a migrated one', async () => {
    await PO.create({ restaurantId: RID, poNumber: 'PO-0041', lines: [line()] });
    const next = await mod.createWithNumber({ restaurantId: RID, lines: [line()] });
    assert.equal(next.poNumber, 'PO-0042');
  });

  it('(d) defaults: draft, manual, not sent, receiveSeq 0', async () => {
    const p = await mod.createWithNumber({ restaurantId: RID, lines: [line()] });
    assert.equal(p.status, 'draft');
    assert.equal(p.source, 'manual');
    assert.equal(p.sentVia, null);
    assert.equal(p.receiveSeq, 0);
    assert.equal(p.lines[0].receivedQty, 0);
    assert.ok(p.lines[0]._id, 'lines carry an _id so receive can address them');
  });

  it('(e) rejects a negative quantity or cost', async () => {
    await assert.rejects(PO.create({ restaurantId: RID, poNumber: 'PO-9', lines: [{ ...line(), orderedQty: -1 }] }));
    await assert.rejects(PO.create({ restaurantId: RID, poNumber: 'PO-8', lines: [{ ...line(), unitCost: -1 }] }));
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `cd server && node --test src/models/v2/PurchaseOrder.test.js`
Expected: FAIL, `Cannot find module './PurchaseOrder.js'`

- [ ] **Step 3: Write the model**

```js
// server/src/models/v2/PurchaseOrder.js
import mongoose from 'mongoose';

const { Schema } = mongoose;

export const PO_STATUSES = ['draft', 'sent', 'partial', 'received', 'cancelled'];
export const OPEN_STATUSES = ['draft', 'sent', 'partial'];

/**
 * One line of a v2 purchase order. Every quantity and `unitCost` is in the
 * ingredient's STOCK unit, the same unit as Ingredient.cost and the ledger.
 * Packs are a display concern; the client converts with `packSize`.
 * `name`/`unit`/`purchaseUnit`/`packSize` are snapshots taken when the line is
 * written, so the message a vendor received stays readable after a rename.
 */
const LineSchema = new Schema(
  {
    ingredientId: { type: Schema.Types.ObjectId, ref: 'IngredientV2', required: true },
    name: { type: String, trim: true },
    unit: { type: String, trim: true },
    purchaseUnit: { type: String, trim: true },
    packSize: { type: Number, default: null },
    orderedQty: { type: Number, required: true, min: 0 },
    receivedQty: { type: Number, default: 0, min: 0 },
    damagedQty: { type: Number, default: 0, min: 0 },
    unitCost: { type: Number, default: 0, min: 0 },
    /** What the reorder engine proposed; null on a manual line. Spec §7: measures the edit rate. */
    suggestedQty: { type: Number, default: null },
  },
  { _id: true },
);

const PurchaseOrderSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', default: null },
    poNumber: { type: String, required: true },
    status: { type: String, enum: PO_STATUSES, default: 'draft' },
    lines: { type: [LineSchema], default: [] },
    totalAmount: { type: Number, default: 0 },
    source: { type: String, enum: ['manual', 'suggested'], default: 'manual' },
    sentVia: { type: String, enum: ['whatsapp', 'email', 'manual', null], default: null },
    sentAt: { type: Date, default: null },
    confirmedAt: { type: Date, default: null },
    expectedDeliveryAt: { type: Date, default: null },
    receivedAt: { type: Date, default: null },
    /** Bumped by every receive. A receive must quote the value it read (D6). */
    receiveSeq: { type: Number, default: 0 },
    paymentStatus: { type: String, enum: ['unpaid', 'paid'], default: 'unpaid' },
    paidExpenseId: { type: Schema.Types.ObjectId, ref: 'Expense', default: null },
    notes: { type: String, maxlength: 1000 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    /** Legacy purchaseorders _id when migrated (D10). No default: see Ingredient.js on sparse/partial indexes. */
    legacyId: { type: Schema.Types.ObjectId },
  },
  { timestamps: true },
);

PurchaseOrderSchema.index({ restaurantId: 1, poNumber: 1 }, { unique: true });
PurchaseOrderSchema.index({ restaurantId: 1, status: 1, createdAt: -1 });
PurchaseOrderSchema.index(
  { restaurantId: 1, legacyId: 1 },
  { unique: true, partialFilterExpression: { legacyId: { $exists: true } } },
);

const PurchaseOrderV2 = mongoose.model('PurchaseOrderV2', PurchaseOrderSchema, 'purchaseorders_v2');
export default PurchaseOrderV2;

const numberOf = (poNumber) => {
  const m = /^PO-(\d+)$/.exec(String(poNumber || ''));
  return m ? Number(m[1]) : 0;
};

/**
 * Create a PO with the next free number for its restaurant. The legacy model
 * used countDocuments()+1, which gives two concurrent creates the same number.
 * Here the unique index is the arbiter: on a duplicate key we re-read the max
 * and try again.
 */
export async function createWithNumber(fields, { attempts = 8 } = {}) {
  for (let i = 0; i < attempts; i += 1) {
    const rows = await PurchaseOrderV2.find({ restaurantId: fields.restaurantId }).select('poNumber').lean();
    const max = rows.reduce((m, r) => Math.max(m, numberOf(r.poNumber)), 0);
    // Re-read every attempt: whoever won the last round moved `max`, so each round one more creator succeeds.
    const poNumber = `PO-${String(max + 1).padStart(4, '0')}`;
    try {
      return await PurchaseOrderV2.create({ ...fields, poNumber });
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }
  }
  throw new Error('Could not allocate a purchase order number');
}
```

- [ ] **Step 4: Run it and confirm it passes**

Run: `cd server && node --test src/models/v2/PurchaseOrder.test.js`
Expected: 5 pass.

- [ ] **Step 5: Mutation check.** Call `createWithNumber` with `{ attempts: 1 }` as the default (no retry) and re-run. Test `(b)` must go red: the losers of the race throw instead of taking the next number. Revert.

- [ ] **Step 6: Commit**

```bash
git add server/src/models/v2/PurchaseOrder.js server/src/models/v2/PurchaseOrder.test.js
git commit -m "feat(inventory-v2): purchaseorders_v2, with race-safe PO numbers"
```

---

### Task 3: One source for average daily usage

**Files:**
- Create: `server/src/services/v2/usage.js`
- Create: `server/src/services/v2/usage.test.js`
- Modify: `server/src/scripts/seed-count-cadence.js:37-51`

**Interfaces:**
- Produces: `USAGE_WINDOW_DAYS = 30`.
- Produces: `averageDailyConsumption(restaurantId, { now = new Date(), days = 30 } = {}) → Promise<Map<string, number>>`. Maps ingredientId → units per day, always ≥ 0. Ingredients with no consumption rows are absent.
- Produces: `consumedOverWindow(restaurantId, { now, days }) → Promise<Map<string, number>>`. Maps ingredientId → total units, ≥ 0. This is what `seed-count-cadence.js` needs.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/v2/usage.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, StockLog, usage;
const RID = new mongoose.Types.ObjectId();
const NOW = new Date('2026-09-24T12:00:00Z');
const daysAgo = (n) => new Date(NOW.getTime() - n * 86400000);

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'usageTest' });
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  usage = await import('./usage.js');
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await StockLog.deleteMany({}); });

// Rows are inserted directly because only the aggregation is under test.
// Ledger invariants are covered by stockLedger.service.test.js.
const row = (ingredientId, type, quantity, createdAt) =>
  StockLog.collection.insertOne({ restaurantId: RID, ingredientId, type, quantity, createdAt, updatedAt: createdAt });

describe('averageDailyConsumption', () => {
  it('(a) sums consumption magnitude over 30 days and divides by 30', async () => {
    const milk = new mongoose.Types.ObjectId();
    await row(milk, 'consumption', -30, daysAgo(1));
    await row(milk, 'consumption', -30, daysAgo(29));
    const m = await usage.averageDailyConsumption(RID, { now: NOW });
    assert.equal(m.get(String(milk)), 2);
  });

  it('(b) ignores purchase, waste, adjustment and rows older than the window', async () => {
    const rice = new mongoose.Types.ObjectId();
    await row(rice, 'purchase', 100, daysAgo(1));
    await row(rice, 'waste', -5, daysAgo(1));
    await row(rice, 'adjustment', -7, daysAgo(1));
    await row(rice, 'consumption', -90, daysAgo(31));
    const m = await usage.averageDailyConsumption(RID, { now: NOW });
    assert.equal(m.has(String(rice)), false);
  });

  it('(c) a reconcile that gives stock back nets against the sale', async () => {
    const paneer = new mongoose.Types.ObjectId();
    await row(paneer, 'consumption', -3, daysAgo(2));
    await row(paneer, 'consumption', 1.5, daysAgo(2)); // an edit removed half the line
    const m = await usage.consumedOverWindow(RID, { now: NOW });
    assert.equal(m.get(String(paneer)), 1.5);
  });

  it('(d) never returns a negative figure', async () => {
    const odd = new mongoose.Types.ObjectId();
    await row(odd, 'consumption', 2, daysAgo(1)); // net positive: only a give-back in the window
    const m = await usage.averageDailyConsumption(RID, { now: NOW });
    assert.equal(m.get(String(odd)), 0);
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `cd server && node --test src/services/v2/usage.test.js`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement**

```js
// server/src/services/v2/usage.js
import mongoose from 'mongoose';
import StockLog from '../../models/v2/StockLog.js';

/**
 * The one definition of "how much of this do we use". Count cadence seeding
 * (Slice 4) and reorder suggestions (Slice 6) both read it, so they agree by
 * construction (Part B spec §4.2), not by two copies of the same aggregation.
 *
 * Only `consumption` rows count. Consumption rows are signed: a sale is
 * negative and an Edit-panel give-back is positive. The SIGNED sum is the net
 * usage, and the magnitude is taken last. A window holding only give-backs
 * floors at 0; it never goes negative.
 */
export const USAGE_WINDOW_DAYS = 30;

export async function consumedOverWindow(restaurantId, { now = new Date(), days = USAGE_WINDOW_DAYS } = {}) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const rows = await StockLog.aggregate([
    { $match: { restaurantId: rid, type: 'consumption', createdAt: { $gte: since, $lte: now } } },
    { $group: { _id: '$ingredientId', units: { $sum: '$quantity' } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), Math.max(0, -r.units)]));
}

export async function averageDailyConsumption(restaurantId, { now = new Date(), days = USAGE_WINDOW_DAYS } = {}) {
  const total = await consumedOverWindow(restaurantId, { now, days });
  const out = new Map();
  for (const [id, units] of total) out.set(id, units / days);
  return out;
}
```

- [ ] **Step 4: Run it and confirm it passes.** Same command. Expected: 4 pass.

- [ ] **Step 5: Refactor `seed-count-cadence.js` to use it.** Replace the `since` line and the `StockLog.aggregate` block (lines 39–51) with:

```js
  const consumedById = await consumedOverWindow(rid, { now, days: WINDOW_DAYS });
```

Add `import { consumedOverWindow } from '../services/v2/usage.js';`. Remove the `StockLog` import if nothing else in the file uses it (check with `grep -n StockLog server/src/scripts/seed-count-cadence.js`).

Behaviour note for the reviewer: the old code took `Math.abs(Σ signed)`. The new code floors a net give-back at 0 instead of treating it as usage. Both give the same result whenever sales exceed give-backs, which is every real case.

- [ ] **Step 6: Run the cadence tests.**

Run: `cd server && node --test src/scripts/seed-count-cadence.test.js src/services/v2/usage.test.js`
Expected: all pass, with the same count as before for `seed-count-cadence.test.js`.

- [ ] **Step 7: Commit**

```bash
git add server/src/services/v2/usage.js server/src/services/v2/usage.test.js server/src/scripts/seed-count-cadence.js
git commit -m "refactor(inventory-v2): one average-daily-usage source for cadence and reorder"
```

---

### Task 4: Reorder suggestions

**Files:**
- Create: `server/src/services/v2/reorder.js`
- Create: `server/src/services/v2/reorder.test.js`

**Interfaces:**
- Consumes: `averageDailyConsumption` (Task 3). Legacy `Supplier` model (`server/src/models/Supplier.js`: `name, phone, email, leadTimeDays, isActive`).
- Produces: `suggestQuantity({ stock, par, avgDaily, leadTimeDays, packSize }) → null | { qty, packs, projected }`. `qty` is in stock units. `packs` is null when there is no `packSize`.
- Produces: `buildSuggestions(restaurantId, { now }) → Promise<{ groups: Array<{ supplierId: string|null, supplierName: string|null, phone: string|null, email: string|null, leadTimeDays: number, sendable: boolean, lines: Array<{ ingredientId, name, unit, purchaseUnit, packSize, stock, par, avgDaily, projected, qty, packs, unitCost }> }> }>`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/v2/reorder.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, Supplier, reorder, ledger;
const RID = new mongoose.Types.ObjectId();
const NOW = new Date('2026-09-24T12:00:00Z');

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'reorderTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  Supplier = (await import('../../models/Supplier.js')).default;
  reorder = await import('./reorder.js');
  ledger = await import('./stockLedger.service.js');
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([Ingredient.deleteMany({}), StockLog.deleteMany({}), Supplier.deleteMany({})]);
});

describe('suggestQuantity (pure)', () => {
  it('(a) above par after lead time → nothing', () => {
    assert.equal(reorder.suggestQuantity({ stock: 10, par: 5, avgDaily: 1, leadTimeDays: 2, packSize: 1 }), null);
  });

  it('(b) below par after lead time → whole purchase units reaching par + one lead time', () => {
    // projected = 4 − 1×2 = 2 < 5. Target on arrival = 5 + 1×2 = 7. Need 7 − 2 = 5 → 3 packs of 2 = 6.
    assert.deepEqual(
      reorder.suggestQuantity({ stock: 4, par: 5, avgDaily: 1, leadTimeDays: 2, packSize: 2 }),
      { qty: 6, packs: 3, projected: 2 },
    );
  });

  it('(c) a 9.6 kg sack is never suggested as 7.3 kg', () => {
    const s = reorder.suggestQuantity({ stock: 1, par: 8, avgDaily: 0.15, leadTimeDays: 2, packSize: 9.6 });
    assert.equal(s.packs, 1);
    assert.equal(s.qty, 9.6);
  });

  it('(d) no par set → nothing, however low the stock', () => {
    assert.equal(reorder.suggestQuantity({ stock: -3, par: 0, avgDaily: 5, leadTimeDays: 1, packSize: 1 }), null);
  });

  it('(e) projected below zero is treated as empty on arrival, not as a debt to refill', () => {
    // stock 1, 3/day, lead 2 → projected −5 → 0 on arrival. Need par 4 + 6 = 10.
    assert.deepEqual(
      reorder.suggestQuantity({ stock: 1, par: 4, avgDaily: 3, leadTimeDays: 2, packSize: null }),
      { qty: 10, packs: null, projected: -5 },
    );
  });

  it('(f) no pack size → rounded up to 3 decimals', () => {
    assert.equal(reorder.suggestQuantity({ stock: 0, par: 1.2345, avgDaily: 0, leadTimeDays: 0, packSize: null }).qty, 1.235);
  });
});

describe('buildSuggestions', () => {
  const make = (f) => Ingredient.create({ restaurantId: RID, unit: 'kg', stock: 0, ...f });

  it('(a) groups by supplier and puts the no-supplier group last, unsendable', async () => {
    const sup = await Supplier.create({ restaurantId: RID, name: 'Anand Dairy', phone: '9876543210', leadTimeDays: 1 });
    await make({ name: 'Milk', par: 10, supplierId: sup._id, cost: 60 });
    await make({ name: 'Curd', par: 4, supplierId: sup._id });
    await make({ name: 'Onion', par: 5 });
    const { groups } = await reorder.buildSuggestions(RID, { now: NOW });
    assert.deepEqual(groups.map((g) => [g.supplierName, g.sendable, g.lines.map((l) => l.name)]), [
      ['Anand Dairy', true, ['Curd', 'Milk']],
      [null, false, ['Onion']],
    ]);
    assert.equal(groups[0].lines[1].unitCost, 60);
  });

  it('(b) a supplier with neither phone nor email is still listed, sendable only by hand', async () => {
    const sup = await Supplier.create({ restaurantId: RID, name: 'Market guy' });
    await make({ name: 'Coriander', par: 1, supplierId: sup._id });
    const { groups } = await reorder.buildSuggestions(RID, { now: NOW });
    assert.equal(groups[0].supplierName, 'Market guy');
    assert.equal(groups[0].sendable, true, 'the share sheet always works; sendable only means a supplier exists');
    assert.equal(groups[0].phone, null);
  });

  it('(c) mixes and inactive ingredients are never suggested', async () => {
    await make({ name: 'Batter', kind: 'made', par: 5 });
    await make({ name: 'Old syrup', isActive: false, par: 5 });
    const { groups } = await reorder.buildSuggestions(RID, { now: NOW });
    assert.equal(groups.length, 0);
  });

  it('(d) usage comes from the ledger: a fast mover above par today is still suggested', async () => {
    const sup = await Supplier.create({ restaurantId: RID, name: 'S', leadTimeDays: 3 });
    const ing = await make({ name: 'Paneer', par: 2, supplierId: sup._id });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 60 }], { type: 'purchase' });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: -54 }], { type: 'consumption', referenceType: 'order' });
    // stock 6, avg 54/30 = 1.8/day, lead 3 → projected 0.6 < par 2 → suggested
    const { groups } = await reorder.buildSuggestions(RID, { now: new Date() });
    assert.equal(groups[0].lines[0].name, 'Paneer');
    assert.ok(groups[0].lines[0].qty > 0);
  });

  it('(e) a supplier id that no longer exists behaves like no supplier', async () => {
    await make({ name: 'Ghee', par: 2, supplierId: new mongoose.Types.ObjectId() });
    const { groups } = await reorder.buildSuggestions(RID, { now: NOW });
    assert.equal(groups[0].supplierId, null);
    assert.equal(groups[0].sendable, false);
  });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `cd server && node --test src/services/v2/reorder.test.js`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement**

```js
// server/src/services/v2/reorder.js
import mongoose from 'mongoose';
import Ingredient from '../../models/v2/Ingredient.js';
import Supplier from '../../models/Supplier.js';
import { averageDailyConsumption } from './usage.js';

const ceil3 = (n) => Math.ceil(Math.round(n * 1e6) / 1e3) / 1000; // float-noise-safe ceil to 3 dp
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

/**
 * Part B spec §4.2, verbatim:
 *   projected at lead time = stock − (average daily usage × leadTimeDays)
 *   suggest when           = projected < par
 *   suggested quantity     = round up to whole purchase units, to reach par + one lead time of cover
 *
 * "Reach" is measured on arrival. Stock cannot go below empty while you wait
 * (sales stop, or waste is logged), so a negative projection counts as 0 on
 * arrival, not as a debt the order has to repay.
 */
export function suggestQuantity({ stock, par, avgDaily, leadTimeDays, packSize }) {
  const p = Number(par) || 0;
  if (!(p > 0)) return null;
  const use = Math.max(0, Number(avgDaily) || 0);
  const lead = Math.max(0, Number(leadTimeDays) || 0);
  const projected = round3((Number(stock) || 0) - use * lead);
  if (projected >= p) return null;

  const need = p + use * lead - Math.max(0, projected);
  const size = Number(packSize) > 0 ? Number(packSize) : null;
  if (size) {
    const packs = Math.max(1, Math.ceil(round3(need / size)));
    return { qty: round3(packs * size), packs, projected };
  }
  return { qty: ceil3(need), packs: null, projected };
}

export async function buildSuggestions(restaurantId, { now = new Date() } = {}) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const [ingredients, usage, suppliers] = await Promise.all([
    Ingredient.find({ restaurantId: rid, isActive: true, kind: { $ne: 'made' }, par: { $gt: 0 } })
      .select('name unit stock par cost packSize purchaseUnit supplierId')
      .lean(),
    averageDailyConsumption(rid, { now }),
    Supplier.find({ restaurantId: rid, isActive: { $ne: false } }).select('name phone email leadTimeDays').lean(),
  ]);
  const supplierById = new Map(suppliers.map((s) => [String(s._id), s]));

  const groups = new Map();
  for (const ing of ingredients) {
    const sup = ing.supplierId ? supplierById.get(String(ing.supplierId)) : null;
    const lead = sup ? Number(sup.leadTimeDays ?? 1) : 1;
    const avgDaily = usage.get(String(ing._id)) || 0;
    const s = suggestQuantity({ stock: ing.stock, par: ing.par, avgDaily, leadTimeDays: lead, packSize: ing.packSize });
    if (!s) continue;

    const key = sup ? String(sup._id) : 'none';
    if (!groups.has(key)) {
      groups.set(key, {
        supplierId: sup ? String(sup._id) : null,
        supplierName: sup?.name ?? null,
        phone: sup?.phone || null,
        email: sup?.email || null,
        leadTimeDays: lead,
        sendable: !!sup,
        lines: [],
      });
    }
    groups.get(key).lines.push({
      ingredientId: String(ing._id),
      name: ing.name,
      unit: ing.unit,
      purchaseUnit: ing.purchaseUnit || null,
      packSize: Number(ing.packSize) > 0 ? Number(ing.packSize) : null,
      stock: round3(ing.stock),
      par: round3(ing.par),
      avgDaily: round3(avgDaily),
      projected: s.projected,
      qty: s.qty,
      packs: s.packs,
      unitCost: Number(ing.cost) || 0,
    });
  }

  const out = [...groups.values()];
  for (const g of out) g.lines.sort((a, b) => a.name.localeCompare(b.name));
  out.sort((a, b) => (a.supplierId === null) - (b.supplierId === null)
    || String(a.supplierName).localeCompare(String(b.supplierName)));
  return { groups: out };
}
```

- [ ] **Step 4: Run it and confirm it passes.** Same command. Expected: 11 pass.

- [ ] **Step 5: Mutation checks** (revert each after it goes red):
  - `projected >= p` → `projected > p + 1`: `(a)` goes red.
  - `Math.max(0, projected)` → `projected`: `(e)` goes red.
  - `kind: { $ne: 'made' }` removed: `buildSuggestions (c)` goes red.

- [ ] **Step 6: Commit**

```bash
git add server/src/services/v2/reorder.js server/src/services/v2/reorder.test.js
git commit -m "feat(inventory-v2): reorder suggestions grouped by supplier"
```

---

### Task 5: PO read, create, edit and cancel endpoints

**Files:**
- Create: `server/src/controllers/v2/purchasing.controller.js`
- Create: `server/src/controllers/v2/purchasing.controller.test.js`
- Modify: `server/src/routes/v2/stock.routes.js`

**Interfaces:**
- Consumes: `buildSuggestions` (Task 4), `createWithNumber`, `OPEN_STATUSES` (Task 2), `assertRestaurantMatch` from `./stock.controller.js`.
- Produces these handlers: `getSuggestions`, `listOrders`, `getOrder`, `createOrder`, `updateOrder`, `cancelOrder`.
- `POST /purchasing/orders` body: `{ supplierId?, source?: 'manual'|'suggested', notes?, lines: [{ ingredientId, orderedQty, unitCost?, suggestedQty? }] }`. Returns 201 with the PO.
- `PATCH /purchasing/orders/:poId` body: the same fields. Allowed only while `draft`, otherwise 409.
- `POST /purchasing/orders/:poId/cancel`: allowed from `draft|sent`. A `partial` PO has stock on the shelf and is closed by receiving, never by cancelling → 409.
- `totalAmount = Σ orderedQty × unitCost` while nothing is received.

- [ ] **Step 1: Write the failing tests**

```js
// server/src/controllers/v2/purchasing.controller.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, PO, Supplier, ctrl;
const RID = new mongoose.Types.ObjectId();
const USER = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'purchasingCtrlTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  PO = (await import('../../models/v2/PurchaseOrder.js')).default;
  Supplier = (await import('../../models/Supplier.js')).default;
  ctrl = await import('./purchasing.controller.js');
  await PO.init();
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([Ingredient.deleteMany({}), PO.deleteMany({}), Supplier.deleteMany({})]);
});

const mockRes = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const req = (params = {}, body = {}, query = {}) => ({
  params: { restaurantId: String(RID), ...params }, body, query, user: { restaurantId: String(RID), id: String(USER) },
});
const run = async (fn, r) => { const res = mockRes(); await fn(r, res, (e) => { throw e; }); return res; };
const make = (f) => Ingredient.create({ restaurantId: RID, unit: 'kg', ...f });

describe('createOrder', () => {
  it('(a) snapshots name/unit/pack from the ingredient and totals the order', async () => {
    const rice = await make({ name: 'Rice', packSize: 25, purchaseUnit: 'bag' });
    const res = await run(ctrl.createOrder, req({}, { lines: [{ ingredientId: rice._id, orderedQty: 50, unitCost: 40 }] }));
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.poNumber, 'PO-0001');
    assert.deepEqual(
      { name: res.body.lines[0].name, unit: res.body.lines[0].unit, packSize: res.body.lines[0].packSize, purchaseUnit: res.body.lines[0].purchaseUnit },
      { name: 'Rice', unit: 'kg', packSize: 25, purchaseUnit: 'bag' },
    );
    assert.equal(res.body.totalAmount, 2000);
  });

  it('(b) refuses an ingredient from another outlet as if it did not exist', async () => {
    const foreign = await Ingredient.create({ restaurantId: new mongoose.Types.ObjectId(), name: 'X', unit: 'kg' });
    const res = await run(ctrl.createOrder, req({}, { lines: [{ ingredientId: foreign._id, orderedQty: 1 }] }));
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /not found/i);
    assert.equal(await PO.countDocuments(), 0);
  });

  it('(c) refuses an empty order, a zero line, a negative cost and a duplicated ingredient', async () => {
    const a = await make({ name: 'A' });
    for (const lines of [
      [],
      [{ ingredientId: a._id, orderedQty: 0 }],
      [{ ingredientId: a._id, orderedQty: 1, unitCost: -1 }],
      [{ ingredientId: a._id, orderedQty: 1 }, { ingredientId: a._id, orderedQty: 2 }],
    ]) {
      const res = await run(ctrl.createOrder, req({}, { lines }));
      assert.equal(res.statusCode, 400, JSON.stringify(lines));
    }
  });

  it('(d) a supplier from another outlet is refused', async () => {
    const a = await make({ name: 'A' });
    const sup = await Supplier.create({ restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs' });
    const res = await run(ctrl.createOrder, req({}, { supplierId: sup._id, lines: [{ ingredientId: a._id, orderedQty: 1 }] }));
    assert.equal(res.statusCode, 400);
  });

  it('(e) a mix (kind made) cannot be ordered: it is produced, not bought', async () => {
    const mix = await make({ name: 'Batter', kind: 'made' });
    const res = await run(ctrl.createOrder, req({}, { lines: [{ ingredientId: mix._id, orderedQty: 1 }] }));
    assert.equal(res.statusCode, 400);
  });
});

describe('updateOrder / cancelOrder', () => {
  it('(a) a draft can be edited; a sent order cannot', async () => {
    const a = await make({ name: 'A' });
    const made = await run(ctrl.createOrder, req({}, { lines: [{ ingredientId: a._id, orderedQty: 1, unitCost: 10 }] }));
    const id = made.body._id;
    const ok = await run(ctrl.updateOrder, req({ poId: id }, { lines: [{ ingredientId: a._id, orderedQty: 3, unitCost: 10 }] }));
    assert.equal(ok.body.lines[0].orderedQty, 3);
    assert.equal(ok.body.totalAmount, 30);
    await PO.updateOne({ _id: id }, { $set: { status: 'sent' } });
    const refused = await run(ctrl.updateOrder, req({ poId: id }, { notes: 'x' }));
    assert.equal(refused.statusCode, 409);
  });

  it('(b) cancel works from draft and sent, never from partial', async () => {
    const a = await make({ name: 'A' });
    const made = await run(ctrl.createOrder, req({}, { lines: [{ ingredientId: a._id, orderedQty: 1 }] }));
    await PO.updateOne({ _id: made.body._id }, { $set: { status: 'partial' } });
    const res = await run(ctrl.cancelOrder, req({ poId: made.body._id }));
    assert.equal(res.statusCode, 409);
    await PO.updateOne({ _id: made.body._id }, { $set: { status: 'sent' } });
    const ok = await run(ctrl.cancelOrder, req({ poId: made.body._id }));
    assert.equal(ok.body.status, 'cancelled');
  });
});

describe('listOrders / getSuggestions', () => {
  it('(a) newest first; ?status=open filters to draft/sent/partial', async () => {
    const a = await make({ name: 'A' });
    const one = await run(ctrl.createOrder, req({}, { lines: [{ ingredientId: a._id, orderedQty: 1 }] }));
    await run(ctrl.createOrder, req({}, { lines: [{ ingredientId: a._id, orderedQty: 1 }] }));
    await PO.updateOne({ _id: one.body._id }, { $set: { status: 'received' } });
    const all = await run(ctrl.listOrders, req());
    assert.deepEqual(all.body.orders.map((o) => o.poNumber), ['PO-0002', 'PO-0001']);
    const open = await run(ctrl.listOrders, req({}, {}, { status: 'open' }));
    assert.deepEqual(open.body.orders.map((o) => o.poNumber), ['PO-0002']);
  });

  it('(b) suggestions pass through buildSuggestions', async () => {
    await make({ name: 'Onion', par: 5, stock: 0 });
    const res = await run(ctrl.getSuggestions, req());
    assert.equal(res.body.groups[0].lines[0].name, 'Onion');
  });
});
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `cd server && node --test src/controllers/v2/purchasing.controller.test.js`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement**

```js
// server/src/controllers/v2/purchasing.controller.js
import mongoose from 'mongoose';
import Ingredient from '../../models/v2/Ingredient.js';
import Supplier from '../../models/Supplier.js';
import PurchaseOrderV2, { createWithNumber, OPEN_STATUSES } from '../../models/v2/PurchaseOrder.js';
import { buildSuggestions } from '../../services/v2/reorder.js';
import { assertRestaurantMatch } from './stock.controller.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const bad = (res, error) => res.status(400).json({ error });
const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ''));

/** Total while nothing has arrived is what was ordered. Once anything has arrived, it is what arrived. */
export function totalOf(lines) {
  const anyReceived = lines.some((l) => (Number(l.receivedQty) || 0) > 0);
  return round2(lines.reduce((s, l) => s + (anyReceived ? Number(l.receivedQty) || 0 : Number(l.orderedQty) || 0) * (Number(l.unitCost) || 0), 0));
}

async function loadOwnedPo(restaurantId, poId) {
  if (!isId(poId)) return null;
  return PurchaseOrderV2.findOne({ _id: poId, restaurantId });
}

/**
 * Validate and snapshot the lines of a draft. Returns { lines } or { error }.
 * Validation happens here, before anything is written, so a bad line never
 * leaves a half-saved draft behind.
 */
async function buildLines(restaurantId, input) {
  if (!Array.isArray(input) || input.length === 0) return { error: 'Add at least one item' };
  const seen = new Set();
  for (const l of input) {
    if (!isId(l?.ingredientId)) return { error: 'Each item needs an ingredient' };
    const key = String(l.ingredientId);
    if (seen.has(key)) return { error: 'An ingredient appears twice. Combine the lines.' };
    seen.add(key);
    const q = Number(l.orderedQty);
    if (!Number.isFinite(q) || q <= 0) return { error: 'Each item needs a quantity above 0' };
    if (l.unitCost !== undefined && l.unitCost !== null) {
      const c = Number(l.unitCost);
      if (!Number.isFinite(c) || c < 0) return { error: 'Price cannot be negative' };
    }
  }
  const ings = await Ingredient.find({ _id: { $in: [...seen] }, restaurantId, isActive: true })
    .select('name unit kind packSize purchaseUnit cost')
    .lean();
  const byId = new Map(ings.map((i) => [String(i._id), i]));
  const lines = [];
  for (const l of input) {
    const ing = byId.get(String(l.ingredientId));
    if (!ing) return { error: 'Ingredient not found' };
    if (ing.kind === 'made') return { error: `${ing.name} is a mix. Make it with Produce; it cannot be ordered.` };
    lines.push({
      ingredientId: ing._id,
      name: ing.name,
      unit: ing.unit,
      purchaseUnit: ing.purchaseUnit || null,
      packSize: Number(ing.packSize) > 0 ? Number(ing.packSize) : null,
      orderedQty: round3(l.orderedQty),
      unitCost: l.unitCost === undefined || l.unitCost === null ? Number(ing.cost) || 0 : Number(l.unitCost),
      suggestedQty: Number.isFinite(Number(l.suggestedQty)) && l.suggestedQty !== null ? round3(l.suggestedQty) : null,
    });
  }
  return { lines };
}

async function checkSupplier(restaurantId, supplierId) {
  if (supplierId === undefined || supplierId === null || supplierId === '') return { supplierId: null };
  if (!isId(supplierId)) return { error: 'Supplier not found' };
  const s = await Supplier.findOne({ _id: supplierId, restaurantId }).select('_id').lean();
  return s ? { supplierId: s._id } : { error: 'Supplier not found' };
}

export async function getSuggestions(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    res.json(await buildSuggestions(restaurantId));
  } catch (err) { next(err); }
}

export async function listOrders(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const filter = { restaurantId };
    if (req.query?.status === 'open') filter.status = { $in: OPEN_STATUSES };
    else if (req.query?.status) filter.status = String(req.query.status);
    // _id breaks createdAt ties: two POs made in the same millisecond must still list in a stable order.
    const orders = await PurchaseOrderV2.find(filter).sort({ createdAt: -1, _id: -1 }).limit(200).lean();
    res.json({ orders });
  } catch (err) { next(err); }
}

export async function getOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const po = await loadOwnedPo(restaurantId, req.params.poId);
    if (!po) return res.status(404).json({ error: 'Purchase order not found' });
    res.json(po);
  } catch (err) { next(err); }
}

export async function createOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const sup = await checkSupplier(restaurantId, req.body?.supplierId);
    if (sup.error) return bad(res, sup.error);
    const built = await buildLines(restaurantId, req.body?.lines);
    if (built.error) return bad(res, built.error);
    const po = await createWithNumber({
      restaurantId,
      supplierId: sup.supplierId,
      source: req.body?.source === 'suggested' ? 'suggested' : 'manual',
      lines: built.lines,
      totalAmount: totalOf(built.lines),
      notes: req.body?.notes ? String(req.body.notes).slice(0, 1000) : undefined,
      createdBy: req.user?.id,
    });
    res.status(201).json(po);
  } catch (err) { next(err); }
}

export async function updateOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const po = await loadOwnedPo(restaurantId, req.params.poId);
    if (!po) return res.status(404).json({ error: 'Purchase order not found' });
    if (po.status !== 'draft') return res.status(409).json({ error: 'Only a draft can be edited' });

    const set = {};
    if (req.body?.supplierId !== undefined) {
      const sup = await checkSupplier(restaurantId, req.body.supplierId);
      if (sup.error) return bad(res, sup.error);
      set.supplierId = sup.supplierId;
    }
    if (req.body?.lines !== undefined) {
      const built = await buildLines(restaurantId, req.body.lines);
      if (built.error) return bad(res, built.error);
      set.lines = built.lines;
      set.totalAmount = totalOf(built.lines);
    }
    if (req.body?.notes !== undefined) set.notes = String(req.body.notes || '').slice(0, 1000);

    // Conditional on status so an edit cannot land on an order that was sent while the sheet was open.
    const updated = await PurchaseOrderV2.findOneAndUpdate(
      { _id: po._id, restaurantId, status: 'draft' }, { $set: set }, { new: true },
    );
    if (!updated) return res.status(409).json({ error: 'Only a draft can be edited' });
    res.json(updated);
  } catch (err) { next(err); }
}

export async function cancelOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (!isId(req.params.poId)) return res.status(404).json({ error: 'Purchase order not found' });
    const updated = await PurchaseOrderV2.findOneAndUpdate(
      { _id: req.params.poId, restaurantId, status: { $in: ['draft', 'sent'] } },
      { $set: { status: 'cancelled' } },
      { new: true },
    );
    if (updated) return res.json(updated);
    const exists = await PurchaseOrderV2.exists({ _id: req.params.poId, restaurantId });
    if (!exists) return res.status(404).json({ error: 'Purchase order not found' });
    return res.status(409).json({ error: 'Part of this order has arrived. Receive the rest, or mark it received as it is.' });
  } catch (err) { next(err); }
}
```

- [ ] **Step 4: Mount the routes.** In `server/src/routes/v2/stock.routes.js`, add the imports and the routes after the register block:

```js
import { requirePurchasingV2 } from '../../middleware/requirePurchasingV2.js';
import * as purchasing from '../../controllers/v2/purchasing.controller.js';
```

```js
// Purchasing ships DARK (spec §5.3). Same stacking as the register above.
const purchasingGuards = [...guards, requirePurchasingV2];

router.get('/purchasing/suggestions', ...purchasingGuards, purchasing.getSuggestions);
router.get('/purchasing/orders', ...purchasingGuards, purchasing.listOrders);
router.post('/purchasing/orders', ...purchasingGuards, purchasing.createOrder);
router.get('/purchasing/orders/:poId', ...purchasingGuards, purchasing.getOrder);
router.patch('/purchasing/orders/:poId', ...purchasingGuards, purchasing.updateOrder);
router.post('/purchasing/orders/:poId/cancel', ...purchasingGuards, purchasing.cancelOrder);
```

- [ ] **Step 5: Run them and confirm they pass.** Same command. Expected: 9 pass.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/v2/purchasing.controller.js server/src/controllers/v2/purchasing.controller.test.js server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory-v2): purchase order drafts, edits and cancel"
```

---

### Task 6: Send, mark sent, confirm

**Files:**
- Create: `server/src/services/v2/poMessage.js`
- Create: `server/src/services/v2/poMessage.test.js`
- Modify: `server/src/controllers/v2/purchasing.controller.js` (append handlers)
- Modify: `server/src/controllers/v2/purchasing.controller.test.js` (append a describe block)
- Modify: `server/src/routes/v2/stock.routes.js`

**Interfaces:**
- Produces: `poMessageText({ restaurantName, poNumber, lines, notes }) → string`. Lines are printed in packs when `packSize` is set: `"Rice — 2 bag (50 kg)"`.
- Produces: `waLink(phone, text) → string|null` (India-first normalisation, the same rules as `normalizeWaPhone` in the legacy `OrderSupplies.jsx`) and `mailtoLink(email, subject, text) → string|null`.
- `POST /purchasing/orders/:poId/send` body `{ via: 'whatsapp'|'email'|'manual' }` → `{ delivered: boolean, text, waLink, mailto, po }`.
  - `delivered: true` only when `via === 'whatsapp'`, `process.env.META_WA_PO_TEMPLATE` is set, the supplier has a phone, and `sendWhatsAppTemplate` returned true. The PO then becomes `sent`/`sentVia: 'whatsapp'`.
  - A template send that fails returns 502 `{ error, text, waLink }`, and the PO stays `draft` with `sentVia: null`.
  - Otherwise it returns 200 `{ delivered: false, ... }`, and the PO is unchanged (D3).
- `POST /purchasing/orders/:poId/mark-sent` body `{ via: 'whatsapp'|'email'|'manual' }` → PO `sent`. Only from `draft`.
- `POST /purchasing/orders/:poId/confirm` body `{ expectedDeliveryAt: ISO string }` → sets `confirmedAt` and `expectedDeliveryAt`. Only from `sent|partial`.

- [ ] **Step 1: Write the failing message tests**

```js
// server/src/services/v2/poMessage.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { poMessageText, waLink, mailtoLink } from './poMessage.js';

describe('poMessageText', () => {
  it('(a) prints packs when the ingredient has a pack size, stock units otherwise', () => {
    const text = poMessageText({
      restaurantName: 'Sip & Kush', poNumber: 'PO-0007', notes: 'Before 10 am please',
      lines: [
        { name: 'Rice', unit: 'kg', purchaseUnit: 'bag', packSize: 25, orderedQty: 50 },
        { name: 'Milk', unit: 'litre', purchaseUnit: null, packSize: null, orderedQty: 12.5 },
      ],
    });
    assert.equal(text, [
      'Order PO-0007 from Sip & Kush',
      '',
      '• Rice — 2 bag (50 kg)',
      '• Milk — 12.5 litre',
      '',
      'Note: Before 10 am please',
      '',
      'Please reply to confirm and share the delivery date.',
    ].join('\n'));
  });

  it('(b) a quantity that is not a whole number of packs falls back to stock units', () => {
    const text = poMessageText({ restaurantName: 'R', poNumber: 'PO-1', lines: [{ name: 'Oil', unit: 'litre', purchaseUnit: 'tin', packSize: 15, orderedQty: 20 }] });
    assert.match(text, /• Oil — 20 litre/);
  });
});

describe('links', () => {
  it('(a) wa.me normalises Indian numbers and encodes the text', () => {
    assert.equal(waLink('098765 43210', 'a b'), 'https://wa.me/919876543210?text=a%20b');
    assert.equal(waLink('+44 20 7946 0958', 'x'), 'https://wa.me/442079460958?text=x');
    assert.equal(waLink('12345', 'x'), null);
    assert.equal(waLink(null, 'x'), null);
  });

  it('(b) mailto needs an address', () => {
    assert.equal(mailtoLink('', 's', 't'), null);
    assert.equal(mailtoLink('v@x.in', 'PO 1', 'a&b'), 'mailto:v@x.in?subject=PO%201&body=a%26b');
  });
});
```

- [ ] **Step 2: Run them and confirm they fail.** `cd server && node --test src/services/v2/poMessage.test.js` → module not found.

- [ ] **Step 3: Implement `poMessage.js`**

```js
// server/src/services/v2/poMessage.js
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

function qtyText(line) {
  const size = Number(line.packSize) > 0 ? Number(line.packSize) : null;
  const q = round3(line.orderedQty);
  if (size && line.purchaseUnit) {
    const packs = round3(q / size);
    if (Number.isInteger(packs)) return `${packs} ${line.purchaseUnit} (${q} ${line.unit})`;
  }
  return `${q} ${line.unit}`;
}

/**
 * The order as a vendor reads it: plain text, one line per item, packs where
 * the vendor sells in packs. No prices. The vendor quotes the price and the
 * owner records it on receipt (Part B spec §4.4).
 */
export function poMessageText({ restaurantName, poNumber, lines, notes }) {
  const out = [`Order ${poNumber} from ${restaurantName}`, ''];
  for (const l of lines) out.push(`• ${l.name} — ${qtyText(l)}`);
  if (notes) out.push('', `Note: ${notes}`);
  out.push('', 'Please reply to confirm and share the delivery date.');
  return out.join('\n');
}

/** Same rules as normalizeWaPhone in client/src/pages/owner/inventory/OrderSupplies.jsx. */
export function normalizeWaPhone(raw) {
  if (!raw) return null;
  let digits = String(raw).replace(/\D/g, '');
  if (digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length < 10) return null;
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

export function waLink(phone, text) {
  const n = normalizeWaPhone(phone);
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : null;
}

export function mailtoLink(email, subject, text) {
  if (!email) return null;
  return `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
}
```

- [ ] **Step 4: Run it and confirm it passes.** Expected: 4 pass.

- [ ] **Step 5: Append the failing controller tests** to `purchasing.controller.test.js`:

```js
describe('send / mark-sent / confirm', () => {
  const draftFor = async (supplier) => {
    const a = await make({ name: 'Milk', unit: 'litre' });
    const made = await run(ctrl.createOrder, req({}, { supplierId: supplier?._id, lines: [{ ingredientId: a._id, orderedQty: 10 }] }));
    return made.body._id;
  };

  it('(a) with no template configured, send returns links and leaves the PO a draft', async () => {
    delete process.env.META_WA_PO_TEMPLATE;
    const sup = await Supplier.create({ restaurantId: RID, name: 'Anand', phone: '9876543210' });
    const id = await draftFor(sup);
    const res = await run(ctrl.sendOrder, req({ poId: id }, { via: 'whatsapp' }));
    assert.equal(res.body.delivered, false);
    assert.match(res.body.waLink, /^https:\/\/wa\.me\/919876543210\?text=/);
    assert.equal((await PO.findById(id)).status, 'draft');
  });

  it('(b) a failed template send is 502 and the PO stays draft with sentVia null', async () => {
    process.env.META_WA_PO_TEMPLATE = 'purchase_order';
    ctrl.__setWhatsAppSender(async () => false);
    const sup = await Supplier.create({ restaurantId: RID, name: 'Anand', phone: '9876543210' });
    const id = await draftFor(sup);
    const res = await run(ctrl.sendOrder, req({ poId: id }, { via: 'whatsapp' }));
    assert.equal(res.statusCode, 502);
    const po = await PO.findById(id);
    assert.deepEqual([po.status, po.sentVia], ['draft', null]);
    ctrl.__setWhatsAppSender(null);
    delete process.env.META_WA_PO_TEMPLATE;
  });

  it('(c) a successful template send marks it sent via whatsapp', async () => {
    process.env.META_WA_PO_TEMPLATE = 'purchase_order';
    ctrl.__setWhatsAppSender(async () => true);
    const sup = await Supplier.create({ restaurantId: RID, name: 'Anand', phone: '9876543210' });
    const id = await draftFor(sup);
    const res = await run(ctrl.sendOrder, req({ poId: id }, { via: 'whatsapp' }));
    assert.equal(res.body.delivered, true);
    const po = await PO.findById(id);
    assert.deepEqual([po.status, po.sentVia], ['sent', 'whatsapp']);
    ctrl.__setWhatsAppSender(null);
    delete process.env.META_WA_PO_TEMPLATE;
  });

  it('(d) no supplier: send still returns the text for a share sheet, and no links', async () => {
    const id = await draftFor(null);
    const res = await run(ctrl.sendOrder, req({ poId: id }, { via: 'manual' }));
    assert.equal(res.body.delivered, false);
    assert.equal(res.body.waLink, null);
    assert.match(res.body.text, /Milk — 10 litre/);
  });

  it('(e) mark-sent only from draft; confirm only once sent', async () => {
    const id = await draftFor(null);
    const early = await run(ctrl.confirmOrder, req({ poId: id }, { expectedDeliveryAt: '2026-09-26' }));
    assert.equal(early.statusCode, 409);
    const sent = await run(ctrl.markSent, req({ poId: id }, { via: 'manual' }));
    assert.deepEqual([sent.body.status, sent.body.sentVia], ['sent', 'manual']);
    const again = await run(ctrl.markSent, req({ poId: id }, { via: 'manual' }));
    assert.equal(again.statusCode, 409);
    const conf = await run(ctrl.confirmOrder, req({ poId: id }, { expectedDeliveryAt: '2026-09-26' }));
    assert.ok(conf.body.confirmedAt);
    assert.equal(new Date(conf.body.expectedDeliveryAt).toISOString().slice(0, 10), '2026-09-26');
  });

  it('(f) confirm refuses a date that does not parse', async () => {
    const id = await draftFor(null);
    await run(ctrl.markSent, req({ poId: id }, { via: 'manual' }));
    const res = await run(ctrl.confirmOrder, req({ poId: id }, { expectedDeliveryAt: 'soon' }));
    assert.equal(res.statusCode, 400);
  });
});
```

`Restaurant` is not loaded in this test file, so `sendOrder` must tolerate a missing restaurant and use `'our restaurant'` as the name.

- [ ] **Step 6: Run them and confirm they fail.** `sendOrder is not a function`.

- [ ] **Step 7: Append the handlers** to `purchasing.controller.js`:

```js
import Restaurant from '../../models/Restaurant.js';
import { sendWhatsAppTemplate } from '../../services/whatsapp.service.js';
import { poMessageText, waLink, mailtoLink } from '../../services/v2/poMessage.js';

// Test seam: the real sender makes a network call to Meta.
let whatsappSender = null;
export function __setWhatsAppSender(fn) { whatsappSender = fn; }
const sendTemplate = (...args) => (whatsappSender || sendWhatsAppTemplate)(...args);

const SEND_VIA = new Set(['whatsapp', 'email', 'manual']);

/**
 * POST /purchasing/orders/:poId/send
 *
 * Free-form WhatsApp (sendWhatsApp) only reaches a number that messaged us in
 * the last 24 hours. A vendor almost never has, so the server sends only via
 * a pre-approved template, and only when META_WA_PO_TEMPLATE names one. In
 * every other case it hands back the text and share links. The owner sends
 * from their own phone, then confirms with mark-sent.
 * A PO is never marked sent on an unconfirmed send (spec §10).
 */
export async function sendOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const via = SEND_VIA.has(req.body?.via) ? req.body.via : 'manual';
    const po = await loadOwnedPo(restaurantId, req.params.poId);
    if (!po) return res.status(404).json({ error: 'Purchase order not found' });
    if (po.status !== 'draft') return res.status(409).json({ error: 'This order has already been sent' });

    const [restaurant, supplier] = await Promise.all([
      Restaurant.findById(restaurantId).select('name').lean().catch(() => null),
      po.supplierId ? Supplier.findOne({ _id: po.supplierId, restaurantId }).select('name phone email').lean() : null,
    ]);
    const restaurantName = restaurant?.name || 'our restaurant';
    const text = poMessageText({ restaurantName, poNumber: po.poNumber, lines: po.lines, notes: po.notes });
    const links = {
      waLink: waLink(supplier?.phone, text),
      mailto: mailtoLink(supplier?.email, `Order ${po.poNumber} from ${restaurantName}`, text),
    };

    const template = process.env.META_WA_PO_TEMPLATE;
    if (via === 'whatsapp' && template && supplier?.phone) {
      const itemsText = po.lines.map((l) => `${l.name} ${l.orderedQty} ${l.unit}`).join(', ');
      const ok = await sendTemplate(supplier.phone, template, [
        { type: 'body', parameters: [
          { type: 'text', text: restaurantName },
          { type: 'text', text: po.poNumber },
          { type: 'text', text: itemsText.slice(0, 900) },
        ] },
      ]);
      if (!ok) {
        return res.status(502).json({ error: 'WhatsApp did not accept the message. The order is still a draft. Send it from your phone instead.', text, ...links });
      }
      const sent = await PurchaseOrderV2.findOneAndUpdate(
        { _id: po._id, restaurantId, status: 'draft' },
        { $set: { status: 'sent', sentVia: 'whatsapp', sentAt: new Date() } },
        { new: true },
      );
      return res.json({ delivered: true, text, ...links, po: sent });
    }

    return res.json({ delivered: false, text, ...links, po });
  } catch (err) { next(err); }
}

/** POST /purchasing/orders/:poId/mark-sent — the owner says it went, after a share. */
export async function markSent(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const via = SEND_VIA.has(req.body?.via) ? req.body.via : 'manual';
    if (!isId(req.params.poId)) return res.status(404).json({ error: 'Purchase order not found' });
    const po = await PurchaseOrderV2.findOneAndUpdate(
      { _id: req.params.poId, restaurantId, status: 'draft' },
      { $set: { status: 'sent', sentVia: via, sentAt: new Date() } },
      { new: true },
    );
    if (po) return res.json(po);
    const exists = await PurchaseOrderV2.exists({ _id: req.params.poId, restaurantId });
    return exists
      ? res.status(409).json({ error: 'This order has already been sent' })
      : res.status(404).json({ error: 'Purchase order not found' });
  } catch (err) { next(err); }
}

/** POST /purchasing/orders/:poId/confirm — the vendor replied; record when it will arrive. */
export async function confirmOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const when = new Date(req.body?.expectedDeliveryAt);
    if (Number.isNaN(when.getTime())) return bad(res, 'Pick the delivery date');
    if (!isId(req.params.poId)) return res.status(404).json({ error: 'Purchase order not found' });
    const po = await PurchaseOrderV2.findOneAndUpdate(
      { _id: req.params.poId, restaurantId, status: { $in: ['sent', 'partial'] } },
      { $set: { confirmedAt: new Date(), expectedDeliveryAt: when } },
      { new: true },
    );
    if (po) return res.json(po);
    const exists = await PurchaseOrderV2.exists({ _id: req.params.poId, restaurantId });
    return exists
      ? res.status(409).json({ error: 'Send the order before confirming it' })
      : res.status(404).json({ error: 'Purchase order not found' });
  } catch (err) { next(err); }
}
```

Put the new `import` lines at the top of the file with the others, not in the middle.

- [ ] **Step 8: Mount the routes**

```js
router.post('/purchasing/orders/:poId/send', ...purchasingGuards, purchasing.sendOrder);
router.post('/purchasing/orders/:poId/mark-sent', ...purchasingGuards, purchasing.markSent);
router.post('/purchasing/orders/:poId/confirm', ...purchasingGuards, purchasing.confirmOrder);
```

- [ ] **Step 9: Run the tests and confirm they pass.**

Run: `cd server && node --test src/services/v2/poMessage.test.js src/controllers/v2/purchasing.controller.test.js`
Expected: all pass.

- [ ] **Step 10: Mutation check.** In the `!ok` branch, add `await PurchaseOrderV2.updateOne({ _id: po._id }, { $set: { status: 'sent' } });` before the return. Test `(b)` must go red. Revert.

- [ ] **Step 11: Commit**

```bash
git add server/src/services/v2/poMessage.js server/src/services/v2/poMessage.test.js server/src/controllers/v2/purchasing.controller.js server/src/controllers/v2/purchasing.controller.test.js server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory-v2): send a PO honestly: share link by default, template only when approved"
```

---

### Task 7: Receive: where stock and price land

**Files:**
- Create: `server/src/controllers/v2/purchaseReceive.controller.js`
- Create: `server/src/controllers/v2/purchaseReceive.controller.test.js`
- Modify: `server/src/routes/v2/stock.routes.js`

**Interfaces:**
- Consumes: `applyStockChange`, `verifyLedgerInvariant` (the ledger), `PurchaseOrderV2`, `totalOf` (Task 5), and the `Expense` model (`server/src/models/Expense.js`).
- `POST /purchasing/orders/:poId/receive` body:
  `{ receiveSeq: number, lines: [{ lineId, arrived: number ≥0, damaged?: number ≥0, unitCost?: number ≥0 }], paymentMode?: 'cash', expenseCategoryId? }`
  - `arrived` is the good stock arriving **now**, in stock units. `damaged` is recorded but never enters stock.
  - Allowed from `draft | sent | partial`. A draft can be received directly, which covers the "bought at the market, recording it" case.
  - The response is the updated PO. A stale `receiveSeq`, or a PO that is cancelled or already received, gets 409 `{ error: 'This order changed — reopen it' }` and moves nothing.
- Status after a receipt: `received` when every line has `receivedQty ≥ orderedQty`, otherwise `partial`.

- [ ] **Step 1: Write the failing tests**

```js
// server/src/controllers/v2/purchaseReceive.controller.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, PO, Expense, ctrl, ledger, poMod;
const RID = new mongoose.Types.ObjectId();
const USER = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'poReceiveTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  poMod = await import('../../models/v2/PurchaseOrder.js');
  PO = poMod.default;
  Expense = (await import('../../models/Expense.js')).default;
  ctrl = await import('./purchaseReceive.controller.js');
  ledger = await import('../../services/v2/stockLedger.service.js');
  await PO.init();
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([Ingredient.deleteMany({}), StockLog.deleteMany({}), PO.deleteMany({}), Expense.deleteMany({})]);
});

const mockRes = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const req = (poId, body) => ({ params: { restaurantId: String(RID), poId: String(poId) }, body, query: {}, user: { restaurantId: String(RID), id: String(USER), name: 'Owner', role: 'owner' } });
const receive = async (poId, body) => { const res = mockRes(); await ctrl.receiveOrder(req(poId, body), res, (e) => { throw e; }); return res; };
async function assertInvariant() {
  const r = await ledger.verifyLedgerInvariant(RID);
  assert.equal(r.ok, true, `ledger drift: ${JSON.stringify(r.mismatches)}`);
}

async function setup({ ordered = 10, cost = 50, status = 'sent' } = {}) {
  const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', cost: 50 });
  const po = await poMod.createWithNumber({
    restaurantId: RID, status,
    lines: [{ ingredientId: ing._id, name: 'Milk', unit: 'litre', orderedQty: ordered, unitCost: cost }],
  });
  return { ing, po, lineId: String(po.lines[0]._id) };
}

describe('receiveOrder', () => {
  it('(a) exact delivery: stock up by the amount, PO received, one purchase row tagged to the PO', async () => {
    const { ing, po, lineId } = await setup();
    const res = await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 10 }] });
    assert.equal(res.body.status, 'received');
    assert.equal(res.body.lines[0].receivedQty, 10);
    assert.equal((await Ingredient.findById(ing._id)).stock, 10);
    const rows = await StockLog.find({ ingredientId: ing._id }).lean();
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0].type, rows[0].referenceType, String(rows[0].referenceId), rows[0].quantity],
      ['purchase', 'purchase_order', String(po._id), 10]);
    await assertInvariant();
  });

  it('(b) short delivery leaves the PO partial; the rest arriving later completes it', async () => {
    const { ing, po, lineId } = await setup();
    const first = await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 6 }] });
    assert.equal(first.body.status, 'partial');
    const second = await receive(po._id, { receiveSeq: 1, lines: [{ lineId, arrived: 4 }] });
    assert.equal(second.body.status, 'received');
    assert.equal(second.body.lines[0].receivedQty, 10);
    assert.equal((await Ingredient.findById(ing._id)).stock, 10, 'incremental, never re-added');
    await assertInvariant();
  });

  it('(c) over delivery is accepted as it arrived', async () => {
    const { ing, po, lineId } = await setup();
    const res = await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 12 }] });
    assert.equal(res.body.status, 'received');
    assert.equal((await Ingredient.findById(ing._id)).stock, 12);
    await assertInvariant();
  });

  it('(d) damaged is recorded but never enters stock', async () => {
    const { ing, po, lineId } = await setup();
    const res = await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 8, damaged: 2 }] });
    assert.equal(res.body.lines[0].damagedQty, 2);
    assert.equal(res.body.status, 'partial', 'damaged goods do not count as received');
    assert.equal((await Ingredient.findById(ing._id)).stock, 8);
    await assertInvariant();
  });

  it('(e) a changed price writes exactly one costHistory row and updates cost', async () => {
    const { ing, po, lineId } = await setup();
    await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 10, unitCost: 55 }] });
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.cost, 55);
    assert.equal(after.costHistory.length, 1);
    assert.equal(after.costHistory[0].source, 'purchase_order');
  });

  it('(f) an unchanged price writes no costHistory row', async () => {
    const { ing, po, lineId } = await setup();
    await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 10, unitCost: 50 }] });
    assert.equal((await Ingredient.findById(ing._id).lean()).costHistory.length, 0);
  });

  it('(g) a double submit with the same receiveSeq moves stock once', async () => {
    const { ing, po, lineId } = await setup();
    const body = { receiveSeq: 0, lines: [{ lineId, arrived: 10 }] };
    const [a, b] = await Promise.all([receive(po._id, body), receive(po._id, body)]);
    assert.deepEqual([a.statusCode, b.statusCode].sort(), [200, 409]);
    assert.equal((await Ingredient.findById(ing._id)).stock, 10);
    assert.equal(await StockLog.countDocuments({ ingredientId: ing._id }), 1);
    await assertInvariant();
  });

  it('(h) an ingredient deactivated since the draft refuses the whole receipt, naming it', async () => {
    const { ing, po, lineId } = await setup();
    await Ingredient.updateOne({ _id: ing._id }, { $set: { isActive: false } });
    const res = await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 10 }] });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /Milk/);
    assert.equal(await StockLog.countDocuments(), 0);
    assert.equal((await PO.findById(po._id)).receiveSeq, 0, 'a refused receipt does not consume the sequence');
  });

  it('(i) a cancelled or received PO refuses with 409 and moves nothing', async () => {
    for (const status of ['cancelled', 'received']) {
      await StockLog.deleteMany({});
      const { po, lineId } = await setup({ status });
      const res = await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 1 }] });
      assert.equal(res.statusCode, 409, status);
      assert.equal(await StockLog.countDocuments(), 0);
    }
  });

  it('(j) bad input: negative, non-number, unknown line, nothing arriving', async () => {
    const { po, lineId } = await setup();
    for (const lines of [
      [{ lineId, arrived: -1 }],
      [{ lineId, arrived: 'ten' }],
      [{ lineId: String(new mongoose.Types.ObjectId()), arrived: 1 }],
      [{ lineId, arrived: 0 }],
      [{ lineId, arrived: 1, unitCost: -5 }],
    ]) {
      const res = await receive(po._id, { receiveSeq: 0, lines });
      assert.equal(res.statusCode, 400, JSON.stringify(lines));
    }
    assert.equal(await StockLog.countDocuments(), 0);
  });

  it('(k) paying cash books one approved expense linked to the PO', async () => {
    const { po, lineId } = await setup();
    const catId = new mongoose.Types.ObjectId();
    const res = await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 10 }], paymentMode: 'cash', expenseCategoryId: String(catId) });
    assert.equal(res.body.paymentStatus, 'paid');
    const exp = await Expense.findById(res.body.paidExpenseId).lean();
    assert.equal(exp.amount, 500);
    assert.equal(String(exp.poId), String(po._id));
    assert.equal(exp.inventoryItems?.length || 0, 0, 'the PO already moved the stock; the expense must not move it again');
  });
});
```

- [ ] **Step 2: Run them and confirm they fail.** `cd server && node --test src/controllers/v2/purchaseReceive.controller.test.js` → module not found.

- [ ] **Step 3: Implement**

```js
// server/src/controllers/v2/purchaseReceive.controller.js
import mongoose from 'mongoose';
import Ingredient from '../../models/v2/Ingredient.js';
import Expense from '../../models/Expense.js';
import PurchaseOrderV2 from '../../models/v2/PurchaseOrder.js';
import { applyStockChange } from '../../services/v2/stockLedger.service.js';
import { assertRestaurantMatch } from './stock.controller.js';
import { totalOf } from './purchasing.controller.js';

const COST_HISTORY_LIMIT = 50;
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const bad = (res, error) => res.status(400).json({ error });
const STALE = 'This order changed — reopen it';

/**
 * POST /purchasing/orders/:poId/receive — Part B spec §4.4.
 *
 * Order of operations, and why:
 *  1. Validate everything: numbers, lines, and that every ingredient is still
 *     live. Nothing has been written yet, so a refusal costs nothing.
 *  2. Claim the receipt by bumping receiveSeq, conditional on the value the
 *     client read and on an open status. Two taps, two tabs, or a stale sheet:
 *     exactly one wins, and the rest get 409 before touching stock (D6).
 *  3. Move stock: one applyStockChange call for all lines.
 *  4. Record the receipt on the PO (receivedQty += arrived).
 *  5. Record price changes in costHistory. Ledger before cost, as in addStock:
 *     a stale price is recoverable, and stock missing its row is not.
 *  6. Book a cash expense if asked.
 * If step 3 throws after step 2, the sequence has advanced and nothing moved.
 * The client refetches and retries with the new seq. Nothing is double-counted.
 */
export async function receiveOrder(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (!mongoose.Types.ObjectId.isValid(String(req.params.poId))) return res.status(404).json({ error: 'Purchase order not found' });
    const po = await PurchaseOrderV2.findOne({ _id: req.params.poId, restaurantId }).lean();
    if (!po) return res.status(404).json({ error: 'Purchase order not found' });
    if (!['draft', 'sent', 'partial'].includes(po.status)) return res.status(409).json({ error: STALE });

    const seq = Number(req.body?.receiveSeq);
    if (!Number.isInteger(seq)) return bad(res, 'Reopen the order and try again');

    // 1. Validate.
    const input = Array.isArray(req.body?.lines) ? req.body.lines : [];
    const lineById = new Map(po.lines.map((l) => [String(l._id), l]));
    const receipt = [];
    const seen = new Set();
    for (const r of input) {
      const line = lineById.get(String(r?.lineId));
      if (!line) return bad(res, 'An item on this receipt is not on the order');
      if (seen.has(String(r.lineId))) return bad(res, 'An item appears twice on this receipt');
      seen.add(String(r.lineId));
      const arrived = Number(r.arrived ?? 0);
      const damaged = Number(r.damaged ?? 0);
      if (!Number.isFinite(arrived) || arrived < 0) return bad(res, `Enter how much ${line.name} arrived`);
      if (!Number.isFinite(damaged) || damaged < 0) return bad(res, `Enter how much ${line.name} was damaged`);
      let unitCost = null;
      if (r.unitCost !== undefined && r.unitCost !== null && r.unitCost !== '') {
        unitCost = Number(r.unitCost);
        if (!Number.isFinite(unitCost) || unitCost < 0) return bad(res, `Price for ${line.name} cannot be negative`);
      }
      if (arrived === 0 && damaged === 0) continue;
      receipt.push({ line, arrived: round3(arrived), damaged: round3(damaged), unitCost });
    }
    if (receipt.length === 0) return bad(res, 'Nothing to receive. Enter what arrived.');

    const ids = receipt.filter((r) => r.arrived > 0).map((r) => r.line.ingredientId);
    const live = await Ingredient.find({ _id: { $in: ids }, restaurantId, isActive: true }).select('_id cost').lean();
    const liveById = new Map(live.map((i) => [String(i._id), i]));
    const gone = receipt.find((r) => r.arrived > 0 && !liveById.has(String(r.line.ingredientId)));
    if (gone) return bad(res, `${gone.line.name} has been deleted. Remove it from the order, or restore it, then receive.`);

    // 2. Claim.
    const claimed = await PurchaseOrderV2.findOneAndUpdate(
      { _id: po._id, restaurantId, receiveSeq: seq, status: { $in: ['draft', 'sent', 'partial'] } },
      { $inc: { receiveSeq: 1 } },
      { new: true },
    );
    if (!claimed) return res.status(409).json({ error: STALE });

    // 3. Stock.
    const changes = receipt.filter((r) => r.arrived > 0).map((r) => ({ ingredientId: r.line.ingredientId, delta: r.arrived }));
    if (changes.length) {
      await applyStockChange(restaurantId, changes, {
        type: 'purchase',
        referenceType: 'purchase_order',
        referenceId: po._id,
        performedBy: req.user?.id,
        note: `Received on ${po.poNumber}`,
      });
    }

    // 4. The PO. Built from the claimed doc, so it reflects the receipt that won.
    const byLine = new Map(receipt.map((r) => [String(r.line._id), r]));
    const lines = claimed.lines.map((l) => {
      const r = byLine.get(String(l._id));
      if (!r) return l.toObject();
      return {
        ...l.toObject(),
        receivedQty: round3((l.receivedQty || 0) + r.arrived),
        damagedQty: round3((l.damagedQty || 0) + r.damaged),
        unitCost: r.unitCost ?? l.unitCost,
      };
    });
    const done = lines.every((l) => (l.receivedQty || 0) >= (l.orderedQty || 0));
    let updated = await PurchaseOrderV2.findOneAndUpdate(
      { _id: po._id, restaurantId },
      { $set: { lines, status: done ? 'received' : 'partial', receivedAt: new Date(), totalAmount: totalOf(lines) } },
      { new: true },
    );

    // 5. Price. Only for lines where something arrived and the price moved.
    for (const r of receipt) {
      if (r.arrived <= 0 || r.unitCost === null) continue;
      const ing = liveById.get(String(r.line.ingredientId));
      if ((Number(ing?.cost) || 0) === r.unitCost) continue;
      await Ingredient.updateOne(
        { _id: r.line.ingredientId, restaurantId },
        {
          $set: { cost: r.unitCost },
          $push: { costHistory: { $each: [{ cost: r.unitCost, at: new Date(), source: 'purchase_order', performedBy: req.user?.id }], $slice: -COST_HISTORY_LIMIT } },
        },
      );
    }

    // 6. Cash. Mirrors legacy receivePurchaseOrder (inventory.controller.js). No inventoryItems:
    //    the PO already moved the stock, and an expense with inventoryItems would move it again.
    if (req.body?.paymentMode === 'cash' && updated.paymentStatus !== 'paid' && Number(updated.totalAmount) > 0) {
      const now = new Date();
      const name = req.user?.name || req.user?.email || '';
      const catId = mongoose.Types.ObjectId.isValid(String(req.body.expenseCategoryId || '')) ? req.body.expenseCategoryId : null;
      const exp = await Expense.create({
        restaurantId, type: 'expense', amount: Math.round(Number(updated.totalAmount) * 100) / 100,
        occurredAt: now, category: catId, paymentMode: 'cash', paidTo: '',
        supplierId: updated.supplierId || null, poId: updated._id,
        spentBy: { staffId: null, name },
        recordedBy: { userId: req.user?.id || null, name, role: req.user?.role || '' },
        approval: { status: 'approved', by: req.user?.id || null, byName: name, at: now, note: '' },
        notes: `Cash payment for ${updated.poNumber}`,
      });
      updated = await PurchaseOrderV2.findOneAndUpdate(
        { _id: po._id, restaurantId },
        { $set: { paymentStatus: 'paid', paidExpenseId: exp._id } },
        { new: true },
      );
    }

    res.json(updated);
  } catch (err) { next(err); }
}
```

- [ ] **Step 4: Mount the route**

```js
import * as purchaseReceive from '../../controllers/v2/purchaseReceive.controller.js';
router.post('/purchasing/orders/:poId/receive', ...purchasingGuards, purchaseReceive.receiveOrder);
```

- [ ] **Step 5: Run the tests and confirm they pass.** Same command. Expected: 11 pass.

   If `(k)` fails because `Expense` requires a field this fixture omits, read `server/src/models/Expense.js` and supply the field in the handler, the way legacy does. Do **not** weaken the test.

- [ ] **Step 6: Mutation checks** (revert each after it goes red):
  - Drop `receiveSeq: seq,` from the claim filter: `(g)` goes red.
  - Change `receivedQty: round3((l.receivedQty || 0) + r.arrived)` to `r.arrived`: `(b)`'s final `receivedQty` goes red.
  - Remove the `=== r.unitCost) continue`: `(f)` goes red.
  - Move the `gone` check after the claim: `(h)`'s `receiveSeq` assertion goes red.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/v2/purchaseReceive.controller.js server/src/controllers/v2/purchaseReceive.controller.test.js server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory-v2): receive a PO line by line through the ledger"
```

---

### Task 8: Expense stock lines on a v2 outlet

**Files:**
- Modify: `server/src/controllers/expenses.controller.js` (create ~lines 60–90 and ~165–180; void ~250–285)
- Modify: `server/src/controllers/inventory.controller.js:33` (the default refusal message only)
- Create: `server/src/controllers/expenses.v2stock.test.js`

**Interfaces:**
- Consumes: `isInventoryV2` (already imported, line 12), `applyStockChange`, `IngredientV2`.
- Behaviour: on a v2 outlet, `inventoryItems[].ingredientId` must be `ingredients_v2` ids.
  - Create writes one `purchase` row per line, with `referenceType: 'expense'` and `referenceId: expense._id`.
  - Void writes the negative `purchase` rows, with `referenceType: 'expense_void'` (D7).
  - Legacy outlets are unchanged.

- [ ] **Step 1: Read the current void path end to end** (`sed -n '240,300p' server/src/controllers/expenses.controller.js`). Note the exact variable names (`target`, `updated`, `invItems`) and the legacy `updateIngredientStock` call. The edits below replace only those calls.

- [ ] **Step 2: Write the failing tests**

```js
// server/src/controllers/expenses.v2stock.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, IngredientV2, StockLogV2, Expense, ctrl, flag, ledger;

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'expensesV2StockTest' });
  Restaurant = (await import('../models/Restaurant.js')).default;
  IngredientV2 = (await import('../models/v2/Ingredient.js')).default;
  StockLogV2 = (await import('../models/v2/StockLog.js')).default;
  Expense = (await import('../models/Expense.js')).default;
  ctrl = await import('./expenses.controller.js');
  flag = await import('../services/v2/inventoryFlag.js');
  ledger = await import('../services/v2/stockLedger.service.js');
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([Restaurant.deleteMany({}), IngredientV2.deleteMany({}), StockLogV2.deleteMany({}), Expense.deleteMany({})]);
  flag.__clearFlagCache();
});

const owner = () => ({ name: 'O', email: `o-${Math.random()}@x.com`, phone: '9999999999', passwordHash: 'x' });
const mockRes = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const req = (rid, body, params = {}) => ({
  params: { restaurantId: String(rid), ...params }, body, query: {},
  user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), role: 'owner', name: 'Owner' },
});

describe('expense stock lines on a v2 outlet', () => {
  it('(a) create adds stock through the v2 ledger, tagged to the expense', async () => {
    const r = await Restaurant.create({ name: 'V2', owner: owner(), flags: { inventoryV2: true } });
    const ing = await IngredientV2.create({ restaurantId: r._id, name: 'Sugar', unit: 'kg' });
    const res = mockRes();
    await ctrl.createExpense(req(r._id, {
      type: 'expense', paymentMode: 'cash', category: String(new mongoose.Types.ObjectId()),
      inventoryItems: [{ ingredientId: String(ing._id), quantity: 5, amount: 250 }],
    }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    assert.equal((await IngredientV2.findById(ing._id)).stock, 5);
    const row = await StockLogV2.findOne({ ingredientId: ing._id }).lean();
    assert.deepEqual([row.type, row.referenceType, String(row.referenceId)], ['purchase', 'expense', String(res.body._id)]);
    assert.equal((await ledger.verifyLedgerInvariant(r._id)).ok, true);
  });

  it('(b) a legacy ingredient id on a v2 outlet is refused, not silently written to legacy', async () => {
    const r = await Restaurant.create({ name: 'V2', owner: owner(), flags: { inventoryV2: true } });
    const res = mockRes();
    await ctrl.createExpense(req(r._id, {
      type: 'expense', paymentMode: 'cash', category: String(new mongoose.Types.ObjectId()),
      inventoryItems: [{ ingredientId: String(new mongoose.Types.ObjectId()), quantity: 1, amount: 10 }],
    }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.equal(await Expense.countDocuments(), 0);
  });

  it('(c) void reverses with a negative purchase row tagged expense_void; the invariant holds', async () => {
    const r = await Restaurant.create({ name: 'V2', owner: owner(), flags: { inventoryV2: true } });
    const ing = await IngredientV2.create({ restaurantId: r._id, name: 'Sugar', unit: 'kg' });
    const made = mockRes();
    await ctrl.createExpense(req(r._id, {
      type: 'expense', paymentMode: 'cash', category: String(new mongoose.Types.ObjectId()),
      inventoryItems: [{ ingredientId: String(ing._id), quantity: 5, amount: 250 }],
    }), made, (e) => { throw e; });
    const voided = mockRes();
    await ctrl.voidExpense(req(r._id, { reason: 'wrong entry' }, { expenseId: String(made.body._id) }), voided, (e) => { throw e; });
    assert.equal((await IngredientV2.findById(ing._id)).stock, 0);
    const rev = await StockLogV2.findOne({ referenceType: 'expense_void' }).lean();
    assert.deepEqual([rev.type, rev.quantity], ['purchase', -5]);
    assert.equal((await ledger.verifyLedgerInvariant(r._id)).ok, true);
  });
});
```

Before running, check the real handler names and param names: `grep -n "^export async function" server/src/controllers/expenses.controller.js`. If void is not called `voidExpense`, or its param is not `expenseId`, change the test to match the code. Do not rename the code.

- [ ] **Step 3: Run it and confirm it fails.** `cd server && node --test src/controllers/expenses.v2stock.test.js`. Expected: `(a)` fails with 409 "This outlet is on the new inventory…".

- [ ] **Step 4: Implement the create branch.** Replace `if (await refuseIfInventoryV2(restaurantId, res)) return;` (~line 70) with:

```js
      const onV2 = await isInventoryV2(restaurantId);
```

Then change the ingredient lookup a few lines below from `Ingredient.find(...)` to:

```js
      const IngModel = onV2 ? IngredientV2 : Ingredient;
      const ings = await IngModel.find({ _id: { $in: uniqIds }, restaurantId, ...(onV2 ? { isActive: true } : {}) }).select('name unit').lean();
```

Make `onV2` visible at the stock-write site: declare `let onV2 = false;` next to `let inventoryItems = null;`, and assign it inside the block. At the stock-write site (~line 172, `if (inventoryItems && inventoryItems.length)`), wrap the existing `updateIngredientStock` call:

```js
      if (onV2) {
        await applyStockChange(
          restaurantId,
          inventoryItems.map((i) => ({ ingredientId: i.ingredientId, delta: i.quantity })),
          { type: 'purchase', referenceType: 'expense', referenceId: created._id, performedBy: req.user?.id, note: `Stock purchase (expense ${created._id})` },
        );
      } else {
        // existing updateIngredientStock(...) call, unchanged
      }
```

Add the imports:

```js
import IngredientV2 from '../models/v2/Ingredient.js';
import { applyStockChange } from '../services/v2/stockLedger.service.js';
```

- [ ] **Step 5: Implement the void branch.** Replace the `refuseIfInventoryV2` call in void (~line 259) with `const onV2 = await isInventoryV2(restaurantId);`. At the reversal site (~line 320, `updateIngredientStock(... referenceType: 'expense_void' ...)`), wrap it the same way:

```js
        if (onV2) {
          await applyStockChange(
            restaurantId,
            invItems.map((i) => ({ ingredientId: i.ingredientId, delta: -Math.abs(Number(i.quantity) || 0) })),
            // D7: a negative PURCHASE, so the Purchased column nets to what was really bought.
            { type: 'purchase', referenceType: 'expense_void', referenceId: updated._id, performedBy: req.user?.id, note: `Reversed stock purchase (expense ${updated._id})` },
          );
        } else {
          // existing updateIngredientStock(...) call, unchanged
        }
```

Delete the now-unused local `refuseIfInventoryV2` function from `expenses.controller.js`, but only if `grep -n refuseIfInventoryV2 server/src/controllers/expenses.controller.js` shows no other caller.

- [ ] **Step 6: Point the legacy refusal at the new screens.** In `inventory.controller.js:33`, change the default message to:

```js
'This outlet is on the new inventory. Record deliveries from Order supplies, or with Add stock on All stock.'
```

Then run `grep -rn "Use All stock — Add stock" server/src` and update any test that asserts the old string.

- [ ] **Step 7: Run the tests and confirm they pass.**

Run: `cd server && node --test src/controllers/expenses.v2stock.test.js src/controllers/v2/legacyRefusal.test.js && npx vitest run src/models/expense.test.js`
Expected: all pass. If any existing expense suite is `node:test`, run it with `node --test` instead. Check the first import line of the file to see which it is.

- [ ] **Step 8: Commit**

```bash
git add server/src/controllers/expenses.controller.js server/src/controllers/inventory.controller.js server/src/controllers/expenses.v2stock.test.js
git commit -m "feat(inventory-v2): expense stock purchases move v2 stock instead of refusing"
```

---

### Task 9: Carry open legacy POs across at migration

**Files:**
- Modify: `server/src/scripts/migrate-inventory-v2.js` (new `migratePurchaseOrders`; wire it into `runMigration` after `migrateLedger`; add it to `rollback`)
- Create: `server/src/scripts/migrate-inventory-v2.purchasing.test.js`

**Interfaces:**
- Produces: `migratePurchaseOrders(restaurantId) → Promise<{ copied: number, skipped: Array<{ poNumber, reason }> }>`. Idempotent through `legacyId`.
- Only `draft|sent|partial` are copied. Lines whose ingredient has no v2 twin are dropped and reported. A PO with no mappable lines is skipped and reported.
- `rollback` also deletes `purchaseorders_v2` rows **that carry a legacyId**. Organic POs are never deleted, for the same reason as organic ingredients.

- [ ] **Step 1: Write the failing test**

```js
// server/src/scripts/migrate-inventory-v2.purchasing.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, LegacyPO, PO, IngredientV2, mig;
const RID = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'migratePoTest' });
  LegacyPO = (await import('../models/PurchaseOrder.js')).default;
  PO = (await import('../models/v2/PurchaseOrder.js')).default;
  IngredientV2 = (await import('../models/v2/Ingredient.js')).default;
  mig = await import('./migrate-inventory-v2.js');
  await PO.init();
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Promise.all([LegacyPO.deleteMany({}), PO.deleteMany({}), IngredientV2.deleteMany({})]); });

async function twin(name) {
  const legacyId = new mongoose.Types.ObjectId();
  const v2 = await IngredientV2.create({ restaurantId: RID, name, unit: 'kg', legacyId, legacySource: 'ingredient' });
  return { legacyId, v2 };
}

describe('migratePurchaseOrders', () => {
  it('(a) copies open POs with mapped ingredient ids, keeps number and received qty; skips closed ones', async () => {
    const rice = await twin('Rice');
    await LegacyPO.create({ restaurantId: RID, poNumber: 'PO-0003', status: 'partial',
      items: [{ ingredientId: rice.legacyId, ingredientName: 'Rice', orderedQty: 50, receivedQty: 20, unitCost: 40 }] });
    await LegacyPO.create({ restaurantId: RID, poNumber: 'PO-0002', status: 'received',
      items: [{ ingredientId: rice.legacyId, orderedQty: 1, receivedQty: 1 }] });
    const out = await mig.migratePurchaseOrders(RID);
    assert.equal(out.copied, 1);
    const v2 = await PO.findOne({ restaurantId: RID }).lean();
    assert.equal(v2.poNumber, 'PO-0003');
    assert.equal(v2.status, 'partial');
    assert.equal(String(v2.lines[0].ingredientId), String(rice.v2._id));
    assert.equal(v2.lines[0].receivedQty, 20);
  });

  it('(b) is idempotent', async () => {
    const rice = await twin('Rice');
    await LegacyPO.create({ restaurantId: RID, poNumber: 'PO-0001', status: 'sent', items: [{ ingredientId: rice.legacyId, orderedQty: 5 }] });
    await mig.migratePurchaseOrders(RID);
    const second = await mig.migratePurchaseOrders(RID);
    assert.equal(second.copied, 0);
    assert.equal(await PO.countDocuments(), 1);
  });

  it('(c) an unmapped line is dropped and reported; an all-unmapped PO is skipped and reported', async () => {
    const rice = await twin('Rice');
    await LegacyPO.create({ restaurantId: RID, poNumber: 'PO-0001', status: 'sent', items: [
      { ingredientId: rice.legacyId, orderedQty: 5 },
      { ingredientId: new mongoose.Types.ObjectId(), ingredientName: 'Ghost', orderedQty: 1 },
    ] });
    await LegacyPO.create({ restaurantId: RID, poNumber: 'PO-0002', status: 'draft', items: [
      { ingredientId: new mongoose.Types.ObjectId(), ingredientName: 'Ghost', orderedQty: 1 },
    ] });
    const out = await mig.migratePurchaseOrders(RID);
    assert.equal(out.copied, 1);
    assert.deepEqual(out.skipped.map((s) => s.poNumber).sort(), ['PO-0001', 'PO-0002']);
  });

  it('(d) rollback removes migrated POs but never an organic one', async () => {
    const rice = await twin('Rice');
    await LegacyPO.create({ restaurantId: RID, poNumber: 'PO-0001', status: 'sent', items: [{ ingredientId: rice.legacyId, orderedQty: 5 }] });
    await mig.migratePurchaseOrders(RID);
    await PO.create({ restaurantId: RID, poNumber: 'PO-0099', lines: [{ ingredientId: rice.v2._id, orderedQty: 1 }] });
    await mig.rollback(RID);
    assert.deepEqual((await PO.find({ restaurantId: RID }).lean()).map((p) => p.poNumber), ['PO-0099']);
  });
});
```

- [ ] **Step 2: Run it and confirm it fails.** `migratePurchaseOrders is not a function`.

- [ ] **Step 3: Implement.** Add these imports at the top of `migrate-inventory-v2.js`, next to the existing model imports:

```js
import LegacyPurchaseOrder from '../models/PurchaseOrder.js';
import PurchaseOrderV2 from '../models/v2/PurchaseOrder.js';
```

Add after `migrateLedger`:

```js
/**
 * Slice 6, D10: an order still on its way at cutover must be receivable
 * afterwards, so open POs move across. Received and cancelled POs are history.
 * They stay in legacy, and Reports (Slice 7) reads them there.
 */
export async function migratePurchaseOrders(restaurantId) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const idMap = await buildIdMap(rid);
  const done = new Set((await PurchaseOrderV2.find({ restaurantId: rid, legacyId: { $exists: true } }).select('legacyId').lean())
    .map((p) => String(p.legacyId)));
  const open = await LegacyPurchaseOrder.find({ restaurantId: rid, status: { $in: ['draft', 'sent', 'partial'] } }).lean();

  let copied = 0;
  const skipped = [];
  for (const po of open) {
    if (done.has(String(po._id))) continue;
    const lines = [];
    const dropped = [];
    for (const it of po.items || []) {
      const v2Id = idMap.get(String(it.ingredientId));
      if (!v2Id) { dropped.push(it.ingredientName || String(it.ingredientId)); continue; }
      lines.push({
        ingredientId: v2Id, name: it.ingredientName || '',
        orderedQty: Number(it.orderedQty) || 0, receivedQty: Number(it.receivedQty) || 0, unitCost: Number(it.unitCost) || 0,
      });
    }
    if (dropped.length) skipped.push({ poNumber: po.poNumber, reason: `No v2 ingredient for: ${dropped.join(', ')}` });
    if (!lines.length) continue;
    await PurchaseOrderV2.create({
      restaurantId: rid, supplierId: po.supplierId || null, poNumber: po.poNumber || `PO-L${String(po._id).slice(-6)}`,
      status: po.status, lines, totalAmount: Number(po.totalAmount) || 0,
      sentAt: po.sentAt || null, expectedDeliveryAt: po.expectedDeliveryAt || null, receivedAt: po.receivedAt || null,
      paymentStatus: po.paymentStatus || 'unpaid', paidExpenseId: po.paidExpenseId || null, notes: po.notes,
      legacyId: po._id,
    });
    copied += 1;
  }
  return { copied, skipped };
}
```

Fill the `name`/`unit` snapshots from the v2 ingredient: after building `lines`, run one `IngredientV2.find({ _id: { $in: lines.map((l) => l.ingredientId) } }).select('name unit packSize purchaseUnit')`, then fill `name`, `unit`, `packSize` and `purchaseUnit` onto each line.

In `rollback`, add to the `Promise.all`:

```js
    PurchaseOrderV2.deleteMany({ restaurantId: rid, legacyId: { $exists: true } }),
```

Then include `purchaseOrders: …deletedCount || 0` in `removed`.

In `runMigration`, after the final ledger verify passes, call `const purchaseOrders = await migratePurchaseOrders(restaurantId);` and include `purchaseOrders` in the returned report. Read the CLI wrapper (`grep -n "runMigration" server/src/scripts/*.js`) and print `purchaseOrders.skipped` in its output, so the operator sees the dropped lines.

- [ ] **Step 4: Run it and confirm it passes**, plus the existing migration suites:

Run: `cd server && node --test src/scripts/migrate-inventory-v2.purchasing.test.js $(ls src/scripts/migrate-inventory-v2*.test.js)`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add server/src/scripts/migrate-inventory-v2.js server/src/scripts/migrate-inventory-v2.purchasing.test.js
git commit -m "feat(inventory-v2): migration carries open purchase orders across"
```

---

### Task 10: Client API and pack math

**Files:**
- Create: `client/src/api/purchasingV2.js`
- Create: `client/src/pages/owner/inventory/v2/purchasing/packMath.js`
- Create: `client/src/pages/owner/inventory/v2/purchasing/__tests__/packMath.test.js`

**Interfaces:**
- Produces: `listSuggestions, listOrders, getOrder, createOrder, updateOrder, cancelOrder, sendOrder, markSent, confirmOrder, receiveOrder`. Each is `(rid, [id], [body]) → axios promise`.
- Produces: `toStockQty(packs, packSize)`, `toPacks(qty, packSize) → number|null`, `perUnitCost(pricePerPack, packSize)`, `perPackCost(unitCost, packSize)`. All round to 3 dp for quantity and 2 dp for money.

- [ ] **Step 1: Write the failing test**

```js
// client/src/pages/owner/inventory/v2/purchasing/__tests__/packMath.test.js
import { describe, it, expect } from 'vitest';
import { toStockQty, toPacks, perUnitCost, perPackCost } from '../packMath.js';

describe('packMath', () => {
  it('(a) packs ↔ stock units', () => {
    expect(toStockQty(2, 9.6)).toBe(19.2);
    expect(toPacks(19.2, 9.6)).toBe(2);
    expect(toPacks(20, 9.6)).toBeNull(); // not a whole number of packs
    expect(toPacks(5, null)).toBeNull();
  });

  it('(b) ₹480 for a 9.6 kg sack is ₹50 per kg, not ₹480 per kg', () => {
    expect(perUnitCost(480, 9.6)).toBe(50);
    expect(perPackCost(50, 9.6)).toBe(480);
  });

  it('(c) with no pack size, the price is already per unit', () => {
    expect(perUnitCost(60, null)).toBe(60);
  });
});
```

- [ ] **Step 2: Run it and confirm it fails.** `cd client && npx vitest run src/pages/owner/inventory/v2/purchasing` → cannot resolve.

- [ ] **Step 3: Implement**

```js
// client/src/pages/owner/inventory/v2/purchasing/packMath.js
/**
 * The server stores every PO quantity and price in STOCK units (plan D5).
 * Vendors think in packs. These four functions are the only place the two
 * meet. Keep all conversion here, so a screen never divides by the wrong thing.
 */
const r3 = (n) => Math.round(n * 1000) / 1000;
const r2 = (n) => Math.round(n * 100) / 100;
const size = (s) => (Number(s) > 0 ? Number(s) : null);

export const toStockQty = (packs, packSize) => r3((Number(packs) || 0) * (size(packSize) || 1));
export function toPacks(qty, packSize) {
  const s = size(packSize);
  if (!s) return null;
  const p = r3((Number(qty) || 0) / s);
  return Number.isInteger(p) ? p : null;
}
export const perUnitCost = (pricePerPack, packSize) => r2((Number(pricePerPack) || 0) / (size(packSize) || 1));
export const perPackCost = (unitCost, packSize) => r2((Number(unitCost) || 0) * (size(packSize) || 1));
```

```js
// client/src/api/purchasingV2.js
import axios from './axiosInstance.js';

/** Purchasing on inventory v2. Legacy PO endpoints live in api/inventory.js; never mix the two. */
const base = (rid) => `/restaurants/${rid}/inventory/v2/purchasing`;

export const listSuggestions = (rid) => axios.get(`${base(rid)}/suggestions`);
export const listOrders = (rid, status) => axios.get(`${base(rid)}/orders`, { params: status ? { status } : {} });
export const getOrder = (rid, id) => axios.get(`${base(rid)}/orders/${id}`);
export const createOrder = (rid, body) => axios.post(`${base(rid)}/orders`, body);
export const updateOrder = (rid, id, body) => axios.patch(`${base(rid)}/orders/${id}`, body);
export const cancelOrder = (rid, id) => axios.post(`${base(rid)}/orders/${id}/cancel`);
export const sendOrder = (rid, id, via) => axios.post(`${base(rid)}/orders/${id}/send`, { via });
export const markSent = (rid, id, via) => axios.post(`${base(rid)}/orders/${id}/mark-sent`, { via });
export const confirmOrder = (rid, id, expectedDeliveryAt) => axios.post(`${base(rid)}/orders/${id}/confirm`, { expectedDeliveryAt });
export const receiveOrder = (rid, id, body) => axios.post(`${base(rid)}/orders/${id}/receive`, body);
```

- [ ] **Step 4: Run it and confirm it passes.** Expected: 3 pass.

- [ ] **Step 5: Commit**

```bash
git add client/src/api/purchasingV2.js client/src/pages/owner/inventory/v2/purchasing
git commit -m "feat(inventory-v2): purchasing API client and the pack/unit conversion"
```

---

### Task 11: Order supplies v2 screen: To order, Orders, Suppliers

**Files:**
- Create: `client/src/pages/owner/inventory/v2/purchasing/OrderSuppliesV2.jsx`
- Create: `client/src/pages/owner/inventory/v2/purchasing/PoSheet.jsx`
- Create: `client/src/pages/owner/inventory/v2/purchasing/PurchasingGate.jsx`
- Create: `client/src/pages/owner/inventory/v2/purchasing/__tests__/OrderSuppliesV2.test.jsx`
- Modify: `client/src/App.jsx:276`

**Interfaces:**
- Consumes: the Task 10 API, `SheetShell` (`../SheetShell.jsx`), `useRestaurant` (`../../../../../context/RestaurantContext.jsx`), and the legacy supplier endpoints `GET/POST/PATCH/DELETE /restaurants/:rid/inventory/suppliers[/:id]` (D8).
- Behaviour:
  - **To order** tab: one card per supplier group from `listSuggestions`. Each line shows name, stock, par, and suggested packs (or quantity). Quantity is editable.
  - "Make draft" calls `createOrder({ supplierId, source: 'suggested', lines: [{ ingredientId, orderedQty, unitCost, suggestedQty }] })` and opens `PoSheet`.
  - The "No supplier set" group shows "Set a supplier on these items to order them" with a link to All stock. It has no draft button.
  - **Orders** tab: `listOrders('open')` first, then a "Past" toggle for all orders. Tapping a row opens `PoSheet`.
  - **PoSheet**:
    - While `draft`: edit quantities (packs where `packSize`), then **Send** calls `sendOrder(via)`. If `delivered`, show "Sent on WhatsApp". Otherwise open `waLink` or `mailto` in a new tab, or copy `text` when there are no links, then ask **"Did it go?" → Yes** calls `markSent`.
    - While `sent`/`partial`: "Vendor confirmed → pick date" calls `confirmOrder`, and **Receive** opens `ReceiveSheet` (Task 12).
    - Cancel is shown only for `draft`/`sent`.
  - **Suppliers** tab: list, add and edit name, phone, email and lead time through the legacy endpoints. There is no items picker; the ingredient ↔ supplier link is set on the ingredient (Task 13).
  - `PurchasingGate` renders `OrderSuppliesV2` when `restaurant.flags.purchasingV2 === true`. Otherwise it renders: "Purchase orders are off for this outlet. Record deliveries with Add stock on All stock." plus a link to `/inventory/stock`.

- [ ] **Step 1: Write the failing tests** (Testing Library; mock the API module as the existing v2 tests do; see `client/src/pages/owner/inventory/v2/__tests__/` for the `vi.mock` + `RestaurantContext` wrapper pattern used there and copy it)

```jsx
// client/src/pages/owner/inventory/v2/purchasing/__tests__/OrderSuppliesV2.test.jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../../../../api/purchasingV2.js', () => ({
  listSuggestions: vi.fn(), listOrders: vi.fn(), createOrder: vi.fn(), getOrder: vi.fn(),
  updateOrder: vi.fn(), cancelOrder: vi.fn(), sendOrder: vi.fn(), markSent: vi.fn(), confirmOrder: vi.fn(), receiveOrder: vi.fn(),
}));
vi.mock('../../../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'r1', flags: { inventoryV2: true, purchasingV2: true } }),
}));
vi.mock('../../../../../../api/axiosInstance.js', () => ({ default: { get: vi.fn().mockResolvedValue({ data: [] }) } }));

import * as api from '../../../../../../api/purchasingV2.js';
import OrderSuppliesV2 from '../OrderSuppliesV2.jsx';

const wrap = (ui) => render(<MemoryRouter>{ui}</MemoryRouter>);

beforeEach(() => {
  vi.clearAllMocks();
  api.listOrders.mockResolvedValue({ data: { orders: [] } });
});

describe('OrderSuppliesV2 — To order', () => {
  it('(a) shows suggested packs, and the no-supplier group cannot be drafted', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [
      { supplierId: 's1', supplierName: 'Anand Dairy', sendable: true, lines: [
        { ingredientId: 'i1', name: 'Rice', unit: 'kg', purchaseUnit: 'bag', packSize: 25, stock: 3, par: 20, qty: 50, packs: 2, unitCost: 40 }] },
      { supplierId: null, supplierName: null, sendable: false, lines: [
        { ingredientId: 'i2', name: 'Onion', unit: 'kg', stock: 0, par: 5, qty: 6, packs: null, unitCost: 0 }] },
    ] } });
    wrap(<OrderSuppliesV2 />);
    expect(await screen.findByText('Anand Dairy')).toBeInTheDocument();
    expect(screen.getByDisplayValue('2')).toBeInTheDocument(); // 2 bags, not 50
    expect(screen.getByText(/Set a supplier on these items to order them/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /make draft/i })).toHaveLength(1);
  });

  it('(b) Make draft sends stock units and the suggested quantity for edit-rate tracking', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [
      { supplierId: 's1', supplierName: 'Anand Dairy', sendable: true, lines: [
        { ingredientId: 'i1', name: 'Rice', unit: 'kg', purchaseUnit: 'bag', packSize: 25, stock: 3, par: 20, qty: 50, packs: 2, unitCost: 40 }] },
    ] } });
    api.createOrder.mockResolvedValue({ data: { _id: 'po1', poNumber: 'PO-0001', status: 'draft', lines: [], receiveSeq: 0 } });
    wrap(<OrderSuppliesV2 />);
    const packs = await screen.findByDisplayValue('2');
    fireEvent.change(packs, { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: /make draft/i }));
    await waitFor(() => expect(api.createOrder).toHaveBeenCalledWith('r1', {
      supplierId: 's1', source: 'suggested',
      lines: [{ ingredientId: 'i1', orderedQty: 75, unitCost: 40, suggestedQty: 50 }],
    }));
  });
});

describe('PoSheet — send', () => {
  it('(c) an undelivered send never marks sent until the owner says it went', async () => {
    api.listSuggestions.mockResolvedValue({ data: { groups: [] } });
    api.listOrders.mockResolvedValue({ data: { orders: [
      { _id: 'po1', poNumber: 'PO-0001', status: 'draft', receiveSeq: 0, lines: [{ _id: 'l1', name: 'Milk', unit: 'litre', orderedQty: 10, unitCost: 60 }] }] } });
    api.sendOrder.mockResolvedValue({ data: { delivered: false, text: 'Order PO-0001', waLink: 'https://wa.me/91x?text=y', mailto: null } });
    api.markSent.mockResolvedValue({ data: { _id: 'po1', status: 'sent', sentVia: 'whatsapp' } });
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    wrap(<OrderSuppliesV2 initialTab="orders" />);
    fireEvent.click(await screen.findByText('PO-0001'));
    fireEvent.click(await screen.findByRole('button', { name: /send on whatsapp/i }));
    await waitFor(() => expect(open).toHaveBeenCalledWith('https://wa.me/91x?text=y', '_blank', 'noopener'));
    expect(api.markSent).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: /yes, it went/i }));
    await waitFor(() => expect(api.markSent).toHaveBeenCalledWith('r1', 'po1', 'whatsapp'));
  });
});
```

- [ ] **Step 2: Run them and confirm they fail.** `cd client && npx vitest run src/pages/owner/inventory/v2/purchasing` → cannot resolve `../OrderSuppliesV2.jsx`.

- [ ] **Step 3: Implement the three components.** Constraints the reviewer will check:
  - Styling and structure follow `AllStockV2.jsx` and `RecipesV2.jsx`: Tailwind slate palette, `min-h-[44px]` tap targets, sheets through `SheetShell`.
  - Quantity inputs show **packs** when `packSize` is set, and convert with `toStockQty` before any API call. Prices typed per pack convert with `perUnitCost` (Review Focus #4).
  - `OrderSuppliesV2` accepts `initialTab` (`'toOrder' | 'orders' | 'suppliers'`, default `'toOrder'`) for tests.
  - Send buttons: "Send on WhatsApp" (`via: 'whatsapp'`, shown when the supplier has a phone), "Send by email" (`via: 'email'`, when there is an email), and "Copy order" (`via: 'manual'`). An undelivered send opens the link with `window.open(url, '_blank', 'noopener')`. For "Copy order" it uses `navigator.clipboard.writeText(text)` inside try/catch, and if the clipboard is unavailable it falls back to showing the text in a `<textarea readOnly>`. Then it shows "Did it go?" with **Yes, it went** (calls `markSent(rid, id, via)`) and **Not yet**, which closes the prompt and leaves the draft.
  - Errors show the server's `error` string inline. Never swallow them.
  - Copy uses the frozen names: the page heading is **Order supplies**, and the tabs are **To order · Purchase orders · Suppliers**.

  Wire the route in `App.jsx:276`:

```jsx
<Route path="inventory/order" element={<InventoryV2Gate v2={<div className="inv-fade"><PurchasingGate /></div>} legacy={<div className="inv-fade"><OrderSupplies /></div>} />} />
```

  Import `PurchasingGate` lazily, the same way the neighbouring v2 screens are imported in `App.jsx`. Check how `RecipesV2` is imported there and copy that.

- [ ] **Step 4: Run them and confirm they pass**, then run the whole v2 client suite:

Run: `cd client && npx vitest run src/pages/owner/inventory/v2 src/components/inventory src/api/__tests__/recipesV2.test.js`
Expected: all pass (previous 155 plus the new tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/inventory/v2/purchasing client/src/App.jsx
git commit -m "feat(inventory-v2): Order supplies: what to order, drafts per supplier, honest send"
```

---

### Task 12: Receive sheet

**Files:**
- Create: `client/src/pages/owner/inventory/v2/purchasing/ReceiveSheet.jsx`
- Create: `client/src/pages/owner/inventory/v2/purchasing/__tests__/ReceiveSheet.test.jsx`
- Modify: `client/src/pages/owner/inventory/v2/purchasing/PoSheet.jsx` (open ReceiveSheet)

**Interfaces:**
- Props: `{ rid, po, onDone(updatedPo), onClose }`.
- Each line is pre-filled with the outstanding amount: `max(0, orderedQty − receivedQty)`, shown in packs where `packSize` is set.
- Per line: **All arrived** (default), **Short** (enter amount), **Damaged** (enter amount), and an editable price per pack or unit, pre-filled with `perPackCost(line.unitCost)`.
- A "Paid in cash now" checkbox sends `paymentMode: 'cash'`.
- Submit calls `receiveOrder(rid, po._id, { receiveSeq: po.receiveSeq, lines: [{ lineId, arrived, damaged, unitCost }] })`. All quantities are in stock units and prices are per stock unit.
- On 409, it shows "This order changed on another screen." with a **Reload** button, which calls `getOrder` and resets the form. It never auto-retries.

- [ ] **Step 1: Write the failing tests**

```jsx
// client/src/pages/owner/inventory/v2/purchasing/__tests__/ReceiveSheet.test.jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../../../../../../api/purchasingV2.js', () => ({ receiveOrder: vi.fn(), getOrder: vi.fn() }));
import * as api from '../../../../../../api/purchasingV2.js';
import ReceiveSheet from '../ReceiveSheet.jsx';

const po = {
  _id: 'po1', poNumber: 'PO-0001', status: 'sent', receiveSeq: 4,
  lines: [{ _id: 'l1', name: 'Rice', unit: 'kg', purchaseUnit: 'bag', packSize: 25, orderedQty: 50, receivedQty: 0, unitCost: 40 }],
};

beforeEach(() => vi.clearAllMocks());

describe('ReceiveSheet', () => {
  it('(a) one tap receives everything outstanding, in stock units, quoting receiveSeq', async () => {
    api.receiveOrder.mockResolvedValue({ data: { ...po, status: 'received' } });
    const onDone = vi.fn();
    render(<ReceiveSheet rid="r1" po={po} onDone={onDone} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /receive/i }));
    await waitFor(() => expect(api.receiveOrder).toHaveBeenCalledWith('r1', 'po1', {
      receiveSeq: 4, lines: [{ lineId: 'l1', arrived: 50, damaged: 0, unitCost: 40 }],
    }));
    expect(onDone).toHaveBeenCalled();
  });

  it('(b) a price per bag is sent per kg', async () => {
    api.receiveOrder.mockResolvedValue({ data: po });
    render(<ReceiveSheet rid="r1" po={po} onDone={() => {}} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText(/price per bag/i), { target: { value: '1100' } });
    fireEvent.click(screen.getByRole('button', { name: /receive/i }));
    await waitFor(() => expect(api.receiveOrder.mock.calls[0][2].lines[0].unitCost).toBe(44));
  });

  it('(c) short delivery sends the short amount', async () => {
    api.receiveOrder.mockResolvedValue({ data: po });
    render(<ReceiveSheet rid="r1" po={po} onDone={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /short/i }));
    fireEvent.change(screen.getByLabelText(/bags arrived/i), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: /receive/i }));
    await waitFor(() => expect(api.receiveOrder.mock.calls[0][2].lines[0].arrived).toBe(25));
  });

  it('(d) a 409 offers Reload and does not retry by itself', async () => {
    api.receiveOrder.mockRejectedValue({ response: { status: 409, data: { error: 'This order changed — reopen it' } } });
    api.getOrder.mockResolvedValue({ data: { ...po, receiveSeq: 5 } });
    render(<ReceiveSheet rid="r1" po={po} onDone={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /receive/i }));
    expect(await screen.findByText(/changed on another screen/i)).toBeInTheDocument();
    expect(api.receiveOrder).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /reload/i }));
    await waitFor(() => expect(api.getOrder).toHaveBeenCalledWith('r1', 'po1'));
  });
});
```

- [ ] **Step 2: Run them and confirm they fail.** Cannot resolve `../ReceiveSheet.jsx`.

- [ ] **Step 3: Implement `ReceiveSheet.jsx`.** Use `SheetShell`, `toStockQty`, `perUnitCost` and `perPackCost`. The price label reads `Price per ${purchaseUnit}` when there is a `packSize` and a `purchaseUnit`, and `Price per ${unit}` otherwise. The short input is labelled `${purchaseUnit}s arrived` or `${unit} arrived`. Disable the submit button while a request is in flight (the first half of Review Focus #1; the server's `receiveSeq` is the other half).

- [ ] **Step 4: Run them and confirm they pass**, plus the v2 client suite (same command as Task 11 Step 4).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/inventory/v2/purchasing
git commit -m "feat(inventory-v2): receive a delivery in one sheet: full, short, damaged, price"
```

---

### Task 13: Buying details on the ingredient, and v2 expense pickers

**Files:**
- Modify: `client/src/pages/owner/inventory/v2/IngredientDetailsSheet.jsx`
- Modify: `client/src/pages/owner/expenses/RecordExpenseForm.jsx:68`
- Modify: `client/src/pages/owner/cash-register/QuickAdd.jsx:49`
- Test: the existing `client/src/pages/owner/inventory/v2/__tests__/IngredientDetailsSheet.test.jsx` (add cases). Create `client/src/pages/owner/expenses/__tests__/RecordExpenseForm.v2.test.jsx`.

**Interfaces:**
- IngredientDetailsSheet gets a **Buying** section: Supplier (a select from `GET /restaurants/:rid/inventory/suppliers`, plus "None"), Purchase unit (text, e.g. "bag"), Pack size (number, "how many {unit} in one {purchase unit}"), and Pack label (text). The server already accepts all four (`ingredient.controller.js:54-65`, `:109-114`).
- The expense forms load `listStock(rid)` from `client/src/api/stockV2.js` when `restaurant.flags.inventoryV2 === true`, and map `rows[] → { _id, name, unit }`. Otherwise they load the legacy `/inventory/ingredients`, unchanged.

- [ ] **Step 1: Write the failing tests.** In the IngredientDetailsSheet suite:
  - Saving with supplier `s1`, purchase unit `bag` and pack size `25` sends `{ supplierId: 's1', purchaseUnit: 'bag', packSize: 25 }` to `updateIngredient`.
  - Choosing "None" sends `supplierId: null`.

  In `RecordExpenseForm.v2.test.jsx`: with `flags.inventoryV2: true`, the ingredient picker lists names from a mocked `listStock`, and the legacy URL is never requested.

- [ ] **Step 2: Run them and confirm they fail.**

- [ ] **Step 3: Implement.**
  - "None" must send `null`, not `''`. `updateIngredient` copies `supplierId` through as given. Check how `server/src/controllers/v2/ingredient.controller.js:109` treats `null` vs `''`. If `''` would be cast to an ObjectId and throw, the client must send `null`.
  - Add a server test for `supplierId: null` in `ingredient.controller.test.js` if none exists.

- [ ] **Step 4: Run them and confirm they pass**, plus the full v2 client suite and `cd server && node --test src/controllers/v2/ingredient.controller.test.js`.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/inventory/v2/IngredientDetailsSheet.jsx client/src/pages/owner/inventory/v2/__tests__ client/src/pages/owner/expenses client/src/pages/owner/cash-register/QuickAdd.jsx server/src/controllers/v2/ingredient.controller.test.js
git commit -m "feat(inventory-v2): set an ingredient's supplier and pack; expense pickers read v2 stock"
```

---

### Task 14: Whole-slice verification and cutover notes

**Files:**
- Create: `docs/superpowers/handoffs/inventory-redesign-ledgers/slice-6-purchasing--progress.md`
- Modify: `docs/superpowers/handoffs/2026-09-24-inventory-redesign-handoff.md` §2 table (Slice 6 → built) and §3.4

- [ ] **Step 1: Run both v2 suites in full, without piping them through head or tail** (handoff §5):

```bash
cd server && node --test $(grep -rl "from 'node:test'" src/services/v2 src/controllers/v2 src/models/v2 src/middleware/requirePurchasingV2.test.js src/controllers/expenses.v2stock.test.js src/scripts/migrate-inventory-v2.purchasing.test.js --include='*.test.js')
cd client && npx vitest run src/pages/owner/inventory/v2 src/components/inventory src/api/__tests__/recipesV2.test.js
```

Expected: 0 failures. Record both counts in the progress note.

- [ ] **Step 2: Walk it on the test outlet only.** Use Sip & Kush on `restrobomb_test` (`69a9a9afd8c7faa0e4f76bf3`). Never use a live store.
  1. Turn on `flags.purchasingV2` with `USE_DEV_DB=1 node src/scripts/set-store-flag.js`. **Read the apply output: the store name matches by substring and also hits Branch B.**
  2. Set a supplier and a pack size on two ingredients. Set par above stock on both.
  3. Open **Order supplies**. Both appear under the supplier, in whole packs.
  4. Make a draft, send it with "Copy order", then answer **Yes, it went**. Confirm a date.
  5. Receive one line short with a new price. Confirm on All stock that the stock rose by exactly the amount received, and that the ingredient's history shows one `purchase` row.
  6. Receive the rest. The PO shows `received`.
  7. Record an expense with a stock line. Stock rises. Void it. Stock falls back.
  8. Run `verifyLedgerInvariant` on the outlet (a one-liner through `node -e` importing the service). `ok: true`.

- [ ] **Step 3: Write the progress note.** Include task-by-task commits, review findings and dispositions, the mutation checks run, and these deferred items:
  - The PDF attachment (D4).
  - A registered Meta template, name to be set in `META_WA_PO_TEMPLATE` (D2).
  - The Brain `/brain/reorder` endpoint, which is not used and still reads legacy.
  - `Supplier.items[]`, which is ignored on v2 (D8).

- [ ] **Step 4: Update the handoff.** Mark Slice 6 built. Add to §3.4 the per-outlet cutover order for 9 Teas and K-Town:
  1. Close the handoff's §3.2.1 unit-family gap first.
  2. Run `migrate-inventory-v2.js`, and read `purchaseOrders.skipped`.
  3. `set-inventory-v2-flag.js --on`.
  4. `set-store-flag.js` for `purchasingV2`.
  5. Restart the API workers (30-second flag cache).

- [ ] **Step 5: Commit**

```bash
git add docs/superpowers/handoffs
git commit -m "docs(inventory-v2): slice 6 progress note and cutover order for PO outlets"
```

---

## Self-review (done while writing)

- **Spec §4.2 reorder formula:** Task 4. Rounding to whole purchase units: `(b)`, `(c)`. Usage comes from 30-day consumption shared with cadence: Task 3.
- **§4.3 flow:** grouped drafts (Task 4/5/11) → edit (Task 5) → send (Task 6) → confirm and expected date (Task 6) → receive full/short/over/damaged (Task 7) → `applyStockChange` + `costHistory` (Task 7).
- **§4.4:** pre-filled, one tap (Task 12 `(a)`). Short leaves `partial` (Task 7 `(b)`). `referenceType: 'purchase_order'` (Task 7 `(a)`). Exactly one `costHistory` row on a change and none when unchanged (Task 7 `(e)`, `(f)`). The Slice 3 409 debt: Task 7 for the PO path, Task 8 for expenses.
- **§4.5 sending:** WhatsApp, email fallback, share sheet when neither is set (Task 6 + Task 11). No vendor callback. The "never mark sent on an unconfirmed send" risk: Task 6 `(b)` + mutation, Task 11 `(c)`.
- **§5 cutover blockers:** PO receive (Task 7), quick purchase from an Expense (Task 8).
- **§7 model:** `purchaseorders_v2` with `source` and `sentVia` (Task 2). No change to Supplier, Ingredient or StockLog. Confirmed: Task 13 uses existing Ingredient fields only.
- **§8 testing:** the invariant after every op (Tasks 7, 8). Receiving cases (Task 7). Suggestions: above par → none, below par → whole units, no supplier surfaced (Task 4 `(a)`/`(b)`, `buildSuggestions (a)`).
- **Types:** `receiveSeq`, `lineId`, `arrived`, `damaged` and `unitCost` are consistent across Tasks 7, 10 and 12. `totalOf` is exported in Task 5 and consumed in Task 7. `createWithNumber` is defined in Task 2 and used in Tasks 5 and 7's tests.
- **Out of scope, stated:** PDF (D4), standing orders (§9 #3), invoice photo (§9 #5), vendor portal (§9 #1), and the Brain reorder endpoint.
