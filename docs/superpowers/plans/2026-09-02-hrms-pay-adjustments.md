# HRMS C1 — Pay Adjustments — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record what a restaurant owes its staff and what its staff owe it — advances, repayments and one-off incentives — so the pay run in C3 has something to settle against.

**Architecture:** One append-only collection, `StaffAdjustment`, with the balance derived rather than stored. Business logic lives in one pure module (`adjustmentBalance.service.js`) that turns rows into two numbers and is tested without a database; the controller stays thin. Routes mount inside the existing `hr.routes.js` so they inherit the outlet check, the `hrms` flag and the plan gate for free.

**Tech Stack:** Node 20+ ESM, Express 4, Mongoose 8, `node:test` + `mongodb-memory-server` for server tests, React 18 + Vite + Tailwind, vitest + React Testing Library for client tests.

**Spec:** `docs/superpowers/specs/2026-09-02-hrms-pay-adjustments-design.md`
**Programme context:** `docs/superpowers/specs/2026-08-18-hrms-payroll-overview.md`

## Global Constraints

- **ES modules everywhere on the server.** `import` / `export`, never `require`.
- **Amounts are always positive Numbers in rupees.** `kind` carries the direction, never the sign of `amount`. A negative amount is invalid input.
- **The balance is derived, never stored.** No `balance` field on any model.
- **Only `approved` rows count toward a balance.** Pending, rejected and voided rows are excluded — three independent exclusions.
- **Nothing is deleted.** Pending mistakes are *rejected*; approved mistakes are *voided*, in place, with a reason and an attribution.
- **Two balances, never netted.** `advanceOutstanding` (owed BY the person) and `incentiveOwed` (owed TO them) stay separate figures.
- **Void is owner-only** — deliberately stricter than `Expense`, which allows managers.
- **No emoji in UI.** Inline `<svg>`; the client has a shared icon module at `client/src/components/icons/index.jsx` consumed via `ICON_MAP`.
- **This does NOT touch the cash register.** Accepted gap; `paymentMode` is recorded so the integration is a later addition, not a migration.

---

## File Structure

**Server — create**

| File | Responsibility |
|---|---|
| `server/src/models/StaffAdjustment.js` | The append-only ledger row |
| `server/src/services/adjustmentBalance.service.js` | Pure: rows → `{ advanceOutstanding, incentiveOwed }` |
| `server/src/controllers/staffAdjustment.controller.js` | List, record, approve, reject, void, mark-paid |

**Server — modify**: `server/src/routes/hr.routes.js` (six routes onto the existing `gate` helper).

**Client — create**

| File | Responsibility |
|---|---|
| `client/src/pages/owner/hr/AdjustmentsPage.jsx` | The screen |

**Client — modify**: `client/src/api/hr.js` (six calls), `client/src/App.jsx` (route), `client/src/layouts/OwnerLayout.jsx` (nav entry).

---

### Task 1: `StaffAdjustment` model

**Files:**
- Create: `server/src/models/StaffAdjustment.js`
- Test: `server/src/models/staffAdjustment.test.js`

**Interfaces:**
- Consumes: nothing
- Produces: default export `StaffAdjustment`; named exports `ADJUSTMENT_KINDS = ['advance','repayment','incentive']`, `PAYMENT_MODES = ['cash','upi','bank']`

- [ ] **Step 1: Write the failing test**

```js
// server/src/models/staffAdjustment.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, StaffAdjustment;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  StaffAdjustment = (await import('./StaffAdjustment.js')).default;
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => { await StaffAdjustment.deleteMany({}); });

const base = (over = {}) => ({
  restaurantId: new mongoose.Types.ObjectId(),
  staffId: new mongoose.Types.ObjectId(),
  kind: 'advance',
  amount: 5000,
  paymentMode: 'cash',
  ...over,
});

describe('StaffAdjustment', () => {
  test('a manager-recorded row is pending until someone approves it', async () => {
    const doc = await StaffAdjustment.create(base());
    assert.equal(doc.approval.status, 'pending');
    assert.equal(doc.voided.isVoided, false);
    assert.equal(doc.paidAt, null);
  });

  test('rejects an unknown kind', async () => {
    await assert.rejects(() => StaffAdjustment.create(base({ kind: 'bonus' })));
  });

  // `kind` carries direction. A signed amount plus a kind is two sources of
  // truth, and eventually a -500 advance appears that nobody can interpret.
  test('rejects a negative amount — kind carries the sign, not the value', async () => {
    await assert.rejects(() => StaffAdjustment.create(base({ amount: -500 })));
  });

  test('rejects a zero amount', async () => {
    await assert.rejects(() => StaffAdjustment.create(base({ amount: 0 })));
  });

  test('rejects an unknown payment mode', async () => {
    await assert.rejects(() => StaffAdjustment.create(base({ paymentMode: 'barter' })));
  });

  test('defaults occurredAt so a row is always dated', async () => {
    const doc = await StaffAdjustment.create(base());
    assert.ok(doc.occurredAt instanceof Date);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/models/staffAdjustment.test.js`
Expected: FAIL — `Cannot find module './StaffAdjustment.js'`

- [ ] **Step 3: Write minimal implementation**

```js
// server/src/models/StaffAdjustment.js
import mongoose from 'mongoose';

const { Schema } = mongoose;

/** `advance` — money out to the person, owed back.
 *  `repayment` — the person pays some of it back.
 *  `incentive` — money owed TO the person, paid out later. */
export const ADJUSTMENT_KINDS = ['advance', 'repayment', 'incentive'];
export const PAYMENT_MODES = ['cash', 'upi', 'bank'];

/**
 * One row per movement, append-only, balance DERIVED.
 *
 * Same shape as `StockLog`, which this codebase already trusts for stock. A
 * stored balance is a number that can drift from its own history, and the first
 * time it disagrees nobody can tell which side is right. This is money owed
 * between an employer and someone who works for them, so the history IS the
 * product — nothing is ever deleted, only rejected (while pending) or voided
 * (once approved), in place, with a reason and an attribution.
 */
const StaffAdjustmentSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    staffId: { type: Schema.Types.ObjectId, ref: 'Staff', required: true, index: true },
    kind: { type: String, enum: ADJUSTMENT_KINDS, required: true },
    /** ALWAYS positive. `kind` carries the direction. */
    amount: { type: Number, required: true, min: [0.01, 'amount must be greater than 0'] },
    occurredAt: { type: Date, default: Date.now },
    paymentMode: { type: String, enum: PAYMENT_MODES, required: true },
    note: { type: String, trim: true, default: '' },
    /** Mirrors `Expense.approval`, except the default: an Expense is approved
     *  on arrival, whereas an adjustment recorded by a MANAGER is a request.
     *  The controller flips it to 'approved' when the owner records it. */
    approval: {
      status: { type: String, enum: ['approved', 'pending', 'rejected'], default: 'pending' },
      by: { type: Schema.Types.ObjectId, default: null },
      byName: { type: String, default: '' },
      at: { type: Date, default: null },
      note: { type: String, default: '' },
    },
    /** `incentive` only — null until it has actually been handed over. C3's
     *  pay run will set this; until then an owner marks it by hand. */
    paidAt: { type: Date, default: null },
    recordedBy: {
      userId: { type: Schema.Types.ObjectId, default: null },
      name: { type: String, default: '' },
      role: { type: String, default: '' },
    },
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

StaffAdjustmentSchema.index({ restaurantId: 1, staffId: 1, occurredAt: -1 });

export default mongoose.model('StaffAdjustment', StaffAdjustmentSchema);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/models/staffAdjustment.test.js`
Expected: PASS — 6 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/models/StaffAdjustment.js server/src/models/staffAdjustment.test.js
git commit -m "feat(hr): StaffAdjustment ledger — append-only, balance derived"
```

---

### Task 2: Balance service (pure)

This is the heart of C1. It is pure — rows in, two numbers out, no database — because it decides money someone is owed, and it must ignore **three independent kinds of row**: pending, rejected and voided.

**Files:**
- Create: `server/src/services/adjustmentBalance.service.js`
- Test: `server/src/services/adjustmentBalance.service.test.js`

**Interfaces:**
- Consumes: nothing
- Produces: `computeBalances(rows) -> { advanceOutstanding, incentiveOwed }`, and `countsTowardBalance(row) -> boolean`

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/adjustmentBalance.service.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { computeBalances, countsTowardBalance } from './adjustmentBalance.service.js';

const row = (over = {}) => ({
  kind: 'advance',
  amount: 1000,
  approval: { status: 'approved' },
  voided: { isVoided: false },
  paidAt: null,
  ...over,
});

describe('countsTowardBalance', () => {
  test('an approved, unvoided row counts', () => {
    assert.equal(countsTowardBalance(row()), true);
  });
  test('a pending row does not — it is a request, not a debt', () => {
    assert.equal(countsTowardBalance(row({ approval: { status: 'pending' } })), false);
  });
  test('a rejected row does not', () => {
    assert.equal(countsTowardBalance(row({ approval: { status: 'rejected' } })), false);
  });
  test('a voided row does not, even though it was approved', () => {
    assert.equal(countsTowardBalance(row({ voided: { isVoided: true } })), false);
  });
});

describe('computeBalances', () => {
  test('an advance is owed BY the person', () => {
    assert.deepEqual(computeBalances([row({ kind: 'advance', amount: 5000 })]),
      { advanceOutstanding: 5000, incentiveOwed: 0 });
  });

  test('a repayment reduces what they owe', () => {
    const b = computeBalances([
      row({ kind: 'advance', amount: 5000 }),
      row({ kind: 'repayment', amount: 2000 }),
    ]);
    assert.equal(b.advanceOutstanding, 3000);
  });

  test('an unpaid incentive is owed TO the person, and never nets against an advance', () => {
    const b = computeBalances([
      row({ kind: 'advance', amount: 5000 }),
      row({ kind: 'incentive', amount: 1500 }),
    ]);
    assert.equal(b.advanceOutstanding, 5000, 'an incentive must not reduce a debt');
    assert.equal(b.incentiveOwed, 1500);
  });

  test('an incentive already paid out is no longer owed', () => {
    const b = computeBalances([row({ kind: 'incentive', amount: 1500, paidAt: new Date() })]);
    assert.equal(b.incentiveOwed, 0);
  });

  test('excludes pending, rejected and voided rows independently', () => {
    const b = computeBalances([
      row({ kind: 'advance', amount: 1000, approval: { status: 'pending' } }),
      row({ kind: 'advance', amount: 2000, approval: { status: 'rejected' } }),
      row({ kind: 'advance', amount: 4000, voided: { isVoided: true } }),
      row({ kind: 'incentive', amount: 500, approval: { status: 'pending' } }),
      row({ kind: 'advance', amount: 900 }),
    ]);
    assert.deepEqual(b, { advanceOutstanding: 900, incentiveOwed: 0 });
  });

  test('an empty ledger is two zeroes, not undefined', () => {
    assert.deepEqual(computeBalances([]), { advanceOutstanding: 0, incentiveOwed: 0 });
  });

  // Over-recovery is refused at the API, but the maths must not invent a
  // negative debt if a bad row ever reaches it.
  test('never reports a negative outstanding', () => {
    const b = computeBalances([
      row({ kind: 'advance', amount: 1000 }),
      row({ kind: 'repayment', amount: 4000 }),
    ]);
    assert.equal(b.advanceOutstanding, 0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/adjustmentBalance.service.test.js`
Expected: FAIL — `Cannot find module './adjustmentBalance.service.js'`

- [ ] **Step 3: Write minimal implementation**

```js
// server/src/services/adjustmentBalance.service.js

/**
 * Turning a ledger into what is owed, in each direction.
 *
 * Pure by design: no database, no clock. This decides money a person is owed
 * or owes, so the three exclusions below are the whole point — a row counts
 * ONLY if it was approved and has not been voided. Pending is a request.
 * Rejected never happened. Voided happened and was undone.
 */
export function countsTowardBalance(row) {
  return row?.approval?.status === 'approved' && !row?.voided?.isVoided;
}

/**
 * @param {Array<object>} rows plain StaffAdjustment objects for ONE person
 * @returns {{ advanceOutstanding: number, incentiveOwed: number }}
 *
 * Two figures, never netted. An advance is money owed BY the person, an
 * incentive money owed TO them; collapsing them into one signed number is how
 * a balance stops being explainable, which is the moment a dispute starts.
 */
export function computeBalances(rows) {
  let advances = 0;
  let repayments = 0;
  let incentives = 0;

  for (const row of rows || []) {
    if (!countsTowardBalance(row)) continue;
    if (row.kind === 'advance') advances += row.amount;
    else if (row.kind === 'repayment') repayments += row.amount;
    else if (row.kind === 'incentive' && row.paidAt == null) incentives += row.amount;
  }

  return {
    // Clamped: over-recovery is refused at the API, but the maths must never
    // report a negative debt if a bad row somehow reaches it.
    advanceOutstanding: Math.max(0, advances - repayments),
    incentiveOwed: incentives,
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/adjustmentBalance.service.test.js`
Expected: PASS — 11 tests (4 in `countsTowardBalance`, 7 in `computeBalances`)

- [ ] **Step 5: Commit**

```bash
git add server/src/services/adjustmentBalance.service.js server/src/services/adjustmentBalance.service.test.js
git commit -m "feat(hr): derive both balances, excluding pending, rejected and voided"
```

---

### Task 3: Record and list

**Files:**
- Create: `server/src/controllers/staffAdjustment.controller.js`
- Test: `server/src/controllers/staffAdjustment.record.test.js`

**Interfaces:**
- Consumes: `StaffAdjustment` (Task 1), `computeBalances` (Task 2)
- Produces: `listAdjustments(req, res, next)`, `recordAdjustment(req, res, next)`

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/staffAdjustment.record.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Staff, StaffAdjustment, Restaurant, ctrl, rid, staffId;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});
const next = (err) => { if (err) throw err; };

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Staff = (await import('../models/Staff.js')).default;
  StaffAdjustment = (await import('../models/StaffAdjustment.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
  ctrl = await import('./staffAdjustment.controller.js');
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([Staff.deleteMany({}), StaffAdjustment.deleteMany({}), Restaurant.deleteMany({})]);
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
  });
  rid = r._id.toString();
  const s = await Staff.create({
    restaurantId: rid, name: 'Ramesh', phone: '9876543210', passwordHash: 'x', role: 'kitchen',
  });
  staffId = s._id.toString();
});

const as = (role, body) => ({
  params: { restaurantId: rid },
  user: { id: rid, role, restaurantId: rid, name: role === 'owner' ? 'Owner' : 'Mgr' },
  body,
  query: {},
});
const validBody = (over = {}) => ({ staffId, kind: 'advance', amount: 5000, paymentMode: 'cash', ...over });

describe('recordAdjustment', () => {
  test("an owner's own row is approved on arrival", async () => {
    const res = mockRes();
    await ctrl.recordAdjustment(as('owner', validBody()), res, next);
    assert.equal(res.statusCode, 200);
    const doc = await StaffAdjustment.findOne({ staffId }).lean();
    assert.equal(doc.approval.status, 'approved');
    assert.ok(doc.approval.at, 'approval is stamped');
  });

  test("a manager's row lands pending", async () => {
    const res = mockRes();
    await ctrl.recordAdjustment(as('manager', validBody()), res, next);
    assert.equal(res.statusCode, 200);
    assert.equal((await StaffAdjustment.findOne({ staffId }).lean()).approval.status, 'pending');
  });

  test('records who entered it', async () => {
    await ctrl.recordAdjustment(as('manager', validBody()), mockRes(), next);
    const doc = await StaffAdjustment.findOne({ staffId }).lean();
    assert.equal(doc.recordedBy.role, 'manager');
  });

  test('refuses a negative amount', async () => {
    const res = mockRes();
    await ctrl.recordAdjustment(as('owner', validBody({ amount: -100 })), res, next);
    assert.equal(res.statusCode, 400);
    assert.equal(await StaffAdjustment.countDocuments({}), 0);
  });

  test('refuses an unknown kind', async () => {
    const res = mockRes();
    await ctrl.recordAdjustment(as('owner', validBody({ kind: 'bonus' })), res, next);
    assert.equal(res.statusCode, 400);
  });

  test('refuses a staffId from another restaurant', async () => {
    const other = await Restaurant.create({
      name: 'Other', owner: { name: 'X', email: `x${Date.now()}@x.com`, phone: '8', passwordHash: 'x' },
    });
    const stranger = await Staff.create({
      restaurantId: other._id, name: 'Stranger', phone: '9222222222', passwordHash: 'x', role: 'cashier',
    });
    const res = mockRes();
    await ctrl.recordAdjustment(as('owner', validBody({ staffId: stranger._id.toString() })), res, next);
    assert.equal(res.statusCode, 404);
    assert.equal(await StaffAdjustment.countDocuments({}), 0);
  });

  // Over-recovery is refused here rather than clamped silently: a repayment
  // bigger than the debt is a data-entry error, and swallowing it would hide it.
  test('refuses a repayment larger than the outstanding balance', async () => {
    await ctrl.recordAdjustment(as('owner', validBody({ amount: 1000 })), mockRes(), next);
    const res = mockRes();
    await ctrl.recordAdjustment(as('owner', validBody({ kind: 'repayment', amount: 4000 })), res, next);
    assert.equal(res.statusCode, 400);
    assert.equal(await StaffAdjustment.countDocuments({ kind: 'repayment' }), 0);
  });

  test('allows a repayment equal to the outstanding balance', async () => {
    await ctrl.recordAdjustment(as('owner', validBody({ amount: 1000 })), mockRes(), next);
    const res = mockRes();
    await ctrl.recordAdjustment(as('owner', validBody({ kind: 'repayment', amount: 1000 })), res, next);
    assert.equal(res.statusCode, 200);
  });
});

describe('listAdjustments', () => {
  test('returns rows and a per-person balance summary', async () => {
    await ctrl.recordAdjustment(as('owner', validBody({ amount: 5000 })), mockRes(), next);
    await ctrl.recordAdjustment(as('owner', validBody({ kind: 'incentive', amount: 1500 })), mockRes(), next);
    const res = mockRes();
    await ctrl.listAdjustments(as('owner'), res, next);
    assert.equal(res.body.rows.length, 2);
    const bal = res.body.balances.find((b) => String(b.staffId) === staffId);
    assert.equal(bal.advanceOutstanding, 5000);
    assert.equal(bal.incentiveOwed, 1500);
    assert.equal(bal.name, 'Ramesh', 'the screen needs a name, not just an id');
  });

  test('a pending row appears in rows but not in the balance', async () => {
    await ctrl.recordAdjustment(as('manager', validBody({ amount: 5000 })), mockRes(), next);
    const res = mockRes();
    await ctrl.listAdjustments(as('owner'), res, next);
    assert.equal(res.body.rows.length, 1);
    const bal = res.body.balances.find((b) => String(b.staffId) === staffId);
    assert.equal(bal ? bal.advanceOutstanding : 0, 0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/staffAdjustment.record.test.js`
Expected: FAIL — `Cannot find module './staffAdjustment.controller.js'`

- [ ] **Step 3: Write minimal implementation**

```js
// server/src/controllers/staffAdjustment.controller.js
import Staff from '../models/Staff.js';
import StaffAdjustment, { ADJUSTMENT_KINDS, PAYMENT_MODES } from '../models/StaffAdjustment.js';
import { computeBalances } from '../services/adjustmentBalance.service.js';

function assertRestaurantMatch(req) {
  const { restaurantId } = req.params;
  if (req.user?.restaurantId && String(req.user.restaurantId) !== String(restaurantId)) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

/** Every row for one person, so a balance can be derived from its own history. */
const rowsFor = (restaurantId, staffId) =>
  StaffAdjustment.find({ restaurantId, staffId }).lean();

export async function recordAdjustment(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const isOwner = req.user?.role === 'owner'; // fails CLOSED on a missing role
    const b = req.body || {};

    if (!ADJUSTMENT_KINDS.includes(b.kind)) {
      return res.status(400).json({ error: `kind must be one of ${ADJUSTMENT_KINDS.join(', ')}` });
    }
    if (!PAYMENT_MODES.includes(b.paymentMode)) {
      return res.status(400).json({ error: `paymentMode must be one of ${PAYMENT_MODES.join(', ')}` });
    }
    if (!Number.isFinite(b.amount) || b.amount <= 0) {
      return res.status(400).json({ error: 'amount must be greater than 0' });
    }

    // Scoped lookup — a staffId from another restaurant must not resolve.
    const person = await Staff.findOne({ _id: b.staffId, restaurantId }).select('_id').lean();
    if (!person) return res.status(404).json({ error: 'No such team member' });

    // A repayment bigger than the debt is a data-entry error. Refusing it
    // surfaces the mistake; clamping it silently would hide one.
    if (b.kind === 'repayment') {
      const { advanceOutstanding } = computeBalances(await rowsFor(restaurantId, b.staffId));
      if (b.amount > advanceOutstanding) {
        return res.status(400).json({
          error: `Repayment exceeds the outstanding advance of ${advanceOutstanding}`,
        });
      }
    }

    const now = new Date();
    const doc = await StaffAdjustment.create({
      restaurantId,
      staffId: b.staffId,
      kind: b.kind,
      amount: b.amount,
      occurredAt: b.occurredAt ? new Date(b.occurredAt) : now,
      paymentMode: b.paymentMode,
      note: b.note ?? '',
      // No sense queueing a request to the only person who can grant it.
      approval: isOwner
        ? { status: 'approved', by: req.user?.id ?? null, byName: req.user?.name || '', at: now, note: '' }
        : { status: 'pending' },
      recordedBy: { userId: req.user?.id ?? null, name: req.user?.name || '', role: req.user?.role || '' },
    });

    return res.json(doc.toObject());
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    if (err.name === 'ValidationError') return res.status(400).json({ error: err.message });
    return next(err);
  }
}

export async function listAdjustments(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);

    // ONE query for every row, then group in memory — never a query per person.
    const [rows, staff] = await Promise.all([
      StaffAdjustment.find({ restaurantId }).sort({ occurredAt: -1 }).lean(),
      Staff.find({ restaurantId }).select('name role').lean(),
    ]);
    const nameById = new Map(staff.map((s) => [String(s._id), s.name || '']));

    const byStaff = new Map();
    for (const row of rows) {
      const key = String(row.staffId);
      if (!byStaff.has(key)) byStaff.set(key, []);
      byStaff.get(key).push(row);
    }

    const balances = [];
    for (const [key, personRows] of byStaff) {
      const b = computeBalances(personRows);
      // Only people who actually owe or are owed — not a page of zeroes.
      if (b.advanceOutstanding > 0 || b.incentiveOwed > 0) {
        balances.push({ staffId: key, name: nameById.get(key) || '', ...b });
      }
    }

    return res.json({ rows, balances });
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/controllers/staffAdjustment.record.test.js`
Expected: PASS — 10 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/staffAdjustment.controller.js server/src/controllers/staffAdjustment.record.test.js
git commit -m "feat(hr): record and list adjustments; owner's own approved on arrival"
```

---

### Task 4: Approve, reject, void, mark-paid

**Files:**
- Modify: `server/src/controllers/staffAdjustment.controller.js`
- Test: `server/src/controllers/staffAdjustment.lifecycle.test.js`

**Interfaces:**
- Consumes: everything from Task 3 (same file — reuse `assertRestaurantMatch` and `rowsFor`, do not write second copies)
- Produces: `approveAdjustment`, `rejectAdjustment`, `voidAdjustment`, `markIncentivePaid` — all `(req, res, next)`, all reading `req.params.id`

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/staffAdjustment.lifecycle.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Staff, StaffAdjustment, Restaurant, ctrl, rid, staffId;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});
const next = (err) => { if (err) throw err; };

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Staff = (await import('../models/Staff.js')).default;
  StaffAdjustment = (await import('../models/StaffAdjustment.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
  ctrl = await import('./staffAdjustment.controller.js');
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([Staff.deleteMany({}), StaffAdjustment.deleteMany({}), Restaurant.deleteMany({})]);
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
  });
  rid = r._id.toString();
  const s = await Staff.create({
    restaurantId: rid, name: 'Ramesh', phone: '9876543210', passwordHash: 'x', role: 'kitchen',
  });
  staffId = s._id.toString();
});

const owner = (id, body = {}) => ({
  params: { restaurantId: rid, id },
  user: { id: rid, role: 'owner', restaurantId: rid, name: 'Owner' },
  body,
});
const pendingRow = (over = {}) => StaffAdjustment.create({
  restaurantId: rid, staffId, kind: 'advance', amount: 5000, paymentMode: 'cash', ...over,
});

describe('approveAdjustment', () => {
  test('a pending row becomes approved and stamped', async () => {
    const doc = await pendingRow();
    const res = mockRes();
    await ctrl.approveAdjustment(owner(doc._id.toString()), res, next);
    assert.equal(res.statusCode, 200);
    const after = await StaffAdjustment.findById(doc._id).lean();
    assert.equal(after.approval.status, 'approved');
    assert.ok(after.approval.at);
    assert.equal(after.approval.byName, 'Owner');
  });

  // Terminal states are terminal. Without this, a rejected row could be
  // resurrected into a debt nobody agreed to.
  test('a rejected row can never later be approved', async () => {
    const doc = await pendingRow({ approval: { status: 'rejected' } });
    const res = mockRes();
    await ctrl.approveAdjustment(owner(doc._id.toString()), res, next);
    assert.equal(res.statusCode, 400);
    assert.equal((await StaffAdjustment.findById(doc._id).lean()).approval.status, 'rejected');
  });

  test('approving twice is refused rather than silently re-stamping', async () => {
    const doc = await pendingRow();
    await ctrl.approveAdjustment(owner(doc._id.toString()), mockRes(), next);
    const res = mockRes();
    await ctrl.approveAdjustment(owner(doc._id.toString()), res, next);
    assert.equal(res.statusCode, 400);
  });

  // The client may have been looking at a stale balance. The decision is
  // re-made against the database, not against what it last saw.
  test('re-checks the balance at approval, so a repayment cannot overdraw', async () => {
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'advance', amount: 1000, paymentMode: 'cash',
      approval: { status: 'approved' },
    });
    const repay = await pendingRow({ kind: 'repayment', amount: 800 });
    const other = await pendingRow({ kind: 'repayment', amount: 800 });
    await ctrl.approveAdjustment(owner(repay._id.toString()), mockRes(), next);
    const res = mockRes();
    await ctrl.approveAdjustment(owner(other._id.toString()), res, next);
    assert.equal(res.statusCode, 400, 'the second would take the balance negative');
    assert.equal((await StaffAdjustment.findById(other._id).lean()).approval.status, 'pending');
  });
});

describe('rejectAdjustment', () => {
  test('a pending row becomes rejected, with the reason kept', async () => {
    const doc = await pendingRow();
    const res = mockRes();
    await ctrl.rejectAdjustment(owner(doc._id.toString(), { note: 'wrong person' }), res, next);
    const after = await StaffAdjustment.findById(doc._id).lean();
    assert.equal(after.approval.status, 'rejected');
    assert.equal(after.approval.note, 'wrong person');
  });

  test('an approved row cannot be rejected — void it instead', async () => {
    const doc = await pendingRow({ approval: { status: 'approved' } });
    const res = mockRes();
    await ctrl.rejectAdjustment(owner(doc._id.toString()), res, next);
    assert.equal(res.statusCode, 400);
  });
});

describe('voidAdjustment', () => {
  test('an approved row is voided in place, with a reason and who did it', async () => {
    const doc = await pendingRow({ approval: { status: 'approved' } });
    const res = mockRes();
    await ctrl.voidAdjustment(owner(doc._id.toString(), { reason: 'entered twice' }), res, next);
    const after = await StaffAdjustment.findById(doc._id).lean();
    assert.equal(after.voided.isVoided, true);
    assert.equal(after.voided.reason, 'entered twice');
    assert.equal(after.voided.byName, 'Owner');
    assert.ok(await StaffAdjustment.findById(doc._id), 'the row still exists — nothing is deleted');
  });

  test('a pending row cannot be voided — reject it instead', async () => {
    const doc = await pendingRow();
    const res = mockRes();
    await ctrl.voidAdjustment(owner(doc._id.toString()), res, next);
    assert.equal(res.statusCode, 400);
  });

  test('voiding twice is refused', async () => {
    const doc = await pendingRow({ approval: { status: 'approved' } });
    await ctrl.voidAdjustment(owner(doc._id.toString(), { reason: 'a' }), mockRes(), next);
    const res = mockRes();
    await ctrl.voidAdjustment(owner(doc._id.toString(), { reason: 'b' }), res, next);
    assert.equal(res.statusCode, 400);
  });
});

describe('markIncentivePaid', () => {
  test('an approved incentive is marked paid and stops being owed', async () => {
    const doc = await pendingRow({ kind: 'incentive', amount: 1500, approval: { status: 'approved' } });
    const res = mockRes();
    await ctrl.markIncentivePaid(owner(doc._id.toString()), res, next);
    assert.ok((await StaffAdjustment.findById(doc._id).lean()).paidAt);
  });

  test('refuses a pending incentive', async () => {
    const doc = await pendingRow({ kind: 'incentive', amount: 1500 });
    const res = mockRes();
    await ctrl.markIncentivePaid(owner(doc._id.toString()), res, next);
    assert.equal(res.statusCode, 400);
  });

  test('refuses an advance — only an incentive gets paid out', async () => {
    const doc = await pendingRow({ approval: { status: 'approved' } });
    const res = mockRes();
    await ctrl.markIncentivePaid(owner(doc._id.toString()), res, next);
    assert.equal(res.statusCode, 400);
  });

  test('refuses a second mark-paid on the same row', async () => {
    const doc = await pendingRow({ kind: 'incentive', amount: 1500, approval: { status: 'approved' } });
    await ctrl.markIncentivePaid(owner(doc._id.toString()), mockRes(), next);
    const res = mockRes();
    await ctrl.markIncentivePaid(owner(doc._id.toString()), res, next);
    assert.equal(res.statusCode, 400);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/staffAdjustment.lifecycle.test.js`
Expected: FAIL — `ctrl.approveAdjustment is not a function`

- [ ] **Step 3: Write minimal implementation**

Append to `server/src/controllers/staffAdjustment.controller.js`:

```js
/** Scoped fetch — an id from another restaurant must not resolve. */
async function findOwnRow(req) {
  const restaurantId = assertRestaurantMatch(req);
  const doc = await StaffAdjustment.findOne({ _id: req.params.id, restaurantId });
  return { restaurantId, doc };
}

export async function approveAdjustment(req, res, next) {
  try {
    const { restaurantId, doc } = await findOwnRow(req);
    if (!doc) return res.status(404).json({ error: 'No such adjustment' });
    if (doc.approval.status !== 'pending') {
      return res.status(400).json({ error: `This adjustment is already ${doc.approval.status}` });
    }

    // Re-read rather than trust what the client last saw: two approvals racing
    // must not both land and drive a balance negative.
    if (doc.kind === 'repayment') {
      const { advanceOutstanding } = computeBalances(await rowsFor(restaurantId, doc.staffId));
      if (doc.amount > advanceOutstanding) {
        return res.status(400).json({
          error: `Approving this would exceed the outstanding advance of ${advanceOutstanding}`,
        });
      }
    }

    doc.approval = {
      status: 'approved',
      by: req.user?.id ?? null,
      byName: req.user?.name || '',
      at: new Date(),
      note: req.body?.note ?? '',
    };
    await doc.save();
    return res.json(doc.toObject());
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}

export async function rejectAdjustment(req, res, next) {
  try {
    const { doc } = await findOwnRow(req);
    if (!doc) return res.status(404).json({ error: 'No such adjustment' });
    // Reject is for a request. An approved row is already a fact — void it.
    if (doc.approval.status !== 'pending') {
      return res.status(400).json({ error: 'Only a pending adjustment can be rejected' });
    }
    doc.approval = {
      status: 'rejected',
      by: req.user?.id ?? null,
      byName: req.user?.name || '',
      at: new Date(),
      note: req.body?.note ?? '',
    };
    await doc.save();
    return res.json(doc.toObject());
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}

export async function voidAdjustment(req, res, next) {
  try {
    const { doc } = await findOwnRow(req);
    if (!doc) return res.status(404).json({ error: 'No such adjustment' });
    if (doc.approval.status !== 'approved') {
      return res.status(400).json({ error: 'Only an approved adjustment can be voided' });
    }
    if (doc.voided.isVoided) return res.status(400).json({ error: 'Already voided' });

    doc.voided = {
      isVoided: true,
      by: req.user?.id ?? null,
      byName: req.user?.name || '',
      at: new Date(),
      reason: req.body?.reason ?? '',
    };
    await doc.save();
    return res.json(doc.toObject());
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}

export async function markIncentivePaid(req, res, next) {
  try {
    const { doc } = await findOwnRow(req);
    if (!doc) return res.status(404).json({ error: 'No such adjustment' });
    if (doc.kind !== 'incentive') {
      return res.status(400).json({ error: 'Only an incentive can be marked paid' });
    }
    if (doc.approval.status !== 'approved') {
      return res.status(400).json({ error: 'Only an approved incentive can be marked paid' });
    }
    if (doc.paidAt) return res.status(400).json({ error: 'Already paid' });

    doc.paidAt = new Date();
    await doc.save();
    return res.json(doc.toObject());
  } catch (err) {
    if (err.status === 403) return res.status(403).json({ error: 'Forbidden' });
    return next(err);
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && node --test src/controllers/staffAdjustment.lifecycle.test.js src/controllers/staffAdjustment.record.test.js`
Expected: PASS — 24 tests, no regression in Task 3's suite

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/staffAdjustment.controller.js server/src/controllers/staffAdjustment.lifecycle.test.js
git commit -m "feat(hr): approve, reject, void and mark-paid, with terminal states terminal"
```

---

### Task 5: Routes and their gates

**Files:**
- Modify: `server/src/routes/hr.routes.js`
- Test: `server/src/routes/adjustmentRouteGates.test.js`

**Interfaces:**
- Consumes: every controller from Tasks 3 and 4
- Produces: six mounted routes under `/:restaurantId/hr/adjustments`

- [ ] **Step 1: Write the failing test**

```js
// server/src/routes/adjustmentRouteGates.test.js
//
// The route gates are the FIRST layer of role enforcement in this codebase,
// and for these four they are the only one — approve, reject, void and
// mark-paid carry no controller role check. Voiding an adjustment erases a
// debt someone owes the business, so these gates are pinned here rather than
// assumed.
//
// requireOwner and requireOwnerOrManager are distinguishable by their chain:
// only the owner-or-manager composite includes enforceModulePermissions.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import app from '../app.js';
import { routeHandlerNames } from '../config/routeCoverage.js';

const R = '/api/v1/restaurants/:restaurantId';
const names = (path, method) => routeHandlerNames(app, path, method);

const OWNER_ONLY = [
  [`${R}/hr/adjustments/:id/approve`, 'POST'],
  [`${R}/hr/adjustments/:id/reject`, 'POST'],
  [`${R}/hr/adjustments/:id/void`, 'POST'],
  [`${R}/hr/adjustments/:id/mark-paid`, 'POST'],
];
const OWNER_OR_MANAGER = [
  [`${R}/hr/adjustments`, 'GET'],
  [`${R}/hr/adjustments`, 'POST'],
];

describe('adjustment route gates', () => {
  test('approve, reject, void and mark-paid are owner-only', () => {
    for (const [path, method] of OWNER_ONLY) {
      const chain = names(path, method);
      assert.ok(chain, `${method} ${path} is not mounted`);
      assert.ok(chain.includes('authenticate'), `${method} ${path} is unauthenticated`);
      assert.equal(
        chain.includes('enforceModulePermissions'), false,
        `${method} ${path} is gated for owner-or-manager; it must be owner-only`
      );
    }
  });

  test('listing and recording are open to owner or manager', () => {
    for (const [path, method] of OWNER_OR_MANAGER) {
      const chain = names(path, method);
      assert.ok(chain, `${method} ${path} is not mounted`);
      assert.ok(chain.includes('enforceModulePermissions'), `${method} ${path} should be owner-or-manager`);
    }
  });

  test('every adjustment route is behind the HR flag and an active plan', () => {
    for (const [path, method] of [...OWNER_ONLY, ...OWNER_OR_MANAGER]) {
      const chain = names(path, method);
      assert.ok(chain.includes('requireHrFlag'), `${method} ${path} is missing requireHrFlag`);
      assert.ok(chain.includes('requireOutletMatch'), `${method} ${path} is missing requireOutletMatch`);
      assert.ok(chain.includes('requireActivePlan'), `${method} ${path} is missing requireActivePlan`);
    }
  });

  test('the outlet check runs BEFORE the flag gate, so status codes are not an oracle', () => {
    for (const [path, method] of [...OWNER_ONLY, ...OWNER_OR_MANAGER]) {
      const chain = names(path, method);
      assert.ok(
        chain.indexOf('requireOutletMatch') < chain.indexOf('requireHrFlag'),
        `${method} ${path}: a cross-tenant caller must be refused before the flag is consulted`
      );
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/routes/adjustmentRouteGates.test.js`
Expected: FAIL — `GET /api/v1/restaurants/:restaurantId/hr/adjustments is not mounted`

- [ ] **Step 3: Write minimal implementation**

In `server/src/routes/hr.routes.js`, add the import beside the existing controller imports:

```js
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as adjustments from '../controllers/staffAdjustment.controller.js';
```

Then add these routes after the existing `hr/people` routes, reusing the `gate` helper already in that file:

```js
// Pay adjustments (C1). `moduleForPath` resolves `/hr/adjustments` to the `hr`
// module because it keys off the FIRST path segment after the restaurant id —
// no config change needed, and routeCoverage passes unaltered.
router.get('/:restaurantId/hr/adjustments', ...gate(...requireOwnerOrManager), adjustments.listAdjustments);
router.post('/:restaurantId/hr/adjustments', ...gate(...requireOwnerOrManager), adjustments.recordAdjustment);

// Owner-only. Approving turns a request into a debt; voiding erases one. Both
// are stricter than `Expense`, which permits a manager to void — deliberately,
// because the manager voiding an advance often shares a shift with the person
// who owes it.
router.post('/:restaurantId/hr/adjustments/:id/approve', ...gate(...requireOwner), validateObjectId('id'), adjustments.approveAdjustment);
router.post('/:restaurantId/hr/adjustments/:id/reject', ...gate(...requireOwner), validateObjectId('id'), adjustments.rejectAdjustment);
router.post('/:restaurantId/hr/adjustments/:id/void', ...gate(...requireOwner), validateObjectId('id'), adjustments.voidAdjustment);
router.post('/:restaurantId/hr/adjustments/:id/mark-paid', ...gate(...requireOwner), validateObjectId('id'), adjustments.markIncentivePaid);
```

> **Verify before writing:** confirm `requireOwner` and `requireOwnerOrManager` are already imported at the top of `hr.routes.js` (they are, for the attendance and people routes) and that `gate` is the existing helper `const gate = (...role) => [...role, requireOutletMatch, requireHrFlag, requireActivePlan, requireHr]`. Do not define a second helper.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && node --test src/routes/adjustmentRouteGates.test.js src/config/routeCoverage.test.js src/routes/hrRouteGates.test.js src/routes/hrFlagGate.test.js`
Expected: PASS — the new gates plus no regression in the existing HR route tests.

If `routeCoverage` reports an ungoverned path, the route path does not begin with the `hr` segment. Fix the route, not the test.

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/hr.routes.js server/src/routes/adjustmentRouteGates.test.js
git commit -m "feat(hr): mount adjustment routes and pin their gates"
```

---

### Task 6: Client API and navigation

**Files:**
- Modify: `client/src/api/hr.js`, `client/src/App.jsx`, `client/src/layouts/OwnerLayout.jsx`
- Test: `client/src/layouts/__tests__/hrNav.test.jsx`

**Interfaces:**
- Consumes: the routes from Task 5
- Produces: `listAdjustments(rid)`, `recordAdjustment(rid, body)`, `approveAdjustment(rid, id)`, `rejectAdjustment(rid, id, note)`, `voidAdjustment(rid, id, reason)`, `markIncentivePaid(rid, id)`

- [ ] **Step 1: Write the failing test**

Append to `client/src/layouts/__tests__/hrNav.test.jsx`:

```jsx
describe('Adjustments nav link', () => {
  const growth = (flags) => ({ segment: 'restro', plan: { tier: 'growth', isActive: true }, ...(flags ? { flags } : {}) });
  const link = (restaurant, role = 'owner') =>
    buildSidebarGroups(restaurant, role)
      .flatMap((g) => g.links)
      .find((l) => l.to === '/hr/adjustments');

  it('is absent when flags.hrms is unset', () => {
    expect(link(growth())).toBeUndefined();
  });

  it('appears for an owner once the outlet is flagged on', () => {
    expect(link(growth({ hrms: true }))).toBeTruthy();
  });

  it('appears for a manager too — they record advances, the owner approves', () => {
    expect(link(growth({ hrms: true }), 'manager')).toBeTruthy();
  });

  it('is not offered to a role the server would refuse', () => {
    for (const role of ['kitchen', 'cashier', 'captain', 'accountant', 'supervisor']) {
      expect(link(growth({ hrms: true }), role), `role "${role}" must not see it`).toBeUndefined();
    }
  });

  it('does not move the landing page when the flag flips on', () => {
    for (const role of ['owner', 'manager']) {
      expect(landingPathFor(growth({ hrms: true }), role)).toBe(landingPathFor(growth(), role));
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/layouts/__tests__/hrNav.test.jsx`
Expected: FAIL — `expect(link(growth({ hrms: true }))).toBeTruthy()` receives `undefined`

- [ ] **Step 3: Add the API calls**

Append to `client/src/api/hr.js`:

```js
export const listAdjustments = (rid) => axiosInstance.get(`${base(rid)}/adjustments`).then((r) => r.data);
export const recordAdjustment = (rid, body) => axiosInstance.post(`${base(rid)}/adjustments`, body).then((r) => r.data);
export const approveAdjustment = (rid, id) => axiosInstance.post(`${base(rid)}/adjustments/${id}/approve`).then((r) => r.data);
export const rejectAdjustment = (rid, id, note) => axiosInstance.post(`${base(rid)}/adjustments/${id}/reject`, { note }).then((r) => r.data);
export const voidAdjustment = (rid, id, reason) => axiosInstance.post(`${base(rid)}/adjustments/${id}/void`, { reason }).then((r) => r.data);
export const markIncentivePaid = (rid, id) => axiosInstance.post(`${base(rid)}/adjustments/${id}/mark-paid`).then((r) => r.data);
```

- [ ] **Step 4: Add the route and nav entry**

In `client/src/App.jsx`, beside the other HR lazy imports:

```jsx
const AdjustmentsPage = lazy(() => import('./pages/owner/hr/AdjustmentsPage.jsx'));
```

and beside the other HR routes:

```jsx
<Route path="hr/adjustments" element={<AdjustmentsPage />} />
```

In `client/src/layouts/OwnerLayout.jsx`, beside the existing HR entries:

```jsx
{ to: '/hr/adjustments', label: 'Adjustments', feature: 'hr', flag: 'hrms', roles: ['owner', 'manager'] },
```

Create a minimal placeholder at `client/src/pages/owner/hr/AdjustmentsPage.jsx` rendering only a `PageHeader` so the lazy import resolves; Task 7 replaces it wholesale.

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd client && npx vitest run src/layouts/__tests__/hrNav.test.jsx src/layouts/__tests__/opsNavFlag.test.jsx && npx vite build`
Expected: PASS, and the build succeeds.

- [ ] **Step 6: Commit**

```bash
git add client/src/api/hr.js client/src/App.jsx client/src/layouts/OwnerLayout.jsx client/src/pages/owner/hr/AdjustmentsPage.jsx client/src/layouts/__tests__/hrNav.test.jsx
git commit -m "feat(hr): adjustments API, route and flag-gated nav entry"
```

---

### Task 7: The Adjustments screen

**Files:**
- Modify: `client/src/pages/owner/hr/AdjustmentsPage.jsx` (replace the placeholder wholesale)
- Test: `client/src/pages/owner/hr/__tests__/AdjustmentsPage.test.jsx`

**Interfaces:**
- Consumes: every API call from Task 6
- Produces: the page component (default export)

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/hr/__tests__/AdjustmentsPage.test.jsx
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../../api/hr.js', () => ({
  listAdjustments: vi.fn(),
  recordAdjustment: vi.fn(),
  approveAdjustment: vi.fn(),
  rejectAdjustment: vi.fn(),
  voidAdjustment: vi.fn(),
  markIncentivePaid: vi.fn(),
  listPeople: vi.fn(),
}));

const { getMockUser, setMockUser } = vi.hoisted(() => {
  let user = { restaurantId: 'rest1', role: 'owner' };
  return { getMockUser: () => user, setMockUser: (u) => { user = u; } };
});
vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: getMockUser() }),
}));

import * as hrApi from '../../../../api/hr.js';
import AdjustmentsPage from '../AdjustmentsPage.jsx';

const renderPage = () => render(<MemoryRouter><AdjustmentsPage /></MemoryRouter>);

const payload = (over = {}) => ({
  rows: [
    { _id: 'A1', staffId: 'S1', kind: 'advance', amount: 5000, paymentMode: 'cash', occurredAt: '2026-09-01T00:00:00.000Z', approval: { status: 'approved' }, voided: { isVoided: false }, paidAt: null },
    { _id: 'A2', staffId: 'S2', kind: 'advance', amount: 2000, paymentMode: 'cash', occurredAt: '2026-09-02T00:00:00.000Z', approval: { status: 'pending' }, voided: { isVoided: false }, paidAt: null },
  ],
  balances: [{ staffId: 'S1', name: 'Ramesh', advanceOutstanding: 5000, incentiveOwed: 0 }],
  ...over,
});

// resetAllMocks, not clearAllMocks: `clear` leaves an unconsumed
// mockResolvedValueOnce queued, which leaks into the next test and makes
// failures order-dependent.
beforeEach(() => {
  vi.resetAllMocks();
  setMockUser({ restaurantId: 'rest1', role: 'owner' });
  hrApi.listPeople.mockResolvedValue([
    { staffId: 'S1', name: 'Ramesh', role: 'kitchen', employment: {} },
    { staffId: 'S2', name: 'Sunita', role: 'cashier', employment: {} },
  ]);
});

describe('AdjustmentsPage', () => {
  test('shows who owes what', async () => {
    hrApi.listAdjustments.mockResolvedValue(payload());
    renderPage();
    expect(await screen.findByText('Ramesh')).toBeInTheDocument();
    expect(screen.getByText(/5,?000/)).toBeInTheDocument();
  });

  test('shows an owner the pending queue', async () => {
    hrApi.listAdjustments.mockResolvedValue(payload());
    renderPage();
    expect(await screen.findByText(/pending approval/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /approve/i })).toBeInTheDocument();
  });

  test('does not offer approval to a manager', async () => {
    setMockUser({ restaurantId: 'rest1', role: 'manager' });
    hrApi.listAdjustments.mockResolvedValue(payload());
    renderPage();
    await screen.findByText('Ramesh');
    expect(screen.queryByRole('button', { name: /approve/i })).not.toBeInTheDocument();
  });

  test('approving refreshes the list so the balance is not stale', async () => {
    hrApi.listAdjustments.mockResolvedValue(payload());
    hrApi.approveAdjustment.mockResolvedValue({});
    renderPage();
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /approve/i }));
    await waitFor(() => expect(hrApi.approveAdjustment).toHaveBeenCalledWith(expect.anything(), 'A2'));
    await waitFor(() => expect(hrApi.listAdjustments).toHaveBeenCalledTimes(2));
  });

  test('surfaces a failed load instead of an empty page', async () => {
    hrApi.listAdjustments.mockRejectedValue({ response: { data: { error: 'ledger blew up' } } });
    renderPage();
    expect(await screen.findByText(/ledger blew up/i)).toBeInTheDocument();
  });

  test('says so plainly when nobody owes anything', async () => {
    hrApi.listAdjustments.mockResolvedValue({ rows: [], balances: [] });
    renderPage();
    expect(await screen.findByText(/no outstanding/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/hr/__tests__/AdjustmentsPage.test.jsx`
Expected: FAIL — the placeholder renders none of this.

- [ ] **Step 3: Build the page**

Replace `client/src/pages/owner/hr/AdjustmentsPage.jsx` wholesale. Requirements, all exercised above unless noted:

- On mount call `listAdjustments(rid)` and `listPeople(rid)`; join rows to names by `staffId`. Read `restaurantId` and `role` from `authStore` the way `PeoplePage.jsx` does.
- **Pending queue first**, owner only, rendered only when non-empty. Heading must match `/pending approval/i`. Each row gets **Approve** and **Reject**. After either, re-fetch — a stale balance on a money screen is worse than a slow one.
- **Balances table** — name, what they owe (`advanceOutstanding`), what they are owed (`incentiveOwed`), never netted into one column. Only people the server returned, which is already filtered to non-zero.
- **Empty state** matching `/no outstanding/i` when `balances` is empty.
- **Error state** rendering `err?.response?.data?.error` for a failed load.
- **Record drawer** (not covered by the tests above — implement per the spec): pick a person, pick advance / repayment / incentive, amount, payment mode, note. Calls `recordAdjustment`, then re-fetches.
- **Per-person ledger** (not covered above): clicking a person shows their rows including rejected and voided ones, greyed with their reason. An owner gets **Void** on approved rows and **Mark paid** on approved unpaid incentives.
- Inline `<svg>` only, no emoji. Follow `PeoplePage.jsx` for layout, Card/Badge/Button usage and Tailwind conventions.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd client && npx vitest run src/pages/owner/hr && npx vite build`
Expected: PASS — 6 new tests plus no regression in the other HR pages, and the build succeeds.

- [ ] **Step 5: Run the whole HR suite**

```bash
cd server && node --test src/models/staffAdjustment.test.js src/services/adjustmentBalance.service.test.js \
  src/controllers/staffAdjustment.record.test.js src/controllers/staffAdjustment.lifecycle.test.js \
  src/routes/adjustmentRouteGates.test.js src/routes/hrRouteGates.test.js src/routes/hrFlagGate.test.js \
  src/config/routeCoverage.test.js src/config/hrModule.test.js \
  src/controllers/staffEmployment.controller.test.js src/controllers/staffListNoWages.test.js
cd ../client && npx vitest run src/pages/owner/hr src/layouts/__tests__/hrNav.test.jsx
```

Expected: all PASS.

> The repo's full `npm test` does not complete — it hangs in `getPublicMenu (customer PWA)`, unrelated to this work. Run the targeted list above, and never pipe test output through `tail`, which buffers until exit and looks exactly like a hang.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/hr/AdjustmentsPage.jsx client/src/pages/owner/hr/__tests__/AdjustmentsPage.test.jsx
git commit -m "feat(hr): adjustments screen — pending queue, two balances, per-person ledger"
```

---

## Done when

- A manager records an advance and it sits pending, counting toward nothing.
- The owner approves it and the balance moves; rejecting it instead leaves the balance untouched and the row unresurrectable.
- A repayment larger than the outstanding advance is refused, both when recorded and again when approved.
- An incentive is owed until marked paid, and never nets against an advance.
- A voided row stays visible with its reason; nothing in this feature deletes anything.
- Approve, reject, void and mark-paid are owner-only, proven by a test rather than assumed.
