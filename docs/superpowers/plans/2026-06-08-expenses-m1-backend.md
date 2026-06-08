# Expenses & Withdrawal — M1 Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the server-side append-only Expense ledger + categories + summary + receipt upload API (un-gated, role-gated) so the "Expenses & Withdrawal" tab (next plan) has a backend.

**Architecture:** A new append-only `Expense` model (mirrors `StockLog`/`WasteLog`) and an `ExpenseCategory` model with seeded global defaults, exposed via `expenses.controller.js` + `expenses.routes.js` mounted under `/api/v1/restaurants`. Auth reuses `requireBilling` (owner/manager/cashier) for record/read, `requireOwnerOrManager` for void/category management. All entries auto-`approved` in M1 (threshold approval is M2). Receipt images upload via the existing `storage.service.js` `putPublicObject`.

**Tech Stack:** Node + Express + Mongoose (ES modules). Tests: `node:test` (mocked Mongoose, unit) + vitest + supertest + mongodb-memory-server (integration). Run server from `server/`.

**Spec:** `docs/superpowers/specs/2026-06-08-expenses-and-withdrawal-design.md` (this plan = milestone M1, backend only).

---

## File Structure

- `server/src/models/ExpenseCategory.js` (create) — category collection + exported `DEFAULT_EXPENSE_CATEGORIES`.
- `server/src/scripts/seed-expense-categories.js` (create) — idempotent global-default seeder + exported `seedGlobalExpenseCategories()`.
- `server/src/models/Expense.js` (create) — append-only ledger model.
- `server/src/controllers/expenses.controller.js` (create) — create / get / list / void / summary / categories / receipt.
- `server/src/routes/expenses.routes.js` (create) — route table + auth.
- `server/src/app.js` (modify) — mount the routes.
- Tests:
  - `server/src/models/expenseCategory.test.js` (node:test) — defaults array shape + model validation.
  - `server/src/models/expense.test.js` (node:test) — schema validation.
  - `server/src/controllers/expenses.controller.test.js` (node:test, mocked) — create approval/validation + summary shaping + category merge logic.
  - `server/src/controllers/__tests__/expenses.integration.test.js` (vitest + supertest + mongo) — CRUD, filters, role gating, seed idempotency, receipt upload (storage mocked).

---

## Data Contracts (used across tasks)

**Expense document:**
```js
{
  restaurantId, type: 'expense'|'withdrawal'|'deposit', amount: Number,
  occurredAt: Date,
  category: ObjectId|null, subCategory: String,
  paymentMode: 'cash'|'upi'|'card'|'bank'|'credit',
  paidTo: String, supplierId: ObjectId|null,
  spentBy: { staffId: ObjectId|null, name: String },
  recordedBy: { userId: ObjectId|null, name: String, role: String },
  approval: { status: 'approved'|'pending'|'rejected', by: ObjectId|null, byName: String, at: Date, note: String },
  notes: String, receiptUrl: String,
  voided: { isVoided: Boolean, by: ObjectId|null, byName: String, at: Date, reason: String },
  createdAt, updatedAt,
}
```
**ExpenseCategory document:** `{ restaurantId: ObjectId|null, name, kind: 'expense'|'withdrawal', isDefault: Boolean, archived: Boolean }`.

---

## Task 1: `ExpenseCategory` model + default list

**Files:**
- Create: `server/src/models/ExpenseCategory.js`
- Test: `server/src/models/expenseCategory.test.js`

- [ ] **Step 1: Write the failing test**

`server/src/models/expenseCategory.test.js`:
```js
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';

describe('ExpenseCategory model', () => {
  let ExpenseCategory, DEFAULT_EXPENSE_CATEGORIES;
  before(async () => {
    ({ default: ExpenseCategory, DEFAULT_EXPENSE_CATEGORIES } = await import('./ExpenseCategory.js'));
  });

  it('exports a non-empty default list with expense + withdrawal kinds', () => {
    assert.ok(Array.isArray(DEFAULT_EXPENSE_CATEGORIES));
    assert.ok(DEFAULT_EXPENSE_CATEGORIES.length >= 10);
    const names = DEFAULT_EXPENSE_CATEGORIES.map((c) => c.name);
    assert.ok(names.includes('Petty Cash / Miscellaneous'));
    assert.ok(names.includes('Owner Withdrawal / Drawings'));
    assert.ok(DEFAULT_EXPENSE_CATEGORIES.every((c) => c.kind === 'expense' || c.kind === 'withdrawal'));
  });

  it('requires name + kind and rejects a bad kind', () => {
    const bad = new ExpenseCategory({ name: 'X', kind: 'nope' });
    const err = bad.validateSync();
    assert.ok(err.errors.kind, 'kind enum enforced');
    const missing = new ExpenseCategory({ kind: 'expense' });
    assert.ok(missing.validateSync().errors.name, 'name required');
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd server && node --test src/models/expenseCategory.test.js`
Expected: FAIL — `Cannot find module './ExpenseCategory.js'`.

- [ ] **Step 3: Implement the model**

`server/src/models/ExpenseCategory.js`:
```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

const ExpenseCategorySchema = new Schema(
  {
    // null restaurantId = global seed shared by all restaurants
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', default: null, index: true },
    name: { type: String, required: true, trim: true },
    kind: { type: String, enum: ['expense', 'withdrawal'], required: true },
    isDefault: { type: Boolean, default: false },
    archived: { type: Boolean, default: false },
  },
  { timestamps: true }
);

ExpenseCategorySchema.index({ restaurantId: 1, name: 1 }, { unique: true });

// Seeded once as global rows (restaurantId: null, isDefault: true).
export const DEFAULT_EXPENSE_CATEGORIES = [
  { name: 'Rent', kind: 'expense' },
  { name: 'Salary / Wages', kind: 'expense' },
  { name: 'Raw Material / Purchase', kind: 'expense' },
  { name: 'Utilities', kind: 'expense' },
  { name: 'Delivery Commission', kind: 'expense' },
  { name: 'Repairs & Maintenance', kind: 'expense' },
  { name: 'Marketing', kind: 'expense' },
  { name: 'Packaging', kind: 'expense' },
  { name: 'Petty Cash / Miscellaneous', kind: 'expense' },
  { name: 'Owner Withdrawal / Drawings', kind: 'withdrawal' },
  { name: 'Bank Deposit', kind: 'withdrawal' },
];

export default mongoose.model('ExpenseCategory', ExpenseCategorySchema);
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd server && node --test src/models/expenseCategory.test.js`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/models/ExpenseCategory.js server/src/models/expenseCategory.test.js
git commit -m "feat(expenses): ExpenseCategory model + default category list

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: Global-default seed script

**Files:**
- Create: `server/src/scripts/seed-expense-categories.js`
- Test: covered by the integration test in Task 6 (idempotency); this task adds the runnable script + exported function.

- [ ] **Step 1: Implement the seeder**

`server/src/scripts/seed-expense-categories.js`:
```js
/**
 * Idempotent seeder for global default expense categories (restaurantId: null).
 * Safe to run repeatedly. Importable as seedGlobalExpenseCategories() for tests/boot.
 *
 * Run once after deploy:  cd server && node src/scripts/seed-expense-categories.js
 */
import mongoose from 'mongoose';
import ExpenseCategory, { DEFAULT_EXPENSE_CATEGORIES } from '../models/ExpenseCategory.js';

export async function seedGlobalExpenseCategories() {
  let inserted = 0;
  for (const cat of DEFAULT_EXPENSE_CATEGORIES) {
    const res = await ExpenseCategory.updateOne(
      { restaurantId: null, name: cat.name },
      { $setOnInsert: { ...cat, restaurantId: null, isDefault: true, archived: false } },
      { upsert: true }
    );
    if (res.upsertedCount) inserted += 1;
  }
  return { total: DEFAULT_EXPENSE_CATEGORIES.length, inserted };
}

// CLI entrypoint
if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error('MONGODB_URI not set'); process.exit(1); }
  mongoose
    .connect(uri)
    .then(seedGlobalExpenseCategories)
    .then((r) => { console.log(`Seeded expense categories: ${r.inserted} new of ${r.total}`); return mongoose.disconnect(); })
    .then(() => process.exit(0))
    .catch((e) => { console.error(e); process.exit(1); });
}
```

- [ ] **Step 2: Syntax check**

Run: `cd server && node --check src/scripts/seed-expense-categories.js`
Expected: no output (valid). (Functional idempotency is verified by the Task 6 integration test.)

- [ ] **Step 3: Commit**

```bash
git add server/src/scripts/seed-expense-categories.js
git commit -m "feat(expenses): idempotent global expense-category seeder

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 3: `Expense` model

**Files:**
- Create: `server/src/models/Expense.js`
- Test: `server/src/models/expense.test.js`

- [ ] **Step 1: Write the failing test**

`server/src/models/expense.test.js`:
```js
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

const RID = new mongoose.Types.ObjectId();

describe('Expense model', () => {
  let Expense;
  before(async () => { ({ default: Expense } = await import('./Expense.js')); });

  it('accepts a valid expense', () => {
    const e = new Expense({ restaurantId: RID, type: 'expense', amount: 500, paymentMode: 'cash' });
    assert.equal(e.validateSync(), undefined);
    assert.equal(e.approval.status, 'approved'); // default
    assert.equal(e.voided.isVoided, false);      // default
    assert.ok(e.occurredAt instanceof Date);      // defaulted
  });

  it('rejects bad enums and non-positive amount', () => {
    const e = new Expense({ restaurantId: RID, type: 'nope', amount: 0, paymentMode: 'btc' });
    const err = e.validateSync();
    assert.ok(err.errors.type, 'type enum');
    assert.ok(err.errors.paymentMode, 'paymentMode enum');
    assert.ok(err.errors.amount, 'amount must be > 0');
  });

  it('requires restaurantId and amount', () => {
    const err = new Expense({ type: 'expense', paymentMode: 'cash' }).validateSync();
    assert.ok(err.errors.restaurantId);
    assert.ok(err.errors.amount);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd server && node --test src/models/expense.test.js`
Expected: FAIL — `Cannot find module './Expense.js'`.

- [ ] **Step 3: Implement the model**

`server/src/models/Expense.js`:
```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

const ExpenseSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    type: { type: String, enum: ['expense', 'withdrawal', 'deposit'], required: true },
    amount: { type: Number, required: true, min: [0.01, 'amount must be greater than 0'] },
    occurredAt: { type: Date, default: Date.now },

    category: { type: Schema.Types.ObjectId, ref: 'ExpenseCategory', default: null },
    subCategory: { type: String, trim: true, default: '' },

    paymentMode: { type: String, enum: ['cash', 'upi', 'card', 'bank', 'credit'], required: true },
    paidTo: { type: String, trim: true, default: '' },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', default: null },

    spentBy: {
      staffId: { type: Schema.Types.ObjectId, ref: 'Staff', default: null },
      name: { type: String, default: '' },
    },
    recordedBy: {
      userId: { type: Schema.Types.ObjectId, default: null },
      name: { type: String, default: '' },
      role: { type: String, default: '' },
    },
    approval: {
      status: { type: String, enum: ['approved', 'pending', 'rejected'], default: 'approved' },
      by: { type: Schema.Types.ObjectId, default: null },
      byName: { type: String, default: '' },
      at: { type: Date, default: null },
      note: { type: String, default: '' },
    },
    notes: { type: String, default: '' },
    receiptUrl: { type: String, default: '' },

    voided: {
      isVoided: { type: Boolean, default: false },
      by: { type: Schema.Types.ObjectId, default: null },
      byName: { type: String, default: '' },
      at: { type: Date, default: null },
      reason: { type: String, default: '' },
    },
  },
  { timestamps: true }
);

ExpenseSchema.index({ restaurantId: 1, occurredAt: -1 });
ExpenseSchema.index({ restaurantId: 1, 'approval.status': 1 });
ExpenseSchema.index({ restaurantId: 1, type: 1, paymentMode: 1 });

export default mongoose.model('Expense', ExpenseSchema);
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd server && node --test src/models/expense.test.js`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Expense.js server/src/models/expense.test.js
git commit -m "feat(expenses): append-only Expense ledger model

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 4: Controller — create / get / list / void (with unit tests)

**Files:**
- Create: `server/src/controllers/expenses.controller.js`
- Test: `server/src/controllers/expenses.controller.test.js`

- [ ] **Step 1: Write the failing unit test**

`server/src/controllers/expenses.controller.test.js`:
```js
/**
 * Expenses controller — unit tests (mocked Mongoose, no I/O).
 */
import { describe, it, mock, before } from 'node:test';
import assert from 'node:assert/strict';
import Expense from '../models/Expense.js';

const RID = '507f1f77bcf86cd799439011';

function mockRes() {
  return { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(d) { this.body = d; return this; } };
}
function mockReq({ body = {}, query = {}, params = {}, role = 'manager', name = 'Manager Mary' } = {}) {
  return { params: { restaurantId: RID, ...params }, query, body, user: { id: 'u1', role, name, restaurantId: RID } };
}

describe('expenses.controller create', () => {
  let ctrl;
  before(async () => { ctrl = await import('./expenses.controller.js'); });

  it('creates an approved expense, stamping recordedBy from the token', async () => {
    let created = null;
    const spy = mock.method(Expense, 'create', async (doc) => { created = doc; return { _id: 'e1', ...doc }; });
    try {
      const res = mockRes();
      await ctrl.createExpense(mockReq({ body: { type: 'expense', amount: 250, paymentMode: 'cash', category: '507f1f77bcf86cd799439abc' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 201);
      assert.equal(created.recordedBy.name, 'Manager Mary');
      assert.equal(created.recordedBy.role, 'manager');
      assert.equal(created.approval.status, 'approved'); // M1: auto-approve
      assert.equal(created.spentBy.name, 'Manager Mary'); // defaults to recorder when omitted
    } finally { spy.mock.restore(); }
  });

  it('rejects amount <= 0 with 400 before touching the DB', async () => {
    const res = mockRes();
    await ctrl.createExpense(mockReq({ body: { type: 'expense', amount: 0, paymentMode: 'cash' } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /amount/i);
  });

  it('requires a category for expense/withdrawal (not for deposit)', async () => {
    const res = mockRes();
    await ctrl.createExpense(mockReq({ body: { type: 'withdrawal', amount: 100, paymentMode: 'cash' } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /category/i);
  });

  it('rejects cross-restaurant access with 403', async () => {
    const req = mockReq();
    req.user.restaurantId = '507f1f77bcf86cd799439999';
    const res = mockRes();
    await ctrl.createExpense(req, res, (e) => { /* assertAccess throws → caught by next */ assert.equal(e.status, 403); });
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd server && node --test src/controllers/expenses.controller.test.js`
Expected: FAIL — cannot import `./expenses.controller.js`.

- [ ] **Step 3: Implement create / get / list / void**

`server/src/controllers/expenses.controller.js`:
```js
import mongoose from 'mongoose';
import Expense from '../models/Expense.js';

const VALID_TYPES = ['expense', 'withdrawal', 'deposit'];
const VALID_MODES = ['cash', 'upi', 'card', 'bank', 'credit'];

function assertAccess(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user?.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

export async function createExpense(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const b = req.body || {};

    const type = String(b.type || '');
    if (!VALID_TYPES.includes(type)) return res.status(400).json({ error: 'Invalid type' });

    const amount = Number(b.amount);
    if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: 'amount must be greater than 0' });

    const paymentMode = String(b.paymentMode || '');
    if (!VALID_MODES.includes(paymentMode)) return res.status(400).json({ error: 'Invalid paymentMode' });

    if ((type === 'expense' || type === 'withdrawal') && !b.category) {
      return res.status(400).json({ error: 'category is required for an expense or withdrawal' });
    }

    const recorderName = req.user?.name || req.user?.email || '';
    const now = new Date();

    const doc = {
      restaurantId,
      type,
      amount,
      occurredAt: b.occurredAt ? new Date(b.occurredAt) : now,
      category: b.category || null,
      subCategory: b.subCategory || '',
      paymentMode,
      paidTo: b.paidTo || '',
      supplierId: b.supplierId || null,
      spentBy: {
        staffId: b.spentBy?.staffId || null,
        name: b.spentBy?.name || recorderName, // defaults to the recorder
      },
      recordedBy: { userId: req.user?.id || null, name: recorderName, role: req.user?.role || '' },
      // M1: every entry auto-approved. Threshold approval arrives in M2.
      approval: { status: 'approved', by: req.user?.id || null, byName: recorderName, at: now, note: '' },
      notes: b.notes || '',
      receiptUrl: b.receiptUrl || '',
    };

    const created = await Expense.create(doc);
    res.status(201).json(created);
  } catch (err) { next(err); }
}

export async function getExpense(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const exp = await Expense.findOne({ _id: req.params.id, restaurantId }).lean();
    if (!exp) return res.status(404).json({ error: 'Expense not found' });
    res.json(exp);
  } catch (err) { next(err); }
}

export async function listExpenses(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const q = req.query || {};
    const match = { restaurantId: new mongoose.Types.ObjectId(restaurantId) };

    if (q.type && VALID_TYPES.includes(q.type)) match.type = q.type;
    if (q.paymentMode && VALID_MODES.includes(q.paymentMode)) match.paymentMode = q.paymentMode;
    if (q.category) match.category = new mongoose.Types.ObjectId(String(q.category));
    if (q.spentBy) match['spentBy.staffId'] = new mongoose.Types.ObjectId(String(q.spentBy));
    if (q.approvalStatus) match['approval.status'] = q.approvalStatus;
    if (q.includeVoided !== 'true') match['voided.isVoided'] = { $ne: true };

    if (q.from || q.to) {
      match.occurredAt = {};
      if (q.from) match.occurredAt.$gte = new Date(`${q.from}T00:00:00.000Z`);
      if (q.to) match.occurredAt.$lt = new Date(new Date(`${q.to}T00:00:00.000Z`).getTime() + 24 * 60 * 60 * 1000);
    }

    const page = Math.max(1, Number(q.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(q.limit) || 25));
    const skip = (page - 1) * limit;

    const [rows, total] = await Promise.all([
      Expense.find(match).sort({ occurredAt: -1, createdAt: -1 }).skip(skip).limit(limit)
        .populate('category', 'name kind').lean(),
      Expense.countDocuments(match),
    ]);

    res.json({ expenses: rows, total, page, pages: Math.ceil(total / limit) });
  } catch (err) { next(err); }
}

export async function voidExpense(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const reason = String(req.body?.reason || '').trim();
    const updated = await Expense.findOneAndUpdate(
      { _id: req.params.id, restaurantId, 'voided.isVoided': { $ne: true } },
      { $set: { voided: { isVoided: true, by: req.user?.id || null, byName: req.user?.name || req.user?.email || '', at: new Date(), reason } } },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'Expense not found or already voided' });
    res.json(updated);
  } catch (err) { next(err); }
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd server && node --test src/controllers/expenses.controller.test.js`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/expenses.controller.js server/src/controllers/expenses.controller.test.js
git commit -m "feat(expenses): create/get/list/void ledger endpoints

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 5: Controller — summary + categories + receipt upload

**Files:**
- Modify: `server/src/controllers/expenses.controller.js`
- Test: extend `server/src/controllers/expenses.controller.test.js`

- [ ] **Step 1: Write the failing unit test (append to the test file)**

Add to `server/src/controllers/expenses.controller.test.js` (new `describe` blocks at the end):
```js
import ExpenseCategory from '../models/ExpenseCategory.js';

describe('expenses.controller summary', () => {
  let ctrl;
  before(async () => { ctrl = await import('./expenses.controller.js'); });

  it('shapes totals + breakdowns from the aggregate result', async () => {
    const agg = [{
      byType: [{ _id: 'expense', total: 900, count: 3 }, { _id: 'withdrawal', total: 500, count: 1 }],
      byMode: [{ _id: 'cash', total: 1400, count: 4 }],
      byCategory: [{ _id: 'c1', name: 'Rent', total: 800, count: 1 }],
      bySpentBy: [{ _id: 's1', name: 'Mary', total: 1400, count: 4 }],
      grand: [{ _id: null, total: 1400, count: 4 }],
    }];
    const spy = mock.method(Expense, 'aggregate', async () => agg);
    try {
      const res = mockRes();
      await ctrl.expensesSummary(mockReq({ query: { from: '2026-06-01', to: '2026-06-08' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.total, 1400);
      assert.equal(res.body.count, 4);
      assert.equal(res.body.byType.expense.total, 900);
      assert.equal(res.body.byMode.cash.total, 1400);
      assert.equal(res.body.byCategory[0].name, 'Rent');
    } finally { spy.mock.restore(); }
  });
});

describe('expenses.controller categories', () => {
  let ctrl;
  before(async () => { ctrl = await import('./expenses.controller.js'); });

  it('returns global defaults + restaurant rows, archived excluded', async () => {
    const spy = mock.method(ExpenseCategory, 'find', () => ({
      sort: () => ({ lean: async () => [
        { _id: 'g1', name: 'Rent', kind: 'expense', restaurantId: null, isDefault: true },
        { _id: 'r1', name: 'Festival Decor', kind: 'expense', restaurantId: RID },
      ] }),
    }));
    try {
      const res = mockRes();
      await ctrl.listCategories(mockReq(), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.categories.length, 2);
    } finally { spy.mock.restore(); }
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd server && node --test src/controllers/expenses.controller.test.js`
Expected: FAIL — `ctrl.expensesSummary` / `ctrl.listCategories` are not functions.

- [ ] **Step 3: Implement summary + categories + receipt (append to the controller)**

Append to `server/src/controllers/expenses.controller.js`:
```js
import ExpenseCategory from '../models/ExpenseCategory.js';
import { putPublicObject } from '../services/storage.service.js';
import crypto from 'crypto';

export async function expensesSummary(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const q = req.query || {};
    const match = {
      restaurantId: new mongoose.Types.ObjectId(restaurantId),
      'voided.isVoided': { $ne: true },
      'approval.status': 'approved',
    };
    if (q.from || q.to) {
      match.occurredAt = {};
      if (q.from) match.occurredAt.$gte = new Date(`${q.from}T00:00:00.000Z`);
      if (q.to) match.occurredAt.$lt = new Date(new Date(`${q.to}T00:00:00.000Z`).getTime() + 24 * 60 * 60 * 1000);
    }
    if (q.type && VALID_TYPES.includes(q.type)) match.type = q.type;

    const [agg] = await Expense.aggregate([
      { $match: match },
      {
        $facet: {
          byType: [{ $group: { _id: '$type', total: { $sum: '$amount' }, count: { $sum: 1 } } }],
          byMode: [{ $group: { _id: '$paymentMode', total: { $sum: '$amount' }, count: { $sum: 1 } } }],
          byCategory: [
            { $group: { _id: '$category', total: { $sum: '$amount' }, count: { $sum: 1 } } },
            { $lookup: { from: 'expensecategories', localField: '_id', foreignField: '_id', as: 'c' } },
            { $addFields: { name: { $ifNull: [{ $arrayElemAt: ['$c.name', 0] }, 'Uncategorised'] } } },
            { $project: { c: 0 } },
            { $sort: { total: -1 } },
          ],
          bySpentBy: [{ $group: { _id: '$spentBy.staffId', name: { $first: '$spentBy.name' }, total: { $sum: '$amount' }, count: { $sum: 1 } } }],
          grand: [{ $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } }],
        },
      },
    ]);

    const toMap = (rows) => Object.fromEntries((rows || []).map((r) => [r._id || 'unknown', { total: r.total || 0, count: r.count || 0 }]));
    const grand = agg?.grand?.[0] || {};
    res.json({
      total: grand.total || 0,
      count: grand.count || 0,
      byType: toMap(agg?.byType),
      byMode: toMap(agg?.byMode),
      byCategory: (agg?.byCategory || []).map((r) => ({ categoryId: r._id ? String(r._id) : null, name: r.name, total: r.total || 0, count: r.count || 0 })),
      bySpentBy: (agg?.bySpentBy || []).map((r) => ({ staffId: r._id ? String(r._id) : null, name: r.name || 'Unknown', total: r.total || 0, count: r.count || 0 })),
    });
  } catch (err) { next(err); }
}

export async function listCategories(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const rows = await ExpenseCategory.find({
      archived: { $ne: true },
      $or: [{ restaurantId: null }, { restaurantId }],
    }).sort({ kind: 1, name: 1 }).lean();
    res.json({ categories: rows });
  } catch (err) { next(err); }
}

export async function createCategory(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const name = String(req.body?.name || '').trim();
    const kind = String(req.body?.kind || '');
    if (!name) return res.status(400).json({ error: 'name is required' });
    if (!['expense', 'withdrawal'].includes(kind)) return res.status(400).json({ error: 'Invalid kind' });
    try {
      const created = await ExpenseCategory.create({ restaurantId, name, kind, isDefault: false, archived: false });
      res.status(201).json(created);
    } catch (e) {
      if (e.code === 11000) return res.status(409).json({ error: 'A category with that name already exists' });
      throw e;
    }
  } catch (err) { next(err); }
}

export async function archiveCategory(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    // Only a restaurant's own categories may be archived (global defaults are shared).
    const updated = await ExpenseCategory.findOneAndUpdate(
      { _id: req.params.id, restaurantId },
      { $set: { archived: true } },
      { new: true }
    ).lean();
    if (!updated) return res.status(404).json({ error: 'Category not found' });
    res.json(updated);
  } catch (err) { next(err); }
}

const ALLOWED_RECEIPT_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };

export async function uploadReceipt(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    const ext = ALLOWED_RECEIPT_TYPES[req.file.mimetype];
    if (!ext) return res.status(400).json({ error: 'Unsupported file type' });
    const key = `expense-receipts/${restaurantId}/${Date.now()}-${crypto.randomUUID()}.${ext}`;
    const url = await putPublicObject({ key, body: req.file.buffer, contentType: req.file.mimetype });
    res.status(201).json({ url });
  } catch (err) { next(err); }
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd server && node --test src/controllers/expenses.controller.test.js`
Expected: PASS (6 tests total).

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/expenses.controller.js server/src/controllers/expenses.controller.test.js
git commit -m "feat(expenses): summary aggregation, category management, receipt upload

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 6: Routes + app mount + integration tests (real DB)

**Files:**
- Create: `server/src/routes/expenses.routes.js`
- Modify: `server/src/app.js`
- Test: `server/src/controllers/__tests__/expenses.integration.test.js`

- [ ] **Step 1: Write the failing integration test**

`server/src/controllers/__tests__/expenses.integration.test.js`:
```js
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import { test, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';

vi.mock('../../services/storage.service.js', () => ({ putPublicObject: vi.fn(async () => 'https://cdn.test/receipt.jpg') }));

import Expense from '../../models/Expense.js';
import ExpenseCategory from '../../models/ExpenseCategory.js';
import { seedGlobalExpenseCategories } from '../../scripts/seed-expense-categories.js';
import {
  createExpense, getExpense, listExpenses, voidExpense, expensesSummary,
  listCategories, createCategory, archiveCategory, uploadReceipt,
} from '../expenses.controller.js';
import expensesRouter from '../../routes/expenses.routes.js'; // the real route file (Task 6 Step 3)

let mongo;
const RID = new mongoose.Types.ObjectId().toString();

beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Expense.deleteMany({}); await ExpenseCategory.deleteMany({}); });

// Minimal app injecting a user of role `role` for this restaurant.
function app(role = 'cashier') {
  const a = express();
  a.use(express.json());
  const inject = (req, _res, next) => { req.user = { id: 'u1', name: 'Cashy', role, restaurantId: RID }; req.params.restaurantId = RID; next(); };
  a.post('/x/expenses', inject, createExpense);
  a.get('/x/expenses', inject, listExpenses);
  a.get('/x/expenses/summary', inject, expensesSummary);
  a.get('/x/expenses/:id', inject, getExpense);
  a.post('/x/expenses/:id/void', inject, voidExpense);
  a.get('/x/categories', inject, listCategories);
  a.post('/x/categories', inject, createCategory);
  a.post('/x/categories/:id/archive', inject, archiveCategory);
  return a;
}

test('seed is idempotent and listCategories returns defaults', async () => {
  const r1 = await seedGlobalExpenseCategories();
  const r2 = await seedGlobalExpenseCategories();
  expect(r1.inserted).toBeGreaterThan(0);
  expect(r2.inserted).toBe(0);
  const res = await request(app()).get('/x/categories');
  expect(res.status).toBe(200);
  expect(res.body.categories.length).toBe(r1.total);
});

test('create → list → get → summary → void flow', async () => {
  await seedGlobalExpenseCategories();
  const cat = await ExpenseCategory.findOne({ name: 'Rent' });

  const created = await request(app()).post('/x/expenses').send({ type: 'expense', amount: 800, paymentMode: 'cash', category: cat._id, paidTo: 'Landlord' });
  expect(created.status).toBe(201);
  expect(created.body.approval.status).toBe('approved');
  expect(created.body.recordedBy.name).toBe('Cashy');

  const list = await request(app()).get('/x/expenses');
  expect(list.body.total).toBe(1);
  expect(list.body.expenses[0].category.name).toBe('Rent'); // populated

  const summary = await request(app()).get('/x/expenses/summary?from=2000-01-01&to=2100-01-01');
  expect(summary.body.total).toBe(800);
  expect(summary.body.byMode.cash.total).toBe(800);

  const voided = await request(app()).post(`/x/expenses/${created.body._id}/void`).send({ reason: 'duplicate' });
  expect(voided.status).toBe(200);
  expect(voided.body.voided.isVoided).toBe(true);

  // voided rows drop out of summary + default list
  const after = await request(app()).get('/x/expenses/summary?from=2000-01-01&to=2100-01-01');
  expect(after.body.total).toBe(0);
  const list2 = await request(app()).get('/x/expenses');
  expect(list2.body.total).toBe(0);
});

test('validation: bad type/amount/missing category → 400', async () => {
  expect((await request(app()).post('/x/expenses').send({ type: 'expense', amount: 100, paymentMode: 'cash' })).status).toBe(400); // no category
  expect((await request(app()).post('/x/expenses').send({ type: 'expense', amount: 0, paymentMode: 'cash', category: new mongoose.Types.ObjectId() })).status).toBe(400);
  expect((await request(app()).post('/x/expenses').send({ type: 'deposit', amount: 100, paymentMode: 'cash' })).status).toBe(201); // deposit needs no category
});

test('custom category create + archive', async () => {
  const created = await request(app('manager')).post('/x/categories').send({ name: 'Festival Decor', kind: 'expense' });
  expect(created.status).toBe(201);
  const arch = await request(app('manager')).post(`/x/categories/${created.body._id}/archive`).send();
  expect(arch.status).toBe(200);
  const list = await request(app()).get('/x/categories');
  expect(list.body.categories.find((c) => c.name === 'Festival Decor')).toBeUndefined(); // archived excluded
});

// Exercises the REAL route file + its auth middleware composition.
test('router is mounted behind auth (401 without a token)', async () => {
  const a = express();
  a.use(express.json());
  a.use('/api/v1/restaurants', expensesRouter);
  const res = await request(a).get(`/api/v1/restaurants/${RID}/expenses`);
  expect([401, 403]).toContain(res.status); // authenticate rejects the missing token
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd server && npx vitest run src/controllers/__tests__/expenses.integration.test.js`
Expected: FAIL — the whole file fails to import because `../../routes/expenses.routes.js` does not exist yet (`Failed to resolve import`). Creating it in Step 3 unblocks every test in the file.

- [ ] **Step 3: Create the route file**

`server/src/routes/expenses.routes.js`:
```js
import express from 'express';
import multer from 'multer';
import { requireBilling, requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import {
  createExpense, getExpense, listExpenses, voidExpense, expensesSummary,
  listCategories, createCategory, archiveCategory, uploadReceipt,
} from '../controllers/expenses.controller.js';

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

router.use(validateObjectId('restaurantId'));

// Categories
router.get('/:restaurantId/expenses/categories', requireBilling, listCategories);
router.post('/:restaurantId/expenses/categories', requireOwnerOrManager, createCategory);
router.post('/:restaurantId/expenses/categories/:id/archive', requireOwnerOrManager, archiveCategory);

// Receipt upload
router.post('/:restaurantId/expenses/receipt', requireBilling, upload.single('file'), uploadReceipt);

// Summary (before :id so 'summary' is not captured as an id)
router.get('/:restaurantId/expenses/summary', requireBilling, expensesSummary);

// Ledger
router.post('/:restaurantId/expenses', requireBilling, createExpense);
router.get('/:restaurantId/expenses', requireBilling, listExpenses);
router.get('/:restaurantId/expenses/:id', requireBilling, getExpense);
router.post('/:restaurantId/expenses/:id/void', requireOwnerOrManager, voidExpense);

export default router;
```

- [ ] **Step 4: Mount in `app.js`**

In `server/src/app.js`, add the import alongside the other route imports (near line 37, after `todayReportRoutes`):
```js
import expensesRoutes from './routes/expenses.routes.js';
```
and mount it with the other restaurant routers (immediately after the `todayReportRoutes` mount, ~line 284):
```js
app.use('/api/v1/restaurants', expensesRoutes);
```

- [ ] **Step 5: Run integration tests to verify they pass**

Run: `cd server && npx vitest run src/controllers/__tests__/expenses.integration.test.js`
Expected: PASS (4 tests). Also re-run the unit tests: `cd server && node --test src/controllers/expenses.controller.test.js src/models/expense.test.js src/models/expenseCategory.test.js` → all PASS.

- [ ] **Step 6: Verify multer is available**

Run: `cd server && node -e "require('multer'); console.log('multer ok')"`
Expected: `multer ok`. (It is already a dependency — used by `connect.routes.js`. If missing, `npm i multer` and note it.)

- [ ] **Step 7: Commit**

```bash
git add server/src/routes/expenses.routes.js server/src/app.js server/src/controllers/__tests__/expenses.integration.test.js
git commit -m "feat(expenses): mount expenses routes (ledger/categories/summary/receipt) with role gating

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 7: Wire seed into deploy docs + CLAUDE note (lightweight)

**Files:**
- Modify: `server/package.json` (add a `seed:expense-categories` script)

- [ ] **Step 1: Add the npm script**

In `server/package.json` `"scripts"`, add:
```json
"seed:expense-categories": "node src/scripts/seed-expense-categories.js",
```

- [ ] **Step 2: Verify it parses**

Run: `cd server && node -e "require('./package.json').scripts['seed:expense-categories'] || process.exit(1); console.log('script ok')"`
Expected: `script ok`.

- [ ] **Step 3: Commit**

```bash
git add server/package.json
git commit -m "chore(expenses): add seed:expense-categories npm script

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Self-Review (spec coverage)

- Append-only `Expense` w/ type/category/mode/paidTo/**spentBy**/recordedBy/approval/receipt/void → Tasks 3–5. ✔
- `ExpenseCategory` defaults incl. **Miscellaneous** + custom + archive → Tasks 1, 5. ✔
- Un-gated, role-gated (`requireBilling` record/read, `requireOwnerOrManager` void/categories) → Task 6. ✔
- Summary by category/mode/spent-by/type over a window → Task 5. ✔
- Receipt upload via `storage.service` → Task 5. ✔
- Auto-approve in M1 (threshold = M2) → Task 4 (documented). ✔
- **Deferred to later plans (correctly out of M1 backend):** approval threshold + queue (M2), `ShiftReport` cash math (M2), recurring/AP/analytics (M3), the **frontend tab** (M1-Frontend plan).

## Verification

```bash
cd server && node --test src/models/expense.test.js src/models/expenseCategory.test.js src/controllers/expenses.controller.test.js
cd server && npx vitest run src/controllers/__tests__/expenses.integration.test.js
```
All green = M1 backend done. Run the seeder once against a dev DB to confirm categories appear: `cd server && npm run seed:expense-categories` (needs `MONGODB_URI`).
