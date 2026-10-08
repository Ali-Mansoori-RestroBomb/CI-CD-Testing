# Supplier Credit (Udhaar) and Purchase Ledger Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let an outlet (or a chain's head office) see what it owes each supplier for credit purchases, pay it as a lump sum or bill by bill, see the effect on cash, and download a ledger of everything bought at what price.

**Architecture:** Credit bills stay as today's `Expense` (`paymentMode: 'credit'`) and gain a server-maintained `credit { paidAmount, status }`. A new `SupplierPayment` collection holds money paid, allocated to bills (`allocations[]`, leftover = advance). A new `ChainSupplier` links the same supplier across outlets for head-office payments. All allocation arithmetic lives in one pure module; all writes go through one service. Cash effects come from one helper (`supplierCashOut`) wired into every place that computes cash. Everything is behind `Restaurant.flags.supplierCredit`.

**Tech Stack:** Node 22 ESM + Express + Mongoose (server), `node:test` + `mongodb-memory-server` (server tests), React 18 + Vite + Tailwind + Zustand (client), Vitest + Testing Library (client tests), `xlsx` and `jspdf` + `jspdf-autotable` (already in `client/package.json`).

**Spec:** `docs/superpowers/specs/2026-10-07-supplier-credit-and-purchase-ledger-design.md`

## Global Constraints

- Per-outlet flag `Restaurant.flags.supplierCredit`, default `false`. With it off: credit approval stays threshold-based, no supplier/purchase screens or routes (routes answer **404**), no behaviour change anywhere.
- A supplier payment is a movement of money, **never** an expense: it must not change P&L, expense totals, `expensesSummary`, GST, or any `type: 'expense'` sum.
- `credit.paidAmount` / `credit.status` are server-maintained only — never read from a request body.
- Money arithmetic for allocations in **integer paise** (`Math.round(rupees * 100)`); stored values stay rupees.
- `status`: `paid` when `paidAmount >= amount` (to the paisa), `part_paid` when `0 < paidAmount < amount`, else `unpaid`.
- Every credit entry by a non-owner is `pending` at any amount (flag on). Owner-entered → approved. Non-credit approval rule unchanged.
- Credit approval at an outlet: owner **or manager**. Non-credit approval stays owner-only.
- Chain: view = `finance` module; pay / link / void / approve = `finance:approve`.
- New outlet routes live under `/:restaurantId/expenses/...` (see Ruling R1).
- Cash helpers count payments **regardless of the flag** (money already moved must stay counted if the flag is later switched off).
- No emoji in UI; icons are inline `<svg>` only.
- PDFs use "Rs." not "₹" (jsPDF default font has no ₹ glyph).
- Commits: stage files explicitly (never `git add -A`), message ends with `Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>`. Never bare `git stash`. Never push to `origin/main`.
- Test DB only (`USE_DEV_DB=1`, `restrobomb_test`, Sip & Kush). Never write to prod (`MONGODB_URI`).

## Rulings (plan vs spec)

- **R1 — route paths.** Spec §8 lists `/:rid/suppliers/...` and `/:rid/supplier-payments`. Outlet module permissions are decided by the first path segment after the restaurant id (`server/src/config/modules.js` `moduleForPath`); `suppliers` is not a known area, so those routes would bypass the expenses permission tick. They move under `/:rid/expenses/suppliers/...`, `/:rid/expenses/supplier-payments...`, `/:rid/expenses/purchases`. Cost if wrong: URL renames only.
- **R2 — bank pool.** Spec §6 says UPI/bank/card payments have "no cash effect". `computeCashPosition` also keeps a `cashInBank` pool; a UPI/bank/card supplier payment reduces that pool (money really left the bank). Cash-in-hand unaffected, as the spec says.
- **R3 — editing payment mode.** Spec §4.1 covers editing `amount`. Editing `paymentMode` away from `credit` on a bill with payments releases all its allocations to advance (same as void); editing a non-credit bill to `credit` starts it `unpaid`.

## Review Focus

1. **Paying more than everything owed** — the leftover becomes an advance on that supplier, not an error (Task 4 test "overpayment becomes advance").
2. **Two people paying the same last rupees at once** — one wins, the other gets 409, a bill is never paid past its amount (Task 4 test "race").
3. **Changing a paid credit bill to cash, or editing its amount down** — allocations released to advance; status recomputed (Task 5 tests).
4. **Back-dating a cash-from-drawer payment into a closed drawer day** — refused with the "drawer is closed" message (Task 4 test).
5. **Flag switched off after payments exist** — cash reports still subtract those payments (Task 8 test "flag off still counts").

---

## File Structure

Server — create:
- `server/src/models/SupplierPayment.js` — payment schema.
- `server/src/models/ChainSupplier.js` — chain supplier schema.
- `server/src/services/supplierCredit/pure.js` — paise, status, allocation planner (no I/O).
- `server/src/services/supplierCredit/supplierCredit.service.js` — every write: create/preview/void payment, apply advance, release/trim bill, recompute; dues + statement reads.
- `server/src/services/supplierCredit/supplierCashOut.js` — cash/bank totals of payments for a window.
- `server/src/services/supplierCredit/flag.js` — `isSupplierCredit`, `requireSupplierCredit` middleware.
- `server/src/services/supplierCredit/purchaseLedger.service.js` — ledger rows + item summary.
- `server/src/controllers/supplierCredit.controller.js` — outlet handlers.
- `server/src/controllers/groupSupplierCredit.controller.js` — chain handlers.
- `server/src/scripts/backfill-credit-status.mjs` — optional dry-run backfill.
- Tests next to each file (`*.test.js`).

Server — modify:
- `server/src/models/Restaurant.js` — `flags.supplierCredit`.
- `server/src/models/Expense.js` — `credit` subdoc + index.
- `server/src/models/ShiftReport.js` — `paymentSummary.cash.supplierPayments`.
- `server/src/controllers/expenses.controller.js` — createExpense credit rules; decide() releases on reject; voidExpense/editExpense release/trim; listExpenses unchanged.
- `server/src/routes/expenses.routes.js` — new outlet routes; credit approve/reject for manager.
- `server/src/config/modules.js` — action matches for new POST paths.
- `server/src/routes/group.routes.js`, `server/src/config/groupModules.js` — chain routes + segments/actions.
- `server/src/controllers/groupFinance.controller.js` — `isCredit` on approvals; reject releases; cash tab head-office line.
- `server/src/services/drawerClose.service.js`, `server/src/controllers/shift.controller.js`, `server/src/services/cashPosition.service.js`, `server/src/utils/cashFlow.js` — subtract supplier cash.

Client — create:
- `client/src/api/supplierCredit.js` — outlet + chain API helpers.
- `client/src/pages/owner/expenses/suppliers/SuppliersTab.jsx` — dues list + account.
- `client/src/pages/owner/expenses/suppliers/SupplierAccount.jsx` — statement + actions.
- `client/src/pages/owner/expenses/suppliers/PaySheet.jsx` — pay form with allocation preview (shared outlet/chain).
- `client/src/pages/owner/expenses/purchases/PurchasesView.jsx` — ledger + summary + downloads (shared outlet/chain).
- `client/src/pages/owner/expenses/purchases/purchaseExport.js` — xlsx + pdf builders.
- `client/src/components/group/finance/SuppliersTab.jsx`, `client/src/components/group/finance/PurchasesTab.jsx`.
- Tests under each folder's `__tests__/`.

Client — modify:
- `client/src/pages/owner/expenses/ExpensesPage.jsx` — tabs Suppliers / Purchases; Approvals for manager when flag on.
- `client/src/pages/owner/expenses/RecordExpenseForm.jsx` — supplier required for credit when flag on; pending message.
- `client/src/pages/owner/expenses/ExpenseLedger.jsx` — status pill.
- `client/src/pages/owner/expenses/ApprovalsPanel.jsx` — "Credit" tag.
- `client/src/pages/group/GroupFinance.jsx` — two tabs.
- `client/src/components/group/finance/ApprovalsTab.jsx`, `CashTab.jsx` — Credit tag; head-office line.
- `client/src/pages/owner/cash-register/EntriesList.jsx`, `DailyReport.jsx`, `dailyReportPdf.js` — supplier payment row / line.

---

### Task 1: Flag, models and the `credit` field

**Files:**
- Modify: `server/src/models/Restaurant.js` (flags block, beside `dailyReportBankOut` ~line 1128)
- Modify: `server/src/models/Expense.js`
- Modify: `server/src/models/ShiftReport.js:26-33`
- Create: `server/src/models/SupplierPayment.js`, `server/src/models/ChainSupplier.js`
- Create: `server/src/services/supplierCredit/flag.js`
- Test: `server/src/models/supplierCredit.models.test.js`

**Interfaces:**
- Produces: `SupplierPayment` and `ChainSupplier` Mongoose models (default exports); `Expense.credit.{paidAmount,status}`; `isSupplierCredit(restaurantId) → Promise<boolean>`; `requireSupplierCredit` Express middleware (404 `{ error: 'Not found' }` when off; reads `req.params.restaurantId`).

- [ ] **Step 1: Write the failing test**

```js
// server/src/models/supplierCredit.models.test.js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Expense from './Expense.js';
import SupplierPayment from './SupplierPayment.js';
import ChainSupplier from './ChainSupplier.js';
import Restaurant from './Restaurant.js';
import { isSupplierCredit, requireSupplierCredit } from '../services/supplierCredit/flag.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Promise.all([Expense, SupplierPayment, ChainSupplier, Restaurant].map((M) => M.deleteMany({}))); });

const rid = () => new mongoose.Types.ObjectId();

test('a credit expense has no credit subdoc until the server writes one', async () => {
  const e = await Expense.create({ restaurantId: rid(), type: 'expense', amount: 500, paymentMode: 'credit' });
  assert.equal(e.credit?.status, undefined);
});

test('SupplierPayment requires exactly one owner scope and positive amount', async () => {
  await assert.rejects(SupplierPayment.create({ amount: 100, mode: 'cash', paidAt: new Date() }), /scope/);
  await assert.rejects(SupplierPayment.create({ restaurantId: rid(), groupId: rid(), amount: 100, mode: 'cash', paidAt: new Date() }), /scope/);
  await assert.rejects(SupplierPayment.create({ restaurantId: rid(), amount: 0, mode: 'cash', paidAt: new Date() }));
  const p = await SupplierPayment.create({ restaurantId: rid(), supplierId: rid(), amount: 100, mode: 'upi', paidAt: new Date() });
  assert.equal(p.cashSource, 'drawer');
  assert.equal(p.unallocated, 0);
  assert.equal(p.voided.isVoided, false);
});

test('ChainSupplier links are unique per outlet supplier within a group', async () => {
  const g = rid(); const s = rid(); const r = rid();
  await ChainSupplier.init();
  await ChainSupplier.create({ groupId: g, name: 'Hyperpure', links: [{ restaurantId: r, supplierId: s }] });
  await assert.rejects(ChainSupplier.create({ groupId: g, name: 'Hyperpure 2', links: [{ restaurantId: r, supplierId: s }] }), /duplicate key/);
});

test('flag helper and middleware', async () => {
  const on = await Restaurant.create({ name: 'On', owner: { name: 'O', email: `on-${Date.now()}@t.com`, phone: '9', passwordHash: 'h' }, flags: { supplierCredit: true } });
  const off = await Restaurant.create({ name: 'Off', owner: { name: 'O', email: `off-${Date.now()}@t.com`, phone: '9', passwordHash: 'h' } });
  assert.equal(await isSupplierCredit(on._id), true);
  assert.equal(await isSupplierCredit(off._id), false);
  let status = 200; let nexted = false;
  const res = { status(c) { status = c; return this; }, json() { return this; } };
  await requireSupplierCredit({ params: { restaurantId: String(off._id) } }, res, () => { nexted = true; });
  assert.equal(status, 404); assert.equal(nexted, false);
  await requireSupplierCredit({ params: { restaurantId: String(on._id) } }, res, () => { nexted = true; });
  assert.equal(nexted, true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/models/supplierCredit.models.test.js`
Expected: FAIL — `Cannot find module './SupplierPayment.js'`.

- [ ] **Step 3: Implement**

`server/src/models/Restaurant.js` — inside `flags`, next to `dailyReportBankOut`:

```js
      /** Supplier credit (udhaar) dues, supplier payments and the purchase ledger.
       *  Spec: docs/superpowers/specs/2026-10-07-supplier-credit-and-purchase-ledger-design.md */
      supplierCredit: { type: Boolean, default: false },
```

`server/src/models/Expense.js` — after `inventoryItems` (before `editHistory`):

```js
    // Credit bill state (paymentMode 'credit', type 'expense'). SERVER-MAINTAINED ONLY by
    // services/supplierCredit/supplierCredit.service.js from live SupplierPayment
    // allocations — never accepted from a request. Absent = unpaid.
    credit: {
      type: {
        _id: false,
        paidAmount: { type: Number, default: 0 },
        status: { type: String, enum: ['unpaid', 'part_paid', 'paid'], default: 'unpaid' },
      },
      default: undefined,
    },
```

and after the existing indexes:

```js
ExpenseSchema.index({ restaurantId: 1, paymentMode: 1, supplierId: 1, occurredAt: 1 });
```

`server/src/models/ShiftReport.js` — in `paymentSummary.cash` add:

```js
        supplierPayments: { type: Number, default: 0 },
```

`server/src/models/SupplierPayment.js`:

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * Money paid to a supplier, applied to credit bills (Expense, paymentMode 'credit').
 * Exactly one owner: an outlet (restaurantId + supplierId) or head office
 * (groupId + chainSupplierId). sum(allocations) + unallocated === amount;
 * unallocated is an advance held against the supplier. Void, never delete.
 * Only services/supplierCredit/supplierCredit.service.js writes this.
 */
const SupplierPaymentSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', default: null },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', default: null },
    groupId: { type: Schema.Types.ObjectId, ref: 'RestaurantGroup', default: null },
    chainSupplierId: { type: Schema.Types.ObjectId, ref: 'ChainSupplier', default: null },
    amount: { type: Number, required: true, min: [0.01, 'amount must be greater than 0'] },
    paidAt: { type: Date, required: true },
    mode: { type: String, enum: ['cash', 'upi', 'bank', 'card'], required: true },
    cashSource: { type: String, enum: ['drawer', 'reserve'], default: 'drawer' },
    allocations: {
      type: [{
        _id: false,
        restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
        expenseId: { type: Schema.Types.ObjectId, ref: 'Expense', required: true },
        amount: { type: Number, required: true, min: 0.01 },
      }],
      default: [],
    },
    unallocated: { type: Number, default: 0, min: 0 },
    note: { type: String, default: '' },
    receiptUrl: { type: String, default: '' },
    recordedBy: {
      userId: { type: Schema.Types.ObjectId, default: null },
      name: { type: String, default: '' },
      role: { type: String, default: '' },
      via: { type: String, enum: ['outlet', 'chain'], default: 'outlet' },
    },
    voided: {
      isVoided: { type: Boolean, default: false },
      by: { type: Schema.Types.ObjectId, default: null },
      byName: { type: String, default: '' },
      at: { type: Date, default: null },
      reason: { type: String, default: '' },
    },
  },
  { timestamps: true },
);

SupplierPaymentSchema.pre('validate', function scope(next) {
  const outlet = !!this.restaurantId;
  const chain = !!this.groupId;
  if (outlet === chain) return next(new Error('SupplierPayment needs exactly one scope: restaurantId or groupId'));
  next();
});

SupplierPaymentSchema.index({ restaurantId: 1, paidAt: -1 });
SupplierPaymentSchema.index({ groupId: 1, paidAt: -1 });
SupplierPaymentSchema.index({ 'allocations.expenseId': 1 });
SupplierPaymentSchema.index({ restaurantId: 1, supplierId: 1, 'voided.isVoided': 1 });

export default mongoose.models.SupplierPayment || mongoose.model('SupplierPayment', SupplierPaymentSchema);
```

`server/src/models/ChainSupplier.js`:

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * One real supplier across a chain's outlets. Outlet Supplier rows are per
 * restaurant with no phone/GSTIN to match on, so links are made deliberately
 * (the screen only suggests by name). An outlet supplier belongs to at most
 * one chain supplier per group.
 */
const ChainSupplierSchema = new Schema(
  {
    groupId: { type: Schema.Types.ObjectId, ref: 'RestaurantGroup', required: true, index: true },
    name: { type: String, required: true, trim: true },
    links: {
      type: [{
        _id: false,
        restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
        supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier', required: true },
      }],
      default: [],
    },
    isActive: { type: Boolean, default: true },
    createdBy: { type: Schema.Types.ObjectId, default: null },
  },
  { timestamps: true },
);

ChainSupplierSchema.index(
  { groupId: 1, 'links.supplierId': 1 },
  { unique: true, partialFilterExpression: { 'links.supplierId': { $exists: true } } },
);

export default mongoose.models.ChainSupplier || mongoose.model('ChainSupplier', ChainSupplierSchema);
```

`server/src/services/supplierCredit/flag.js`:

```js
import Restaurant from '../../models/Restaurant.js';

/** True when the outlet has supplier credit switched on (flags.supplierCredit). */
export async function isSupplierCredit(restaurantId) {
  if (!restaurantId) return false;
  const r = await Restaurant.findById(restaurantId).select('flags.supplierCredit').lean();
  return r?.flags?.supplierCredit === true;
}

/** 404 (not 403) when off, so a disabled outlet looks exactly like a missing route. */
export async function requireSupplierCredit(req, res, next) {
  try {
    if (await isSupplierCredit(req.params.restaurantId)) return next();
    return res.status(404).json({ error: 'Not found' });
  } catch (err) { return next(err); }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/models/supplierCredit.models.test.js`
Expected: PASS (4 tests). Note: the unique index on an array path is multikey — one ChainSupplier cannot list the same supplier twice either, which is intended.

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Restaurant.js server/src/models/Expense.js server/src/models/ShiftReport.js server/src/models/SupplierPayment.js server/src/models/ChainSupplier.js server/src/services/supplierCredit/flag.js server/src/models/supplierCredit.models.test.js
git commit -m "feat(supplier-credit): flag, SupplierPayment/ChainSupplier models, Expense.credit

Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: Pure allocation module

**Files:**
- Create: `server/src/services/supplierCredit/pure.js`
- Test: `server/src/services/supplierCredit/pure.test.js`

**Interfaces:**
- Produces:
  - `toPaise(rupees: number) → integer`, `toRupees(paise: integer) → number`
  - `billStatus(amountRupees, paidRupees) → 'unpaid'|'part_paid'|'paid'`
  - `planAllocation({ amountPaise, bills, explicit }) → { allocations: [{ expenseId, restaurantId, amountPaise }], unallocatedPaise }` where `bills: [{ expenseId: string, restaurantId: string, duePaise: integer, occurredAt: Date|string }]`, `explicit?: [{ expenseId: string, amountPaise: integer }]`. Throws `AllocationError` with `.code` in `'UNKNOWN_BILL' | 'OVER_BILL' | 'OVER_PAYMENT' | 'BAD_AMOUNT'`.
  - `class AllocationError extends Error { code }`

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/supplierCredit/pure.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toPaise, toRupees, billStatus, planAllocation, AllocationError } from './pure.js';

const bills = [
  { expenseId: 'b2', restaurantId: 'r1', duePaise: 30000, occurredAt: '2026-09-02' },
  { expenseId: 'b1', restaurantId: 'r1', duePaise: 50000, occurredAt: '2026-09-01' },
  { expenseId: 'b3', restaurantId: 'r2', duePaise: 20000, occurredAt: '2026-09-02' },
];

test('paise round-trip and status', () => {
  assert.equal(toPaise(10.005), 1001);
  assert.equal(toRupees(1001), 10.01);
  assert.equal(billStatus(100, 0), 'unpaid');
  assert.equal(billStatus(100, 99.99), 'part_paid');
  assert.equal(billStatus(100, 100), 'paid');
  assert.equal(billStatus(100, 100.004), 'paid');
});

test('lump sum fills oldest first, ties broken by expenseId', () => {
  const r = planAllocation({ amountPaise: 60000, bills });
  assert.deepEqual(r.allocations, [
    { expenseId: 'b1', restaurantId: 'r1', amountPaise: 50000 },
    { expenseId: 'b2', restaurantId: 'r1', amountPaise: 10000 },
  ]);
  assert.equal(r.unallocatedPaise, 0);
});

test('overpayment becomes advance', () => {
  const r = planAllocation({ amountPaise: 120000, bills });
  assert.equal(r.allocations.reduce((s, a) => s + a.amountPaise, 0), 100000);
  assert.equal(r.unallocatedPaise, 20000);
});

test('explicit allocation is honoured, rest is advance', () => {
  const r = planAllocation({ amountPaise: 25000, bills, explicit: [{ expenseId: 'b3', amountPaise: 20000 }] });
  assert.deepEqual(r.allocations, [{ expenseId: 'b3', restaurantId: 'r2', amountPaise: 20000 }]);
  assert.equal(r.unallocatedPaise, 5000);
});

test('explicit errors', () => {
  assert.throws(() => planAllocation({ amountPaise: 100, bills, explicit: [{ expenseId: 'nope', amountPaise: 100 }] }), (e) => e instanceof AllocationError && e.code === 'UNKNOWN_BILL');
  assert.throws(() => planAllocation({ amountPaise: 90000, bills, explicit: [{ expenseId: 'b3', amountPaise: 20001 }] }), (e) => e.code === 'OVER_BILL');
  assert.throws(() => planAllocation({ amountPaise: 100, bills, explicit: [{ expenseId: 'b1', amountPaise: 200 }] }), (e) => e.code === 'OVER_PAYMENT');
  assert.throws(() => planAllocation({ amountPaise: 0, bills }), (e) => e.code === 'BAD_AMOUNT');
  assert.throws(() => planAllocation({ amountPaise: 100, bills, explicit: [{ expenseId: 'b1', amountPaise: 0 }] }), (e) => e.code === 'BAD_AMOUNT');
});

test('bills with nothing due are skipped', () => {
  const r = planAllocation({ amountPaise: 100, bills: [{ expenseId: 'x', restaurantId: 'r', duePaise: 0, occurredAt: '2026-01-01' }] });
  assert.deepEqual(r.allocations, []);
  assert.equal(r.unallocatedPaise, 100);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/supplierCredit/pure.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

```js
// server/src/services/supplierCredit/pure.js
/**
 * Supplier-credit arithmetic. No I/O. Everything in integer paise so an
 * allocation can never drift by a fraction of a rupee.
 */
export class AllocationError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export const toPaise = (rupees) => Math.round((Number(rupees) || 0) * 100);
export const toRupees = (paise) => Math.round(Number(paise) || 0) / 100;

export function billStatus(amountRupees, paidRupees) {
  const amt = toPaise(amountRupees);
  const paid = toPaise(paidRupees);
  if (paid <= 0) return 'unpaid';
  if (paid >= amt) return 'paid';
  return 'part_paid';
}

const byAge = (a, b) => {
  const t = new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime();
  return t !== 0 ? t : String(a.expenseId).localeCompare(String(b.expenseId));
};

/**
 * Split `amountPaise` across `bills`. With `explicit`, use exactly those lines;
 * otherwise fill the oldest bill first. Whatever is left is unallocated (advance).
 */
export function planAllocation({ amountPaise, bills = [], explicit } = {}) {
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) throw new AllocationError('BAD_AMOUNT', 'Amount must be greater than 0');
  const byId = new Map(bills.map((b) => [String(b.expenseId), b]));
  const allocations = [];
  let left = amountPaise;

  if (Array.isArray(explicit) && explicit.length) {
    for (const line of explicit) {
      const bill = byId.get(String(line.expenseId));
      if (!bill) throw new AllocationError('UNKNOWN_BILL', 'A chosen bill is not open for this supplier');
      if (!Number.isInteger(line.amountPaise) || line.amountPaise <= 0) throw new AllocationError('BAD_AMOUNT', 'Each bill amount must be greater than 0');
      if (line.amountPaise > bill.duePaise) throw new AllocationError('OVER_BILL', 'A bill was given more than it still owes');
      if (line.amountPaise > left) throw new AllocationError('OVER_PAYMENT', 'Bills chosen add up to more than the payment');
      allocations.push({ expenseId: String(bill.expenseId), restaurantId: String(bill.restaurantId), amountPaise: line.amountPaise });
      left -= line.amountPaise;
    }
    return { allocations, unallocatedPaise: left };
  }

  for (const bill of [...bills].sort(byAge)) {
    if (left <= 0) break;
    if (!(bill.duePaise > 0)) continue;
    const take = Math.min(bill.duePaise, left);
    allocations.push({ expenseId: String(bill.expenseId), restaurantId: String(bill.restaurantId), amountPaise: take });
    left -= take;
  }
  return { allocations, unallocatedPaise: left };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/supplierCredit/pure.test.js`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/supplierCredit/pure.js server/src/services/supplierCredit/pure.test.js
git commit -m "feat(supplier-credit): pure paise allocation planner

Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: Credit entries need approval; managers can approve credit

**Files:**
- Modify: `server/src/controllers/expenses.controller.js` (`createExpense` ~line 66-165; `decide` ~line 590)
- Modify: `server/src/routes/expenses.routes.js:40-44`
- Modify: `server/src/controllers/groupFinance.controller.js` (`getGroupApprovals` row mapping)
- Test: `server/src/controllers/creditApproval.test.js`

**Interfaces:**
- Consumes: `isSupplierCredit` (Task 1).
- Produces: `createExpense` sets `credit: { paidAmount: 0, status: 'unpaid' }` on a credit `type: 'expense'` when the flag is on; `approveCreditOrOwner` route guard; chain approval rows gain `isCredit: boolean`. `decide()` accepts a manager only for credit bills.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/creditApproval.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, Expense, ExpenseCategory, Supplier, ctrl;
const res = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(d) { this.body = d; return this; } });
const next = (e) => { throw e; };

describe('credit approval', () => {
  let rest, cat, sup;
  before(async () => {
    mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Expense = (await import('../models/Expense.js')).default;
    ExpenseCategory = (await import('../models/ExpenseCategory.js')).default;
    Supplier = (await import('../models/Supplier.js')).default;
    ctrl = await import('./expenses.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant, Expense, ExpenseCategory, Supplier].map((M) => M.deleteMany({})));
    rest = await Restaurant.create({ name: 'R', owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9', passwordHash: 'h' }, flags: { supplierCredit: true } });
    cat = await ExpenseCategory.create({ restaurantId: rest._id, name: 'Dairy', kind: 'expense' });
    sup = await Supplier.create({ restaurantId: rest._id, name: 'Vasundhra' });
  });
  const req = (body, role = 'manager') => ({ params: { restaurantId: String(rest._id) }, body, user: { id: String(new mongoose.Types.ObjectId()), role, name: role, restaurantId: String(rest._id) } });
  const credit = (extra = {}) => ({ type: 'expense', amount: 10, paymentMode: 'credit', category: String(cat._id), supplierId: String(sup._id), ...extra });

  it('a manager credit entry of ₹10 is pending and starts unpaid', async () => {
    const r = res(); await ctrl.createExpense(req(credit()), r, next);
    assert.equal(r.statusCode, 201);
    assert.equal(r.body.approval.status, 'pending');
    assert.deepEqual({ ...r.body.credit }, { paidAmount: 0, status: 'unpaid' });
  });

  it('an owner credit entry is approved at once', async () => {
    const r = res(); await ctrl.createExpense(req(credit(), 'owner'), r, next);
    assert.equal(r.body.approval.status, 'approved');
  });

  it('credit without a supplier is refused when the flag is on', async () => {
    const r = res(); await ctrl.createExpense(req(credit({ supplierId: undefined })), r, next);
    assert.equal(r.statusCode, 400);
    assert.match(r.body.error, /supplier/i);
  });

  it('flag off: credit follows the old threshold rule and needs no supplier', async () => {
    await Restaurant.updateOne({ _id: rest._id }, { $set: { 'flags.supplierCredit': false } });
    const r = res(); await ctrl.createExpense(req(credit({ supplierId: undefined })), r, next);
    assert.equal(r.statusCode, 201);
    assert.equal(r.body.approval.status, 'approved'); // 10 < 2000
    assert.equal(r.body.credit, undefined);
  });

  it('a non-credit cash expense keeps the threshold rule', async () => {
    const r = res(); await ctrl.createExpense(req({ type: 'expense', amount: 10, paymentMode: 'cash', category: String(cat._id) }), r, next);
    assert.equal(r.body.approval.status, 'approved');
  });

  it('a manager can approve a credit bill but not a non-credit one', async () => {
    const c = await Expense.create({ restaurantId: rest._id, type: 'expense', amount: 10, paymentMode: 'credit', approval: { status: 'pending' } });
    const n = await Expense.create({ restaurantId: rest._id, type: 'expense', amount: 5000, paymentMode: 'cash', approval: { status: 'pending' } });
    const a = res(); await ctrl.approveExpense({ ...req({}), params: { restaurantId: String(rest._id), id: String(c._id) } }, a, next);
    assert.equal(a.statusCode, 200);
    const b = res(); await ctrl.approveExpense({ ...req({}), params: { restaurantId: String(rest._id), id: String(n._id) } }, b, next);
    assert.equal(b.statusCode, 403);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/creditApproval.test.js`
Expected: FAIL — pending/credit/supplier assertions fail; manager approve of non-credit returns 200.

- [ ] **Step 3: Implement**

In `expenses.controller.js` add the import:

```js
import { isSupplierCredit } from '../services/supplierCredit/flag.js';
```

In `createExpense`, right after the `supplierId` ObjectId validation block, add:

```js
    // Supplier credit (flags.supplierCredit): a credit purchase must name its supplier
    // (dues belong to someone), and any non-owner credit entry waits for approval.
    const isCreditBill = type === 'expense' && paymentMode === 'credit';
    const creditOn = isCreditBill ? await isSupplierCredit(restaurantId) : false;
    if (creditOn && !b.supplierId) {
      return res.status(400).json({ error: 'Pick the supplier for a credit purchase' });
    }
```

Replace the approval block (`// M2: owner-entered = auto-approved ...` through its closing `}`) with:

```js
    // M2: owner-entered = auto-approved; a non-owner entry >= the restaurant threshold needs approval.
    // Supplier credit: a non-owner CREDIT entry needs approval at any amount.
    const role = req.user?.role || '';
    let approval = { status: 'approved', by: toObjectIdOrNull(req.user?.id), byName: recorderName, at: now, note: '' };
    if (role !== 'owner') {
      let needsApproval = creditOn;
      if (!needsApproval) {
        const rest = await Restaurant.findById(restaurantId).select('settings.expenses.approvalThreshold').lean();
        const threshold = rest?.settings?.expenses?.approvalThreshold ?? 2000;
        needsApproval = amount >= threshold;
      }
      if (needsApproval) approval = { status: 'pending', by: null, byName: '', at: null, note: '' };
    }
```

In the `doc` object, after `...(inventoryItems ? { inventoryItems } : {}),` add:

```js
      ...(creditOn ? { credit: { paidAmount: 0, status: 'unpaid' } } : {}),
```

Replace `decide` with:

```js
async function decide(req, res, next, status) {
  try {
    const restaurantId = assertAccess(req);
    // Owner decides anything; a manager decides CREDIT bills only (supplier credit).
    const role = req.user?.role || '';
    if (role !== 'owner') {
      const target = await Expense.findOne({ _id: req.params.id, restaurantId }).select('paymentMode type').lean();
      const isCreditBill = target?.paymentMode === 'credit' && target?.type === 'expense';
      if (!(role === 'manager' && isCreditBill)) return res.status(403).json({ error: 'Only the owner can decide this entry' });
    }
    const updated = await Expense.findOneAndUpdate(
      { _id: req.params.id, restaurantId, 'approval.status': 'pending', 'voided.isVoided': { $ne: true } },
      { $set: { approval: { status, by: toObjectIdOrNull(req.user?.id), byName: req.user?.name || req.user?.email || '', at: new Date(), note: String(req.body?.note || '').slice(0, 500) } } },
      { new: true, lean: true }
    );
    if (!updated) return res.status(404).json({ error: 'No pending expense found' });
    if (status === 'approved' && updated.type === 'expense') {
      markAutoSatisfied(restaurantId, 'expense_recorded');
    }
    res.json(updated);
  } catch (err) { next(err); }
}
```

(Keep the existing long comment about `markAutoSatisfied` above the `if (status === 'approved' ...)` line.)

In `expenses.routes.js` change lines 40, 43, 44 to:

```js
router.get('/:restaurantId/expenses/pending', requireOwnerOrManager, listPending);
router.post('/:restaurantId/expenses/:id/approve', requireOwnerOrManager, validateObjectId('id'), approveExpense);
router.post('/:restaurantId/expenses/:id/reject', requireOwnerOrManager, validateObjectId('id'), rejectExpense);
```

In `listPending`, after `assertAccess`, scope managers to credit bills:

```js
    const managerOnlyCredit = req.user?.role !== 'owner' ? { paymentMode: 'credit', type: 'expense' } : {};
    const rows = await Expense.find({ restaurantId, 'approval.status': 'pending', 'voided.isVoided': { $ne: true }, ...managerOnlyCredit })
```

In `groupFinance.controller.js` `getGroupApprovals` row mapping, add after `type: e.type,`:

```js
        isCredit: e.type === 'expense' && e.paymentMode === 'credit',
```

- [ ] **Step 4: Run tests**

Run: `cd server && node --test src/controllers/creditApproval.test.js src/controllers/expenses.controller.test.js`
Expected: PASS. If an existing test asserted owner-only on the routes file, update it to `requireOwnerOrManager` and say so in the commit.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/expenses.controller.js server/src/routes/expenses.routes.js server/src/controllers/groupFinance.controller.js server/src/controllers/creditApproval.test.js
git commit -m "feat(supplier-credit): credit entries always need approval; managers approve credit

Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: The supplier-credit service (payments, advance, dues, statement)

**Files:**
- Create: `server/src/services/supplierCredit/supplierCredit.service.js`
- Test: `server/src/services/supplierCredit/supplierCredit.service.test.js`

**Interfaces:**
- Consumes: `planAllocation`, `toPaise`, `toRupees`, `billStatus`, `AllocationError` (Task 2); models (Task 1); `ShiftReport` model.
- Produces (all throw `ServiceError` with `.status` 400/404/409 and `.message` user-facing):
  - `class ServiceError extends Error { status }`
  - `openBills({ restaurantIds: string[], supplierIds: string[] }) → Promise<Bill[]>`; `Bill = { expenseId, restaurantId, supplierId, amount, paidAmount, duePaise, occurredAt, pending: boolean }` — credit `type:'expense'`, not voided, `approval.status !== 'rejected'`, due > 0.
  - `previewPayment(input) → Promise<{ allocations: [{expenseId, restaurantId, amount}], unallocated }>` (rupees)
  - `createPayment(input) → Promise<SupplierPaymentDoc>`
  - `input = { scope: { restaurantId } | { groupId, chainSupplierId }, supplierId?, amount, paidAt, mode, cashSource?, allocations?: [{expenseId, amount}], note?, receiptUrl?, recordedBy: { userId, name, role, via } }`
  - `voidPayment({ paymentId, scope, actor: { userId, name }, reason }) → Promise<doc>`
  - `applyAdvance({ paymentId, scope }) → Promise<doc>`
  - `releaseBill(expenseId) → Promise<void>`; `trimBill(expenseId, newAmountRupees) → Promise<void>`; `recomputeBills(expenseIds) → Promise<void>`
  - `supplierDues({ restaurantIds }) → Promise<[{ restaurantId, supplierId, due, oldestUnpaidAt, advance, pendingCount, billCount }]>` (rupees; `supplierId` null bucket = "No supplier")
  - `supplierStatement({ restaurantIds, supplierIds, from?: Date, to?: Date }) → Promise<{ opening, rows: [{ kind: 'bill'|'payment', id, at, restaurantId, amount, status?, pending?, mode?, balance }], closing, advance }>`
  - `resolveChainScope({ groupId, chainSupplierId }) → Promise<{ restaurantIds, supplierIds }>`

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/supplierCredit/supplierCredit.service.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Expense, SupplierPayment, ChainSupplier, ShiftReport, svc;
const oid = () => new mongoose.Types.ObjectId();

describe('supplierCredit.service', () => {
  const R1 = oid(); const R2 = oid(); const S1 = oid(); const S2 = oid(); const G = oid();
  const actor = { userId: oid(), name: 'Mgr', role: 'manager', via: 'outlet' };
  before(async () => {
    mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri());
    Expense = (await import('../../models/Expense.js')).default;
    SupplierPayment = (await import('../../models/SupplierPayment.js')).default;
    ChainSupplier = (await import('../../models/ChainSupplier.js')).default;
    ShiftReport = (await import('../../models/ShiftReport.js')).default;
    svc = await import('./supplierCredit.service.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => { await Promise.all([Expense, SupplierPayment, ChainSupplier, ShiftReport].map((M) => M.deleteMany({}))); });

  const bill = (restaurantId, supplierId, amount, day, extra = {}) => Expense.create({
    restaurantId, supplierId, type: 'expense', paymentMode: 'credit', amount,
    occurredAt: new Date(`2026-09-${String(day).padStart(2, '0')}T06:00:00Z`),
    credit: { paidAmount: 0, status: 'unpaid' }, ...extra,
  });
  const outlet = (amount, extra = {}) => ({ scope: { restaurantId: String(R1) }, supplierId: String(S1), amount, paidAt: new Date('2026-09-20T06:00:00Z'), mode: 'upi', recordedBy: actor, ...extra });
  const state = async (id) => (await Expense.findById(id).lean()).credit;

  it('lump sum pays oldest first and sets statuses', async () => {
    const a = await bill(R1, S1, 500, 1); const b = await bill(R1, S1, 300, 2);
    await svc.createPayment(outlet(600));
    assert.deepEqual(await state(a._id), { paidAmount: 500, status: 'paid' });
    assert.deepEqual(await state(b._id), { paidAmount: 100, status: 'part_paid' });
  });

  it('overpayment becomes advance; apply advance later pays a new bill', async () => {
    await bill(R1, S1, 100, 1);
    const p = await svc.createPayment(outlet(250));
    assert.equal(p.unallocated, 150);
    const c = await bill(R1, S1, 120, 5);
    const after2 = await svc.applyAdvance({ paymentId: String(p._id), scope: { restaurantId: String(R1) } });
    assert.equal(after2.unallocated, 30);
    assert.deepEqual(await state(c._id), { paidAmount: 120, status: 'paid' });
  });

  it('explicit bills; rejected and voided bills are not open', async () => {
    const a = await bill(R1, S1, 500, 1); const b = await bill(R1, S1, 300, 2);
    await bill(R1, S1, 999, 3, { approval: { status: 'rejected' } });
    await bill(R1, S1, 999, 4, { voided: { isVoided: true } });
    const open = await svc.openBills({ restaurantIds: [String(R1)], supplierIds: [String(S1)] });
    assert.equal(open.length, 2);
    await svc.createPayment(outlet(300, { allocations: [{ expenseId: String(b._id), amount: 300 }] }));
    assert.equal((await state(a._id)).status, 'unpaid');
    assert.equal((await state(b._id)).status, 'paid');
  });

  it('an outlet payment cannot touch another outlet or supplier', async () => {
    const other = await bill(R2, S1, 100, 1);
    await assert.rejects(svc.createPayment(outlet(100, { allocations: [{ expenseId: String(other._id), amount: 100 }] })), (e) => e.status === 400);
  });

  it('void puts the money back on the bills', async () => {
    const a = await bill(R1, S1, 500, 1);
    const p = await svc.createPayment(outlet(500));
    await svc.voidPayment({ paymentId: String(p._id), scope: { restaurantId: String(R1) }, actor, reason: 'wrong' });
    assert.deepEqual(await state(a._id), { paidAmount: 0, status: 'unpaid' });
    await assert.rejects(svc.voidPayment({ paymentId: String(p._id), scope: { restaurantId: String(R1) }, actor, reason: 'again' }), (e) => e.status === 404);
  });

  it('race: two payments for the same last rupees — one wins, never overpaid', async () => {
    const a = await bill(R1, S1, 100, 1);
    const explicit = (amt) => outlet(amt, { allocations: [{ expenseId: String(a._id), amount: amt }] });
    const results = await Promise.allSettled([svc.createPayment(explicit(100)), svc.createPayment(explicit(100))]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(results.find((r) => r.status === 'rejected').reason.status, 409);
    assert.equal((await state(a._id)).paidAmount, 100);
    assert.equal(await SupplierPayment.countDocuments({}), 1);
  });

  it('a back-dated cash-from-drawer payment into a closed day is refused', async () => {
    await bill(R1, S1, 100, 1);
    await ShiftReport.create({ restaurantId: R1, status: 'closed', openedAt: new Date('2026-09-10T00:00:00Z'), closedAt: new Date('2026-09-10T22:00:00Z'), shiftDate: new Date('2026-09-10T00:00:00Z') });
    await assert.rejects(svc.createPayment(outlet(100, { mode: 'cash', paidAt: new Date('2026-09-10T12:00:00Z') })), (e) => e.status === 409 && /drawer is closed/i.test(e.message));
    const ok = await svc.createPayment(outlet(100, { mode: 'cash', cashSource: 'reserve', paidAt: new Date('2026-09-10T12:00:00Z') }));
    assert.equal(ok.cashSource, 'reserve');
  });

  it('release and trim a bill move its money to advance', async () => {
    const a = await bill(R1, S1, 500, 1);
    const p = await svc.createPayment(outlet(500));
    await svc.trimBill(String(a._id), 300);
    assert.equal((await SupplierPayment.findById(p._id).lean()).unallocated, 200);
    await svc.releaseBill(String(a._id));
    const fresh = await SupplierPayment.findById(p._id).lean();
    assert.equal(fresh.unallocated, 500);
    assert.equal(fresh.allocations.length, 0);
  });

  it('head-office payment across linked outlets', async () => {
    const a = await bill(R1, S1, 100, 1); const b = await bill(R2, S2, 100, 2);
    const cs = await ChainSupplier.create({ groupId: G, name: 'Hyperpure', links: [{ restaurantId: R1, supplierId: S1 }, { restaurantId: R2, supplierId: S2 }] });
    await svc.createPayment({ scope: { groupId: String(G), chainSupplierId: String(cs._id) }, amount: 200, paidAt: new Date(), mode: 'bank', recordedBy: { ...actor, via: 'chain' } });
    assert.equal((await state(a._id)).status, 'paid');
    assert.equal((await state(b._id)).status, 'paid');
  });

  it('dues and statement', async () => {
    await bill(R1, S1, 500, 1); await bill(R1, S1, 300, 2, { approval: { status: 'pending' } });
    await svc.createPayment(outlet(600));
    const dues = await svc.supplierDues({ restaurantIds: [String(R1)] });
    const row = dues.find((d) => d.supplierId === String(S1));
    assert.equal(row.due, 200); assert.equal(row.pendingCount, 1); assert.equal(row.advance, 0);
    const st = await svc.supplierStatement({ restaurantIds: [String(R1)], supplierIds: [String(S1)] });
    assert.deepEqual(st.rows.map((r) => [r.kind, r.balance]), [['bill', 500], ['bill', 800], ['payment', 200]]);
    assert.equal(st.closing, 200);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/supplierCredit/supplierCredit.service.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

```js
// server/src/services/supplierCredit/supplierCredit.service.js
import mongoose from 'mongoose';
import Expense from '../../models/Expense.js';
import SupplierPayment from '../../models/SupplierPayment.js';
import ChainSupplier from '../../models/ChainSupplier.js';
import ShiftReport from '../../models/ShiftReport.js';
import { planAllocation, toPaise, toRupees, billStatus, AllocationError } from './pure.js';

/**
 * The ONLY writer of SupplierPayment and of Expense.credit. A credit bill is an
 * Expense { type:'expense', paymentMode:'credit' }. Spec:
 * docs/superpowers/specs/2026-10-07-supplier-credit-and-purchase-ledger-design.md
 */
export class ServiceError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const oid = (v) => new mongoose.Types.ObjectId(String(v));
const MODES = ['cash', 'upi', 'bank', 'card'];
const OPEN_BILL = { type: 'expense', paymentMode: 'credit', 'voided.isVoided': { $ne: true }, 'approval.status': { $ne: 'rejected' } };

export async function resolveChainScope({ groupId, chainSupplierId }) {
  const cs = await ChainSupplier.findOne({ _id: chainSupplierId, groupId, isActive: true }).lean();
  if (!cs) throw new ServiceError(404, 'Supplier not found');
  return { restaurantIds: cs.links.map((l) => String(l.restaurantId)), supplierIds: cs.links.map((l) => String(l.supplierId)), pairs: cs.links };
}

export async function openBills({ restaurantIds, supplierIds, pairs }) {
  const match = { ...OPEN_BILL, restaurantId: { $in: restaurantIds.map(oid) }, supplierId: { $in: supplierIds.map(oid) } };
  const rows = await Expense.find(match).select('restaurantId supplierId amount occurredAt credit approval').lean();
  const allowed = pairs ? new Set(pairs.map((p) => `${p.restaurantId}|${p.supplierId}`)) : null;
  return rows
    .filter((e) => !allowed || allowed.has(`${e.restaurantId}|${e.supplierId}`))
    .map((e) => {
      const paid = e.credit?.paidAmount || 0;
      return {
        expenseId: String(e._id), restaurantId: String(e.restaurantId), supplierId: String(e.supplierId),
        amount: e.amount, paidAmount: paid, duePaise: Math.max(0, toPaise(e.amount) - toPaise(paid)),
        occurredAt: e.occurredAt, pending: e.approval?.status === 'pending',
      };
    })
    .filter((b) => b.duePaise > 0);
}

async function scopeBills(input) {
  if (input.scope?.restaurantId) {
    if (!input.supplierId) throw new ServiceError(400, 'Pick the supplier');
    return openBills({ restaurantIds: [String(input.scope.restaurantId)], supplierIds: [String(input.supplierId)] });
  }
  if (input.scope?.groupId && input.scope?.chainSupplierId) {
    const s = await resolveChainScope(input.scope);
    return openBills(s);
  }
  throw new ServiceError(400, 'Payment needs an outlet or a chain supplier');
}

function validate(input) {
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) throw new ServiceError(400, 'Amount must be greater than 0');
  if (amount > 10_000_000) throw new ServiceError(400, 'Amount is too large');
  if (!MODES.includes(input.mode)) throw new ServiceError(400, 'Pick how it was paid');
  const paidAt = input.paidAt ? new Date(input.paidAt) : new Date();
  if (Number.isNaN(paidAt.getTime())) throw new ServiceError(400, 'Invalid payment date');
  if (paidAt.getTime() > Date.now() + 5 * 60 * 1000) throw new ServiceError(400, 'Payment date cannot be in the future');
  return { amount, paidAt };
}

function plan(input, bills, amount) {
  try {
    const explicit = Array.isArray(input.allocations) && input.allocations.length
      ? input.allocations.map((a) => ({ expenseId: String(a.expenseId), amountPaise: toPaise(a.amount) }))
      : undefined;
    return planAllocation({ amountPaise: toPaise(amount), bills, explicit });
  } catch (e) {
    if (e instanceof AllocationError) throw new ServiceError(400, e.message);
    throw e;
  }
}

export async function previewPayment(input) {
  const { amount } = validate(input);
  const bills = await scopeBills(input);
  const p = plan(input, bills, amount);
  return {
    allocations: p.allocations.map((a) => ({ expenseId: a.expenseId, restaurantId: a.restaurantId, amount: toRupees(a.amountPaise) })),
    unallocated: toRupees(p.unallocatedPaise),
    bills: bills.map((b) => ({ ...b, due: toRupees(b.duePaise) })),
  };
}

async function refuseClosedDrawer(restaurantId, paidAt) {
  const closed = await ShiftReport.exists({
    restaurantId: oid(restaurantId), status: 'closed', closedAt: { $gte: paidAt },
    $or: [{ windowFrom: { $lte: paidAt } }, { windowFrom: null, openedAt: { $lte: paidAt } }, { windowFrom: { $exists: false }, openedAt: { $lte: paidAt } }],
  });
  if (closed) throw new ServiceError(409, "That day's drawer is closed — record it as Cash from reserve, UPI or bank");
}

/** Conditionally add `amountRupees` to one bill's paidAmount; false if it would overpay. */
async function bump(expenseId, amountRupees) {
  const r = await Expense.updateOne(
    {
      _id: oid(expenseId), ...OPEN_BILL,
      $expr: { $lte: [{ $add: [{ $ifNull: ['$credit.paidAmount', 0] }, amountRupees] }, { $add: ['$amount', 0.004] }] },
    },
    { $inc: { 'credit.paidAmount': amountRupees } },
  );
  return r.modifiedCount === 1;
}

async function setStatuses(expenseIds) {
  const rows = await Expense.find({ _id: { $in: expenseIds.map(oid) } }).select('amount credit').lean();
  await Promise.all(rows.map((e) => {
    const paid = toRupees(toPaise(e.credit?.paidAmount || 0));
    return Expense.updateOne({ _id: e._id }, { $set: { 'credit.paidAmount': paid, 'credit.status': billStatus(e.amount, paid) } });
  }));
}

/** Authoritative: rebuild paidAmount/status of these bills from live payment allocations. */
export async function recomputeBills(expenseIds) {
  const ids = [...new Set(expenseIds.map(String))];
  if (!ids.length) return;
  const agg = await SupplierPayment.aggregate([
    { $match: { 'voided.isVoided': { $ne: true }, 'allocations.expenseId': { $in: ids.map(oid) } } },
    { $unwind: '$allocations' },
    { $match: { 'allocations.expenseId': { $in: ids.map(oid) } } },
    { $group: { _id: '$allocations.expenseId', paid: { $sum: '$allocations.amount' } } },
  ]);
  const paidById = new Map(agg.map((a) => [String(a._id), a.paid]));
  const bills = await Expense.find({ _id: { $in: ids.map(oid) } }).select('amount').lean();
  await Promise.all(bills.map((e) => {
    const paid = toRupees(toPaise(paidById.get(String(e._id)) || 0));
    return Expense.updateOne({ _id: e._id }, { $set: { 'credit.paidAmount': paid, 'credit.status': billStatus(e.amount, paid) } });
  }));
}

export async function createPayment(input) {
  const { amount, paidAt } = validate(input);
  const isOutlet = !!input.scope?.restaurantId;
  const cashSource = input.mode === 'cash' && input.cashSource === 'reserve' ? 'reserve' : 'drawer';
  if (isOutlet && input.mode === 'cash' && cashSource === 'drawer') await refuseClosedDrawer(input.scope.restaurantId, paidAt);

  const bills = await scopeBills(input);
  const p = plan(input, bills, amount);

  const done = [];
  for (const a of p.allocations) {
    const ok = await bump(a.expenseId, toRupees(a.amountPaise));
    if (!ok) {
      await Promise.all(done.map((d) => Expense.updateOne({ _id: oid(d.expenseId) }, { $inc: { 'credit.paidAmount': -toRupees(d.amountPaise) } })));
      await setStatuses(done.map((d) => d.expenseId));
      throw new ServiceError(409, 'A bill changed while you were paying — please check and try again');
    }
    done.push(a);
  }

  let doc;
  try {
    doc = await SupplierPayment.create({
      ...(isOutlet
        ? { restaurantId: oid(input.scope.restaurantId), supplierId: oid(input.supplierId) }
        : { groupId: oid(input.scope.groupId), chainSupplierId: oid(input.scope.chainSupplierId) }),
      amount, paidAt, mode: input.mode, cashSource,
      allocations: p.allocations.map((a) => ({ restaurantId: oid(a.restaurantId), expenseId: oid(a.expenseId), amount: toRupees(a.amountPaise) })),
      unallocated: toRupees(p.unallocatedPaise),
      note: String(input.note || '').slice(0, 500), receiptUrl: String(input.receiptUrl || ''),
      recordedBy: input.recordedBy || {},
    });
  } catch (err) {
    await Promise.all(done.map((d) => Expense.updateOne({ _id: oid(d.expenseId) }, { $inc: { 'credit.paidAmount': -toRupees(d.amountPaise) } })));
    await setStatuses(done.map((d) => d.expenseId));
    throw err;
  }
  await setStatuses(done.map((d) => d.expenseId));
  return doc.toObject();
}

function scopeFilter(scope) {
  if (scope?.restaurantId) return { restaurantId: oid(scope.restaurantId) };
  if (scope?.groupId) return { groupId: oid(scope.groupId) };
  throw new ServiceError(400, 'Missing scope');
}

export async function voidPayment({ paymentId, scope, actor, reason }) {
  const doc = await SupplierPayment.findOneAndUpdate(
    { _id: oid(paymentId), ...scopeFilter(scope), 'voided.isVoided': { $ne: true } },
    { $set: { voided: { isVoided: true, by: actor?.userId || null, byName: actor?.name || '', at: new Date(), reason: String(reason || '').slice(0, 500) } } },
    { new: true },
  ).lean();
  if (!doc) throw new ServiceError(404, 'Payment not found or already voided');
  await recomputeBills(doc.allocations.map((a) => a.expenseId));
  return doc;
}

export async function applyAdvance({ paymentId, scope }) {
  const pay = await SupplierPayment.findOne({ _id: oid(paymentId), ...scopeFilter(scope), 'voided.isVoided': { $ne: true } }).lean();
  if (!pay) throw new ServiceError(404, 'Payment not found');
  if (!(pay.unallocated > 0)) throw new ServiceError(400, 'Nothing left to apply');
  const input = pay.restaurantId
    ? { scope: { restaurantId: String(pay.restaurantId) }, supplierId: String(pay.supplierId) }
    : { scope: { groupId: String(pay.groupId), chainSupplierId: String(pay.chainSupplierId) } };
  const bills = await scopeBills(input);
  const p = planAllocation({ amountPaise: toPaise(pay.unallocated), bills });
  const done = [];
  for (const a of p.allocations) {
    if (!(await bump(a.expenseId, toRupees(a.amountPaise)))) break;
    done.push(a);
  }
  const used = done.reduce((s, a) => s + a.amountPaise, 0);
  const updated = await SupplierPayment.findOneAndUpdate(
    { _id: pay._id, unallocated: pay.unallocated },
    {
      $push: { allocations: { $each: done.map((a) => ({ restaurantId: oid(a.restaurantId), expenseId: oid(a.expenseId), amount: toRupees(a.amountPaise) })) } },
      $set: { unallocated: toRupees(toPaise(pay.unallocated) - used) },
    },
    { new: true },
  ).lean();
  if (!updated) {
    await Promise.all(done.map((d) => Expense.updateOne({ _id: oid(d.expenseId) }, { $inc: { 'credit.paidAmount': -toRupees(d.amountPaise) } })));
    await setStatuses(done.map((d) => d.expenseId));
    throw new ServiceError(409, 'This payment changed — please try again');
  }
  await setStatuses(done.map((d) => d.expenseId));
  return updated;
}

/** Bill voided / rejected / no longer credit: every allocation to it becomes advance. */
export async function releaseBill(expenseId) {
  const id = oid(expenseId);
  const pays = await SupplierPayment.find({ 'voided.isVoided': { $ne: true }, 'allocations.expenseId': id }).lean();
  for (const p of pays) {
    const freed = p.allocations.filter((a) => String(a.expenseId) === String(id)).reduce((s, a) => s + toPaise(a.amount), 0);
    await SupplierPayment.updateOne(
      { _id: p._id },
      { $pull: { allocations: { expenseId: id } }, $set: { unallocated: toRupees(toPaise(p.unallocated) + freed) } },
    );
  }
  await recomputeBills([String(id)]);
}

/** Bill amount edited down: release the excess, newest payment first. */
export async function trimBill(expenseId, newAmountRupees) {
  const id = oid(expenseId);
  const pays = await SupplierPayment.find({ 'voided.isVoided': { $ne: true }, 'allocations.expenseId': id }).sort({ paidAt: -1, _id: -1 }).lean();
  let paid = pays.reduce((s, p) => s + p.allocations.filter((a) => String(a.expenseId) === String(id)).reduce((t, a) => t + toPaise(a.amount), 0), 0);
  let excess = paid - toPaise(newAmountRupees);
  for (const p of pays) {
    if (excess <= 0) break;
    const allocs = p.allocations.map((a) => ({ ...a }));
    let freed = 0;
    for (const a of allocs) {
      if (excess <= 0 || String(a.expenseId) !== String(id)) continue;
      const cut = Math.min(toPaise(a.amount), excess);
      a.amount = toRupees(toPaise(a.amount) - cut);
      freed += cut; excess -= cut;
    }
    await SupplierPayment.updateOne({ _id: p._id }, {
      $set: { allocations: allocs.filter((a) => a.amount > 0), unallocated: toRupees(toPaise(p.unallocated) + freed) },
    });
  }
  await recomputeBills([String(id)]);
}

export async function supplierDues({ restaurantIds }) {
  const rids = restaurantIds.map(oid);
  const bills = await Expense.aggregate([
    { $match: { ...OPEN_BILL, restaurantId: { $in: rids } } },
    { $project: { restaurantId: 1, supplierId: 1, occurredAt: 1, pending: { $eq: ['$approval.status', 'pending'] },
      due: { $subtract: ['$amount', { $ifNull: ['$credit.paidAmount', 0] }] } } },
    { $match: { due: { $gt: 0.004 } } },
    { $group: { _id: { r: '$restaurantId', s: '$supplierId' }, due: { $sum: '$due' }, oldest: { $min: '$occurredAt' }, billCount: { $sum: 1 }, pendingCount: { $sum: { $cond: ['$pending', 1, 0] } } } },
  ]);
  const adv = await SupplierPayment.aggregate([
    { $match: { restaurantId: { $in: rids }, 'voided.isVoided': { $ne: true }, unallocated: { $gt: 0 } } },
    { $group: { _id: { r: '$restaurantId', s: '$supplierId' }, advance: { $sum: '$unallocated' } } },
  ]);
  const key = (r, s) => `${r}|${s ?? ''}`;
  const out = new Map();
  for (const b of bills) {
    out.set(key(b._id.r, b._id.s), { restaurantId: String(b._id.r), supplierId: b._id.s ? String(b._id.s) : null, due: toRupees(toPaise(b.due)), oldestUnpaidAt: b.oldest, advance: 0, pendingCount: b.pendingCount, billCount: b.billCount });
  }
  for (const a of adv) {
    const k = key(a._id.r, a._id.s);
    const row = out.get(k) || { restaurantId: String(a._id.r), supplierId: a._id.s ? String(a._id.s) : null, due: 0, oldestUnpaidAt: null, advance: 0, pendingCount: 0, billCount: 0 };
    row.advance = toRupees(toPaise(a.advance));
    out.set(k, row);
  }
  return [...out.values()].sort((x, y) => y.due - x.due);
}

export async function supplierStatement({ restaurantIds, supplierIds, from, to, chainSupplierId }) {
  const rids = restaurantIds.map(oid); const sids = supplierIds.map(oid);
  const billMatch = { type: 'expense', paymentMode: 'credit', 'voided.isVoided': { $ne: true }, 'approval.status': { $ne: 'rejected' }, restaurantId: { $in: rids }, supplierId: { $in: sids } };
  const payMatch = { 'voided.isVoided': { $ne: true }, $or: [{ restaurantId: { $in: rids }, supplierId: { $in: sids } }, ...(chainSupplierId ? [{ chainSupplierId: oid(chainSupplierId) }] : [])] };
  const [bills, pays] = await Promise.all([
    Expense.find(billMatch).select('restaurantId amount occurredAt credit approval paidTo').lean(),
    SupplierPayment.find(payMatch).select('restaurantId groupId amount paidAt mode unallocated note').lean(),
  ]);
  const events = [
    ...bills.map((b) => ({ kind: 'bill', id: String(b._id), at: b.occurredAt, restaurantId: String(b.restaurantId), amount: b.amount, status: b.credit?.status || 'unpaid', pending: b.approval?.status === 'pending' })),
    ...pays.map((p) => ({ kind: 'payment', id: String(p._id), at: p.paidAt, restaurantId: p.restaurantId ? String(p.restaurantId) : null, amount: p.amount, mode: p.mode, note: p.note || '', headOffice: !!p.groupId })),
  ].sort((a, b) => new Date(a.at) - new Date(b.at) || (a.kind === 'bill' ? -1 : 1));
  let bal = 0; let opening = 0; const rows = [];
  for (const e of events) {
    bal += e.kind === 'bill' ? toPaise(e.amount) : -toPaise(e.amount);
    if (from && new Date(e.at) < from) { opening = bal; continue; }
    if (to && new Date(e.at) >= to) continue;
    rows.push({ ...e, balance: toRupees(bal) });
  }
  const advance = toRupees(pays.reduce((s, p) => s + toPaise(p.unallocated), 0));
  return { opening: toRupees(opening), rows, closing: rows.length ? rows[rows.length - 1].balance : toRupees(opening), advance };
}
```

Note: the statement's running balance is "bills minus payments", so overpayment shows as a negative balance (the advance). `closing` is the balance after the last row in range.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/supplierCredit/supplierCredit.service.test.js`
Expected: PASS (10 tests). If the race test is flaky because both bumps land before either reads, re-check `bump`'s `$expr` filter — it is the only guard and must be in the update filter, not a prior read.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/supplierCredit/supplierCredit.service.js server/src/services/supplierCredit/supplierCredit.service.test.js
git commit -m "feat(supplier-credit): payment service — allocate, void, advance, dues, statement

Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>"
```

---

### Task 5: Bill edits, voids and rejections keep payments honest

**Files:**
- Modify: `server/src/controllers/expenses.controller.js` (`voidExpense`, `editExpense`, `decide`)
- Modify: `server/src/controllers/groupFinance.controller.js` (`actGroupApproval`)
- Test: `server/src/controllers/creditBillLifecycle.test.js`

**Interfaces:**
- Consumes: `releaseBill`, `trimBill`, `recomputeBills`, `createPayment` (Task 4).
- Produces: after any of these operations on a credit bill, its allocations are released/trimmed and `credit` recomputed. Editing a bill to `paymentMode: 'credit'` sets `credit: { paidAmount: 0, status: 'unpaid' }`; editing away from credit `$unset`s `credit` after releasing.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/creditBillLifecycle.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, Expense, SupplierPayment, ctrl, svc;
const res = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(d) { this.body = d; return this; } });
const next = (e) => { throw e; };

describe('credit bill lifecycle', () => {
  let rest; const S = new mongoose.Types.ObjectId();
  before(async () => {
    mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Expense = (await import('../models/Expense.js')).default;
    SupplierPayment = (await import('../models/SupplierPayment.js')).default;
    ctrl = await import('./expenses.controller.js');
    svc = await import('../services/supplierCredit/supplierCredit.service.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant, Expense, SupplierPayment].map((M) => M.deleteMany({})));
    rest = await Restaurant.create({ name: 'R', owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9', passwordHash: 'h' }, flags: { supplierCredit: true } });
  });
  const owner = (params, body = {}) => ({ params: { restaurantId: String(rest._id), ...params }, body, user: { id: String(new mongoose.Types.ObjectId()), role: 'owner', name: 'O', restaurantId: String(rest._id) } });
  const paidBill = async (amount = 500, pay = 500) => {
    const b = await Expense.create({ restaurantId: rest._id, supplierId: S, type: 'expense', paymentMode: 'credit', amount, credit: { paidAmount: 0, status: 'unpaid' } });
    const p = await svc.createPayment({ scope: { restaurantId: String(rest._id) }, supplierId: String(S), amount: pay, mode: 'upi', paidAt: new Date(), recordedBy: {} });
    return { b, p };
  };

  it('voiding a paid credit bill turns its payment into advance', async () => {
    const { b, p } = await paidBill();
    const r = res(); await ctrl.voidExpense(owner({ id: String(b._id) }, { reason: 'dup' }), r, next);
    assert.equal(r.statusCode, 200);
    assert.equal((await SupplierPayment.findById(p._id).lean()).unallocated, 500);
  });

  it('editing the amount below what was paid releases the excess', async () => {
    const { b, p } = await paidBill();
    const r = res(); await ctrl.editExpense(owner({ id: String(b._id) }, { amount: 300 }), r, next);
    assert.equal(r.statusCode, 200);
    assert.equal((await SupplierPayment.findById(p._id).lean()).unallocated, 200);
    assert.equal((await Expense.findById(b._id).lean()).credit.status, 'paid');
  });

  it('editing the amount up makes a paid bill part paid', async () => {
    const { b } = await paidBill();
    const r = res(); await ctrl.editExpense(owner({ id: String(b._id) }, { amount: 800 }), r, next);
    assert.equal((await Expense.findById(b._id).lean()).credit.status, 'part_paid');
  });

  it('changing a paid credit bill to cash releases its payments and drops credit', async () => {
    const { b, p } = await paidBill();
    const r = res(); await ctrl.editExpense(owner({ id: String(b._id) }, { paymentMode: 'cash' }), r, next);
    assert.equal(r.statusCode, 200);
    assert.equal((await SupplierPayment.findById(p._id).lean()).unallocated, 500);
    assert.equal((await Expense.findById(b._id).lean()).credit, undefined);
  });

  it('changing a cash bill to credit starts it unpaid', async () => {
    const b = await Expense.create({ restaurantId: rest._id, supplierId: S, type: 'expense', paymentMode: 'cash', amount: 90 });
    const r = res(); await ctrl.editExpense(owner({ id: String(b._id) }, { paymentMode: 'credit' }), r, next);
    assert.deepEqual({ ...(await Expense.findById(b._id).lean()).credit }, { paidAmount: 0, status: 'unpaid' });
  });

  it('rejecting a pending paid bill releases the payment', async () => {
    const b = await Expense.create({ restaurantId: rest._id, supplierId: S, type: 'expense', paymentMode: 'credit', amount: 100, approval: { status: 'pending' }, credit: { paidAmount: 0, status: 'unpaid' } });
    const p = await svc.createPayment({ scope: { restaurantId: String(rest._id) }, supplierId: String(S), amount: 100, mode: 'upi', paidAt: new Date(), recordedBy: {} });
    const r = res(); await ctrl.rejectExpense(owner({ id: String(b._id) }), r, next);
    assert.equal(r.statusCode, 200);
    assert.equal((await SupplierPayment.findById(p._id).lean()).unallocated, 100);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/creditBillLifecycle.test.js`
Expected: FAIL — `unallocated` stays 0, `credit` unchanged.

- [ ] **Step 3: Implement**

In `expenses.controller.js` add import:

```js
import { releaseBill, trimBill, recomputeBills } from '../services/supplierCredit/supplierCredit.service.js';
```

Add helper near `toObjectIdOrNull`:

```js
/** Keep supplier payments honest after a credit bill changes. Best-effort logged, never throws. */
async function settleCreditAfterChange(before, after) {
  try {
    const wasCredit = before?.type === 'expense' && before?.paymentMode === 'credit';
    const isCredit = after && !after.voided?.isVoided && after.approval?.status !== 'rejected'
      && after.type === 'expense' && after.paymentMode === 'credit';
    if (wasCredit && !isCredit) {
      await releaseBill(String(before._id));
      if (after && after.paymentMode !== 'credit') await Expense.updateOne({ _id: before._id }, { $unset: { credit: '' } });
      return;
    }
    if (!wasCredit && isCredit) {
      await Expense.updateOne({ _id: after._id }, { $set: { credit: { paidAmount: 0, status: 'unpaid' } } });
      return;
    }
    if (wasCredit && isCredit && Number(after.amount) !== Number(before.amount)) {
      if (Number(after.amount) < Number(before.credit?.paidAmount || 0)) await trimBill(String(after._id), Number(after.amount));
      else await recomputeBills([String(after._id)]);
    }
  } catch (err) {
    console.error('[supplierCredit] settle after bill change failed:', err.message);
  }
}
```

In `voidExpense`, change the first `findOne` projection from `{ inventoryItems: 1 }` to `{ inventoryItems: 1, type: 1, paymentMode: 1, credit: 1 }`, and just before `res.json(updated);` add:

```js
    await settleCreditAfterChange(target, updated);
```

In `editExpense`, `expense` is the before-document. Just before `res.json(updated);` add:

```js
    await settleCreditAfterChange(expense.toObject(), updated);
```

In `decide`, before `res.json(updated);` add:

```js
    if (status === 'rejected') await settleCreditAfterChange({ ...updated, approval: { status: 'pending' } }, updated);
```

In `groupFinance.controller.js` `actGroupApproval`, add the import `import { releaseBill } from '../services/supplierCredit/supplierCredit.service.js';` and after the conditional update succeeds:

```js
    if (action === 'reject' && expense.type === 'expense' && expense.paymentMode === 'credit') {
      try { await releaseBill(String(expense._id)); } catch (e) { console.error('[supplierCredit] release on chain reject failed:', e.message); }
    }
```

- [ ] **Step 4: Run tests**

Run: `cd server && node --test src/controllers/creditBillLifecycle.test.js src/controllers/editExpense.test.js src/controllers/expenses.v2stock.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/expenses.controller.js server/src/controllers/groupFinance.controller.js server/src/controllers/creditBillLifecycle.test.js
git commit -m "feat(supplier-credit): void, reject and edit of a credit bill release its payments

Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>"
```

---

### Task 6: Outlet routes

**Files:**
- Create: `server/src/controllers/supplierCredit.controller.js`
- Modify: `server/src/routes/expenses.routes.js`
- Modify: `server/src/config/modules.js` (cash module `actions`)
- Test: `server/src/controllers/supplierCredit.controller.test.js`

**Interfaces:**
- Consumes: service (Task 4), `requireSupplierCredit` (Task 1).
- Produces routes (all `requireExpenseAccess` + `requireSupplierCredit` unless stated):
  - `GET  /:rid/expenses/suppliers/dues` → `{ suppliers: [{ ...dueRow, name }] }`
  - `GET  /:rid/expenses/suppliers/:supplierId/statement?from&to` (`from`/`to` = `YYYY-MM-DD`, business-day boundaries) → statement
  - `POST /:rid/expenses/supplier-payments/preview` → preview
  - `POST /:rid/expenses/supplier-payments` → 201 payment
  - `GET  /:rid/expenses/supplier-payments?from&to` → `{ payments }` (for the ledger)
  - `POST /:rid/expenses/supplier-payments/:id/void` (`requireOwnerOrManager`)
  - `POST /:rid/expenses/supplier-payments/:id/apply-advance`
  - Error mapping: `ServiceError` → its status + `{ error }`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/supplierCredit.controller.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, Expense, Supplier, ctrl;
const res = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(d) { this.body = d; return this; } });
const next = (e) => { throw e; };

describe('supplierCredit.controller', () => {
  let rest, sup;
  before(async () => {
    mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Expense = (await import('../models/Expense.js')).default;
    Supplier = (await import('../models/Supplier.js')).default;
    ctrl = await import('./supplierCredit.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant, Expense, Supplier].map((M) => M.deleteMany({})));
    rest = await Restaurant.create({ name: 'R', owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9', passwordHash: 'h' }, flags: { supplierCredit: true }, settings: { timezone: 'Asia/Kolkata' } });
    sup = await Supplier.create({ restaurantId: rest._id, name: 'Vasundhra' });
    await Expense.create({ restaurantId: rest._id, supplierId: sup._id, type: 'expense', paymentMode: 'credit', amount: 400, credit: { paidAmount: 0, status: 'unpaid' } });
  });
  const req = (extra = {}) => ({ params: { restaurantId: String(rest._id), ...(extra.params || {}) }, query: extra.query || {}, body: extra.body || {}, user: { id: String(new mongoose.Types.ObjectId()), role: 'cashier', name: 'Cash', restaurantId: String(rest._id) } });

  it('dues carry the supplier name', async () => {
    const r = res(); await ctrl.getDues(req(), r, next);
    assert.equal(r.body.suppliers[0].name, 'Vasundhra');
    assert.equal(r.body.suppliers[0].due, 400);
  });

  it('pay → 201, then statement shows it', async () => {
    const r = res(); await ctrl.createPaymentHandler(req({ body: { supplierId: String(sup._id), amount: 150, mode: 'upi' } }), r, next);
    assert.equal(r.statusCode, 201);
    assert.equal(r.body.recordedBy.via, 'outlet');
    const s = res(); await ctrl.getStatement(req({ params: { supplierId: String(sup._id) } }), s, next);
    assert.equal(s.body.closing, 250);
  });

  it('service errors map to status + message', async () => {
    const r = res(); await ctrl.createPaymentHandler(req({ body: { supplierId: String(sup._id), amount: -1, mode: 'upi' } }), r, next);
    assert.equal(r.statusCode, 400);
    assert.match(r.body.error, /amount/i);
  });

  it('another outlet cannot read this outlet', async () => {
    const q = req(); q.user.restaurantId = String(new mongoose.Types.ObjectId());
    let err; await ctrl.getDues(q, res(), (e) => { err = e; });
    assert.equal(err.status, 403);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/supplierCredit.controller.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

```js
// server/src/controllers/supplierCredit.controller.js
import mongoose from 'mongoose';
import Supplier from '../models/Supplier.js';
import Restaurant from '../models/Restaurant.js';
import SupplierPayment from '../models/SupplierPayment.js';
import { dateRangeInTZ } from '../utils/dateRange.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';
import {
  ServiceError, supplierDues, supplierStatement, previewPayment, createPayment, voidPayment, applyAdvance,
} from '../services/supplierCredit/supplierCredit.service.js';

function assertAccess(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user?.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden'); err.status = 403; throw err;
  }
  return restaurantId;
}
const fail = (res, next, err) => (err instanceof ServiceError ? res.status(err.status).json({ error: err.message }) : next(err));
const actor = (req) => ({ userId: req.user?.id && mongoose.Types.ObjectId.isValid(String(req.user.id)) ? new mongoose.Types.ObjectId(String(req.user.id)) : null, name: req.user?.name || req.user?.email || '', role: req.user?.role || '', via: 'outlet' });

/** YYYY-MM-DD range → [start, end) on this outlet's business day. Null when not given. */
export async function businessRange(restaurantId, from, to) {
  if (!from && !to) return { from: null, to: null };
  const r = await Restaurant.findById(restaurantId).select('settings.timezone settings.businessDayStart').lean();
  const tz = r?.settings?.timezone || 'Asia/Kolkata';
  const off = businessDayOffsetMinutes(r);
  const f = String(from || to); const t = String(to || from);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f) || !/^\d{4}-\d{2}-\d{2}$/.test(t)) throw new ServiceError(400, 'Dates must be YYYY-MM-DD');
  return { from: dateRangeInTZ(f, tz, undefined, off).start, to: dateRangeInTZ(t, tz, undefined, off).end };
}

export async function getDues(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const rows = await supplierDues({ restaurantIds: [restaurantId] });
    const ids = rows.map((r) => r.supplierId).filter(Boolean);
    const names = new Map((await Supplier.find({ _id: { $in: ids } }).select('name').lean()).map((s) => [String(s._id), s.name]));
    res.json({ suppliers: rows.map((r) => ({ ...r, name: r.supplierId ? (names.get(r.supplierId) || 'Supplier') : 'No supplier' })) });
  } catch (err) { fail(res, next, err); }
}

export async function getStatement(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const { supplierId } = req.params;
    const { from, to } = await businessRange(restaurantId, req.query.from, req.query.to);
    const sup = await Supplier.findOne({ _id: supplierId, restaurantId }).select('name').lean();
    if (!sup) throw new ServiceError(404, 'Supplier not found');
    const st = await supplierStatement({ restaurantIds: [restaurantId], supplierIds: [supplierId], from, to });
    res.json({ supplier: { id: supplierId, name: sup.name }, ...st });
  } catch (err) { fail(res, next, err); }
}

const paymentInput = (req, restaurantId) => ({
  scope: { restaurantId }, supplierId: req.body?.supplierId, amount: req.body?.amount, paidAt: req.body?.paidAt,
  mode: req.body?.mode, cashSource: req.body?.cashSource, allocations: req.body?.allocations,
  note: req.body?.note, receiptUrl: req.body?.receiptUrl, recordedBy: actor(req),
});

export async function previewPaymentHandler(req, res, next) {
  try { const restaurantId = assertAccess(req); res.json(await previewPayment(paymentInput(req, restaurantId))); }
  catch (err) { fail(res, next, err); }
}

export async function createPaymentHandler(req, res, next) {
  try { const restaurantId = assertAccess(req); res.status(201).json(await createPayment(paymentInput(req, restaurantId))); }
  catch (err) { fail(res, next, err); }
}

export async function listPayments(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const { from, to } = await businessRange(restaurantId, req.query.from, req.query.to);
    const match = { restaurantId: new mongoose.Types.ObjectId(restaurantId), 'voided.isVoided': { $ne: true } };
    if (from) match.paidAt = { $gte: from, $lt: to };
    const rows = await SupplierPayment.find(match).sort({ paidAt: -1 }).limit(500).populate('supplierId', 'name').lean();
    res.json({ payments: rows });
  } catch (err) { fail(res, next, err); }
}

export async function voidPaymentHandler(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    res.json(await voidPayment({ paymentId: req.params.id, scope: { restaurantId }, actor: actor(req), reason: req.body?.reason }));
  } catch (err) { fail(res, next, err); }
}

export async function applyAdvanceHandler(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    res.json(await applyAdvance({ paymentId: req.params.id, scope: { restaurantId } }));
  } catch (err) { fail(res, next, err); }
}
```

In `expenses.routes.js` add the imports:

```js
import { requireSupplierCredit } from '../services/supplierCredit/flag.js';
import {
  getDues, getStatement, previewPaymentHandler, createPaymentHandler, listPayments, voidPaymentHandler, applyAdvanceHandler,
} from '../controllers/supplierCredit.controller.js';
```

and **above** the `router.get('/:restaurantId/expenses/:id', ...)` line (so `:id` doesn't swallow them):

```js
// Supplier credit (flags.supplierCredit). Under /expenses so the cash module's
// permission tick covers them (moduleForPath keys off the first segment).
router.get('/:restaurantId/expenses/suppliers/dues', requireExpenseAccess, requireSupplierCredit, getDues);
router.get('/:restaurantId/expenses/suppliers/:supplierId/statement', requireExpenseAccess, requireSupplierCredit, validateObjectId('supplierId'), getStatement);
router.post('/:restaurantId/expenses/supplier-payments/preview', requireExpenseAccess, requireSupplierCredit, previewPaymentHandler);
router.post('/:restaurantId/expenses/supplier-payments', requireExpenseAccess, requireSupplierCredit, createPaymentHandler);
router.get('/:restaurantId/expenses/supplier-payments', requireExpenseAccess, requireSupplierCredit, listPayments);
router.post('/:restaurantId/expenses/supplier-payments/:id/void', requireOwnerOrManager, requireSupplierCredit, validateObjectId('id'), voidPaymentHandler);
router.post('/:restaurantId/expenses/supplier-payments/:id/apply-advance', requireExpenseAccess, requireSupplierCredit, validateObjectId('id'), applyAdvanceHandler);
```

In `server/src/config/modules.js` cash module `actions`, extend:

```js
      { key: 'expense', label: 'Record expenses', match: [
        ['POST', /^\/[^/]+\/expenses$/],
        ['POST', /^\/[^/]+\/expenses\/supplier-payments(\/preview|\/[^/]+\/apply-advance)?$/],
      ] },
      { key: 'approve', label: 'Approve / reject / void expenses', match: [
        ['POST', /^\/[^/]+\/expenses\/[^/]+\/(approve|reject|void)$/],
        ['POST', /^\/[^/]+\/expenses\/supplier-payments\/[^/]+\/void$/],
      ] },
```

Note the existing approve regex `/expenses/[^/]+/(approve|reject|void)` also matches `/expenses/supplier-payments/void`? No — that path has two segments after `expenses`; the regex allows one. Keep both lines.

- [ ] **Step 4: Run tests**

Run: `cd server && node --test src/controllers/supplierCredit.controller.test.js && node --test src/config/*.test.js`
Expected: PASS. If a modules test snapshots the action match list, update the snapshot.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/supplierCredit.controller.js server/src/controllers/supplierCredit.controller.test.js server/src/routes/expenses.routes.js server/src/config/modules.js
git commit -m "feat(supplier-credit): outlet routes — dues, statement, pay, void, advance

Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>"
```

---

### Task 7: Chain suppliers and head-office payments

**Files:**
- Create: `server/src/controllers/groupSupplierCredit.controller.js`
- Modify: `server/src/routes/group.routes.js`, `server/src/config/groupModules.js`
- Test: `server/src/controllers/groupSupplierCredit.test.js`

**Interfaces:**
- Consumes: service (Task 4), `ChainSupplier`, `RestaurantGroup`, `Supplier`, `forEachBranch` is not used (direct queries scoped to `group.branches`).
- Produces routes (`chainGate`):
  - `GET  /group/finance/chain-suppliers` → `{ chainSuppliers: [{ id, name, links: [{ restaurantId, supplierId, branchName, supplierName }], due, advance, byBranch: [{ restaurantId, due }] }], unlinked: [{ restaurantId, branchName, supplierId, name, due }] }` (only branches with `flags.supplierCredit`)
  - `GET  /group/finance/chain-suppliers/suggestions` → `{ suggestions: [{ name, links: [...] }] }` (same normalised name at ≥2 branches, none already linked)
  - `POST /group/finance/chain-suppliers` `{ name, links }` → 201
  - `PATCH /group/finance/chain-suppliers/:id` `{ name?, links?, isActive? }`
  - `GET  /group/finance/chain-suppliers/:id/statement?from&to`
  - `POST /group/finance/supplier-payments/preview`, `POST /group/finance/supplier-payments` `{ chainSupplierId, amount, paidAt, mode, allocations?, note }`, `POST /group/finance/supplier-payments/:id/void`
  - `groupModules.js` finance: segments `suppliers` (label "Suppliers & dues"), `purchases` (label "Purchases"); `approve` action also matches `POST /group/finance/(chain-suppliers|supplier-payments)` paths and `PATCH /group/finance/chain-suppliers/:id`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/groupSupplierCredit.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, RestaurantGroup, Supplier, Expense, ChainSupplier, ctrl;
const res = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(d) { this.body = d; return this; } });
const next = (e) => { throw e; };

describe('chain supplier credit', () => {
  let g, r1, r2, s1, s2, local1, local2;
  before(async () => {
    mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    RestaurantGroup = (await import('../models/RestaurantGroup.js')).default;
    Supplier = (await import('../models/Supplier.js')).default;
    Expense = (await import('../models/Expense.js')).default;
    ChainSupplier = (await import('../models/ChainSupplier.js')).default;
    ctrl = await import('./groupSupplierCredit.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant, RestaurantGroup, Supplier, Expense, ChainSupplier].map((M) => M.deleteMany({})));
    const mk = (n) => Restaurant.create({ name: n, owner: { name: 'O', email: `${n}${Date.now()}@t.com`, phone: '9', passwordHash: 'h' }, flags: { supplierCredit: true } });
    r1 = await mk('Virar'); r2 = await mk('Evershine');
    g = await RestaurantGroup.create({ name: '9T', owner: { name: 'O', email: `g${Date.now()}@t.com`, phone: '9', passwordHash: 'h' }, branches: [{ restaurantId: r1._id }, { restaurantId: r2._id }] });
    s1 = await Supplier.create({ restaurantId: r1._id, name: 'Hyperpure' });
    s2 = await Supplier.create({ restaurantId: r2._id, name: ' hyperpure ' });
    local1 = await Supplier.create({ restaurantId: r1._id, name: 'Local vendor' });
    local2 = await Supplier.create({ restaurantId: r2._id, name: 'local vendor' });
    for (const [r, s, amt] of [[r1, s1, 100], [r2, s2, 50]]) await Expense.create({ restaurantId: r._id, supplierId: s._id, type: 'expense', paymentMode: 'credit', amount: amt, credit: { paidAmount: 0, status: 'unpaid' } });
  });
  const req = (extra = {}) => ({ params: extra.params || {}, query: extra.query || {}, body: extra.body || {}, user: { id: String(new mongoose.Types.ObjectId()), groupId: String(g._id), name: 'CFO' } });

  it('suggests same-name suppliers across branches, never auto-links', async () => {
    const r = res(); await ctrl.getSuggestions(req(), r, next);
    const names = r.body.suggestions.map((s) => s.name.toLowerCase()).sort();
    assert.deepEqual(names, ['hyperpure', 'local vendor']);
    assert.equal(await ChainSupplier.countDocuments({}), 0);
  });

  it('link, then pay from head office across both outlets', async () => {
    const c = res(); await ctrl.createChainSupplier(req({ body: { name: 'Hyperpure', links: [{ restaurantId: String(r1._id), supplierId: String(s1._id) }, { restaurantId: String(r2._id), supplierId: String(s2._id) }] } }), c, next);
    assert.equal(c.statusCode, 201);
    const l = res(); await ctrl.listChainSuppliers(req(), l, next);
    const hp = l.body.chainSuppliers[0];
    assert.equal(hp.due, 150);
    assert.equal(l.body.unlinked.length, 0); // local vendors have no dues
    const p = res(); await ctrl.createChainPayment(req({ body: { chainSupplierId: hp.id, amount: 150, mode: 'bank' } }), p, next);
    assert.equal(p.statusCode, 201);
    assert.equal(p.body.recordedBy.via, 'chain');
    assert.equal(await Expense.countDocuments({ 'credit.status': 'paid' }), 2);
  });

  it('refuses linking a supplier from a non-branch or a mismatched outlet', async () => {
    const other = await Restaurant.create({ name: 'X', owner: { name: 'O', email: `x${Date.now()}@t.com`, phone: '9', passwordHash: 'h' } });
    const c = res(); await ctrl.createChainSupplier(req({ body: { name: 'Bad', links: [{ restaurantId: String(other._id), supplierId: String(s1._id) }] } }), c, next);
    assert.equal(c.statusCode, 400);
    const d = res(); await ctrl.createChainSupplier(req({ body: { name: 'Bad', links: [{ restaurantId: String(r2._id), supplierId: String(s1._id) }] } }), d, next);
    assert.equal(d.statusCode, 400);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/groupSupplierCredit.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

```js
// server/src/controllers/groupSupplierCredit.controller.js
import mongoose from 'mongoose';
import RestaurantGroup from '../models/RestaurantGroup.js';
import Restaurant from '../models/Restaurant.js';
import Supplier from '../models/Supplier.js';
import ChainSupplier from '../models/ChainSupplier.js';
import { record, resolveActor } from '../services/chainAudit.service.js';
import {
  ServiceError, supplierDues, supplierStatement, previewPayment, createPayment, voidPayment, resolveChainScope,
} from '../services/supplierCredit/supplierCredit.service.js';
import { dateRangeInTZ } from '../utils/dateRange.js';

const oid = (v) => new mongoose.Types.ObjectId(String(v));
const norm = (s) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const fail = (res, next, err) => (err instanceof ServiceError ? res.status(err.status).json({ error: err.message }) : next(err));

async function loadContext(req) {
  const group = req.user?.groupId ? await RestaurantGroup.findById(req.user.groupId).lean() : null;
  if (!group) throw new ServiceError(404, 'Group not found');
  const ids = group.branches.map((b) => b.restaurantId);
  const branches = await Restaurant.find({ _id: { $in: ids }, 'flags.supplierCredit': true }).select('name settings.timezone').lean();
  const fullAccess = new Set(group.branches.filter((b) => b.access !== 'view').map((b) => String(b.restaurantId)));
  return { group, branches, branchIds: branches.map((b) => String(b._id)), nameOf: new Map(branches.map((b) => [String(b._id), b.name])), fullAccess };
}

async function cleanLinks(ctx, links) {
  if (!Array.isArray(links) || !links.length) throw new ServiceError(400, 'Pick at least one outlet supplier');
  const out = [];
  for (const l of links) {
    if (!mongoose.Types.ObjectId.isValid(String(l.restaurantId)) || !mongoose.Types.ObjectId.isValid(String(l.supplierId))) throw new ServiceError(400, 'Invalid supplier link');
    if (!ctx.branchIds.includes(String(l.restaurantId))) throw new ServiceError(400, 'That outlet is not in your chain or has supplier credit off');
    const ok = await Supplier.exists({ _id: l.supplierId, restaurantId: l.restaurantId });
    if (!ok) throw new ServiceError(400, 'That supplier does not belong to that outlet');
    out.push({ restaurantId: oid(l.restaurantId), supplierId: oid(l.supplierId) });
  }
  return out;
}

export async function listChainSuppliers(req, res, next) {
  try {
    const ctx = await loadContext(req);
    const [chain, dues, sups] = await Promise.all([
      ChainSupplier.find({ groupId: ctx.group._id, isActive: true }).lean(),
      supplierDues({ restaurantIds: ctx.branchIds }),
      Supplier.find({ restaurantId: { $in: ctx.branchIds.map(oid) } }).select('name restaurantId').lean(),
    ]);
    const supName = new Map(sups.map((s) => [String(s._id), s.name]));
    const dueBy = new Map(dues.map((d) => [`${d.restaurantId}|${d.supplierId}`, d]));
    const linked = new Set();
    const chainSuppliers = chain.map((c) => {
      const byBranch = [];
      let due = 0; let advance = 0;
      const links = c.links.map((l) => {
        const k = `${l.restaurantId}|${l.supplierId}`; linked.add(k);
        const d = dueBy.get(k);
        if (d) { due += d.due; advance += d.advance; byBranch.push({ restaurantId: String(l.restaurantId), due: d.due }); }
        return { restaurantId: String(l.restaurantId), supplierId: String(l.supplierId), branchName: ctx.nameOf.get(String(l.restaurantId)) || '', supplierName: supName.get(String(l.supplierId)) || '' };
      });
      return { id: String(c._id), name: c.name, links, due: Math.round(due * 100) / 100, advance: Math.round(advance * 100) / 100, byBranch };
    }).sort((a, b) => b.due - a.due);
    const unlinked = dues
      .filter((d) => d.due > 0 && !linked.has(`${d.restaurantId}|${d.supplierId}`))
      .map((d) => ({ restaurantId: d.restaurantId, branchName: ctx.nameOf.get(d.restaurantId) || '', supplierId: d.supplierId, name: d.supplierId ? (supName.get(d.supplierId) || 'Supplier') : 'No supplier', due: d.due }));
    res.json({ chainSuppliers, unlinked });
  } catch (err) { fail(res, next, err); }
}

export async function getSuggestions(req, res, next) {
  try {
    const ctx = await loadContext(req);
    const [sups, chain] = await Promise.all([
      Supplier.find({ restaurantId: { $in: ctx.branchIds.map(oid) }, isActive: { $ne: false } }).select('name restaurantId').lean(),
      ChainSupplier.find({ groupId: ctx.group._id }).select('links').lean(),
    ]);
    const taken = new Set(chain.flatMap((c) => c.links.map((l) => String(l.supplierId))));
    const groups = new Map();
    for (const s of sups) {
      if (taken.has(String(s._id))) continue;
      const k = norm(s.name); if (!k) continue;
      if (!groups.has(k)) groups.set(k, { name: s.name.trim(), links: [] });
      groups.get(k).links.push({ restaurantId: String(s.restaurantId), supplierId: String(s._id), branchName: ctx.nameOf.get(String(s.restaurantId)) || '' });
    }
    const suggestions = [...groups.values()].filter((g) => new Set(g.links.map((l) => l.restaurantId)).size >= 2);
    res.json({ suggestions });
  } catch (err) { fail(res, next, err); }
}

export async function createChainSupplier(req, res, next) {
  try {
    const ctx = await loadContext(req);
    const name = String(req.body?.name || '').trim();
    if (!name) throw new ServiceError(400, 'Name the supplier');
    const links = await cleanLinks(ctx, req.body?.links);
    try {
      const doc = await ChainSupplier.create({ groupId: ctx.group._id, name, links, createdBy: req.user?.id && mongoose.Types.ObjectId.isValid(req.user.id) ? oid(req.user.id) : null });
      await record(req, { groupId: req.user.groupId, action: 'finance.chain_supplier_created', target: { type: 'chain_supplier', id: doc._id, label: name } });
      res.status(201).json(doc);
    } catch (e) {
      if (e.code === 11000) throw new ServiceError(409, 'One of those suppliers is already linked to another chain supplier');
      throw e;
    }
  } catch (err) { fail(res, next, err); }
}

export async function updateChainSupplier(req, res, next) {
  try {
    const ctx = await loadContext(req);
    const set = {};
    if (req.body?.name != null) { const n = String(req.body.name).trim(); if (!n) throw new ServiceError(400, 'Name the supplier'); set.name = n; }
    if (req.body?.links != null) set.links = await cleanLinks(ctx, req.body.links);
    if (typeof req.body?.isActive === 'boolean') set.isActive = req.body.isActive;
    try {
      const doc = await ChainSupplier.findOneAndUpdate({ _id: req.params.id, groupId: ctx.group._id }, { $set: set }, { new: true }).lean();
      if (!doc) throw new ServiceError(404, 'Supplier not found');
      res.json(doc);
    } catch (e) {
      if (e.code === 11000) throw new ServiceError(409, 'One of those suppliers is already linked to another chain supplier');
      throw e;
    }
  } catch (err) { fail(res, next, err); }
}

export async function getChainStatement(req, res, next) {
  try {
    const ctx = await loadContext(req);
    const s = await resolveChainScope({ groupId: ctx.group._id, chainSupplierId: req.params.id });
    const tz = ctx.branches[0]?.settings?.timezone || 'Asia/Kolkata';
    const from = req.query.from ? dateRangeInTZ(String(req.query.from), tz).start : null;
    const to = req.query.to ? dateRangeInTZ(String(req.query.to), tz).end : null;
    const st = await supplierStatement({ ...s, from, to, chainSupplierId: req.params.id });
    res.json({ ...st, rows: st.rows.map((r) => ({ ...r, branchName: r.restaurantId ? ctx.nameOf.get(r.restaurantId) || '' : 'Head office' })) });
  } catch (err) { fail(res, next, err); }
}

async function chainInput(req) {
  const actor = await resolveActor(req);
  return {
    scope: { groupId: String(req.user.groupId), chainSupplierId: String(req.body?.chainSupplierId || '') },
    amount: req.body?.amount, paidAt: req.body?.paidAt, mode: req.body?.mode, allocations: req.body?.allocations,
    note: req.body?.note, receiptUrl: req.body?.receiptUrl,
    recordedBy: { userId: req.user?.id && mongoose.Types.ObjectId.isValid(req.user.id) ? oid(req.user.id) : null, name: actor.title ? `${actor.name} (${actor.title})` : actor.name, role: 'chain', via: 'chain' },
  };
}

export async function previewChainPayment(req, res, next) {
  try { await loadContext(req); res.json(await previewPayment(await chainInput(req))); }
  catch (err) { fail(res, next, err); }
}

export async function createChainPayment(req, res, next) {
  try {
    const ctx = await loadContext(req);
    if (!mongoose.Types.ObjectId.isValid(String(req.body?.chainSupplierId))) throw new ServiceError(400, 'Pick the supplier');
    const input = await chainInput(req);
    const preview = await previewPayment(input);
    if (preview.allocations.some((a) => !ctx.fullAccess.has(a.restaurantId))) throw new ServiceError(403, 'One of those outlets is view-only for your chain account');
    const doc = await createPayment(input);
    await record(req, { groupId: req.user.groupId, action: 'finance.supplier_paid', target: { type: 'supplier_payment', id: doc._id, label: 'Supplier payment' }, amount: doc.amount });
    res.status(201).json(doc);
  } catch (err) { fail(res, next, err); }
}

export async function voidChainPayment(req, res, next) {
  try {
    await loadContext(req);
    const actor = await resolveActor(req);
    res.json(await voidPayment({ paymentId: req.params.id, scope: { groupId: String(req.user.groupId) }, actor: { userId: null, name: actor.name }, reason: req.body?.reason }));
  } catch (err) { fail(res, next, err); }
}
```

In `group.routes.js` add the import block and, beside the other finance routes:

```js
import {
  listChainSuppliers, getSuggestions, createChainSupplier, updateChainSupplier, getChainStatement,
  previewChainPayment, createChainPayment, voidChainPayment,
} from '../controllers/groupSupplierCredit.controller.js';
```

```js
// Supplier credit — reads ride `finance`; writes need finance:approve (groupModules).
router.get('/group/finance/chain-suppliers', ...chainGate, listChainSuppliers);
router.get('/group/finance/chain-suppliers/suggestions', ...chainGate, getSuggestions);
router.post('/group/finance/chain-suppliers', ...chainGate, createChainSupplier);
router.patch('/group/finance/chain-suppliers/:id', ...chainGate, updateChainSupplier);
router.get('/group/finance/chain-suppliers/:id/statement', ...chainGate, getChainStatement);
router.post('/group/finance/supplier-payments/preview', ...chainGate, previewChainPayment);
router.post('/group/finance/supplier-payments', ...chainGate, createChainPayment);
router.post('/group/finance/supplier-payments/:id/void', ...chainGate, voidChainPayment);
```

In `groupModules.js` finance module, add segments and extend the approve action:

```js
      { key: 'suppliers', label: 'Suppliers & dues' },
      { key: 'purchases', label: 'Purchases' },
```

Note: the segment after `/group/finance/` for the new routes is `chain-suppliers` / `supplier-payments` / `purchases`. Check how `sub-area` is derived (line ~237 `The sub-area inside the module`); if segments must equal the path segment, use keys `chain-suppliers`, `supplier-payments` (label "Supplier payments") and `purchases` instead, and keep the "Suppliers & dues" label on `chain-suppliers`. Then:

```js
      {
        key: 'approve',
        label: 'Approve or reject expenses; pay and link suppliers',
        match: [
          ['POST', /^\/group\/finance\/approvals\/[^/]+\/[^/]+$/],
          ['POST', /^\/group\/finance\/chain-suppliers$/],
          ['PATCH', /^\/group\/finance\/chain-suppliers\/[^/]+$/],
          ['POST', /^\/group\/finance\/supplier-payments(\/preview|\/[^/]+\/void)?$/],
        ],
      },
```

- [ ] **Step 4: Run tests**

Run: `cd server && node --test src/controllers/groupSupplierCredit.test.js && node --test src/config/groupModules.test.js src/config/groupModulesComingSoon.test.js`
Expected: PASS. Add one assertion to `groupModules.test.js`: `canAccessGroupPath(['finance'], '/group/finance/supplier-payments', 'POST') === false` and with `['finance','finance:approve']` → `true`.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/groupSupplierCredit.controller.js server/src/controllers/groupSupplierCredit.test.js server/src/routes/group.routes.js server/src/config/groupModules.js server/src/config/groupModules.test.js
git commit -m "feat(supplier-credit): chain suppliers, suggestions, head-office payments

Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>"
```

---

### Task 8: Cash — every cash computation counts supplier payments once

**Files:**
- Create: `server/src/services/supplierCredit/supplierCashOut.js`
- Modify: `server/src/services/drawerClose.service.js` (`buildCloseReportFields`)
- Modify: `server/src/controllers/shift.controller.js` (`getCurrentShift`, `getDailyReport`)
- Modify: `server/src/services/cashPosition.service.js`
- Modify: `server/src/utils/cashFlow.js`, `server/src/controllers/groupFinance.controller.js` (`buildCashData`)
- Test: `server/src/services/supplierCredit/supplierCashOut.test.js`

**Interfaces:**
- Produces:
  - `supplierCashOut(restaurantId, { from: Date, to: Date, inclusiveEnd?: boolean }) → Promise<{ drawer: number, reserve: number, bank: number, list: [{ id, supplierName, amount, mode, cashSource, at }] }>` — outlet payments only, not voided; `drawer` = cash+drawer, `reserve` = cash+reserve, `bank` = upi/bank/card. No `from` → all time.
  - `headOfficeSupplierOut(groupId, { from, to }) → Promise<{ cash: number, bank: number }>`
  - Response additions: drawer close `paymentSummary.cash.supplierPayments`; `getCurrentShift` `cash.supplierPayments` and entries of `kind: 'supplier_payment'`; daily report `cash.supplierPayments` and `supplierPayments: [{ name, amount, mode }]`; `computeCashFlow` `cashOutSupplier`; chain cash `combined.cashOutSupplier`, `headOffice: { cash, bank }`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/supplierCredit/supplierCashOut.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, SupplierPayment, Expense, ShiftReport, Supplier;
let supplierCashOut, buildCloseReportFields, computeCashPosition, computeCashFlow, expensesSummary;

describe('supplier payments in cash math', () => {
  let rest, sup;
  const D = (h) => new Date(`2026-09-20T${String(h).padStart(2, '0')}:00:00Z`);
  before(async () => {
    mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../../models/Restaurant.js')).default;
    SupplierPayment = (await import('../../models/SupplierPayment.js')).default;
    Expense = (await import('../../models/Expense.js')).default;
    ShiftReport = (await import('../../models/ShiftReport.js')).default;
    Supplier = (await import('../../models/Supplier.js')).default;
    ({ supplierCashOut } = await import('./supplierCashOut.js'));
    ({ buildCloseReportFields } = await import('../drawerClose.service.js'));
    ({ computeCashPosition } = await import('../cashPosition.service.js'));
    ({ computeCashFlow } = await import('../../utils/cashFlow.js'));
    ({ expensesSummary } = await import('../../controllers/expenses.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant, SupplierPayment, Expense, ShiftReport, Supplier].map((M) => M.deleteMany({})));
    rest = await Restaurant.create({ name: 'R', owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9', passwordHash: 'h' }, flags: { supplierCredit: false } });
    sup = await Supplier.create({ restaurantId: rest._id, name: 'Vasundhra' });
    const base = { restaurantId: rest._id, supplierId: sup._id };
    await SupplierPayment.create({ ...base, amount: 100, mode: 'cash', cashSource: 'drawer', paidAt: D(6) });
    await SupplierPayment.create({ ...base, amount: 40, mode: 'cash', cashSource: 'reserve', paidAt: D(7) });
    await SupplierPayment.create({ ...base, amount: 25, mode: 'upi', paidAt: D(8) });
    await SupplierPayment.create({ ...base, amount: 999, mode: 'cash', paidAt: D(9), voided: { isVoided: true } });
  });

  it('splits drawer / reserve / bank, skips voided, ignores the flag', async () => {
    const r = await supplierCashOut(rest._id, { from: D(0), to: D(23) });
    assert.deepEqual([r.drawer, r.reserve, r.bank], [100, 40, 25]);
    assert.equal(r.list.length, 3);
    assert.equal(r.list[0].supplierName, 'Vasundhra');
  });

  it('drawer close subtracts only drawer cash', async () => {
    const f = await buildCloseReportFields(rest._id, { shiftStart: D(0), shiftEnd: D(23), openingFloat: 1000, actualCash: null });
    assert.equal(f.paymentSummary.cash.supplierPayments, 100);
    assert.equal(f.paymentSummary.cash.expected, 900);
  });

  it('cash position: hand loses drawer + reserve, bank loses upi', async () => {
    const p = await computeCashPosition(rest._id);
    assert.equal(p.cashInHand.total, -140);
    assert.equal(p.cashInBank.total, -25);
  });

  it('chain cash flow counts outlet cash payments', async () => {
    const c = await computeCashFlow(rest._id, { start: D(0), end: D(23) });
    assert.equal(c.cashOutSupplier, 140);
    assert.equal(c.netCash, -140);
  });

  it('expense totals are untouched by payments', async () => {
    const res = { body: null, status() { return this; }, json(d) { this.body = d; return this; } };
    await expensesSummary({ params: { restaurantId: String(rest._id) }, query: {}, user: { restaurantId: String(rest._id) } }, res, (e) => { throw e; });
    assert.equal(res.body.total, 0);
  });
});
```

Add to `server/src/controllers/currentShift.test.js` (existing harness) one case: an open shift from `D(0)`, one outlet cash-drawer supplier payment of 100 at `D(6)` → `body.cash.supplierPayments === 100`, `body.cash.expected === openingFloat - 100`, and `body.entries` contains `{ kind: 'supplier_payment', amount: 100 }`. And the same for `getDailyReport`: `body.cash.supplierPayments === 100` and `cashInHand` lowered by 100. Copy that file's existing setup (restaurant + open ShiftReport) for both.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/supplierCredit/supplierCashOut.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

```js
// server/src/services/supplierCredit/supplierCashOut.js
import mongoose from 'mongoose';
import SupplierPayment from '../../models/SupplierPayment.js';

/**
 * Supplier payments as money movements, for every cash computation. Deliberately
 * NOT flag-gated: money that already left must stay counted even if
 * flags.supplierCredit is switched off later.
 */
const r2 = (n) => Math.round((n || 0) * 100) / 100;

export async function supplierCashOut(restaurantId, { from, to, inclusiveEnd = false } = {}) {
  const match = { restaurantId: new mongoose.Types.ObjectId(String(restaurantId)), 'voided.isVoided': { $ne: true } };
  if (from || to) {
    match.paidAt = {};
    if (from) match.paidAt.$gte = from;
    if (to) match.paidAt[inclusiveEnd ? '$lte' : '$lt'] = to;
  }
  const rows = await SupplierPayment.find(match).select('amount mode cashSource paidAt supplierId').populate('supplierId', 'name').lean();
  let drawer = 0; let reserve = 0; let bank = 0;
  for (const p of rows) {
    if (p.mode === 'cash') { if (p.cashSource === 'reserve') reserve += p.amount; else drawer += p.amount; }
    else bank += p.amount;
  }
  return {
    drawer: r2(drawer), reserve: r2(reserve), bank: r2(bank),
    list: rows.map((p) => ({ id: String(p._id), supplierName: p.supplierId?.name || 'Supplier', amount: p.amount, mode: p.mode, cashSource: p.cashSource, at: p.paidAt })),
  };
}

export async function headOfficeSupplierOut(groupId, { from, to } = {}) {
  const match = { groupId: new mongoose.Types.ObjectId(String(groupId)), 'voided.isVoided': { $ne: true } };
  if (from || to) { match.paidAt = {}; if (from) match.paidAt.$gte = from; if (to) match.paidAt.$lt = to; }
  const agg = await SupplierPayment.aggregate([{ $match: match }, { $group: { _id: { $eq: ['$mode', 'cash'] }, total: { $sum: '$amount' } } }]);
  return { cash: r2(agg.find((a) => a._id === true)?.total), bank: r2(agg.find((a) => a._id === false)?.total) };
}
```

`drawerClose.service.js` — import `supplierCashOut` from `./supplierCredit/supplierCashOut.js`; after the `cashAgg` loop:

```js
  // Supplier payments (money movements, never expenses) paid from today's drawer.
  const supplierOut = await supplierCashOut(restaurantId, { from: shiftStart, to: shiftEnd, inclusiveEnd: true });
  const cashSupplierPaymentsTotal = supplierOut.drawer;
```

change `expectedCash` to:

```js
  const expectedCash = openingFloat + cashSales + cashDepositsTotal - cashExpensesTotal - cashWithdrawalsTotal - cashSupplierPaymentsTotal;
```

and add `supplierPayments: cashSupplierPaymentsTotal,` inside `paymentSummary.cash`.

`shift.controller.js` `getCurrentShift` — import `supplierCashOut`; add `supplierCashOut(rid, { from, to, inclusiveEnd: true })` as a sixth item of the `Promise.all` (destructure as `supplierOut`). Then:

```js
    const supplierPaymentTotal = supplierOut.drawer;
    for (const p of supplierOut.list) {
      entries.push({
        id: p.id, kind: 'supplier_payment', channel: p.mode === 'cash' ? 'cash' : 'online', mode: p.mode,
        label: `Paid ${p.supplierName}`, title: `Paid ${p.supplierName}`, category: 'Supplier payment',
        vendor: p.supplierName, note: p.cashSource === 'reserve' ? 'From reserve' : '', item: null,
        amount: p.amount, at: p.at, poId: null,
      });
    }
```

(place before `const allEntries = ...`), change `expected` to subtract `supplierPaymentTotal`, add `supplierPayments: supplierPaymentTotal` to the `cash` object, and in `digitalOut` add `supplierPayments: supplierOut.bank` while leaving `total` as is plus `supplierOut.bank` (`total: Math.round((digitalExpenseTotal + digitalWithdrawalTotal + supplierOut.bank) * 100) / 100`), and subtract `supplierOut.bank` from `netToBank`.

`getDailyReport` — after `expDocs` processing:

```js
    const supplierOut = await supplierCashOut(rid, { from, to, inclusiveEnd: true });
```

change `cashInHand` to subtract `supplierOut.drawer`, add `supplierPayments: supplierOut.drawer` to `cashBlock`, subtract `supplierOut.bank` inside the `digital` IIFE's `netToBank` and expose `supplierPayments: Math.round(supplierOut.bank * 100) / 100` there, and add to the response object:

```js
      supplierPayments: supplierOut.list.map((p) => ({ name: p.supplierName, amount: p.amount, mode: p.mode, fromReserve: p.cashSource === 'reserve' })),
```

`cashPosition.service.js` — import `supplierCashOut`; after the `expAgg` loop:

```js
  // Supplier payments move money out of hand (cash, drawer or reserve) or out of the bank.
  const [supAll, supToday] = await Promise.all([
    supplierCashOut(rid, {}),
    supplierCashOut(rid, { from: dayStart }),
  ]);
```

and subtract `supAll.drawer + supAll.reserve` / `supToday.drawer + supToday.reserve` from `cashInHand.total` / `.today`, `supAll.bank` / `supToday.bank` from `cashInBank.total` / `.today`.

`utils/cashFlow.js` — import `supplierCashOut` from `../services/supplierCredit/supplierCashOut.js`; before `return`:

```js
  const sup = await supplierCashOut(rid, { from: start, to: end });
  const cashOutSupplier = sup.drawer + sup.reserve;
```

return `cashOutSupplier: r2(cashOutSupplier)` and `netCash: r2(cashSales + cashInDeposit - cashOutExpense - cashOutWithdrawal - cashOutSupplier)`; update the header comment with the new line.

`groupFinance.controller.js` `buildCashData` — add `cashOutSupplier: 0` to `combined`, accumulate `combined.cashOutSupplier += c.cashOutSupplier || 0`, include `cashOutSupplier: r2(c?.cashOutSupplier)` on each branch row, subtract it in `combined.netCash`, and after the loop:

```js
  const headOffice = await headOfficeSupplierOut(group._id, {
    from: from ? new Date(`${from}T00:00:00+05:30`) : null,
    to: to ? new Date(new Date(`${to}T00:00:00+05:30`).getTime() + 86400000) : null,
  });
  return { range: { from, to }, combined, branches, headOffice };
```

(import `headOfficeSupplierOut`). Head-office payments are not part of any branch's `netCash`.

- [ ] **Step 4: Run tests**

Run: `cd server && node --test src/services/supplierCredit/supplierCashOut.test.js src/controllers/currentShift.test.js src/services/drawerClose.service.test.js src/services/cashPosition.test.js src/controllers/closeShiftDrawer.test.js src/controllers/shift.controller.test.js`
Expected: PASS. Existing tests that assert an exact `cashOutExpense`/`netCash` stay green because they have no payments.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/supplierCredit/supplierCashOut.js server/src/services/supplierCredit/supplierCashOut.test.js server/src/services/drawerClose.service.js server/src/controllers/shift.controller.js server/src/services/cashPosition.service.js server/src/utils/cashFlow.js server/src/controllers/groupFinance.controller.js server/src/controllers/currentShift.test.js
git commit -m "feat(supplier-credit): supplier payments reduce cash in every cash computation

Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>"
```

---

### Task 9: Purchase ledger API

**Files:**
- Create: `server/src/services/supplierCredit/purchaseLedger.service.js`
- Modify: `server/src/controllers/supplierCredit.controller.js`, `server/src/routes/expenses.routes.js`, `server/src/controllers/groupSupplierCredit.controller.js`, `server/src/routes/group.routes.js`
- Test: `server/src/services/supplierCredit/purchaseLedger.service.test.js`

**Interfaces:**
- Produces:
  - `purchaseLedger({ restaurantIds, from: Date, to: Date, supplierId?, item?, mode?, page = 1, limit = 100, all = false }) → Promise<{ rows, total, page, pages, summary }>`
  - `row = { expenseId, restaurantId, at, supplierId, supplierName, item, quantity, unit, amount, unitPrice, mode, creditStatus: string|null, pending: boolean }`
  - `summary = [{ item, unit, quantity, spend, avgPrice, lastPrice, prevAvgPrice: number|null, changePct: number|null }]` — grouped by **lower-cased trimmed item name + unit**; previous period = same length immediately before `from`.
  - `all: true` returns every row up to 5,000 (`PURCHASE_EXPORT_CAP`), and `capped: true` if more exist.
  - Routes: `GET /:rid/expenses/purchases?from&to&supplierId&item&mode&page&all=1`; `GET /group/finance/purchases?from&to&restaurantId&supplierId&item&mode&page&all=1` (adds `branchName` to rows).

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/supplierCredit/purchaseLedger.service.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Expense, Supplier, purchaseLedger;
const ing = () => new mongoose.Types.ObjectId();

describe('purchaseLedger', () => {
  const R = new mongoose.Types.ObjectId(); let sup;
  before(async () => {
    mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri());
    Expense = (await import('../../models/Expense.js')).default;
    Supplier = (await import('../../models/Supplier.js')).default;
    ({ purchaseLedger } = await import('./purchaseLedger.service.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Expense, Supplier].map((M) => M.deleteMany({})));
    sup = await Supplier.create({ restaurantId: R, name: 'Rohit Milk' });
    const milk = ing();
    const buy = (day, qty, amt, extra = {}) => Expense.create({
      restaurantId: R, supplierId: sup._id, type: 'expense', paymentMode: 'cash', amount: amt,
      occurredAt: new Date(`2026-09-${day}T06:00:00Z`),
      inventoryItems: [{ ingredientId: milk, name: 'Milk', unit: 'litre', quantity: qty, amount: amt }], ...extra,
    });
    await buy('03', 10, 620);              // previous period: 62/litre
    await buy('12', 10, 660);              // this period: 66
    await buy('14', 5, 340, { paymentMode: 'credit', credit: { paidAmount: 0, status: 'unpaid' } }); // 68
    await buy('15', 1, 999, { voided: { isVoided: true } });
    await buy('15', 1, 888, { approval: { status: 'rejected' } });
  });

  const range = { from: new Date('2026-09-10T00:00:00Z'), to: new Date('2026-09-17T00:00:00Z') };

  it('rows with unit price, credit status; voided and rejected excluded', async () => {
    const r = await purchaseLedger({ restaurantIds: [String(R)], ...range });
    assert.equal(r.total, 2);
    const credit = r.rows.find((x) => x.mode === 'credit');
    assert.equal(credit.unitPrice, 68);
    assert.equal(credit.creditStatus, 'unpaid');
    assert.equal(credit.supplierName, 'Rohit Milk');
  });

  it('summary: avg, last, change vs previous period', async () => {
    const r = await purchaseLedger({ restaurantIds: [String(R)], ...range });
    const milk = r.summary[0];
    assert.equal(milk.quantity, 15);
    assert.equal(milk.spend, 1000);
    assert.equal(milk.avgPrice, 66.67);
    assert.equal(milk.lastPrice, 68);
    assert.equal(milk.prevAvgPrice, 62);
    assert.equal(milk.changePct, 7.53);
  });

  it('filters by mode and item', async () => {
    assert.equal((await purchaseLedger({ restaurantIds: [String(R)], ...range, mode: 'credit' })).total, 1);
    assert.equal((await purchaseLedger({ restaurantIds: [String(R)], ...range, item: 'milk' })).total, 2);
    assert.equal((await purchaseLedger({ restaurantIds: [String(R)], ...range, item: 'paneer' })).total, 0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/supplierCredit/purchaseLedger.service.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

```js
// server/src/services/supplierCredit/purchaseLedger.service.js
import mongoose from 'mongoose';
import Expense from '../../models/Expense.js';

/** What was bought, from whom, at what price — over stock-purchase expenses (all modes). */
export const PURCHASE_EXPORT_CAP = 5000;
const r2 = (n) => Math.round((n || 0) * 100) / 100;
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function baseStages({ restaurantIds, from, to, supplierId, item, mode }) {
  const match = {
    restaurantId: { $in: restaurantIds.map((id) => new mongoose.Types.ObjectId(String(id))) },
    type: 'expense', 'voided.isVoided': { $ne: true }, 'approval.status': { $ne: 'rejected' },
    'inventoryItems.0': { $exists: true }, occurredAt: { $gte: from, $lt: to },
  };
  if (supplierId && mongoose.Types.ObjectId.isValid(String(supplierId))) match.supplierId = new mongoose.Types.ObjectId(String(supplierId));
  if (mode) match.paymentMode = String(mode);
  const stages = [{ $match: match }, { $unwind: '$inventoryItems' }];
  if (item) stages.push({ $match: { 'inventoryItems.name': { $regex: escapeRe(String(item).trim()), $options: 'i' } } });
  return stages;
}

async function summarise(opts) {
  const agg = await Expense.aggregate([
    ...baseStages(opts),
    { $sort: { occurredAt: 1 } },
    { $group: {
      _id: { n: { $toLower: { $trim: { input: '$inventoryItems.name' } } }, u: '$inventoryItems.unit' },
      item: { $last: '$inventoryItems.name' }, unit: { $last: '$inventoryItems.unit' },
      quantity: { $sum: '$inventoryItems.quantity' }, spend: { $sum: '$inventoryItems.amount' },
      lastQty: { $last: '$inventoryItems.quantity' }, lastAmt: { $last: '$inventoryItems.amount' },
    } },
  ]);
  return agg;
}

export async function purchaseLedger({ restaurantIds, from, to, supplierId, item, mode, page = 1, limit = 100, all = false }) {
  const opts = { restaurantIds, from, to, supplierId, item, mode };
  const pageN = Math.max(1, Number(page) || 1);
  const lim = all ? PURCHASE_EXPORT_CAP : Math.min(500, Math.max(1, Number(limit) || 100));
  const [rowsAgg, countAgg, cur, prev] = await Promise.all([
    Expense.aggregate([
      ...baseStages(opts),
      { $sort: { occurredAt: -1, _id: -1 } },
      { $skip: all ? 0 : (pageN - 1) * lim }, { $limit: lim },
      { $lookup: { from: 'suppliers', localField: 'supplierId', foreignField: '_id', as: 's' } },
      { $project: {
        restaurantId: 1, occurredAt: 1, supplierId: 1, paymentMode: 1, credit: 1, approval: 1, paidTo: 1,
        supplierName: { $ifNull: [{ $arrayElemAt: ['$s.name', 0] }, '$paidTo'] }, line: '$inventoryItems',
      } },
    ]),
    Expense.aggregate([...baseStages(opts), { $count: 'n' }]),
    summarise(opts),
    summarise({ ...opts, from: new Date(from.getTime() - (to.getTime() - from.getTime())), to: from }),
  ]);
  const total = countAgg[0]?.n || 0;
  const prevBy = new Map(prev.map((p) => [`${p._id.n}|${p._id.u}`, p.quantity > 0 ? p.spend / p.quantity : null]));
  const rows = rowsAgg.map((e) => ({
    expenseId: String(e._id), restaurantId: String(e.restaurantId), at: e.occurredAt,
    supplierId: e.supplierId ? String(e.supplierId) : null, supplierName: e.supplierName || '',
    item: e.line.name || '', quantity: e.line.quantity, unit: e.line.unit || '', amount: e.line.amount,
    unitPrice: e.line.quantity > 0 ? r2(e.line.amount / e.line.quantity) : null,
    mode: e.paymentMode, creditStatus: e.paymentMode === 'credit' ? (e.credit?.status || 'unpaid') : null,
    pending: e.approval?.status === 'pending',
  }));
  const summary = cur.map((c) => {
    const avg = c.quantity > 0 ? c.spend / c.quantity : null;
    const prevAvg = prevBy.get(`${c._id.n}|${c._id.u}`) ?? null;
    return {
      item: c.item, unit: c.unit || '', quantity: r2(c.quantity), spend: r2(c.spend), avgPrice: r2(avg),
      lastPrice: c.lastQty > 0 ? r2(c.lastAmt / c.lastQty) : null,
      prevAvgPrice: prevAvg == null ? null : r2(prevAvg),
      changePct: prevAvg ? r2(((avg - prevAvg) / prevAvg) * 100) : null,
    };
  }).sort((a, b) => b.spend - a.spend);
  return { rows, total, page: pageN, pages: all ? 1 : Math.max(1, Math.ceil(total / lim)), summary, capped: all && total > PURCHASE_EXPORT_CAP };
}
```

Outlet handler — add to `supplierCredit.controller.js`:

```js
import { purchaseLedger } from '../services/supplierCredit/purchaseLedger.service.js';

export async function getPurchases(req, res, next) {
  try {
    const restaurantId = assertAccess(req);
    const q = req.query || {};
    if (!q.from || !q.to) throw new ServiceError(400, 'Pick a date range');
    const { from, to } = await businessRange(restaurantId, q.from, q.to);
    res.json(await purchaseLedger({ restaurantIds: [restaurantId], from, to, supplierId: q.supplierId, item: q.item, mode: q.mode, page: q.page, all: q.all === '1' }));
  } catch (err) { fail(res, next, err); }
}
```

Route (above `/:restaurantId/expenses/:id`):

```js
router.get('/:restaurantId/expenses/purchases', requireExpenseAccess, requireSupplierCredit, getPurchases);
```

Chain handler — add to `groupSupplierCredit.controller.js`:

```js
import { purchaseLedger } from '../services/supplierCredit/purchaseLedger.service.js';

export async function getChainPurchases(req, res, next) {
  try {
    const ctx = await loadContext(req);
    const q = req.query || {};
    if (!q.from || !q.to) throw new ServiceError(400, 'Pick a date range');
    const ids = q.restaurantId ? ctx.branchIds.filter((id) => id === String(q.restaurantId)) : ctx.branchIds;
    const tz = ctx.branches[0]?.settings?.timezone || 'Asia/Kolkata';
    const out = await purchaseLedger({
      restaurantIds: ids, from: dateRangeInTZ(String(q.from), tz).start, to: dateRangeInTZ(String(q.to), tz).end,
      supplierId: q.supplierId, item: q.item, mode: q.mode, page: q.page, all: q.all === '1',
    });
    res.json({ ...out, matchedBy: 'name', rows: out.rows.map((r) => ({ ...r, branchName: ctx.nameOf.get(r.restaurantId) || '' })) });
  } catch (err) { fail(res, next, err); }
}
```

Route: `router.get('/group/finance/purchases', ...chainGate, getChainPurchases);` (add to the import list).

- [ ] **Step 4: Run tests**

Run: `cd server && node --test src/services/supplierCredit/purchaseLedger.service.test.js`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/supplierCredit/purchaseLedger.service.js server/src/services/supplierCredit/purchaseLedger.service.test.js server/src/controllers/supplierCredit.controller.js server/src/routes/expenses.routes.js server/src/controllers/groupSupplierCredit.controller.js server/src/routes/group.routes.js
git commit -m "feat(supplier-credit): purchase ledger API with item price summary

Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>"
```

---

### Task 10: Client API + outlet Suppliers tab with the Pay sheet

**Files:**
- Create: `client/src/api/supplierCredit.js`
- Create: `client/src/pages/owner/expenses/suppliers/SuppliersTab.jsx`, `SupplierAccount.jsx`, `PaySheet.jsx`
- Modify: `client/src/pages/owner/expenses/ExpensesPage.jsx`
- Test: `client/src/pages/owner/expenses/suppliers/__tests__/PaySheet.test.jsx`, `SuppliersTab.test.jsx`

**Interfaces:**
- Consumes: outlet routes (Task 6), chain routes (Task 7).
- Produces:
  - API: `getSupplierDues(rid)`, `getSupplierStatement(rid, supplierId, { from, to })`, `previewSupplierPayment(rid, body)`, `createSupplierPayment(rid, body)`, `voidSupplierPayment(rid, id, reason)`, `applySupplierAdvance(rid, id)`, `listSupplierPayments(rid, { from, to })`, `getPurchases(rid, params)`; chain: `getChainSuppliers()`, `getChainSupplierSuggestions()`, `createChainSupplier(body)`, `updateChainSupplier(id, body)`, `getChainSupplierStatement(id, { from, to })`, `previewChainPayment(body)`, `createChainPayment(body)`, `voidChainPayment(id, reason)`, `getChainPurchases(params)`. Every function returns `r.data`.
  - `<PaySheet open title preview={(body) => Promise} submit={(body) => Promise} base={object} allowReserve onClose onPaid />` — `base` is merged into every request body (`{ supplierId }` or `{ chainSupplierId }`).

- [ ] **Step 1: Write the failing tests**

```jsx
// client/src/pages/owner/expenses/suppliers/__tests__/PaySheet.test.jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PaySheet from '../PaySheet.jsx';

const bills = [
  { expenseId: 'b1', restaurantId: 'r1', amount: 500, due: 500, occurredAt: '2026-09-01T06:00:00Z', pending: false },
  { expenseId: 'b2', restaurantId: 'r1', amount: 300, due: 300, occurredAt: '2026-09-02T06:00:00Z', pending: true },
];

describe('PaySheet', () => {
  it('previews oldest-first, lets you untick a bill, and submits explicit allocations', async () => {
    const user = userEvent.setup();
    const preview = vi.fn(async (body) => ({
      bills,
      allocations: body.allocations || [{ expenseId: 'b1', restaurantId: 'r1', amount: 500 }, { expenseId: 'b2', restaurantId: 'r1', amount: 100 }],
      unallocated: body.allocations ? 600 - body.allocations.reduce((s, a) => s + a.amount, 0) : 0,
    }));
    const submit = vi.fn(async () => ({ _id: 'p1' }));
    const onPaid = vi.fn();
    render(<PaySheet open title="Pay Vasundhra" base={{ supplierId: 's1' }} preview={preview} submit={submit} allowReserve onClose={() => {}} onPaid={onPaid} />);

    await user.type(screen.getByLabelText('Amount'), '600');
    await waitFor(() => expect(screen.getByLabelText(/Bill of 1 Sept/)).toBeChecked());
    expect(screen.getByText(/awaiting approval/i)).toBeInTheDocument();

    await user.click(screen.getByLabelText(/Bill of 2 Sept/));
    await waitFor(() => expect(screen.getByText(/Rs\. 100 stays as advance|₹100 stays as advance/)).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: /^Pay ₹600$/ }));
    await waitFor(() => expect(submit).toHaveBeenCalled());
    const body = submit.mock.calls[0][0];
    expect(body.supplierId).toBe('s1');
    expect(body.allocations).toEqual([{ expenseId: 'b1', amount: 500 }]);
    expect(body.mode).toBe('cash');
    expect(onPaid).toHaveBeenCalled();
  });

  it('shows the server error and keeps the sheet open', async () => {
    const user = userEvent.setup();
    const preview = vi.fn(async () => ({ bills: [], allocations: [], unallocated: 50 }));
    const submit = vi.fn(async () => { const e = new Error('x'); e.response = { data: { error: "That day's drawer is closed" } }; throw e; });
    render(<PaySheet open title="Pay" base={{ supplierId: 's1' }} preview={preview} submit={submit} allowReserve onClose={() => {}} onPaid={() => {}} />);
    await user.type(screen.getByLabelText('Amount'), '50');
    await user.click(screen.getByRole('button', { name: /^Pay ₹50$/ }));
    expect(await screen.findByText(/drawer is closed/)).toBeInTheDocument();
  });
});
```

```jsx
// client/src/pages/owner/expenses/suppliers/__tests__/SuppliersTab.test.jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../../../../api/supplierCredit.js', () => ({
  getSupplierDues: vi.fn(async () => ({ suppliers: [
    { supplierId: 's1', name: 'Vasundhra', due: 41890, oldestUnpaidAt: '2026-08-01T00:00:00Z', advance: 0, pendingCount: 2, billCount: 23 },
    { supplierId: null, name: 'No supplier', due: 1200, oldestUnpaidAt: '2026-08-03T00:00:00Z', advance: 0, pendingCount: 0, billCount: 3 },
  ] })),
}));

import SuppliersTab from '../SuppliersTab.jsx';

describe('SuppliersTab', () => {
  it('lists suppliers by amount due with pending count', async () => {
    render(<SuppliersTab restaurantId="r1" canVoid />);
    expect(await screen.findByText('Vasundhra')).toBeInTheDocument();
    expect(screen.getByText('₹41,890')).toBeInTheDocument();
    expect(screen.getByText(/2 awaiting approval/)).toBeInTheDocument();
    expect(screen.getByText('No supplier')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd client && npx vitest run src/pages/owner/expenses/suppliers`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement**

```js
// client/src/api/supplierCredit.js
import axios from './axiosInstance.js';

const d = (p) => p.then((r) => r.data);

// Outlet (flags.supplierCredit)
export const getSupplierDues = (rid) => d(axios.get(`/restaurants/${rid}/expenses/suppliers/dues`));
export const getSupplierStatement = (rid, supplierId, params = {}) => d(axios.get(`/restaurants/${rid}/expenses/suppliers/${supplierId}/statement`, { params }));
export const previewSupplierPayment = (rid, body) => d(axios.post(`/restaurants/${rid}/expenses/supplier-payments/preview`, body));
export const createSupplierPayment = (rid, body) => d(axios.post(`/restaurants/${rid}/expenses/supplier-payments`, body));
export const listSupplierPayments = (rid, params = {}) => d(axios.get(`/restaurants/${rid}/expenses/supplier-payments`, { params }));
export const voidSupplierPayment = (rid, id, reason) => d(axios.post(`/restaurants/${rid}/expenses/supplier-payments/${id}/void`, { reason }));
export const applySupplierAdvance = (rid, id) => d(axios.post(`/restaurants/${rid}/expenses/supplier-payments/${id}/apply-advance`));
export const getPurchases = (rid, params = {}) => d(axios.get(`/restaurants/${rid}/expenses/purchases`, { params }));

// Chain console
export const getChainSuppliers = () => d(axios.get('/group/finance/chain-suppliers'));
export const getChainSupplierSuggestions = () => d(axios.get('/group/finance/chain-suppliers/suggestions'));
export const createChainSupplier = (body) => d(axios.post('/group/finance/chain-suppliers', body));
export const updateChainSupplier = (id, body) => d(axios.patch(`/group/finance/chain-suppliers/${id}`, body));
export const getChainSupplierStatement = (id, params = {}) => d(axios.get(`/group/finance/chain-suppliers/${id}/statement`, { params }));
export const previewChainPayment = (body) => d(axios.post('/group/finance/supplier-payments/preview', body));
export const createChainPayment = (body) => d(axios.post('/group/finance/supplier-payments', body));
export const voidChainPayment = (id, reason) => d(axios.post(`/group/finance/supplier-payments/${id}/void`, { reason }));
export const getChainPurchases = (params = {}) => d(axios.get('/group/finance/purchases', { params }));
```

```jsx
// client/src/pages/owner/expenses/suppliers/PaySheet.jsx
import { useEffect, useMemo, useState } from 'react';
import Button from '../../../../components/ui/Button.jsx';

/**
 * Pay a supplier. Shared by the outlet (base = { supplierId }) and the chain
 * console (base = { chainSupplierId }). The server's preview decides the default
 * oldest-first split; unticking a bill switches to an explicit list of the
 * still-ticked bills. Whatever is not on a bill stays as an advance.
 */
const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const day = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const todayYmd = () => new Date().toLocaleDateString('en-CA');

export default function PaySheet({ open, title, base, preview, submit, allowReserve = false, onClose, onPaid }) {
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState('cash');
  const [cashSource, setCashSource] = useState('drawer');
  const [date, setDate] = useState(todayYmd());
  const [note, setNote] = useState('');
  const [plan, setPlan] = useState(null);
  const [unticked, setUnticked] = useState(new Set());
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const amt = Number(amount);
  const explicit = useMemo(() => {
    if (!plan || unticked.size === 0) return undefined;
    let left = Math.round(amt * 100);
    const out = [];
    for (const b of [...plan.bills].sort((x, y) => new Date(x.occurredAt) - new Date(y.occurredAt))) {
      if (unticked.has(b.expenseId) || left <= 0) continue;
      const take = Math.min(Math.round(b.due * 100), left);
      out.push({ expenseId: b.expenseId, amount: take / 100 });
      left -= take;
    }
    return out;
  }, [plan, unticked, amt]);

  useEffect(() => {
    if (!open || !(amt > 0)) { setPlan(null); return undefined; }
    const t = setTimeout(() => {
      preview({ ...base, amount: amt, mode, ...(explicit ? { allocations: explicit } : {}) })
        .then((p) => { setPlan(p); setError(''); })
        .catch((e) => setError(e?.response?.data?.error || 'Could not work out the bills'));
    }, 250);
    return () => clearTimeout(t);
  }, [open, amt, mode, explicit, base, preview]);

  if (!open) return null;
  const allocated = new Map((plan?.allocations || []).map((a) => [a.expenseId, a.amount]));

  async function pay() {
    if (!(amt > 0)) { setError('Enter the amount paid'); return; }
    setSaving(true); setError('');
    try {
      const paidAt = date === todayYmd() ? undefined : new Date(`${date}T12:00:00`).toISOString();
      await submit({ ...base, amount: amt, mode, ...(mode === 'cash' && allowReserve ? { cashSource } : {}), ...(paidAt ? { paidAt } : {}), note: note.trim(), ...(explicit ? { allocations: explicit } : {}) });
      onPaid?.();
    } catch (e) {
      setError(e?.response?.data?.error || 'Could not record the payment');
    } finally { setSaving(false); }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 sm:items-center" role="dialog" aria-modal="true" aria-label={title}>
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-gray-500 hover:bg-gray-100">
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" /></svg>
          </button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-gray-800">Amount</span>
            <input aria-label="Amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))}
              className="w-full rounded-lg border border-gray-300 px-3 py-2" />
          </label>
          <label className="block text-sm">
            <span className="mb-1 block font-medium text-gray-800">Date</span>
            <input type="date" aria-label="Date" value={date} max={todayYmd()} onChange={(e) => setDate(e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2" />
          </label>
          <label className="block text-sm sm:col-span-2">
            <span className="mb-1 block font-medium text-gray-800">Paid by</span>
            <select aria-label="Paid by" value={mode === 'cash' ? `cash:${cashSource}` : mode}
              onChange={(e) => { const [m, s] = e.target.value.split(':'); setMode(m); if (s) setCashSource(s); }}
              className="w-full rounded-lg border border-gray-300 px-3 py-2">
              <option value="cash:drawer">{allowReserve ? 'Cash from drawer' : 'Cash'}</option>
              {allowReserve && <option value="cash:reserve">Cash from reserve</option>}
              <option value="upi">UPI</option>
              <option value="bank">Bank transfer</option>
              <option value="card">Card</option>
            </select>
          </label>
          <label className="block text-sm sm:col-span-2">
            <span className="mb-1 block font-medium text-gray-800">Note</span>
            <input aria-label="Note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className="w-full rounded-lg border border-gray-300 px-3 py-2" />
          </label>
        </div>

        {plan && (
          <div className="mt-4">
            <p className="mb-2 text-sm font-medium text-gray-800">Bills this clears</p>
            {plan.bills.length === 0 && <p className="text-sm text-gray-500">No unpaid bills.</p>}
            <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
              {[...plan.bills].sort((x, y) => new Date(x.occurredAt) - new Date(y.occurredAt)).map((b) => {
                const ticked = !unticked.has(b.expenseId);
                const label = `Bill of ${new Date(b.occurredAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }).replace(/\.$/, '')}`;
                return (
                  <li key={b.expenseId} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                    <label className="flex items-center gap-2">
                      <input type="checkbox" aria-label={`${label} ${inr(b.due)}`} checked={ticked}
                        onChange={() => setUnticked((s) => { const n = new Set(s); if (n.has(b.expenseId)) n.delete(b.expenseId); else n.add(b.expenseId); return n; })} />
                      <span>{day(b.occurredAt)} · due {inr(b.due)}{b.pending && <span className="ml-1 text-amber-700">(awaiting approval)</span>}</span>
                    </label>
                    <span className="font-medium">{allocated.has(b.expenseId) ? inr(allocated.get(b.expenseId)) : '—'}</span>
                  </li>
                );
              })}
            </ul>
            {plan.unallocated > 0 && <p className="mt-2 text-sm text-gray-600">{inr(plan.unallocated)} stays as advance with this supplier.</p>}
          </div>
        )}

        {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={pay} disabled={saving || !(amt > 0)}>{saving ? 'Saving...' : `Pay ${inr(amt)}`}</Button>
        </div>
      </div>
    </div>
  );
}
```

Note on the test: the checkbox label is `"Bill of 1 Sept ₹500"` — `toLocaleDateString('en-IN', { day:'numeric', month:'short' })` yields "1 Sept" in Node 22's ICU; if your runtime yields "1 Sep", loosen the regex in the test to `/Bill of 1 Sep/`.

```jsx
// client/src/pages/owner/expenses/suppliers/SuppliersTab.jsx
import { useCallback, useEffect, useState } from 'react';
import { getSupplierDues } from '../../../../api/supplierCredit.js';
import SupplierAccount from './SupplierAccount.jsx';

const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;

/** Outlet: who we owe, most first. Tap a supplier to open its account. */
export default function SuppliersTab({ restaurantId, canVoid }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null);

  const load = useCallback(() => {
    getSupplierDues(restaurantId).then((d) => setRows(d.suppliers || [])).catch((e) => setError(e?.response?.data?.error || 'Could not load suppliers'));
  }, [restaurantId]);
  useEffect(() => { load(); }, [load]);

  if (open) return <SupplierAccount restaurantId={restaurantId} supplier={open} canVoid={canVoid} onBack={() => { setOpen(null); load(); }} />;
  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!rows) return <p className="text-sm text-gray-500">Loading…</p>;
  if (!rows.length) return <p className="rounded-xl bg-white p-6 text-center text-sm text-gray-500 shadow-sm">Nothing owed to any supplier.</p>;

  const total = rows.reduce((s, r) => s + r.due, 0);
  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-600">Owed to suppliers: <span className="font-semibold text-gray-900">{inr(total)}</span></p>
      <ul className="divide-y divide-gray-100 overflow-hidden rounded-xl bg-white shadow-sm">
        {rows.map((r) => (
          <li key={`${r.supplierId}`}>
            <button type="button" disabled={!r.supplierId} onClick={() => setOpen(r)}
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-gray-50 disabled:cursor-default">
              <div className="min-w-0">
                <p className="truncate font-medium text-gray-900">{r.name}</p>
                <p className="text-xs text-gray-500">
                  {r.billCount} unpaid bill{r.billCount === 1 ? '' : 's'}
                  {r.oldestUnpaidAt ? ` · oldest ${new Date(r.oldestUnpaidAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : ''}
                  {r.pendingCount > 0 ? ` · ${r.pendingCount} awaiting approval` : ''}
                  {r.advance > 0 ? ` · advance ${inr(r.advance)}` : ''}
                </p>
              </div>
              <span className="shrink-0 font-semibold text-gray-900">{inr(r.due)}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
```

```jsx
// client/src/pages/owner/expenses/suppliers/SupplierAccount.jsx
import { useCallback, useEffect, useState } from 'react';
import Button from '../../../../components/ui/Button.jsx';
import PaySheet from './PaySheet.jsx';
import { getSupplierStatement, previewSupplierPayment, createSupplierPayment, voidSupplierPayment } from '../../../../api/supplierCredit.js';
import { downloadStatementPdf, downloadStatementXlsx } from '../purchases/purchaseExport.js';

const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const STATUS = { unpaid: ['Unpaid', 'bg-red-50 text-red-700'], part_paid: ['Part paid', 'bg-amber-50 text-amber-700'], paid: ['Paid', 'bg-green-50 text-green-700'] };

/** One supplier's passbook: bills and payments by date with a running balance. */
export default function SupplierAccount({ restaurantId, supplier, canVoid, onBack }) {
  const [st, setSt] = useState(null);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    getSupplierStatement(restaurantId, supplier.supplierId).then(setSt).catch((e) => setError(e?.response?.data?.error || 'Could not load the statement'));
  }, [restaurantId, supplier.supplierId]);
  useEffect(() => { load(); }, [load]);

  const doVoid = async (id) => {
    const reason = window.prompt('Why void this payment?') || '';
    if (!reason.trim()) return;
    try { await voidSupplierPayment(restaurantId, id, reason.trim()); load(); }
    catch (e) { setError(e?.response?.data?.error || 'Could not void'); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-sm text-gray-600 hover:text-gray-900">
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 4l-6 6 6 6" /></svg>Suppliers
        </button>
        <div className="flex gap-2">
          {st && <Button variant="secondary" size="sm" onClick={() => downloadStatementXlsx(supplier.name, st)}>Excel</Button>}
          {st && <Button variant="secondary" size="sm" onClick={() => downloadStatementPdf(supplier.name, st)}>PDF</Button>}
          <Button size="sm" onClick={() => setPaying(true)}>Pay</Button>
        </div>
      </div>
      <div className="rounded-xl bg-white p-4 shadow-sm">
        <p className="text-lg font-semibold text-gray-900">{supplier.name}</p>
        <p className="text-sm text-gray-600">Owed {inr(supplier.due)}{supplier.advance > 0 ? ` · advance ${inr(supplier.advance)}` : ''}</p>
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {st && (
        <div className="overflow-x-auto rounded-xl bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-gray-100 text-left text-xs uppercase tracking-wider text-gray-400">
              <th className="px-3 py-2">Date</th><th className="px-3 py-2">Entry</th><th className="px-3 py-2 text-right">Bill</th><th className="px-3 py-2 text-right">Paid</th><th className="px-3 py-2 text-right">Balance</th><th className="px-3 py-2" />
            </tr></thead>
            <tbody className="divide-y divide-gray-50">
              {st.rows.map((r) => (
                <tr key={`${r.kind}-${r.id}`}>
                  <td className="whitespace-nowrap px-3 py-2 text-gray-500">{new Date(r.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</td>
                  <td className="px-3 py-2">
                    {r.kind === 'bill' ? (
                      <span className="inline-flex items-center gap-2">Credit bill
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS[r.status]?.[1] || ''}`}>{STATUS[r.status]?.[0] || r.status}</span>
                        {r.pending && <span className="text-[11px] text-amber-700">awaiting approval</span>}
                      </span>
                    ) : (<span>Payment · {r.mode}{r.headOffice ? ' · head office' : ''}{r.note ? ` · ${r.note}` : ''}</span>)}
                  </td>
                  <td className="px-3 py-2 text-right">{r.kind === 'bill' ? inr(r.amount) : ''}</td>
                  <td className="px-3 py-2 text-right">{r.kind === 'payment' ? inr(r.amount) : ''}</td>
                  <td className="px-3 py-2 text-right font-medium">{inr(r.balance)}</td>
                  <td className="px-3 py-2 text-right">{r.kind === 'payment' && !r.headOffice && canVoid && (
                    <button type="button" onClick={() => doVoid(r.id)} className="text-xs text-gray-500 hover:text-red-600">Void</button>
                  )}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <PaySheet open={paying} title={`Pay ${supplier.name}`} base={{ supplierId: supplier.supplierId }} allowReserve
        preview={(b) => previewSupplierPayment(restaurantId, b)} submit={(b) => createSupplierPayment(restaurantId, b)}
        onClose={() => setPaying(false)} onPaid={() => { setPaying(false); load(); }} />
    </div>
  );
}
```

`window.prompt` here is a real browser dialog in the owner's own UI, not an automation concern; it matches how `ExpenseLedger` asks for a void reason (check that file and reuse its pattern if it uses an in-page input instead).

In `ExpensesPage.jsx`: import `useRestaurant` (same hook `RecordExpenseForm.jsx` uses — copy its import line), `SuppliersTab` and `PurchasesView` (Task 12). Add:

```jsx
  const restaurant = useRestaurant();
  const creditOn = restaurant?.flags?.supplierCredit === true;
  const isManager = user?.role === 'manager';
```

Tabs:

```jsx
        {creditOn && <TabBtn active={tab === 'suppliers'} onClick={() => setTab('suppliers')}>Suppliers</TabBtn>}
        {creditOn && <TabBtn active={tab === 'purchases'} onClick={() => setTab('purchases')}>Purchases</TabBtn>}
        {(isOwner || (creditOn && isManager)) && <TabBtn active={tab === 'approvals'} onClick={() => setTab('approvals')}>Approvals</TabBtn>}
```

(replace the existing Approvals tab line), bodies:

```jsx
      {tab === 'suppliers' && creditOn && <SuppliersTab restaurantId={restaurantId} canVoid={['owner', 'manager'].includes(user?.role)} />}
      {tab === 'purchases' && creditOn && <PurchasesView load={(p) => getPurchases(restaurantId, p)} />}
      {tab === 'approvals' && (isOwner || (creditOn && isManager)) && <ApprovalsPanel restaurantId={restaurantId} canEditThreshold={isOwner} />}
```

- [ ] **Step 4: Run tests**

Run: `cd client && npx vitest run src/pages/owner/expenses`
Expected: PASS for the new tests; existing expenses tests unchanged.

- [ ] **Step 5: Commit**

```bash
git add client/src/api/supplierCredit.js client/src/pages/owner/expenses/suppliers client/src/pages/owner/expenses/ExpensesPage.jsx
git commit -m "feat(supplier-credit): outlet Suppliers tab, account statement, Pay sheet

Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>"
```

(Task 10 imports `purchaseExport.js` and `PurchasesView` from Task 12. Implement Task 12 before running the app; tests here mock nothing from those files, so if vitest fails to resolve them, create empty stubs `export function downloadStatementPdf() {}` / `export function downloadStatementXlsx() {}` and `export default function PurchasesView() { return null; }` in this task and replace them in Task 12.)

---

### Task 11: Record form, ledger pills and approvals for credit

**Files:**
- Modify: `client/src/pages/owner/expenses/RecordExpenseForm.jsx`, `ExpenseLedger.jsx`, `ApprovalsPanel.jsx`
- Test: `client/src/pages/owner/expenses/__tests__/creditRecord.test.jsx`

**Interfaces:**
- Consumes: `restaurant.flags.supplierCredit`; server `credit.status`, `approval.status`.
- Produces: credit + flag on → submit blocked with "Pick the supplier for a credit purchase" until a saved supplier is chosen; after a pending save, a notice "Saved — waiting for approval". Ledger rows with `credit` show a pill. `ApprovalsPanel` gets `canEditThreshold` prop (threshold editor hidden for managers) and a "Credit" tag on `paymentMode === 'credit'` rows.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/expenses/__tests__/creditRecord.test.jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import ApprovalsPanel from '../ApprovalsPanel.jsx';
import { creditPill } from '../ExpenseLedger.jsx';

vi.mock('../../../../api/expenses.js', () => ({
  listPending: vi.fn(async () => ({ data: { expenses: [{ _id: 'e1', type: 'expense', amount: 300, paymentMode: 'credit', paidTo: 'Vasundhra', occurredAt: '2026-09-20T06:00:00Z', category: { name: 'Dairy' }, recordedBy: { name: 'Mgr' } }] } })),
  approveExpense: vi.fn(), rejectExpense: vi.fn(),
  getExpenseSettings: vi.fn(async () => ({ data: { approvalThreshold: 2000 } })), updateExpenseSettings: vi.fn(),
}));

describe('credit in expenses screens', () => {
  it('approvals tag credit rows and hide the threshold for managers', async () => {
    render(<ApprovalsPanel restaurantId="r1" canEditThreshold={false} />);
    expect(await screen.findByText('Credit')).toBeInTheDocument();
    expect(screen.queryByText(/approval threshold|need your approval/i)).toBeNull();
  });

  it('creditPill labels each state', () => {
    expect(creditPill({ paymentMode: 'credit', credit: { status: 'part_paid' } }).label).toBe('Part paid');
    expect(creditPill({ paymentMode: 'credit' }).label).toBe('Unpaid');
    expect(creditPill({ paymentMode: 'cash' })).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/expenses/__tests__/creditRecord.test.jsx`
Expected: FAIL — `creditPill` not exported; threshold text present.

- [ ] **Step 3: Implement**

`ExpenseLedger.jsx` — add and export:

```jsx
const CREDIT_PILLS = { unpaid: ['Unpaid', 'bg-red-50 text-red-700 border-red-200'], part_paid: ['Part paid', 'bg-amber-50 text-amber-700 border-amber-200'], paid: ['Paid', 'bg-green-50 text-green-700 border-green-200'] };
/** Credit bill status pill, or null for a non-credit row. */
export function creditPill(e) {
  if (e?.paymentMode !== 'credit' || e?.type !== undefined && e.type !== 'expense') return null;
  const [label, cls] = CREDIT_PILLS[e.credit?.status || 'unpaid'];
  return { label, cls };
}
```

and where each row renders its mode/approval badge, render:

```jsx
{(() => { const p = creditPill(e); return p ? <span className={`ml-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${p.cls}`}>{p.label}</span> : null; })()}
```

(Note: the test calls `creditPill({ paymentMode: 'credit' })` without `type` — the guard treats a missing `type` as an expense.)

`ApprovalsPanel.jsx` — signature `export default function ApprovalsPanel({ restaurantId, canEditThreshold = true })`; wrap the threshold block (the `<p>` at line ~71 and its input/save) in `{canEditThreshold && (...)}`; don't call `getExpenseSettings` when `!canEditThreshold`. In each pending row, after the amount, add:

```jsx
{r.paymentMode === 'credit' && <span className="ml-2 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">Credit</span>}
```

`RecordExpenseForm.jsx` — next to `const isV2 = ...`:

```jsx
  const creditOn = restaurant?.flags?.supplierCredit === true;
  const [notice, setNotice] = useState('');
```

At the top of the submit handler (before building `body`):

```jsx
    if (creditOn && paymentMode === 'credit' && !supplierId) {
      setError('Pick the supplier for a credit purchase');
      return;
    }
```

(use the form's existing error state setter name). After a successful create, before `onCreated`:

```jsx
      if (created?.approval?.status === 'pending') setNotice('Saved — waiting for approval');
```

(`created` = the `res.data` of `createExpense`; adapt to the variable the form uses), render `{notice && <p className="text-sm text-amber-700">{notice}</p>}` near the submit button, and when `creditOn && paymentMode === 'credit'` show under the VendorPicker: `<p className="text-xs text-gray-500">Credit purchases need a saved supplier, so the amount owed has someone to belong to.</p>`.

- [ ] **Step 4: Run tests**

Run: `cd client && npx vitest run src/pages/owner/expenses`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/expenses/RecordExpenseForm.jsx client/src/pages/owner/expenses/ExpenseLedger.jsx client/src/pages/owner/expenses/ApprovalsPanel.jsx client/src/pages/owner/expenses/__tests__/creditRecord.test.jsx
git commit -m "feat(supplier-credit): credit needs a supplier, status pills, Credit tag on approvals

Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>"
```

---

### Task 12: Purchases view and downloads (shared outlet/chain)

**Files:**
- Create: `client/src/pages/owner/expenses/purchases/PurchasesView.jsx`, `purchaseExport.js`
- Test: `client/src/pages/owner/expenses/purchases/__tests__/PurchasesView.test.jsx`, `purchaseExport.test.js`

**Interfaces:**
- Consumes: `getPurchases` / `getChainPurchases` (Task 10 API) via a `load(params) → Promise<payload>` prop.
- Produces:
  - `<PurchasesView load showBranch={false} title="Purchases" />`
  - `periodRange(key, now = new Date()) → { from, to }` for `'today'|'week'|'month'` (`YYYY-MM-DD`, local; week starts Monday)
  - `buildPurchaseWorkbook(payload) → XLSX.WorkBook` (sheets `Lines`, `Item summary`), `downloadPurchasesXlsx(payload, name)`, `downloadPurchasesPdf(payload, name)`, `downloadStatementXlsx(name, statement)`, `downloadStatementPdf(name, statement)`.

- [ ] **Step 1: Write the failing tests**

```js
// client/src/pages/owner/expenses/purchases/__tests__/purchaseExport.test.js
import { describe, it, expect } from 'vitest';
import { periodRange, buildPurchaseWorkbook } from '../purchaseExport.js';

describe('purchaseExport', () => {
  it('periodRange: today, Monday-start week, month', () => {
    const now = new Date(2026, 9, 7, 15); // Wed 7 Oct 2026
    expect(periodRange('today', now)).toEqual({ from: '2026-10-07', to: '2026-10-07' });
    expect(periodRange('week', now)).toEqual({ from: '2026-10-05', to: '2026-10-07' });
    expect(periodRange('month', now)).toEqual({ from: '2026-10-01', to: '2026-10-07' });
  });

  it('workbook has a lines sheet and an item summary sheet', () => {
    const wb = buildPurchaseWorkbook({
      rows: [{ at: '2026-10-01T06:00:00Z', supplierName: 'Rohit', item: 'Milk', quantity: 10, unit: 'litre', amount: 660, unitPrice: 66, mode: 'credit', creditStatus: 'unpaid', branchName: 'Virar' }],
      summary: [{ item: 'Milk', unit: 'litre', quantity: 10, spend: 660, avgPrice: 66, lastPrice: 66, prevAvgPrice: 62, changePct: 6.45 }],
    });
    expect(wb.SheetNames).toEqual(['Lines', 'Item summary']);
    expect(wb.Sheets.Lines.A1.v).toBe('Date');
    expect(wb.Sheets['Item summary'].H2.v).toBe(6.45);
  });
});
```

```jsx
// client/src/pages/owner/expenses/purchases/__tests__/PurchasesView.test.jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PurchasesView from '../PurchasesView.jsx';

const payload = {
  rows: [{ expenseId: 'e1', at: '2026-10-01T06:00:00Z', supplierName: 'Rohit', item: 'Milk', quantity: 10, unit: 'litre', amount: 660, unitPrice: 66, mode: 'credit', creditStatus: 'unpaid', pending: false }],
  total: 1, page: 1, pages: 1,
  summary: [{ item: 'Milk', unit: 'litre', quantity: 10, spend: 660, avgPrice: 66, lastPrice: 66, prevAvgPrice: 62, changePct: 6.45 }],
};

describe('PurchasesView', () => {
  it('loads this month, shows price per unit and the change vs last period', async () => {
    const load = vi.fn(async () => payload);
    render(<PurchasesView load={load} />);
    expect(await screen.findByText('₹66 / litre')).toBeInTheDocument();
    expect(screen.getByText('+6.45%')).toBeInTheDocument();
    expect(load.mock.calls[0][0].from).toMatch(/^\d{4}-\d{2}-01$/);
  });

  it('switching to Today reloads with today', async () => {
    const user = userEvent.setup();
    const load = vi.fn(async () => payload);
    render(<PurchasesView load={load} />);
    await screen.findByText('Milk', { selector: 'td' });
    await user.click(screen.getByRole('button', { name: 'Today' }));
    await waitFor(() => expect(load.mock.calls.at(-1)[0].from).toBe(load.mock.calls.at(-1)[0].to));
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd client && npx vitest run src/pages/owner/expenses/purchases`
Expected: FAIL — modules not found.

- [ ] **Step 3: Implement**

```js
// client/src/pages/owner/expenses/purchases/purchaseExport.js
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Local-calendar ranges for the Today / This week / This month buttons. Week starts Monday. */
export function periodRange(key, now = new Date()) {
  const to = ymd(now);
  if (key === 'today') return { from: to, to };
  if (key === 'week') {
    const d = new Date(now); const back = (d.getDay() + 6) % 7; d.setDate(d.getDate() - back);
    return { from: ymd(d), to };
  }
  return { from: ymd(new Date(now.getFullYear(), now.getMonth(), 1)), to };
}

const day = (iso) => new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
const STATUS = { unpaid: 'Unpaid', part_paid: 'Part paid', paid: 'Paid' };

export function buildPurchaseWorkbook(payload) {
  const lines = (payload.rows || []).map((r) => ({
    Date: day(r.at), ...(r.branchName != null ? { Outlet: r.branchName } : {}), Supplier: r.supplierName, Item: r.item,
    Quantity: r.quantity, Unit: r.unit, Amount: r.amount, 'Price per unit': r.unitPrice, 'Paid by': r.mode,
    Status: r.creditStatus ? STATUS[r.creditStatus] : '',
  }));
  const summary = (payload.summary || []).map((s) => ({
    Item: s.item, Unit: s.unit, Quantity: s.quantity, Spend: s.spend, 'Average price': s.avgPrice,
    'Last price': s.lastPrice, 'Previous average': s.prevAvgPrice, 'Change %': s.changePct,
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(lines.length ? lines : [{ Date: '' }]), 'Lines');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary.length ? summary : [{ Item: '' }]), 'Item summary');
  return wb;
}

export function downloadPurchasesXlsx(payload, name) { XLSX.writeFile(buildPurchaseWorkbook(payload), `${name}.xlsx`); }

const rs = (n) => (n == null ? '' : `Rs. ${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);

export function downloadPurchasesPdf(payload, name) {
  const doc = new jsPDF({ orientation: 'landscape' });
  doc.setFontSize(14); doc.text(name, 14, 14);
  autoTable(doc, {
    startY: 20, head: [['Item', 'Unit', 'Qty', 'Spend', 'Avg price', 'Last price', 'Change']],
    body: (payload.summary || []).map((s) => [s.item, s.unit, s.quantity, rs(s.spend), rs(s.avgPrice), rs(s.lastPrice), s.changePct == null ? '' : `${s.changePct}%`]),
  });
  autoTable(doc, {
    startY: doc.lastAutoTable.finalY + 8,
    head: [['Date', ...(payload.rows?.[0]?.branchName != null ? ['Outlet'] : []), 'Supplier', 'Item', 'Qty', 'Amount', 'Per unit', 'Paid by', 'Status']],
    body: (payload.rows || []).map((r) => [day(r.at), ...(r.branchName != null ? [r.branchName] : []), r.supplierName, r.item, `${r.quantity} ${r.unit}`, rs(r.amount), rs(r.unitPrice), r.mode, r.creditStatus ? STATUS[r.creditStatus] : '']),
  });
  doc.save(`${name}.pdf`);
}

export function downloadStatementXlsx(name, st) {
  const rows = (st.rows || []).map((r) => ({
    Date: day(r.at), ...(r.branchName != null ? { Outlet: r.branchName } : {}),
    Entry: r.kind === 'bill' ? `Credit bill (${STATUS[r.status] || r.status})` : `Payment (${r.mode})`,
    Bill: r.kind === 'bill' ? r.amount : '', Paid: r.kind === 'payment' ? r.amount : '', Balance: r.balance,
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ Date: '' }]), 'Statement');
  XLSX.writeFile(wb, `${name} statement.xlsx`);
}

export function downloadStatementPdf(name, st) {
  const doc = new jsPDF();
  doc.setFontSize(14); doc.text(`${name} — statement`, 14, 14);
  doc.setFontSize(10); doc.text(`Balance owed: ${rs(st.closing)}${st.advance > 0 ? `   Advance: ${rs(st.advance)}` : ''}`, 14, 21);
  autoTable(doc, {
    startY: 26, head: [['Date', 'Entry', 'Bill', 'Paid', 'Balance']],
    body: (st.rows || []).map((r) => [day(r.at), r.kind === 'bill' ? `Credit bill (${STATUS[r.status] || r.status})` : `Payment (${r.mode})`, r.kind === 'bill' ? rs(r.amount) : '', r.kind === 'payment' ? rs(r.amount) : '', rs(r.balance)]),
  });
  doc.save(`${name} statement.pdf`);
}
```

```jsx
// client/src/pages/owner/expenses/purchases/PurchasesView.jsx
import { useCallback, useEffect, useState } from 'react';
import Button from '../../../../components/ui/Button.jsx';
import { periodRange, downloadPurchasesXlsx, downloadPurchasesPdf } from './purchaseExport.js';

const inr = (n) => (n == null ? '—' : `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
const PERIODS = [{ key: 'today', label: 'Today' }, { key: 'week', label: 'This week' }, { key: 'month', label: 'This month' }];
const MODES = [['', 'Any payment'], ['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['bank', 'Bank'], ['credit', 'Credit']];

/** What was bought, at what price. `load(params)` returns the API payload (outlet or chain). */
export default function PurchasesView({ load, showBranch = false, title = 'Purchases' }) {
  const [period, setPeriod] = useState('month');
  const [range, setRange] = useState(periodRange('month'));
  const [item, setItem] = useState('');
  const [mode, setMode] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const params = { ...range, ...(item.trim() ? { item: item.trim() } : {}), ...(mode ? { mode } : {}) };
  const fetchPage = useCallback(() => {
    setError('');
    load({ ...params, page }).then(setData).catch((e) => setError(e?.response?.data?.error || 'Could not load purchases'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.from, range.to, item, mode, page, load]);
  useEffect(() => { const t = setTimeout(fetchPage, item ? 300 : 0); return () => clearTimeout(t); }, [fetchPage, item]);

  const pick = (k) => { setPeriod(k); setRange(periodRange(k)); setPage(1); };
  const exportAs = async (kind) => {
    setBusy(true);
    try {
      const all = await load({ ...params, all: '1' });
      const name = `${title} ${range.from} to ${range.to}`;
      if (kind === 'xlsx') downloadPurchasesXlsx(all, name); else downloadPurchasesPdf(all, name);
      if (all.capped) setError('Only the first 5,000 lines were downloaded — narrow the dates for the rest.');
    } catch (e) { setError(e?.response?.data?.error || 'Download failed'); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-xl border border-gray-200 bg-gray-50 p-1">
          {PERIODS.map((p) => (
            <button key={p.key} type="button" onClick={() => pick(p.key)}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium ${period === p.key ? 'bg-white text-orange-600 shadow-sm' : 'text-gray-600'}`}>{p.label}</button>
          ))}
        </div>
        <input type="date" aria-label="From" value={range.from} onChange={(e) => { setPeriod('custom'); setRange((r) => ({ ...r, from: e.target.value })); setPage(1); }} className="rounded-lg border border-gray-300 px-2 py-1.5 text-sm" />
        <input type="date" aria-label="To" value={range.to} onChange={(e) => { setPeriod('custom'); setRange((r) => ({ ...r, to: e.target.value })); setPage(1); }} className="rounded-lg border border-gray-300 px-2 py-1.5 text-sm" />
        <input aria-label="Item" placeholder="Item" value={item} onChange={(e) => { setItem(e.target.value); setPage(1); }} className="rounded-lg border border-gray-300 px-2 py-1.5 text-sm" />
        <select aria-label="Payment" value={mode} onChange={(e) => { setMode(e.target.value); setPage(1); }} className="rounded-lg border border-gray-300 px-2 py-1.5 text-sm">
          {MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <div className="ml-auto flex gap-2">
          <Button variant="secondary" size="sm" disabled={busy || !data?.total} onClick={() => exportAs('xlsx')}>Excel</Button>
          <Button variant="secondary" size="sm" disabled={busy || !data?.total} onClick={() => exportAs('pdf')}>PDF</Button>
        </div>
      </div>
      {showBranch && <p className="text-xs text-gray-500">Items are matched across outlets by name.</p>}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {data && (
        <>
          <div className="overflow-x-auto rounded-xl bg-white shadow-sm">
            <table className="w-full text-sm">
              <thead><tr className="border-b border-gray-100 text-left text-xs uppercase tracking-wider text-gray-400">
                <th className="px-3 py-2">Item</th><th className="px-3 py-2 text-right">Bought</th><th className="px-3 py-2 text-right">Spend</th><th className="px-3 py-2 text-right">Average</th><th className="px-3 py-2 text-right">Last</th><th className="px-3 py-2 text-right">vs before</th>
              </tr></thead>
              <tbody className="divide-y divide-gray-50">
                {data.summary.map((s) => (
                  <tr key={`${s.item}|${s.unit}`}>
                    <td className="px-3 py-2 font-medium">{s.item}</td>
                    <td className="px-3 py-2 text-right">{s.quantity} {s.unit}</td>
                    <td className="px-3 py-2 text-right">{inr(s.spend)}</td>
                    <td className="px-3 py-2 text-right">{inr(s.avgPrice)} / {s.unit}</td>
                    <td className="px-3 py-2 text-right">{inr(s.lastPrice)}</td>
                    <td className={`px-3 py-2 text-right ${s.changePct > 0 ? 'text-red-600' : s.changePct < 0 ? 'text-green-600' : 'text-gray-500'}`}>
                      {s.changePct == null ? '—' : `${s.changePct > 0 ? '+' : ''}${s.changePct}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="overflow-x-auto rounded-xl bg-white shadow-sm">
            <table className="w-full text-sm">
              <thead><tr className="border-b border-gray-100 text-left text-xs uppercase tracking-wider text-gray-400">
                <th className="px-3 py-2">Date</th>{showBranch && <th className="px-3 py-2">Outlet</th>}<th className="px-3 py-2">Supplier</th><th className="px-3 py-2">Item</th><th className="px-3 py-2 text-right">Qty</th><th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2 text-right">Per unit</th><th className="px-3 py-2">Paid by</th>
              </tr></thead>
              <tbody className="divide-y divide-gray-50">
                {data.rows.map((r, i) => (
                  <tr key={`${r.expenseId}-${i}`}>
                    <td className="whitespace-nowrap px-3 py-2 text-gray-500">{new Date(r.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</td>
                    {showBranch && <td className="px-3 py-2">{r.branchName}</td>}
                    <td className="px-3 py-2">{r.supplierName || '—'}</td>
                    <td className="px-3 py-2">{r.item}</td>
                    <td className="px-3 py-2 text-right">{r.quantity} {r.unit}</td>
                    <td className="px-3 py-2 text-right">{inr(r.amount)}</td>
                    <td className="px-3 py-2 text-right">{r.unitPrice == null ? '—' : `${inr(r.unitPrice)} / ${r.unit}`}</td>
                    <td className="px-3 py-2">{r.mode}{r.creditStatus ? ` · ${{ unpaid: 'Unpaid', part_paid: 'Part paid', paid: 'Paid' }[r.creditStatus]}` : ''}{r.pending ? ' · awaiting approval' : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.pages > 1 && (
            <div className="flex items-center justify-end gap-2 text-sm">
              <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
              <span>Page {data.page} of {data.pages}</span>
              <Button variant="secondary" size="sm" disabled={page >= data.pages} onClick={() => setPage((p) => p + 1)}>Next</Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
```

Note: in the summary table the "Average" cell for Milk renders `₹66 / litre`; the test's `findByText('₹66 / litre')` may match both the summary and the line's "Per unit" cell — if so, use `findAllByText(...)` and assert length ≥ 1.

- [ ] **Step 4: Run tests**

Run: `cd client && npx vitest run src/pages/owner/expenses/purchases`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/expenses/purchases
git commit -m "feat(supplier-credit): purchases view with item price summary and Excel/PDF downloads

Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>"
```

---

### Task 13: Chain console — Suppliers and Purchases tabs, Credit tag, head-office cash line

**Files:**
- Create: `client/src/components/group/finance/SuppliersTab.jsx`, `PurchasesTab.jsx`
- Modify: `client/src/pages/group/GroupFinance.jsx` (TABS + TabIcon), `client/src/components/group/finance/ApprovalsTab.jsx`, `CashTab.jsx`
- Test: `client/src/components/group/finance/__tests__/SuppliersTab.test.jsx`

**Interfaces:**
- Consumes: chain API (Task 10), `PaySheet` (Task 10), `PurchasesView` + `downloadStatement*` (Task 12).
- Produces: GroupFinance tabs `suppliers` ("Suppliers") and `purchases` ("Purchases"); `ApprovalsTab` shows "Credit" when `row.isCredit`; `CashTab` shows "Paid to suppliers (head office)" from `payload.headOffice` and a per-branch "Supplier payments" figure from `cashOutSupplier`.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/components/group/finance/__tests__/SuppliersTab.test.jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const createChainSupplier = vi.fn(async () => ({}));
vi.mock('../../../../api/supplierCredit.js', () => ({
  getChainSuppliers: vi.fn(async () => ({
    chainSuppliers: [{ id: 'c1', name: 'Hyperpure', due: 28012, advance: 0, links: [], byBranch: [{ restaurantId: 'r1', due: 9400 }, { restaurantId: 'r2', due: 18612 }] }],
    unlinked: [{ restaurantId: 'r1', branchName: 'Virar', supplierId: 's9', name: 'Local vendor', due: 1200 }],
  })),
  getChainSupplierSuggestions: vi.fn(async () => ({ suggestions: [{ name: 'SES Trading', links: [{ restaurantId: 'r1', supplierId: 'a', branchName: 'Cafe' }, { restaurantId: 'r2', supplierId: 'b', branchName: 'Virar' }] }] })),
  createChainSupplier: (...a) => createChainSupplier(...a),
  getChainSupplierStatement: vi.fn(), previewChainPayment: vi.fn(), createChainPayment: vi.fn(),
}));

import SuppliersTab from '../SuppliersTab.jsx';

describe('chain SuppliersTab', () => {
  it('shows chain dues, unlinked dues, and links a suggestion only when confirmed', async () => {
    const user = userEvent.setup();
    render(<SuppliersTab />);
    expect(await screen.findByText('Hyperpure')).toBeInTheDocument();
    expect(screen.getByText('₹28,012')).toBeInTheDocument();
    expect(screen.getByText(/Local vendor/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Link suppliers/ }));
    const boxes = await screen.findAllByRole('checkbox');
    boxes.forEach((b) => expect(b).not.toBeChecked());
    await user.click(boxes[0]); await user.click(boxes[1]);
    await user.click(screen.getByRole('button', { name: /Link 2 suppliers as SES Trading/ }));
    await waitFor(() => expect(createChainSupplier).toHaveBeenCalledWith({ name: 'SES Trading', links: [{ restaurantId: 'r1', supplierId: 'a' }, { restaurantId: 'r2', supplierId: 'b' }] }));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/components/group/finance/__tests__/SuppliersTab.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

```jsx
// client/src/components/group/finance/SuppliersTab.jsx
import { useCallback, useEffect, useState } from 'react';
import { getChainSuppliers, getChainSupplierSuggestions, createChainSupplier, getChainSupplierStatement, previewChainPayment, createChainPayment } from '../../../api/supplierCredit.js';
import PaySheet from '../../../pages/owner/expenses/suppliers/PaySheet.jsx';
import { downloadStatementPdf, downloadStatementXlsx } from '../../../pages/owner/expenses/purchases/purchaseExport.js';

const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;

/** Chain: what the chain owes each supplier, across outlets; link outlet suppliers; pay from head office. */
export default function SuppliersTab() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [linking, setLinking] = useState(false);
  const [paying, setPaying] = useState(null);
  const [statement, setStatement] = useState(null);

  const load = useCallback(() => { getChainSuppliers().then(setData).catch((e) => setError(e?.response?.data?.error || 'Could not load suppliers')); }, []);
  useEffect(() => { load(); }, [load]);

  const openStatement = async (c) => {
    try { setStatement({ c, st: await getChainSupplierStatement(c.id) }); } catch (e) { setError(e?.response?.data?.error || 'Could not load the statement'); }
  };

  if (error) return <p role="alert" className="text-sm text-red-600">{error}</p>;
  if (!data) return <p className="text-sm text-ledger-faint">Loading…</p>;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <p className="text-sm text-ledger-muted">Owed across outlets: <span className="font-semibold text-ledger-ink">{inr(data.chainSuppliers.reduce((s, c) => s + c.due, 0) + data.unlinked.reduce((s, u) => s + u.due, 0))}</span></p>
        <button type="button" onClick={() => setLinking(true)} className="rounded-lg border border-ledger-line bg-ledger-card px-3 py-1.5 text-sm font-medium">Link suppliers</button>
      </div>

      <ul className="divide-y divide-ledger-line overflow-hidden rounded-xl border border-ledger-line bg-ledger-card">
        {data.chainSuppliers.length === 0 && <li className="px-4 py-4 text-sm text-ledger-faint">No chain suppliers yet. Link the same supplier across outlets to pay them from head office.</li>}
        {data.chainSuppliers.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <p className="font-medium text-ledger-ink">{c.name}</p>
              <p className="text-xs text-ledger-faint">{c.byBranch.length} outlet{c.byBranch.length === 1 ? '' : 's'} owed{c.advance > 0 ? ` · advance ${inr(c.advance)}` : ''}</p>
            </div>
            <div className="flex items-center gap-3">
              <span className="font-semibold text-ledger-ink">{inr(c.due)}</span>
              <button type="button" onClick={() => openStatement(c)} className="text-sm text-ledger-muted hover:text-ledger-ink">Statement</button>
              <button type="button" onClick={() => setPaying(c)} className="rounded-lg bg-ledger-ink px-3 py-1.5 text-sm font-medium text-white">Pay</button>
            </div>
          </li>
        ))}
      </ul>

      {data.unlinked.length > 0 && (
        <div>
          <p className="mb-2 font-mono text-[11px] uppercase tracking-wider text-ledger-faint">Not linked</p>
          <ul className="divide-y divide-ledger-line rounded-xl border border-ledger-line bg-ledger-card">
            {data.unlinked.map((u) => (
              <li key={`${u.restaurantId}|${u.supplierId}`} className="flex justify-between px-4 py-2 text-sm">
                <span>{u.name} <span className="text-ledger-faint">· {u.branchName}</span></span><span className="font-medium">{inr(u.due)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {statement && (
        <div className="rounded-xl border border-ledger-line bg-ledger-card p-4">
          <div className="mb-2 flex items-center justify-between">
            <p className="font-medium">{statement.c.name} — statement</p>
            <div className="flex gap-2 text-sm">
              <button type="button" onClick={() => downloadStatementXlsx(statement.c.name, statement.st)}>Excel</button>
              <button type="button" onClick={() => downloadStatementPdf(statement.c.name, statement.st)}>PDF</button>
              <button type="button" onClick={() => setStatement(null)}>Close</button>
            </div>
          </div>
          <ul className="text-sm">
            {statement.st.rows.map((r) => (
              <li key={`${r.kind}-${r.id}`} className="flex justify-between border-t border-ledger-line py-1">
                <span>{new Date(r.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} · {r.branchName} · {r.kind === 'bill' ? 'Credit bill' : `Payment (${r.mode})`}</span>
                <span>{r.kind === 'bill' ? '+' : '−'}{inr(r.amount)} · bal {inr(r.balance)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {linking && <LinkSheet onClose={() => setLinking(false)} onLinked={() => { setLinking(false); load(); }} />}
      <PaySheet open={!!paying} title={paying ? `Pay ${paying.name} from head office` : ''} base={paying ? { chainSupplierId: paying.id } : {}}
        preview={previewChainPayment} submit={createChainPayment} onClose={() => setPaying(null)} onPaid={() => { setPaying(null); load(); }} />
    </div>
  );
}

function LinkSheet({ onClose, onLinked }) {
  const [suggestions, setSuggestions] = useState(null);
  const [picked, setPicked] = useState({});
  const [error, setError] = useState('');
  useEffect(() => { getChainSupplierSuggestions().then((d) => setSuggestions(d.suggestions || [])).catch(() => setSuggestions([])); }, []);

  const link = async (s) => {
    const links = s.links.filter((l) => picked[l.supplierId]).map((l) => ({ restaurantId: l.restaurantId, supplierId: l.supplierId }));
    try { await createChainSupplier({ name: s.name, links }); onLinked(); } catch (e) { setError(e?.response?.data?.error || 'Could not link'); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 sm:items-center" role="dialog" aria-modal="true" aria-label="Link suppliers">
      <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-5 sm:rounded-2xl">
        <h2 className="mb-1 text-lg font-semibold">Link suppliers</h2>
        <p className="mb-4 text-sm text-gray-500">These outlet suppliers share a name. Tick only the ones that really are the same supplier — "local vendor" at two outlets is usually two people.</p>
        {error && <p role="alert" className="mb-2 text-sm text-red-600">{error}</p>}
        {!suggestions && <p className="text-sm text-gray-500">Loading…</p>}
        {suggestions?.length === 0 && <p className="text-sm text-gray-500">No matching names to suggest.</p>}
        {suggestions?.map((s) => {
          const count = s.links.filter((l) => picked[l.supplierId]).length;
          return (
            <div key={s.name} className="mb-4 rounded-xl border border-gray-200 p-3">
              <p className="mb-2 font-medium">{s.name}</p>
              {s.links.map((l) => (
                <label key={l.supplierId} className="flex items-center gap-2 py-1 text-sm">
                  <input type="checkbox" checked={!!picked[l.supplierId]} onChange={() => setPicked((p) => ({ ...p, [l.supplierId]: !p[l.supplierId] }))} />
                  {l.branchName}
                </label>
              ))}
              <button type="button" disabled={count === 0} onClick={() => link(s)} className="mt-2 rounded-lg bg-gray-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40">
                {`Link ${count} supplier${count === 1 ? '' : 's'} as ${s.name}`}
              </button>
            </div>
          );
        })}
        <div className="flex justify-end"><button type="button" onClick={onClose} className="text-sm text-gray-600">Close</button></div>
      </div>
    </div>
  );
}
```

```jsx
// client/src/components/group/finance/PurchasesTab.jsx
import PurchasesView from '../../../pages/owner/expenses/purchases/PurchasesView.jsx';
import { getChainPurchases } from '../../../api/supplierCredit.js';

/** Chain purchases across outlets. Has its own date filter (ignores the Finance range bar). */
export default function PurchasesTab() {
  return <PurchasesView load={getChainPurchases} showBranch title="Chain purchases" />;
}
```

`GroupFinance.jsx` — import both; add to `TABS` after `approvals`:

```js
  { key: 'suppliers', label: 'Suppliers', Component: SuppliersTab },
  { key: 'purchases', label: 'Purchases', Component: PurchasesTab },
```

add to `TabIcon`:

```jsx
  if (tab === 'suppliers') return <svg {...common}><path d="M3 7h14v9H3z" /><path d="M7 7V4h6v3" /><path d="M7 11h6" /></svg>;
  if (tab === 'purchases') return <svg {...common}><path d="M4 4h2l2 9h7l2-6H7" /><circle cx="9" cy="16" r="1" /><circle cx="15" cy="16" r="1" /></svg>;
```

and change the footer condition to also exclude `suppliers` and `purchases` (they have their own ranges).

`ApprovalsTab.jsx` — where each pending row renders, add `{row.isCredit && <span className="ml-2 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">Credit</span>}`.

`CashTab.jsx` — below the combined stat band:

```jsx
{payload?.headOffice && (payload.headOffice.cash > 0 || payload.headOffice.bank > 0) && (
  <p className="mt-2 text-sm text-ledger-muted">Paid to suppliers (head office): {inr(payload.headOffice.cash + payload.headOffice.bank)}{payload.headOffice.cash > 0 ? ` · ${inr(payload.headOffice.cash)} cash` : ''}</p>
)}
```

and add `cashOutSupplier` as a column/secondary in the per-branch table where `cashOutExpense` is shown, labelled "Supplier payments".

- [ ] **Step 4: Run tests**

Run: `cd client && npx vitest run src/components/group/finance src/pages/group`
Expected: PASS (existing `GroupFinance.test.jsx` may assert the tab list — update it to include Suppliers and Purchases).

- [ ] **Step 5: Commit**

```bash
git add client/src/components/group/finance/SuppliersTab.jsx client/src/components/group/finance/PurchasesTab.jsx client/src/components/group/finance/__tests__/SuppliersTab.test.jsx client/src/pages/group/GroupFinance.jsx client/src/pages/group/GroupFinance.test.jsx client/src/components/group/finance/ApprovalsTab.jsx client/src/components/group/finance/CashTab.jsx
git commit -m "feat(supplier-credit): chain Suppliers and Purchases tabs, credit tag, head-office cash

Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>"
```

---

### Task 14: Cash register shows supplier payments

**Files:**
- Modify: `client/src/pages/owner/cash-register/EntriesList.jsx`, `DailyReport.jsx`, `dailyReportPdf.js`, `CloseDrawerSheet.jsx` (if it lists cash components)
- Test: `client/src/pages/owner/cash-register/__tests__/supplierPaymentRows.test.jsx`

**Interfaces:**
- Consumes: `entries[].kind === 'supplier_payment'` and `cash.supplierPayments` (current shift); `cash.supplierPayments` and `supplierPayments[]` (daily report).
- Produces: an entry row tagged "Supplier" with a minus amount; a "Paid to suppliers" line in the cash block of the daily report screen and PDF; filter type `supplier` in `EntriesList` filters.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/cash-register/__tests__/supplierPaymentRows.test.jsx
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import EntriesList from '../EntriesList.jsx';

describe('supplier payments on the cash register', () => {
  it('shows a supplier payment as money out, tagged Supplier', () => {
    render(<EntriesList entries={[{ id: 'p1', kind: 'supplier_payment', channel: 'cash', mode: 'cash', title: 'Paid Vasundhra', label: 'Paid Vasundhra', amount: 5000, at: '2026-10-07T06:00:00Z' }]} />);
    expect(screen.getByText('Paid Vasundhra')).toBeInTheDocument();
    expect(screen.getByText('Supplier')).toBeInTheDocument();
    expect(screen.getByText(/−\s?₹5,000|-₹5,000/)).toBeInTheDocument();
  });
});
```

(Check `EntriesList`'s real props in its existing test `EntriesList.test.jsx` and pass the same required props — e.g. `canOperate`, handlers — copying from that file.)

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/cash-register/__tests__/supplierPaymentRows.test.jsx`
Expected: FAIL — no "Supplier" tag.

- [ ] **Step 3: Implement**

In `EntriesList.jsx` add to the `KIND` map:

```js
  supplier_payment: { tag: 'Supplier', tone: 'text-indigo-700 bg-indigo-50' },
```

(match the shape of the existing `KIND` entries), make sure `supplier_payment` is treated as money out (not in the `isIncome` set), hide edit/void controls for it (`canOperate && e.kind !== 'sale' && e.kind !== 'supplier_payment'` — payments are voided from Expenses → Suppliers), and add a `supplier` filter option where filter types are listed (`if (type === 'supplier') return e.kind === 'supplier_payment';`).

In `DailyReport.jsx`, in the cash block after expenses/personal use:

```jsx
{report.cash.supplierPayments > 0 && <Row label="Paid to suppliers" value={-report.cash.supplierPayments} />}
```

(use the file's existing row component and sign convention), and a small list under it from `report.supplierPayments` (`name · mode · amount`, "from reserve" when `fromReserve`).

In `dailyReportPdf.js`, in the cash table body, add the same line `['Paid to suppliers', rs(-supplierPayments)]` when `> 0` (use the file's money formatter, which already avoids "₹").

- [ ] **Step 4: Run tests**

Run: `cd client && npx vitest run src/pages/owner/cash-register`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/cash-register/EntriesList.jsx client/src/pages/owner/cash-register/DailyReport.jsx client/src/pages/owner/cash-register/dailyReportPdf.js client/src/pages/owner/cash-register/__tests__/supplierPaymentRows.test.jsx
git commit -m "feat(supplier-credit): cash register and daily report show supplier payments

Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>"
```

---

### Task 15: Backfill script, docs, and switch it on for Sip & Kush (test DB)

**Files:**
- Create: `server/src/scripts/backfill-credit-status.mjs`
- Modify: `CLAUDE.md` (new subsection under "Data Model Quick Reference")
- Test: manual run against the test DB.

**Interfaces:**
- Consumes: everything above.
- Produces: idempotent script; flag on for Sip & Kush in `restrobomb_test` only.

- [ ] **Step 1: Write the script**

```js
// server/src/scripts/backfill-credit-status.mjs
/**
 * Optional, idempotent: give existing credit bills an explicit credit state
 * ({ paidAmount: 0, status: 'unpaid' }) where none exists. Bills without the
 * field already read as unpaid, so this only makes the data explicit.
 *
 *   node src/scripts/backfill-credit-status.mjs            # dry run (prod)
 *   node src/scripts/backfill-credit-status.mjs --apply    # write
 *   USE_DEV_DB=1 node src/scripts/backfill-credit-status.mjs [--apply]
 */
import 'dotenv/config';
import { MongoClient } from 'mongodb';

const APPLY = process.argv.includes('--apply');
const useDev = process.env.USE_DEV_DB === '1';
const client = new MongoClient(useDev ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI);
await client.connect();
const db = useDev ? client.db('restrobomb_test') : client.db();

const filter = { type: 'expense', paymentMode: 'credit', credit: { $exists: false } };
const byRest = await db.collection('expenses').aggregate([
  { $match: filter },
  { $group: { _id: '$restaurantId', n: { $sum: 1 }, amt: { $sum: '$amount' } } },
  { $lookup: { from: 'restaurants', localField: '_id', foreignField: '_id', as: 'r' } },
  { $sort: { n: -1 } },
]).toArray();
console.log(`${db.databaseName} — ${APPLY ? 'APPLYING' : 'DRY RUN'}: ${byRest.reduce((s, r) => s + r.n, 0)} credit bill(s)\n`);
for (const r of byRest) console.log(`${String(r.n).padStart(5)}  Rs.${Math.round(r.amt).toString().padStart(9)}  ${r.r[0]?.name || r._id}`);
if (!APPLY) { console.log('\nNothing written. Re-run with --apply.'); await client.close(); process.exit(0); }
const res = await db.collection('expenses').updateMany(filter, { $set: { credit: { paidAmount: 0, status: 'unpaid' } } });
console.log(`\nWrote: ${res.modifiedCount} bill(s).`);
await client.close();
```

- [ ] **Step 2: Run on the test DB**

Run: `cd server && USE_DEV_DB=1 node src/scripts/backfill-credit-status.mjs`
Expected: a dry-run table. Then `USE_DEV_DB=1 node src/scripts/backfill-credit-status.mjs --apply` and re-run the dry run → `0 credit bill(s)`.

- [ ] **Step 3: Switch the flag on for Sip & Kush on the test DB**

Run: `cd server && USE_DEV_DB=1 node src/scripts/set-store-flag.js supplierCredit on "Sip & Kush"` (dry run), then add `--apply`.
Expected: `ON Sip & Kush — was off`. Never run this without `USE_DEV_DB=1` in this task.

- [ ] **Step 4: Smoke test in the browser (local dev, Sip & Kush)**

Record a credit purchase as a manager (₹10) → Approvals shows it with a "Credit" tag → approve as manager → Expenses → Suppliers shows the supplier owed ₹10 → Pay ₹25 cash from drawer → bill Paid, ₹15 advance → Cash Register shows "Paid <supplier>" and expected cash fell by ₹25 → Expenses summary total unchanged → Purchases shows the line with price per unit → Excel and PDF download.

- [ ] **Step 5: Document and commit**

Add to `CLAUDE.md` under "Data Model Quick Reference":

```markdown
### Supplier credit (udhaar) and purchase ledger

Spec: `docs/superpowers/specs/2026-10-07-supplier-credit-and-purchase-ledger-design.md`. Behind `Restaurant.flags.supplierCredit` (default off).

- A **credit bill** is an `Expense { type:'expense', paymentMode:'credit' }`; `Expense.credit { paidAmount, status }` is **server-maintained only** by `services/supplierCredit/supplierCredit.service.js` — never set it from a request.
- **`SupplierPayment`** is money paid (outlet: `restaurantId+supplierId`; head office: `groupId+chainSupplierId`) with `allocations[]` to bills and `unallocated` = advance. Void, never delete. A payment is a money movement, **never an expense** — it must not appear in P&L or expense totals.
- **Every cash computation** (drawer close, current shift, daily report, cash position, `computeCashFlow`, chain cash) subtracts supplier payments via `supplierCashOut` — add a new cash computation and it must too. Not flag-gated on purpose.
- Non-owner credit entries are always `pending`; managers may approve credit bills only.
- Outlet routes live under `/:rid/expenses/...` so the cash module permission covers them.
```

```bash
git add server/src/scripts/backfill-credit-status.mjs CLAUDE.md
git commit -m "chore(supplier-credit): credit-status backfill script + CLAUDE.md notes

Co-Authored-By: Claude Opus 5.5 (1M context) <noreply@anthropic.com>"
```

---

## Self-review notes

- **Spec coverage:** §4.1 credit field/approval/edits → Tasks 1, 3, 5; §4.2 payments → Tasks 1, 2, 4; §4.3 chain supplier → Tasks 1, 7; §5.1 outlet screens → Tasks 10, 11, 12; §5.2 chain screens → Task 13; §5.3 permissions → Tasks 3, 6, 7; §6 money (six places) → Tasks 8, 14; §7 ledger → Tasks 9, 12; §8 API → Tasks 6, 7, 9 (paths per R1); §9 rollout → Tasks 1, 15; §10 testing → each task; §11 limits → no task (documentation only).
- **Types:** `ServiceError.status`, `supplierCashOut → { drawer, reserve, bank, list }`, `purchaseLedger → { rows, total, page, pages, summary, capped }`, `PaySheet` props, and API function names are used identically across tasks.
```
