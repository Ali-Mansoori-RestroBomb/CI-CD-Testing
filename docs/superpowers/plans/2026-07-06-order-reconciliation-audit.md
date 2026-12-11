# Order Reconciliation + Audit Log Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let owner/manager reconcile an order (add/remove/void items, change qty, adjust discount/charges) on the Orders page, with every order change written to a durable per-order audit log shown as a History timeline.

**Architecture:** A diff-based `reconcileOrder` domain service applies edits through the existing stock path and recomputes totals via `computeSessionBill`. A small `orderAudit` service records one entry per change and is also called from existing mutations (settle/void/cancel/assign/status). The client adds an owner/manager-only reconcile panel + a History view to `OrderDetailDrawer`.

**Tech Stack:** Node/Express (ESM), Mongoose, `node:test` + `mongodb-memory-server` + `supertest`; React + Vite (owner dashboard).

## Global Constraints

- ESM only; server is `"type": "module"`.
- Server tests on this Mac require `MONGOMS_ARCH=arm64`.
- Client can't `vite build` on this Mac — verify JSX with esbuild `transformSync`.
- Real inline SVG icons only, never emoji.
- **Stock rule:** any `currentStock` change goes through `deductRecipeStock`/`restoreRecipeStock` (already imported in `order.controller.js:37`). Never touch stock directly.
- `req.user` = `{ id, email, role, restaurantId }` — there is **no `name`**; audit `performedBy.name` uses `req.user.email` (fallback `'Staff'`).
- Recompute totals with `computeSessionBill(sessionProxy, [order.toObject()], gstRate)` where `sessionProxy = order.manualDiscount ? { manualDiscount: order.manualDiscount } : {}` and `gstRate = restaurant.settings.gstRatePercent` (mirrors `voidOrderItem` at `order.controller.js:3116-3124`). It returns `{ rawSubtotal, grandTotal }`; set `order.subtotal = rawSubtotal`, `order.total = grandTotal`.
- Item removal is a **soft void** (`item.billAdjustment.voided = true`) — mirrors `voidOrderItem`; never `$pull` the subdoc.
- Reconcile is **owner/manager only**; paid-order total changes are **flagged** (delta in response + audit), `payment.status` is NOT mutated. Cancelled orders are locked (409).
- Audit action enum: `['reconcile','settle','void_item','cancel','assign_rider','status_change']`.

---

### Task 1: `OrderAudit` model + `orderAudit` service

**Files:**
- Create: `server/src/models/OrderAudit.js`
- Create: `server/src/services/orderAudit.service.js`
- Test: `server/src/services/orderAudit.service.test.js`

**Interfaces:**
- Produces:
  - `OrderAudit` model — doc shape `{ restaurantId, orderId, orderNumber, action, performedBy:{id,name,role}, changes:[{field,from,to}], note, createdAt }`.
  - `recordOrderAudit({ req, order, action, changes = [], note = '' }) : Promise<void>` — best-effort (never throws).
  - `diffFields(before, after, fields) : [{field, from, to}]` — only changed fields.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/orderAudit.service.test.js`:

```javascript
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('orderAudit.service', () => {
  let mongod, OrderAudit, svc;
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    OrderAudit = (await import('../models/OrderAudit.js')).default;
    svc = await import('./orderAudit.service.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => { await OrderAudit.deleteMany({}); });

  test('recordOrderAudit writes an entry with performedBy from req.user', async () => {
    const rid = new mongoose.Types.ObjectId();
    const req = { user: { id: new mongoose.Types.ObjectId().toString(), email: 'mgr@x.com', role: 'manager', restaurantId: rid.toString() } };
    const order = { _id: new mongoose.Types.ObjectId(), restaurantId: rid, orderNumber: 'ORD-0001' };
    await svc.recordOrderAudit({ req, order, action: 'reconcile', changes: [{ field: 'total', from: 100, to: 150 }], note: 'added chai' });
    const rows = await OrderAudit.find({ orderId: order._id }).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].action, 'reconcile');
    assert.equal(rows[0].performedBy.name, 'mgr@x.com');
    assert.equal(rows[0].performedBy.role, 'manager');
    assert.equal(rows[0].changes[0].to, 150);
    assert.equal(rows[0].note, 'added chai');
  });

  test('recordOrderAudit never throws on bad input (best-effort)', async () => {
    await svc.recordOrderAudit({ req: {}, order: null, action: 'settle' }); // must not throw
    assert.ok(true);
  });

  test('diffFields returns only changed fields', () => {
    const out = svc.diffFields({ a: 1, b: 2 }, { a: 1, b: 9 }, ['a', 'b']);
    assert.deepEqual(out, [{ field: 'b', from: 2, to: 9 }]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/orderAudit.service.test.js`
Expected: FAIL — modules not found.

- [ ] **Step 3: Create the model**

`server/src/models/OrderAudit.js`:

```javascript
import mongoose from 'mongoose';
const { Schema } = mongoose;

const OrderAuditSchema = new Schema({
  restaurantId: { type: Schema.Types.ObjectId, required: true, index: true },
  orderId: { type: Schema.Types.ObjectId, required: true },
  orderNumber: { type: String, default: '' },
  action: {
    type: String,
    enum: ['reconcile', 'settle', 'void_item', 'cancel', 'assign_rider', 'status_change'],
    required: true,
  },
  performedBy: {
    id: { type: Schema.Types.ObjectId, default: null },
    name: { type: String, default: 'Staff' },
    role: { type: String, default: '' },
  },
  changes: [{ field: String, from: Schema.Types.Mixed, to: Schema.Types.Mixed, _id: false }],
  note: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now },
});
OrderAuditSchema.index({ orderId: 1, createdAt: -1 });
OrderAuditSchema.index({ restaurantId: 1, createdAt: -1 });

export default mongoose.model('OrderAudit', OrderAuditSchema);
```

- [ ] **Step 4: Create the service**

`server/src/services/orderAudit.service.js`:

```javascript
import OrderAudit from '../models/OrderAudit.js';

/** Return only the fields that changed, as [{field, from, to}]. */
export function diffFields(before = {}, after = {}, fields = []) {
  const out = [];
  for (const f of fields) {
    const a = before?.[f];
    const b = after?.[f];
    if (JSON.stringify(a) !== JSON.stringify(b)) out.push({ field: f, from: a ?? null, to: b ?? null });
  }
  return out;
}

/** Best-effort audit write — must never throw or block the underlying mutation. */
export async function recordOrderAudit({ req, order, action, changes = [], note = '' }) {
  try {
    if (!order?._id) return;
    const u = req?.user || {};
    await OrderAudit.create({
      restaurantId: order.restaurantId,
      orderId: order._id,
      orderNumber: order.orderNumber || '',
      action,
      performedBy: { id: u.id || null, name: u.email || 'Staff', role: u.role || '' },
      changes,
      note,
    });
  } catch (err) {
    console.warn('[orderAudit] write failed (non-fatal):', err?.message);
  }
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/orderAudit.service.test.js`
Expected: PASS (3/3).

- [ ] **Step 6: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync
git add server/src/models/OrderAudit.js server/src/services/orderAudit.service.js server/src/services/orderAudit.service.test.js
git commit -m "feat(orders): OrderAudit model + best-effort audit service"
```

---

### Task 2: `orderReconcile` domain service

**Files:**
- Create: `server/src/services/orderReconcile.service.js`
- Test: `server/src/services/orderReconcile.service.test.js`

**Interfaces:**
- Consumes: `deductRecipeStock`, `restoreRecipeStock` (`../services/inventory.service.js`), `computeSessionBill` (`../services/sessionBill.service.js`), `MenuItem` model.
- Produces: `reconcileOrder(order, restaurant, payload) : Promise<{ order, delta, addedItems, changes }>`.
  - `payload = { items: [{ _id?, menuItemId, quantity, variantKey? }], manualDiscount?, charges?, note? }`.
  - Throws `Object.assign(new Error(msg), { status })` for 409/400/404.
  - `order` is a Mongoose doc (mutated + saved by the caller); `delta` = newTotal − paidAmount when paid, else 0; `addedItems` = the new line subdocs (for optional KOT); `changes` = audit diff array.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/orderReconcile.service.test.js`:

```javascript
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('orderReconcile.service', () => {
  let mongod, Restaurant, MenuItem, Order, Ingredient, svc;
  let restaurant, chai, samosa;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    svc = await import('./orderReconcile.service.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), MenuItem.deleteMany({}), Order.deleteMany({})]);
    restaurant = await Restaurant.create({
      name: 'Recon Cafe', slug: 'recon-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true }, settings: { gstRatePercent: 0 },
    });
    chai = await MenuItem.create({ restaurantId: restaurant._id, name: 'Chai', price: 50, category: 'Bev', isAvailable: true });
    samosa = await MenuItem.create({ restaurantId: restaurant._id, name: 'Samosa', price: 20, category: 'Snack', isAvailable: true });
  });

  async function seedOrder({ paid = false } = {}) {
    return Order.create({
      restaurantId: restaurant._id, orderType: 'counter', tableType: 'counter', status: 'served',
      orderNumber: 'ORD-0001',
      items: [{ menuItemId: chai._id, name: 'Chai', price: 50, quantity: 2 }],
      subtotal: 100, total: 100, charges: [],
      ...(paid ? { payment: { status: 'paid', amount: 100, method: 'cash' } } : {}),
    });
  }

  test('add item: subtotal/total up, addedItems returned, changes recorded', async () => {
    const order = await seedOrder();
    const res = await svc.reconcileOrder(order, restaurant, {
      items: [
        { _id: order.items[0]._id.toString(), menuItemId: chai._id.toString(), quantity: 2 },
        { menuItemId: samosa._id.toString(), quantity: 3 },
      ],
    });
    await res.order.save();
    const saved = await Order.findById(order._id).lean();
    assert.equal(saved.total, 160, '100 + 3×20');
    assert.ok(saved.items.some((i) => i.name === 'Samosa' && i.quantity === 3));
    assert.equal(res.addedItems.length, 1);
    assert.ok(res.changes.some((c) => c.field === 'total' && c.to === 160));
  });

  test('reduce qty: total down (soft state), remove voids the line', async () => {
    const order = await seedOrder();
    // change chai qty 2 -> 1
    const r1 = await svc.reconcileOrder(order, restaurant, {
      items: [{ _id: order.items[0]._id.toString(), menuItemId: chai._id.toString(), quantity: 1 }],
    });
    await r1.order.save();
    let saved = await Order.findById(order._id).lean();
    assert.equal(saved.total, 50, '1×50');

    // remove chai entirely (omit it) -> voided line, total 0
    const order2 = await Order.findById(order._id);
    const r2 = await svc.reconcileOrder(order2, restaurant, { items: [] });
    await r2.order.save();
    saved = await Order.findById(order._id).lean();
    assert.equal(saved.total, 0);
    assert.equal(saved.items[0].billAdjustment?.voided, true);
  });

  test('manual discount recomputes total', async () => {
    const order = await seedOrder();
    const res = await svc.reconcileOrder(order, restaurant, {
      items: [{ _id: order.items[0]._id.toString(), menuItemId: chai._id.toString(), quantity: 2 }],
      manualDiscount: { amount: 30, reason: 'complimentary' },
    });
    await res.order.save();
    const saved = await Order.findById(order._id).lean();
    assert.equal(saved.total, 70, '100 - 30');
  });

  test('paid order: raising total returns a positive delta, payment stays paid', async () => {
    const order = await seedOrder({ paid: true });
    const res = await svc.reconcileOrder(order, restaurant, {
      items: [
        { _id: order.items[0]._id.toString(), menuItemId: chai._id.toString(), quantity: 2 },
        { menuItemId: samosa._id.toString(), quantity: 1 },
      ],
    });
    await res.order.save();
    assert.equal(res.delta, 20, 'newTotal 120 - paid 100');
    const saved = await Order.findById(order._id).lean();
    assert.equal(saved.payment.status, 'paid', 'payment status unchanged');
  });

  test('cancelled order throws 409', async () => {
    const order = await seedOrder();
    order.status = 'cancelled'; await order.save();
    await assert.rejects(() => svc.reconcileOrder(order, restaurant, { items: [] }), (e) => e.status === 409);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/orderReconcile.service.test.js`
Expected: FAIL — `reconcileOrder` not defined.

- [ ] **Step 3: Implement the service**

`server/src/services/orderReconcile.service.js`:

```javascript
import MenuItem from '../models/MenuItem.js';
import { deductRecipeStock, restoreRecipeStock } from './inventory.service.js';
import { computeSessionBill } from './sessionBill.service.js';
import { diffFields } from './orderAudit.service.js';

const err = (status, message) => Object.assign(new Error(message), { status });

/** Resolve an added line's price/name from the menu (never trust a client price). */
async function resolveLine(restaurantId, line) {
  const mi = await MenuItem.findOne({ _id: line.menuItemId, restaurantId }).lean();
  if (!mi) throw err(400, 'Menu item not found for added line');
  let price = Number(mi.price) || 0;
  if (line.variantKey && Array.isArray(mi.priceVariants)) {
    const v = mi.priceVariants.find((pv) => pv.key === line.variantKey || pv.label === line.variantKey);
    if (v && v.price != null) price = Number(v.price);
  }
  return {
    menuItemId: mi._id, name: mi.name, price,
    quantity: Math.max(1, Number(line.quantity) || 1),
    ...(line.variantKey ? { variantKey: line.variantKey } : {}),
  };
}

/**
 * Diff payload.items against order.items, apply stock + edits, recompute totals.
 * Returns { order, delta, addedItems, changes }. Caller saves the order.
 */
export async function reconcileOrder(order, restaurant, payload) {
  if (order.status === 'cancelled') throw err(409, "Cancelled orders can't be edited");
  const restaurantId = order.restaurantId;
  const before = { subtotal: order.subtotal, total: order.total };
  const desired = Array.isArray(payload.items) ? payload.items : [];
  const desiredById = new Map(desired.filter((l) => l._id).map((l) => [String(l._id), l]));
  const addedItems = [];

  // 1. Existing lines: qty change or removal (soft void).
  for (const item of order.items) {
    if (item.billAdjustment?.voided) continue;
    const want = desiredById.get(String(item._id));
    if (!want) {
      // removed → void + restore full qty
      item.billAdjustment = { ...(item.billAdjustment || {}), voided: true, reason: 'reconcile_remove', originalQty: item.quantity, originalPrice: item.price };
      try { await restoreRecipeStock([{ menuItemId: item.menuItemId, quantity: item.quantity }], restaurantId, { orderId: order._id, referenceType: 'reconcile' }); }
      catch (e) { console.warn('[reconcile] restore failed (non-fatal):', e?.message); }
      continue;
    }
    const newQty = Math.max(1, Number(want.quantity) || item.quantity);
    if (newQty > item.quantity) {
      await deductRecipeStock([{ menuItemId: item.menuItemId, quantity: newQty - item.quantity }], restaurantId, { orderId: order._id, referenceType: 'reconcile' });
    } else if (newQty < item.quantity) {
      try { await restoreRecipeStock([{ menuItemId: item.menuItemId, quantity: item.quantity - newQty }], restaurantId, { orderId: order._id, referenceType: 'reconcile' }); }
      catch (e) { console.warn('[reconcile] restore failed (non-fatal):', e?.message); }
    }
    item.quantity = newQty;
  }

  // 2. Added lines (no _id).
  for (const line of desired.filter((l) => !l._id)) {
    const resolved = await resolveLine(restaurantId, line);
    await deductRecipeStock([{ menuItemId: resolved.menuItemId, quantity: resolved.quantity }], restaurantId, { orderId: order._id, referenceType: 'reconcile' });
    order.items.push(resolved);
    addedItems.push(order.items[order.items.length - 1]);
  }

  // 3. Adjustments.
  if (payload.manualDiscount !== undefined) order.manualDiscount = payload.manualDiscount || undefined;
  if (Array.isArray(payload.charges)) {
    order.charges = payload.charges
      .filter((c) => c && typeof c.name === 'string' && c.name.trim() && Number(c.amount) > 0)
      .map((c) => ({ name: c.name.trim(), amount: Number(c.amount), source: 'adhoc' }));
  }

  // 4. Recompute (mirror voidOrderItem).
  const gstRate = restaurant?.settings?.gstRatePercent;
  const sessionProxy = order.manualDiscount ? { manualDiscount: order.manualDiscount } : {};
  const bill = computeSessionBill(sessionProxy, [order.toObject()], gstRate);
  order.subtotal = bill.rawSubtotal;
  order.total = bill.grandTotal;
  order.markModified('items');

  // 5. Paid delta (flag only).
  const paidAmount = order.payment?.status === 'paid' ? (order.payment.amount ?? before.total) : null;
  const delta = paidAmount != null ? Math.round((order.total - paidAmount) * 100) / 100 : 0;

  const changes = diffFields(before, { subtotal: order.subtotal, total: order.total }, ['subtotal', 'total']);
  if (addedItems.length) changes.push({ field: 'added', from: null, to: addedItems.map((i) => `${i.name}×${i.quantity}`).join(', ') });

  return { order, delta, addedItems, changes };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/orderReconcile.service.test.js`
Expected: PASS (5/5). If `computeSessionBill` needs the restaurant's `gstRatePercent` as a number, the seed sets `0`; totals stay integer.

- [ ] **Step 5: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync
git add server/src/services/orderReconcile.service.js server/src/services/orderReconcile.service.test.js
git commit -m "feat(orders): orderReconcile domain service (diff items, stock, recompute, paid delta)"
```

---

### Task 3: Reconcile controller + route + audit read endpoint

**Files:**
- Modify: `server/src/controllers/order.controller.js` (add `reconcileOrderController`, `getOrderAudit`; imports)
- Modify: `server/src/routes/order.routes.js` (mount both, `requireOwnerOrManager`)
- Test: `server/src/controllers/reconcileOrder.test.js`

**Interfaces:**
- Consumes: `reconcileOrder` (Task 2), `recordOrderAudit` (Task 1), `printOrderKOT` (`order.controller.js:26`), `OrderAudit` model.
- Produces:
  - `POST /restaurants/:restaurantId/orders/:orderId/reconcile` → `{ order, delta }`.
  - `GET /restaurants/:restaurantId/orders/:orderId/audit` → `OrderAudit[]` newest-first.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/reconcileOrder.test.js`:

```javascript
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('reconcileOrderController + getOrderAudit', () => {
  let mongod, app, Restaurant, MenuItem, Order, OrderAudit, chai, samosa;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    OrderAudit = (await import('../models/OrderAudit.js')).default;
    await Order.init();
    const { reconcileOrderController, getOrderAudit } = await import('./order.controller.js');
    app = express();
    app.use(express.json());
    const asRole = (role) => (req, _res, next) => { req.user = { id: new mongoose.Types.ObjectId().toString(), email: `${role}@x.com`, role, restaurantId: req.params.restaurantId }; req.app.set('io', null); next(); };
    app.post('/o/:restaurantId/orders/:orderId/reconcile', asRole('manager'), reconcileOrderController);
    app.get('/o/:restaurantId/orders/:orderId/audit', asRole('owner'), getOrderAudit);
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({});
  });

  async function seed() {
    const r = await Restaurant.create({ name: 'C', slug: 'c-' + Date.now() + Math.random().toString(36).slice(2,5), owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, plan: { tier: 'growth', isActive: true }, settings: { gstRatePercent: 0 } });
    chai = await MenuItem.create({ restaurantId: r._id, name: 'Chai', price: 50, category: 'B', isAvailable: true });
    samosa = await MenuItem.create({ restaurantId: r._id, name: 'Samosa', price: 20, category: 'S', isAvailable: true });
    const o = await Order.create({ restaurantId: r._id, orderType: 'counter', tableType: 'counter', status: 'served', orderNumber: 'ORD-0001', items: [{ menuItemId: chai._id, name: 'Chai', price: 50, quantity: 2 }], subtotal: 100, total: 100, charges: [] });
    return { r, o };
  }

  test('reconcile add item → 200, total up, audit written, GET audit returns it', async () => {
    const { default: supertest } = await import('supertest');
    const { r, o } = await seed();
    const res = await supertest(app).post(`/o/${r._id}/orders/${o._id}/reconcile`).send({
      items: [{ _id: o.items[0]._id.toString(), menuItemId: chai._id.toString(), quantity: 2 }, { menuItemId: samosa._id.toString(), quantity: 3 }],
      note: 'guest added samosas',
    });
    assert.equal(res.status, 200, `${res.status}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.order.total, 160);

    const audits = await OrderAudit.find({ orderId: o._id }).lean();
    assert.equal(audits.length, 1);
    assert.equal(audits[0].action, 'reconcile');
    assert.equal(audits[0].note, 'guest added samosas');

    const getRes = await supertest(app).get(`/o/${r._id}/orders/${o._id}/audit`);
    assert.equal(getRes.status, 200);
    assert.equal(getRes.body.length, 1);
  });

  test('reconcile a cancelled order → 409', async () => {
    const { default: supertest } = await import('supertest');
    const { r, o } = await seed();
    o.status = 'cancelled'; await o.save();
    const res = await supertest(app).post(`/o/${r._id}/orders/${o._id}/reconcile`).send({ items: [] });
    assert.equal(res.status, 409);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/reconcileOrder.test.js`
Expected: FAIL — `reconcileOrderController` not exported.

- [ ] **Step 3: Add controllers**

In `server/src/controllers/order.controller.js`, add imports near the other service imports (top of file):

```javascript
import { reconcileOrder } from '../services/orderReconcile.service.js';
import { recordOrderAudit } from '../services/orderAudit.service.js';
import OrderAudit from '../models/OrderAudit.js';
```

Add these two exported controllers (place them next to `voidOrderItem`, ~line 3140):

```javascript
/** POST /restaurants/:restaurantId/orders/:orderId/reconcile — owner/manager only. */
export async function reconcileOrderController(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const order = await Order.findOne({ _id: req.params.orderId, restaurantId });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    const restaurant = await Restaurant.findById(restaurantId).select('settings').lean();

    let result;
    try {
      result = await reconcileOrder(order, restaurant, req.body || {});
    } catch (e) {
      if (e.status) return res.status(e.status).json({ error: e.message });
      throw e;
    }
    await result.order.save();

    if (req.body?.sendKot && result.addedItems.length) {
      try {
        const full = await Restaurant.findById(restaurantId).lean();
        await printOrderKOT(result.order, full, { triggeredBy: 'reconcile', onlyItems: result.addedItems.map((i) => i._id) });
      } catch (e) { console.warn('[reconcile] KOT failed (non-fatal):', e?.message); }
    }

    await recordOrderAudit({ req, order: result.order, action: 'reconcile', changes: result.changes, note: req.body?.note || '' });

    const io = req.app.get('io');
    if (io) io.to(`restaurant:${restaurantId}`).emit('order:updated', result.order.toObject());

    return res.status(200).json({ order: result.order, delta: result.delta });
  } catch (err) { next(err); }
}

/** GET /restaurants/:restaurantId/orders/:orderId/audit — owner/manager only. */
export async function getOrderAudit(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const rows = await OrderAudit.find({ restaurantId, orderId: req.params.orderId }).sort({ createdAt: -1 }).lean();
    return res.json(rows);
  } catch (err) { next(err); }
}
```

(Note: `printOrderKOT`'s `onlyItems` option — if the current signature ignores unknown opts, added items still print in the full KOT; that is acceptable for v1. Do not change `kot.service.js` in this task.)

- [ ] **Step 4: Mount the routes**

In `server/src/routes/order.routes.js`, add near the other `/:orderId` POST routes (after the `assign-rider` route ~line 103). First ensure the controller import list includes the new names, then:

```javascript
router.post(
  '/:restaurantId/orders/:orderId/reconcile',
  requireOwnerOrManager,
  requireActivePlan,
  orderController.reconcileOrderController,
);
router.get(
  '/:restaurantId/orders/:orderId/audit',
  requireOwnerOrManager,
  requireActivePlan,
  orderController.getOrderAudit,
);
```

(`requireOwnerOrManager` and `requireActivePlan` are already imported in this routes file — confirm with `grep -n "requireOwnerOrManager\|requireActivePlan" server/src/routes/order.routes.js`; if missing, add to the existing middleware import.)

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/reconcileOrder.test.js`
Expected: PASS (2/2).

- [ ] **Step 6: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync
git add server/src/controllers/order.controller.js server/src/routes/order.routes.js server/src/controllers/reconcileOrder.test.js
git commit -m "feat(orders): reconcile endpoint + order audit read (owner/manager)"
```

---

### Task 4: Instrument existing mutations for the audit timeline

**Files:**
- Modify: `server/src/controllers/order.controller.js` (`settleCounterOrder`, `cancelOrder`, `assignRider`, `updateOrderStatus`, `voidOrderItem`)
- Test: `server/src/controllers/orderAuditInstrumentation.test.js`

**Interfaces:**
- Consumes: `recordOrderAudit` (already imported in Task 3).
- Produces: an `OrderAudit` row from each mutation.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/orderAuditInstrumentation.test.js`:

```javascript
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('audit rows written by existing mutations', () => {
  let mongod, app, Restaurant, MenuItem, Order, Rider, OrderAudit;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    Rider = (await import('../models/Rider.js')).default;
    OrderAudit = (await import('../models/OrderAudit.js')).default;
    await Order.init();
    const c = await import('./order.controller.js');
    app = express();
    app.use(express.json());
    const owner = (req, _res, next) => { req.user = { id: new mongoose.Types.ObjectId().toString(), email: 'owner@x.com', role: 'owner', restaurantId: req.params.restaurantId }; req.app.set('io', null); next(); };
    app.post('/o/:restaurantId/orders/:orderId/settle', owner, c.settleCounterOrder);
    app.patch('/o/:restaurantId/orders/:orderId/status', owner, c.updateOrderStatus);
    app.patch('/o/:restaurantId/orders/:orderId/assign-rider', owner, c.assignRider);
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => { for (const cc of Object.values(mongoose.connection.collections)) await cc.deleteMany({}); });

  async function seedR() {
    return Restaurant.create({ name: 'C', slug: 'c-' + Date.now() + Math.random().toString(36).slice(2,5), owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, plan: { tier: 'growth', isActive: true }, settings: { gstRatePercent: 0, printerType: 'none', deliveryEnabled: true } });
  }

  test('settle writes an audit row', async () => {
    const { default: supertest } = await import('supertest');
    const r = await seedR();
    const o = await Order.create({ restaurantId: r._id, orderType: 'counter', tableType: 'counter', status: 'served', orderNumber: 'ORD-1', items: [{ name: 'Chai', price: 50, quantity: 1 }], subtotal: 50, total: 50, charges: [] });
    const res = await supertest(app).post(`/o/${r._id}/orders/${o._id}/settle`).send({ paymentMethod: 'cash' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await OrderAudit.find({ orderId: o._id, action: 'settle' })).length, 1);
  });

  test('status change writes an audit row', async () => {
    const { default: supertest } = await import('supertest');
    const r = await seedR();
    const o = await Order.create({ restaurantId: r._id, orderType: 'counter', tableType: 'counter', status: 'received', orderNumber: 'ORD-2', items: [{ name: 'Chai', price: 50, quantity: 1 }], subtotal: 50, total: 50, charges: [] });
    const res = await supertest(app).patch(`/o/${r._id}/orders/${o._id}/status`).send({ status: 'preparing' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await OrderAudit.find({ orderId: o._id, action: 'status_change' })).length, 1);
  });

  test('assign rider writes an audit row', async () => {
    const { default: supertest } = await import('supertest');
    const r = await seedR();
    const rider = await Rider.create({ restaurantId: r._id, name: 'Ravi', phone: '9000000000', isActive: true });
    const o = await Order.create({ restaurantId: r._id, orderType: 'delivery', tableType: 'counter', status: 'preparing', orderNumber: 'ORD-3', items: [{ name: 'Chai', price: 50, quantity: 1 }], subtotal: 50, total: 50, charges: [], delivery: { address: 'x', pinCode: '400001' } });
    const res = await supertest(app).patch(`/o/${r._id}/orders/${o._id}/assign-rider`).send({ riderId: rider._id.toString() });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await OrderAudit.find({ orderId: o._id, action: 'assign_rider' })).length, 1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/orderAuditInstrumentation.test.js`
Expected: FAIL — no audit rows written yet.

- [ ] **Step 3: Add audit calls**

In `settleCounterOrder`, right after `await order.save();` (the one that sets `order.payment.status = 'paid'`, ~line 2936):

```javascript
    await recordOrderAudit({ req, order, action: 'settle', changes: [{ field: 'payment.status', from: 'unpaid', to: 'paid' }], note: `${order.paymentMethod || 'paid'} ₹${order.payment.amount ?? order.total}` });
```

In `updateOrderStatus`, capture the previous status before the mutation and audit after save. Find where the new status is applied; add before it `const prevStatus = order.status;` and after the order is saved:

```javascript
    await recordOrderAudit({ req, order, action: 'status_change', changes: [{ field: 'status', from: prevStatus, to: order.status }] });
```

In `assignRider`, after `await order.save();` (~line 2382):

```javascript
    await recordOrderAudit({ req, order, action: 'assign_rider', changes: [{ field: 'delivery.riderName', from: null, to: rider.name }] });
```

In `cancelOrder`, after the order is saved as cancelled:

```javascript
    await recordOrderAudit({ req, order, action: 'cancel', changes: [{ field: 'status', from: 'active', to: 'cancelled' }], note: req.body?.reason || '' });
```

In `voidOrderItem`, after `await order.save();` (~line 3127):

```javascript
    await recordOrderAudit({ req, order, action: 'void_item', changes: [{ field: 'item', from: `${item.name}×${item.billAdjustment?.originalQty ?? item.quantity}`, to: 'voided' }] });
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/orderAuditInstrumentation.test.js`
Expected: PASS (3/3).

- [ ] **Step 5: Regression — existing order-controller suites still pass**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/createManualOrder.charges.test.js src/controllers/settleDeliveryOrder.test.js src/controllers/loyaltyAtSettle.test.js src/controllers/voidOrderItem.test.js`
Expected: all PASS (audit calls are additive/best-effort).

- [ ] **Step 6: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync
git add server/src/controllers/order.controller.js server/src/controllers/orderAuditInstrumentation.test.js
git commit -m "feat(orders): audit rows for settle/void/cancel/assign/status"
```

---

### Task 5: Client — reconcile panel + History in the order drawer

**Files:**
- Modify: `client/src/pages/owner/OrderDetailDrawer.jsx`
- Modify: `client/src/api/orders.js` (or the existing orders API module) — add `reconcileOrder`, `fetchOrderAudit`
- Reference: `client/src/store/authStore.js` for `user.role`

**Interfaces:**
- Consumes (Task 3): `POST …/orders/:id/reconcile { items, manualDiscount?, charges?, sendKot?, note? } → { order, delta }`; `GET …/orders/:id/audit → OrderAudit[]`.
- Produces: owner/manager-only **Edit** panel + **History** view in the drawer.

- [ ] **Step 1: Add the API helpers**

Find the orders API module (`grep -rl "orders" client/src/api | head`). Add:

```javascript
export const reconcileOrder = (restaurantId, orderId, body) =>
  axios.post(`/restaurants/${restaurantId}/orders/${orderId}/reconcile`, body).then((r) => r.data);
export const fetchOrderAudit = (restaurantId, orderId) =>
  axios.get(`/restaurants/${restaurantId}/orders/${orderId}/audit`).then((r) => r.data);
```
(Use the same `axios` instance the module already imports.)

- [ ] **Step 2: Add role gate + view state in `OrderDetailDrawer.jsx`**

Near the top of the component (it already does `const restaurantId = useAuthStore((s) => s.user?.restaurantId);` ~line 339), add:

```javascript
  const role = useAuthStore((s) => s.user?.role);
  const canReconcile = (role === 'owner' || role === 'manager') && order?.status !== 'cancelled';
  const [view, setView] = useState('details'); // 'details' | 'edit' | 'history'
  const [audit, setAudit] = useState(null);
```

- [ ] **Step 3: Add the reconcile edit panel + History view**

Add a small tab strip in the drawer header (only when `canReconcile` for Edit; History always available to owner/manager). Render:
- `view === 'edit'`: a list of current non-voided items with −/＋ qty steppers and a Remove (sets qty→0/void), an add-item search (reuse the menu source already used elsewhere, or a simple `menuItemId` select), a manual-discount amount input, an extra-charge name+amount row, a **"Send added items to kitchen"** checkbox, a note textarea, and **Save**. On Save call `reconcileOrder(...)`; on success, if `data.delta > 0` show `Customer owes ₹{delta}`, if `< 0` show `Refund ₹{-delta}`; refresh the order and switch back to `details`.
- `view === 'history'`: on entering, `fetchOrderAudit(...)` into `audit`; render each row as `⟨action⟩ · ⟨performedBy.name⟩ (⟨role⟩) · ⟨time⟩` with the `changes` (`field: from → to`). Read-only. Use inline SVG icons, never emoji.

Build the items-desired payload from the edited rows: existing lines keep `_id`; a removed line is omitted; added lines carry `{ menuItemId, quantity, variantKey? }` with no `_id`.

(Keep this panel a focused sub-component within the file; if the drawer file grows unwieldy, extract `OrderReconcilePanel.jsx` + `OrderHistoryList.jsx` in the same folder.)

- [ ] **Step 4: esbuild-verify the JSX parses**

Run:
```bash
cd client && node -e 'require("esbuild").transformSync(require("fs").readFileSync("src/pages/owner/OrderDetailDrawer.jsx","utf8"),{loader:"jsx"}); console.log("parses ✓")'
```
Expected: `parses ✓`

- [ ] **Step 5: Manual browser check (dev on :5173)**

- As **owner/manager**: open an order → **Edit** → add a Samosa, change a qty, add a ₹20 charge → Save. Total updates; for a paid order the owes/refund banner shows.
- Open **History** → the reconcile entry + any settle/status rows appear with who/when/what.
- Log in as **cashier** (or a cashier-role token) → the **Edit** button is absent; a direct `POST …/reconcile` returns 403.

- [ ] **Step 6: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync
git add client/src/pages/owner/OrderDetailDrawer.jsx client/src/api/orders.js
git commit -m "feat(orders): owner/manager reconcile panel + order History timeline"
```

---

## Self-Review

**Spec coverage:**
- Edit items + adjustments → Task 2 (`reconcileOrder`) + Task 5 (panel). ✓
- Any non-cancelled order incl. paid; cancelled locked → Task 2 (409) + tests. ✓
- Paid delta flagged, `payment.status` unchanged → Task 2 (delta) + Task 5 (banner). ✓
- KOT default off + `sendKot` toggle → Task 3 (KOT on flag) + Task 5 (checkbox). ✓
- All order changes audited → Task 1 (service) + Task 4 (instrument settle/void/cancel/assign/status) + Task 3 (reconcile). ✓
- History timeline → Task 3 (GET audit) + Task 5 (History view). ✓
- Owner/manager only → Task 3 (`requireOwnerOrManager`) + Task 5 (role gate). ✓
- Stock via mutator; recompute via `computeSessionBill`; soft-void removal → Task 2. ✓
- New model, no migration/env → Task 1. ✓

**Placeholder scan:** none — every server step has runnable code/commands. Task 5's UI steps describe the panel with exact payload shape and API calls (React UI is esbuild+manual-verified, not unit-tested — consistent with repo convention).

**Type consistency:** `reconcileOrder(order, restaurant, payload) → { order, delta, addedItems, changes }` used identically in Task 3. `recordOrderAudit({ req, order, action, changes, note })` signature identical in Tasks 1/3/4. `diffFields` used in Tasks 1/2. Audit `action` values (`reconcile/settle/void_item/cancel/assign_rider/status_change`) match the model enum. Payload `items[]` (`_id?`, `menuItemId`, `quantity`, `variantKey?`) consistent across Tasks 2/3/5.
