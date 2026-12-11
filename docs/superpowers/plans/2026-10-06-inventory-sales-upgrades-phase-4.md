# Inventory Sales Upgrades — Phase 4 (Supplier Ledger) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** For each supplier, an owner sees every purchase and payment with a running balance up to today, what is overdue, and can record a payment against specific bills (#13).

**Architecture:** The ledger is a pure **read model** (`supplierLedger.js`) over data that already exists — posted/voided `SupplierInvoice`s, `PurchaseOrderV2` deliveries without a bill, and `Expense`s carrying a `supplierId`. One loader (`supplierBooks.js`) does four queries; everything else is pure and table-tested. A payment is an ordinary approved `Expense` (so cash drawer, day close, P&L and expense reports see it unchanged) with optional `invoiceAllocations`. Bill paid/unpaid status is computed on read, never cached.

**Tech Stack:** Node.js ESM, Express, Mongoose 8, `node:test` + `mongodb-memory-server` (server); React 18, Vite, Vitest + Testing Library (client).

**Spec:** `docs/superpowers/specs/2026-10-05-inventory-sales-upgrades-design.md` — **§15 (Phase 4 detailed design) is authoritative**; also §5.6, §6.5, §8 (Suppliers-tab row), §9.

## Deviations from the spec's original §5.4/§5.6/§6.5 (recorded in §15)

| Original | This plan | Why |
|---|---|---|
| `SupplierInvoice.payment` "derived by the ledger, cached" | Computed on read; the stored field is never written | A payment edited or voided on the Expenses screen would leave the cache stale. |
| Payments only from the new endpoint | Any approved, non-voided `type:'expense'` Expense with a `supplierId` counts; `credit` mode counts as a purchase on credit; one with `inventoryItems` is a paid-on-the-spot pair | Owners already log supplier payments as expenses; udhaar entries are debts, not payments. |
| Debits = bills only | Also PO deliveries with no posted bill, and credit purchases | Goods received without a bill are still owed; otherwise PO cash-on-receipt shows as an advance. |
| Payments by anyone with inventory access | Owner/manager only on the new endpoint | No approval flow is reused; a cashier still records via the Expenses screen (which has approval). |

## Global Constraints

- **Worktree / branch:** `/Users/swatitiwari/Desktop/restrobomb.worktrees/inventory-sales-upgrades`, branch `feat/inventory-sales-upgrades`. Commit locally after each task. **Never push.**
- **Commit trailer:** every commit message ends with exactly `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **v2 only.** Do not touch legacy inventory screens, legacy `PurchaseOrder`, or legacy routes. Do not change `expenses.controller.js` behaviour.
- **Server tests:** `cd server && MONGOMS_SYSTEM_BINARY=$(which mongod) node --test <file…>` (set the env only if `which mongod` finds one). **Client tests:** `cd client && npx vitest run <file…>`. In this shell `grep` is ugrep — use `/usr/bin/grep`.
- **Do not run the full suites** (owner decision 2026-10-06: they get killed for memory). Run each task's own test files plus the neighbouring files named in the task.
- **Baseline failures** (pre-existing on `origin/main`, not regressions): server — `expenses.controller summary` (2), `quickPurchase controller` (2), `closeRegister … I3b` (flaky), `expenses.integration closeShift`; client — `MasterRegisterPage`, `logWaste`, `packagingRules`, `recipeUnitsEditor` (3).
- **Money:** stored as rupee floats (2 dp) everywhere. The ledger computes in **integer paise** (`toPaise = Math.round(n * 100)`) and returns rupees (`p / 100`). Never sum rupee floats.
- **Ledger never writes** anything except the payment Expense in Task 4. No stock moves in this phase.
- **Flag:** every ledger/payment route uses `billGuards` (`flags.supplierBillsV2`). Client ledger UI renders only when `restaurant.flags.supplierBillsV2 === true`.
- **Copy (verbatim):**
  - not found → `Supplier not found` (404)
  - range → `From date must be on or before to date` (400)
  - payment role → `Only an owner or manager can record a supplier payment` (403)
  - amount → `Enter the amount paid` (400); `Amount can have at most 2 decimals` (400)
  - mode → `Pick how it was paid` (400)
  - future → `Payment date cannot be in the future` (400)
  - category → `Pick a valid expense category` (400)
  - allocation bill → `Pick a posted bill from this supplier` (400); duplicate → `Each bill can appear once` (400); over amount → `Allocated more than the amount paid` (400); over bill → `Bill <no> has only ₹<x> left to pay` (400)
- **Entry kinds** (exact strings, shared by server, CSV and client): `opening`, `advance`, `bill`, `bill_void`, `delivery`, `credit_purchase`, `spot_purchase`, `payment`.

## Review Focus

1. **A PO paid in cash on receipt, then billed** must net to zero, not show the cash as an advance and the bill as owed — Task 2 test "cash on receipt settles the PO's bill".
2. **A voided bill that had a payment allocated to it** must not leave the supplier showing money owed or lose the payment — the payment returns to the pool. Task 2 test pins it.
3. **An opening balance with an as-of date** must hide older bills and payments, including a bill voided after the date — Task 2 test "cut-off drops a voided pair together".
4. **A payment typed with more paise than allowed, or for more than a bill still owes,** is refused with the exact message, not rounded — Task 4 tests.
5. **A CSV opened in Excel** must not execute a supplier note like `=HYPERLINK(...)` — Task 3 test pins the `'` prefix.

---

## File Structure

| File | Status | Responsibility |
|---|---|---|
| `server/src/models/Supplier.js` | modify | + `paymentTermsDays` |
| `server/src/models/Expense.js` | modify | + `invoiceAllocations[]`; `poId` ref → `PurchaseOrderV2` |
| `server/src/controllers/v2/suppliers.controller.js` | modify | accept `paymentTermsDays` |
| `server/src/services/v2/poTimeline.js` | modify | export `deliveriesOf(po)` |
| `server/src/services/v2/supplierLedger.js` | create | pure: entries, settlement, ledger view, summary row, default allocations |
| `server/src/services/v2/supplierBooks.js` | create | loader: one supplier set → `{ supplier, bills, pos, expenses }`; `billPayments` |
| `server/src/controllers/v2/supplierLedger.controller.js` | create | summary, ledger (+CSV), record payment |
| `server/src/controllers/v2/bills.controller.js` | modify | `payment` on list and read |
| `server/src/routes/v2/stock.routes.js` | modify | mount 3 routes |
| `client/src/api/suppliersV2.js` | modify | 4 wrappers |
| `client/src/pages/owner/inventory/v2/purchasing/OrderSuppliesV2.jsx` | modify | terms field; summary on rows; open ledger |
| `client/src/pages/owner/inventory/v2/purchasing/SupplierLedgerSheet.jsx` | create | ledger view, CSV, void payment |
| `client/src/pages/owner/inventory/v2/purchasing/RecordPaymentSheet.jsx` | create | record a payment with allocations |
| `client/src/pages/owner/inventory/v2/purchasing/money.js` | create | `money(n)` for these screens |
| `client/src/pages/owner/inventory/v2/bills/BillsPage.jsx` | modify | paid chip |
| `CLAUDE.md`, spec §15 | modify | architecture note |

---

### Task 1: Schema — supplier payment terms, expense allocations

**Files:**
- Modify: `server/src/models/Supplier.js` (after `leadTimeDays`, line 15)
- Modify: `server/src/models/Expense.js` (`poId` line 23; add field after `inventoryItems`)
- Modify: `server/src/controllers/v2/suppliers.controller.js:15-24`
- Test: `server/src/controllers/v2/suppliers.controller.test.js` (exists — add a `describe`), `server/src/models/expense.allocations.test.js` (create)

**Interfaces:**
- Produces: `Supplier.paymentTermsDays: Number|null` (integer 0–365); `Expense.invoiceAllocations: [{ invoiceId: ObjectId, amount: Number }]` (default `[]`).

- [ ] **Step 1: Write the failing tests**

Create `server/src/models/expense.allocations.test.js`:

```js
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Expense;
before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'expenseAlloc' });
  Expense = (await import('./Expense.js')).default;
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

describe('Expense.invoiceAllocations', () => {
  it('defaults to empty and stores invoice allocations', async () => {
    const base = { restaurantId: new mongoose.Types.ObjectId(), type: 'expense', amount: 500, paymentMode: 'upi' };
    const a = await Expense.create(base);
    assert.deepEqual(a.toObject().invoiceAllocations, []);
    const inv = new mongoose.Types.ObjectId();
    const b = await Expense.create({ ...base, invoiceAllocations: [{ invoiceId: inv, amount: 300 }] });
    assert.equal(String(b.invoiceAllocations[0].invoiceId), String(inv));
    assert.equal(b.invoiceAllocations[0].amount, 300);
  });
  it('refuses a non-positive allocation and points poId at v2 purchase orders', async () => {
    const base = { restaurantId: new mongoose.Types.ObjectId(), type: 'expense', amount: 500, paymentMode: 'upi' };
    await assert.rejects(Expense.create({ ...base, invoiceAllocations: [{ invoiceId: new mongoose.Types.ObjectId(), amount: 0 }] }));
    assert.equal(Expense.schema.path('poId').options.ref, 'PurchaseOrderV2');
  });
});
```

Open `server/src/controllers/v2/suppliers.controller.test.js`, reuse its existing `run`/fixture helpers, and add:

```js
describe('payment terms', () => {
  it('stores whole days 0–365, blank clears, anything else is refused', async () => {
    const created = await run(ctrl.createSupplier, { body: { name: 'Terms Co', paymentTermsDays: '15' } });
    assert.equal(created.statusCode, 201);
    assert.equal(created.body.paymentTermsDays, 15);
    const id = String(created.body._id);
    const cleared = await run(ctrl.updateSupplier, { params: { supplierId: id }, body: { paymentTermsDays: '' } });
    assert.equal(cleared.body.paymentTermsDays, null);
    for (const bad of [-1, 366, 2.5, 'abc']) {
      const r = await run(ctrl.updateSupplier, { params: { supplierId: id }, body: { paymentTermsDays: bad } });
      assert.equal(r.statusCode, 400, `value ${bad}`);
      assert.equal(r.body.error, 'Payment terms must be whole days from 0 to 365');
    }
  });
});
```

(If the existing file's helper is named differently, adapt only the helper call — keep the assertions.)

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && MONGOMS_SYSTEM_BINARY=$(which mongod) node --test src/models/expense.allocations.test.js src/controllers/v2/suppliers.controller.test.js`
Expected: FAIL — `invoiceAllocations` undefined; `paymentTermsDays` undefined.

- [ ] **Step 3: Implement**

`server/src/models/Supplier.js`, after `leadTimeDays`:

```js
    /** Days after the bill date a bill falls due (spec §15.2). null = no terms → never overdue. */
    paymentTermsDays: {
      type: Number, default: null, min: 0, max: 365,
      validate: { validator: (v) => v === null || Number.isInteger(v), message: 'Payment terms must be whole days from 0 to 365' },
    },
```

`server/src/models/Expense.js`: change `poId`'s `ref: 'PurchaseOrder'` to `ref: 'PurchaseOrderV2'` and add the comment `// v2 receive writes v2 PO ids here; legacy receive writes legacy ids — nothing populates it.` Then, after the `inventoryItems` field:

```js
    /**
     * Which supplier bills this payment is meant for (spec §15.2). A
     * preference, not a balance: the ledger caps each at what the bill still
     * owes and pools the rest.
     */
    invoiceAllocations: {
      type: [{
        _id: false,
        invoiceId: { type: Schema.Types.ObjectId, ref: 'SupplierInvoice', required: true },
        amount: { type: Number, required: true, min: [0.01, 'Allocation must be above 0'] },
      }],
      default: [],
    },
```

`server/src/controllers/v2/suppliers.controller.js` — in `pick`, after the `NUMERIC` loop:

```js
  if (body.paymentTermsDays !== undefined) {
    out.paymentTermsDays = body.paymentTermsDays === '' || body.paymentTermsDays === null ? null : Number(body.paymentTermsDays);
  }
```

and in `validationMessage` nothing changes (Mongoose's message is the copy). `Number('abc')` is `NaN`: Mongoose casts `NaN` as a CastError inside a ValidationError whose message is not our copy — so guard first. In both `createSupplier` and `updateSupplier`, right after `const fields = pick(req.body);` add:

```js
    if (fields.paymentTermsDays !== undefined && fields.paymentTermsDays !== null
        && !(Number.isInteger(fields.paymentTermsDays) && fields.paymentTermsDays >= 0 && fields.paymentTermsDays <= 365)) {
      return res.status(400).json({ error: 'Payment terms must be whole days from 0 to 365' });
    }
```

- [ ] **Step 4: Run tests to verify they pass**

Run the Step 2 command. Expected: PASS, and no other test in `suppliers.controller.test.js` fails.

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Supplier.js server/src/models/Expense.js server/src/controllers/v2/suppliers.controller.js server/src/controllers/v2/suppliers.controller.test.js server/src/models/expense.allocations.test.js
git commit -m "feat(inventory): supplier payment terms in days and bill allocations on a payment (#13)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: The ledger read model (pure)

**Files:**
- Modify: `server/src/services/v2/poTimeline.js` (add export after `receivedValue`)
- Create: `server/src/services/v2/supplierLedger.js`
- Test: `server/src/services/v2/supplierLedger.test.js`

**Interfaces:**
- Consumes: Task 1 field names; `untracked(po)` (private, same file) in `poTimeline.js`.
- Produces (all pure, no DB, no clock — `now` is passed in):
  - `deliveriesOf(po) → [{ seq, at: Date, value: Number(rupees), invoiceId: ObjectId|null }]` (in `poTimeline.js`, oldest first; seq 0 = quantity received before receipts existed)
  - `buildEntries({ supplier, bills, pos, expenses }) → { entries: Entry[], pending: Pending[] }`
    - `Entry = { id: string, kind, side: 'debit'|'credit', at: Date, amount: int paise, settles: bool, label: string, dueAt: Date|null, ref: { billId?, invoiceNumber?, poId?, poNumber?, seq?, expenseId?, mode? }, poId: string|null, allocations: [{ invoiceId: string, amount: int paise }], voided?: true }`
    - `Pending = { expenseId, at, amount (rupees), label }`
  - `settle(entries) → { outstanding: Map<entryId, paise>, advance: paise }`
  - `ledgerView({ supplier, bills, pos, expenses, from: Date|null, to: Date|null, now: Date }) → LedgerView` (shape in Step 3)
  - `summaryRow({ supplier, bills, pos, expenses, from, to, now }) → { supplierId, name, isActive, purchases, paid, balance, advance, overdue, lastBillAt, ageing }`
  - `billPaymentMap({ supplier, bills, pos, expenses }) → Map<billId string, { status: 'paid'|'partial'|'unpaid', paid, outstanding }>` (rupees)
  - `defaultAllocations({ supplier, bills, pos, expenses }, amountRupees) → [{ invoiceId: string, amount: rupees }]`
  - `toPaise(n)`, `toRupees(p)`

- [ ] **Step 1: Write the failing tests**

Create `server/src/services/v2/supplierLedger.test.js`:

```js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEntries, settle, ledgerView, summaryRow, billPaymentMap, defaultAllocations, toPaise,
} from './supplierLedger.js';
import { deliveriesOf } from './poTimeline.js';

const D = (s) => new Date(`${s}T06:00:00.000Z`);
const NOW = D('2026-10-06');
let n = 0;
const oid = () => `id${++n}`;
const supplier = (o = {}) => ({ _id: 'S1', name: 'Anand Dairy', isActive: true, openingBalance: 0, openingBalanceAt: null, paymentTermsDays: null, createdAt: D('2026-01-01'), ...o });
const bill = (o = {}) => ({ _id: oid(), invoiceNumber: 'A-1', invoiceDate: D('2026-09-01'), dueDate: null, status: 'posted', postedAt: D('2026-09-01'), voidedAt: null, poId: null, receiptSeq: null, totals: { grandTotal: 1050, taxable: 1000 }, ...o });
const pay = (o = {}) => ({ _id: oid(), amount: 500, occurredAt: D('2026-09-10'), paymentMode: 'upi', notes: '', poId: null, invoiceAllocations: [], inventoryItems: [], approval: { status: 'approved' }, ...o });
const po = (o = {}) => ({
  _id: oid(), poNumber: 'PO-7', createdAt: D('2026-09-01'), updatedAt: D('2026-09-02'),
  lines: [{ _id: 'L1', unitCost: 100, receivedQty: 10 }],
  receipts: [{ seq: 1, at: D('2026-09-02'), lines: [{ lineId: 'L1', arrived: 10, unitCost: null }], invoiceId: null }],
  ...o,
});
const books = (o = {}) => ({ supplier: supplier(o.supplier), bills: o.bills || [], pos: o.pos || [], expenses: o.expenses || [] });
const balanceOf = (entries) => entries.reduce((s, e) => s + (e.side === 'debit' ? e.amount : -e.amount), 0);

describe('deliveriesOf', () => {
  it('values each receipt at its own cost, else the line cost, and puts pre-receipt quantity first as seq 0', () => {
    const p = po({
      lines: [{ _id: 'L1', unitCost: 100, receivedQty: 15 }],
      receipts: [{ seq: 1, at: D('2026-09-03'), lines: [{ lineId: 'L1', arrived: 10, unitCost: 90 }], invoiceId: 'B9' }],
    });
    assert.deepEqual(deliveriesOf(p).map((d) => [d.seq, d.value, d.invoiceId]), [[0, 500, null], [1, 900, 'B9']]);
  });
});

describe('buildEntries', () => {
  it('opening balance, a bill, a payment; balance = debits − credits', () => {
    const { entries } = buildEntries(books({ supplier: { openingBalance: 200 }, bills: [bill()], expenses: [pay()] }));
    assert.deepEqual(entries.map((e) => [e.kind, e.side, e.amount]), [['opening', 'debit', 20000], ['bill', 'debit', 105000], ['payment', 'credit', 50000]]);
    assert.equal(balanceOf(entries), 75000);
  });
  it('negative opening balance is an advance (credit)', () => {
    const { entries } = buildEntries(books({ supplier: { openingBalance: -300 } }));
    assert.deepEqual(entries.map((e) => [e.kind, e.side, e.amount]), [['advance', 'credit', 30000]]);
  });
  it('a voided bill shows as a non-settling pair', () => {
    const { entries } = buildEntries(books({ bills: [bill({ status: 'voided', voidedAt: D('2026-09-05'), invoiceNumber: 'V-1' })] }));
    assert.deepEqual(entries.map((e) => [e.kind, e.label, e.settles]), [['bill', 'Bill V-1', false], ['bill_void', 'Bill V-1 voided', false]]);
    assert.equal(balanceOf(entries), 0);
  });
  it('a delivery with no posted bill is owed; one billed by a posted bill is not', () => {
    const b = bill({ _id: 'B1', receiptSeq: 1 });
    const billed = po({ receipts: [{ seq: 1, at: D('2026-09-02'), lines: [{ lineId: 'L1', arrived: 10, unitCost: null }], invoiceId: 'B1' }] });
    assert.deepEqual(buildEntries(books({ pos: [po()] })).entries.map((e) => [e.kind, e.amount, e.label]), [['delivery', 100000, 'PO-7 delivery 1 — no bill yet']]);
    assert.deepEqual(buildEntries(books({ pos: [billed], bills: [b] })).entries.map((e) => e.kind), ['bill']);
    // the same receipt pointing at a voided bill is owed again
    const voided = { ...b, status: 'voided', voidedAt: D('2026-09-04') };
    assert.ok(buildEntries(books({ pos: [billed], bills: [voided] })).entries.some((e) => e.kind === 'delivery'));
  });
  it('a manual bill linked to the PO without a receipt covers deliveries oldest first by its taxable value', () => {
    const p = po({
      lines: [{ _id: 'L1', unitCost: 100, receivedQty: 20 }],
      receipts: [
        { seq: 1, at: D('2026-09-02'), lines: [{ lineId: 'L1', arrived: 10, unitCost: null }], invoiceId: null },
        { seq: 2, at: D('2026-09-04'), lines: [{ lineId: 'L1', arrived: 10, unitCost: null }], invoiceId: null },
      ],
    });
    const manual = bill({ poId: p._id, receiptSeq: null, totals: { grandTotal: 1260, taxable: 1200 } });
    const deliveries = buildEntries(books({ pos: [p], bills: [manual] })).entries.filter((e) => e.kind === 'delivery');
    assert.deepEqual(deliveries.map((e) => [e.ref.seq, e.amount]), [[2, 80000]]);
  });
  it('credit-mode expense is a purchase on credit; an expense with inventoryItems is a non-settling pair; pending is listed apart', () => {
    const { entries, pending } = buildEntries(books({
      expenses: [
        pay({ paymentMode: 'credit', amount: 400, notes: 'udhaar' }),
        pay({ amount: 250, inventoryItems: [{ ingredientId: 'I1', quantity: 1, amount: 250 }] }),
        pay({ amount: 999, approval: { status: 'pending' } }),
      ],
    }));
    assert.deepEqual(entries.map((e) => [e.kind, e.side, e.amount, e.settles]), [
      ['credit_purchase', 'debit', 40000, true],
      ['spot_purchase', 'debit', 25000, false],
      ['payment', 'credit', 25000, false],
    ]);
    assert.equal(entries[0].label, 'Bought on credit · udhaar');
    assert.deepEqual(pending.map((p) => p.amount), [999]);
  });
  it('cut-off drops older entries and a voided pair together by its bill date', () => {
    const { entries } = buildEntries(books({
      supplier: { openingBalance: 100, openingBalanceAt: D('2026-09-05') },
      bills: [bill({ invoiceDate: D('2026-09-01'), status: 'voided', voidedAt: D('2026-09-20') }), bill({ invoiceDate: D('2026-09-06') })],
      expenses: [pay({ occurredAt: D('2026-09-04') }), pay({ occurredAt: D('2026-09-07') })],
    }));
    assert.deepEqual(entries.map((e) => e.kind), ['opening', 'bill', 'payment']);
  });
  it('due date: bill dueDate wins, else bill date + terms, else none', () => {
    const { entries } = buildEntries(books({
      supplier: { paymentTermsDays: 15 },
      bills: [bill({ dueDate: D('2026-09-03') }), bill({ invoiceDate: D('2026-09-10') })],
    }));
    assert.deepEqual(entries.map((e) => e.dueAt.toISOString().slice(0, 10)), ['2026-09-03', '2026-09-25']);
    assert.equal(buildEntries(books({ bills: [bill()] })).entries[0].dueAt, null);
  });
});

describe('settle', () => {
  it('pays oldest first when nothing is allocated; leftover is the advance', () => {
    const b1 = bill({ invoiceDate: D('2026-09-01'), totals: { grandTotal: 300, taxable: 300 } });
    const b2 = bill({ invoiceDate: D('2026-09-02'), totals: { grandTotal: 300, taxable: 300 } });
    const { entries } = buildEntries(books({ bills: [b2, b1], expenses: [pay({ amount: 700 })] }));
    const { outstanding, advance } = settle(entries);
    assert.equal(outstanding.get(`bill:${b1._id}`), 0);
    assert.equal(outstanding.get(`bill:${b2._id}`), 0);
    assert.equal(advance, 10000);
  });
  it('explicit allocation beats age; excess over the bill goes to the pool', () => {
    const old = bill({ invoiceDate: D('2026-09-01'), totals: { grandTotal: 300, taxable: 300 } });
    const recent = bill({ invoiceDate: D('2026-09-05'), totals: { grandTotal: 300, taxable: 300 } });
    const p = pay({ amount: 400, invoiceAllocations: [{ invoiceId: recent._id, amount: 400 }] });
    const { outstanding } = settle(buildEntries(books({ bills: [old, recent], expenses: [p] })).entries);
    assert.equal(outstanding.get(`bill:${recent._id}`), 0);
    assert.equal(outstanding.get(`bill:${old._id}`), 20000);
  });
  it('cash on receipt settles the PO\'s bill, not an older bill', () => {
    const older = bill({ invoiceDate: D('2026-08-01'), totals: { grandTotal: 500, taxable: 500 } });
    const p = po({ receipts: [{ seq: 1, at: D('2026-09-02'), lines: [{ lineId: 'L1', arrived: 10, unitCost: null }], invoiceId: 'PB' }] });
    const poBill = bill({ _id: 'PB', poId: p._id, receiptSeq: 1, invoiceDate: D('2026-09-02'), totals: { grandTotal: 1000, taxable: 1000 } });
    const cash = pay({ amount: 1000, poId: p._id, occurredAt: D('2026-09-02'), paymentMode: 'cash' });
    const { outstanding, advance } = settle(buildEntries(books({ bills: [older, poBill], pos: [p], expenses: [cash] })).entries);
    assert.equal(outstanding.get('bill:PB'), 0);
    assert.equal(outstanding.get(`bill:${older._id}`), 50000);
    assert.equal(advance, 0);
  });
  it('a payment allocated to a bill that was later voided returns to the pool', () => {
    const gone = bill({ status: 'voided', voidedAt: D('2026-09-20'), totals: { grandTotal: 500, taxable: 500 } });
    const live = bill({ invoiceDate: D('2026-09-15'), totals: { grandTotal: 500, taxable: 500 } });
    const p = pay({ amount: 500, invoiceAllocations: [{ invoiceId: gone._id, amount: 500 }] });
    const { entries } = buildEntries(books({ bills: [gone, live], expenses: [p] }));
    const { outstanding, advance } = settle(entries);
    assert.equal(outstanding.get(`bill:${live._id}`), 0);
    assert.equal(advance, 0);
    assert.equal(balanceOf(entries), 0);
  });
  it('invariant: balance = Σ outstanding − advance, over a mixed book', () => {
    const { entries } = buildEntries(books({
      supplier: { openingBalance: 123.45 },
      bills: [bill({ totals: { grandTotal: 999, taxable: 950 } }), bill({ status: 'voided', voidedAt: D('2026-09-09') })],
      pos: [po()],
      expenses: [pay({ amount: 333.33 }), pay({ paymentMode: 'credit', amount: 50 }), pay({ amount: 5000, occurredAt: D('2026-10-01') })],
    }));
    const { outstanding, advance } = settle(entries);
    const sumOut = [...outstanding.values()].reduce((s, v) => s + v, 0);
    assert.equal(balanceOf(entries), sumOut - advance);
  });
});

describe('ledgerView', () => {
  it('opening before from, entries in range with running balance, closing, totals; bills with status', () => {
    const b1 = bill({ invoiceDate: D('2026-08-20'), totals: { grandTotal: 1000, taxable: 1000 } });
    const b2 = bill({ invoiceDate: D('2026-09-05'), totals: { grandTotal: 400, taxable: 400 }, invoiceNumber: 'A-2' });
    const v = ledgerView({ ...books({ bills: [b1, b2], expenses: [pay({ amount: 600, occurredAt: D('2026-09-10') })] }), from: D('2026-09-01'), to: null, now: NOW });
    assert.equal(v.openingBalance, 1000);
    assert.deepEqual(v.entries.map((e) => [e.kind, e.debit, e.credit, e.balance]), [['bill', 400, 0, 1400], ['payment', 0, 600, 800]]);
    assert.equal(v.closingBalance, 800);
    assert.deepEqual(v.totals, { debit: 400, credit: 600 });
    assert.deepEqual(v.bills.map((b) => [b.invoiceNumber, b.status, b.paid, b.outstanding]), [['A-1', 'partial', 600, 400], ['A-2', 'unpaid', 0, 400]]);
    assert.equal(v.balance, 800);
  });
  it('overdue and ageing from outstanding debits; to excludes later entries from the closing', () => {
    const v = ledgerView({
      ...books({ supplier: { paymentTermsDays: 30 }, bills: [bill({ invoiceDate: D('2026-07-01'), totals: { grandTotal: 700, taxable: 700 } }), bill({ invoiceDate: D('2026-10-01'), totals: { grandTotal: 300, taxable: 300 } })] }),
      from: null, to: D('2026-09-01'), now: NOW,
    });
    assert.equal(v.overdue, 700);
    assert.deepEqual(v.ageing, { d0_30: 300, d31_60: 0, d61_90: 0, d90p: 700 });
    assert.equal(v.closingBalance, 700);
    assert.equal(v.balance, 1000);
  });
});

describe('summaryRow / billPaymentMap / defaultAllocations', () => {
  it('purchases and paid count only the range; voided bills are not purchases', () => {
    const r = summaryRow({
      ...books({
        bills: [bill({ invoiceDate: D('2026-09-10') }), bill({ invoiceDate: D('2026-08-10') }), bill({ invoiceDate: D('2026-09-11'), status: 'voided', voidedAt: D('2026-09-12') })],
        pos: [po({ receipts: [{ seq: 1, at: D('2026-09-15'), lines: [{ lineId: 'L1', arrived: 10, unitCost: null }], invoiceId: null }] })],
        expenses: [pay({ occurredAt: D('2026-09-20') }), pay({ occurredAt: D('2026-08-20') })],
      }),
      from: D('2026-09-01'), to: D('2026-10-01'), now: NOW,
    });
    assert.equal(r.purchases, 1050 + 1000);
    assert.equal(r.paid, 500);
    assert.equal(r.balance, 1050 * 2 + 1000 - 1000);
    assert.equal(r.lastBillAt.toISOString().slice(0, 10), '2026-09-10'); // the voided Sep 11 bill does not count
  });
  it('billPaymentMap and defaultAllocations', () => {
    const b1 = bill({ invoiceDate: D('2026-09-01'), totals: { grandTotal: 300, taxable: 300 } });
    const b2 = bill({ invoiceDate: D('2026-09-02'), totals: { grandTotal: 300, taxable: 300 } });
    const bk = books({ bills: [b1, b2], expenses: [pay({ amount: 100 })] });
    const m = billPaymentMap(bk);
    assert.deepEqual(m.get(String(b1._id)), { status: 'partial', paid: 100, outstanding: 200 });
    assert.deepEqual(m.get(String(b2._id)), { status: 'unpaid', paid: 0, outstanding: 300 });
    assert.deepEqual(defaultAllocations(bk, 350), [{ invoiceId: String(b1._id), amount: 200 }, { invoiceId: String(b2._id), amount: 150 }]);
    assert.equal(toPaise(0.1 + 0.2), 30);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && node --test src/services/v2/supplierLedger.test.js`
Expected: FAIL — `Cannot find module './supplierLedger.js'` / `deliveriesOf` not exported.

- [ ] **Step 3: Implement**

In `server/src/services/v2/poTimeline.js`, after `receivedValue`, add (leave `receivedValue` unchanged):

```js
/**
 * Each delivery on a PO with its pre-tax value, oldest first (spec §15.1).
 * seq 0 = quantity received before receipts were tracked, dated at the first
 * receipt (or the PO's last update). Zero-value deliveries are dropped.
 */
export function deliveriesOf(po) {
  const lineCost = new Map((po.lines || []).map((l) => [String(l._id), Number(l.unitCost) || 0]));
  const out = [];
  const before = untracked(po);
  if (before.length) {
    out.push({
      seq: 0,
      at: po.receipts?.[0]?.at || po.updatedAt || po.createdAt,
      value: r2(before.reduce((s, u) => s + u.qty * (Number(u.line.unitCost) || 0), 0)),
      invoiceId: null,
    });
  }
  for (const rc of po.receipts || []) {
    out.push({
      seq: rc.seq,
      at: rc.at,
      value: r2(rc.lines.reduce((t, l) => t + (Number(l.arrived) || 0) * (l.unitCost ?? lineCost.get(String(l.lineId)) ?? 0), 0)),
      invoiceId: rc.invoiceId || null,
    });
  }
  return out.filter((d) => d.value > 0);
}
```

Create `server/src/services/v2/supplierLedger.js`:

```js
import { deliveriesOf } from './poTimeline.js';

/**
 * Supplier ledger read model (spec 2026-10-05 §15). Pure: no DB, no clock.
 * Inputs are lean documents from supplierBooks.js. Money is integer paise
 * inside, rupees at the edges.
 */

export const toPaise = (n) => Math.round((Number(n) || 0) * 100);
export const toRupees = (p) => p / 100;
const DAY = 86400000;
const KIND_ORDER = { opening: 0, advance: 0, bill: 1, delivery: 1, credit_purchase: 1, spot_purchase: 1, payment: 2, bill_void: 2 };
const MODE_LABEL = { cash: 'Cash', upi: 'UPI', card: 'Card', bank: 'Bank transfer' };

const byDate = (a, b) => (a.at - b.at) || (KIND_ORDER[a.kind] - KIND_ORDER[b.kind]) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const termsOf = (s) => (Number.isInteger(s?.paymentTermsDays) && s.paymentTermsDays >= 0 ? s.paymentTermsDays : null);
const plusDays = (at, days) => (days === null ? null : new Date(at.getTime() + days * DAY));
const str = (v) => (v === null || v === undefined ? null : String(v));

export function buildEntries({ supplier, bills = [], pos = [], expenses = [] }) {
  const cutoff = supplier.openingBalanceAt ? new Date(supplier.openingBalanceAt) : null;
  const live = (at) => !cutoff || at >= cutoff;
  const terms = termsOf(supplier);
  const entries = [];
  const pending = [];

  const postedIds = new Set(bills.filter((b) => b.status === 'posted').map((b) => String(b._id)));
  for (const b of bills) {
    if (!b.postedAt || !['posted', 'voided'].includes(b.status)) continue;
    const at = new Date(b.invoiceDate || b.postedAt);
    if (!live(at)) continue;
    const no = b.invoiceNumber || '(no number)';
    const voided = b.status === 'voided';
    const amount = toPaise(b.totals?.grandTotal);
    const ref = { billId: String(b._id), invoiceNumber: b.invoiceNumber || null };
    entries.push({
      id: `bill:${b._id}`, kind: 'bill', side: 'debit', at, amount, settles: !voided, label: `Bill ${no}`,
      dueAt: b.dueDate ? new Date(b.dueDate) : plusDays(at, terms), ref, poId: str(b.poId), allocations: [],
      ...(voided ? { voided: true } : {}),
    });
    if (voided) {
      entries.push({
        id: `void:${b._id}`, kind: 'bill_void', side: 'credit', at: new Date(b.voidedAt || at), amount, settles: false,
        label: `Bill ${no} voided`, dueAt: null, ref, poId: null, allocations: [],
      });
    }
  }

  for (const p of pos) {
    let cover = toPaise(bills
      .filter((b) => b.status === 'posted' && str(b.poId) === String(p._id) && (b.receiptSeq === null || b.receiptSeq === undefined))
      .reduce((s, b) => s + (Number(b.totals?.taxable) || 0), 0));
    for (const d of deliveriesOf(p)) {
      if (d.invoiceId && postedIds.has(String(d.invoiceId))) continue;
      let amount = toPaise(d.value);
      const covered = Math.min(cover, amount);
      cover -= covered;
      amount -= covered;
      const at = new Date(d.at);
      if (amount <= 0 || !live(at)) continue;
      entries.push({
        id: `delivery:${p._id}:${d.seq}`, kind: 'delivery', side: 'debit', at, amount, settles: true,
        label: d.seq === 0 ? `${p.poNumber} earlier delivery — no bill yet` : `${p.poNumber} delivery ${d.seq} — no bill yet`,
        dueAt: plusDays(at, terms), ref: { poId: String(p._id), poNumber: p.poNumber, seq: d.seq }, poId: String(p._id), allocations: [],
      });
    }
  }

  for (const e of expenses) {
    const at = new Date(e.occurredAt);
    if (!live(at)) continue;
    const amount = toPaise(e.amount);
    const note = (e.notes || '').trim();
    if (e.approval?.status === 'pending') {
      pending.push({ expenseId: String(e._id), at, amount: toRupees(amount), label: note || 'Payment awaiting approval' });
      continue;
    }
    const ref = { expenseId: String(e._id), mode: e.paymentMode };
    if (e.paymentMode === 'credit') {
      entries.push({
        id: `exp:${e._id}`, kind: 'credit_purchase', side: 'debit', at, amount, settles: true,
        label: note ? `Bought on credit · ${note}` : 'Bought on credit', dueAt: plusDays(at, terms), ref, poId: null, allocations: [],
      });
      continue;
    }
    const spot = Array.isArray(e.inventoryItems) && e.inventoryItems.length > 0;
    if (spot) {
      entries.push({
        id: `spot:${e._id}`, kind: 'spot_purchase', side: 'debit', at, amount, settles: false,
        label: 'Bought and paid on the spot', dueAt: null, ref, poId: null, allocations: [],
      });
    }
    entries.push({
      id: `exp:${e._id}`, kind: 'payment', side: 'credit', at, amount, settles: !spot,
      label: `Payment · ${MODE_LABEL[e.paymentMode] || e.paymentMode}${note ? ` · ${note}` : ''}`,
      dueAt: null, ref, poId: str(e.poId),
      allocations: (e.invoiceAllocations || []).map((a) => ({ invoiceId: String(a.invoiceId), amount: toPaise(a.amount) })),
    });
  }

  // The opening balance stands for everything before RestroBomb, so with no
  // as-of date it sits at the very start: the earlier of supplier creation
  // and the first entry (a back-dated bill must not land before it).
  const ob = toPaise(supplier.openingBalance);
  if (ob !== 0) {
    const first = entries.reduce((m, e) => (e.at < m ? e.at : m), new Date(supplier.createdAt || Date.now()));
    entries.push({
      id: 'opening', kind: ob > 0 ? 'opening' : 'advance', side: ob > 0 ? 'debit' : 'credit',
      at: supplier.openingBalanceAt ? new Date(supplier.openingBalanceAt) : first, amount: Math.abs(ob), settles: true,
      label: ob > 0 ? 'Opening balance' : 'Opening advance', dueAt: null, ref: {}, poId: null, allocations: [],
    });
  }

  entries.sort(byDate);
  return { entries, pending };
}

export function settle(entries) {
  const debits = entries.filter((e) => e.side === 'debit' && e.settles);
  const left = new Map(debits.map((d) => [d.id, d.amount]));
  const take = (id, want) => {
    const have = left.get(id) || 0;
    const t = Math.min(have, want);
    if (t > 0) left.set(id, have - t);
    return t;
  };
  let pool = 0;
  for (const c of entries.filter((e) => e.side === 'credit' && e.settles)) {
    let rem = c.amount;
    for (const a of c.allocations) {
      if (rem <= 0) break;
      rem -= take(`bill:${a.invoiceId}`, Math.min(a.amount, rem));
    }
    if (c.poId) {
      for (const d of debits) {
        if (rem <= 0) break;
        if (d.poId === c.poId) rem -= take(d.id, rem);
      }
    }
    pool += rem;
  }
  for (const d of debits) {
    if (pool <= 0) break;
    pool -= take(d.id, pool);
  }
  return { outstanding: left, advance: pool };
}

function ageingOf(entries, outstanding, now) {
  const ageing = { d0_30: 0, d31_60: 0, d61_90: 0, d90p: 0 };
  let overdue = 0;
  for (const e of entries) {
    const o = outstanding.get(e.id) || 0;
    if (e.side !== 'debit' || o <= 0) continue;
    const days = Math.floor((now - e.at) / DAY);
    const key = days <= 30 ? 'd0_30' : days <= 60 ? 'd31_60' : days <= 90 ? 'd61_90' : 'd90p';
    ageing[key] += o;
    if (e.dueAt && e.dueAt < now) overdue += o;
  }
  for (const k of Object.keys(ageing)) ageing[k] = toRupees(ageing[k]);
  return { ageing, overdue: toRupees(overdue) };
}

const signed = (e) => (e.side === 'debit' ? e.amount : -e.amount);

function billRows(entries, outstanding) {
  return entries
    .filter((e) => e.kind === 'bill' && e.settles)
    .map((e) => {
      const o = outstanding.get(e.id) || 0;
      return {
        billId: e.ref.billId, invoiceNumber: e.ref.invoiceNumber, invoiceDate: e.at, dueAt: e.dueAt,
        amount: toRupees(e.amount), paid: toRupees(e.amount - o), outstanding: toRupees(o),
        status: o === 0 ? 'paid' : o < e.amount ? 'partial' : 'unpaid',
      };
    });
}

export function ledgerView({ supplier, bills, pos, expenses, from = null, to = null, now }) {
  const { entries, pending } = buildEntries({ supplier, bills, pos, expenses });
  const { outstanding, advance } = settle(entries);
  let running = 0;
  for (const e of entries) if (from && e.at < from) running += signed(e);
  const openingBalance = running;
  let debit = 0;
  let credit = 0;
  const rows = [];
  for (const e of entries) {
    if ((from && e.at < from) || (to && e.at >= to)) continue;
    running += signed(e);
    if (e.side === 'debit') debit += e.amount; else credit += e.amount;
    rows.push({
      id: e.id, kind: e.kind, at: e.at, label: e.label, ref: e.ref, dueAt: e.dueAt,
      debit: e.side === 'debit' ? toRupees(e.amount) : 0, credit: e.side === 'credit' ? toRupees(e.amount) : 0,
      balance: toRupees(running), ...(e.voided ? { voided: true } : {}),
    });
  }
  const balance = entries.reduce((s, e) => s + signed(e), 0);
  const { ageing, overdue } = ageingOf(entries, outstanding, now);
  return {
    supplierId: String(supplier._id), name: supplier.name, paymentTermsDays: termsOf(supplier),
    openingBalance: toRupees(openingBalance), entries: rows, closingBalance: toRupees(running),
    totals: { debit: toRupees(debit), credit: toRupees(credit) },
    balance: toRupees(balance), advance: toRupees(advance), overdue, ageing,
    bills: billRows(entries, outstanding), pending,
  };
}

export function summaryRow({ supplier, bills, pos, expenses, from = null, to = null, now }) {
  const { entries } = buildEntries({ supplier, bills, pos, expenses });
  const { outstanding, advance } = settle(entries);
  const inRange = (e) => (!from || e.at >= from) && (!to || e.at < to);
  let purchases = 0;
  let paid = 0;
  let lastBillAt = null;
  for (const e of entries) {
    if (e.kind === 'bill' && e.settles && (!lastBillAt || e.at > lastBillAt)) lastBillAt = e.at;
    if (!inRange(e)) continue;
    if (['delivery', 'credit_purchase', 'spot_purchase'].includes(e.kind) || (e.kind === 'bill' && e.settles)) purchases += e.amount;
    if (e.kind === 'payment') paid += e.amount;
  }
  const { ageing, overdue } = ageingOf(entries, outstanding, now);
  return {
    supplierId: String(supplier._id), name: supplier.name, isActive: supplier.isActive !== false,
    purchases: toRupees(purchases), paid: toRupees(paid),
    balance: toRupees(entries.reduce((s, e) => s + signed(e), 0)), advance: toRupees(advance),
    overdue, lastBillAt, ageing,
  };
}

export function billPaymentMap(books) {
  const { entries } = buildEntries(books);
  const { outstanding } = settle(entries);
  return new Map(billRows(entries, outstanding).map((b) => [b.billId, { status: b.status, paid: b.paid, outstanding: b.outstanding }]));
}

/** Oldest-due posted bills first, up to the amount (spec §15.3). */
export function defaultAllocations(books, amountRupees) {
  const { entries } = buildEntries(books);
  const { outstanding } = settle(entries);
  let rem = toPaise(amountRupees);
  const out = [];
  const open = entries
    .filter((e) => e.kind === 'bill' && e.settles && (outstanding.get(e.id) || 0) > 0)
    .sort((a, b) => ((a.dueAt || a.at) - (b.dueAt || b.at)) || (a.at - b.at));
  for (const e of open) {
    if (rem <= 0) break;
    const t = Math.min(rem, outstanding.get(e.id));
    out.push({ invoiceId: e.ref.billId, amount: toRupees(t) });
    rem -= t;
  }
  return out;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && node --test src/services/v2/supplierLedger.test.js src/services/v2/poTimeline.test.js`
Expected: PASS (both files; `poTimeline.test.js` unchanged — if it is named differently, run `ls src/services/v2/ | /usr/bin/grep -i timeline` and use that file).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/supplierLedger.js server/src/services/v2/supplierLedger.test.js server/src/services/v2/poTimeline.js
git commit -m "feat(inventory): supplier ledger read model — entries, settlement, ageing, bill payment status (#13)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Loader, summary and ledger endpoints, CSV

**Files:**
- Create: `server/src/services/v2/supplierBooks.js`
- Create: `server/src/controllers/v2/supplierLedger.controller.js`
- Modify: `server/src/routes/v2/stock.routes.js` (after the `billGuards` declaration, before `/bills/config`)
- Test: `server/src/controllers/v2/supplierLedger.controller.test.js`

**Interfaces:**
- Consumes: Task 2 `ledgerView`, `summaryRow`; `dateRangeInTZ` from `server/src/utils/dateRange.js`; `assertRestaurantMatch` from `./stock.controller.js`; `sendError` from `./bills.controller.js`.
- Produces:
  - `loadBooks(restaurantId, supplierIds|null) → Promise<Map<supplierIdString, { supplier, bills, pos, expenses }>>` (supplierIds `null` = every supplier of the restaurant)
  - `billPayments(restaurantId, supplierIds) → Promise<Map<billIdString, { status, paid, outstanding }>>`
  - handlers `suppliersSummary`, `supplierLedger` (Task 4 adds `recordSupplierPayment` to the same file)
  - helpers exported for Task 4: `restaurantTz(restaurantId)`, `fail(status, msg)`
  - routes `GET /suppliers/summary`, `GET /suppliers/:supplierId/ledger`

- [ ] **Step 1: Write the failing tests**

Create `server/src/controllers/v2/supplierLedger.controller.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, ctrl, Bill, Supplier, Restaurant, Expense, PO;
const RID = new mongoose.Types.ObjectId();
const USER = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'supplierLedger' });
  ctrl = await import('./supplierLedger.controller.js');
  Bill = (await import('../../models/v2/SupplierInvoice.js')).default;
  Supplier = (await import('../../models/Supplier.js')).default;
  Restaurant = (await import('../../models/Restaurant.js')).default;
  Expense = (await import('../../models/Expense.js')).default;
  PO = (await import('../../models/v2/PurchaseOrder.js')).default;
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([Bill, Supplier, Expense, PO].map((m) => m.deleteMany({})));
  await Restaurant.collection.deleteMany({});
  await Restaurant.collection.insertOne({ _id: RID, name: 'R', settings: { timezone: 'Asia/Kolkata' }, flags: { supplierBillsV2: true } });
});

const mockRes = () => ({
  statusCode: 200, body: null, headers: {}, text: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
  setHeader(k, v) { this.headers[k.toLowerCase()] = v; return this; },
  send(t) { this.text = t; return this; },
});
const run = async (fn, { params = {}, body = {}, query = {}, role = 'owner' } = {}) => {
  const res = mockRes();
  await fn({ params: { restaurantId: String(RID), ...params }, body, query, user: { restaurantId: String(RID), id: String(USER), role, name: 'Asha' } }, res, (e) => { throw e; });
  return res;
};
// A bill row written straight to the collection: posting is Phase 2's job and is tested there.
const postedBill = (supplierId, o = {}) => Bill.collection.insertOne({
  restaurantId: RID, supplierId, invoiceNumber: 'A-1', invoiceDate: new Date('2026-09-01T00:00:00Z'), dueDate: null,
  status: 'posted', postedAt: new Date('2026-09-01T06:00:00Z'), source: 'manual', lines: [], files: [],
  totals: { taxable: 1000, grandTotal: 1050 }, poId: null, receiptSeq: null, ...o,
});
const expense = (supplierId, o = {}) => Expense.create({
  restaurantId: RID, type: 'expense', amount: 500, paymentMode: 'upi', supplierId,
  occurredAt: new Date('2026-09-10T06:00:00Z'), approval: { status: 'approved' }, ...o,
});

describe('supplier ledger endpoints', () => {
  it('ledger: opening, bill, payment, running balance and bill status; other suppliers and restaurants stay out', async () => {
    const s = await Supplier.create({ restaurantId: RID, name: 'Anand', openingBalance: 200 });
    const other = await Supplier.create({ restaurantId: RID, name: 'Other' });
    await postedBill(s._id);
    await postedBill(other._id, { invoiceNumber: 'X' });
    await expense(s._id);
    await expense(s._id, { restaurantId: new mongoose.Types.ObjectId() });
    const r = await run(ctrl.supplierLedger, { params: { supplierId: String(s._id) } });
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.body.entries.map((e) => [e.kind, e.balance]), [['opening', 200], ['bill', 1250], ['payment', 750]]);
    assert.equal(r.body.closingBalance, 750);
    assert.deepEqual(r.body.bills.map((b) => [b.invoiceNumber, b.status]), [['A-1', 'partial']]);
  });

  it('ledger: from/to are restaurant-timezone days; bad range is 400; unknown supplier is 404', async () => {
    const s = await Supplier.create({ restaurantId: RID, name: 'Anand' });
    // 2026-09-30 20:00 UTC is 1 Oct 01:30 in Kolkata — inside an October range.
    await expense(s._id, { occurredAt: new Date('2026-09-30T20:00:00Z') });
    const oct = await run(ctrl.supplierLedger, { params: { supplierId: String(s._id) }, query: { from: '2026-10-01', to: '2026-10-31' } });
    assert.equal(oct.body.entries.length, 1);
    const bad = await run(ctrl.supplierLedger, { params: { supplierId: String(s._id) }, query: { from: '2026-10-05', to: '2026-10-01' } });
    assert.deepEqual([bad.statusCode, bad.body.error], [400, 'From date must be on or before to date']);
    const junk = await run(ctrl.supplierLedger, { params: { supplierId: String(s._id) }, query: { from: 'yesterday' } });
    assert.equal(junk.statusCode, 400);
    const missing = await run(ctrl.supplierLedger, { params: { supplierId: String(new mongoose.Types.ObjectId()) } });
    assert.deepEqual([missing.statusCode, missing.body.error], [404, 'Supplier not found']);
  });

  it('ledger CSV: header, opening and closing rows, formula-safe cells', async () => {
    const s = await Supplier.create({ restaurantId: RID, name: 'Anand "Dairy"' });
    await expense(s._id, { notes: '=HYPERLINK("x")' });
    const r = await run(ctrl.supplierLedger, { params: { supplierId: String(s._id) }, query: { format: 'csv' } });
    assert.match(r.headers['content-type'], /^text\/csv/);
    assert.match(r.headers['content-disposition'], /attachment; filename="ledger-anand-dairy-/);
    const lines = r.text.trim().split('\n');
    assert.equal(lines[0], 'Date,Type,Details,Debit,Credit,Balance');
    assert.match(lines[1], /^,Opening balance,,,,0.00$/);
    assert.ok(lines[2].includes(`"Payment · UPI · '=HYPERLINK(""x"")"`), lines[2]);
    assert.match(lines.at(-1), /^,Closing balance,,0.00,500.00,-500.00$/);
  });

  it('summary: one row per supplier with purchases and paid in range, balance all-time; inactive shown only with a balance', async () => {
    const a = await Supplier.create({ restaurantId: RID, name: 'A' });
    await Supplier.create({ restaurantId: RID, name: 'Gone', isActive: false });
    const owed = await Supplier.create({ restaurantId: RID, name: 'Gone but owed', isActive: false, openingBalance: 50 });
    await postedBill(a._id, { invoiceDate: new Date('2026-09-05T00:00:00Z') });
    await postedBill(a._id, { invoiceNumber: 'A-0', invoiceDate: new Date('2026-08-05T00:00:00Z') });
    await expense(a._id);
    const r = await run(ctrl.suppliersSummary, { query: { from: '2026-09-01', to: '2026-09-30' } });
    assert.equal(r.statusCode, 200);
    assert.deepEqual(r.body.suppliers.map((x) => x.name), ['A', 'Gone but owed']);
    const row = r.body.suppliers[0];
    assert.deepEqual([row.purchases, row.paid, row.balance], [1050, 500, 1600]);
    assert.equal(r.body.suppliers[1].supplierId, String(owed._id));
    assert.deepEqual(r.body.range, { from: '2026-09-01', to: '2026-09-30' });
  });

  it('PO delivery without a bill is owed; cash on receipt clears it', async () => {
    const s = await Supplier.create({ restaurantId: RID, name: 'A' });
    const lineId = new mongoose.Types.ObjectId();
    const po = await PO.collection.insertOne({
      restaurantId: RID, supplierId: s._id, poNumber: 'PO-1', status: 'received', createdAt: new Date('2026-09-01'), updatedAt: new Date('2026-09-02'),
      lines: [{ _id: lineId, ingredientId: new mongoose.Types.ObjectId(), qty: 10, receivedQty: 10, unitCost: 100 }],
      receipts: [{ seq: 1, at: new Date('2026-09-02T06:00:00Z'), lines: [{ lineId, arrived: 10, damaged: 0, unitCost: null }], invoiceId: null }],
    });
    const before = await run(ctrl.supplierLedger, { params: { supplierId: String(s._id) } });
    assert.deepEqual(before.body.entries.map((e) => [e.kind, e.debit]), [['delivery', 1000]]);
    await expense(s._id, { amount: 1000, paymentMode: 'cash', poId: po.insertedId, occurredAt: new Date('2026-09-02T06:00:00Z') });
    const after = await run(ctrl.supplierLedger, { params: { supplierId: String(s._id) } });
    assert.deepEqual([after.body.balance, after.body.advance, after.body.overdue], [0, 0, 0]);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && MONGOMS_SYSTEM_BINARY=$(which mongod) node --test src/controllers/v2/supplierLedger.controller.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Create `server/src/services/v2/supplierBooks.js`:

```js
import mongoose from 'mongoose';
import Supplier from '../../models/Supplier.js';
import SupplierInvoice from '../../models/v2/SupplierInvoice.js';
import PurchaseOrderV2 from '../../models/v2/PurchaseOrder.js';
import Expense from '../../models/Expense.js';
import { billPaymentMap } from './supplierLedger.js';

/**
 * Everything the supplier ledger reads (spec §15.1), four queries for any
 * number of suppliers. supplierIds null = every supplier of the restaurant.
 */
export async function loadBooks(restaurantId, supplierIds = null) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const sFilter = { restaurantId: rid };
  if (supplierIds) sFilter._id = { $in: supplierIds.map((id) => new mongoose.Types.ObjectId(String(id))) };
  const suppliers = await Supplier.find(sFilter)
    .select('name isActive openingBalance openingBalanceAt paymentTermsDays createdAt').lean();
  const ids = suppliers.map((s) => s._id);
  const [bills, pos, expenses] = await Promise.all([
    SupplierInvoice.find({ restaurantId: rid, supplierId: { $in: ids }, status: { $in: ['posted', 'voided'] }, postedAt: { $ne: null } })
      .select('supplierId invoiceNumber invoiceDate dueDate status postedAt voidedAt poId receiptSeq totals.grandTotal totals.taxable').lean(),
    PurchaseOrderV2.find({ restaurantId: rid, supplierId: { $in: ids }, $or: [{ 'receipts.0': { $exists: true } }, { 'lines.receivedQty': { $gt: 0 } }] })
      .select('supplierId poNumber lines._id lines.unitCost lines.receivedQty receipts createdAt updatedAt').lean(),
    Expense.find({ restaurantId: rid, supplierId: { $in: ids }, type: 'expense', 'voided.isVoided': { $ne: true }, 'approval.status': { $ne: 'rejected' } })
      .select('supplierId amount occurredAt paymentMode notes poId invoiceAllocations inventoryItems approval.status').lean(),
  ]);
  const out = new Map(suppliers.map((s) => [String(s._id), { supplier: s, bills: [], pos: [], expenses: [] }]));
  for (const b of bills) out.get(String(b.supplierId))?.bills.push(b);
  for (const p of pos) out.get(String(p.supplierId))?.pos.push(p);
  for (const e of expenses) out.get(String(e.supplierId))?.expenses.push(e);
  return out;
}

/** Computed paid/outstanding for every posted bill of these suppliers (spec §15.2). */
export async function billPayments(restaurantId, supplierIds) {
  const result = new Map();
  if (!supplierIds.length) return result;
  for (const books of (await loadBooks(restaurantId, supplierIds)).values()) {
    for (const [id, p] of billPaymentMap(books)) result.set(id, p);
  }
  return result;
}
```

Create `server/src/controllers/v2/supplierLedger.controller.js`:

```js
import mongoose from 'mongoose';
import Restaurant from '../../models/Restaurant.js';
import { assertRestaurantMatch } from './stock.controller.js';
import { sendError } from './bills.controller.js';
import { dateRangeInTZ } from '../../utils/dateRange.js';
import { loadBooks } from '../../services/v2/supplierBooks.js';
import { ledgerView, summaryRow } from '../../services/v2/supplierLedger.js';

/** Supplier ledger and payments (spec 2026-10-05 §15.3). Routes: billGuards in stock.routes.js. */

export const fail = (status, message) => Object.assign(new Error(message), { status });
const YMD = /^\d{4}-\d{2}-\d{2}$/;

export async function restaurantTz(restaurantId) {
  const r = await Restaurant.findById(restaurantId).select('settings.timezone').lean();
  return r?.settings?.timezone || 'Asia/Kolkata';
}

const ymdIn = (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

/** from/to are whole days in the restaurant's timezone; `to` is inclusive. */
function rangeOf(q, tz, { defaultMonth }) {
  let { from, to } = q;
  if (!from && !to && defaultMonth) {
    const today = ymdIn(new Date(), tz);
    from = `${today.slice(0, 8)}01`;
    to = today;
  }
  for (const v of [from, to]) if (v && !YMD.test(String(v))) throw fail(400, 'That date is not valid');
  if (from && to && from > to) throw fail(400, 'From date must be on or before to date');
  return {
    from: from ? dateRangeInTZ(String(from), tz).start : null,
    to: to ? dateRangeInTZ(String(to), tz).end : null,
    label: { from: from || null, to: to || null },
  };
}

async function oneSupplierBooks(restaurantId, supplierId) {
  if (!mongoose.isValidObjectId(supplierId)) throw fail(404, 'Supplier not found');
  const books = (await loadBooks(restaurantId, [supplierId])).get(String(supplierId));
  if (!books) throw fail(404, 'Supplier not found');
  return books;
}

export async function suppliersSummary(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const tz = await restaurantTz(restaurantId);
    const range = rangeOf(req.query || {}, tz, { defaultMonth: true });
    const now = new Date();
    const rows = [];
    for (const books of (await loadBooks(restaurantId)).values()) {
      const row = summaryRow({ ...books, from: range.from, to: range.to, now });
      if (row.isActive || row.balance !== 0) rows.push(row);
    }
    rows.sort((a, b) => a.name.localeCompare(b.name));
    res.json({ suppliers: rows, range: range.label });
  } catch (err) { sendError(res, err, next); }
}

const money2 = (n) => (Number(n) || 0).toFixed(2);
/** CSV cell, quoted when needed. */
function cell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
/**
 * Free text (labels carry expense notes) is defused: a = + - @ at the start
 * or after a "· " separator gets a leading ' so a spreadsheet never runs it.
 * Only the text column — numbers like -500.00 must stay numbers.
 */
const defuse = (s) => String(s).replace(/(^|·\s)([=+\-@])/g, "$1'$2");
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'supplier';
const KIND_LABEL = {
  opening: 'Opening balance', advance: 'Opening advance', bill: 'Bill', bill_void: 'Bill voided', delivery: 'Delivery',
  credit_purchase: 'Credit purchase', spot_purchase: 'Spot purchase', payment: 'Payment',
};

function toCsv(view, tz) {
  const rows = [['Date', 'Type', 'Details', 'Debit', 'Credit', 'Balance']];
  rows.push(['', 'Opening balance', '', '', '', money2(view.openingBalance)]);
  for (const e of view.entries) {
    rows.push([ymdIn(new Date(e.at), tz), KIND_LABEL[e.kind] || e.kind, defuse(e.label),
      e.debit ? money2(e.debit) : '', e.credit ? money2(e.credit) : '', money2(e.balance)]);
  }
  rows.push(['', 'Closing balance', '', money2(view.totals.debit), money2(view.totals.credit), money2(view.closingBalance)]);
  return `${rows.map((r) => r.map(cell).join(',')).join('\n')}\n`;
}

export async function supplierLedger(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const books = await oneSupplierBooks(restaurantId, req.params.supplierId);
    const tz = await restaurantTz(restaurantId);
    const range = rangeOf(req.query || {}, tz, { defaultMonth: false });
    const view = ledgerView({ ...books, from: range.from, to: range.to, now: new Date() });
    if (req.query?.format === 'csv') {
      const name = `ledger-${slug(books.supplier.name)}-${range.label.from || 'start'}-${range.label.to || ymdIn(new Date(), tz)}.csv`;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
      return res.send(toCsv(view, tz));
    }
    res.json({ ...view, range: range.label });
  } catch (err) { sendError(res, err, next); }
}
```

In `server/src/routes/v2/stock.routes.js` add the import next to `bills`:

```js
import * as supplierLedger from '../../controllers/v2/supplierLedger.controller.js';
```

and, directly after `const billGuards = [...guards, requireSupplierBillsV2];`:

```js
// Supplier ledger (spec §15.3). Static `/suppliers/summary` sits beside
// `/suppliers/:supplierId/*` safely: no GET `/suppliers/:supplierId` exists.
router.get('/suppliers/summary', ...billGuards, supplierLedger.suppliersSummary);
router.get('/suppliers/:supplierId/ledger', ...billGuards, supplierLedger.supplierLedger);
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && MONGOMS_SYSTEM_BINARY=$(which mongod) node --test src/controllers/v2/supplierLedger.controller.test.js src/services/v2/supplierLedger.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/supplierBooks.js server/src/controllers/v2/supplierLedger.controller.js server/src/controllers/v2/supplierLedger.controller.test.js server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory): supplier summary and ledger endpoints with CSV export (#13)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Record a payment; bills show paid status

**Files:**
- Modify: `server/src/controllers/v2/supplierLedger.controller.js` (add `recordSupplierPayment`)
- Modify: `server/src/routes/v2/stock.routes.js` (one route)
- Modify: `server/src/controllers/v2/bills.controller.js` (`listBills`, `getBill`)
- Test: `server/src/controllers/v2/supplierLedger.controller.test.js` (add `describe`), `server/src/controllers/v2/bills.controller.test.js` (add one `it`)

**Interfaces:**
- Consumes: `loadBooks`, `billPayments` (Task 3); `defaultAllocations`, `billPaymentMap`, `toPaise` (Task 2); `fail`, `restaurantTz` (Task 3).
- Produces: `POST /suppliers/:supplierId/payments` → 201 `{ payment: { _id, amount, occurredAt, paymentMode, invoiceAllocations }, balance }`; bills list/read rows gain `payment: { status, paid, outstanding } | null`.

- [ ] **Step 1: Write the failing tests**

Append to `server/src/controllers/v2/supplierLedger.controller.test.js` (same helpers):

```js
describe('record supplier payment', () => {
  async function owed() {
    const s = await Supplier.create({ restaurantId: RID, name: 'Anand' });
    const b1 = (await postedBill(s._id, { invoiceNumber: 'A-1', invoiceDate: new Date('2026-09-01T00:00:00Z'), totals: { taxable: 300, grandTotal: 300 } })).insertedId;
    const b2 = (await postedBill(s._id, { invoiceNumber: 'A-2', invoiceDate: new Date('2026-09-02T00:00:00Z'), totals: { taxable: 300, grandTotal: 300 } })).insertedId;
    return { s, b1, b2 };
  }
  const pay = (s, body, role) => run(ctrl.recordSupplierPayment, { params: { supplierId: String(s._id) }, body, role });

  it('creates an approved expense, oldest bill first by default, and the ledger reflects it', async () => {
    const { s, b1, b2 } = await owed();
    const r = await pay(s, { amount: 450, paymentMode: 'bank', reference: 'NEFT 123' });
    assert.equal(r.statusCode, 201);
    assert.deepEqual(r.body.payment.invoiceAllocations.map((a) => [String(a.invoiceId), a.amount]), [[String(b1), 300], [String(b2), 150]]);
    assert.equal(r.body.balance, 150);
    const e = await Expense.findById(r.body.payment._id).lean();
    assert.deepEqual([e.type, e.paymentMode, e.approval.status, String(e.supplierId), e.notes, e.paidTo, e.cashSource],
      ['expense', 'bank', 'approved', String(s._id), 'NEFT 123', 'Anand', 'drawer']);
  });

  it('explicit allocations are kept; [] means on account', async () => {
    const { s, b2 } = await owed();
    const r = await pay(s, { amount: 100, paymentMode: 'upi', allocations: [{ invoiceId: String(b2), amount: 100 }] });
    assert.deepEqual(r.body.payment.invoiceAllocations.map((a) => String(a.invoiceId)), [String(b2)]);
    const none = await pay(s, { amount: 50, paymentMode: 'cash', cashSource: 'reserve', allocations: [] });
    assert.deepEqual(none.body.payment.invoiceAllocations, []);
    assert.equal((await Expense.findById(none.body.payment._id).lean()).cashSource, 'reserve');
  });

  it('refuses bad input with the exact message', async () => {
    const { s, b1 } = await owed();
    const cases = [
      [{ amount: 0, paymentMode: 'upi' }, 400, 'Enter the amount paid'],
      [{ amount: 10.005, paymentMode: 'upi' }, 400, 'Amount can have at most 2 decimals'],
      [{ amount: 10, paymentMode: 'credit' }, 400, 'Pick how it was paid'],
      [{ amount: 10, paymentMode: 'upi', paidAt: '2099-01-01' }, 400, 'Payment date cannot be in the future'],
      [{ amount: 10, paymentMode: 'upi', expenseCategoryId: String(new mongoose.Types.ObjectId()) }, 400, 'Pick a valid expense category'],
      [{ amount: 10, paymentMode: 'upi', allocations: [{ invoiceId: String(new mongoose.Types.ObjectId()), amount: 5 }] }, 400, 'Pick a posted bill from this supplier'],
      [{ amount: 10, paymentMode: 'upi', allocations: [{ invoiceId: String(b1), amount: 5 }, { invoiceId: String(b1), amount: 5 }] }, 400, 'Each bill can appear once'],
      [{ amount: 10, paymentMode: 'upi', allocations: [{ invoiceId: String(b1), amount: 20 }] }, 400, 'Allocated more than the amount paid'],
      [{ amount: 500, paymentMode: 'upi', allocations: [{ invoiceId: String(b1), amount: 301 }] }, 400, 'Bill A-1 has only ₹300 left to pay'],
    ];
    for (const [body, code, msg] of cases) {
      const r = await pay(s, body);
      assert.deepEqual([r.statusCode, r.body.error], [code, msg], JSON.stringify(body));
    }
    const cashier = await pay(s, { amount: 10, paymentMode: 'upi' }, 'cashier');
    assert.deepEqual([cashier.statusCode, cashier.body.error], [403, 'Only an owner or manager can record a supplier payment']);
    assert.equal(await Expense.countDocuments({}), 0);
  });

  it('accepts a global or own expense category, and an inactive supplier can still be paid', async () => {
    const ExpenseCategory = (await import('../../models/ExpenseCategory.js')).default;
    const cat = await ExpenseCategory.collection.insertOne({ restaurantId: null, name: 'Raw Material / Purchase', kind: 'expense', archived: false });
    const s = await Supplier.create({ restaurantId: RID, name: 'Old', isActive: false, openingBalance: 100 });
    const r = await pay(s, { amount: 100, paymentMode: 'upi', expenseCategoryId: String(cat.insertedId), paidAt: '2026-09-15' });
    assert.equal(r.statusCode, 201);
    assert.equal(r.body.balance, 0);
  });
});
```

Append to `server/src/controllers/v2/bills.controller.test.js` inside the existing `describe('bills controller', …)`:

```js
  it('list and read carry the computed payment status of a posted bill', async () => {
    const { local, milk } = await fixtures();
    const line = { ingredientId: String(milk._id), description: 'Milk', billedQty: 10, packSize: 1, unitPrice: 50, gstRatePercent: 5 };
    const a = await run(ctrl.createBill, { body: { supplierId: String(local._id), invoiceNumber: 'P-1', invoiceDate: '2026-09-01', lines: [line] } });
    const draft = await run(ctrl.createBill, { body: { supplierId: String(local._id), lines: [] } });
    await run(ctrl.postBill, { params: { billId: String(a.body.bill._id) } });
    const Expense = (await import('../../models/Expense.js')).default;
    await Expense.create({ restaurantId: RID, type: 'expense', amount: 200, paymentMode: 'upi', supplierId: local._id, approval: { status: 'approved' } });
    const list = await run(ctrl.listBills, {});
    const byId = new Map(list.body.bills.map((b) => [String(b._id), b]));
    assert.deepEqual(byId.get(String(a.body.bill._id)).payment, { status: 'partial', paid: 200, outstanding: 325 });
    assert.equal(byId.get(String(draft.body.bill._id)).payment, null);
    const one = await run(ctrl.getBill, { params: { billId: String(a.body.bill._id) } });
    assert.equal(one.body.bill.payment.status, 'partial');
    await Expense.deleteMany({});
  });
```

(`getBill` returns `{ bill, … }` — check the existing `getBill` test in that file and read the payment where the bill object is; adjust only that path.)

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && MONGOMS_SYSTEM_BINARY=$(which mongod) node --test src/controllers/v2/supplierLedger.controller.test.js src/controllers/v2/bills.controller.test.js`
Expected: FAIL — `recordSupplierPayment` is not a function; `payment` undefined.

- [ ] **Step 3: Implement**

Add to `server/src/controllers/v2/supplierLedger.controller.js` (new imports at the top):

```js
import Expense from '../../models/Expense.js';
import ExpenseCategory from '../../models/ExpenseCategory.js';
import { defaultAllocations, billPaymentMap, buildEntries, toPaise } from '../../services/v2/supplierLedger.js';
```

```js
const PAY_MODES = new Set(['cash', 'upi', 'card', 'bank']);
const MAX_AMOUNT = 10000000;
const twoDp = (n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
const rupeesText = (n) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });

export async function recordSupplierPayment(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    if (!['owner', 'manager'].includes(req.user?.role)) throw fail(403, 'Only an owner or manager can record a supplier payment');
    const books = await oneSupplierBooks(restaurantId, req.params.supplierId);
    const b = req.body || {};

    const amount = Number(b.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT) throw fail(400, 'Enter the amount paid');
    if (!twoDp(amount)) throw fail(400, 'Amount can have at most 2 decimals');
    if (!PAY_MODES.has(b.paymentMode)) throw fail(400, 'Pick how it was paid');
    const cashSource = b.paymentMode === 'cash' && b.cashSource === 'reserve' ? 'reserve' : 'drawer';

    let occurredAt = new Date();
    if (b.paidAt) {
      const tz = await restaurantTz(restaurantId);
      occurredAt = YMD.test(String(b.paidAt)) ? dateRangeInTZ(String(b.paidAt), tz).start : new Date(b.paidAt);
      if (Number.isNaN(occurredAt.getTime())) throw fail(400, 'That date is not valid');
      if (occurredAt.getTime() > Date.now() + 60 * 1000) throw fail(400, 'Payment date cannot be in the future');
    }

    let category = null;
    if (b.expenseCategoryId) {
      const ok = mongoose.isValidObjectId(b.expenseCategoryId) && await ExpenseCategory.exists({
        _id: b.expenseCategoryId, archived: { $ne: true }, $or: [{ restaurantId: null }, { restaurantId }],
      });
      if (!ok) throw fail(400, 'Pick a valid expense category');
      category = b.expenseCategoryId;
    }

    let allocations;
    if (b.allocations === undefined || b.allocations === null) {
      allocations = defaultAllocations(books, amount);
    } else {
      if (!Array.isArray(b.allocations)) throw fail(400, 'Pick a posted bill from this supplier');
      const open = billPaymentMap(books);
      const numbers = new Map(buildEntries(books).entries.filter((e) => e.kind === 'bill').map((e) => [e.ref.billId, e.ref.invoiceNumber || '(no number)']));
      const seen = new Set();
      let sum = 0;
      allocations = b.allocations.map((a) => {
        const id = String(a?.invoiceId || '');
        if (!open.has(id)) throw fail(400, 'Pick a posted bill from this supplier');
        if (seen.has(id)) throw fail(400, 'Each bill can appear once');
        seen.add(id);
        const amt = Number(a.amount);
        if (!Number.isFinite(amt) || amt <= 0) throw fail(400, 'Enter the amount paid');
        if (!twoDp(amt)) throw fail(400, 'Amount can have at most 2 decimals');
        sum += toPaise(amt);
        return { invoiceId: id, amount: amt };
      });
      if (sum > toPaise(amount)) throw fail(400, 'Allocated more than the amount paid');
      for (const a of allocations) {
        const left = open.get(a.invoiceId).outstanding;
        if (toPaise(a.amount) > toPaise(left)) throw fail(400, `Bill ${numbers.get(a.invoiceId)} has only ₹${rupeesText(left)} left to pay`);
      }
    }

    const name = req.user?.name || req.user?.email || '';
    const exp = await Expense.create({
      restaurantId, type: 'expense', amount, occurredAt, category, paymentMode: b.paymentMode, cashSource,
      paidTo: books.supplier.name, supplierId: books.supplier._id, poId: null,
      spentBy: { staffId: null, name },
      recordedBy: { userId: req.user?.id || null, name, role: req.user?.role || '' },
      approval: { status: 'approved', by: req.user?.id || null, byName: name, at: new Date(), note: '' },
      notes: String(b.reference || '').trim().slice(0, 500) || `Payment to ${books.supplier.name}`,
      invoiceAllocations: allocations,
    });
    const after = await oneSupplierBooks(restaurantId, req.params.supplierId);
    const view = ledgerView({ ...after, now: new Date() });
    res.status(201).json({
      payment: { _id: exp._id, amount: exp.amount, occurredAt: exp.occurredAt, paymentMode: exp.paymentMode, invoiceAllocations: exp.invoiceAllocations },
      balance: view.balance,
    });
  } catch (err) { sendError(res, err, next); }
}
```

Route in `stock.routes.js`, after the ledger route:

```js
router.post('/suppliers/:supplierId/payments', ...billGuards, supplierLedger.recordSupplierPayment);
```

`server/src/controllers/v2/bills.controller.js` — import `import { billPayments } from '../../services/v2/supplierBooks.js';`. In `listBills`, after computing `supplierIds`:

```js
    const postedSuppliers = [...new Set(rows.filter((r) => r.status === 'posted' && r.supplierId).map((r) => String(r.supplierId)))];
    const payments = await billPayments(restaurantId, postedSuppliers);
```

and in the `rows.map(...)` object add `payment: r.status === 'posted' ? payments.get(String(r._id)) ?? null : null,`.

In `getBill`, after loading the bill and before responding, compute:

```js
    const payment = bill.status === 'posted' && bill.supplierId
      ? (await billPayments(restaurantId, [String(bill.supplierId)])).get(String(bill._id)) ?? null
      : null;
```

and put `payment` on the bill object in the response (e.g. `bill: { ...bill, payment }`), overriding the never-written stored field.

**Circular import check:** `supplierLedger.controller.js` imports `sendError` from `bills.controller.js`, and `bills.controller.js` imports `supplierBooks.js` (a service, not the controller) — no cycle.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && MONGOMS_SYSTEM_BINARY=$(which mongod) node --test src/controllers/v2/supplierLedger.controller.test.js src/controllers/v2/bills.controller.test.js src/services/v2/supplierLedger.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/v2/supplierLedger.controller.js server/src/controllers/v2/supplierLedger.controller.test.js server/src/controllers/v2/bills.controller.js server/src/controllers/v2/bills.controller.test.js server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory): record a supplier payment against bills; bills show what is paid (#13)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Client — API, supplier terms, Suppliers tab balances, ledger sheet

**Files:**
- Create: `client/src/pages/owner/inventory/v2/purchasing/money.js`
- Modify: `client/src/api/suppliersV2.js`
- Modify: `client/src/pages/owner/inventory/v2/purchasing/OrderSuppliesV2.jsx` (`SupplierRow` :235, `SupplierSheet` :269, `SuppliersTab` :401)
- Create: `client/src/pages/owner/inventory/v2/purchasing/SupplierLedgerSheet.jsx`
- Test: `client/src/pages/owner/inventory/v2/purchasing/__tests__/SupplierLedgerSheet.test.jsx`, `…/__tests__/supplierSheetGst.test.jsx` (add one test), `…/__tests__/OrderSuppliesV2.test.jsx` (add one test)

**Interfaces:**
- Consumes: Task 3/4 endpoints and response shapes; `voidExpense(rid, id, reason)` from `client/src/api/expenses.js`; `SheetShell`.
- Produces:
  - `suppliersSummary(rid, params)`, `supplierLedger(rid, id, params)`, `supplierLedgerCsv(rid, id, params)` (blob), `recordSupplierPayment(rid, id, body)` in `suppliersV2.js`
  - `money(n)` in `purchasing/money.js`
  - `<SupplierLedgerSheet rid supplierId supplierName onClose onPay />` — `onPay()` opens Task 6's sheet; exposes a reload via `key` (parent remounts it after a payment)

- [ ] **Step 1: Write the failing tests**

Create `client/src/pages/owner/inventory/v2/purchasing/__tests__/SupplierLedgerSheet.test.jsx`:

```jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';

const mockGet = vi.fn();
const mockPost = vi.fn();
vi.mock('../../../../../../api/axiosInstance.js', () => ({
  default: { get: (...a) => mockGet(...a), post: (...a) => mockPost(...a), patch: vi.fn(), delete: vi.fn() },
}));

import { MemoryRouter } from 'react-router-dom';
import SupplierLedgerSheet from '../SupplierLedgerSheet.jsx';

const mount = (props) => render(
  <MemoryRouter>
    <SupplierLedgerSheet rid="r1" supplierId="s1" supplierName="Anand" onClose={() => {}} onPay={() => {}} {...props} />
  </MemoryRouter>,
);

const view = {
  openingBalance: 200, closingBalance: 750, balance: 750, advance: 0, overdue: 400,
  ageing: { d0_30: 350, d31_60: 0, d61_90: 0, d90p: 400 }, totals: { debit: 1050, credit: 500 },
  entries: [
    { id: 'bill:b1', kind: 'bill', at: '2026-09-01T00:00:00Z', label: 'Bill A-1', ref: { billId: 'b1' }, debit: 1050, credit: 0, balance: 1250 },
    { id: 'exp:e1', kind: 'payment', at: '2026-09-10T06:00:00Z', label: 'Payment · UPI', ref: { expenseId: 'e1' }, debit: 0, credit: 500, balance: 750 },
  ],
  bills: [{ billId: 'b1', invoiceNumber: 'A-1', amount: 1050, paid: 500, outstanding: 550, status: 'partial', dueAt: null }],
  pending: [{ expenseId: 'e9', amount: 999, label: 'Awaiting' }],
  range: { from: null, to: null },
};

describe('SupplierLedgerSheet', () => {
  beforeEach(() => { vi.clearAllMocks(); mockGet.mockResolvedValue({ data: view }); });

  test('shows opening, entries with running balance, closing, overdue and awaiting approval', async () => {
    mount();
    expect(await screen.findByText('Bill A-1')).toBeTruthy();
    expect(mockGet).toHaveBeenCalledWith('/restaurants/r1/inventory/v2/suppliers/s1/ledger', { params: {} });
    expect(screen.getByText('Opening balance')).toBeTruthy();
    expect(screen.getByText('₹1,250')).toBeTruthy();
    expect(screen.getByText('Closing balance')).toBeTruthy();
    expect(screen.getByText(/Overdue ₹400/)).toBeTruthy();
    expect(screen.getByText(/1 payment awaiting approval/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Bill A-1' }).getAttribute('href')).toBe('/inventory/bills?bill=b1');
  });

  test('date range refetches; CSV downloads a blob with the same range', async () => {
    global.URL.createObjectURL = vi.fn(() => 'blob:x');
    global.URL.revokeObjectURL = vi.fn();
    mount();
    await screen.findByText('Bill A-1');
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-09-01' } });
    await waitFor(() => expect(mockGet).toHaveBeenLastCalledWith('/restaurants/r1/inventory/v2/suppliers/s1/ledger', { params: { from: '2026-09-01' } }));
    mockGet.mockResolvedValueOnce({ data: new Blob(['a,b']) });
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    await waitFor(() => expect(mockGet).toHaveBeenLastCalledWith('/restaurants/r1/inventory/v2/suppliers/s1/ledger',
      { params: { from: '2026-09-01', format: 'csv' }, responseType: 'blob' }));
  });

  test('voiding a payment asks for a reason, posts to the expense void, and reloads', async () => {
    mockPost.mockResolvedValue({ data: {} });
    mount();
    await screen.findByText('Payment · UPI');
    fireEvent.click(screen.getByRole('button', { name: 'Void payment' }));
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'typo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm void' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/restaurants/r1/expenses/e1/void', { reason: 'typo' }));
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(2));
  });

  test('Record payment calls onPay', async () => {
    const onPay = vi.fn();
    mount({ onPay });
    await screen.findByText('Bill A-1');
    fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    expect(onPay).toHaveBeenCalled();
  });
});
```

Add to `supplierSheetGst.test.jsx`:

```jsx
  test('sends payment terms in days, blank as null', async () => {
    mockPatch.mockResolvedValue({ data: {} });
    render(<SupplierSheet rid="r1" supplier={{ _id: 's1', name: 'A', paymentTermsDays: 7 }} onClose={() => {}} onSaved={() => {}} />);
    expect(screen.getByLabelText('Payment terms (days)').value).toBe('7');
    fireEvent.change(screen.getByLabelText('Payment terms (days)'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalled());
    expect(mockPatch.mock.calls[0][1].paymentTermsDays).toBeNull();
  });
```

Add to `OrderSuppliesV2.test.jsx` (read its existing setup first: how it mocks `useRestaurant` and axios; reuse it, setting `flags: { supplierBillsV2: true }` on the mocked restaurant for this test):

```jsx
  test('suppliers tab shows balance and overdue from the summary when supplier bills are on, and opens the ledger', async () => {
    // arrange the axios get mock by URL
    mockGet.mockImplementation((url) => {
      if (url.endsWith('/suppliers/summary')) return Promise.resolve({ data: { suppliers: [{ supplierId: 's1', name: 'Anand', balance: 750, overdue: 400, purchases: 1050, paid: 500 }] } });
      if (url.endsWith('/suppliers')) return Promise.resolve({ data: { suppliers: [{ _id: 's1', name: 'Anand', leadTimeDays: 1 }] } });
      if (url.endsWith('/suppliers/s1/ledger')) return Promise.resolve({ data: { entries: [], bills: [], pending: [], openingBalance: 0, closingBalance: 0, balance: 0, overdue: 0, ageing: {}, totals: { debit: 0, credit: 0 } } });
      return Promise.resolve({ data: {} });
    });
    render(/* the file's existing wrapper */ <OrderSuppliesV2 initialTab="suppliers" />);
    expect(await screen.findByText('Owe ₹750')).toBeTruthy();
    expect(screen.getByText('₹400 overdue')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ledger for Anand' }));
    expect(await screen.findByText('Closing balance')).toBeTruthy();
  });
```

(Wrap `render` exactly the way the file's other tests do — router and restaurant mocks. Keep the assertions.)

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/purchasing/__tests__/SupplierLedgerSheet.test.jsx src/pages/owner/inventory/v2/purchasing/__tests__/supplierSheetGst.test.jsx src/pages/owner/inventory/v2/purchasing/__tests__/OrderSuppliesV2.test.jsx`
Expected: FAIL — module not found / label not found.

- [ ] **Step 3: Implement**

`client/src/pages/owner/inventory/v2/purchasing/money.js`:

```js
/** Rupees for the supplier ledger screens: ₹1,250 / ₹12.5 / -₹300. */
export const money = (n) => {
  const v = Number(n || 0);
  return `${v < 0 ? '-' : ''}₹${Math.abs(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
};
```

`client/src/api/suppliersV2.js` — append:

```js
/** Supplier ledger and payments (spec §15.3) — behind flags.supplierBillsV2. */
export const suppliersSummary = (rid, params = {}) => axios.get(`${base(rid)}/suppliers/summary`, { params });
export const supplierLedger = (rid, id, params = {}) => axios.get(`${base(rid)}/suppliers/${id}/ledger`, { params });
export const supplierLedgerCsv = (rid, id, params = {}) =>
  axios.get(`${base(rid)}/suppliers/${id}/ledger`, { params: { ...params, format: 'csv' }, responseType: 'blob' });
export const recordSupplierPayment = (rid, id, body) => axios.post(`${base(rid)}/suppliers/${id}/payments`, body);
```

`client/src/pages/owner/inventory/v2/purchasing/SupplierLedgerSheet.jsx`:

```jsx
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import SheetShell from '../SheetShell.jsx';
import { supplierLedger, supplierLedgerCsv } from '../../../../../api/suppliersV2.js';
import { voidExpense } from '../../../../../api/expenses.js';
import { money } from './money.js';

const day = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const STATUS = { paid: 'Paid', partial: 'Part paid', unpaid: 'Unpaid' };

/** One supplier's ledger (spec §15, #13): running balance, bills with paid status, CSV, void a payment. */
export default function SupplierLedgerSheet({ rid, supplierId, supplierName, onClose, onPay }) {
  const [range, setRange] = useState({});
  const [view, setView] = useState(null);
  const [error, setError] = useState('');
  const [voiding, setVoiding] = useState(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      const { data } = await supplierLedger(rid, supplierId, range);
      setView(data);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not load the ledger');
    }
  }, [rid, supplierId, range]);

  useEffect(() => { load(); }, [load]);

  const setDate = (key) => (e) => setRange((r) => {
    const next = { ...r };
    if (e.target.value) next[key] = e.target.value; else delete next[key];
    return next;
  });

  async function downloadCsv() {
    try {
      const { data } = await supplierLedgerCsv(rid, supplierId, range);
      const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: 'text/csv' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `ledger-${supplierName}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError('Could not download the ledger');
    }
  }

  async function confirmVoid() {
    if (!reason.trim()) return;
    setBusy(true);
    try {
      await voidExpense(rid, voiding, reason.trim());
      setVoiding(null);
      setReason('');
      await load();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not void the payment');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SheetShell title={`${supplierName} — ledger`} onClose={onClose} wide>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs font-medium text-slate-600">From
          <input type="date" aria-label="From" value={range.from || ''} onChange={setDate('from')}
                 className="mt-1 block min-h-[44px] rounded-lg border border-slate-200 px-2 text-sm" />
        </label>
        <label className="text-xs font-medium text-slate-600">To
          <input type="date" aria-label="To" value={range.to || ''} onChange={setDate('to')}
                 className="mt-1 block min-h-[44px] rounded-lg border border-slate-200 px-2 text-sm" />
        </label>
        <button type="button" onClick={downloadCsv}
                className="min-h-[44px] rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-700">Download CSV</button>
        <button type="button" onClick={onPay}
                className="min-h-[44px] rounded-lg bg-slate-900 px-3 text-sm font-medium text-white">Record payment</button>
      </div>

      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {!view && !error && <p className="mt-3 text-sm text-slate-500">Loading…</p>}

      {view && (
        <>
          <p className="mt-3 text-sm text-slate-700">
            <span className="font-medium">{view.balance >= 0 ? `Owe ${money(view.balance)}` : `Advance ${money(-view.balance)}`}</span>
            {view.overdue > 0 && <span className="ml-2 text-red-700">Overdue {money(view.overdue)}</span>}
          </p>
          {view.pending?.length > 0 && (
            <p className="mt-1 text-xs text-amber-700">
              {view.pending.length} payment{view.pending.length === 1 ? '' : 's'} awaiting approval — not counted yet
            </p>
          )}

          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500">
                  <th className="py-1 pr-2">Date</th><th className="py-1 pr-2">Details</th>
                  <th className="py-1 pr-2 text-right">Debit</th><th className="py-1 pr-2 text-right">Credit</th>
                  <th className="py-1 text-right">Balance</th><th />
                </tr>
              </thead>
              <tbody>
                <tr className="border-t border-slate-100">
                  <td /><td className="py-2 pr-2 text-slate-600">Opening balance</td><td /><td />
                  <td className="py-2 text-right tabular-nums">{money(view.openingBalance)}</td><td />
                </tr>
                {view.entries.map((e) => (
                  <tr key={e.id} className={`border-t border-slate-100 ${e.voided ? 'text-slate-400 line-through' : ''}`}>
                    <td className="py-2 pr-2 whitespace-nowrap">{day(e.at)}</td>
                    <td className="py-2 pr-2">
                      {e.ref?.billId && e.kind === 'bill'
                        ? <Link to={`/inventory/bills?bill=${e.ref.billId}`} className="underline">{e.label}</Link>
                        : e.label}
                    </td>
                    <td className="py-2 pr-2 text-right tabular-nums">{e.debit ? money(e.debit) : ''}</td>
                    <td className="py-2 pr-2 text-right tabular-nums">{e.credit ? money(e.credit) : ''}</td>
                    <td className="py-2 text-right tabular-nums">{money(e.balance)}</td>
                    <td className="py-2 pl-2 text-right">
                      {e.kind === 'payment' && e.ref?.expenseId && (
                        <button type="button" onClick={() => setVoiding(e.ref.expenseId)} className="text-xs text-red-700 underline">Void payment</button>
                      )}
                    </td>
                  </tr>
                ))}
                <tr className="border-t border-slate-200 font-medium">
                  <td /><td className="py-2 pr-2">Closing balance</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{money(view.totals.debit)}</td>
                  <td className="py-2 pr-2 text-right tabular-nums">{money(view.totals.credit)}</td>
                  <td className="py-2 text-right tabular-nums">{money(view.closingBalance)}</td><td />
                </tr>
              </tbody>
            </table>
          </div>

          {view.bills?.length > 0 && (
            <>
              <h3 className="mt-4 text-sm font-medium text-slate-900">Bills</h3>
              <ul className="mt-2 space-y-1">
                {view.bills.map((b) => (
                  <li key={b.billId} className="flex justify-between text-sm">
                    <span>{b.invoiceNumber || '(no number)'} · {day(b.invoiceDate)}{b.dueAt ? ` · due ${day(b.dueAt)}` : ''}</span>
                    <span className="tabular-nums">{STATUS[b.status]}{b.outstanding > 0 ? ` · ${money(b.outstanding)} left` : ''}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}

      {voiding && (
        <div className="mt-4 rounded-lg border border-red-200 p-3">
          <label htmlFor="void-reason" className="block text-xs font-medium text-slate-600">Reason</label>
          <input id="void-reason" value={reason} onChange={(e) => setReason(e.target.value)}
                 className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm" />
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={() => { setVoiding(null); setReason(''); }}
                    className="min-h-[44px] flex-1 rounded-lg border border-slate-200 text-sm">Back</button>
            <button type="button" onClick={confirmVoid} disabled={busy || !reason.trim()}
                    className="min-h-[44px] flex-1 rounded-lg bg-red-700 text-sm font-medium text-white disabled:opacity-40">Confirm void</button>
          </div>
        </div>
      )}
    </SheetShell>
  );
}
```

`OrderSuppliesV2.jsx`:

1. `SupplierSheet` — add `paymentTermsDays: supplier?.paymentTermsDays ?? ''` to the initial form; in `save()`'s `body` add `paymentTermsDays: form.paymentTermsDays === '' ? null : Number(form.paymentTermsDays),`; after the lead-time input add:

```jsx
      <label className="mt-3 block text-xs font-medium text-slate-600" htmlFor="sup-terms">Payment terms (days)</label>
      <input
        id="sup-terms" type="number" inputMode="numeric" min="0" max="365" step="1" value={form.paymentTermsDays} onChange={set('paymentTermsDays')}
        placeholder="None"
        className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400"
      />
```

2. `SupplierRow({ s, onEdit, summary, onLedger })` — keep the existing button; when `summary` is present, replace the right-hand `lead` span's content with a balance column, and add a separate ledger button after it (wrap both in a flex `li`):

```jsx
function SupplierRow({ s, onEdit, summary, onLedger }) {
  return (
    <li className="flex gap-2">
      <button type="button" onClick={() => onEdit(s)}
              className="flex min-h-[56px] min-w-0 flex-1 items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2 text-left">
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-slate-900">{s.name}</span>
          <span className="block text-xs text-slate-500">{s.phone || 'No phone'}{s.email ? ` · ${s.email}` : ''}</span>
        </span>
        {summary ? (
          <span className="shrink-0 text-right text-xs">
            <span className="block font-medium text-slate-900">{summary.balance >= 0 ? `Owe ${money(summary.balance)}` : `Advance ${money(-summary.balance)}`}</span>
            {summary.overdue > 0 && <span className="block text-red-700">{money(summary.overdue)} overdue</span>}
          </span>
        ) : (
          <span className="shrink-0 text-xs text-slate-500">{s.leadTimeDays ?? 1}d lead</span>
        )}
      </button>
      {onLedger && (
        <button type="button" onClick={() => onLedger(s)} aria-label={`Ledger for ${s.name}`}
                className="min-h-[56px] shrink-0 rounded-xl border border-slate-200 px-3 text-xs font-medium text-slate-700">Ledger</button>
      )}
    </li>
  );
}
```

3. `SuppliersTab` — read the flag, load the summary when it is on, and host the ledger sheet (Task 6 adds the payment sheet at the marked spot):

```jsx
function SuppliersTab({ rid }) {
  const restaurant = useRestaurant();
  const ledgerOn = restaurant?.flags?.supplierBillsV2 === true;
  // …existing state…
  const [summary, setSummary] = useState(new Map());
  const [ledgerFor, setLedgerFor] = useState(null);
  const [ledgerKey, setLedgerKey] = useState(0);

  const load = useCallback(async () => {
    // …existing body; after setSuppliers(...):
    if (ledgerOn) {
      try {
        const { data: sum } = await suppliersSummary(rid);
        setSummary(new Map((sum?.suppliers || []).map((r) => [r.supplierId, r])));
      } catch { setSummary(new Map()); }
    }
  }, [rid, ledgerOn]);
```

Render rows as `<SupplierRow key={s._id} s={s} onEdit={setEditing} summary={ledgerOn ? summary.get(s._id) : null} onLedger={ledgerOn ? setLedgerFor : null} />`, and after the `SupplierSheet` block:

```jsx
      {ledgerFor && (
        <SupplierLedgerSheet
          key={ledgerKey}
          rid={rid}
          supplierId={ledgerFor._id}
          supplierName={ledgerFor.name}
          onClose={() => { setLedgerFor(null); load(); }}
          onPay={() => {/* Task 6 */}}
        />
      )}
```

Imports to add at the top: `suppliersSummary` from the suppliers API, `SupplierLedgerSheet from './SupplierLedgerSheet.jsx'`, `{ money } from './money.js'`. `useRestaurant` is already imported.

- [ ] **Step 4: Run tests to verify they pass**

Run the Step 2 command. Expected: PASS (every test in all three files).

- [ ] **Step 5: Commit**

```bash
git add client/src/api/suppliersV2.js client/src/pages/owner/inventory/v2/purchasing/
git commit -m "feat(inventory): supplier balances, payment terms and a ledger sheet with CSV on the Suppliers tab (#13)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Client — record a payment; paid chip on bills

**Files:**
- Create: `client/src/pages/owner/inventory/v2/purchasing/RecordPaymentSheet.jsx`
- Modify: `client/src/pages/owner/inventory/v2/purchasing/OrderSuppliesV2.jsx` (`SuppliersTab` — wire `onPay`)
- Modify: `client/src/pages/owner/inventory/v2/bills/BillsPage.jsx:79-80`
- Test: `client/src/pages/owner/inventory/v2/purchasing/__tests__/RecordPaymentSheet.test.jsx`, `client/src/pages/owner/inventory/v2/bills/__tests__/BillsPage.test.jsx` (add one test)

**Interfaces:**
- Consumes: `supplierLedger`, `recordSupplierPayment` (Task 5 API); `listExpenseCategories` from `client/src/api/expenses.js`; `money`.
- Produces: `<RecordPaymentSheet rid supplierId supplierName onClose onSaved />`.

- [ ] **Step 1: Write the failing tests**

Create `client/src/pages/owner/inventory/v2/purchasing/__tests__/RecordPaymentSheet.test.jsx`:

```jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';

const mockGet = vi.fn();
const mockPost = vi.fn();
vi.mock('../../../../../../api/axiosInstance.js', () => ({
  default: { get: (...a) => mockGet(...a), post: (...a) => mockPost(...a), patch: vi.fn(), delete: vi.fn() },
}));

import RecordPaymentSheet from '../RecordPaymentSheet.jsx';

const ledger = {
  bills: [
    { billId: 'b1', invoiceNumber: 'A-1', invoiceDate: '2026-09-01', dueAt: null, amount: 300, paid: 0, outstanding: 300, status: 'unpaid' },
    { billId: 'b2', invoiceNumber: 'A-2', invoiceDate: '2026-09-02', dueAt: null, amount: 300, paid: 100, outstanding: 200, status: 'partial' },
    { billId: 'b3', invoiceNumber: 'A-3', invoiceDate: '2026-08-02', dueAt: null, amount: 50, paid: 50, outstanding: 0, status: 'paid' },
  ],
};
const cats = { categories: [{ _id: 'c0', name: 'Rent' }, { _id: 'c1', name: 'Raw Material / Purchase' }] };

describe('RecordPaymentSheet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGet.mockImplementation((url) => Promise.resolve({ data: url.includes('/expenses/categories') ? cats : ledger }));
  });

  test('lists only unpaid bills; typing an amount fills oldest first; submit posts the allocations', async () => {
    mockPost.mockResolvedValue({ data: { balance: 0 } });
    const onSaved = vi.fn();
    render(<RecordPaymentSheet rid="r1" supplierId="s1" supplierName="Anand" onClose={() => {}} onSaved={onSaved} />);
    expect(await screen.findByText(/A-1/)).toBeTruthy();
    expect(screen.queryByText(/A-3/)).toBeNull();
    expect(screen.getByLabelText('Expense category').value).toBe('c1');
    fireEvent.change(screen.getByLabelText('Amount paid'), { target: { value: '350' } });
    expect(screen.getByLabelText('Pay towards A-1').value).toBe('300');
    expect(screen.getByLabelText('Pay towards A-2').value).toBe('50');
    fireEvent.change(screen.getByLabelText('Paid by'), { target: { value: 'bank' } });
    fireEvent.change(screen.getByLabelText('Reference'), { target: { value: 'NEFT 9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save payment' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalled());
    const [url, body] = mockPost.mock.calls[0];
    expect(url).toBe('/restaurants/r1/inventory/v2/suppliers/s1/payments');
    expect(body).toMatchObject({ amount: 350, paymentMode: 'bank', reference: 'NEFT 9', expenseCategoryId: 'c1',
      allocations: [{ invoiceId: 'b1', amount: 300 }, { invoiceId: 'b2', amount: 50 }] });
    expect(onSaved).toHaveBeenCalled();
  });

  test('edited allocations are sent as typed; more than the amount is refused before sending; server error shows', async () => {
    mockPost.mockRejectedValue({ response: { data: { error: 'Bill A-1 has only ₹300 left to pay' } } });
    render(<RecordPaymentSheet rid="r1" supplierId="s1" supplierName="Anand" onClose={() => {}} onSaved={() => {}} />);
    await screen.findByText(/A-1/);
    fireEvent.change(screen.getByLabelText('Amount paid'), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText('Pay towards A-2'), { target: { value: '80' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save payment' }));
    expect(await screen.findByText('Allocated more than the amount paid')).toBeTruthy();
    expect(mockPost).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Pay towards A-1'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save payment' }));
    expect(await screen.findByText('Bill A-1 has only ₹300 left to pay')).toBeTruthy();
    expect(mockPost.mock.calls[0][1].allocations).toEqual([{ invoiceId: 'b1', amount: 20 }, { invoiceId: 'b2', amount: 80 }]);
  });

  test('cash shows the drawer/reserve choice', async () => {
    render(<RecordPaymentSheet rid="r1" supplierId="s1" supplierName="Anand" onClose={() => {}} onSaved={() => {}} />);
    await screen.findByText(/A-1/);
    expect(screen.queryByLabelText('Cash from')).toBeNull();
    fireEvent.change(screen.getByLabelText('Paid by'), { target: { value: 'cash' } });
    expect(screen.getByLabelText('Cash from').value).toBe('drawer');
  });
});
```

Add to `client/src/pages/owner/inventory/v2/bills/__tests__/BillsPage.test.jsx` (reuse its mocks; make the list response include two posted bills):

```jsx
  test('a posted bill shows whether it is paid', async () => {
    // list response for this test:
    // [{ _id: 'p1', status: 'posted', totals: { grandTotal: 500 }, payment: { status: 'partial', paid: 200, outstanding: 300 }, invoiceNumber: 'P-1', supplierName: 'A', lineCount: 1, fileCount: 0 },
    //  { _id: 'p2', status: 'posted', totals: { grandTotal: 100 }, payment: { status: 'paid', paid: 100, outstanding: 0 }, invoiceNumber: 'P-2', supplierName: 'A', lineCount: 1, fileCount: 0 }]
    // …render as the file's other tests do…
    expect(await screen.findByText('Posted · ₹300 to pay')).toBeTruthy();
    expect(screen.getByText('Posted · Paid')).toBeTruthy();
  });
```

(Set the list mock for this test the way the file's other tests set theirs, with exactly the two rows in the comment.)

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/purchasing/__tests__/RecordPaymentSheet.test.jsx src/pages/owner/inventory/v2/bills/__tests__/BillsPage.test.jsx`
Expected: FAIL.

- [ ] **Step 3: Implement**

`client/src/pages/owner/inventory/v2/purchasing/RecordPaymentSheet.jsx`:

```jsx
import { useEffect, useMemo, useState } from 'react';
import SheetShell from '../SheetShell.jsx';
import { supplierLedger, recordSupplierPayment } from '../../../../../api/suppliersV2.js';
import { listExpenseCategories } from '../../../../../api/expenses.js';
import { money } from './money.js';

const MODES = [['upi', 'UPI'], ['cash', 'Cash'], ['bank', 'Bank transfer'], ['card', 'Card']];
const toPaise = (v) => Math.round((Number(v) || 0) * 100);
const PURCHASE_CAT = /purchase|raw|vegetable|grocery|supplier|vendor/i;
const todayYmd = () => new Date().toLocaleDateString('en-CA');

/** Fill unpaid bills oldest first (same order the server uses) — mirrors defaultAllocations. */
function fillOldest(bills, amount) {
  let rem = toPaise(amount);
  const out = {};
  for (const b of bills) {
    const t = Math.min(rem, toPaise(b.outstanding));
    out[b.billId] = t > 0 ? String(t / 100) : '';
    rem -= Math.max(t, 0);
  }
  return out;
}

/** Record a payment to a supplier against its bills (spec §15.3, #13). */
export default function RecordPaymentSheet({ rid, supplierId, supplierName, onClose, onSaved }) {
  const [bills, setBills] = useState([]);
  const [categories, setCategories] = useState([]);
  const [form, setForm] = useState({ amount: '', paymentMode: 'upi', cashSource: 'drawer', paidAt: todayYmd(), reference: '', expenseCategoryId: '' });
  const [alloc, setAlloc] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    Promise.all([supplierLedger(rid, supplierId), listExpenseCategories(rid).catch(() => ({ data: {} }))]).then(([l, c]) => {
      if (!live) return;
      const open = (l.data?.bills || []).filter((b) => b.outstanding > 0)
        .sort((a, b) => new Date(a.dueAt || a.invoiceDate) - new Date(b.dueAt || b.invoiceDate) || new Date(a.invoiceDate) - new Date(b.invoiceDate));
      setBills(open);
      const cats = c.data?.categories || [];
      setCategories(cats);
      const pick = cats.find((x) => PURCHASE_CAT.test(x.name));
      if (pick) setForm((f) => ({ ...f, expenseCategoryId: pick._id }));
    }).catch((err) => setError(err?.response?.data?.error || 'Could not load bills'));
    return () => { live = false; };
  }, [rid, supplierId]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const setAmount = (e) => {
    const v = e.target.value;
    setForm((f) => ({ ...f, amount: v }));
    setAlloc(fillOldest(bills, v));
  };
  const allocated = useMemo(() => Object.values(alloc).reduce((s, v) => s + toPaise(v), 0), [alloc]);

  async function save() {
    setError('');
    if (!(Number(form.amount) > 0)) { setError('Enter the amount paid'); return; }
    if (allocated > toPaise(form.amount)) { setError('Allocated more than the amount paid'); return; }
    setBusy(true);
    try {
      await recordSupplierPayment(rid, supplierId, {
        amount: Number(form.amount),
        paymentMode: form.paymentMode,
        ...(form.paymentMode === 'cash' ? { cashSource: form.cashSource } : {}),
        paidAt: form.paidAt,
        reference: form.reference.trim(),
        ...(form.expenseCategoryId ? { expenseCategoryId: form.expenseCategoryId } : {}),
        allocations: bills.filter((b) => toPaise(alloc[b.billId]) > 0).map((b) => ({ invoiceId: b.billId, amount: Number(alloc[b.billId]) })),
      });
      onSaved();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not save the payment');
    } finally {
      setBusy(false);
    }
  }

  const input = 'mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400';
  return (
    <SheetShell title={`Pay ${supplierName}`} onClose={onClose}>
      <label htmlFor="pay-amount" className="block text-xs font-medium text-slate-600">Amount paid</label>
      <input id="pay-amount" type="number" inputMode="decimal" min="0" step="0.01" value={form.amount} onChange={setAmount} className={input} />

      <label htmlFor="pay-mode" className="mt-3 block text-xs font-medium text-slate-600">Paid by</label>
      <select id="pay-mode" value={form.paymentMode} onChange={set('paymentMode')} className={input}>
        {MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>

      {form.paymentMode === 'cash' && (
        <>
          <label htmlFor="pay-cash" className="mt-3 block text-xs font-medium text-slate-600">Cash from</label>
          <select id="pay-cash" value={form.cashSource} onChange={set('cashSource')} className={input}>
            <option value="drawer">Cash drawer</option>
            <option value="reserve">Reserve (not the drawer)</option>
          </select>
        </>
      )}

      <label htmlFor="pay-date" className="mt-3 block text-xs font-medium text-slate-600">Date</label>
      <input id="pay-date" type="date" max={todayYmd()} value={form.paidAt} onChange={set('paidAt')} className={input} />

      <label htmlFor="pay-ref" className="mt-3 block text-xs font-medium text-slate-600">Reference</label>
      <input id="pay-ref" value={form.reference} onChange={set('reference')} placeholder="UTR / cheque no." className={input} />

      <label htmlFor="pay-cat" className="mt-3 block text-xs font-medium text-slate-600">Expense category</label>
      <select id="pay-cat" value={form.expenseCategoryId} onChange={set('expenseCategoryId')} className={input}>
        <option value="">None</option>
        {categories.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
      </select>

      {bills.length > 0 && (
        <>
          <h3 className="mt-4 text-sm font-medium text-slate-900">Towards bills</h3>
          <ul className="mt-2 space-y-2">
            {bills.map((b) => (
              <li key={b.billId} className="flex items-center justify-between gap-2 text-sm">
                <span>{b.invoiceNumber || '(no number)'} · {money(b.outstanding)} left</span>
                <input type="number" inputMode="decimal" min="0" step="0.01" aria-label={`Pay towards ${b.invoiceNumber || '(no number)'}`}
                       value={alloc[b.billId] ?? ''} onChange={(e) => setAlloc((a) => ({ ...a, [b.billId]: e.target.value }))}
                       className="min-h-[44px] w-28 rounded-lg border border-slate-200 px-2 text-right text-sm" />
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-slate-500">
            {money(allocated / 100)} towards bills{toPaise(form.amount) > allocated ? ` · ${money((toPaise(form.amount) - allocated) / 100)} on account` : ''}
          </p>
        </>
      )}

      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <div className="mt-4 flex gap-2">
        <button type="button" onClick={onClose} className="min-h-[44px] flex-1 rounded-lg border border-slate-200 text-sm font-medium text-slate-700">Back</button>
        <button type="button" onClick={save} disabled={busy}
                className="min-h-[44px] flex-1 rounded-lg bg-slate-900 text-sm font-medium text-white disabled:opacity-40">
          {busy ? 'Saving…' : 'Save payment'}
        </button>
      </div>
    </SheetShell>
  );
}
```

(`GET /expenses/categories` answers `{ categories: [...] }` — `expenses.controller.js:552`.)

`OrderSuppliesV2.jsx` `SuppliersTab` — add `const [paying, setPaying] = useState(null);`, set `onPay={() => setPaying(ledgerFor)}` on the ledger sheet, and render:

```jsx
      {paying && (
        <RecordPaymentSheet
          rid={rid}
          supplierId={paying._id}
          supplierName={paying.name}
          onClose={() => setPaying(null)}
          onSaved={() => { setPaying(null); setLedgerKey((k) => k + 1); load(); }}
        />
      )}
```

(import `RecordPaymentSheet from './RecordPaymentSheet.jsx'`). Both sheets are mounted at once while paying; `SheetShell` traps focus in whichever mounted last, which is the payment sheet — the intended one.

`BillsPage.jsx` line 80 — replace the status span with:

```jsx
                <span className="block text-xs text-slate-500">
                  {STATUS_LABEL[b.status] || b.status}
                  {b.status === 'posted' && b.payment && (b.payment.outstanding > 0 ? ` · ${money(b.payment.outstanding)} to pay` : ' · Paid')}
                </span>
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/purchasing/__tests__/ src/pages/owner/inventory/v2/bills/__tests__/`
Expected: PASS (whole folders — catches regressions in neighbouring sheets).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/inventory/v2/purchasing/ client/src/pages/owner/inventory/v2/bills/BillsPage.jsx client/src/pages/owner/inventory/v2/bills/__tests__/BillsPage.test.jsx
git commit -m "feat(inventory): record a supplier payment against its bills; bills list shows what is left to pay (#13)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Docs and a neighbour-suite check

**Files:**
- Modify: `CLAUDE.md` (in the "Unified Inventory Architecture" area, after the Phase D paragraph — add a short "Supplier ledger" paragraph)
- Modify: spec `§15.5` only if anything in this plan changed during execution

- [ ] **Step 1: Write the CLAUDE.md paragraph**

```markdown
**Supplier ledger (inventory v2, `flags.supplierBillsV2`)** — spec `2026-10-05-inventory-sales-upgrades-design.md` §15. Read model only: `services/v2/supplierLedger.js` (pure: entries, settlement, ageing) over posted/voided `SupplierInvoice`s, PO deliveries without a posted bill, and every approved non-voided `Expense` with a `supplierId` (`credit` mode = bought on credit; with `inventoryItems` = paid on the spot). A payment is a normal `Expense` plus `invoiceAllocations`; bill paid status is computed on read (`SupplierInvoice.payment` is never written). Routes: `GET /inventory/v2/suppliers/summary`, `GET /suppliers/:id/ledger[?format=csv]`, `POST /suppliers/:id/payments` (owner/manager).
```

- [ ] **Step 2: Run the neighbouring server suites** (not the full suite — owner decision)

Run: `cd server && MONGOMS_SYSTEM_BINARY=$(which mongod) node --test src/services/v2/*.test.js src/controllers/v2/*.test.js src/models/expense.allocations.test.js`
Expected: no failures outside the Baseline list in Global Constraints. Record the pass/fail counts in the commit body.

Then: `cd server && npx vitest run src/controllers/expenses` — the expense tests that exist under vitest; only the Baseline `summary` failures are allowed.

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md docs/superpowers/specs/2026-10-05-inventory-sales-upgrades-design.md
git commit -m "docs: supplier ledger architecture note

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
