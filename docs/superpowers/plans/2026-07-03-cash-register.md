# Cash Register Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a one-stop "Cash Register" screen where an owner opens the drawer, runs the day (sales + expenses + withdrawals + stock all auto-aggregated), and counts & closes — a live lens over Orders + the Expense ledger, with Z-report history kept separate under Reports.

**Architecture:** Extend the existing `ShiftReport` model with an `open/closed` status and a live `GET /shifts/current` aggregation; the Cash Register stores nothing of its own beyond the drawer state. All cash movements remain `Order` (sale) or `Expense` (out/in) rows, so adds/voids anywhere reflect everywhere. Cash Purchase-Order payments become linked `Expense` rows. A new counter-optimized React screen reuses the already-built `createExpense`/stock-purchase/`VendorPicker` pieces.

**Tech Stack:** Node/Express ESM (`server/src`), Mongoose, `node:test` + `mongodb-memory-server`; React + Vite + Tailwind + Zustand (`client/src`), Vitest.

## Global Constraints

- Server is **ES modules** (`import`/`export`); API error shape `{ error: 'message' }`.
- **Stock-mutator rule:** never touch `Ingredient.currentStock` outside `updateIngredientStock`. (Not needed here — expenses handle stock — but do not violate.)
- **No emoji as icons** — inline SVG only (project has no icon lib).
- Money display: `₹` + `toLocaleString('en-IN')`; figures use Tailwind `tabular-nums`.
- Plan gate: feature key `shiftReports`. Open/close = owner/manager; view = owner/manager/cashier.
- Server tests run with `MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test <file>`; client tests with nvm node 22 (`nvm use 22`) then `npx vitest run <file>`.
- Client dev server runs on :8000 API / :5173. Prod uses the shared Atlas DB — do not write test data to prod from tests (memory-server only).

---

### Task 1: `ShiftReport` gains `status` + single-open guarantee

**Files:**
- Modify: `server/src/models/ShiftReport.js`
- Test: `server/src/models/shiftReportStatus.test.js` (create)

**Interfaces:**
- Produces: `ShiftReport` docs with `status: 'open' | 'closed'` (default `'closed'`); a partial unique index preventing two `open` shifts per restaurant.

- [ ] **Step 1: Write the failing test**

```js
// server/src/models/shiftReportStatus.test.js
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, ShiftReport;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: ShiftReport } = await import('./ShiftReport.js'));
  await ShiftReport.syncIndexes();
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });

describe('ShiftReport.status', () => {
  it('defaults to closed', async () => {
    const r = await ShiftReport.create({ restaurantId: new mongoose.Types.ObjectId(), shiftDate: new Date() });
    assert.equal(r.status, 'closed');
  });
  it('allows only one open shift per restaurant', async () => {
    const rid = new mongoose.Types.ObjectId();
    await ShiftReport.create({ restaurantId: rid, shiftDate: new Date(), status: 'open' });
    await assert.rejects(
      ShiftReport.create({ restaurantId: rid, shiftDate: new Date(), status: 'open' }),
      /E11000|duplicate key/,
    );
  });
  it('allows many closed shifts per restaurant', async () => {
    const rid = new mongoose.Types.ObjectId();
    await ShiftReport.create({ restaurantId: rid, shiftDate: new Date(), status: 'closed' });
    await ShiftReport.create({ restaurantId: rid, shiftDate: new Date(), status: 'closed' });
    assert.ok(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/models/shiftReportStatus.test.js`
Expected: FAIL (status is `undefined`; second open insert succeeds).

- [ ] **Step 3: Add `status` field + partial unique index**

In `server/src/models/ShiftReport.js`, add the field after `notes: { type: String }` (inside the schema object):

```js
    notes: { type: String },
    status: { type: String, enum: ['open', 'closed'], default: 'closed' },
```

And after the existing `ShiftReportSchema.index({ restaurantId: 1, shiftDate: -1 });` line add:

```js
// At most one OPEN shift (drawer) per restaurant.
ShiftReportSchema.index(
  { restaurantId: 1 },
  { unique: true, partialFilterExpression: { status: 'open' } },
);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/models/shiftReportStatus.test.js`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/models/ShiftReport.js server/src/models/shiftReportStatus.test.js
git commit -m "feat(cash-register): ShiftReport open/closed status + single-open index"
```

---

### Task 2: Link fields — `Expense.poId`, `PurchaseOrder.paymentStatus/paidExpenseId`

**Files:**
- Modify: `server/src/models/Expense.js`
- Modify: `server/src/models/PurchaseOrder.js`

**Interfaces:**
- Produces: `Expense.poId?: ObjectId`; `PurchaseOrder.paymentStatus: 'unpaid'|'paid'` (default `'unpaid'`), `PurchaseOrder.paidExpenseId?: ObjectId`.

- [ ] **Step 1: Add `poId` to Expense**

In `server/src/models/Expense.js`, immediately after the `supplierId` line (`supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', default: null },`) add:

```js
    poId: { type: Schema.Types.ObjectId, ref: 'PurchaseOrder', default: null },
```

- [ ] **Step 2: Add payment fields to PurchaseOrder**

In `server/src/models/PurchaseOrder.js`, after the `receivedAt: { type: Date },` line add:

```js
    paymentStatus: { type: String, enum: ['unpaid', 'paid'], default: 'unpaid' },
    paidExpenseId: { type: Schema.Types.ObjectId, ref: 'Expense', default: null },
```

- [ ] **Step 3: Verify both files parse**

Run: `cd server && node --check src/models/Expense.js && node --check src/models/PurchaseOrder.js && echo OK`
Expected: `OK`

- [ ] **Step 4: Commit**

```bash
git add server/src/models/Expense.js server/src/models/PurchaseOrder.js
git commit -m "feat(cash-register): link fields for cash PO payments (Expense.poId, PO.paymentStatus)"
```

---

### Task 3: `openShift` controller + route

**Files:**
- Modify: `server/src/controllers/shift.controller.js`
- Modify: `server/src/routes/shift.routes.js`
- Test: `server/src/controllers/openShift.test.js` (create)

**Interfaces:**
- Consumes: `ShiftReport` (Task 1), `assertRestaurantMatch` (existing in shift.controller).
- Produces: `export async function openShift(req, res, next)` — `POST /shifts/open`, body `{ openingFloat }`, returns `201 { shift }`; `409 { error }` if a shift is already open.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/openShift.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, ShiftReport, openShift;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: ShiftReport } = await import('../models/ShiftReport.js'));
  await ShiftReport.syncIndexes();
  await import('../models/Order.js');
  await import('../models/Expense.js');
  ({ openShift } = await import('./shift.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await ShiftReport.deleteMany({}); });

function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }
const reqFor = (rid, body) => ({ params: { restaurantId: String(rid) }, user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), name: 'Ramesh' }, body });

describe('openShift', () => {
  it('opens a drawer with the opening float', async () => {
    const rid = new mongoose.Types.ObjectId();
    const res = mockRes();
    await openShift(reqFor(rid, { openingFloat: 2000 }), res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.shift.status, 'open');
    assert.equal(res.body.shift.openingFloat, 2000);
  });
  it('rejects a second open drawer with 409', async () => {
    const rid = new mongoose.Types.ObjectId();
    await openShift(reqFor(rid, { openingFloat: 0 }), mockRes(), (e) => { if (e) throw e; });
    const res = mockRes();
    await openShift(reqFor(rid, { openingFloat: 500 }), res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 409);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/openShift.test.js`
Expected: FAIL ("openShift is not a function").

- [ ] **Step 3: Implement `openShift`**

In `server/src/controllers/shift.controller.js`, add at the end of the file (after `getShift`):

```js
export async function openShift(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const existing = await ShiftReport.findOne({ restaurantId, status: 'open' }).lean();
    if (existing) return res.status(409).json({ error: 'A drawer is already open. Close it before opening a new one.' });

    const openingFloat = Math.max(0, Number(req.body?.openingFloat) || 0);
    const now = new Date();
    try {
      const shift = await ShiftReport.create({
        restaurantId,
        status: 'open',
        shiftDate: now,
        openedAt: now,
        openedBy: req.user.id,
        openedByName: req.user.name || req.user.email,
        openingFloat,
      });
      res.status(201).json({ shift });
    } catch (err) {
      // Partial-unique index lost a race → another drawer opened first.
      if (err?.code === 11000) return res.status(409).json({ error: 'A drawer is already open.' });
      throw err;
    }
  } catch (err) { next(err); }
}
```

- [ ] **Step 4: Wire the route**

In `server/src/routes/shift.routes.js`, add after the `close` route line:

```js
router.post('/:restaurantId/shifts/open', requireOwnerOrManager, requireActivePlan, requireShift, shiftController.openShift);
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/openShift.test.js`
Expected: PASS (2 tests).

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/shift.controller.js server/src/routes/shift.routes.js server/src/controllers/openShift.test.js
git commit -m "feat(cash-register): POST /shifts/open (single-drawer guard)"
```

---

### Task 4: `getCurrentShift` live aggregation + route

**Files:**
- Modify: `server/src/controllers/shift.controller.js`
- Modify: `server/src/routes/shift.routes.js`
- Test: `server/src/controllers/currentShift.test.js` (create)

**Interfaces:**
- Consumes: `openShift` (Task 3), `ShiftReport`, `Order`, `Expense`.
- Produces: `export async function getCurrentShift(req, res, next)` — `GET /shifts/current`. Returns `{ open: false, lastClose }` when no drawer is open, else the live payload from spec §3.1: `{ open, shiftId, openedAt, openedByName, openingFloat, cash:{sales,deposits,expenses,withdrawals,expected}, digital:{upi,card,online}, entries[], creditPOs[], orders:{count,revenue} }`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/currentShift.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, ShiftReport, Order, Expense, openShift, getCurrentShift;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: ShiftReport } = await import('../models/ShiftReport.js'));
  await ShiftReport.syncIndexes();
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: Expense } = await import('../models/Expense.js'));
  ({ openShift, getCurrentShift } = await import('./shift.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await Promise.all([ShiftReport.deleteMany({}), Order.deleteMany({}), Expense.deleteMany({})]); });

function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }
const uid = () => String(new mongoose.Types.ObjectId());

describe('getCurrentShift', () => {
  it('returns open:false when no drawer is open', async () => {
    const rid = new mongoose.Types.ObjectId();
    const res = mockRes();
    await getCurrentShift({ params: { restaurantId: String(rid) }, user: { restaurantId: String(rid) } }, res, (e) => { if (e) throw e; });
    assert.equal(res.body.open, false);
  });

  it('aggregates cash math for an open drawer', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ridStr = String(rid);
    const user = { restaurantId: ridStr, id: uid(), name: 'R' };
    await openShift({ params: { restaurantId: ridStr }, user, body: { openingFloat: 2000 } }, mockRes(), (e) => { if (e) throw e; });

    // cash sale ₹8450, upi sale ₹4200 (in window)
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-1', totalAmount: 8450, paymentMethod: 'cash', status: 'served' });
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-2', totalAmount: 4200, paymentMethod: 'upi', status: 'served' });
    // cancelled order excluded
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-3', totalAmount: 999, paymentMethod: 'cash', status: 'cancelled' });
    // cash expense ₹1200, withdrawal ₹500
    const approved = { status: 'approved' };
    await Expense.create({ restaurantId: rid, type: 'expense', amount: 1200, paymentMode: 'cash', approval: approved, paidTo: 'Veg', occurredAt: new Date() });
    await Expense.create({ restaurantId: rid, type: 'withdrawal', amount: 500, paymentMode: 'cash', approval: approved, occurredAt: new Date() });
    // non-cash expense ignored
    await Expense.create({ restaurantId: rid, type: 'expense', amount: 300, paymentMode: 'upi', approval: approved, occurredAt: new Date() });

    const res = mockRes();
    await getCurrentShift({ params: { restaurantId: ridStr }, user }, res, (e) => { if (e) throw e; });
    assert.equal(res.body.open, true);
    assert.equal(res.body.cash.sales, 8450);
    assert.equal(res.body.cash.expenses, 1200);
    assert.equal(res.body.cash.withdrawals, 500);
    assert.equal(res.body.cash.expected, 2000 + 8450 - 1200 - 500); // 8750
    assert.equal(res.body.digital.upi, 4200);
    assert.equal(res.body.entries.length, 2);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/currentShift.test.js`
Expected: FAIL ("getCurrentShift is not a function").

- [ ] **Step 3: Implement `getCurrentShift`**

Add to `server/src/controllers/shift.controller.js` (end of file). Import `PurchaseOrder` at the top of the file — add `import PurchaseOrder from '../models/PurchaseOrder.js';` beside the other imports.

```js
export async function getCurrentShift(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const shift = await ShiftReport.findOne({ restaurantId, status: 'open' }).lean();
    if (!shift) {
      const lastClose = await ShiftReport.findOne({ restaurantId, status: 'closed' }).sort({ closedAt: -1 }).lean();
      return res.json({ open: false, lastClose: lastClose || null });
    }

    const rid = new mongoose.Types.ObjectId(restaurantId);
    const from = shift.openedAt || shift.createdAt;
    const to = new Date();

    // Orders in window (exclude cancelled) → cash sales + digital totals.
    const orders = await Order.find({ restaurantId: rid, createdAt: { $gte: from, $lte: to } })
      .select('totalAmount paymentMethod status').lean();
    let cashSales = 0, upi = 0, card = 0, online = 0, revenue = 0, count = 0;
    for (const o of orders) {
      if (o.status === 'cancelled') continue;
      const amt = o.totalAmount || 0;
      revenue += amt; count += 1;
      if (o.paymentMethod === 'cash' || o.paymentMethod === 'manual') cashSales += amt;
      else if (o.paymentMethod === 'upi') upi += amt;
      else if (o.paymentMethod === 'card') card += amt;
      else online += amt;
    }

    // Cash ledger rows in window (approved, not voided).
    const expenses = await Expense.find({
      restaurantId: rid, paymentMode: 'cash', 'approval.status': 'approved',
      'voided.isVoided': { $ne: true }, occurredAt: { $gte: from, $lte: to },
    }).select('type amount paidTo category subCategory poId occurredAt').lean();

    let expenseTotal = 0, withdrawalTotal = 0, depositTotal = 0;
    const entries = [];
    for (const e of expenses) {
      const amt = e.amount || 0;
      if (e.type === 'expense') expenseTotal += amt;
      else if (e.type === 'withdrawal') withdrawalTotal += amt;
      else if (e.type === 'deposit') depositTotal += amt;
      entries.push({
        id: String(e._id), kind: e.type,
        label: e.poId ? `PO payment` : (e.paidTo || e.subCategory || (e.type === 'withdrawal' ? 'Personal use' : 'Expense')),
        amount: amt, at: e.occurredAt, poId: e.poId ? String(e.poId) : null,
      });
    }
    entries.sort((a, b) => new Date(b.at) - new Date(a.at));

    const openingFloat = shift.openingFloat || 0;
    const expected = openingFloat + cashSales + depositTotal - expenseTotal - withdrawalTotal;

    // Credit POs received (unpaid) in window → non-cash notes.
    const creditPOsRaw = await PurchaseOrder.find({
      restaurantId: rid, paymentStatus: 'unpaid', status: 'received',
      receivedAt: { $gte: from, $lte: to },
    }).select('totalAmount supplierId receivedAt').populate('supplierId', 'name').lean();
    const creditPOs = creditPOsRaw.map((p) => ({
      poId: String(p._id), supplierName: p.supplierId?.name || 'Supplier',
      amount: p.totalAmount || 0, receivedAt: p.receivedAt,
    }));

    res.json({
      open: true,
      shiftId: String(shift._id),
      openedAt: shift.openedAt, openedByName: shift.openedByName || '',
      openingFloat,
      cash: { sales: cashSales, deposits: depositTotal, expenses: expenseTotal, withdrawals: withdrawalTotal, expected },
      digital: { upi, card, online },
      entries, creditPOs,
      orders: { count, revenue },
    });
  } catch (err) { next(err); }
}
```

- [ ] **Step 4: Wire the route**

In `server/src/routes/shift.routes.js`, add `requireBilling` to the import line and add the route. Change the import:

```js
import { requireOwnerOrManager, requireReports, requireBilling } from '../middleware/auth.middleware.js';
```

Add after the `open` route:

```js
// Live drawer view is operational → owner/manager/cashier.
router.get('/:restaurantId/shifts/current', requireBilling, requireActivePlan, requireShift, shiftController.getCurrentShift);
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/currentShift.test.js`
Expected: PASS (2 tests).

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/shift.controller.js server/src/routes/shift.routes.js server/src/controllers/currentShift.test.js
git commit -m "feat(cash-register): GET /shifts/current live drawer aggregation"
```

---

### Task 5: Extend `closeShift` — close the open drawer + accept denominations

**Files:**
- Modify: `server/src/controllers/shift.controller.js`
- Test: `server/src/controllers/closeShiftDrawer.test.js` (create)

**Interfaces:**
- Consumes: `openShift`, `getCurrentShift` window logic, `ShiftReport`.
- Produces: `closeShift` now closes the currently-open drawer when present (window = its `openedAt → now`), stamps `denominations[]`, sets `status: 'closed'`, keeps the legacy ad-hoc path when no drawer is open.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/closeShiftDrawer.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, ShiftReport, Order, Expense, openShift, closeShift;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: ShiftReport } = await import('../models/ShiftReport.js'));
  await ShiftReport.syncIndexes();
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: Expense } = await import('../models/Expense.js'));
  ({ openShift, closeShift } = await import('./shift.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await Promise.all([ShiftReport.deleteMany({}), Order.deleteMany({}), Expense.deleteMany({})]); });

function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

describe('closeShift (drawer)', () => {
  it('closes the open drawer with denominations + variance', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ridStr = String(rid);
    const user = { restaurantId: ridStr, id: String(new mongoose.Types.ObjectId()), name: 'R' };
    await openShift({ params: { restaurantId: ridStr }, user, body: { openingFloat: 2000 } }, mockRes(), (e) => { if (e) throw e; });
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-1', totalAmount: 8450, paymentMethod: 'cash', status: 'served' });

    const res = mockRes();
    await closeShift({ params: { restaurantId: ridStr }, user, body: {
      actualCash: 10400, denominations: [{ note: 500, count: 20 }, { note: 200, count: 2 }], notes: 'ok',
    } }, res, (e) => { if (e) throw e; });

    assert.equal(res.statusCode, 201);
    assert.equal(res.body.status, 'closed');
    assert.equal(res.body.paymentSummary.cash.expected, 10450); // 2000 + 8450
    assert.equal(res.body.paymentSummary.cash.variance, -50);    // 10400 - 10450
    assert.equal(res.body.denominations.length, 2);
    // the open drawer is now closed → none open
    assert.equal(await ShiftReport.countDocuments({ restaurantId: rid, status: 'open' }), 0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/closeShiftDrawer.test.js`
Expected: FAIL (current `closeShift` creates a brand-new report from `new Date().setHours(0,0,0,0)`; leaves the open drawer open; no `status`).

- [ ] **Step 3: Rework `closeShift` to close the open drawer**

Replace the **top** of `closeShift` — from `const restaurantId = assertRestaurantMatch(req);` down to the line computing `const shiftStart = ...` — with logic that prefers the open drawer:

```js
    const restaurantId = assertRestaurantMatch(req);
    const { actualCash, notes } = req.body;

    // Prefer the currently-open drawer; fall back to the legacy ad-hoc window.
    const openDrawer = await ShiftReport.findOne({ restaurantId, status: 'open' });
    const shiftStart = openDrawer?.openedAt
      ? new Date(openDrawer.openedAt)
      : (req.body.openedAt ? new Date(req.body.openedAt) : new Date(new Date().setHours(0, 0, 0, 0)));
    const shiftEnd = new Date();
    const openingFloatResolved = openDrawer
      ? (openDrawer.openingFloat || 0)
      : Math.max(0, Number(req.body.openingFloat) || 0);
```

Then, further down, **delete** the two now-duplicated lines:

```js
    const openingFloat = Math.max(0, Number(req.body.openingFloat) || 0);
```

and replace every later use of `openingFloat` with `openingFloatResolved` (there are two: the `expectedCash` formula and the `report` object's `openingFloat` field). Concretely, the `expectedCash` line becomes:

```js
    const expectedCash = openingFloatResolved + cashSales + cashDepositsTotal - cashExpensesTotal - cashWithdrawalsTotal;
```

- [ ] **Step 4: Update the `ShiftReport.create(...)`/save to close the drawer**

Replace the `const report = await ShiftReport.create({ ... })` block so that, when a drawer is open, we **update it** rather than create a new report; otherwise create (legacy). Replace from `const report = await ShiftReport.create({` through its closing `});` with:

```js
    const reportFields = {
      restaurantId,
      status: 'closed',
      shiftDate: shiftStart,
      openedAt: shiftStart,
      closedAt: shiftEnd,
      closedBy: req.user.id,
      closedByName: req.user.name || req.user.email,
      openingFloat: openingFloatResolved,
      openedBy: openDrawer?.openedBy || req.user.id,
      openedByName: openDrawer?.openedByName || req.user.name || req.user.email,
      denominations,
      paymentSummary: {
        cash: {
          expected: expectedCash,
          actual: actualCash != null ? Number(actualCash) : expectedCash,
          variance: actualCash != null ? Number(actualCash) - expectedCash : 0,
          payIns: cashDepositsTotal,
          expenses: cashExpensesTotal,
          withdrawals: cashWithdrawalsTotal,
        },
        card: { total: cardTotal },
        upi: { total: upiTotal },
        online: { total: onlineTotal },
      },
      totalOrders: orders.filter((o) => o.status !== 'cancelled').length,
      totalRevenue,
      cancelledOrders,
      cancelledAmount,
      notes: notes || '',
    };

    let report;
    if (openDrawer) {
      openDrawer.set(reportFields);
      report = await openDrawer.save();
    } else {
      report = await ShiftReport.create(reportFields);
    }
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/closeShiftDrawer.test.js`
Expected: PASS.

- [ ] **Step 6: Run the existing shift tests to confirm no regression**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/shift.controller.test.js`
Expected: PASS (legacy close path still works).

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/shift.controller.js server/src/controllers/closeShiftDrawer.test.js
git commit -m "feat(cash-register): closeShift closes the open drawer + records denominations"
```

---

### Task 6: PO cash-receive creates a linked expense

**Files:**
- Modify: `server/src/controllers/inventory.controller.js` (`receivePurchaseOrder`)
- Test: `server/src/controllers/poCashPayment.test.js` (create)

**Interfaces:**
- Consumes: `Expense`, `PurchaseOrder` (Task 2 fields), `updateIngredientStock` (already used by receive).
- Produces: when `receivePurchaseOrder` is called with `{ paymentMode: 'cash', expenseCategoryId }`, it creates an `Expense{ type:'expense', paymentMode:'cash', supplierId, amount: PO.totalAmount, poId, category }`, sets PO `paymentStatus:'paid'`, `paidExpenseId`.

- [ ] **Step 1: Read the current `receivePurchaseOrder`**

Run: `cd server && sed -n '579,660p' src/controllers/inventory.controller.js`
Expected: see where the PO is marked received/saved (note the variable holding the PO doc and where stock is added).

- [ ] **Step 2: Write the failing test**

```js
// server/src/controllers/poCashPayment.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, PurchaseOrder, Expense, Ingredient, ExpenseCategory, receivePurchaseOrder;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: PurchaseOrder } = await import('../models/PurchaseOrder.js'));
  ({ default: Expense } = await import('../models/Expense.js'));
  ({ default: Ingredient } = await import('../models/Ingredient.js'));
  ({ default: ExpenseCategory } = await import('../models/ExpenseCategory.js'));
  await import('../models/MenuItem.js'); await import('../models/Recipe.js'); await import('../models/StockLog.js'); await import('../models/Restaurant.js');
  ({ receivePurchaseOrder } = await import('./inventory.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await Promise.all([PurchaseOrder.deleteMany({}), Expense.deleteMany({}), Ingredient.deleteMany({})]); });

function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

describe('receivePurchaseOrder cash payment', () => {
  it('creates a linked cash expense and marks the PO paid', async () => {
    const rid = new mongoose.Types.ObjectId();
    const cat = await ExpenseCategory.create({ restaurantId: rid, name: 'Raw Material / Purchase', kind: 'expense', pnlGroup: 'cogs' });
    const ing = await Ingredient.create({ restaurantId: rid, name: 'Flour', unit: 'kg', currentStock: 0 });
    const po = await PurchaseOrder.create({
      restaurantId: rid, status: 'sent', totalAmount: 900,
      items: [{ ingredientId: ing._id, quantity: 10, receivedQty: 0 }],
    });
    const req = {
      params: { restaurantId: String(rid), poId: String(po._id) },
      user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), name: 'R', role: 'owner' },
      body: { paymentMode: 'cash', expenseCategoryId: String(cat._id) },
    };
    const res = mockRes();
    await receivePurchaseOrder(req, res, (e) => { if (e) throw e; });
    assert.ok(res.statusCode < 400, JSON.stringify(res.body));

    const exp = await Expense.findOne({ restaurantId: rid, poId: po._id }).lean();
    assert.ok(exp, 'linked expense created');
    assert.equal(exp.amount, 900);
    assert.equal(exp.paymentMode, 'cash');
    const after = await PurchaseOrder.findById(po._id).lean();
    assert.equal(after.paymentStatus, 'paid');
    assert.equal(String(after.paidExpenseId), String(exp._id));
  });

  it('does not create an expense for a credit receive', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ing = await Ingredient.create({ restaurantId: rid, name: 'Sugar', unit: 'kg', currentStock: 0 });
    const po = await PurchaseOrder.create({ restaurantId: rid, status: 'sent', totalAmount: 500, items: [{ ingredientId: ing._id, quantity: 5, receivedQty: 0 }] });
    const req = { params: { restaurantId: String(rid), poId: String(po._id) }, user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), name: 'R' }, body: {} };
    await receivePurchaseOrder(req, mockRes(), (e) => { if (e) throw e; });
    assert.equal(await Expense.countDocuments({ restaurantId: rid }), 0);
    assert.equal((await PurchaseOrder.findById(po._id).lean()).paymentStatus, 'unpaid');
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/poCashPayment.test.js`
Expected: FAIL (no linked expense; `paymentStatus` stays `unpaid`).

- [ ] **Step 4: Add the cash-payment block to `receivePurchaseOrder`**

Ensure `Expense` is imported at the top of `inventory.controller.js` (it was added in the expenses feature — confirm with `grep -n "import Expense" src/controllers/inventory.controller.js`; if missing, add `import Expense from '../models/Expense.js';`).

Locate, inside `receivePurchaseOrder`, the point **after** the PO doc has been updated to received and saved and just **before** the success `res.json(...)`. Insert (use the PO doc variable name found in Step 1 — shown here as `po`):

```js
    // Cash payment → book a linked cash expense so it flows into the Cash Register.
    if (req.body?.paymentMode === 'cash' && po.paymentStatus !== 'paid') {
      const now = new Date();
      const recorderName = req.user?.name || req.user?.email || '';
      const catId = req.body.expenseCategoryId && mongoose.Types.ObjectId.isValid(String(req.body.expenseCategoryId))
        ? req.body.expenseCategoryId : null;
      const exp = await Expense.create({
        restaurantId, type: 'expense', amount: Math.round((Number(po.totalAmount) || 0) * 100) / 100,
        occurredAt: now, category: catId, paymentMode: 'cash',
        paidTo: '', supplierId: po.supplierId || null, poId: po._id,
        spentBy: { staffId: null, name: recorderName },
        recordedBy: { userId: req.user?.id || null, name: recorderName, role: req.user?.role || '' },
        approval: { status: 'approved', by: req.user?.id || null, byName: recorderName, at: now, note: '' },
        notes: `Cash payment for PO ${po._id}`,
      });
      po.paymentStatus = 'paid';
      po.paidExpenseId = exp._id;
      await po.save();
    }
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/poCashPayment.test.js`
Expected: PASS (2 tests).

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/inventory.controller.js server/src/controllers/poCashPayment.test.js
git commit -m "feat(cash-register): cash PO receive books a linked cash expense"
```

---

### Task 7: Client — pure cash math + denomination utilities (TDD)

**Files:**
- Create: `client/src/pages/owner/cash-register/cashMath.js`
- Test: `client/src/pages/owner/cash-register/cashMath.test.js`

**Interfaces:**
- Produces:
  - `expectedCash({ openingFloat, sales, deposits, expenses, withdrawals }) : number`
  - `sumDenominations(rows) : number` where `rows = [{ note, count }]`
  - `varianceState(variance, tolerance = 50) : { tone: 'positive'|'warning'|'negative', label: string }`

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/cash-register/cashMath.test.js
import { describe, it, expect } from 'vitest';
import { expectedCash, sumDenominations, varianceState } from './cashMath.js';

describe('cashMath', () => {
  it('expectedCash = float + sales + deposits − expenses − withdrawals', () => {
    expect(expectedCash({ openingFloat: 2000, sales: 8450, deposits: 0, expenses: 1200, withdrawals: 500 })).toBe(8750);
  });
  it('sumDenominations multiplies note × count', () => {
    expect(sumDenominations([{ note: 500, count: 20 }, { note: 200, count: 2 }, { note: 10, count: 0 }])).toBe(10400);
  });
  it('varianceState: matched within tolerance = warning/positive, short = negative', () => {
    expect(varianceState(0).tone).toBe('positive');
    expect(varianceState(-20).tone).toBe('warning');   // within ±50
    expect(varianceState(-120).tone).toBe('negative'); // short beyond tolerance
    expect(varianceState(300).tone).toBe('positive');  // over beyond tolerance
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && nvm use 22 && npx vitest run src/pages/owner/cash-register/cashMath.test.js`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `cashMath.js`**

```js
// client/src/pages/owner/cash-register/cashMath.js
export function expectedCash({ openingFloat = 0, sales = 0, deposits = 0, expenses = 0, withdrawals = 0 }) {
  return Math.round((Number(openingFloat) + Number(sales) + Number(deposits) - Number(expenses) - Number(withdrawals)) * 100) / 100;
}

export function sumDenominations(rows = []) {
  return rows.reduce((s, r) => s + (Number(r.note) || 0) * Math.max(0, Math.floor(Number(r.count) || 0)), 0);
}

// tone drives color + always pairs with a text label (never color alone).
export function varianceState(variance, tolerance = 50) {
  const v = Number(variance) || 0;
  if (Math.abs(v) <= tolerance) {
    if (v === 0) return { tone: 'positive', label: 'Tallies' };
    return { tone: 'warning', label: `${v < 0 ? 'Short' : 'Over'} ₹${Math.abs(v).toLocaleString('en-IN')} (within tolerance)` };
  }
  if (v < 0) return { tone: 'negative', label: `Short ₹${Math.abs(v).toLocaleString('en-IN')}` };
  return { tone: 'positive', label: `Over ₹${v.toLocaleString('en-IN')}` };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && nvm use 22 && npx vitest run src/pages/owner/cash-register/cashMath.test.js`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/cash-register/cashMath.js client/src/pages/owner/cash-register/cashMath.test.js
git commit -m "feat(cash-register): pure cash math + denomination + variance utils"
```

---

### Task 8: Client — API helpers + route + sidebar nav

**Files:**
- Create: `client/src/api/cashRegister.js`
- Modify: `client/src/App.jsx` (route)
- Modify: `client/src/layouts/OwnerLayout.jsx` (nav item)

**Interfaces:**
- Produces: `openShift(rid, body)`, `getCurrentShift(rid)`, `closeShift(rid, body)`, `listShifts(rid)` (axios calls); route `/cash-register` → `<CashRegisterPage/>`; sidebar link in the "Live" section.

- [ ] **Step 1: Create the API module**

```js
// client/src/api/cashRegister.js
import axios from './axiosInstance.js';

export const openShift = (rid, body) => axios.post(`/restaurants/${rid}/shifts/open`, body);
export const getCurrentShift = (rid) => axios.get(`/restaurants/${rid}/shifts/current`);
export const closeShift = (rid, body) => axios.post(`/restaurants/${rid}/shifts/close`, body);
export const listShifts = (rid) => axios.get(`/restaurants/${rid}/shifts`);
```

- [ ] **Step 2: Add the sidebar nav item**

In `client/src/layouts/OwnerLayout.jsx`, inside the `Live` section `links` array (after the `/orders` line), add:

```js
    { to: '/cash-register', label: 'Cash Register', feature: 'shiftReports', roles: ['owner', 'manager', 'cashier'] },
```

- [ ] **Step 3: Add the route (lazy import) in App.jsx**

In `client/src/App.jsx`, add an import beside the other owner-page imports:

```js
import CashRegisterPage from './pages/owner/cash-register/CashRegisterPage.jsx';
```

and add a route inside the owner `<Route>` tree (near the `/expenses` route):

```jsx
          <Route path="cash-register" element={<CashRegisterPage />} />
```

- [ ] **Step 4: Create a stub page so the route resolves**

```jsx
// client/src/pages/owner/cash-register/CashRegisterPage.jsx
import PageHeader from '../../../components/ui/PageHeader.jsx';

export default function CashRegisterPage() {
  return <div><PageHeader title="Cash Register" subtitle="Open the drawer, run the day, count & close" /></div>;
}
```

- [ ] **Step 5: Verify the client builds**

Run: `cd client && nvm use 22 && npm run build 2>&1 | tail -3`
Expected: `files generated` (no import errors).

- [ ] **Step 6: Commit**

```bash
git add client/src/api/cashRegister.js client/src/App.jsx client/src/layouts/OwnerLayout.jsx client/src/pages/owner/cash-register/CashRegisterPage.jsx
git commit -m "feat(cash-register): API helpers, route, sidebar nav + page stub"
```

---

### Task 9: Client — State A (closed) + State B (open drawer live view)

**Files:**
- Modify: `client/src/pages/owner/cash-register/CashRegisterPage.jsx`
- Create: `client/src/pages/owner/cash-register/DrawerSummary.jsx`

**Interfaces:**
- Consumes: `getCurrentShift`, `openShift`, `closeShift` (Task 8); `expectedCash`, `varianceState` (Task 7); `useAuthStore`, `useRestaurant`, `hasPlanFeature`, UI `Card/Button/Input/StatCard`.
- Produces: `CashRegisterPage` renders State A (closed → "Open drawer" w/ carry-over float) and State B (open → `DrawerSummary` + digital card + entries list + "Count & close" trigger). `DrawerSummary` renders the running cash ledger from a `current` payload.

- [ ] **Step 1: Implement `DrawerSummary` (presentational)**

```jsx
// client/src/pages/owner/cash-register/DrawerSummary.jsx
import Card from '../../../components/ui/Card.jsx';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;
const Row = ({ label, value, sign, strong }) => (
  <div className={`flex items-center justify-between py-1 ${strong ? 'text-base font-bold text-gray-900' : 'text-sm text-gray-700'}`}>
    <span>{sign ? `${sign} ` : ''}{label}</span>
    <span className="tabular-nums">{money(value)}</span>
  </div>
);

export default function DrawerSummary({ current }) {
  const c = current?.cash || {};
  return (
    <Card title="Cash drawer">
      <div className="divide-y divide-gray-100">
        <Row label="Opening float" value={current?.openingFloat} />
        <Row label="Cash sales" value={c.sales} sign="+" />
        <Row label="Deposits" value={c.deposits} sign="+" />
        <Row label="Expenses" value={c.expenses} sign="−" />
        <Row label="Personal use" value={c.withdrawals} sign="−" />
        <Row label="Expected in drawer" value={c.expected} strong />
      </div>
    </Card>
  );
}
```

- [ ] **Step 2: Implement the page shell with State A + State B**

```jsx
// client/src/pages/owner/cash-register/CashRegisterPage.jsx
import { useState, useEffect, useCallback } from 'react';
import { useAuthStore } from '../../../store/authStore.js';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../../../config/plans.js';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Input from '../../../components/ui/Input.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import Skeleton from '../../../components/ui/Skeleton.jsx';
import { getCurrentShift, openShift } from '../../../api/cashRegister.js';
import DrawerSummary from './DrawerSummary.jsx';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;

export default function CashRegisterPage() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const rid = user?.restaurantId;
  const canOperate = ['owner', 'manager'].includes(user?.role);

  const [loading, setLoading] = useState(true);
  const [current, setCurrent] = useState(null);
  const [error, setError] = useState('');
  const [openingFloat, setOpeningFloat] = useState('');
  const [busy, setBusy] = useState(false);
  const [closing, setClosing] = useState(false); // toggles State C (Task 11)

  const refresh = useCallback(() => {
    if (!rid) return;
    return getCurrentShift(rid)
      .then(({ data }) => {
        setCurrent(data);
        if (!data.open) setOpeningFloat(String(data.lastClose?.paymentSummary?.cash?.actual ?? ''));
      })
      .catch(() => setError('Could not load the cash register'))
      .finally(() => setLoading(false));
  }, [rid]);

  useEffect(() => { refresh(); }, [refresh]);

  if (restaurant && !hasPlanFeature(restaurant, 'shiftReports')) {
    return (<div><PageHeader title="Cash Register" /><Alert variant="info">Available on Growth plans and above.</Alert></div>);
  }
  if (loading) return <div className="p-6"><Skeleton className="h-40" /></div>;

  const handleOpen = () => {
    setBusy(true); setError('');
    openShift(rid, { openingFloat: openingFloat !== '' ? Number(openingFloat) : 0 })
      .then(refresh)
      .catch((e) => setError(e.response?.data?.error || 'Could not open the drawer'))
      .finally(() => setBusy(false));
  };

  return (
    <div>
      <PageHeader title="Cash Register" subtitle="Open the drawer, run the day, count & close" />
      {error && <Alert variant="danger" className="mb-4">{error}</Alert>}

      {!current?.open ? (
        <Card title="Drawer is closed" className="mx-auto max-w-md text-center">
          <label className="mb-1 block text-sm font-medium text-gray-700">Opening float (₹)</label>
          <Input type="number" min={0} inputMode="decimal" value={openingFloat}
            onChange={(e) => setOpeningFloat(e.target.value)} placeholder="Cash in the drawer at open" />
          <p className="mt-1 text-xs text-gray-400">Carried from last close.</p>
          {canOperate ? (
            <Button className="mt-4 w-full" onClick={handleOpen} loading={busy}>Open drawer</Button>
          ) : <p className="mt-4 text-sm text-gray-500">Ask an owner/manager to open the drawer.</p>}
          {current?.lastClose && (
            <p className="mt-3 text-xs text-gray-400">
              Yesterday: sales {money(current.lastClose.totalRevenue)} · variance {money(current.lastClose.paymentSummary?.cash?.variance)}
            </p>
          )}
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="lg:col-span-2 space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-sm text-gray-500">Drawer open since {new Date(current.openedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} · {current.openedByName}</p>
              {canOperate && <Button variant="secondary" onClick={() => setClosing(true)}>Count &amp; close</Button>}
            </div>
            <DrawerSummary current={current} />
            <EntriesList entries={current.entries} creditPOs={current.creditPOs} onChanged={refresh} rid={rid} canOperate={canOperate} />
          </div>
          <div className="space-y-4">
            <Card title="Digital payments" subtitle="Not in drawer">
              <div className="space-y-1 text-sm">
                <div className="flex justify-between"><span>UPI</span><span className="tabular-nums">{money(current.digital.upi)}</span></div>
                <div className="flex justify-between"><span>Card</span><span className="tabular-nums">{money(current.digital.card)}</span></div>
                <div className="flex justify-between"><span>Online</span><span className="tabular-nums">{money(current.digital.online)}</span></div>
              </div>
            </Card>
            <QuickAdd rid={rid} onAdded={refresh} />
          </div>
        </div>
      )}

      {closing && current?.open && (
        <CloseDrawerSheet rid={rid} current={current} onClose={() => setClosing(false)} onClosed={() => { setClosing(false); refresh(); }} />
      )}
    </div>
  );
}

// Placeholder child components — implemented in Tasks 10 & 11.
function EntriesList() { return null; }
function QuickAdd() { return null; }
function CloseDrawerSheet() { return null; }
```

*(The three placeholder components are replaced by real imports in Tasks 10 & 11; keeping them as no-op locals here lets this task build and render States A/B.)*

- [ ] **Step 3: Verify build**

Run: `cd client && nvm use 22 && npm run build 2>&1 | tail -3`
Expected: `files generated`.

- [ ] **Step 4: Commit**

```bash
git add client/src/pages/owner/cash-register/CashRegisterPage.jsx client/src/pages/owner/cash-register/DrawerSummary.jsx
git commit -m "feat(cash-register): State A (open drawer) + State B (live drawer view)"
```

---

### Task 10: Client — entries list (with void) + quick-add sheet

**Files:**
- Create: `client/src/pages/owner/cash-register/EntriesList.jsx`
- Create: `client/src/pages/owner/cash-register/QuickAdd.jsx`
- Modify: `client/src/pages/owner/cash-register/CashRegisterPage.jsx` (replace the two placeholder locals with imports)

**Interfaces:**
- Consumes: `voidExpense` + `createExpense` from `../../../api/expenses.js`; `listExpenseCategories`; `VendorPicker` (existing). `onChanged`/`onAdded` = the page's `refresh`.
- Produces: `EntriesList({ entries, creditPOs, rid, canOperate, onChanged })`, `QuickAdd({ rid, onAdded })`.

- [ ] **Step 1: Implement `EntriesList` (void via existing expense-void)**

```jsx
// client/src/pages/owner/cash-register/EntriesList.jsx
import Card from '../../../components/ui/Card.jsx';
import { voidExpense } from '../../../api/expenses.js';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;

export default function EntriesList({ entries = [], creditPOs = [], rid, canOperate, onChanged }) {
  const doVoid = async (id) => {
    if (!window.confirm('Void this entry? This reverses it everywhere (and any stock it added).')) return;
    try { await voidExpense(rid, id, 'Voided from Cash Register'); onChanged?.(); } catch { /* no-op; toast optional */ }
  };
  return (
    <Card title="Today's entries" padding="none">
      <ul className="divide-y divide-gray-100">
        {entries.map((e) => (
          <li key={e.id} className="flex items-center justify-between px-4 py-2 text-sm">
            <span className="text-gray-700">{e.label}{e.kind === 'withdrawal' ? ' · personal' : ''}</span>
            <span className="flex items-center gap-3">
              <span className="tabular-nums font-medium">{money(e.amount)}</span>
              {canOperate && (
                <button type="button" aria-label="Void entry" onClick={() => doVoid(e.id)}
                  className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-red-500">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14"/></svg>
                </button>
              )}
            </span>
          </li>
        ))}
        {creditPOs.map((p) => (
          <li key={p.poId} className="flex items-center justify-between bg-gray-50 px-4 py-2 text-sm text-gray-400">
            <span>Stock received, unpaid — {p.supplierName}</span>
            <span className="tabular-nums">{money(p.amount)}</span>
          </li>
        ))}
        {entries.length === 0 && creditPOs.length === 0 && (
          <li className="px-4 py-6 text-center text-sm text-gray-400">No cash entries yet today.</li>
        )}
      </ul>
    </Card>
  );
}
```

- [ ] **Step 2: Implement `QuickAdd` (three actions → compact sheet)**

```jsx
// client/src/pages/owner/cash-register/QuickAdd.jsx
import { useState, useEffect } from 'react';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Input from '../../../components/ui/Input.jsx';
import { createExpense, listExpenseCategories } from '../../../api/expenses.js';
import VendorPicker from '../expenses/VendorPicker.jsx';

const CHIP_CATS = ['Vegetables & Fruits', 'Dairy / Milk', 'Bakery / Bread', 'Groceries / Kirana', 'Beverages'];

export default function QuickAdd({ rid, onAdded }) {
  const [mode, setMode] = useState(null); // 'expense' | 'withdrawal'
  const [cats, setCats] = useState([]);
  const [amount, setAmount] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [paidTo, setPaidTo] = useState('');
  const [supplierId, setSupplierId] = useState(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!rid) return;
    listExpenseCategories(rid).then(({ data }) => setCats((data?.items || data || []).filter((c) => c.kind === 'expense' && !c.archived))).catch(() => setCats([]));
  }, [rid]);

  const reset = () => { setAmount(''); setCategoryId(''); setPaidTo(''); setSupplierId(null); setNote(''); setError(''); };
  const close = () => { setMode(null); reset(); };
  const catByName = (n) => cats.find((c) => c.name === n);

  const submit = async () => {
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) { setError('Enter an amount'); return; }
    if (mode === 'expense' && !categoryId) { setError('Pick a category'); return; }
    setSaving(true);
    try {
      await createExpense(rid, {
        type: mode, amount: amt, paymentMode: 'cash',
        ...(mode === 'expense' ? { category: categoryId, paidTo: paidTo.trim(), ...(supplierId ? { supplierId } : {}) } : {}),
        notes: note.trim(),
      });
      close(); onAdded?.();
    } catch (e) { setError(e.response?.data?.error || 'Could not save'); }
    finally { setSaving(false); }
  };

  return (
    <Card title="Quick add">
      <div className="grid grid-cols-1 gap-2">
        <Button onClick={() => setMode('expense')}>+ Expense</Button>
        <Button variant="secondary" onClick={() => setMode('withdrawal')}>+ Personal use</Button>
        <Button as="a" href="/inventory?quickPurchase=1" variant="secondary">+ Stock purchase</Button>
      </div>

      {mode && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-black/50" onClick={close} aria-hidden />
          <div className="relative z-10 w-full max-w-md rounded-t-2xl bg-white p-4 shadow-xl sm:rounded-2xl">
            <h3 className="mb-3 text-base font-bold">{mode === 'expense' ? 'Add expense' : 'Personal use (cash out)'}</h3>
            {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
            <label className="text-sm font-medium text-gray-700">Amount (₹)
              <Input type="number" min={0} inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} />
            </label>
            {mode === 'expense' && (
              <>
                <div className="mt-3 flex flex-wrap gap-2">
                  {CHIP_CATS.map((n) => {
                    const c = catByName(n); if (!c) return null;
                    const active = categoryId === c._id;
                    return (
                      <button key={n} type="button" onClick={() => setCategoryId(c._id)}
                        className={`rounded-full px-3 py-1.5 text-sm ${active ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-700'}`}>{c.name}</button>
                    );
                  })}
                </div>
                <label className="mt-3 block text-sm font-medium text-gray-700">Other category
                  <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm">
                    <option value="">Select…</option>
                    {cats.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
                  </select>
                </label>
                <div className="mt-3">
                  <VendorPicker restaurantId={rid} label="Bought from" value={paidTo} supplierId={supplierId}
                    onChange={({ name, supplierId: sid }) => { setPaidTo(name); setSupplierId(sid || null); }} />
                </div>
              </>
            )}
            {mode === 'withdrawal' && (
              <label className="mt-3 block text-sm font-medium text-gray-700">Who / what (optional)
                <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Owner" />
              </label>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="secondary" onClick={close}>Cancel</Button>
              <Button onClick={submit} loading={saving}>Add</Button>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
```

*(Stock purchase links to the Inventory Add-stock drawer we already built rather than duplicating the ingredient-rows form — YAGNI. If a query-param auto-open isn't wired in Inventory, it simply lands on the Inventory page; that's acceptable for v1.)*

- [ ] **Step 3: Wire the real components into the page**

In `client/src/pages/owner/cash-register/CashRegisterPage.jsx`, add imports at the top:

```jsx
import EntriesList from './EntriesList.jsx';
import QuickAdd from './QuickAdd.jsx';
import CloseDrawerSheet from './CloseDrawerSheet.jsx';
```

and **delete** the three placeholder local functions at the bottom (`EntriesList`, `QuickAdd`, `CloseDrawerSheet`). (`CloseDrawerSheet` is created in Task 11 — create an empty stub now so the build passes:)

```jsx
// client/src/pages/owner/cash-register/CloseDrawerSheet.jsx  (temporary stub — Task 11 fills it)
export default function CloseDrawerSheet() { return null; }
```

- [ ] **Step 4: Verify build**

Run: `cd client && nvm use 22 && npm run build 2>&1 | tail -3`
Expected: `files generated`.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/cash-register/EntriesList.jsx client/src/pages/owner/cash-register/QuickAdd.jsx client/src/pages/owner/cash-register/CloseDrawerSheet.jsx client/src/pages/owner/cash-register/CashRegisterPage.jsx
git commit -m "feat(cash-register): entries list (void) + quick-add expense/withdrawal sheet"
```

---

### Task 11: Client — State C: denomination counter + close

**Files:**
- Modify: `client/src/pages/owner/cash-register/CloseDrawerSheet.jsx` (replace stub)
- Test: `client/src/pages/owner/cash-register/CloseDrawerSheet.test.jsx` (create)

**Interfaces:**
- Consumes: `sumDenominations`, `expectedCash`, `varianceState` (Task 7); `closeShift` (Task 8).
- Produces: `CloseDrawerSheet({ rid, current, onClose, onClosed })` — denomination counter → counted total → variance (tone color + label) → "Close day".

- [ ] **Step 1: Write the failing test (denomination sum + variance render)**

```jsx
// client/src/pages/owner/cash-register/CloseDrawerSheet.test.jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import CloseDrawerSheet from './CloseDrawerSheet.jsx';

vi.mock('../../../api/cashRegister.js', () => ({ closeShift: vi.fn(() => Promise.resolve({ data: {} })) }));

describe('CloseDrawerSheet', () => {
  it('sums denominations and shows a short variance', () => {
    const current = { cash: { expected: 10450 } };
    render(<CloseDrawerSheet rid="r1" current={current} onClose={() => {}} onClosed={() => {}} />);
    // enter 20 × ₹500 = 10,000
    fireEvent.change(screen.getByLabelText('₹500 count'), { target: { value: '20' } });
    expect(screen.getByTestId('counted-total').textContent).toContain('10,000');
    // expected 10,450 → short 450
    expect(screen.getByTestId('variance').textContent).toMatch(/Short ₹450/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && nvm use 22 && npx vitest run src/pages/owner/cash-register/CloseDrawerSheet.test.jsx`
Expected: FAIL (stub renders null).

- [ ] **Step 3: Implement `CloseDrawerSheet`**

```jsx
// client/src/pages/owner/cash-register/CloseDrawerSheet.jsx
import { useState } from 'react';
import Button from '../../../components/ui/Button.jsx';
import { closeShift } from '../../../api/cashRegister.js';
import { sumDenominations, varianceState } from './cashMath.js';

const NOTES = [500, 200, 100, 50, 20, 10, 5, 2, 1];
const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;
const TONE = { positive: 'text-green-600', warning: 'text-amber-600', negative: 'text-red-600' };

export default function CloseDrawerSheet({ rid, current, onClose, onClosed }) {
  const [counts, setCounts] = useState({});
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const rows = NOTES.map((note) => ({ note, count: Number(counts[note]) || 0 }));
  const counted = sumDenominations(rows);
  const expected = current?.cash?.expected || 0;
  const variance = Math.round((counted - expected) * 100) / 100;
  const vs = varianceState(variance);

  const submit = async () => {
    setSaving(true); setError('');
    try {
      await closeShift(rid, {
        actualCash: counted,
        denominations: rows.filter((r) => r.count > 0),
        notes: notes.trim() || undefined,
      });
      onClosed?.();
    } catch (e) { setError(e.response?.data?.error || 'Could not close the drawer'); }
    finally { setSaving(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} aria-hidden />
      <div className="relative z-10 w-full max-w-lg rounded-t-2xl bg-white p-4 shadow-xl sm:rounded-2xl">
        <h3 className="mb-3 text-base font-bold">Count the drawer</h3>
        {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
        <div className="max-h-72 space-y-1 overflow-y-auto">
          {NOTES.map((note) => (
            <div key={note} className="flex items-center gap-3">
              <span className="w-16 text-sm text-gray-600">₹{note}</span>
              <span className="text-gray-400">×</span>
              <input type="number" min={0} inputMode="numeric" aria-label={`₹${note} count`}
                value={counts[note] ?? ''} onChange={(e) => setCounts((p) => ({ ...p, [note]: e.target.value }))}
                className="w-20 rounded-lg border border-gray-200 px-2 py-2 text-sm" />
              <span className="ml-auto tabular-nums text-sm text-gray-500">{money((Number(counts[note]) || 0) * note)}</span>
            </div>
          ))}
        </div>
        <div className="mt-3 space-y-1 border-t border-gray-100 pt-3 text-sm">
          <div className="flex justify-between"><span>Expected</span><span className="tabular-nums">{money(expected)}</span></div>
          <div className="flex justify-between font-bold"><span>Counted</span><span data-testid="counted-total" className="tabular-nums">{money(counted)}</span></div>
          <div className="flex justify-between font-bold">
            <span>Variance</span>
            <span data-testid="variance" className={`tabular-nums ${TONE[vs.tone]}`}>{vs.label}</span>
          </div>
        </div>
        <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Notes (optional)"
          className="mt-3 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm" />
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} loading={saving}>Close day</Button>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && nvm use 22 && npx vitest run src/pages/owner/cash-register/CloseDrawerSheet.test.jsx`
Expected: PASS.

- [ ] **Step 5: Verify build**

Run: `cd client && nvm use 22 && npm run build 2>&1 | tail -3`
Expected: `files generated`.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/cash-register/CloseDrawerSheet.jsx client/src/pages/owner/cash-register/CloseDrawerSheet.test.jsx
git commit -m "feat(cash-register): denomination counter + close-day (State C)"
```

---

### Task 12: Reports → Day Close becomes read-only history

**Files:**
- Modify: `client/src/pages/owner/ShiftReportsPage.jsx`
- Modify: `client/src/layouts/ReportsLayout.jsx` (rename tab label)

**Interfaces:**
- Consumes: existing `GET /shifts` + `GET /shifts/:id`.
- Produces: `ShiftReportsPage` without the inline "Close Current Shift" form (list + detail only); the Reports tab reads "Day Close".

- [ ] **Step 1: Remove the close form from `ShiftReportsPage`**

In `client/src/pages/owner/ShiftReportsPage.jsx`:
- Delete the state + handler for closing: `showClose`, `openingFloat`, `actualCash`, `notes`, `closing`, and `handleCloseShift` (lines around 30–34 and 49–64).
- Delete the JSX block: the `<div className="mb-6 flex justify-end"><Button ...>Close Current Shift</Button></div>` and the entire `{showClose && (<Card title="Close Shift" ...>…</Card>)}` block.
- Update the header: `subtitle="Daily Z-report history and cash variance"` and the empty-state text to `"No day-close reports yet. Close a day from the Cash Register."`.

- [ ] **Step 2: Rename the Reports tab label**

In `client/src/layouts/ReportsLayout.jsx`, change:

```js
  { to: '/reports/shifts', label: 'Shift Reports' },
```
to:
```js
  { to: '/reports/shifts', label: 'Day Close' },
```

- [ ] **Step 3: Run existing tests + build**

Run: `cd client && nvm use 22 && npx vitest run src/layouts/__tests__/navNoSpotMap.test.jsx && npm run build 2>&1 | tail -3`
Expected: tests PASS; `files generated`.

- [ ] **Step 4: Commit**

```bash
git add client/src/pages/owner/ShiftReportsPage.jsx client/src/layouts/ReportsLayout.jsx
git commit -m "refactor(cash-register): Reports 'Day Close' is read-only history (close moved to Cash Register)"
```

---

### Task 13: Full-suite regression + manual smoke

**Files:** none (verification).

- [ ] **Step 1: Server — run all new + touched suites**

Run:
```bash
cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test \
  src/models/shiftReportStatus.test.js \
  src/controllers/openShift.test.js \
  src/controllers/currentShift.test.js \
  src/controllers/closeShiftDrawer.test.js \
  src/controllers/poCashPayment.test.js \
  src/controllers/shift.controller.test.js \
  src/controllers/expenseStockPurchase.test.js 2>&1 | tail -8
```
Expected: all `pass`, `fail 0`.

- [ ] **Step 2: Client — run cash-register + expenses suites**

Run:
```bash
cd client && nvm use 22 && npx vitest run src/pages/owner/cash-register src/pages/owner/expenses/__tests__ 2>&1 | tail -8
```
Expected: all pass.

- [ ] **Step 3: Manual smoke (dev servers on :8000/:5173, 9 Teas)**

- Open **Cash Register** from the sidebar → "Open drawer" (float pre-filled) → drawer opens.
- Add an **Expense** (chip category) and a **Personal use** → both appear in "Today's entries", "Expected in drawer" drops.
- Add an expense from **Expenses page** → it also shows in the Cash Register after refresh (bidirectional).
- **Count & close** → enter denominations → variance shows (color + label) → "Close day" → returns to closed state; the Z-report appears under **Reports → Day Close**.

- [ ] **Step 4: Commit (if any smoke fixes were needed)**

```bash
git add -A && git commit -m "test(cash-register): full-suite regression green"
```

---

## Self-Review Notes (author)

- **Spec coverage:** §2 model → Tasks 1–2; §3 endpoints → Tasks 3–6; §4 screen states A/B/C → Tasks 9–11; §4.5 quick-add → Task 10; §5 Reports separation → Task 12; §6 automation is emergent from Tasks 4/9; §7 edge cases (double-open 409 T3, immutable snapshot T5, credit-PO exclusion T4/6, cash-only reconcile T4) covered; §8 testing → Tasks 1,3,4,5,6,7,11,13.
- **Types consistent:** `getCurrentShift` payload keys (`cash.expected`, `digital.upi`, `entries[].kind`, `creditPOs[]`) are consumed verbatim in `DrawerSummary`/`EntriesList`/`CloseDrawerSheet`. `closeShift` body `{ actualCash, denominations, notes }` matches Task 5 + Task 11.
- **Known simplification (noted in-task):** "Stock purchase" quick-add links to the existing Inventory Add-stock drawer instead of duplicating the ingredient-rows form (YAGNI).
