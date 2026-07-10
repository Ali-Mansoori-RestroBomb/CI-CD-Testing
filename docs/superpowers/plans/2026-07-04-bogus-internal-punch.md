# Bogus Punch (Internal / Complimentary Orders) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Fast POS "Bogus punch" that sends food to the kitchen and deducts inventory like a real order but is kept out of all sales, recording reason + staff + cost/menu value, and reported in a new Internal / Given-away breakdown.

**Architecture:** Add an `internal` sub-doc to `Order`. `createManualOrder` accepts an `internal` payload → forces `total: 0`, marks the order paid, snapshots cost (Recipe.calculatedCost) + menu (line prices) value, then deducts stock as usual. Every sales aggregation (today-report, cash-register) excludes `internal.isInternal`. A new aggregation groups internal orders by reason and staff.

**Tech Stack:** Node/Express ESM (`server/src`), Mongoose, `node:test` + `mongodb-memory-server`; React + Vite + Tailwind (`client/src`), Vitest.

## Global Constraints

- Server is **ES modules**; API error shape `{ error: 'message' }`.
- **No emoji as icons** — inline SVG only.
- Money: `₹` + `toLocaleString('en-IN')`; figures use `tabular-nums`.
- Server tests: `MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test <file>` (mongodb-memory-server only, never a real DB).
- Client tests: nvm node 22 (`nvm use 22`) then `npx vitest run <file>`.
- Reason enum (exact, 5 values): `['staff_meal', 'complimentary', 'tasting', 'owner', 'remake']`.
- A bogus punch requires BOTH a reason and a staffId (server rejects otherwise).
- Whole-order only — no per-item free lines.
- Commit on `repairtree`; do NOT push to origin (user gates pushes).

---

### Task 1: `Order.internal` sub-document

**Files:**
- Modify: `server/src/models/Order.js`
- Test: `server/src/models/orderInternal.test.js` (create)

**Interfaces:**
- Produces: `Order.internal` = `{ isInternal:Boolean(false), reason:enum, staffId:ObjectId, staffName:String, costValue:Number(0), menuValue:Number(0) }`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/models/orderInternal.test.js
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Order;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Order } = await import('./Order.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });

describe('Order.internal', () => {
  it('defaults isInternal false', async () => {
    const o = await Order.create({ restaurantId: new mongoose.Types.ObjectId(), orderNumber: 'O1', orderType: 'counter', items: [] });
    assert.equal(o.internal.isInternal, false);
  });
  it('accepts an internal punch with reason + staff + values', async () => {
    const o = await Order.create({
      restaurantId: new mongoose.Types.ObjectId(), orderNumber: 'O2', orderType: 'counter', items: [],
      internal: { isInternal: true, reason: 'staff_meal', staffId: new mongoose.Types.ObjectId(), staffName: 'Ramesh', costValue: 40, menuValue: 90 },
    });
    assert.equal(o.internal.reason, 'staff_meal');
    assert.equal(o.internal.menuValue, 90);
  });
  it('rejects an out-of-enum reason', async () => {
    await assert.rejects(Order.create({
      restaurantId: new mongoose.Types.ObjectId(), orderNumber: 'O3', orderType: 'counter', items: [],
      internal: { isInternal: true, reason: 'bogus_value' },
    }));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/models/orderInternal.test.js`
Expected: FAIL (`internal` undefined / no enum validation).

- [ ] **Step 3: Add the field**

In `server/src/models/Order.js`, add inside the schema object (near `paymentMethod`, before the closing of the top-level fields):

```js
    // Bogus / internal punch — food that hit the kitchen but is NOT a sale
    // (staff meals, complimentary, tasting, owner, remake). Excluded from all revenue.
    internal: {
      isInternal: { type: Boolean, default: false },
      reason: { type: String, enum: ['staff_meal', 'complimentary', 'tasting', 'owner', 'remake'] },
      staffId: { type: Schema.Types.ObjectId, ref: 'Staff', default: null },
      staffName: { type: String, default: '' },
      costValue: { type: Number, default: 0 },
      menuValue: { type: Number, default: 0 },
    },
```

(`Schema` is already destructured at the top of the file; if not, use `mongoose.Schema.Types.ObjectId`.)

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/models/orderInternal.test.js`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Order.js server/src/models/orderInternal.test.js
git commit -m "feat(bogus-punch): Order.internal sub-document"
```

---

### Task 2: `computeInternalValues` helper (cost + menu snapshot)

**Files:**
- Create: `server/src/utils/internalPunch.js`
- Test: `server/src/utils/internalPunch.test.js`

**Interfaces:**
- Produces: `async function computeInternalValues(orderItems, restaurantId) → { menuValue:number, costValue:number }`. `menuValue` = Σ (item.price × item.quantity). `costValue` = Σ (Recipe.calculatedCost for item.menuItemId × quantity), 0 when no recipe.

- [ ] **Step 1: Write the failing test**

```js
// server/src/utils/internalPunch.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Recipe, computeInternalValues;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Recipe } = await import('../models/Recipe.js'));
  await import('../models/MenuItem.js'); await import('../models/Ingredient.js');
  ({ computeInternalValues } = await import('./internalPunch.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await Recipe.deleteMany({}); });

describe('computeInternalValues', () => {
  it('sums menu price and recipe cost', async () => {
    const rid = new mongoose.Types.ObjectId();
    const m1 = new mongoose.Types.ObjectId();
    await Recipe.create({ restaurantId: rid, menuItemId: m1, calculatedCost: 40, ingredients: [] });
    const items = [
      { menuItemId: m1, price: 90, quantity: 2 },   // menu 180, cost 80
      { menuItemId: new mongoose.Types.ObjectId(), price: 50, quantity: 1 }, // no recipe → cost 0
    ];
    const r = await computeInternalValues(items, rid);
    assert.equal(r.menuValue, 230);   // 180 + 50
    assert.equal(r.costValue, 80);    // 40*2 + 0
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/utils/internalPunch.test.js`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement the helper**

```js
// server/src/utils/internalPunch.js
import Recipe from '../models/Recipe.js';

/**
 * Snapshot the retail (menu) and cost (COGS) value of a bogus/internal punch's items.
 * menuValue = Σ price×qty; costValue = Σ Recipe.calculatedCost×qty (0 when no recipe).
 */
export async function computeInternalValues(orderItems, restaurantId) {
  let menuValue = 0;
  const ids = [];
  for (const oi of orderItems || []) {
    const qty = Number(oi.quantity) || 1;
    menuValue += (Number(oi.price) || 0) * qty;
    if (oi.menuItemId) ids.push(oi.menuItemId);
  }
  let costValue = 0;
  if (ids.length) {
    const recipes = await Recipe.find({ restaurantId, menuItemId: { $in: ids } }).select('menuItemId calculatedCost').lean();
    const costMap = new Map(recipes.map((r) => [String(r.menuItemId), Number(r.calculatedCost) || 0]));
    for (const oi of orderItems || []) {
      const qty = Number(oi.quantity) || 1;
      costValue += (costMap.get(String(oi.menuItemId)) || 0) * qty;
    }
  }
  return { menuValue: Math.round(menuValue * 100) / 100, costValue: Math.round(costValue * 100) / 100 };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/utils/internalPunch.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/utils/internalPunch.js server/src/utils/internalPunch.test.js
git commit -m "feat(bogus-punch): computeInternalValues (menu + COGS snapshot)"
```

---

### Task 3: `createManualOrder` handles an internal punch

**Files:**
- Modify: `server/src/controllers/order.controller.js` (`createManualOrder`)
- Test: `server/src/controllers/internalPunch.controller.test.js` (create)

**Interfaces:**
- Consumes: `computeInternalValues` (Task 2), `Order.internal` (Task 1), existing `deductRecipeStock`.
- Produces: when `req.body.internal?.isInternal === true`, the created order has `total: 0`, `payment.status: 'paid'`, `paymentMethod: null`, and `internal = { isInternal, reason, staffId, staffName, costValue, menuValue }`. Missing reason or staffId → `400`. Stock still deducts.

- [ ] **Step 1: Read the current order build**

Run: `cd server && sed -n '/const orderData = /,/new Order(orderData)/p' src/controllers/order.controller.js | head -60`
Expected: see the `orderData` object literal, the `finalTotal` variable feeding `total`, and the `new Order(orderData); await order.save();` + `deductRecipeStock(...)` lines.

- [ ] **Step 2: Write the failing test**

```js
// server/src/controllers/internalPunch.controller.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Order, MenuItem, Recipe, createManualOrder;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: MenuItem } = await import('../models/MenuItem.js'));
  ({ default: Recipe } = await import('../models/Recipe.js'));
  await import('../models/Ingredient.js'); await import('../models/Restaurant.js');
  await import('../models/Table.js'); await import('../models/TableSession.js'); await import('../models/StockLog.js');
  ({ createManualOrder } = await import('./order.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });

function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

describe('createManualOrder internal punch', () => {
  it('creates a ₹0 internal order with reason/staff/values, excluded from sale', async () => {
    const rid = new mongoose.Types.ObjectId();
    await mongoose.connection.collection('restaurants').insertOne({ _id: rid, name: 'X', settings: {} });
    const mi = await MenuItem.create({ restaurantId: rid, name: 'Tea', price: 90, category: 'Bev', isAvailable: true });
    await Recipe.create({ restaurantId: rid, menuItemId: mi._id, calculatedCost: 40, ingredients: [] });
    const staffId = new mongoose.Types.ObjectId();
    const req = {
      params: { restaurantId: String(rid) },
      user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), role: 'manager', name: 'Mgr' },
      body: {
        orderType: 'counter',
        items: [{ menuItemId: String(mi._id), name: 'Tea', price: 90, quantity: 2 }],
        internal: { isInternal: true, reason: 'staff_meal', staffId: String(staffId), staffName: 'Ramesh' },
      },
    };
    const res = mockRes();
    await createManualOrder(req, res, (e) => { if (e) throw e; });
    assert.ok(res.statusCode < 400, JSON.stringify(res.body));
    const o = await Order.findOne({ restaurantId: rid }).lean();
    assert.equal(o.total, 0);
    assert.equal(o.internal.isInternal, true);
    assert.equal(o.internal.reason, 'staff_meal');
    assert.equal(o.internal.staffName, 'Ramesh');
    assert.equal(o.internal.menuValue, 180);   // 90*2
    assert.equal(o.internal.costValue, 80);     // 40*2
    assert.equal(o.payment.status, 'paid');
  });

  it('rejects an internal punch with no reason', async () => {
    const rid = new mongoose.Types.ObjectId();
    await mongoose.connection.collection('restaurants').insertOne({ _id: rid, name: 'X', settings: {} });
    const mi = await MenuItem.create({ restaurantId: rid, name: 'Tea', price: 90, category: 'Bev', isAvailable: true });
    const req = {
      params: { restaurantId: String(rid) },
      user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), role: 'manager', name: 'M' },
      body: { orderType: 'counter', items: [{ menuItemId: String(mi._id), name: 'Tea', price: 90, quantity: 1 }],
        internal: { isInternal: true, staffId: String(new mongoose.Types.ObjectId()) } },
    };
    const res = mockRes();
    await createManualOrder(req, res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 400);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/internalPunch.controller.test.js`
Expected: FAIL (order.total is the item total, no `internal`).

- [ ] **Step 4: Add the import + parse the internal payload**

At the top of `order.controller.js` add (beside other imports):

```js
import { computeInternalValues } from '../utils/internalPunch.js';
```

Near the top of `createManualOrder`, after the existing `const paymentMethodBody = ...` block, add:

```js
    // Bogus / internal punch — whole order is free and NOT a sale.
    const internalBody = req.body?.internal;
    const isInternalPunch = internalBody?.isInternal === true;
    if (isInternalPunch) {
      const REASONS = ['staff_meal', 'complimentary', 'tasting', 'owner', 'remake'];
      if (!REASONS.includes(internalBody.reason)) return res.status(400).json({ error: 'A reason is required for a bogus punch' });
      if (!internalBody.staffId || !mongoose.Types.ObjectId.isValid(String(internalBody.staffId))) {
        return res.status(400).json({ error: 'A staff member is required for a bogus punch' });
      }
    }
```

- [ ] **Step 5: Force total 0 + attach the internal sub-doc on the order**

In the `orderData` object literal, after the `total: finalTotal,` line, add:

```js
      ...(isInternalPunch ? { total: 0, subtotal: 0, paymentMethod: null } : {}),
```

(An object spread later in the literal overrides the earlier `total: finalTotal`. If your linter/order makes that awkward, instead compute `const finalTotalResolved = isInternalPunch ? 0 : finalTotal;` and use it for `total`.)

Immediately AFTER `const order = new Order(orderData);` and BEFORE `await order.save();`, add:

```js
    if (isInternalPunch) {
      const { menuValue, costValue } = await computeInternalValues(orderItems, restaurantId);
      order.internal = {
        isInternal: true,
        reason: internalBody.reason,
        staffId: internalBody.staffId,
        staffName: String(internalBody.staffName || '').slice(0, 80),
        menuValue, costValue,
      };
      order.payment = order.payment || {};
      order.payment.status = 'paid';
      order.payment.method = 'cash'; // enum-safe placeholder; total is 0
      order.markModified('internal');
      order.markModified('payment');
    }
```

Leave the existing `deductRecipeStock(...)` call as-is — internal punches deduct stock like any order.

- [ ] **Step 6: Run test to verify it passes**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/internalPunch.controller.test.js`
Expected: PASS (2 tests). If the order-build reads `finalTotal` in a way the spread can't override, switch to the `finalTotalResolved` approach in Step 5.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/order.controller.js server/src/controllers/internalPunch.controller.test.js
git commit -m "feat(bogus-punch): createManualOrder handles internal punches (₹0 + snapshot)"
```

---

### Task 4: Exclude internal orders from all sales aggregations

**Files:**
- Modify: `server/src/controllers/todayReport.controller.js`
- Modify: `server/src/controllers/shift.controller.js` (`getCurrentShift`, `closeShift`, `getDailyReport`)
- Test: `server/src/controllers/internalExclusion.test.js` (create)

**Interfaces:**
- Consumes: `Order.internal.isInternal`.
- Produces: revenue/sales counts everywhere ignore orders where `internal.isInternal === true`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/internalExclusion.test.js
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
  await import('../models/ExpenseCategory.js'); await import('../models/PurchaseOrder.js');
  await import('../models/Restaurant.js'); await import('../models/TableSession.js');
  ({ openShift, getCurrentShift } = await import('./shift.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

describe('internal orders excluded from cash register', () => {
  it('does not count a ₹0 internal punch as a sale/entry', async () => {
    const rid = new mongoose.Types.ObjectId(); const ridStr = String(rid);
    const user = { restaurantId: ridStr, id: String(new mongoose.Types.ObjectId()), name: 'R' };
    await openShift({ params: { restaurantId: ridStr }, user, body: { openingFloat: 0 } }, mockRes(), (e) => { if (e) throw e; });
    await Order.create({ restaurantId: rid, orderNumber: 'S1', orderType: 'counter', total: 500, paymentMethod: 'cash', status: 'served' });
    await Order.create({ restaurantId: rid, orderNumber: 'I1', orderType: 'counter', total: 0, paymentMethod: 'cash', status: 'served', internal: { isInternal: true, reason: 'staff_meal' } });
    const res = mockRes();
    await getCurrentShift({ params: { restaurantId: ridStr }, user }, res, (e) => { if (e) throw e; });
    assert.equal(res.body.cash.sales, 500);      // only the real sale
    assert.equal(res.body.orders.count, 1);       // internal not counted
    assert.equal(res.body.entries.filter((e) => e.kind === 'sale').length, 1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/internalExclusion.test.js`
Expected: FAIL (internal order counted: orders.count 2 or an extra sale entry).

- [ ] **Step 3: Exclude internal in `shift.controller.js`**

In `getCurrentShift`, `getDailyReport`, and `closeShift`, every `Order.find({ restaurantId: rid, createdAt: {...} })` gets an extra clause. Change each to include:

```js
      'internal.isInternal': { $ne: true },
```

For example in `getCurrentShift`:

```js
    const orders = await Order.find({ restaurantId: rid, createdAt: { $gte: from, $lte: to }, 'internal.isInternal': { $ne: true } })
      .select('total paymentMethod status orderNumber createdAt tableNumber').lean();
```

Apply the same `'internal.isInternal': { $ne: true }` to the `Order.find` in `closeShift` (the `orders` query) and in `getDailyReport` (the `orders` query).

- [ ] **Step 4: Exclude internal in `todayReport.controller.js`**

In `todayReport.controller.js`, add to `baseMatch`:

```js
    const baseMatch = {
      restaurantId: restaurantObjectId,
      createdAt: { $gte: start, $lt: end },
      'internal.isInternal': { $ne: true },
    };
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/internalExclusion.test.js src/controllers/currentShift.test.js src/controllers/todayReport.controller.test.js`
Expected: PASS (new test + existing shift + today-report suites still green).

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/shift.controller.js server/src/controllers/todayReport.controller.js server/src/controllers/internalExclusion.test.js
git commit -m "feat(bogus-punch): exclude internal orders from cash register + today-report"
```

---

### Task 5: Internal report aggregation in `getDailyReport`

**Files:**
- Modify: `server/src/controllers/shift.controller.js` (`getDailyReport`)
- Test: `server/src/controllers/internalReport.test.js` (create)

**Interfaces:**
- Consumes: `Order.internal`.
- Produces: `getDailyReport` payload gains `internal: { total: { count, cost, menu }, byReason: [{ reason, count, cost, menu }], byStaff: [{ staffId, staffName, count, cost, menu }] }`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/internalReport.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, ShiftReport, Order, openShift, getDailyReport;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: ShiftReport } = await import('../models/ShiftReport.js'));
  await ShiftReport.syncIndexes();
  ({ default: Order } = await import('../models/Order.js'));
  await import('../models/Expense.js'); await import('../models/ExpenseCategory.js');
  await import('../models/PurchaseOrder.js'); await import('../models/Restaurant.js'); await import('../models/TableSession.js');
  ({ openShift, getDailyReport } = await import('./shift.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

describe('getDailyReport internal breakdown', () => {
  it('groups internal punches by reason and staff', async () => {
    const rid = new mongoose.Types.ObjectId(); const ridStr = String(rid);
    await mongoose.connection.collection('restaurants').insertOne({ _id: rid, name: '9 Teas' });
    const user = { restaurantId: ridStr, id: String(new mongoose.Types.ObjectId()), name: 'R' };
    await openShift({ params: { restaurantId: ridStr }, user, body: { openingFloat: 0 } }, mockRes(), (e) => { if (e) throw e; });
    const staffA = new mongoose.Types.ObjectId();
    await Order.create({ restaurantId: rid, orderNumber: 'I1', orderType: 'counter', total: 0, status: 'served', internal: { isInternal: true, reason: 'staff_meal', staffId: staffA, staffName: 'Ramesh', costValue: 40, menuValue: 90 } });
    await Order.create({ restaurantId: rid, orderNumber: 'I2', orderType: 'counter', total: 0, status: 'served', internal: { isInternal: true, reason: 'staff_meal', staffId: staffA, staffName: 'Ramesh', costValue: 20, menuValue: 50 } });
    await Order.create({ restaurantId: rid, orderNumber: 'I3', orderType: 'counter', total: 0, status: 'served', internal: { isInternal: true, reason: 'complimentary', staffId: new mongoose.Types.ObjectId(), staffName: 'Sita', costValue: 10, menuValue: 30 } });
    const res = mockRes();
    await getDailyReport({ params: { restaurantId: ridStr }, user }, res, (e) => { if (e) throw e; });
    const inc = res.body.internal;
    assert.equal(inc.total.count, 3);
    assert.equal(inc.total.cost, 70);   // 40+20+10
    assert.equal(inc.total.menu, 170);  // 90+50+30
    const meal = inc.byReason.find((r) => r.reason === 'staff_meal');
    assert.equal(meal.count, 2); assert.equal(meal.menu, 140);
    const ramesh = inc.byStaff.find((s) => s.staffName === 'Ramesh');
    assert.equal(ramesh.count, 2); assert.equal(ramesh.cost, 60);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/internalReport.test.js`
Expected: FAIL (`res.body.internal` undefined).

- [ ] **Step 3: Add the internal aggregation in `getDailyReport`**

In `getDailyReport`, after the existing expenses/discounts logic and before the final `res.json(...)`, add:

```js
    // Internal / given-away (bogus punches) in the window — by reason and by staff.
    const internalOrders = await Order.find({
      restaurantId: rid, createdAt: { $gte: from, $lte: to }, status: { $ne: 'cancelled' }, 'internal.isInternal': true,
    }).select('internal').lean();
    const reasonMap = new Map();
    const staffMap = new Map();
    let intCount = 0, intCost = 0, intMenu = 0;
    for (const o of internalOrders) {
      const i = o.internal || {};
      const cost = Number(i.costValue) || 0, menu = Number(i.menuValue) || 0;
      intCount += 1; intCost += cost; intMenu += menu;
      const rk = i.reason || 'other';
      const r = reasonMap.get(rk) || { reason: rk, count: 0, cost: 0, menu: 0 };
      r.count += 1; r.cost += cost; r.menu += menu; reasonMap.set(rk, r);
      const sk = i.staffId ? String(i.staffId) : 'unknown';
      const s = staffMap.get(sk) || { staffId: sk, staffName: i.staffName || 'Unknown', count: 0, cost: 0, menu: 0 };
      s.count += 1; s.cost += cost; s.menu += menu; staffMap.set(sk, s);
    }
    const round2 = (n) => Math.round(n * 100) / 100;
    const internal = {
      total: { count: intCount, cost: round2(intCost), menu: round2(intMenu) },
      byReason: [...reasonMap.values()].map((r) => ({ ...r, cost: round2(r.cost), menu: round2(r.menu) })).sort((a, b) => b.menu - a.menu),
      byStaff: [...staffMap.values()].map((s) => ({ ...s, cost: round2(s.cost), menu: round2(s.menu) })).sort((a, b) => b.menu - a.menu),
    };
```

Then add `internal,` to the `res.json({ ... })` payload object.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/internalReport.test.js src/controllers/dailyReport.test.js`
Expected: PASS (new + existing daily-report suite).

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/shift.controller.js server/src/controllers/internalReport.test.js
git commit -m "feat(bogus-punch): internal breakdown (by reason + staff) in daily report"
```

---

### Task 6: Staff-names endpoint for the Fast POS picker

**Files:**
- Modify: `server/src/routes/staff.routes.js`
- Modify: `server/src/controllers/staff.controller.js`
- Modify: `client/src/api/staff.js`
- Test: `server/src/controllers/staffNames.test.js` (create)

**Interfaces:**
- Produces: `GET /:restaurantId/staff/names` (auth `requireTableMapOrBilling` — owner/manager/supervisor/cashier) → `[{ _id, name, role }]` of active staff. Client helper `listStaffNames(rid)`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/staffNames.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Staff, listNames;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Staff } = await import('../models/Staff.js'));
  ({ listNames } = await import('./staff.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await Staff.deleteMany({}); });
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

describe('listNames', () => {
  it('returns active staff id+name+role', async () => {
    const rid = new mongoose.Types.ObjectId();
    await Staff.create({ restaurantId: rid, name: 'Ramesh', role: 'kitchen', isActive: true });
    await Staff.create({ restaurantId: rid, name: 'Gone', role: 'cashier', isActive: false });
    const res = mockRes();
    await listNames({ params: { restaurantId: String(rid) }, user: { restaurantId: String(rid) } }, res, (e) => { if (e) throw e; });
    assert.equal(res.body.length, 1);
    assert.equal(res.body[0].name, 'Ramesh');
  });
});
```

(Confirm `Staff` model has `name`, `role`, `isActive` — adjust the query in Step 3 if the active flag differs, e.g. `active` or a `status` enum.)

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/staffNames.test.js`
Expected: FAIL (`listNames` not a function).

- [ ] **Step 3: Implement `listNames`**

In `server/src/controllers/staff.controller.js` add (mirror the existing `list` handler's restaurant scoping):

```js
export async function listNames(req, res, next) {
  try {
    const restaurantId = req.params.restaurantId || req.user?.restaurantId;
    const staff = await Staff.find({ restaurantId, isActive: { $ne: false } }).select('name role').sort({ name: 1 }).lean();
    res.json(staff.map((s) => ({ _id: s._id, name: s.name, role: s.role })));
  } catch (err) { next(err); }
}
```

(If the controller imports `Staff` as `import Staff from '../models/Staff.js'` already, reuse it; else add the import.)

- [ ] **Step 4: Wire the route**

In `server/src/routes/staff.routes.js`, add `requireTableMapOrBilling` to the auth import and add the route before `/:restaurantId/staff` param-ish routes:

```js
router.get('/:restaurantId/staff/names', requireTableMapOrBilling, requireActivePlan, staffController.listNames);
```

(Add `requireTableMapOrBilling` to the existing `import { ... } from '../middleware/auth.middleware.js';` line.)

- [ ] **Step 5: Client API helper**

In `client/src/api/staff.js` add:

```js
export const listStaffNames = (rid) => axios.get(`/restaurants/${rid}/staff/names`);
```

(Match the file's existing axios import + export style.)

- [ ] **Step 6: Run test + build**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/staffNames.test.js`
Expected: PASS.
Run: `cd client && nvm use 22 && npm run build 2>&1 | tail -2`
Expected: `files generated`.

- [ ] **Step 7: Commit**

```bash
git add server/src/routes/staff.routes.js server/src/controllers/staff.controller.js client/src/api/staff.js server/src/controllers/staffNames.test.js
git commit -m "feat(bogus-punch): staff-names endpoint for the Fast POS picker"
```

---

### Task 7: Fast POS "Bogus punch" button + reason/staff sheet

**Files:**
- Create: `client/src/pages/owner/spotmap/BogusPunchSheet.jsx`
- Modify: `client/src/pages/owner/spotmap/OrderScreen.jsx`
- Modify: `client/src/api/orders.js`

**Interfaces:**
- Consumes: `listStaffNames` (Task 6); the existing punch path (`punchWithPayload`) in OrderScreen; `createManualOrder` API.
- Produces: a **Bogus punch** button on the order screen that opens `BogusPunchSheet`; on confirm it punches with `internal: { isInternal:true, reason, staffId, staffName }` and total forced to 0 server-side.

- [ ] **Step 1: Ensure the punch API forwards an `internal` payload**

In `client/src/api/orders.js`, the manual-order helper builds the POST body. Add `internal` passthrough — find the `axios.post('.../orders/manual', { ... })` body and add:

```js
      ...(payload.internal ? { internal: payload.internal } : {}),
```

(Use the actual variable name the helper receives; if it spreads a single `body` object, ensure `internal` is included in what OrderScreen passes.)

- [ ] **Step 2: Build `BogusPunchSheet`**

```jsx
// client/src/pages/owner/spotmap/BogusPunchSheet.jsx
import { useState, useEffect } from 'react';
import Button from '../../../components/ui/Button.jsx';
import { listStaffNames } from '../../../api/staff.js';

const REASONS = [
  { k: 'staff_meal', label: 'Staff meal' },
  { k: 'complimentary', label: 'Complimentary' },
  { k: 'tasting', label: 'Tasting / Testing' },
  { k: 'owner', label: 'Owner / Personal' },
  { k: 'remake', label: 'Remake / Wastage' },
];

export default function BogusPunchSheet({ rid, onCancel, onConfirm }) {
  const [reason, setReason] = useState('');
  const [staff, setStaff] = useState([]);
  const [staffId, setStaffId] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!rid) return;
    listStaffNames(rid).then(({ data }) => setStaff(Array.isArray(data) ? data : [])).catch(() => setStaff([]));
  }, [rid]);

  const confirm = () => {
    if (!reason) { setError('Pick a reason'); return; }
    if (!staffId) { setError('Pick a staff member'); return; }
    const s = staff.find((x) => String(x._id) === staffId);
    onConfirm({ isInternal: true, reason, staffId, staffName: s?.name || '' });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/50" onClick={onCancel} aria-hidden />
      <div className="relative z-10 w-full max-w-md rounded-t-2xl bg-white p-4 shadow-xl sm:rounded-2xl">
        <h3 className="mb-1 text-base font-bold">Bogus punch (not a sale)</h3>
        <p className="mb-3 text-xs text-gray-500">Goes to the kitchen &amp; deducts stock, but is kept out of sales.</p>
        {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
        <div className="flex flex-wrap gap-2">
          {REASONS.map((r) => (
            <button key={r.k} type="button" onClick={() => setReason(r.k)}
              className={`rounded-full px-3 py-1.5 text-sm ${reason === r.k ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-700'}`}>{r.label}</button>
          ))}
        </div>
        <label className="mt-3 block text-sm font-medium text-gray-700">Staff member
          <select value={staffId} onChange={(e) => setStaffId(e.target.value)} className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm">
            <option value="">Select…</option>
            {staff.map((s) => <option key={s._id} value={String(s._id)}>{s.name}{s.role ? ` · ${s.role}` : ''}</option>)}
          </select>
        </label>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={onCancel}>Cancel</Button>
          <Button onClick={confirm}>Punch (free)</Button>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Wire the button into OrderScreen**

In `client/src/pages/owner/spotmap/OrderScreen.jsx`:
1. Add import: `import BogusPunchSheet from './BogusPunchSheet.jsx';`
2. Add state near the other `useState`s: `const [bogusOpen, setBogusOpen] = useState(false);`
3. Add a secondary button beside the main punch action (near the existing punch/settle buttons), shown only when the cart has items:
   `<Button variant="secondary" onClick={() => setBogusOpen(true)}>Bogus punch</Button>`
4. Render the sheet at the end of the component's JSX:

```jsx
      {bogusOpen && (
        <BogusPunchSheet
          rid={restaurantId}
          onCancel={() => setBogusOpen(false)}
          onConfirm={(internal) => { setBogusOpen(false); punchWithPayload({ internal }); }}
        />
      )}
```

5. In `punchWithPayload({ ... })`, thread `internal` into the POST body it builds — add `internal` to the payload object passed to the orders API (alongside `items`, `paymentFields`, etc.). The server forces `total: 0` and ignores payment for internal punches, so no other client change is needed.

- [ ] **Step 4: Verify build**

Run: `cd client && nvm use 22 && npm run build 2>&1 | tail -2`
Expected: `files generated`, no errors referencing the new files.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/spotmap/BogusPunchSheet.jsx client/src/pages/owner/spotmap/OrderScreen.jsx client/src/api/orders.js
git commit -m "feat(bogus-punch): Fast POS Bogus-punch button + reason/staff sheet"
```

---

### Task 8: Internal / given-away block in the Daily Report

**Files:**
- Modify: `client/src/pages/owner/cash-register/DailyReport.jsx`

**Interfaces:**
- Consumes: `report.internal` from `getDailyReport` (Task 5) = `{ total:{count,cost,menu}, byReason:[{reason,count,cost,menu}], byStaff:[{staffName,count,cost,menu}] }`.
- Produces: an "Internal / given away" section in the report HTML (on-screen + print).

- [ ] **Step 1: Add the section to the report HTML builder**

In `DailyReport.jsx`, inside `reportHtml(r)`, after the Personal Use table block (before the closing of the left column, or as its own full-width block), add — using the existing `row`, `money`, and `esc` helpers:

```js
  const REASON_LABELS = { staff_meal: 'Staff meal', complimentary: 'Complimentary', tasting: 'Tasting', owner: 'Owner', remake: 'Remake' };
  const inc = r.internal || { total: { count: 0, cost: 0, menu: 0 }, byReason: [], byStaff: [] };
  const internalBlock = inc.total.count === 0 ? '' : `
    <table>
      <thead><tr><th colspan="2">Internal / given away (not sales)</th></tr></thead>
      <tbody>
        ${inc.byReason.map((x) => row(`${esc(REASON_LABELS[x.reason] || x.reason)} <span class="q">×${x.count}</span>`, `${money(x.menu)} <span class="q">(cost ${money(x.cost)})</span>`)).join('')}
        ${row('<b>Total given away</b>', `<b>${money(inc.total.menu)}</b> <span class="q">(cost ${money(inc.total.cost)})</span>`, 'tot')}
      </tbody>
    </table>
    <table>
      <thead><tr><th colspan="2">By staff</th></tr></thead>
      <tbody>
        ${inc.byStaff.map((s) => row(`${esc(s.staffName)} <span class="q">×${s.count}</span>`, `${money(s.menu)} <span class="q">(cost ${money(s.cost)})</span>`)).join('') || '<tr><td colspan="2" class="empty">None</td></tr>'}
      </tbody>
    </table>`;
```

Then insert `${internalBlock}` into the returned template — put it in the left column after the Personal Use table.

- [ ] **Step 2: Verify build + a quick render**

Run: `cd client && nvm use 22 && npm run build 2>&1 | tail -2`
Expected: `files generated`.

- [ ] **Step 3: Commit**

```bash
git add client/src/pages/owner/cash-register/DailyReport.jsx
git commit -m "feat(bogus-punch): internal/given-away block in the daily report"
```

---

### Task 9: Full-suite regression + manual smoke

**Files:** none (verification).

- [ ] **Step 1: Server — run all touched + new suites**

Run:
```bash
cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test \
  src/models/orderInternal.test.js src/utils/internalPunch.test.js \
  src/controllers/internalPunch.controller.test.js src/controllers/internalExclusion.test.js \
  src/controllers/internalReport.test.js src/controllers/staffNames.test.js \
  src/controllers/currentShift.test.js src/controllers/dailyReport.test.js \
  src/controllers/todayReport.controller.test.js 2>&1 | tail -6
```
Expected: all `pass`, `fail 0`.

- [ ] **Step 2: Client — build + cash-register suite**

Run: `cd client && nvm use 22 && npx vitest run src/pages/owner/cash-register 2>&1 | tail -4 && npm run build 2>&1 | tail -2`
Expected: tests pass; `files generated`.

- [ ] **Step 3: Manual smoke (dev servers, a demo outlet)**

- Fast POS → build an order → **Bogus punch** → pick "Staff meal" + a staff member → Punch → order appears in kitchen (KOT), stock drops, **sales/AOV unchanged**, no settle needed.
- Cash Register + Today's Report → the internal punch is **not** in sales.
- Daily Report → **Internal / given away** shows the punch by reason and staff (menu + cost).

- [ ] **Step 4: Commit (if any smoke fixes)**

```bash
git add -A && git commit -m "test(bogus-punch): full-suite regression green"
```

---

## Self-Review Notes (author)

- **Spec coverage:** §2 model → T1; cost/menu snapshot → T2; punch (total 0, reason/staff required) → T3; sales exclusion (today-report + cash register) → T4; internal report by reason+staff → T5; Fast POS "Bogus punch" flow + staff picker → T6/T7; report UI → T8; §7 testing across T1–T9.
- **Type consistency:** `internal` shape (isInternal/reason/staffId/staffName/costValue/menuValue) identical across T1/T3/T5; `report.internal` shape (`total{count,cost,menu}`, `byReason`, `byStaff`) matches T5↔T8; `computeInternalValues → {menuValue,costValue}` matches T2↔T3.
- **Known adaptation points (flagged in-task):** T3 Step 5 (spread vs `finalTotalResolved` for total-0), T6 Staff active-flag field name — implementer confirms against the real models.
