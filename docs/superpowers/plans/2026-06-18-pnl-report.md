# P&L Report Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build an owner-grade Profit & Loss report (flexible date range + prior-period comparison, low-literacy Simple view + detailed accountant view) across all segments, plus a predefined `accountant` role.

**Architecture:** A new `pnl.service.js` aggregates net-of-GST revenue (reusing `computeSessionBill`), expenses grouped by a new `ExpenseCategory.pnlGroup`, hybrid COGS (purchase-based headline + optional recipe-based variance), and a new `PnlAdjustment` ledger for off-POS costs — into a statement with ratios and optional prior-period deltas. A controller/routes expose it under `/reports/pnl`, gated Growth+ (`pnl` feature) to owner + accountant. The React page hosts a Simple/Detailed view toggle.

**Tech Stack:** Node ESM + Express + Mongoose; `node --test` + `mongodb-memory-server` (server); React + Vite + Tailwind + Zustand; Vitest + Testing Library (client).

## Global Constraints

- **ES modules** throughout server (`import`/`export`). Spec §5.
- **Server tests:** `node --test`, DB tests via `mongodb-memory-server` (see Task 5 bootstrap). Spec §8.
- **Client tests:** Vitest + Testing Library; run under **node 22 x64** (nvm), not brew node 25. Spec §8.
- **No emoji in UI — real vector icons only (inline `<svg>`).** Spec §7.1. (User standing preference.)
- **All date windows resolve in restaurant timezone** via `dateRangeInTZ(ymd, tz)` from `server/src/utils/dateRange.js`, `tz = restaurant.settings?.timezone || 'Asia/Kolkata'`. Spec §5.
- **Net Sales is net-of-GST** (per-bill `taxableValue` from `computeSessionBill`); aggregator orders contribute their gross `total` as a distinct channel line. Spec §2.
- **Gating:** `requireOwnerOrAccountant` + `requireActivePlan` + `requirePlanFeature('pnl')` on all P&L routes. Owner + accountant only. Growth+ tier. Spec §6.
- **`pnlGroup` enum:** `cogs | labour | operating | excluded` (categories); `cogs | labour | operating | other` (adjustments). `excluded` never counts toward the statement. Spec §4.
- **Money math:** guard divide-by-zero in all ratios (netSales === 0 → ratio `null`). Spec §8.
- **Local DB test runs:** `mongodb-memory-server` cannot exec its downloaded binary in this environment. Prefix every server DB-test command with `MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod` (a running system mongod) — e.g. `MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/services/pnl.service.test.js`.

---

## File Structure

**Server — create:**
- `server/src/models/PnlAdjustment.js` — off-POS ledger model
- `server/src/services/pnl.service.js` — aggregation + CSV/PDF render
- `server/src/controllers/pnlReport.controller.js` — report + adjustments CRUD
- `server/src/routes/pnlReport.routes.js` — routes
- `server/src/scripts/backfill-pnl-groups.js` — set `pnlGroup` on existing categories
- Tests: `server/src/services/pnl.service.test.js`, `server/src/controllers/pnlReport.controller.test.js`

**Server — modify:**
- `server/src/models/Staff.js` — add `accountant` to role enum
- `server/src/middleware/auth.middleware.js` — add `requireOwnerOrAccountant`
- `server/src/config/plans.js` — add `pnl` feature key
- `server/src/models/ExpenseCategory.js` — add `pnlGroup` field + `PNL_GROUP_DEFAULTS`
- `server/src/app.js` — mount `pnlReportRoutes`

**Client — create:**
- `client/src/components/owner/pnl/PnlIcons.jsx` — inline-SVG icons
- `client/src/components/owner/pnl/PnlSimpleView.jsx`
- `client/src/components/owner/pnl/PnlDetailedView.jsx`
- `client/src/components/owner/pnl/PnlManualAdjustments.jsx`
- `client/src/pages/owner/ReportsPnlPage.jsx`
- Tests under `client/src/components/owner/pnl/__tests__/`

**Client — modify:**
- `client/src/api/reports.js` — P&L API helpers
- `client/src/App.jsx` — `/reports/pnl` route
- `client/src/layouts/ReportsLayout.jsx` — P&L tab
- `client/src/layouts/OwnerLayout.jsx` — accountant allowlist + redirect + nav feature gate
- `client/src/config/plans.js` — `pnl` feature key

---

## Task 1: `accountant` role + gate

**Files:**
- Modify: `server/src/models/Staff.js:13`
- Modify: `server/src/middleware/auth.middleware.js` (after `requireRestaurantOwner` export)
- Test: `server/src/middleware/auth.accountant.test.js`

**Interfaces:**
- Produces: `requireOwnerOrAccountant` (array middleware `[authenticate, requireRestaurantRole('owner', 'accountant')]`); `accountant` is a valid `Staff.role`.

- [ ] **Step 1: Write the failing test**

```javascript
// server/src/middleware/auth.accountant.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { requireOwnerOrAccountant } from './auth.middleware.js';

describe('requireOwnerOrAccountant', () => {
  function runRoleCheck(role) {
    // The role-check is the 2nd middleware in the array.
    const mw = requireOwnerOrAccountant[1];
    let status = 200; let body = null; let nexted = false;
    const req = { user: { role, restaurantId: 'r1' } };
    const res = { status(s) { status = s; return this; }, json(b) { body = b; return this; } };
    mw(req, res, () => { nexted = true; });
    return { status, body, nexted };
  }

  test('allows owner', () => {
    assert.equal(runRoleCheck('owner').nexted, true);
  });
  test('allows accountant', () => {
    assert.equal(runRoleCheck('accountant').nexted, true);
  });
  test('rejects cashier with 403', () => {
    const r = runRoleCheck('cashier');
    assert.equal(r.nexted, false);
    assert.equal(r.status, 403);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/middleware/auth.accountant.test.js`
Expected: FAIL — `requireOwnerOrAccountant` is not exported (undefined).

- [ ] **Step 3: Add the role to the Staff enum**

In `server/src/models/Staff.js:13`, change:
```javascript
      enum: ['manager', 'supervisor', 'kitchen', 'cashier', 'captain'],
```
to:
```javascript
      enum: ['manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant'],
```

- [ ] **Step 4: Add the gate middleware**

In `server/src/middleware/auth.middleware.js`, after the `requireRestaurantOwner` export, add:
```javascript
export const requireOwnerOrAccountant = [authenticate, requireRestaurantRole('owner', 'accountant')];
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd server && node --test src/middleware/auth.accountant.test.js`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add server/src/models/Staff.js server/src/middleware/auth.middleware.js server/src/middleware/auth.accountant.test.js
git commit -m "feat(roles): add accountant role + requireOwnerOrAccountant gate"
```

---

## Task 2: `pnl` plan feature key (server + client)

**Files:**
- Modify: `server/src/config/plans.js` (`ALL_FALSE` + each tier)
- Modify: `client/src/config/plans.js` (mirror)
- Test: `server/src/config/plans.pnl.test.js`

**Interfaces:**
- Produces: `hasPlanFeature(restaurant, 'pnl')` returns `true` for growth/pro/enterprise, `false` for starter.

- [ ] **Step 1: Write the failing test**

```javascript
// server/src/config/plans.pnl.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { hasPlanFeature } from './plans.js';

describe('pnl plan feature', () => {
  test('growth tier has pnl', () => {
    assert.equal(hasPlanFeature({ plan: { tier: 'growth', isActive: true } }, 'pnl'), true);
  });
  test('starter tier does NOT have pnl', () => {
    assert.equal(hasPlanFeature({ plan: { tier: 'starter', isActive: true } }, 'pnl'), false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/config/plans.pnl.test.js`
Expected: FAIL — both return `false` (or growth returns false), because `pnl` key is absent.

- [ ] **Step 3: Add `pnl` to `ALL_FALSE` and tiers**

In `server/src/config/plans.js`, add `pnl: false,` to the `ALL_FALSE` object. Then in `PLAN_FEATURES`, set `pnl: true` on the `growth`, `pro`, `enterprise` (and `custom` if it mirrors pro) tier objects; leave `starter` without it (inherits `false`).

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/config/plans.pnl.test.js`
Expected: PASS (2 tests).

- [ ] **Step 5: Mirror in client config**

In `client/src/config/plans.js`, make the identical edit (add `pnl: false` to the all-false base and `pnl: true` to growth/pro/enterprise) so `hasPlanFeature(restaurant, 'pnl')` matches server.

- [ ] **Step 6: Commit**

```bash
git add server/src/config/plans.js client/src/config/plans.js server/src/config/plans.pnl.test.js
git commit -m "feat(plans): add Growth+ pnl feature key (server + client)"
```

---

## Task 3: `ExpenseCategory.pnlGroup` field + defaults + backfill

**Files:**
- Modify: `server/src/models/ExpenseCategory.js`
- Create: `server/src/scripts/backfill-pnl-groups.js`
- Test: `server/src/models/expenseCategory.pnlGroup.test.js`

**Interfaces:**
- Produces: `ExpenseCategory.pnlGroup` (`'cogs'|'labour'|'operating'|'excluded'`, default `'operating'`); exported `PNL_GROUP_DEFAULTS` (map of seed category name → pnlGroup).

- [ ] **Step 1: Write the failing test**

```javascript
// server/src/models/expenseCategory.pnlGroup.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { PNL_GROUP_DEFAULTS } from './ExpenseCategory.js';

describe('PNL_GROUP_DEFAULTS', () => {
  test('Raw Material maps to cogs', () => {
    assert.equal(PNL_GROUP_DEFAULTS['Raw Material / Purchase'], 'cogs');
  });
  test('Salary maps to labour', () => {
    assert.equal(PNL_GROUP_DEFAULTS['Salary / Wages'], 'labour');
  });
  test('Owner Withdrawal maps to excluded', () => {
    assert.equal(PNL_GROUP_DEFAULTS['Owner Withdrawal / Drawings'], 'excluded');
  });
  test('Rent maps to operating', () => {
    assert.equal(PNL_GROUP_DEFAULTS['Rent'], 'operating');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/models/expenseCategory.pnlGroup.test.js`
Expected: FAIL — `PNL_GROUP_DEFAULTS` is not exported.

- [ ] **Step 3: Add the field + defaults map**

In `server/src/models/ExpenseCategory.js`, add a `pnlGroup` field to the schema (after `kind`):
```javascript
    pnlGroup: {
      type: String,
      enum: ['cogs', 'labour', 'operating', 'excluded'],
      default: 'operating',
    },
```
And export the defaults map (top-level, after imports):
```javascript
export const PNL_GROUP_DEFAULTS = {
  'Rent': 'operating',
  'Salary / Wages': 'labour',
  'Raw Material / Purchase': 'cogs',
  'Utilities': 'operating',
  'Delivery Commission': 'operating',
  'Repairs & Maintenance': 'operating',
  'Marketing': 'operating',
  'Packaging': 'operating',
  'Petty Cash / Miscellaneous': 'operating',
  'Owner Withdrawal / Drawings': 'excluded',
  'Bank Deposit': 'excluded',
};
```
In the seed-category array, set `pnlGroup: PNL_GROUP_DEFAULTS[name]` for each seeded entry (or add the literal value per row).

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/models/expenseCategory.pnlGroup.test.js`
Expected: PASS (4 tests).

- [ ] **Step 5: Write the idempotent backfill script**

```javascript
// server/src/scripts/backfill-pnl-groups.js
import 'dotenv/config';
import mongoose from 'mongoose';
import ExpenseCategory, { PNL_GROUP_DEFAULTS } from '../models/ExpenseCategory.js';

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  let updated = 0;
  // 1. Seed-name categories get their canonical group.
  for (const [name, group] of Object.entries(PNL_GROUP_DEFAULTS)) {
    const r = await ExpenseCategory.updateMany(
      { name, pnlGroup: { $exists: false } },
      { $set: { pnlGroup: group } }
    );
    updated += r.modifiedCount || 0;
  }
  // 2. Everything else without a group → operating.
  const rest = await ExpenseCategory.updateMany(
    { pnlGroup: { $exists: false } },
    { $set: { pnlGroup: 'operating' } }
  );
  updated += rest.modifiedCount || 0;
  console.log(`Backfilled pnlGroup on ${updated} categories.`);
  await mongoose.disconnect();
}

main().catch((e) => { console.error(e); process.exit(1); });
```

- [ ] **Step 6: Commit**

```bash
git add server/src/models/ExpenseCategory.js server/src/scripts/backfill-pnl-groups.js server/src/models/expenseCategory.pnlGroup.test.js
git commit -m "feat(expenses): add ExpenseCategory.pnlGroup + defaults + backfill script"
```

---

## Task 4: `PnlAdjustment` model

**Files:**
- Create: `server/src/models/PnlAdjustment.js`
- Test: `server/src/models/pnlAdjustment.test.js`

**Interfaces:**
- Produces: `PnlAdjustment` default export. Fields: `restaurantId` (ObjectId, ref Restaurant, required), `occurredAt` (Date, required), `label` (String, required), `amount` (Number, required, min 0.01), `pnlGroup` (`'cogs'|'labour'|'operating'|'other'`, required), `note` (String), `recordedBy` ({ userId, name, role }), timestamps.

- [ ] **Step 1: Write the failing test** (requires DB; uses the bootstrap from Task 5 Step 1 inline)

```javascript
// server/src/models/pnlAdjustment.test.js
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('PnlAdjustment model', () => {
  let mongoServer; let PnlAdjustment;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    PnlAdjustment = (await import('./PnlAdjustment.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('rejects amount below 0.01', async () => {
    const doc = new PnlAdjustment({ restaurantId: new mongoose.Types.ObjectId(), occurredAt: new Date(), label: 'X', amount: 0, pnlGroup: 'operating' });
    await assert.rejects(() => doc.validate());
  });
  test('rejects invalid pnlGroup', async () => {
    const doc = new PnlAdjustment({ restaurantId: new mongoose.Types.ObjectId(), occurredAt: new Date(), label: 'X', amount: 5, pnlGroup: 'bogus' });
    await assert.rejects(() => doc.validate());
  });
  test('accepts a valid depreciation adjustment', async () => {
    const doc = new PnlAdjustment({ restaurantId: new mongoose.Types.ObjectId(), occurredAt: new Date(), label: 'Depreciation', amount: 15000, pnlGroup: 'operating' });
    await doc.validate();
    assert.equal(doc.amount, 15000);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/models/pnlAdjustment.test.js`
Expected: FAIL — cannot import `./PnlAdjustment.js` (module not found).

- [ ] **Step 3: Create the model**

```javascript
// server/src/models/PnlAdjustment.js
import mongoose from 'mongoose';
const { Schema } = mongoose;

const PnlAdjustmentSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    occurredAt: { type: Date, required: true },
    label: { type: String, required: true, trim: true },
    amount: { type: Number, required: true, min: 0.01 },
    pnlGroup: { type: String, enum: ['cogs', 'labour', 'operating', 'other'], required: true },
    note: { type: String, default: '' },
    recordedBy: {
      userId: { type: Schema.Types.ObjectId },
      name: { type: String },
      role: { type: String },
    },
  },
  { timestamps: true }
);

PnlAdjustmentSchema.index({ restaurantId: 1, occurredAt: 1 });

export default mongoose.models.PnlAdjustment || mongoose.model('PnlAdjustment', PnlAdjustmentSchema);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/models/pnlAdjustment.test.js`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/models/PnlAdjustment.js server/src/models/pnlAdjustment.test.js
git commit -m "feat(pnl): add PnlAdjustment off-POS ledger model"
```

---

## Task 5: `pnl.service` — net-of-GST revenue by channel

**Files:**
- Create: `server/src/services/pnl.service.js`
- Test: `server/src/services/pnl.service.test.js`

**Interfaces:**
- Produces: `computePnlRevenue(restaurantId, start, end, tz, gstRate)` → `{ netSales, byChannel: { dine_in, counter, delivery, aggregator } }`. `start`/`end` are `Date` objects (UTC bounds). Direct bills use `computeSessionBill(...).taxableValue`; aggregator orders use gross `total`.

- [ ] **Step 1: Write the failing test**

```javascript
// server/src/services/pnl.service.test.js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('pnl.service — computePnlRevenue', () => {
  let mongoServer, Order, Restaurant, TableSession, computePnlRevenue;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    await Order.init();
    try { await Order.collection.dropIndex('restaurantId_1_externalVendor_1_externalOrderId_1'); } catch (_) { /* may not exist */ }
    ({ computePnlRevenue } = await import('./pnl.service.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Promise.all([Order.deleteMany({}), Restaurant.deleteMany({}), TableSession.deleteMany({})]); });

  test('sums net-of-GST revenue for a counter order at 5% GST', async () => {
    const rid = new mongoose.Types.ObjectId();
    const start = new Date('2026-04-01T00:00:00Z');
    const end = new Date('2026-05-01T00:00:00Z');
    // taxableValue 100 at gst 5% -> grandTotal 105; netSales should be 100.
    await Order.create({
      restaurantId: rid, orderNumber: 'ORD-1', status: 'served', orderType: 'counter',
      createdAt: new Date('2026-04-10T08:00:00Z'),
      items: [{ name: 'Tea', quantity: 1, price: 100 }],
      subtotal: 100, total: 105,
    });
    const r = await computePnlRevenue(rid, start, end, 'Asia/Kolkata', 5);
    assert.equal(Math.round(r.netSales), 100);
    assert.equal(Math.round(r.byChannel.counter), 100);
  });

  test('aggregator order contributes gross total to aggregator channel', async () => {
    const rid = new mongoose.Types.ObjectId();
    const start = new Date('2026-04-01T00:00:00Z');
    const end = new Date('2026-05-01T00:00:00Z');
    await Order.create({
      restaurantId: rid, orderNumber: 'ORD-2', status: 'delivered', source: 'swiggy',
      createdAt: new Date('2026-04-11T08:00:00Z'),
      items: [{ name: 'Pizza', quantity: 1, price: 300 }], subtotal: 300, total: 300,
    });
    const r = await computePnlRevenue(rid, start, end, 'Asia/Kolkata', 5);
    assert.equal(Math.round(r.byChannel.aggregator), 300);
  });

  test('excludes cancelled orders', async () => {
    const rid = new mongoose.Types.ObjectId();
    const start = new Date('2026-04-01T00:00:00Z');
    const end = new Date('2026-05-01T00:00:00Z');
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-3', status: 'cancelled', orderType: 'counter', createdAt: new Date('2026-04-12T08:00:00Z'), items: [{ name: 'X', quantity: 1, price: 50 }], subtotal: 50, total: 52.5 });
    const r = await computePnlRevenue(rid, start, end, 'Asia/Kolkata', 5);
    assert.equal(r.netSales, 0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/pnl.service.test.js`
Expected: FAIL — cannot import `computePnlRevenue`.

- [ ] **Step 3: Implement `computePnlRevenue`**

```javascript
// server/src/services/pnl.service.js
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import TableSession from '../models/TableSession.js';
import { computeSessionBill } from './sessionBill.service.js';

function isAggregatorOrder(o) {
  return o.source === 'swiggy' || o.source === 'zomato' || o.externalVendor === 'swiggy' || o.externalVendor === 'zomato';
}

// Map an order to a P&L revenue channel.
function channelOf(o) {
  if (isAggregatorOrder(o)) return 'aggregator';
  if (o.tableType === 'counter' || o.orderType === 'counter') return 'counter';
  if (o.orderType === 'delivery') return 'delivery';
  return 'dine_in';
}

export async function computePnlRevenue(restaurantId, start, end, tz, gstRate) {
  const orders = await Order.find({ restaurantId, createdAt: { $gte: start, $lt: end } }).lean();
  const byChannel = { dine_in: 0, counter: 0, delivery: 0, aggregator: 0 };

  const dineinBySession = new Map();
  for (const o of orders) {
    if (o.status === 'cancelled') continue;
    if (isAggregatorOrder(o)) { byChannel.aggregator += Number(o.total) || 0; continue; }
    if (o.sessionId) {
      const k = String(o.sessionId);
      if (!dineinBySession.has(k)) dineinBySession.set(k, []);
      dineinBySession.get(k).push(o);
      continue;
    }
    // counter / direct delivery — one bill per order
    const bill = computeSessionBill({ manualDiscount: undefined }, [o], gstRate);
    byChannel[channelOf(o)] += bill.taxableValue;
  }

  // dine-in: one bill per session
  const sessionIds = [...dineinBySession.keys()].map((id) => new mongoose.Types.ObjectId(id));
  const sessions = sessionIds.length ? await TableSession.find({ _id: { $in: sessionIds } }).lean() : [];
  const byId = new Map(sessions.map((s) => [String(s._id), s]));
  for (const [sid, sessOrders] of dineinBySession) {
    const session = byId.get(sid) || { manualDiscount: undefined };
    const bill = computeSessionBill(session, sessOrders, gstRate);
    byChannel.dine_in += bill.taxableValue;
  }

  const netSales = byChannel.dine_in + byChannel.counter + byChannel.delivery + byChannel.aggregator;
  return { netSales, byChannel };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/pnl.service.test.js`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/pnl.service.js server/src/services/pnl.service.test.js
git commit -m "feat(pnl): net-of-GST revenue by channel"
```

---

## Task 6: `pnl.service` — expenses & purchase-based COGS by P&L group

**Files:**
- Modify: `server/src/services/pnl.service.js`
- Modify: `server/src/services/pnl.service.test.js`

**Interfaces:**
- Consumes: `Expense`, `ExpenseCategory`, `PnlAdjustment` models.
- Produces: `computePnlCosts(restaurantId, start, end)` → `{ cogs, labour, operating }` (numbers; `excluded` ignored). Each total = approved+non-voided expenses in `pnlGroup` + manual adjustments in that group (`other` adjustments fold into `operating`).

- [ ] **Step 1: Write the failing test (append to pnl.service.test.js)**

```javascript
describe('pnl.service — computePnlCosts', () => {
  let mongoServer, Expense, ExpenseCategory, PnlAdjustment, computePnlCosts;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Expense = (await import('../models/Expense.js')).default;
    ExpenseCategory = (await import('../models/ExpenseCategory.js')).default;
    PnlAdjustment = (await import('../models/PnlAdjustment.js')).default;
    ({ computePnlCosts } = await import('./pnl.service.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Promise.all([Expense.deleteMany({}), ExpenseCategory.deleteMany({}), PnlAdjustment.deleteMany({})]); });

  test('groups expenses by pnlGroup and folds adjustments', async () => {
    const rid = new mongoose.Types.ObjectId();
    const cat = await ExpenseCategory.create({ restaurantId: rid, name: 'Raw Material / Purchase', kind: 'expense', pnlGroup: 'cogs' });
    const labourCat = await ExpenseCategory.create({ restaurantId: rid, name: 'Salary / Wages', kind: 'expense', pnlGroup: 'labour' });
    const start = new Date('2026-04-01T00:00:00Z'); const end = new Date('2026-05-01T00:00:00Z');
    const base = { restaurantId: rid, type: 'expense', occurredAt: new Date('2026-04-10T08:00:00Z'), approval: { status: 'approved' }, voided: { isVoided: false } };
    await Expense.create({ ...base, amount: 1000, category: cat._id });
    await Expense.create({ ...base, amount: 500, category: labourCat._id });
    await PnlAdjustment.create({ restaurantId: rid, occurredAt: new Date('2026-04-15T08:00:00Z'), label: 'Depreciation', amount: 200, pnlGroup: 'operating' });
    const r = await computePnlCosts(rid, start, end);
    assert.equal(r.cogs, 1000);
    assert.equal(r.labour, 500);
    assert.equal(r.operating, 200);
  });

  test('ignores voided, pending, and excluded-group expenses', async () => {
    const rid = new mongoose.Types.ObjectId();
    const cogsCat = await ExpenseCategory.create({ restaurantId: rid, name: 'Raw Material / Purchase', kind: 'expense', pnlGroup: 'cogs' });
    const exclCat = await ExpenseCategory.create({ restaurantId: rid, name: 'Bank Deposit', kind: 'withdrawal', pnlGroup: 'excluded' });
    const start = new Date('2026-04-01T00:00:00Z'); const end = new Date('2026-05-01T00:00:00Z');
    const when = new Date('2026-04-10T08:00:00Z');
    await Expense.create({ restaurantId: rid, type: 'expense', amount: 100, category: cogsCat._id, occurredAt: when, approval: { status: 'approved' }, voided: { isVoided: true } });
    await Expense.create({ restaurantId: rid, type: 'expense', amount: 100, category: cogsCat._id, occurredAt: when, approval: { status: 'pending' }, voided: { isVoided: false } });
    await Expense.create({ restaurantId: rid, type: 'withdrawal', amount: 9999, category: exclCat._id, occurredAt: when, approval: { status: 'approved' }, voided: { isVoided: false } });
    const r = await computePnlCosts(rid, start, end);
    assert.equal(r.cogs, 0);
    assert.equal(r.operating, 0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/pnl.service.test.js`
Expected: FAIL — `computePnlCosts` not exported.

- [ ] **Step 3: Implement `computePnlCosts`** (append to `pnl.service.js`)

```javascript
import Expense from '../models/Expense.js';
import PnlAdjustment from '../models/PnlAdjustment.js';

export async function computePnlCosts(restaurantId, start, end) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  // Expenses grouped by their category's pnlGroup.
  const expenseRows = await Expense.aggregate([
    { $match: { restaurantId: rid, 'voided.isVoided': { $ne: true }, 'approval.status': 'approved', occurredAt: { $gte: start, $lt: end } } },
    { $lookup: { from: 'expensecategories', localField: 'category', foreignField: '_id', as: 'c' } },
    { $addFields: { pnlGroup: { $ifNull: [{ $arrayElemAt: ['$c.pnlGroup', 0] }, 'operating'] } } },
    { $group: { _id: '$pnlGroup', total: { $sum: '$amount' } } },
  ]);
  const adjRows = await PnlAdjustment.aggregate([
    { $match: { restaurantId: rid, occurredAt: { $gte: start, $lt: end } } },
    { $group: { _id: '$pnlGroup', total: { $sum: '$amount' } } },
  ]);

  const totals = { cogs: 0, labour: 0, operating: 0 };
  for (const row of expenseRows) {
    if (row._id === 'cogs') totals.cogs += row.total;
    else if (row._id === 'labour') totals.labour += row.total;
    else if (row._id === 'operating') totals.operating += row.total;
    // 'excluded' is dropped on purpose.
  }
  for (const row of adjRows) {
    if (row._id === 'cogs') totals.cogs += row.total;
    else if (row._id === 'labour') totals.labour += row.total;
    else totals.operating += row.total; // 'operating' and 'other' both land here
  }
  return totals;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/pnl.service.test.js`
Expected: PASS (all describe blocks).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/pnl.service.js server/src/services/pnl.service.test.js
git commit -m "feat(pnl): expense + adjustment costs grouped by P&L group"
```

---

## Task 7: `pnl.service` — recipe-based COGS + variance (conditional)

**Files:**
- Modify: `server/src/services/pnl.service.js`
- Modify: `server/src/services/pnl.service.test.js`

**Interfaces:**
- Consumes: `StockLog`, `Ingredient` models.
- Produces: `computeRecipeCogs(restaurantId, start, end)` → `null` when no consumption logs exist, else `{ theoretical: number }` = Σ |consumption qty| × `Ingredient.costPerUnit`.

- [ ] **Step 1: Write the failing test (append)**

```javascript
describe('pnl.service — computeRecipeCogs', () => {
  let mongoServer, StockLog, Ingredient, computeRecipeCogs;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    StockLog = (await import('../models/StockLog.js')).default;
    Ingredient = (await import('../models/Ingredient.js')).default;
    ({ computeRecipeCogs } = await import('./pnl.service.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Promise.all([StockLog.deleteMany({}), Ingredient.deleteMany({})]); });

  test('returns null when no consumption logs', async () => {
    const rid = new mongoose.Types.ObjectId();
    const r = await computeRecipeCogs(rid, new Date('2026-04-01T00:00:00Z'), new Date('2026-05-01T00:00:00Z'));
    assert.equal(r, null);
  });

  test('sums consumption qty x ingredient cost', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ing = await Ingredient.create({ restaurantId: rid, name: 'Flour', unit: 'kg', currentStock: 10, costPerUnit: 40 });
    await StockLog.create({ restaurantId: rid, ingredientId: ing._id, type: 'consumption', quantity: -2, createdAt: new Date('2026-04-10T08:00:00Z') });
    const r = await computeRecipeCogs(rid, new Date('2026-04-01T00:00:00Z'), new Date('2026-05-01T00:00:00Z'));
    assert.equal(r.theoretical, 80);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/pnl.service.test.js`
Expected: FAIL — `computeRecipeCogs` not exported.

- [ ] **Step 3: Implement `computeRecipeCogs`** (append to `pnl.service.js`)

```javascript
import StockLog from '../models/StockLog.js';
import Ingredient from '../models/Ingredient.js';

export async function computeRecipeCogs(restaurantId, start, end) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const rows = await StockLog.aggregate([
    { $match: { restaurantId: rid, type: 'consumption', createdAt: { $gte: start, $lt: end } } },
    { $group: { _id: '$ingredientId', qty: { $sum: '$quantity' } } },
    { $lookup: { from: 'ingredients', localField: '_id', foreignField: '_id', as: 'ing' } },
    { $addFields: { costPerUnit: { $ifNull: [{ $arrayElemAt: ['$ing.costPerUnit', 0] }, 0] } } },
  ]);
  if (!rows.length) return null;
  const theoretical = rows.reduce((sum, r) => sum + Math.abs(r.qty) * (r.costPerUnit || 0), 0);
  return { theoretical };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/pnl.service.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/pnl.service.js server/src/services/pnl.service.test.js
git commit -m "feat(pnl): recipe-based theoretical food cost (conditional)"
```

---

## Task 8: `pnl.service` — assemble statement + ratios (single period)

**Files:**
- Modify: `server/src/services/pnl.service.js`
- Modify: `server/src/services/pnl.service.test.js`

**Interfaces:**
- Consumes: `computePnlRevenue`, `computePnlCosts`, `computeRecipeCogs`; `Restaurant` model; `dateRangeInTZ`.
- Produces: `buildPnlPeriod(restaurantId, fromYmd, toYmd)` → period object:
  ```
  { from, to, netSales, revenueByChannel, cogs, grossProfit, labour, primeCost,
    operating, netProfit, ratios: { foodCostPct, labourPct, primeCostPct, grossPct, netPct },
    recipeCogs: { theoretical, variance } | null }
  ```
  `variance = theoretical - cogs`. Ratios are `null` when `netSales === 0`.

- [ ] **Step 1: Write the failing test (append)**

```javascript
describe('pnl.service — buildPnlPeriod', () => {
  let mongoServer, Order, Restaurant, Expense, ExpenseCategory, buildPnlPeriod;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    Expense = (await import('../models/Expense.js')).default;
    ExpenseCategory = (await import('../models/ExpenseCategory.js')).default;
    await Order.init();
    try { await Order.collection.dropIndex('restaurantId_1_externalVendor_1_externalOrderId_1'); } catch (_) { /* ok */ }
    ({ buildPnlPeriod } = await import('./pnl.service.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Promise.all([Order.deleteMany({}), Restaurant.deleteMany({}), Expense.deleteMany({}), ExpenseCategory.deleteMany({})]); });

  test('computes gross/net profit and ratios', async () => {
    const r = await Restaurant.create({ name: 'T', settings: { timezone: 'Asia/Kolkata', gstRatePercent: 5 } });
    const rid = r._id;
    await Order.create({ restaurantId: rid, orderNumber: 'O1', status: 'served', orderType: 'counter', createdAt: new Date('2026-04-10T08:00:00Z'), items: [{ name: 'X', quantity: 1, price: 1000 }], subtotal: 1000, total: 1050 });
    const cogsCat = await ExpenseCategory.create({ restaurantId: rid, name: 'Raw Material / Purchase', kind: 'expense', pnlGroup: 'cogs' });
    const labourCat = await ExpenseCategory.create({ restaurantId: rid, name: 'Salary / Wages', kind: 'expense', pnlGroup: 'labour' });
    const base = { restaurantId: rid, type: 'expense', occurredAt: new Date('2026-04-11T08:00:00Z'), approval: { status: 'approved' }, voided: { isVoided: false } };
    await Expense.create({ ...base, amount: 300, category: cogsCat._id });
    await Expense.create({ ...base, amount: 200, category: labourCat._id });
    const p = await buildPnlPeriod(rid, '2026-04-01', '2026-04-30');
    assert.equal(Math.round(p.netSales), 1000);
    assert.equal(Math.round(p.cogs), 300);
    assert.equal(Math.round(p.grossProfit), 700);
    assert.equal(Math.round(p.labour), 200);
    assert.equal(Math.round(p.primeCost), 500);
    assert.equal(Math.round(p.netProfit), 500);
    assert.equal(p.ratios.foodCostPct, 30);
    assert.equal(p.ratios.primeCostPct, 50);
  });

  test('ratios are null for a zero-sales period', async () => {
    const r = await Restaurant.create({ name: 'T2', settings: { timezone: 'Asia/Kolkata', gstRatePercent: 5 } });
    const p = await buildPnlPeriod(r._id, '2026-04-01', '2026-04-30');
    assert.equal(p.netSales, 0);
    assert.equal(p.ratios.foodCostPct, null);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/pnl.service.test.js`
Expected: FAIL — `buildPnlPeriod` not exported.

- [ ] **Step 3: Implement `buildPnlPeriod`** (append to `pnl.service.js`)

```javascript
import Restaurant from '../models/Restaurant.js';
import { dateRangeInTZ } from '../utils/dateRange.js';

function pct(numerator, denominator) {
  if (!denominator) return null;
  return Math.round((numerator / denominator) * 1000) / 10; // 1 decimal place
}

export async function buildPnlPeriod(restaurantId, fromYmd, toYmd) {
  const restaurant = await Restaurant.findById(restaurantId).lean();
  if (!restaurant) throw new Error('Restaurant not found');
  const tz = restaurant.settings?.timezone || 'Asia/Kolkata';
  const gstRate = Number(restaurant.settings?.gstRatePercent) || 0;
  const { start } = dateRangeInTZ(fromYmd, tz);
  const { end } = dateRangeInTZ(toYmd, tz);

  const revenue = await computePnlRevenue(restaurantId, start, end, tz, gstRate);
  const costs = await computePnlCosts(restaurantId, start, end);
  const recipe = await computeRecipeCogs(restaurantId, start, end);

  const netSales = revenue.netSales;
  const cogs = costs.cogs;
  const grossProfit = netSales - cogs;
  const labour = costs.labour;
  const primeCost = cogs + labour;
  const operating = costs.operating;
  const netProfit = grossProfit - labour - operating;

  return {
    from: fromYmd,
    to: toYmd,
    netSales,
    revenueByChannel: revenue.byChannel,
    cogs,
    grossProfit,
    labour,
    primeCost,
    operating,
    netProfit,
    ratios: {
      foodCostPct: pct(cogs, netSales),
      labourPct: pct(labour, netSales),
      primeCostPct: pct(primeCost, netSales),
      grossPct: pct(grossProfit, netSales),
      netPct: pct(netProfit, netSales),
    },
    recipeCogs: recipe ? { theoretical: recipe.theoretical, variance: recipe.theoretical - cogs } : null,
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/pnl.service.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/pnl.service.js server/src/services/pnl.service.test.js
git commit -m "feat(pnl): assemble statement + ratios for a single period"
```

---

## Task 9: `pnl.service` — prior-period comparison

**Files:**
- Modify: `server/src/services/pnl.service.js`
- Modify: `server/src/services/pnl.service.test.js`

**Interfaces:**
- Produces: `buildPnlReport(restaurantId, fromYmd, toYmd, { compare })` → `{ current: <period>, previous: <period>|null, deltas: {...}|null }`. Previous period is the equal-length window immediately before `from`. `deltas` holds absolute differences for `netSales`, `cogs`, `grossProfit`, `labour`, `operating`, `netProfit`.

- [ ] **Step 1: Write the failing test (append)**

```javascript
describe('pnl.service — buildPnlReport compare', () => {
  let mongoServer, Order, Restaurant, buildPnlReport;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    await Order.init();
    try { await Order.collection.dropIndex('restaurantId_1_externalVendor_1_externalOrderId_1'); } catch (_) { /* ok */ }
    ({ buildPnlReport } = await import('./pnl.service.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Promise.all([Order.deleteMany({}), Restaurant.deleteMany({})]); });

  test('previous period is the equal-length window before from', async () => {
    const r = await Restaurant.create({ name: 'T', settings: { timezone: 'Asia/Kolkata', gstRatePercent: 0 } });
    const rid = r._id;
    // current April: 1000 ; previous March: 600
    await Order.create({ restaurantId: rid, orderNumber: 'A', status: 'served', orderType: 'counter', createdAt: new Date('2026-04-10T08:00:00Z'), items: [{ name: 'X', quantity: 1, price: 1000 }], subtotal: 1000, total: 1000 });
    await Order.create({ restaurantId: rid, orderNumber: 'B', status: 'served', orderType: 'counter', createdAt: new Date('2026-03-10T08:00:00Z'), items: [{ name: 'X', quantity: 1, price: 600 }], subtotal: 600, total: 600 });
    const rep = await buildPnlReport(rid, '2026-04-01', '2026-04-30', { compare: true });
    assert.equal(Math.round(rep.current.netSales), 1000);
    assert.equal(Math.round(rep.previous.netSales), 600);
    assert.equal(Math.round(rep.deltas.netSales), 400);
  });

  test('no compare → previous and deltas are null', async () => {
    const r = await Restaurant.create({ name: 'T2', settings: { timezone: 'Asia/Kolkata', gstRatePercent: 0 } });
    const rep = await buildPnlReport(r._id, '2026-04-01', '2026-04-30', { compare: false });
    assert.equal(rep.previous, null);
    assert.equal(rep.deltas, null);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/pnl.service.test.js`
Expected: FAIL — `buildPnlReport` not exported.

- [ ] **Step 3: Implement `buildPnlReport`** (append to `pnl.service.js`)

```javascript
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function ymd(date) {
  return date.toISOString().slice(0, 10);
}

export async function buildPnlReport(restaurantId, fromYmd, toYmd, { compare = false } = {}) {
  const current = await buildPnlPeriod(restaurantId, fromYmd, toYmd);
  if (!compare) return { current, previous: null, deltas: null };

  // Equal-length window ending the day before `from`.
  const fromMs = Date.parse(`${fromYmd}T00:00:00Z`);
  const toMs = Date.parse(`${toYmd}T00:00:00Z`);
  const lenDays = Math.round((toMs - fromMs) / MS_PER_DAY); // inclusive-day span
  const prevTo = new Date(fromMs - MS_PER_DAY);
  const prevFrom = new Date(prevTo.getTime() - lenDays * MS_PER_DAY);
  const previous = await buildPnlPeriod(restaurantId, ymd(prevFrom), ymd(prevTo));

  const deltas = {
    netSales: current.netSales - previous.netSales,
    cogs: current.cogs - previous.cogs,
    grossProfit: current.grossProfit - previous.grossProfit,
    labour: current.labour - previous.labour,
    operating: current.operating - previous.operating,
    netProfit: current.netProfit - previous.netProfit,
  };
  return { current, previous, deltas };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/pnl.service.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/pnl.service.js server/src/services/pnl.service.test.js
git commit -m "feat(pnl): prior-period comparison + deltas"
```

---

## Task 10: CSV render + controller + routes + mount

**Files:**
- Modify: `server/src/services/pnl.service.js` (add `renderPnlCsv`)
- Create: `server/src/controllers/pnlReport.controller.js`
- Create: `server/src/routes/pnlReport.routes.js`
- Modify: `server/src/app.js`
- Create: `server/src/controllers/pnlReport.controller.test.js`

**Interfaces:**
- Consumes: `buildPnlReport`, `requireOwnerOrAccountant`, `requireActivePlan`, `requirePlanFeature`, `validateObjectId`.
- Produces: `GET /:restaurantId/reports/pnl?from=&to=&compare=&format=json|csv|pdf` → JSON report, CSV, or PDF download. `renderPnlCsv(report)` → string; `renderPnlPdf(report)` → `Promise<Buffer>`.

- [ ] **Step 1: Write the failing test**

```javascript
// server/src/controllers/pnlReport.controller.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { getPnlReport } from './pnlReport.controller.js';

function mockRes() {
  return { statusCode: 200, body: null, headers: {},
    status(s) { this.statusCode = s; return this; },
    json(b) { this.body = b; return this; },
    setHeader(k, v) { this.headers[k] = v; },
    send(b) { this.body = b; return this; } };
}

describe('getPnlReport validation', () => {
  test('rejects bad from date', async () => {
    const res = mockRes();
    await getPnlReport({ params: { restaurantId: 'x' }, query: { from: 'nope', to: '2026-04-30' } }, res, () => {});
    assert.equal(res.statusCode, 400);
  });
  test('rejects from after to', async () => {
    const res = mockRes();
    await getPnlReport({ params: { restaurantId: 'x' }, query: { from: '2026-05-01', to: '2026-04-30' } }, res, () => {});
    assert.equal(res.statusCode, 400);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/pnlReport.controller.test.js`
Expected: FAIL — cannot import `getPnlReport`.

- [ ] **Step 3: Add `renderPnlCsv`** (append to `pnl.service.js`)

```javascript
export function renderPnlCsv(report) {
  const c = report.current;
  const rows = [
    ['Line', 'Amount'],
    ['Net Sales', c.netSales.toFixed(2)],
    ['  Dine-in', c.revenueByChannel.dine_in.toFixed(2)],
    ['  Counter', c.revenueByChannel.counter.toFixed(2)],
    ['  Delivery', c.revenueByChannel.delivery.toFixed(2)],
    ['  Aggregator', c.revenueByChannel.aggregator.toFixed(2)],
    ['COGS', c.cogs.toFixed(2)],
    ['Gross Profit', c.grossProfit.toFixed(2)],
    ['Labour', c.labour.toFixed(2)],
    ['Prime Cost', c.primeCost.toFixed(2)],
    ['Operating Expenses', c.operating.toFixed(2)],
    ['Net Profit', c.netProfit.toFixed(2)],
    ['Food Cost %', c.ratios.foodCostPct ?? ''],
    ['Labour %', c.ratios.labourPct ?? ''],
    ['Prime Cost %', c.ratios.primeCostPct ?? ''],
    ['Net Margin %', c.ratios.netPct ?? ''],
  ];
  return rows.map((r) => r.join(',')).join('\n');
}

export async function renderPnlPdf(report) {
  const PDFDocument = (await import('pdfkit')).default;
  const c = report.current;
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const chunks = [];
  doc.on('data', (ch) => chunks.push(ch));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  doc.fontSize(16).text('Profit & Loss', { align: 'center' });
  doc.fontSize(10).text(`${report.current.from} to ${report.current.to}`, { align: 'center' });
  doc.moveDown();

  const line = (label, amount, bold = false) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(11);
    const y = doc.y;
    doc.text(label, 40, y);
    doc.text(`Rs ${Math.round(Number(amount) || 0).toLocaleString('en-IN')}`, 360, y, { align: 'right', width: 160 });
    doc.moveDown(0.3);
  };
  line('Net Sales', c.netSales, true);
  line('  Dine-in', c.revenueByChannel.dine_in);
  line('  Counter', c.revenueByChannel.counter);
  line('  Delivery', c.revenueByChannel.delivery);
  line('  Aggregator', c.revenueByChannel.aggregator);
  line('COGS / Food Cost', c.cogs);
  line('Gross Profit', c.grossProfit, true);
  line('Labour', c.labour);
  line('Prime Cost (COGS + Labour)', c.primeCost, true);
  line('Operating Expenses', c.operating);
  line('Net Profit / (Loss)', c.netProfit, true);
  doc.moveDown();
  doc.fontSize(10).font('Helvetica').text(
    `Food cost ${c.ratios.foodCostPct ?? '-'}%  |  Labour ${c.ratios.labourPct ?? '-'}%  |  Prime ${c.ratios.primeCostPct ?? '-'}%  |  Gross ${c.ratios.grossPct ?? '-'}%  |  Net ${c.ratios.netPct ?? '-'}%`
  );
  doc.end();
  return done;
}
```

- [ ] **Step 4: Write the controller**

```javascript
// server/src/controllers/pnlReport.controller.js
import { buildPnlReport, renderPnlCsv, renderPnlPdf } from '../services/pnl.service.js';

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MAX_DAYS = 366;

export async function getPnlReport(req, res, next) {
  try {
    const { from, to } = req.query;
    const compare = String(req.query.compare || 'false') === 'true';
    const format = String(req.query.format || 'json').toLowerCase();
    if (!YMD.test(from || '')) return res.status(400).json({ error: 'from must be YYYY-MM-DD' });
    if (!YMD.test(to || '')) return res.status(400).json({ error: 'to must be YYYY-MM-DD' });
    if (from > to) return res.status(400).json({ error: 'from must be on or before to' });
    if ((Date.parse(to) - Date.parse(from)) / MS_PER_DAY > MAX_DAYS) {
      return res.status(400).json({ error: 'Period cannot exceed 1 year' });
    }
    if (!['json', 'csv', 'pdf'].includes(format)) return res.status(400).json({ error: 'format must be json, csv, or pdf' });

    const report = await buildPnlReport(req.params.restaurantId, from, to, { compare });
    if (format === 'csv') {
      const csv = renderPnlCsv(report);
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename=pnl-${from}-to-${to}.csv`);
      return res.send(csv);
    }
    if (format === 'pdf') {
      const buf = await renderPnlPdf(report);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename=pnl-${from}-to-${to}.pdf`);
      return res.send(buf);
    }
    return res.json(report);
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 5: Write the routes**

```javascript
// server/src/routes/pnlReport.routes.js
import express from 'express';
import { requireOwnerOrAccountant } from '../middleware/auth.middleware.js';
import { requireActivePlan, requirePlanFeature } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { getPnlReport } from '../controllers/pnlReport.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

router.get(
  '/:restaurantId/reports/pnl',
  requireOwnerOrAccountant,
  requireActivePlan,
  requirePlanFeature('pnl'),
  getPnlReport
);

export default router;
```

- [ ] **Step 6: Mount in app.js**

In `server/src/app.js`, add the import next to `gstReportRoutes`:
```javascript
import pnlReportRoutes from './routes/pnlReport.routes.js';
```
and mount it next to the GST mount:
```javascript
app.use('/api/v1/restaurants', pnlReportRoutes);
```

- [ ] **Step 7: Run tests to verify they pass**

Run: `cd server && node --test src/controllers/pnlReport.controller.test.js`
Expected: PASS (2 tests). Also confirm app still imports: `node --check src/app.js`.

- [ ] **Step 8: Commit**

```bash
git add server/src/services/pnl.service.js server/src/controllers/pnlReport.controller.js server/src/routes/pnlReport.routes.js server/src/app.js server/src/controllers/pnlReport.controller.test.js
git commit -m "feat(pnl): report endpoint (json/csv) gated owner+accountant Growth+"
```

---

## Task 11: Manual adjustments CRUD endpoint

**Files:**
- Modify: `server/src/controllers/pnlReport.controller.js`
- Modify: `server/src/routes/pnlReport.routes.js`
- Modify: `server/src/controllers/pnlReport.controller.test.js`

**Interfaces:**
- Produces:
  - `POST /:restaurantId/reports/pnl/adjustments` body `{ occurredAt, label, amount, pnlGroup, note? }` → 201 `{ adjustment }`
  - `GET /:restaurantId/reports/pnl/adjustments?from=&to=` → `{ adjustments: [...] }`
  - `DELETE /:restaurantId/reports/pnl/adjustments/:id` → `{ success: true }`

- [ ] **Step 1: Write the failing test (append)**

```javascript
import { createAdjustment } from './pnlReport.controller.js';

describe('createAdjustment validation', () => {
  test('rejects missing label', async () => {
    const res = mockRes();
    await createAdjustment({ params: { restaurantId: 'x' }, body: { amount: 10, pnlGroup: 'operating', occurredAt: '2026-04-10' }, user: {} }, res, () => {});
    assert.equal(res.statusCode, 400);
  });
  test('rejects invalid pnlGroup', async () => {
    const res = mockRes();
    await createAdjustment({ params: { restaurantId: 'x' }, body: { label: 'Dep', amount: 10, pnlGroup: 'bogus', occurredAt: '2026-04-10' }, user: {} }, res, () => {});
    assert.equal(res.statusCode, 400);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/pnlReport.controller.test.js`
Expected: FAIL — `createAdjustment` not exported.

- [ ] **Step 3: Implement the CRUD handlers** (append to `pnlReport.controller.js`)

```javascript
import PnlAdjustment from '../models/PnlAdjustment.js';
import { dateRangeInTZ } from '../utils/dateRange.js';
import Restaurant from '../models/Restaurant.js';

const ADJ_GROUPS = ['cogs', 'labour', 'operating', 'other'];

export async function createAdjustment(req, res, next) {
  try {
    const { label, amount, pnlGroup, occurredAt, note } = req.body || {};
    if (!label || typeof label !== 'string' || !label.trim()) return res.status(400).json({ error: 'label required' });
    if (!(Number(amount) > 0)) return res.status(400).json({ error: 'amount must be > 0' });
    if (!ADJ_GROUPS.includes(pnlGroup)) return res.status(400).json({ error: 'invalid pnlGroup' });
    const when = new Date(occurredAt);
    if (Number.isNaN(when.getTime())) return res.status(400).json({ error: 'invalid occurredAt' });
    const adjustment = await PnlAdjustment.create({
      restaurantId: req.params.restaurantId,
      occurredAt: when, label: label.trim(), amount: Number(amount), pnlGroup, note: note || '',
      recordedBy: { userId: req.user?.id, name: req.user?.name || '', role: req.user?.role || '' },
    });
    return res.status(201).json({ adjustment });
  } catch (err) { next(err); }
}

export async function listAdjustments(req, res, next) {
  try {
    const restaurant = await Restaurant.findById(req.params.restaurantId).select('settings').lean();
    const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
    const match = { restaurantId: req.params.restaurantId };
    if (req.query.from && req.query.to) {
      const { start } = dateRangeInTZ(req.query.from, tz);
      const { end } = dateRangeInTZ(req.query.to, tz);
      match.occurredAt = { $gte: start, $lt: end };
    }
    const adjustments = await PnlAdjustment.find(match).sort({ occurredAt: -1 }).lean();
    return res.json({ adjustments });
  } catch (err) { next(err); }
}

export async function deleteAdjustment(req, res, next) {
  try {
    await PnlAdjustment.deleteOne({ _id: req.params.id, restaurantId: req.params.restaurantId });
    return res.json({ success: true });
  } catch (err) { next(err); }
}
```

- [ ] **Step 4: Wire the routes** (append to `pnlReport.routes.js`, before `export default`)

```javascript
import { createAdjustment, listAdjustments, deleteAdjustment } from '../controllers/pnlReport.controller.js';

const adjGate = [requireOwnerOrAccountant, requireActivePlan, requirePlanFeature('pnl')];
router.get('/:restaurantId/reports/pnl/adjustments', ...adjGate, listAdjustments);
router.post('/:restaurantId/reports/pnl/adjustments', ...adjGate, createAdjustment);
router.delete('/:restaurantId/reports/pnl/adjustments/:id', ...adjGate, deleteAdjustment);
```
(Update the existing top `import { getPnlReport }` line to include the three new names instead of a second import.)

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd server && node --test src/controllers/pnlReport.controller.test.js`
Expected: PASS. Confirm `node --check src/routes/pnlReport.routes.js`.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/pnlReport.controller.js server/src/routes/pnlReport.routes.js server/src/controllers/pnlReport.controller.test.js
git commit -m "feat(pnl): manual adjustments CRUD endpoints"
```

---

## Task 12: Client API helpers

**Files:**
- Modify: `client/src/api/reports.js`
- Test: `client/src/api/__tests__/reportsPnl.test.js`

**Interfaces:**
- Produces: `fetchPnlReport(restaurantId, from, to, compare)`, `downloadPnlReport(restaurantId, from, to, format)`, `createPnlAdjustment(restaurantId, body)`, `listPnlAdjustments(restaurantId, from, to)`, `deletePnlAdjustment(restaurantId, id)`.

- [ ] **Step 1: Write the failing test**

```javascript
// client/src/api/__tests__/reportsPnl.test.js
import { describe, it, expect, vi } from 'vitest';
vi.mock('../axiosInstance.js', () => ({ default: { get: vi.fn(() => Promise.resolve({ data: { current: {} } })) } }));
import axios from '../axiosInstance.js';
import { fetchPnlReport } from '../reports.js';

describe('fetchPnlReport', () => {
  it('calls the pnl endpoint with compare param', async () => {
    await fetchPnlReport('r1', '2026-04-01', '2026-04-30', true);
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/reports/pnl', { params: { from: '2026-04-01', to: '2026-04-30', compare: true, format: 'json' } });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/api/__tests__/reportsPnl.test.js`
Expected: FAIL — `fetchPnlReport` is not exported.

- [ ] **Step 3: Add the helpers** (append to `client/src/api/reports.js`)

```javascript
export async function fetchPnlReport(restaurantId, from, to, compare = false) {
  const { data } = await axios.get(`/restaurants/${restaurantId}/reports/pnl`, { params: { from, to, compare, format: 'json' } });
  return data;
}

export async function downloadPnlReport(restaurantId, from, to, format) {
  const response = await axios.get(`/restaurants/${restaurantId}/reports/pnl`, { params: { from, to, format }, responseType: 'blob' });
  const url = URL.createObjectURL(response.data);
  const a = document.createElement('a');
  a.href = url; a.download = `pnl-${from}-to-${to}.${format}`;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

export async function listPnlAdjustments(restaurantId, from, to) {
  const { data } = await axios.get(`/restaurants/${restaurantId}/reports/pnl/adjustments`, { params: { from, to } });
  return data.adjustments;
}

export async function createPnlAdjustment(restaurantId, body) {
  const { data } = await axios.post(`/restaurants/${restaurantId}/reports/pnl/adjustments`, body);
  return data.adjustment;
}

export async function deletePnlAdjustment(restaurantId, id) {
  await axios.delete(`/restaurants/${restaurantId}/reports/pnl/adjustments/${id}`);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/api/__tests__/reportsPnl.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src/api/reports.js client/src/api/__tests__/reportsPnl.test.js
git commit -m "feat(pnl): client API helpers for P&L report + adjustments"
```

---

## Task 13: Route, tab, nav, accountant wiring

**Files:**
- Modify: `client/src/App.jsx`
- Modify: `client/src/layouts/ReportsLayout.jsx`
- Modify: `client/src/layouts/OwnerLayout.jsx`

**Interfaces:**
- Consumes: `ReportsPnlPage` (Task 18 — import lazily/directly; the page file is created in Task 18, so this task's app build depends on Task 18 existing. Implement Task 18 before running the client build, or stub the page first.)

> **Ordering note:** create a minimal `ReportsPnlPage.jsx` stub (`export default function ReportsPnlPage(){return null;}`) in this task if Task 18 isn't done yet, so the route resolves; Task 18 replaces it.

- [ ] **Step 1: Add the route in App.jsx**

Import alongside `ReportsGstPage`:
```javascript
import ReportsPnlPage from './pages/owner/ReportsPnlPage.jsx';
```
Add a child route inside the existing `reports` route element:
```javascript
            <Route path="pnl" element={<ReportsPnlPage />} />
```
(Place it between the `gst` and `shifts` child routes.)

- [ ] **Step 2: Add the P&L tab in ReportsLayout.jsx**

Change the `TABS` array to:
```javascript
const TABS = [
  { to: '/reports/gst', label: 'GST' },
  { to: '/reports/pnl', label: 'P&L' },
  { to: '/reports/shifts', label: 'Shift Reports' },
];
```

- [ ] **Step 3: Add accountant to nav + redirect in OwnerLayout.jsx**

In the Business nav group, gate Reports on the `pnl` feature only where appropriate and add accountant to roles:
```javascript
    { to: '/reports', label: 'Reports', roles: ['owner', 'manager', 'accountant'] },
```
And add the accountant redirect alongside the cashier one:
```javascript
  if (role === 'accountant' && !['/reports', '/reports/pnl', '/reports/gst', '/reports/shifts', '/expenses'].includes(location.pathname)) {
    return <Navigate to="/reports/pnl" replace />;
  }
```
Also add `accountant` to the `/expenses` link roles:
```javascript
    { to: '/expenses', label: 'Expenses & Withdrawal', roles: ['owner', 'manager', 'cashier', 'accountant'] },
```

- [ ] **Step 4: Verify the client builds**

Run: `cd client && npm run build`
Expected: build succeeds (with the Task 18 page or the stub).

- [ ] **Step 5: Commit**

```bash
git add client/src/App.jsx client/src/layouts/ReportsLayout.jsx client/src/layouts/OwnerLayout.jsx
git commit -m "feat(pnl): route + P&L tab + accountant nav/redirect"
```

---

## Task 14: P&L icons (inline SVG, no emoji)

**Files:**
- Create: `client/src/components/owner/pnl/PnlIcons.jsx`
- Test: `client/src/components/owner/pnl/__tests__/PnlIcons.test.jsx`

**Interfaces:**
- Produces: named exports `MoneyInIcon`, `MoneyOutIcon`, `StockIcon`, `StaffIcon`, `RentIcon`, `OtherCostIcon`, `ArrowUpIcon`, `ArrowDownIcon` — each a React component rendering an `<svg>` accepting `className`.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/components/owner/pnl/__tests__/PnlIcons.test.jsx
import { render } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { MoneyInIcon, StockIcon } from '../PnlIcons.jsx';

describe('PnlIcons', () => {
  it('renders an svg element, not emoji text', () => {
    const { container } = render(<MoneyInIcon className="w-6 h-6" />);
    expect(container.querySelector('svg')).toBeTruthy();
    expect(container.textContent).toBe(''); // no emoji/text glyphs
  });
  it('StockIcon renders an svg', () => {
    const { container } = render(<StockIcon />);
    expect(container.querySelector('svg')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/components/owner/pnl/__tests__/PnlIcons.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Create the icons** (real inline SVG; heroicons-style paths)

```jsx
// client/src/components/owner/pnl/PnlIcons.jsx
function Svg({ className = 'w-6 h-6', children }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export function MoneyInIcon(props) { return <Svg {...props}><path d="M12 3v12" /><path d="m7 10 5 5 5-5" /><rect x="3" y="17" width="18" height="4" rx="1" /></Svg>; }
export function MoneyOutIcon(props) { return <Svg {...props}><path d="M12 15V3" /><path d="m7 8 5-5 5 5" /><rect x="3" y="17" width="18" height="4" rx="1" /></Svg>; }
export function StockIcon(props) { return <Svg {...props}><path d="M3 9h18l-1.5 11H4.5z" /><path d="M8 9V6a4 4 0 0 1 8 0v3" /></Svg>; }
export function StaffIcon(props) { return <Svg {...props}><circle cx="9" cy="8" r="3" /><path d="M3 20a6 6 0 0 1 12 0" /><path d="M16 11a3 3 0 1 0 0-6" /><path d="M21 20a5 5 0 0 0-5-5" /></Svg>; }
export function RentIcon(props) { return <Svg {...props}><path d="M3 11 12 4l9 7" /><path d="M5 10v10h14V10" /></Svg>; }
export function OtherCostIcon(props) { return <Svg {...props}><path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0l-7.2-7.2A2 2 0 0 1 3 12V4h8a2 2 0 0 1 1.4.6l8.2 8.2a2 2 0 0 1 0 2.6z" /><circle cx="7.5" cy="7.5" r="1" /></Svg>; }
export function ArrowUpIcon(props) { return <Svg {...props}><path d="M12 19V5" /><path d="m6 11 6-6 6 6" /></Svg>; }
export function ArrowDownIcon(props) { return <Svg {...props}><path d="M12 5v14" /><path d="m6 13 6 6 6-6" /></Svg>; }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/components/owner/pnl/__tests__/PnlIcons.test.jsx`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/components/owner/pnl/PnlIcons.jsx client/src/components/owner/pnl/__tests__/PnlIcons.test.jsx
git commit -m "feat(pnl): inline-SVG icon set (no emoji)"
```

---

## Task 15: Simple view component

**Files:**
- Create: `client/src/components/owner/pnl/PnlSimpleView.jsx`
- Test: `client/src/components/owner/pnl/__tests__/PnlSimpleView.test.jsx`

**Interfaces:**
- Consumes: a `report` object (shape from Task 9 `buildPnlReport`) and icons from Task 14.
- Produces: `PnlSimpleView({ report })` default export. Renders 3 tiles (Money in / Money out / You kept|Short by) + plain-language cost rows. Uses `deltas` for "more/less than last period" arrows when `report.previous` exists. No jargon, no `%`.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/components/owner/pnl/__tests__/PnlSimpleView.test.jsx
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import PnlSimpleView from '../PnlSimpleView.jsx';

const baseReport = {
  current: { netSales: 1000, cogs: 300, labour: 200, operating: 100, netProfit: 400,
    revenueByChannel: { dine_in: 1000, counter: 0, delivery: 0, aggregator: 0 } },
  previous: null, deltas: null,
};

describe('PnlSimpleView', () => {
  it('shows "You kept" for a profit', () => {
    render(<PnlSimpleView report={baseReport} />);
    expect(screen.getByText(/You kept/i)).toBeInTheDocument();
  });
  it('shows "Short by" for a loss', () => {
    const loss = { ...baseReport, current: { ...baseReport.current, netProfit: -50 } };
    render(<PnlSimpleView report={loss} />);
    expect(screen.getByText(/Short by/i)).toBeInTheDocument();
  });
  it('does not render any percent sign', () => {
    const { container } = render(<PnlSimpleView report={baseReport} />);
    expect(container.textContent).not.toContain('%');
  });
  it('labels costs in plain language (no jargon)', () => {
    render(<PnlSimpleView report={baseReport} />);
    expect(screen.getByText(/Stock \/ raw material/i)).toBeInTheDocument();
    expect(screen.getByText(/Staff pay/i)).toBeInTheDocument();
    expect(screen.queryByText(/COGS/)).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/components/owner/pnl/__tests__/PnlSimpleView.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Create the component**

```jsx
// client/src/components/owner/pnl/PnlSimpleView.jsx
import { MoneyInIcon, MoneyOutIcon, StockIcon, StaffIcon, RentIcon, OtherCostIcon, ArrowUpIcon, ArrowDownIcon } from './PnlIcons.jsx';

const rupee = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;

function Trend({ delta }) {
  if (delta == null || delta === 0) return null;
  const up = delta > 0;
  const Icon = up ? ArrowUpIcon : ArrowDownIcon;
  return (
    <span className={`inline-flex items-center gap-1 text-xs ${up ? 'text-green-600' : 'text-red-600'}`}>
      <Icon className="w-4 h-4" />{up ? 'more than last period' : 'less than last period'}
    </span>
  );
}

export default function PnlSimpleView({ report }) {
  const c = report.current;
  const d = report.deltas;
  const moneyOut = c.cogs + c.labour + c.operating;
  const profit = c.netProfit >= 0;
  const rows = [
    { key: 'cogs', label: 'Stock / raw material', amount: c.cogs, Icon: StockIcon, delta: d?.cogs },
    { key: 'labour', label: 'Staff pay', amount: c.labour, Icon: StaffIcon, delta: d?.labour },
    { key: 'operating', label: 'Rent & bills', amount: c.operating, Icon: RentIcon, delta: d?.operating },
  ];
  const maxRow = Math.max(1, ...rows.map((r) => r.amount));
  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-green-50 p-5 flex items-center gap-4">
        <MoneyInIcon className="w-10 h-10 text-green-600" />
        <div>
          <div className="text-sm text-gray-600">Money in</div>
          <div className="text-3xl font-extrabold text-gray-900">{rupee(c.netSales)}</div>
          <Trend delta={d?.netSales} />
        </div>
      </div>
      <div className="rounded-2xl bg-red-50 p-5 flex items-center gap-4">
        <MoneyOutIcon className="w-10 h-10 text-red-600" />
        <div>
          <div className="text-sm text-gray-600">Money out</div>
          <div className="text-3xl font-extrabold text-gray-900">{rupee(moneyOut)}</div>
        </div>
      </div>
      <div className={`rounded-2xl p-6 text-center ${profit ? 'bg-green-600' : 'bg-red-600'}`}>
        <div className="text-white/90 text-base font-medium">{profit ? 'You kept' : 'Short by'}</div>
        <div className="text-5xl font-black text-white">{rupee(Math.abs(c.netProfit))}</div>
        <div className="mt-1 flex justify-center">{profit ? <ArrowUpIcon className="w-7 h-7 text-white" /> : <ArrowDownIcon className="w-7 h-7 text-white" />}</div>
      </div>
      <div>
        <div className="text-sm font-semibold text-gray-700 mb-2">Where the money went</div>
        <div className="space-y-2">
          {rows.map((r) => (
            <div key={r.key} className="flex items-center gap-3">
              <r.Icon className="w-6 h-6 text-gray-500 shrink-0" />
              <div className="flex-1">
                <div className="flex justify-between text-sm">
                  <span className="text-gray-800">{r.label}</span>
                  <span className="font-semibold text-gray-900">{rupee(r.amount)}</span>
                </div>
                <div className="h-2 bg-gray-100 rounded mt-1">
                  <div className="h-2 bg-gray-400 rounded" style={{ width: `${Math.round((r.amount / maxRow) * 100)}%` }} />
                </div>
                <Trend delta={r.delta} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/components/owner/pnl/__tests__/PnlSimpleView.test.jsx`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/components/owner/pnl/PnlSimpleView.jsx client/src/components/owner/pnl/__tests__/PnlSimpleView.test.jsx
git commit -m "feat(pnl): low-literacy Simple view (big numbers, icons, no jargon)"
```

---

## Task 16: Detailed view component

**Files:**
- Create: `client/src/components/owner/pnl/PnlDetailedView.jsx`
- Test: `client/src/components/owner/pnl/__tests__/PnlDetailedView.test.jsx`

**Interfaces:**
- Consumes: `report` (Task 9 shape).
- Produces: `PnlDetailedView({ report })` default export. Renders the full statement rows with current (and previous when present) columns + % deltas, a ratio strip (Food cost % / Labour % / Prime % / Gross % / Net %), and the recipe-vs-purchase variance panel when `report.current.recipeCogs` is non-null.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/components/owner/pnl/__tests__/PnlDetailedView.test.jsx
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import PnlDetailedView from '../PnlDetailedView.jsx';

const report = {
  current: { netSales: 1000, cogs: 300, grossProfit: 700, labour: 200, primeCost: 500, operating: 100, netProfit: 400,
    revenueByChannel: { dine_in: 1000, counter: 0, delivery: 0, aggregator: 0 },
    ratios: { foodCostPct: 30, labourPct: 20, primeCostPct: 50, grossPct: 70, netPct: 40 },
    recipeCogs: { theoretical: 320, variance: 20 } },
  previous: null, deltas: null,
};

describe('PnlDetailedView', () => {
  it('renders ratio strip with food cost %', () => {
    render(<PnlDetailedView report={report} />);
    expect(screen.getByText(/Food cost/i)).toBeInTheDocument();
    expect(screen.getByText('30%')).toBeInTheDocument();
  });
  it('renders the recipe variance panel when present', () => {
    render(<PnlDetailedView report={report} />);
    expect(screen.getByText(/Theoretical/i)).toBeInTheDocument();
  });
  it('shows Prime Cost line', () => {
    render(<PnlDetailedView report={report} />);
    expect(screen.getByText(/Prime Cost/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/components/owner/pnl/__tests__/PnlDetailedView.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Create the component**

```jsx
// client/src/components/owner/pnl/PnlDetailedView.jsx
const rupee = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const pctStr = (v) => (v == null ? '—' : `${v}%`);

function Row({ label, amount, prev, delta, bold }) {
  return (
    <div className={`grid grid-cols-3 gap-2 py-1.5 text-sm ${bold ? 'font-semibold text-gray-900 border-t border-gray-200' : 'text-gray-700'}`}>
      <span>{label}</span>
      <span className="text-right">{rupee(amount)}</span>
      <span className="text-right text-gray-500">
        {prev == null ? '' : rupee(prev)}
        {delta != null && prev != null && (
          <span className={`ml-2 ${delta >= 0 ? 'text-green-600' : 'text-red-600'}`}>
            {delta >= 0 ? '▲' : '▼'}{prev ? Math.abs(Math.round((delta / Math.abs(prev)) * 100)) : 0}%
          </span>
        )}
      </span>
    </div>
  );
}

export default function PnlDetailedView({ report }) {
  const c = report.current;
  const p = report.previous;
  const d = report.deltas;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2 text-xs text-gray-500 font-medium">
        <span>Line</span><span className="text-right">This period</span><span className="text-right">Previous</span>
      </div>
      <div>
        <Row label="Net Sales" amount={c.netSales} prev={p?.netSales} delta={d?.netSales} bold />
        <Row label="  Dine-in" amount={c.revenueByChannel.dine_in} prev={p?.revenueByChannel.dine_in} />
        <Row label="  Counter" amount={c.revenueByChannel.counter} prev={p?.revenueByChannel.counter} />
        <Row label="  Delivery" amount={c.revenueByChannel.delivery} prev={p?.revenueByChannel.delivery} />
        <Row label="  Aggregator" amount={c.revenueByChannel.aggregator} prev={p?.revenueByChannel.aggregator} />
        <Row label="COGS / Food Cost" amount={c.cogs} prev={p?.cogs} delta={d?.cogs} />
        <Row label="Gross Profit" amount={c.grossProfit} prev={p?.grossProfit} delta={d?.grossProfit} bold />
        <Row label="Labour" amount={c.labour} prev={p?.labour} delta={d?.labour} />
        <Row label="Prime Cost (COGS + Labour)" amount={c.primeCost} prev={p?.primeCost} bold />
        <Row label="Operating Expenses" amount={c.operating} prev={p?.operating} delta={d?.operating} />
        <Row label="Net Profit / (Loss)" amount={c.netProfit} prev={p?.netProfit} delta={d?.netProfit} bold />
      </div>
      <div className="flex flex-wrap gap-3">
        {[['Food cost', c.ratios.foodCostPct], ['Labour', c.ratios.labourPct], ['Prime cost', c.ratios.primeCostPct], ['Gross', c.ratios.grossPct], ['Net', c.ratios.netPct]].map(([label, v]) => (
          <div key={label} className="rounded-lg border border-gray-200 px-3 py-2 text-center min-w-[90px]">
            <div className="text-xs text-gray-500">{label}</div>
            <div className="text-lg font-bold text-gray-900">{pctStr(v)}</div>
          </div>
        ))}
      </div>
      {c.recipeCogs && (
        <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm">
          <div className="font-semibold text-amber-800">Food-cost check (inventory)</div>
          <div className="text-amber-700">
            Theoretical {rupee(c.recipeCogs.theoretical)} vs Purchases {rupee(c.cogs)} → variance {rupee(c.recipeCogs.variance)}
          </div>
          <div className="text-xs text-amber-600 mt-1">Theoretical food cost uses current ingredient prices.</div>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/components/owner/pnl/__tests__/PnlDetailedView.test.jsx`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/components/owner/pnl/PnlDetailedView.jsx client/src/components/owner/pnl/__tests__/PnlDetailedView.test.jsx
git commit -m "feat(pnl): detailed statement view + ratios + variance"
```

---

## Task 17: Manual adjustments component

**Files:**
- Create: `client/src/components/owner/pnl/PnlManualAdjustments.jsx`
- Test: `client/src/components/owner/pnl/__tests__/PnlManualAdjustments.test.jsx`

**Interfaces:**
- Consumes: `listPnlAdjustments`, `createPnlAdjustment`, `deletePnlAdjustment` (Task 12); props `{ restaurantId, from, to, onChange }`.
- Produces: `PnlManualAdjustments` default export — lists adjustments in range, an add form (label, amount, group, date), and delete buttons. Calls `onChange()` after mutations so the parent refetches the report.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/components/owner/pnl/__tests__/PnlManualAdjustments.test.jsx
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
vi.mock('../../../../api/reports.js', () => ({
  listPnlAdjustments: vi.fn(() => Promise.resolve([{ _id: 'a1', label: 'Depreciation', amount: 15000, pnlGroup: 'operating', occurredAt: '2026-04-15' }])),
  createPnlAdjustment: vi.fn(() => Promise.resolve({})),
  deletePnlAdjustment: vi.fn(() => Promise.resolve()),
}));
import PnlManualAdjustments from '../PnlManualAdjustments.jsx';

describe('PnlManualAdjustments', () => {
  it('lists existing adjustments', async () => {
    render(<PnlManualAdjustments restaurantId="r1" from="2026-04-01" to="2026-04-30" onChange={() => {}} />);
    await waitFor(() => expect(screen.getByText('Depreciation')).toBeInTheDocument());
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/components/owner/pnl/__tests__/PnlManualAdjustments.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Create the component**

```jsx
// client/src/components/owner/pnl/PnlManualAdjustments.jsx
import { useState, useEffect, useCallback } from 'react';
import { listPnlAdjustments, createPnlAdjustment, deletePnlAdjustment } from '../../../api/reports.js';

const GROUPS = [
  { value: 'operating', label: 'Rent & bills (operating)' },
  { value: 'labour', label: 'Staff pay (labour)' },
  { value: 'cogs', label: 'Stock / raw material (COGS)' },
  { value: 'other', label: 'Other' },
];
const rupee = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;

export default function PnlManualAdjustments({ restaurantId, from, to, onChange }) {
  const [items, setItems] = useState([]);
  const [form, setForm] = useState({ label: '', amount: '', pnlGroup: 'operating', occurredAt: from });
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!restaurantId || !from || !to) return;
    listPnlAdjustments(restaurantId, from, to).then(setItems).catch(() => setItems([]));
  }, [restaurantId, from, to]);

  useEffect(() => { load(); }, [load]);

  async function add(e) {
    e.preventDefault();
    if (busy || !form.label.trim() || !(Number(form.amount) > 0)) return;
    setBusy(true);
    try {
      await createPnlAdjustment(restaurantId, { ...form, amount: Number(form.amount) });
      setForm({ label: '', amount: '', pnlGroup: 'operating', occurredAt: from });
      load(); onChange?.();
    } finally { setBusy(false); }
  }

  async function remove(id) {
    await deletePnlAdjustment(restaurantId, id);
    load(); onChange?.();
  }

  return (
    <div className="rounded-lg border border-gray-200 p-3 space-y-3">
      <h3 className="text-sm font-semibold text-gray-800">Manual adjustments (off-POS / non-cash)</h3>
      <ul className="space-y-1">
        {items.map((a) => (
          <li key={a._id} className="flex items-center justify-between text-sm">
            <span>{a.label} <span className="text-gray-400">· {a.pnlGroup}</span></span>
            <span className="flex items-center gap-3">
              <span className="font-medium">{rupee(a.amount)}</span>
              <button onClick={() => remove(a._id)} className="text-red-600 text-xs">Remove</button>
            </span>
          </li>
        ))}
        {items.length === 0 && <li className="text-sm text-gray-400">No adjustments in this period.</li>}
      </ul>
      <form onSubmit={add} className="grid grid-cols-2 gap-2">
        <input className="border rounded px-2 py-1 text-sm" placeholder="Label (e.g. Depreciation)" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
        <input className="border rounded px-2 py-1 text-sm" type="number" placeholder="Amount" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
        <select className="border rounded px-2 py-1 text-sm" value={form.pnlGroup} onChange={(e) => setForm({ ...form, pnlGroup: e.target.value })}>
          {GROUPS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
        </select>
        <input className="border rounded px-2 py-1 text-sm" type="date" value={form.occurredAt} onChange={(e) => setForm({ ...form, occurredAt: e.target.value })} />
        <button type="submit" disabled={busy} className="col-span-2 rounded bg-primary-600 text-white py-1.5 text-sm disabled:opacity-50">Add adjustment</button>
      </form>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/components/owner/pnl/__tests__/PnlManualAdjustments.test.jsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src/components/owner/pnl/PnlManualAdjustments.jsx client/src/components/owner/pnl/__tests__/PnlManualAdjustments.test.jsx
git commit -m "feat(pnl): manual adjustments management component"
```

---

## Task 18: ReportsPnlPage host (view toggle + date range + export)

**Files:**
- Create (replace stub): `client/src/pages/owner/ReportsPnlPage.jsx`
- Test: `client/src/pages/owner/__tests__/ReportsPnlPage.test.jsx`

**Interfaces:**
- Consumes: `fetchPnlReport`, `downloadPnlReport` (Task 12); `PnlSimpleView`, `PnlDetailedView`, `PnlManualAdjustments`; `useAuthStore`, `useRestaurant`.
- Produces: the `/reports/pnl` page. View toggle (Simple/Detailed) persisted in `localStorage` key `pnl_view`; default = `detailed` when `user.role === 'accountant'`, else `simple`. Reuses the GST date-range presets. Compare toggle drives `fetchPnlReport(..., compare)`.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/__tests__/ReportsPnlPage.test.jsx
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../api/reports.js', () => ({
  fetchPnlReport: vi.fn(),
  downloadPnlReport: vi.fn(),
  listPnlAdjustments: vi.fn(() => Promise.resolve([])),
  createPnlAdjustment: vi.fn(), deletePnlAdjustment: vi.fn(),
}));
vi.mock('../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }) }));
vi.mock('../../../context/RestaurantContext.jsx', () => ({ useRestaurant: () => ({ settings: {} }) }));
import { fetchPnlReport } from '../../../api/reports.js';
import ReportsPnlPage from '../ReportsPnlPage.jsx';

const report = { current: { netSales: 1000, cogs: 300, grossProfit: 700, labour: 200, primeCost: 500, operating: 100, netProfit: 400, revenueByChannel: { dine_in: 1000, counter: 0, delivery: 0, aggregator: 0 }, ratios: { foodCostPct: 30, labourPct: 20, primeCostPct: 50, grossPct: 70, netPct: 40 }, recipeCogs: null }, previous: null, deltas: null };

describe('ReportsPnlPage', () => {
  beforeEach(() => { localStorage.clear(); fetchPnlReport.mockResolvedValue(report); });
  it('owner defaults to Simple view (shows "You kept")', async () => {
    render(<ReportsPnlPage />);
    await waitFor(() => expect(screen.getByText(/You kept/i)).toBeInTheDocument());
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/__tests__/ReportsPnlPage.test.jsx`
Expected: FAIL — page is the empty stub (no "You kept").

- [ ] **Step 3: Create the page**

```jsx
// client/src/pages/owner/ReportsPnlPage.jsx
import { useState, useEffect } from 'react';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { fetchPnlReport, downloadPnlReport } from '../../api/reports.js';
import PnlSimpleView from '../../components/owner/pnl/PnlSimpleView.jsx';
import PnlDetailedView from '../../components/owner/pnl/PnlDetailedView.jsx';
import PnlManualAdjustments from '../../components/owner/pnl/PnlManualAdjustments.jsx';

const ymd = (d) => d.toISOString().slice(0, 10);
function presetRange(preset) {
  const now = new Date(); const y = now.getFullYear(); const m = now.getMonth();
  if (preset === 'thisMonth') return { from: ymd(new Date(y, m, 1)), to: ymd(new Date(y, m + 1, 0)) };
  if (preset === 'lastMonth') return { from: ymd(new Date(y, m - 1, 1)), to: ymd(new Date(y, m, 0)) };
  if (preset === 'thisFy') { const s = m >= 3 ? y : y - 1; return { from: `${s}-04-01`, to: `${s + 1}-03-31` }; }
  if (preset === 'lastFy') { const s = (m >= 3 ? y : y - 1) - 1; return { from: `${s}-04-01`, to: `${s + 1}-03-31` }; }
  return { from: ymd(now), to: ymd(now) };
}
const PRESETS = [
  { id: 'lastMonth', label: 'Last month' }, { id: 'thisMonth', label: 'This month' },
  { id: 'thisFy', label: 'This FY' }, { id: 'lastFy', label: 'Last FY' }, { id: 'custom', label: 'Custom' },
];

export default function ReportsPnlPage() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;
  const defaultView = localStorage.getItem('pnl_view') || (user?.role === 'accountant' ? 'detailed' : 'simple');

  const [view, setView] = useState(defaultView);
  const [preset, setPreset] = useState('thisMonth');
  const initial = presetRange('thisMonth');
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);
  const [compare, setCompare] = useState(true);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);

  function applyPreset(p) {
    setPreset(p);
    if (p !== 'custom') { const r = presetRange(p); setFrom(r.from); setTo(r.to); }
  }
  function chooseView(v) { setView(v); localStorage.setItem('pnl_view', v); }

  useEffect(() => {
    if (!restaurantId || !from || !to) return;
    let cancelled = false;
    setLoading(true); setError(null);
    fetchPnlReport(restaurantId, from, to, compare)
      .then((d) => { if (!cancelled) setReport(d); })
      .catch((e) => { if (!cancelled) { setError(e?.response?.data?.error || e.message); setReport(null); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [restaurantId, from, to, compare, refreshKey]);

  return (
    <div className="space-y-4 max-w-3xl">
      <div className="flex flex-wrap items-center gap-2">
        {PRESETS.map((p) => (
          <button key={p.id} onClick={() => applyPreset(p.id)} className={`px-3 py-1 rounded text-sm ${preset === p.id ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700'}`}>{p.label}</button>
        ))}
        {preset === 'custom' && (
          <span className="flex items-center gap-1 text-sm">
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="border rounded px-2 py-1" />
            <span>to</span>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="border rounded px-2 py-1" />
          </span>
        )}
      </div>

      <div className="flex items-center justify-between">
        <div className="inline-flex rounded-lg border border-gray-200 overflow-hidden">
          <button onClick={() => chooseView('simple')} className={`px-4 py-1.5 text-sm ${view === 'simple' ? 'bg-primary-600 text-white' : 'bg-white text-gray-700'}`}>Simple</button>
          <button onClick={() => chooseView('detailed')} className={`px-4 py-1.5 text-sm ${view === 'detailed' ? 'bg-primary-600 text-white' : 'bg-white text-gray-700'}`}>Detailed</button>
        </div>
        <div className="flex items-center gap-3">
          <label className="text-sm flex items-center gap-1"><input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />Compare</label>
          <button onClick={() => downloadPnlReport(restaurantId, from, to, 'csv')} className="text-sm text-primary-600">Export CSV</button>
          <button onClick={() => downloadPnlReport(restaurantId, from, to, 'pdf')} className="text-sm text-primary-600">Export PDF</button>
        </div>
      </div>

      {loading && <div className="text-sm text-gray-500">Loading…</div>}
      {error && <div className="text-sm text-red-600">{error}</div>}
      {report && !loading && (view === 'simple' ? <PnlSimpleView report={report} /> : <PnlDetailedView report={report} />)}

      {view === 'detailed' && (
        <PnlManualAdjustments restaurantId={restaurantId} from={from} to={to} onChange={() => setRefreshKey((k) => k + 1)} />
      )}
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/__tests__/ReportsPnlPage.test.jsx`
Expected: PASS.

- [ ] **Step 5: Build the client end-to-end**

Run: `cd client && npm run build`
Expected: build succeeds.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/ReportsPnlPage.jsx client/src/pages/owner/__tests__/ReportsPnlPage.test.jsx
git commit -m "feat(pnl): ReportsPnlPage host with Simple/Detailed toggle + date range + export"
```

---

## Task 19: Full-suite verification

**Files:** none (verification only).

- [ ] **Step 1: Run the full server test suite**

Run: `cd server && node --test 'src/**/*.test.js'`
Expected: all pass (P&L suites + existing GST/billing suites). Note: DB suites need a spawnable `mongod`; run in an environment where mongodb-memory-server works.

- [ ] **Step 2: Run the full client test suite**

Run: `cd client && npx vitest run`
Expected: all pass (run under node 22 x64 per Global Constraints).

- [ ] **Step 3: Build the client**

Run: `cd client && npm run build`
Expected: success.

- [ ] **Step 4: Commit any fixups, then summarize**

```bash
git add -A && git commit -m "test(pnl): full-suite green" || echo "nothing to commit"
```

---

## Deploy Notes

- Run once on deploy: `cd server && node src/scripts/backfill-pnl-groups.js` (sets `pnlGroup` on existing `ExpenseCategory` rows).
- `pnl` is a Growth+ feature — verify `client/src/config/plans.js` and `server/src/config/plans.js` stay in sync.
- Accountant users are created as `Staff` with `role: 'accountant'` (staff-creation UI changes are out of scope here; the role is now a valid enum value).
