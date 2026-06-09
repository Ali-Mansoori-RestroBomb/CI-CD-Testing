# Expenses & Withdrawal — M2 Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add threshold-based owner approvals (un-gated, part of the Expenses module) and cash-drawer day-end reconciliation (an enhancement to the existing Growth+ `ShiftReport`/Z-report) so cash expenses/withdrawals net against the till.

**Architecture:** Part A (Approvals) extends `expenses.controller.js` + `expenses.routes.js`: `createExpense` now sets `approval.status` from a per-restaurant `settings.expenses.approvalThreshold` (owner → auto-approved; non-owner ≥ threshold → pending); new owner-only approve/reject/pending/settings endpoints. Part B (Cash reconciliation) extends `ShiftReport` + `shift.controller.closeShift` (which stays under the gated `shiftReports` plan feature): the close step accepts an opening float + denomination count and subtracts **approved, non-voided cash** expenses/withdrawals (and adds deposits) from the expected drawer total.

**Tech Stack:** Node + Express + Mongoose (ESM). Tests: `node:test` (mocked) + vitest/supertest/mongo (integration). Run from `server/`.

**Spec:** `docs/superpowers/specs/2026-06-08-expenses-and-withdrawal-design.md` (M2). **Builds on:** M1 backend (`Expense`, `ExpenseCategory`, `expenses.controller.js`, `expenses.routes.js`) + the existing `ShiftReport`/`shift.controller.js`.

**Gating decision (locked):** approvals = **un-gated** (role-gated: owner-only for decisions/settings; recording stays owner/manager/cashier). Cash reconciliation rides the existing **`shiftReports` (Growth+)** gate — recording cash expenses is un-gated, but netting them into the day-end drawer is a Shift Reports capability. No separate `/shifts/open` endpoint (opening float is entered at close).

---

## File Structure

- `server/src/models/Restaurant.js` (modify) — add `settings.expenses.approvalThreshold` (default 2000).
- `server/src/controllers/expenses.controller.js` (modify) — threshold in `createExpense`; add `approveExpense`/`rejectExpense`/`listPending`/`getExpenseSettings`/`updateExpenseSettings`.
- `server/src/controllers/expenses.controller.test.js` (modify) — mock `Restaurant.findById` in create tests; add threshold + approve/reject/pending/settings cases.
- `server/src/routes/expenses.routes.js` (modify) — add the new owner-only routes.
- `server/src/controllers/__tests__/expenses.integration.test.js` (modify) — add an approval-flow integration test.
- `server/src/models/ShiftReport.js` (modify) — `openingFloat`, `cash.payIns/expenses/withdrawals`, `denominations`, `openedBy/openedByName`.
- `server/src/controllers/shift.controller.js` (modify) — `closeShift` nets approved cash expenses; expected = float + cashSales + deposits − expenses − withdrawals.
- `server/src/controllers/shift.controller.test.js` (create) — node:test for the reconciliation math.

---

## Part A — Approvals (un-gated)

### Task 1: Restaurant `settings.expenses.approvalThreshold`

**Files:**
- Modify: `server/src/models/Restaurant.js`
- Test: `server/src/models/restaurantExpenseSettings.test.js` (create)

- [ ] **Step 1: Write the failing test**

`server/src/models/restaurantExpenseSettings.test.js`:
```js
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';

describe('Restaurant expense settings', () => {
  let Restaurant;
  before(async () => { ({ default: Restaurant } = await import('./Restaurant.js')); });

  it('defaults settings.expenses.approvalThreshold to 2000', () => {
    const r = new Restaurant({});
    assert.equal(r.settings.expenses.approvalThreshold, 2000);
  });

  it('accepts a custom threshold', () => {
    const r = new Restaurant({ settings: { expenses: { approvalThreshold: 5000 } } });
    assert.equal(r.settings.expenses.approvalThreshold, 5000);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd server && node --test src/models/restaurantExpenseSettings.test.js`
Expected: FAIL — `r.settings.expenses` is undefined (cannot read `approvalThreshold`).

- [ ] **Step 3: Add the schema field**

In `server/src/models/Restaurant.js`, inside the `settings: { ... }` object (e.g. immediately after the `timezone` line near line 83), add:
```js
      expenses: {
        approvalThreshold: { type: Number, default: 2000 },
      },
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd server && node --test src/models/restaurantExpenseSettings.test.js`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Restaurant.js server/src/models/restaurantExpenseSettings.test.js
git commit -m "feat(expenses): Restaurant settings.expenses.approvalThreshold (default 2000)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: Threshold approval in `createExpense`

**Files:**
- Modify: `server/src/controllers/expenses.controller.js`
- Modify: `server/src/controllers/expenses.controller.test.js`

- [ ] **Step 1: Update existing create tests to mock Restaurant + add threshold cases**

In `server/src/controllers/expenses.controller.test.js`:

(a) Add the import near the top (after the `Expense` import):
```js
import Restaurant from '../models/Restaurant.js';
```
(b) Add this helper near the other helpers (after `mockReq`):
```js
function mockRestaurantThreshold(threshold = 2000) {
  return mock.method(Restaurant, 'findById', () => ({ select: () => ({ lean: async () => ({ settings: { expenses: { approvalThreshold: threshold } } }) }) }));
}
```
(c) In EVERY test inside `describe('expenses.controller create', ...)` that reaches `Expense.create` (i.e. the ones that currently mock `Expense.create` and expect 201 — the "creates an approved expense" test and the deposit-related ones), add a restaurant mock at the start of the `try`/setup and restore it in `finally`. Concretely, for the first test ("creates an approved expense, stamping recordedBy"), change the spy setup to also create `const restSpy = mockRestaurantThreshold(2000);` and add `restSpy.mock.restore();` in the `finally`. Do the same for any other create test that expects a 201 (deposit success, etc.). Validation-only tests that return 400 before `Expense.create` (bad amount, missing category, invalid ids, invalid occurredAt) do NOT need the restaurant mock because the threshold load happens AFTER validation — leave them unchanged.

(d) Add two new tests to the create describe block:
```js
  it('marks a non-owner entry >= threshold as pending', async () => {
    const restSpy = mockRestaurantThreshold(2000);
    let created = null;
    const spy = mock.method(Expense, 'create', async (doc) => { created = doc; return { _id: 'e1', ...doc }; });
    try {
      const res = mockRes();
      await ctrl.createExpense(mockReq({ role: 'manager', body: { type: 'deposit', amount: 5000, paymentMode: 'cash' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 201);
      assert.equal(created.approval.status, 'pending');
      assert.equal(created.approval.by, null);
    } finally { spy.mock.restore(); restSpy.mock.restore(); }
  });

  it('auto-approves a non-owner entry below threshold', async () => {
    const restSpy = mockRestaurantThreshold(2000);
    const spy = mock.method(Expense, 'create', async (doc) => ({ _id: 'e1', ...doc }));
    try {
      const res = mockRes();
      await ctrl.createExpense(mockReq({ role: 'cashier', body: { type: 'deposit', amount: 100, paymentMode: 'cash' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 201);
      assert.equal(res.body.approval.status, 'approved');
    } finally { spy.mock.restore(); restSpy.mock.restore(); }
  });

  it('auto-approves an owner entry even above threshold (no restaurant load)', async () => {
    const spy = mock.method(Expense, 'create', async (doc) => ({ _id: 'e1', ...doc }));
    try {
      const res = mockRes();
      await ctrl.createExpense(mockReq({ role: 'owner', body: { type: 'deposit', amount: 99999, paymentMode: 'cash' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 201);
      assert.equal(res.body.approval.status, 'approved');
    } finally { spy.mock.restore(); }
  });
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd server && node --test src/controllers/expenses.controller.test.js`
Expected: FAIL — the new "pending" test fails (current code hardcodes `approved`); and the owner test passes only once the code skips the restaurant load for owners.

- [ ] **Step 3: Implement the threshold logic**

In `server/src/controllers/expenses.controller.js`:

(a) Add the import near the top (after the `Expense` import):
```js
import Restaurant from '../models/Restaurant.js';
```
(b) In `createExpense`, replace the single hardcoded approval line:
```js
      // M1: every entry auto-approved. Threshold approval arrives in M2.
      approval: { status: 'approved', by: toObjectIdOrNull(req.user?.id), byName: recorderName, at: now, note: '' },
```
with a computed approval. Insert this block immediately BEFORE the `const doc = {` literal (it uses `now`, `recorderName`, `amount`, `restaurantId`, all already declared above that point):
```js
    // M2: owner-entered = auto-approved; a non-owner entry >= the restaurant threshold needs approval.
    const role = req.user?.role || '';
    let approval = { status: 'approved', by: toObjectIdOrNull(req.user?.id), byName: recorderName, at: now, note: '' };
    if (role !== 'owner') {
      const rest = await Restaurant.findById(restaurantId).select('settings.expenses.approvalThreshold').lean();
      const threshold = rest?.settings?.expenses?.approvalThreshold ?? 2000;
      if (amount >= threshold) {
        approval = { status: 'pending', by: null, byName: '', at: null, note: '' };
      }
    }
```
and in the `doc` literal use `approval,` instead of the inline `approval: { ... }`.

- [ ] **Step 4: Run to verify it passes**

Run: `cd server && node --test src/controllers/expenses.controller.test.js`
Expected: PASS (all prior + 3 new). Confirm the existing "creates an approved expense" test still passes (manager, ₹250 < 2000 → approved).

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/expenses.controller.js server/src/controllers/expenses.controller.test.js
git commit -m "feat(expenses): threshold-based approval on create (owner auto, non-owner >= threshold pending)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: Approve / reject / pending / settings endpoints + routes

**Files:**
- Modify: `server/src/controllers/expenses.controller.js`
- Modify: `server/src/routes/expenses.routes.js`
- Modify: `server/src/controllers/expenses.controller.test.js`
- Modify: `server/src/controllers/__tests__/expenses.integration.test.js`

- [ ] **Step 1: Write the failing unit tests (append to `expenses.controller.test.js`)**

```js
describe('expenses.controller approvals', () => {
  let ctrl;
  before(async () => { ctrl = await import('./expenses.controller.js'); });

  it('approveExpense flips a pending entry to approved', async () => {
    let filter = null;
    const spy = mock.method(Expense, 'findOneAndUpdate', async (f, u) => { filter = f; return { _id: 'e1', approval: { status: 'approved' } }; });
    try {
      const res = mockRes();
      await ctrl.approveExpense(mockReq({ role: 'owner', params: { id: 'e1' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      assert.equal(filter['approval.status'], 'pending'); // only pending rows can be decided
    } finally { spy.mock.restore(); }
  });

  it('approveExpense 404s when nothing pending matched', async () => {
    const spy = mock.method(Expense, 'findOneAndUpdate', async () => null);
    try {
      const res = mockRes();
      await ctrl.rejectExpense(mockReq({ role: 'owner', params: { id: 'e1' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 404);
    } finally { spy.mock.restore(); }
  });

  it('updateExpenseSettings rejects a negative threshold', async () => {
    const res = mockRes();
    await ctrl.updateExpenseSettings(mockReq({ role: 'owner', body: { approvalThreshold: -1 } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd server && node --test src/controllers/expenses.controller.test.js`
Expected: FAIL — `ctrl.approveExpense` / `ctrl.updateExpenseSettings` are not functions.

- [ ] **Step 3: Implement the endpoints (append to `expenses.controller.js`)**

```js
async function decide(req, res, next, status) {
  try {
    const restaurantId = assertAccess(req);
    const updated = await Expense.findOneAndUpdate(
      { _id: req.params.id, restaurantId, 'approval.status': 'pending', 'voided.isVoided': { $ne: true } },
      { $set: { approval: { status, by: toObjectIdOrNull(req.user?.id), byName: req.user?.name || req.user?.email || '', at: new Date(), note: String(req.body?.note || '') } } },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'No pending expense found' });
    res.json(updated);
  } catch (err) { next(err); }
}
export function approveExpense(req, res, next) { return decide(req, res, next, 'approved'); }
export function rejectExpense(req, res, next) { return decide(req, res, next, 'rejected'); }

export async function listPending(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const rows = await Expense.find({ restaurantId, 'approval.status': 'pending', 'voided.isVoided': { $ne: true } })
      .sort({ occurredAt: -1 }).populate('category', 'name kind').lean();
    res.json({ expenses: rows });
  } catch (err) { next(err); }
}

export async function getExpenseSettings(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const rest = await Restaurant.findById(restaurantId).select('settings.expenses.approvalThreshold').lean();
    res.json({ approvalThreshold: rest?.settings?.expenses?.approvalThreshold ?? 2000 });
  } catch (err) { next(err); }
}

export async function updateExpenseSettings(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const t = Number(req.body?.approvalThreshold);
    if (!Number.isFinite(t) || t < 0) return res.status(400).json({ error: 'approvalThreshold must be a number >= 0' });
    await Restaurant.updateOne({ _id: restaurantId }, { $set: { 'settings.expenses.approvalThreshold': t } });
    res.json({ approvalThreshold: t });
  } catch (err) { next(err); }
}
```

- [ ] **Step 4: Add the routes**

In `server/src/routes/expenses.routes.js`:
(a) Update the auth import to include `requireOwner`:
```js
import { requireBilling, requireOwnerOrManager, requireOwner } from '../middleware/auth.middleware.js';
```
(b) Update the controller import to include the new functions:
```js
import {
  createExpense, getExpense, listExpenses, voidExpense, expensesSummary,
  listCategories, createCategory, archiveCategory, uploadReceipt,
  approveExpense, rejectExpense, listPending, getExpenseSettings, updateExpenseSettings,
} from '../controllers/expenses.controller.js';
```
(c) Add these routes. Put `pending` + `settings` with the other literal-segment routes (BEFORE the `/:id` routes), and approve/reject near void:
```js
// Approvals (owner only)
router.get('/:restaurantId/expenses/pending', requireOwner, listPending);
router.get('/:restaurantId/expenses/settings', requireOwner, getExpenseSettings);
router.put('/:restaurantId/expenses/settings', requireOwner, updateExpenseSettings);
router.post('/:restaurantId/expenses/:id/approve', requireOwner, validateObjectId('id'), approveExpense);
router.post('/:restaurantId/expenses/:id/reject', requireOwner, validateObjectId('id'), rejectExpense);
```
(Ensure `pending`/`settings` lines appear ABOVE `router.get('/:restaurantId/expenses/:id', ...)`.)

- [ ] **Step 5: Add an integration test (append to `expenses.integration.test.js`)**

(a) Extend the existing `app(role)` helper (it already takes a `role` param) to wire the new routes, and import the new controller functions. Add to the imports from `../expenses.controller.js`: `approveExpense, rejectExpense, listPending, getExpenseSettings, updateExpenseSettings`. Add to the `app()` helper body (alongside the existing `a.get/post(...)` lines):
```js
  a.get('/x/expenses/pending', inject, listPending);
  a.get('/x/expenses/settings', inject, getExpenseSettings);
  a.put('/x/expenses/settings', inject, updateExpenseSettings);
  a.post('/x/expenses/:id/approve', inject, approveExpense);
  a.post('/x/expenses/:id/reject', inject, rejectExpense);
```
(b) Add `import Restaurant from '../../models/Restaurant.js';` at the top, and add `await Restaurant.deleteMany({});` to the existing `beforeEach`.
(c) Add the flow test (uses a raw collection insert to set the threshold without tripping Restaurant's required-field validation):
```js
test('threshold approval flow: pending → approve', async () => {
  // raw insert avoids Restaurant required-field validation — we only need the threshold readable
  await Restaurant.collection.insertOne({ _id: new mongoose.Types.ObjectId(RID), name: 'T', settings: { expenses: { approvalThreshold: 100 } } });

  // manager creates a 500 deposit → over the 100 threshold → pending
  const made = await request(app('manager')).post('/x/expenses').send({ type: 'deposit', amount: 500, paymentMode: 'cash' });
  expect(made.status).toBe(201);
  expect(made.body.approval.status).toBe('pending');

  // appears in the owner pending queue
  const pending = await request(app('owner')).get('/x/expenses/pending');
  expect(pending.body.expenses.length).toBe(1);

  // owner approves
  const ok = await request(app('owner')).post(`/x/expenses/${made.body._id}/approve`).send({ note: 'fine' });
  expect(ok.status).toBe(200);
  expect(ok.body.approval.status).toBe('approved');

  // and is gone from the pending queue
  const after = await request(app('owner')).get('/x/expenses/pending');
  expect(after.body.expenses.length).toBe(0);
});
```
(Note: `RID` and `mongoose` are already imported at the top of this test file.)

- [ ] **Step 6: Run all server tests to verify they pass**

Run: `cd server && node --test src/controllers/expenses.controller.test.js && npx vitest run src/controllers/__tests__/expenses.integration.test.js`
Expected: all PASS.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/expenses.controller.js server/src/routes/expenses.routes.js server/src/controllers/expenses.controller.test.js server/src/controllers/__tests__/expenses.integration.test.js
git commit -m "feat(expenses): approve/reject/pending queue + approval-threshold settings (owner-only)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Part B — Cash reconciliation (gated ShiftReport)

### Task 4: Extend `ShiftReport` schema

**Files:**
- Modify: `server/src/models/ShiftReport.js`

- [ ] **Step 1: Add fields**

In `server/src/models/ShiftReport.js`, extend the `paymentSummary.cash` object and add top-level fields. Change the `cash` block from:
```js
      cash: {
        expected: { type: Number, default: 0 },
        actual: { type: Number, default: 0 },
        variance: { type: Number, default: 0 },
      },
```
to:
```js
      cash: {
        expected: { type: Number, default: 0 },
        actual: { type: Number, default: 0 },
        variance: { type: Number, default: 0 },
        payIns: { type: Number, default: 0 },
        expenses: { type: Number, default: 0 },
        withdrawals: { type: Number, default: 0 },
      },
```
And add these to the top level of the schema (e.g. after `closedByName`):
```js
    openingFloat: { type: Number, default: 0 },
    openedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    openedByName: { type: String },
    denominations: [{ note: { type: Number }, count: { type: Number } }],
```

- [ ] **Step 2: Syntax check**

Run: `cd server && node --check src/models/ShiftReport.js`
Expected: no output (valid). (Behavior verified in Task 5.)

- [ ] **Step 3: Commit**

```bash
git add server/src/models/ShiftReport.js
git commit -m "feat(expenses): ShiftReport cash fields (float, payIns/expenses/withdrawals, denominations)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 5: Net approved cash expenses in `closeShift`

**Files:**
- Modify: `server/src/controllers/shift.controller.js`
- Test: `server/src/controllers/shift.controller.test.js` (create)

- [ ] **Step 1: Write the failing test**

`server/src/controllers/shift.controller.test.js`:
```js
import { describe, it, mock, before } from 'node:test';
import assert from 'node:assert/strict';
import Order from '../models/Order.js';
import Expense from '../models/Expense.js';
import ShiftReport from '../models/ShiftReport.js';

const RID = '507f1f77bcf86cd799439011';
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(d){this.body=d;return this;} }; }
function mockReq(body = {}) { return { params: { restaurantId: RID }, body, user: { id: 'u1', name: 'Owner', role: 'owner', restaurantId: RID } }; }
function findLean(docs) { return { lean: async () => docs }; }

describe('shift.controller closeShift cash reconciliation', () => {
  let closeShift;
  before(async () => { ({ closeShift } = await import('./shift.controller.js')); });

  it('expected = float + cashSales + deposits - expenses - withdrawals', async () => {
    // 2 cash orders = 1000 cash sales
    const orderSpy = mock.method(Order, 'find', () => findLean([
      { status: 'received', totalAmount: 600, paymentMethod: 'cash' },
      { status: 'received', totalAmount: 400, paymentMethod: 'cash' },
    ]));
    // approved cash expenses: expense 300, withdrawal 200, deposit 100
    const expSpy = mock.method(Expense, 'aggregate', async () => ([
      { _id: 'expense', total: 300 }, { _id: 'withdrawal', total: 200 }, { _id: 'deposit', total: 100 },
    ]));
    let saved = null;
    const shiftSpy = mock.method(ShiftReport, 'create', async (doc) => { saved = doc; return { _id: 's1', ...doc }; });
    try {
      const res = mockRes();
      // openingFloat 500, actualCash 1050
      await closeShift(mockReq({ openingFloat: 500, actualCash: 1050 }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 201);
      // expected = 500 + 1000 + 100 - 300 - 200 = 1100
      assert.equal(saved.paymentSummary.cash.expected, 1100);
      assert.equal(saved.paymentSummary.cash.expenses, 300);
      assert.equal(saved.paymentSummary.cash.withdrawals, 200);
      assert.equal(saved.openingFloat, 500);
      // variance = 1050 - 1100 = -50 (Under)
      assert.equal(saved.paymentSummary.cash.variance, -50);
    } finally { orderSpy.mock.restore(); expSpy.mock.restore(); shiftSpy.mock.restore(); }
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd server && node --test src/controllers/shift.controller.test.js`
Expected: FAIL — `saved.paymentSummary.cash.expected` is the old cash-sales-only value (1000), not 1100; `cash.expenses`/`openingFloat` undefined.

- [ ] **Step 3: Extend `closeShift`**

In `server/src/controllers/shift.controller.js`:
(a) Add imports at the top:
```js
import mongoose from 'mongoose';
import Expense from '../models/Expense.js';
```
(b) Inside `closeShift`, after the existing loop that computes the cash-sales total (currently accumulated into `cashExpected`), add the cash-entry netting and recompute the expected total. Replace the `cashExpected` usage as follows. After the `for (const order of orders) { ... }` loop, insert:
```js
    const cashSales = cashExpected; // the loop above summed cash-payment orders

    const openingFloat = Number(req.body.openingFloat) || 0;
    const denominations = Array.isArray(req.body.denominations) ? req.body.denominations : [];

    const cashAgg = await Expense.aggregate([
      {
        $match: {
          restaurantId: new mongoose.Types.ObjectId(restaurantId),
          paymentMode: 'cash',
          'approval.status': 'approved',
          'voided.isVoided': { $ne: true },
          occurredAt: { $gte: shiftStart, $lte: shiftEnd },
        },
      },
      { $group: { _id: '$type', total: { $sum: '$amount' } } },
    ]);
    let cashExpensesTotal = 0, cashWithdrawalsTotal = 0, cashDepositsTotal = 0;
    for (const row of cashAgg) {
      if (row._id === 'expense') cashExpensesTotal = row.total || 0;
      else if (row._id === 'withdrawal') cashWithdrawalsTotal = row.total || 0;
      else if (row._id === 'deposit') cashDepositsTotal = row.total || 0;
    }
    const expectedCash = openingFloat + cashSales + cashDepositsTotal - cashExpensesTotal - cashWithdrawalsTotal;
```
(c) Change the `ShiftReport.create({ ... })` call's `paymentSummary.cash` block + add the new top-level fields. Replace:
```js
      paymentSummary: {
        cash: {
          expected: cashExpected,
          actual: actualCash != null ? Number(actualCash) : cashExpected,
          variance: actualCash != null ? Number(actualCash) - cashExpected : 0,
        },
        card: { total: cardTotal },
        upi: { total: upiTotal },
        online: { total: onlineTotal },
      },
```
with:
```js
      openingFloat,
      openedBy: req.user.id,
      openedByName: req.user.name || req.user.email,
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
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd server && node --test src/controllers/shift.controller.test.js`
Expected: PASS (1 test).

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/shift.controller.js server/src/controllers/shift.controller.test.js
git commit -m "feat(expenses): closeShift nets approved cash expenses/withdrawals into the drawer

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review (spec coverage)

- Approval threshold (owner auto, non-owner ≥ threshold pending), configurable → Tasks 1–2. ✔
- Approve / reject / pending queue, owner-only → Task 3. ✔
- Cash reconciliation: opening float + net approved cash expenses/withdrawals/deposits, denominations, over/under → Tasks 4–5. ✔
- Only **approved + non-voided cash** rows affect the drawer (pending excluded) → Task 5 `$match`. ✔
- Cash recon stays under the gated `shiftReports` routes (unchanged gating) → no route-gate change. ✔
- **Deferred (correctly out of M2 backend):** the frontend approvals queue + day-end UI + Fast-POS petty-cash entry (M2 frontend plan); a separate `/shifts/open` open-session (YAGNI — float entered at close).

## Verification

```bash
cd server && node --test src/models/restaurantExpenseSettings.test.js src/controllers/expenses.controller.test.js src/controllers/shift.controller.test.js
cd server && npx vitest run src/controllers/__tests__/expenses.integration.test.js
```
All green = M2 backend done.
