# Two-Pool Cash Accounting Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Track running **cash-in-hand** and **cash-in-bank** pools (surfaced in Master Reports) and let a cash expense larger than today's drawer be paid from the overall reserve without breaking the daily drawer tally.

**Architecture:** Additive on top of the existing daily drawer. A new `Expense.cashSource` tag ('drawer' | 'reserve') excludes reserve-paid cash expenses from the three daily-drawer expected-cash calculations, while a new all-time aggregation (`computeCashPosition`) derives both cumulative pools independent of the drawer. A short-expense prompt on the two expense forms sets the tag; a Cash-position panel on Master Register shows the totals.

**Tech Stack:** Node/Express (ES modules), Mongoose, MongoDB aggregation; React + Vite + Tailwind; server tests `node --test` + mongodb-memory-server; client tests vitest.

## Global Constraints

- Server is ES modules (`import`/`export`).
- Server tests run with `MONGOMS_ARCH=arm64 MONGOMS_STARTUP_TIMEOUT=60000 node --test <file>` on this Mac.
- Client tests run under Node 22 (`nvm use 22`) with `npx vitest run <file>`.
- Money math: round to 2 dp via `Math.round(x * 100) / 100`.
- Split-tender sales use `orderTenderBuckets` / `tenderProjectStages` from `server/src/utils/paymentTender.js` (folds `manual → cash`); only the cash slice feeds cash-in-hand.
- `credit` payment mode is excluded from both pools (pay-later, no money moved).
- UI uses real inline SVG icons, never emoji.
- No push to origin/main without explicit per-time OK.
- Commit trailer on every commit:
  ```
  Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01C8pm2F8VGTEyvtPQmb2JRJ
  ```

---

## File Structure

- `server/src/models/Expense.js` — add `cashSource` field.
- `server/src/models/Restaurant.js` — add `settings.cashRegister.fixedFloat`.
- `server/src/controllers/expenses.controller.js` — `createExpense` accepts `cashSource`.
- `server/src/controllers/shift.controller.js` — exclude reserve from `getCurrentShift` + `getDailyReport` drawer math.
- `server/src/services/drawerClose.service.js` — exclude reserve from `buildCloseReportFields`.
- `server/src/services/cashPosition.service.js` — **new** `computeCashPosition(restaurantId)`.
- `server/src/controllers/cashPosition.controller.js` — **new** `getCashPosition`.
- `server/src/routes/*` — mount `GET /restaurants/:rid/reports/cash-position`.
- `client/src/api/reports.js` — `fetchCashPosition`.
- `client/src/pages/owner/expenses/RecordExpenseForm.jsx` + `client/src/pages/owner/cash-register/QuickAdd.jsx` — short-expense prompt.
- `client/src/pages/owner/MasterRegisterPage.jsx` — Cash-position panel.

---

## Task 1: `Expense.cashSource` field + `createExpense` accepts it

**Files:**
- Modify: `server/src/models/Expense.js` (after the `paymentMode` field, ~line 15)
- Modify: `server/src/controllers/expenses.controller.js` (the `doc` object in `createExpense`, ~line 106-125)
- Test: `server/src/controllers/expenseCashSource.test.js`

**Interfaces:**
- Produces: `Expense.cashSource: 'drawer' | 'reserve'` (default `'drawer'`); `createExpense` reads `req.body.cashSource` and persists `'reserve'` only when `paymentMode === 'cash'` and `cashSource === 'reserve'`, else `'drawer'`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/expenseCashSource.test.js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Expense from '../models/Expense.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Expense.deleteMany({}); });

test('cashSource defaults to drawer and accepts reserve', async () => {
  const rid = new mongoose.Types.ObjectId();
  const a = await Expense.create({ restaurantId: rid, type: 'expense', amount: 100, paymentMode: 'cash' });
  assert.equal(a.cashSource, 'drawer');
  const b = await Expense.create({ restaurantId: rid, type: 'expense', amount: 100, paymentMode: 'cash', cashSource: 'reserve' });
  assert.equal(b.cashSource, 'reserve');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_STARTUP_TIMEOUT=60000 node --test src/controllers/expenseCashSource.test.js`
Expected: FAIL — `cashSource` is `undefined` (field not in schema).

- [ ] **Step 3: Add the schema field**

In `server/src/models/Expense.js`, immediately after the `paymentMode` line, add:

```js
    // Which cash pool a CASH expense was paid from. 'reserve' = paid from the accumulated
    // overall cash-in-hand (drawer was short) → excluded from the daily drawer's expected
    // cash so the till still tallies, but still reduces the cumulative Total cash in hand.
    // Only meaningful when paymentMode === 'cash'.
    cashSource: { type: String, enum: ['drawer', 'reserve'], default: 'drawer' },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_STARTUP_TIMEOUT=60000 node --test src/controllers/expenseCashSource.test.js`
Expected: PASS

- [ ] **Step 5: Persist it in `createExpense`**

In `server/src/controllers/expenses.controller.js`, in the `doc` object (after the `paymentMode,` line), add:

```js
      cashSource: paymentMode === 'cash' && b.cashSource === 'reserve' ? 'reserve' : 'drawer',
```

- [ ] **Step 6: Commit**

```bash
git add server/src/models/Expense.js server/src/controllers/expenses.controller.js server/src/controllers/expenseCashSource.test.js
git commit -m "feat(cash): Expense.cashSource tag (drawer|reserve)"   # + trailer
```

---

## Task 2: Exclude reserve-paid cash expenses from the daily drawer math

Reserve-paid cash expenses must NOT reduce the drawer's expected cash or variance, in all three places the drawer expected-cash is computed.

**Files:**
- Modify: `server/src/controllers/shift.controller.js` — `getCurrentShift` (expense loop, ~L317-327) and `getDailyReport` (select ~L471 + expense loop ~L488)
- Modify: `server/src/services/drawerClose.service.js` — `buildCloseReportFields` (`cashAgg` `$match`, ~L75-86)
- Test: `server/src/services/drawerReserve.test.js`

**Interfaces:**
- Consumes: `Expense.cashSource` (Task 1).
- Produces: drawer expected-cash (`getCurrentShift().cash.expected`, `getDailyReport().cash.cashInHand`, `buildCloseReportFields().paymentSummary.cash.expected`) all EXCLUDE `cashSource === 'reserve'` cash expenses.

- [ ] **Step 1: Write the failing test (close path is the cleanest unit)**

```js
// server/src/services/drawerReserve.test.js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Expense from '../models/Expense.js';
import { buildCloseReportFields } from './drawerClose.service.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Expense.deleteMany({}); });

test('reserve-paid cash expense does not reduce drawer expected cash', async () => {
  const rid = new mongoose.Types.ObjectId();
  const start = new Date(Date.now() - 3600_000), end = new Date();
  const base = { restaurantId: rid, type: 'expense', paymentMode: 'cash', occurredAt: new Date(),
    approval: { status: 'approved' } };
  await Expense.create({ ...base, amount: 200, cashSource: 'drawer' });   // hits drawer
  await Expense.create({ ...base, amount: 3000, cashSource: 'reserve' });  // must NOT hit drawer

  const fields = await buildCloseReportFields({
    restaurantId: rid, orders: [], openingFloat: 1000, actualCash: null,
    shiftStart: start, shiftEnd: end, denominations: [], notes: '',
  });
  // expected = float(1000) + cashSales(0) + deposits(0) - cashExpenses(200 only) - withdrawals(0)
  assert.equal(fields.paymentSummary.cash.expected, 800);
  assert.equal(fields.paymentSummary.cash.expenses, 200);
});
```

(Confirm `buildCloseReportFields`'s exact argument shape by reading its signature at the top of `drawerClose.service.js`; adjust the call to match if the params differ.)

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_STARTUP_TIMEOUT=60000 node --test src/services/drawerReserve.test.js`
Expected: FAIL — expected is 800 − 3000 = −2200 because the reserve expense is currently counted.

- [ ] **Step 3: Exclude reserve in `buildCloseReportFields`**

In `server/src/services/drawerClose.service.js`, add one line to the `cashAgg` `$match` (after `paymentMode: 'cash',`):

```js
        cashSource: { $ne: 'reserve' },
```

(`$ne: 'reserve'` keeps `'drawer'` and legacy/missing values; deposits/withdrawals are never `'reserve'`, so this only drops reserve-paid expenses.)

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_STARTUP_TIMEOUT=60000 node --test src/services/drawerReserve.test.js`
Expected: PASS

- [ ] **Step 5: Apply the same exclusion in `getCurrentShift`**

In `server/src/controllers/shift.controller.js`, in the `getCurrentShift` expense loop, change the cash `expense` branch (currently `if (e.type === 'expense') expenseTotal += amt;`) to:

```js
        if (e.type === 'expense') { if (e.cashSource !== 'reserve') expenseTotal += amt; }
```

Ensure the `getCurrentShift` expenses query `.select(...)` includes `cashSource` (add it if absent).

- [ ] **Step 6: Apply the same exclusion in `getDailyReport`**

In `server/src/controllers/shift.controller.js` `getDailyReport`:
- Add `cashSource` to the `expDocs` `.select('type amount paymentMode ...')` (~L471).
- Change the final accumulate line (~L488) from `expenseTotal += amt; if (isCash) cashExpenseTotal += amt; else if (isDigital) digitalExpenseTotal += amt;` to:

```js
      expenseTotal += amt;
      if (isCash) { if (e.cashSource !== 'reserve') cashExpenseTotal += amt; }
      else if (isDigital) digitalExpenseTotal += amt;
```

(Display total `expenseTotal` and the category `groups` still include reserve-paid expenses — only the drawer accumulator `cashExpenseTotal` drops them.)

- [ ] **Step 7: Run the existing drawer/report tests to confirm no regression**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_STARTUP_TIMEOUT=60000 node --test src/controllers/dailyReport.test.js src/services/drawerReserve.test.js`
Expected: PASS (existing daily-report assertions unaffected — default `cashSource` is `'drawer'`).

- [ ] **Step 8: Commit**

```bash
git add server/src/controllers/shift.controller.js server/src/services/drawerClose.service.js server/src/services/drawerReserve.test.js
git commit -m "feat(cash): reserve-paid cash expenses skip the daily drawer tally"   # + trailer
```

---

## Task 3: `settings.cashRegister.fixedFloat` on Restaurant

**Files:**
- Modify: `server/src/models/Restaurant.js` (inside the `settings` sub-schema)
- Test: `server/src/models/restaurantFixedFloat.test.js`

**Interfaces:**
- Produces: `restaurant.settings.cashRegister.fixedFloat: Number` (default `0`).

- [ ] **Step 1: Write the failing test**

```js
// server/src/models/restaurantFixedFloat.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Restaurant from './Restaurant.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

test('settings.cashRegister.fixedFloat defaults to 0 and persists', async () => {
  const r = await Restaurant.create({ name: 'T', settings: { cashRegister: { fixedFloat: 2000 } } });
  assert.equal(r.settings.cashRegister.fixedFloat, 2000);
  const r2 = await Restaurant.create({ name: 'U' });
  assert.equal(r2.settings.cashRegister?.fixedFloat ?? 0, 0);
});
```

(If `Restaurant` requires more fields to create, mirror an existing `Restaurant.js` test's minimal fixture.)

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_STARTUP_TIMEOUT=60000 node --test src/models/restaurantFixedFloat.test.js`
Expected: FAIL — `fixedFloat` stripped (not in schema).

- [ ] **Step 3: Add the field**

In `server/src/models/Restaurant.js`, inside the `settings` object, add:

```js
      cashRegister: {
        // Fixed change-money float kept in the till. Shown separately in the Cash position
        // panel; NOT part of either running pool total. Owner-set once.
        fixedFloat: { type: Number, default: 0, min: 0 },
      },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_STARTUP_TIMEOUT=60000 node --test src/models/restaurantFixedFloat.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Restaurant.js server/src/models/restaurantFixedFloat.test.js
git commit -m "feat(cash): settings.cashRegister.fixedFloat"   # + trailer
```

---

## Task 4: `computeCashPosition` service (cumulative + today, both pools)

**Files:**
- Create: `server/src/services/cashPosition.service.js`
- Test: `server/src/services/cashPosition.test.js`

**Interfaces:**
- Consumes: `Expense.cashSource` is irrelevant here — the pools count ALL cash expenses. `tenderProjectStages` from `utils/paymentTender.js`; `businessDayStartFor` from `services/drawerClose.service.js`.
- Produces: `computeCashPosition(restaurantId) => { cashInHand: {total, today}, cashInBank: {total, today}, float }` (all numbers, 2dp).

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/cashPosition.test.js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Expense from '../models/Expense.js';
import Restaurant from '../models/Restaurant.js';
import { computeCashPosition } from './cashPosition.service.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Promise.all([Order.deleteMany({}), Expense.deleteMany({}), Restaurant.deleteMany({})]); });

test('computes cumulative + today for both pools; reserve-paid still reduces cash-in-hand', async () => {
  const r = await Restaurant.create({ name: 'T', settings: { timezone: 'Asia/Kolkata', cashRegister: { fixedFloat: 2000 } } });
  const rid = r._id;
  const now = new Date();
  const old = new Date(Date.now() - 5 * 24 * 3600_000); // clearly a prior business day
  const ord = (paymentMethod, total, at) => ({ restaurantId: rid, status: 'served', paymentMethod, total, createdAt: at, orderNumber: `O${Math.random()}` });
  await Order.create(ord('cash', 5000, old));   // cash-in-hand
  await Order.create(ord('cash', 4000, now));   // cash today
  await Order.create(ord('upi', 8000, old));    // cash-in-bank
  await Order.create(ord('upi', 6000, now));    // bank today
  const exp = (amount, paymentMode, at, cashSource) => Expense.create({ restaurantId: rid, type: 'expense', amount, paymentMode, cashSource, occurredAt: at, approval: { status: 'approved' } });
  await exp(1500, 'cash', old, 'drawer');       // reduces cash-in-hand
  await exp(3000, 'cash', now, 'reserve');       // reserve-paid: STILL reduces cash-in-hand total
  await exp(1000, 'upi', now, undefined);        // reduces cash-in-bank

  const pos = await computeCashPosition(rid);
  // cash-in-hand total = 5000 + 4000 - 1500 - 3000 = 4500
  assert.equal(pos.cashInHand.total, 4500);
  // cash-in-hand today = 4000 - 3000 = 1000
  assert.equal(pos.cashInHand.today, 1000);
  // cash-in-bank total = 8000 + 6000 - 1000 = 13000
  assert.equal(pos.cashInBank.total, 13000);
  // cash-in-bank today = 6000 - 1000 = 5000
  assert.equal(pos.cashInBank.today, 5000);
  assert.equal(pos.float, 2000);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_STARTUP_TIMEOUT=60000 node --test src/services/cashPosition.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the service**

```js
// server/src/services/cashPosition.service.js
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Expense from '../models/Expense.js';
import Restaurant from '../models/Restaurant.js';
import { tenderProjectStages } from '../utils/paymentTender.js';
import { businessDayStartFor } from './drawerClose.service.js';

const LIVE_STATUSES = ['received', 'preparing', 'ready', 'served', 'delivered', 'out_for_delivery'];
const r2 = (n) => Math.round((n || 0) * 100) / 100;

/**
 * Two running cash pools for a restaurant, all-time and for today's business day.
 * cashInHand = cash sales + cash deposits − ALL cash expenses − cash withdrawals.
 * cashInBank = (upi+card+online) sales − {upi,card,bank} expenses/withdrawals.
 * Both independent of the daily drawer's float; `float` is the fixed change money.
 */
export async function computeCashPosition(restaurantId) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const rest = await Restaurant.findById(rid)
    .select('settings.businessDayStart settings.cashRegister.fixedFloat').lean();
  const offsetMin = rest?.settings?.businessDayStart || 0;
  const dayStart = businessDayStartFor(new Date(), offsetMin);

  // Sales, split-tender-aware, per method, all-time + today.
  const salesAgg = await Order.aggregate([
    { $match: { restaurantId: rid, status: { $in: LIVE_STATUSES }, 'internal.isInternal': { $ne: true } } },
    ...tenderProjectStages({ amountExpr: '$total', foldManualToCash: true }),
    { $group: {
      _id: '$__tenders.method',
      total: { $sum: '$__tenders.amount' },
      today: { $sum: { $cond: [{ $gte: ['$createdAt', dayStart] }, '$__tenders.amount', 0] } },
    } },
  ]);
  const sales = { cash: { total: 0, today: 0 }, bank: { total: 0, today: 0 } };
  for (const row of salesAgg) {
    const bucket = row._id === 'cash' ? sales.cash : (['upi', 'card', 'online'].includes(row._id) ? sales.bank : null);
    if (!bucket) continue; // 'unpaid' ignored
    bucket.total += row.total; bucket.today += row.today;
  }

  // Money out, all-time + today, split by cash vs digital (credit excluded).
  const expAgg = await Expense.aggregate([
    { $match: { restaurantId: rid, 'approval.status': 'approved', 'voided.isVoided': { $ne: true },
      paymentMode: { $ne: 'credit' } } },
    { $group: {
      _id: { cash: { $eq: ['$paymentMode', 'cash'] }, type: '$type' },
      total: { $sum: '$amount' },
      today: { $sum: { $cond: [{ $gte: ['$occurredAt', dayStart] }, '$amount', 0] } },
    } },
  ]);
  const out = { cash: { exp: { total: 0, today: 0 }, wd: { total: 0, today: 0 }, dep: { total: 0, today: 0 } },
    bank: { exp: { total: 0, today: 0 }, wd: { total: 0, today: 0 } } };
  for (const row of expAgg) {
    const side = row._id.cash ? out.cash : out.bank;
    const key = row._id.type === 'withdrawal' ? 'wd' : row._id.type === 'deposit' ? 'dep' : 'exp';
    if (!side[key]) continue; // bank has no 'dep' bucket
    side[key].total += row.total; side[key].today += row.today;
  }

  const cashInHand = {
    total: r2(sales.cash.total + out.cash.dep.total - out.cash.exp.total - out.cash.wd.total),
    today: r2(sales.cash.today + out.cash.dep.today - out.cash.exp.today - out.cash.wd.today),
  };
  const cashInBank = {
    total: r2(sales.bank.total - out.bank.exp.total - out.bank.wd.total),
    today: r2(sales.bank.today - out.bank.exp.today - out.bank.wd.today),
  };
  return { cashInHand, cashInBank, float: r2(rest?.settings?.cashRegister?.fixedFloat) };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_STARTUP_TIMEOUT=60000 node --test src/services/cashPosition.test.js`
Expected: PASS. (If `tenderProjectStages` emits a different tender field name than `$__tenders`, read `utils/paymentTender.js` and match it exactly.)

- [ ] **Step 5: Commit**

```bash
git add server/src/services/cashPosition.service.js server/src/services/cashPosition.test.js
git commit -m "feat(cash): computeCashPosition running pools service"   # + trailer
```

---

## Task 5: `GET /reports/cash-position` endpoint

**Files:**
- Create: `server/src/controllers/cashPosition.controller.js`
- Modify: the router that owns `/restaurants/:rid/reports/*` (same file that mounts Master Register — grep `reports/master`; likely `server/src/routes/masterRegister.routes.js` or a reports router)
- Test: `server/src/controllers/cashPositionRoute.test.js` (or extend an existing route test harness)

**Interfaces:**
- Consumes: `computeCashPosition` (Task 4).
- Produces: `GET /api/v1/restaurants/:rid/reports/cash-position` → `200 { cashInHand, cashInBank, float }`; gated `requireOwnerOrManager` + `requireActivePlan` + `requirePlanFeature('shiftReports')` (same gate as Master Register).

- [ ] **Step 1: Write the controller**

```js
// server/src/controllers/cashPosition.controller.js
import { computeCashPosition } from '../services/cashPosition.service.js';

export async function getCashPosition(req, res, next) {
  try {
    const restaurantId = req.params.rid || req.user?.restaurantId;
    const data = await computeCashPosition(restaurantId);
    res.json(data);
  } catch (err) { next(err); }
}
```

- [ ] **Step 2: Mount the route**

In the same router file that mounts the Master Register route (find it: `grep -rn "reports/master" server/src/routes`), add, reusing that route's exact gate middleware array:

```js
import { getCashPosition } from '../controllers/cashPosition.controller.js';
// ... alongside the master route, with the SAME middleware chain:
router.get('/:rid/reports/cash-position', /* requireOwnerOrManager, requireActivePlan, requirePlanFeature('shiftReports'), */ getCashPosition);
```

(Copy the actual middleware names/order used by the master-register route so the gate matches exactly.)

- [ ] **Step 3: Write an integration test mirroring the existing master-register route test**

Read `server/src/controllers/masterRegister.controller.js`'s test (or the route test harness) and mirror it: authenticate as owner with `shiftReports` on, seed one cash + one upi order, `GET .../reports/cash-position`, assert `res.body.cashInHand.total` and `res.body.cashInBank.total` are numbers matching the seed. Save as `server/src/controllers/cashPositionRoute.test.js`.

- [ ] **Step 4: Run tests**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_STARTUP_TIMEOUT=60000 node --test src/controllers/cashPositionRoute.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/cashPosition.controller.js server/src/routes/*.js server/src/controllers/cashPositionRoute.test.js
git commit -m "feat(cash): GET /reports/cash-position endpoint"   # + trailer
```

---

## Task 6: Client — short-expense prompt sets `cashSource: 'reserve'`

**Files:**
- Modify: `client/src/pages/owner/cash-register/QuickAdd.jsx` (has `current.cash.expected` in scope)
- Modify: `client/src/pages/owner/expenses/RecordExpenseForm.jsx` (fetch current shift for the threshold)
- Test: `client/src/pages/owner/expenses/__tests__/recordExpenseReserve.test.jsx`

**Interfaces:**
- Consumes: `getCurrentShift().cash.expected` (today's drawer available cash) and `getCashPosition().cashInHand.total` (reserve figure for the prompt copy).
- Produces: when a `cash` expense's amount `> expected`, a confirm prompt; on confirm, `createExpense` is called with `cashSource: 'reserve'`.

- [ ] **Step 1: Write the failing test (RecordExpenseForm)**

```jsx
// client/src/pages/owner/expenses/__tests__/recordExpenseReserve.test.jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const createExpense = vi.fn().mockResolvedValue({ data: {} });
vi.mock('../../../../api/expenses.js', () => ({
  createExpense: (...a) => createExpense(...a),
  uploadReceipt: vi.fn(), createExpenseCategory: vi.fn(),
}));
// Current shift: today's drawer has ₹500.
vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn().mockResolvedValue({ data: { cash: { expected: 500 } } }) },
}));
vi.mock('../../../../store/authStore.js', () => ({ useAuthStore: (s) => s({ user: { role: 'owner' } }) }));

import RecordExpenseForm from '../RecordExpenseForm.jsx';

beforeEach(() => { createExpense.mockClear(); });

it('a cash expense over today’s drawer prompts and saves cashSource=reserve on confirm', async () => {
  window.confirm = vi.fn(() => true);
  render(<RecordExpenseForm restaurantId="r1" categories={[{ _id: 'c1', name: 'Gas', kind: 'expense' }]} staff={[]} onCreated={() => {}} />);
  fireEvent.change(screen.getByLabelText(/Amount/i), { target: { value: '3000' } });
  fireEvent.change(screen.getByLabelText(/^Category/i, { selector: 'input,select' }) || screen.getByPlaceholderText(/categor/i), { target: { value: 'Gas' } });
  fireEvent.click(screen.getByRole('button', { name: /Save entry/i }));
  await waitFor(() => expect(createExpense).toHaveBeenCalled());
  expect(createExpense.mock.calls[0][1]).toMatchObject({ cashSource: 'reserve' });
});
```

(Adjust the category-field selection to however `CategoryPicker` exposes its input — read the component; the key assertion is `cashSource: 'reserve'` in the payload.)

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && nvm use 22 && npx vitest run src/pages/owner/expenses/__tests__/recordExpenseReserve.test.jsx`
Expected: FAIL — `cashSource` absent from payload.

- [ ] **Step 3: Implement in `RecordExpenseForm`**

Add a current-shift fetch and gate the submit. Near the top of the component:

```jsx
  const [drawerExpected, setDrawerExpected] = useState(null); // today's drawer available cash; null = no open drawer
  useEffect(() => {
    axios.get(`/restaurants/${restaurantId}/shifts/current`)
      .then(({ data }) => setDrawerExpected(data?.open ? (data.cash?.expected ?? null) : null))
      .catch(() => setDrawerExpected(null));
  }, [restaurantId]);
```

In `submit`, immediately before the `createExpense(...)` call for a plain (non-stock) entry, compute the reserve flag:

```jsx
      let cashSource = 'drawer';
      if (paymentMode === 'cash' && drawerExpected != null && amt > drawerExpected) {
        const ok = window.confirm(`Today's drawer has ₹${drawerExpected}. Take ₹${amt} from overall cash in hand instead?`);
        if (!ok) { setSaving(false); return; }
        cashSource = 'reserve';
      }
```

and include `cashSource` in the `body` sent to `createExpense`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && nvm use 22 && npx vitest run src/pages/owner/expenses/__tests__/recordExpenseReserve.test.jsx`
Expected: PASS

- [ ] **Step 5: Mirror the gate in `QuickAdd.jsx`**

`QuickAdd` already receives the live shift (`current`). For its cash Expense/Petty-spend paths, before calling `createExpense`, apply the same check using `current?.cash?.expected` and add `cashSource` to the payload. (Petty-cash top-ups are `deposit`/cash and never prompt.)

- [ ] **Step 6: Run the cash-register test suite for no regression**

Run: `cd client && nvm use 22 && npx vitest run src/pages/owner/cash-register/QuickAdd.test.jsx src/pages/owner/expenses/__tests__/`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add client/src/pages/owner/expenses/RecordExpenseForm.jsx client/src/pages/owner/cash-register/QuickAdd.jsx client/src/pages/owner/expenses/__tests__/recordExpenseReserve.test.jsx
git commit -m "feat(cash): short cash-expense prompt -> pay from reserve"   # + trailer
```

---

## Task 7: Client — Cash-position panel on Master Register

**Files:**
- Modify: `client/src/api/reports.js` — add `fetchCashPosition`
- Modify: `client/src/pages/owner/MasterRegisterPage.jsx` — panel at top
- Test: `client/src/pages/owner/__tests__/masterRegisterCashPosition.test.jsx`

**Interfaces:**
- Consumes: `GET /reports/cash-position` (Task 5).
- Produces: a panel showing Total cash in hand, Today's cash in hand, Float, Total cash in bank, Today's to bank.

- [ ] **Step 1: Add the api helper**

In `client/src/api/reports.js` (mirror `fetchMasterRegister`):

```js
export function fetchCashPosition(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/reports/cash-position`).then((r) => r.data);
}
```

- [ ] **Step 2: Write the failing test**

```jsx
// client/src/pages/owner/__tests__/masterRegisterCashPosition.test.jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

vi.mock('../../../api/reports.js', () => ({
  fetchMasterRegister: vi.fn().mockResolvedValue({ month: '2026-07', days: [], statement: {}, leaks: {} }),
  fetchCashPosition: vi.fn().mockResolvedValue({
    cashInHand: { total: 7500, today: 1000 }, cashInBank: { total: 13000, today: 5000 }, float: 2000,
  }),
}));
vi.mock('../../../config/plans.js', () => ({ hasPlanFeature: () => true }));
vi.mock('../../../context/RestaurantContext.jsx', () => ({ useRestaurant: () => ({ restaurant: { _id: 'r1' } }) }));

import MasterRegisterPage from '../MasterRegisterPage.jsx';

it('shows the cash-position totals', async () => {
  render(<MasterRegisterPage />);
  await waitFor(() => expect(screen.getByText(/Cash in hand/i)).toBeTruthy());
  expect(screen.getByText(/7,?500/)).toBeTruthy();
  expect(screen.getByText(/13,?000/)).toBeTruthy();
});
```

(Match the page's real hooks — read `MasterRegisterPage.jsx` for how it gets `restaurantId` and its existing mocks in `MasterRegisterPage.test.jsx`; reuse that harness.)

- [ ] **Step 3: Run test to verify it fails**

Run: `cd client && nvm use 22 && npx vitest run src/pages/owner/__tests__/masterRegisterCashPosition.test.jsx`
Expected: FAIL — no "Cash in hand" text.

- [ ] **Step 4: Render the panel**

In `MasterRegisterPage.jsx`, fetch on mount and render a panel above the month table (real inline SVG icons only, no emoji):

```jsx
  const [pos, setPos] = useState(null);
  useEffect(() => { if (restaurantId) fetchCashPosition(restaurantId).then(setPos).catch(() => setPos(null)); }, [restaurantId]);
  // ... in JSX, above the table:
  {pos && (
    <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
      <Stat label="Cash in hand" value={pos.cashInHand.total} sub={`Today ${fmt(pos.cashInHand.today)}`} />
      <Stat label="Cash in bank" value={pos.cashInBank.total} sub={`Today ${fmt(pos.cashInBank.today)}`} />
      <Stat label="Float (fixed)" value={pos.float} sub="in the till" />
    </div>
  )}
```

Use the page's existing money-format helper and a small `Stat` card (mirror the existing StatCards at the top of the page).

- [ ] **Step 5: Run test to verify it passes**

Run: `cd client && nvm use 22 && npx vitest run src/pages/owner/__tests__/masterRegisterCashPosition.test.jsx`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add client/src/api/reports.js client/src/pages/owner/MasterRegisterPage.jsx client/src/pages/owner/__tests__/masterRegisterCashPosition.test.jsx
git commit -m "feat(cash): Cash position panel on Master Register"   # + trailer
```

---

## Deferred (not in this plan)

- A one-time **fixed-float editor** in Settings (owner sets `settings.cashRegister.fixedFloat` via the existing settings PATCH). If the generic settings update already accepts arbitrary `settings.*`, no new endpoint is needed; otherwise add a tiny PATCH. Surface an inline "Set float" control in the Cash-position panel in a follow-up.
- Formal "move cash to bank" transfer entry; physical-cash bank deposits crediting the bank pool; owner-editable opening balances per pool.

## Self-Review

- **Spec coverage:** two pools (Task 4/5/7), cumulative + today (Task 4), float separate (Task 3/4/7), `cashSource` tag (Task 1), drawer exclusion in all 3 sites (Task 2), short-expense prompt cash-only + no-drawer→no-prompt (Task 6), Master Reports panel (Task 7), bank pool = upi+card+online & credit excluded (Task 4). Covered.
- **Placeholders:** none — every code/test step has concrete content; the two "read the neighbouring file to match exact selector/middleware" notes are verification instructions, not missing logic.
- **Type consistency:** `cashSource` ('drawer'|'reserve'), `computeCashPosition` return shape `{cashInHand:{total,today},cashInBank:{total,today},float}`, and `fetchCashPosition` consumer all match across tasks.
