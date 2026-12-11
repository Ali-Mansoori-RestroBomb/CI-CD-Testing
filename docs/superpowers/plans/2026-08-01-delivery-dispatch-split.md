# Delivery Dispatch Split — Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Separate naming a rider from sending the food out, so an order stops being marked `out_for_delivery` (and the customer stops being told "on the way") while it is still on the pass.

**Architecture:** `assignRider` becomes a pure naming act that never touches `order.status`. A new shared service, `dispatchDeliveryOrder`, owns the status flip, the timestamps, the socket emit and the customer push. Two thin endpoints call it — one for staff (Orders/SpotMap), one for the rider (Fleet app) — so the two surfaces can never drift. Assignment also gains unassign/reassign, which the current UI has no way to express.

**Tech Stack:** Node 20 ESM + Express + Mongoose (`server/`), React + Vite + Tailwind (`client/`, `fleet-pwa/`), `node --test` + `mongodb-memory-server` + `supertest` for server tests, Vitest for client tests.

**Spec:** `docs/superpowers/specs/2026-08-01-delivery-dispatch-rider-cash-design.md` (Phase 1 only — sections "1. Dispatch split" and the Phase 1 rows of "Admin surfaces").

## Global Constraints

- **ES modules throughout `server/`** (`"type": "module"`) — use `import`/`export`, never `require`.
- **API error shape is `{ error: 'message' }`** — never `{ message }`, never a bare string.
- **Server tests must run one file at a time on this Mac** with `MONGOMS_ARCH=arm64` set, or `mongodb-memory-server` fails to spawn with error -88. Two Mongo test files in parallel will hang.
- **No emoji in UI.** Icons are inline `<svg>`. The client has no icon library. (Pre-existing `✓` characters in `OrdersPage.jsx` labels are left alone — do not add new ones.)
- **This phase touches no money code.** `settleCounterOrder`, `computeCashPosition` and `buildCloseReportFields` must not be modified. If a task seems to need them, stop and re-read the spec.
- **`delivery.pickedUpAt` keeps its name** and is written as a mirror of `dispatchedAt`, so the existing `actualDeliveryMinutes` arithmetic in `riderDelivery.controller.js:76` keeps working untouched.
- Commit after every task with a `feat:` / `test:` / `refactor:` prefix.

---

## File Structure

**Create:**
- `server/src/services/deliveryDispatch.service.js` — the one dispatch code path (guards, mutation, side effects). Isolated from `order.controller.js` because two controllers in two route trees call it.
- `server/src/controllers/deliveryDispatch.test.js` — integration tests for assign/unassign/reassign/dispatch across both surfaces.

**Modify:**
- `server/src/models/Order.js:116-131` — new `delivery` fields + `riderHistory[]`.
- `server/src/models/OrderAudit.js:10` — two new `action` enum values.
- `server/src/controllers/order.controller.js:2525-2573` — `assignRider` rewrite + new `dispatchOrderController`.
- `server/src/controllers/riderDelivery.controller.js` — new `riderPickup`.
- `server/src/routes/order.routes.js:101-106` — dispatch route.
- `server/src/routes/riderApp.routes.js` — pickup route.
- `client/src/pages/owner/OrdersPage.jsx` — `getNextAction`, dispatch handler, assign/unassign UI.
- `client/src/pages/owner/spotmap/SpotMapPage.jsx` — assigned-vs-dispatched tile state, unassign in rider picker.
- `fleet-pwa/src/api.js` + `fleet-pwa/src/pages/OrderDetailPage.jsx` — "Picked up" button.

**Responsibility split:** the service owns *what dispatch means*; the controllers own *who is allowed to ask*; the UI owns *when to offer it*. Guards live in the service only — a controller must never re-implement a status check.

---

### Task 1: Order model fields and audit actions

**Files:**
- Modify: `server/src/models/Order.js:116-131`
- Modify: `server/src/models/OrderAudit.js:10`
- Test: `server/src/controllers/deliveryDispatch.test.js` (create)

**Interfaces:**
- Consumes: nothing.
- Produces: `Order.delivery.assignedAt`, `.assignedBy`, `.dispatchedAt`, `.dispatchedBy` (`'rider' | 'staff'`), `.dispatchedByUser` (ObjectId), `.dispatchedEarly` (Boolean), `.riderHistory[]` (`{ riderId, riderName, assignedAt, clearedAt }`). `OrderAudit.action` accepts `'dispatch'` and `'unassign_rider'`.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/deliveryDispatch.test.js`:

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('delivery dispatch', () => {
  let mongod, Restaurant, Order, Rider, OrderAudit;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    Rider = (await import('../models/Rider.js')).default;
    OrderAudit = (await import('../models/OrderAudit.js')).default;
    await Order.init();
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({});
  });

  test('delivery block persists the new dispatch fields', async () => {
    const r = await Restaurant.create({
      name: 'C', slug: 'c-' + Date.now() + Math.random().toString(36).slice(2, 5),
      owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      settings: { gstRatePercent: 0, printerType: 'none', deliveryEnabled: true },
    });
    const rider = await Rider.create({ restaurantId: r._id, name: 'Ravi', phone: '9000000000', isActive: true });
    const now = new Date();
    const o = await Order.create({
      restaurantId: r._id, orderType: 'delivery', tableType: 'counter', status: 'ready',
      orderNumber: 'ORD-1', items: [{ name: 'Chai', price: 50, quantity: 1 }],
      subtotal: 50, total: 50, charges: [],
      delivery: {
        address: 'x', pinCode: '400001',
        riderId: rider._id, riderName: 'Ravi', assignedAt: now, assignedBy: new mongoose.Types.ObjectId(),
        dispatchedAt: now, dispatchedBy: 'rider', dispatchedByUser: rider._id, dispatchedEarly: true,
        riderHistory: [{ riderId: rider._id, riderName: 'Ravi', assignedAt: now }],
      },
    });
    const saved = await Order.findById(o._id).lean();
    assert.equal(saved.delivery.dispatchedBy, 'rider');
    assert.equal(saved.delivery.dispatchedEarly, true);
    assert.ok(saved.delivery.assignedAt instanceof Date);
    assert.ok(saved.delivery.dispatchedAt instanceof Date);
    assert.equal(saved.delivery.riderHistory.length, 1);
    assert.equal(saved.delivery.riderHistory[0].riderName, 'Ravi');
  });

  test('audit accepts the new dispatch actions', async () => {
    const rid = new mongoose.Types.ObjectId();
    await OrderAudit.create({
      restaurantId: rid, orderId: new mongoose.Types.ObjectId(), orderNumber: 'ORD-1',
      action: 'dispatch', changes: [], note: '',
    });
    await OrderAudit.create({
      restaurantId: rid, orderId: new mongoose.Types.ObjectId(), orderNumber: 'ORD-2',
      action: 'unassign_rider', changes: [], note: '',
    });
    assert.equal(await OrderAudit.countDocuments({ restaurantId: rid }), 2);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/deliveryDispatch.test.js`
Expected: FAIL. The first test fails because `dispatchedBy` etc. are not in the schema, so Mongoose strips them and `saved.delivery.dispatchedBy` is `undefined`. The second fails validation with `` `dispatch` is not a valid enum value for path `action` ``.

- [ ] **Step 3: Add the schema fields**

In `server/src/models/Order.js`, inside the `delivery: { ... }` block (currently ending at line 131 with `actualDeliveryMinutes`), add after `riderName`:

```js
      /** Rider named for this run. Naming does NOT dispatch — see delivery.dispatchedAt. */
      assignedAt: { type: Date },
      assignedBy: { type: Schema.Types.ObjectId, ref: 'Staff' },
      /**
       * The moment the food actually left. This — not assignment — flips status to
       * out_for_delivery and starts the delivery clock. `pickedUpAt` mirrors it.
       */
      dispatchedAt: { type: Date },
      dispatchedBy: { type: String, enum: ['rider', 'staff'] },
      /** Staff id or Rider id, per dispatchedBy. Not a ref — the collection differs. */
      dispatchedByUser: { type: Schema.Types.ObjectId },
      /** Staff sent it out before the kitchen marked it ready. Recorded, not forbidden. */
      dispatchedEarly: { type: Boolean, default: false },
      /** Every rider this run has been on, so reassignment keeps a timeline. */
      riderHistory: {
        type: [{
          _id: false,
          riderId: { type: Schema.Types.ObjectId, ref: 'Rider' },
          riderName: { type: String },
          assignedAt: { type: Date },
          clearedAt: { type: Date },
        }],
        default: undefined,
      },
```

In `server/src/models/OrderAudit.js`, replace the `action` enum on line 10:

```js
    enum: ['reconcile', 'settle', 'void_item', 'cancel', 'assign_rider', 'unassign_rider', 'dispatch', 'status_change', 'transfer'],
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/deliveryDispatch.test.js`
Expected: PASS, 2 tests.

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Order.js server/src/models/OrderAudit.js server/src/controllers/deliveryDispatch.test.js
git commit -m "feat(delivery): add dispatch timestamps and rider history to the order model"
```

---

### Task 2: The `dispatchDeliveryOrder` service

**Files:**
- Create: `server/src/services/deliveryDispatch.service.js`
- Test: `server/src/controllers/deliveryDispatch.test.js` (append)

**Interfaces:**
- Consumes: `Order.delivery.*` from Task 1.
- Produces:
  `dispatchDeliveryOrder(order, { by, userId, force = false, req = null }) → Promise<{ ok: true, order } | { ok: false, status: number, error: string, code?: string }>`
  where `by` is `'rider' | 'staff'`. Mutates and saves `order`. On success emits `order:updated` on both socket channels and fires the customer push. Tasks 4 and 5 call this and nothing else.

- [ ] **Step 1: Write the failing test**

Append inside the `describe` block in `server/src/controllers/deliveryDispatch.test.js`. Add these helpers directly above the new tests (do not reuse Task 1's inline literals — later tasks read this file out of order):

```js
  async function seedR() {
    return Restaurant.create({
      name: 'C', slug: 'c-' + Date.now() + Math.random().toString(36).slice(2, 5),
      owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      settings: { gstRatePercent: 0, printerType: 'none', deliveryEnabled: true },
    });
  }
  async function seedOrder(r, { status = 'ready', rider = null, num = 'ORD-1' } = {}) {
    return Order.create({
      restaurantId: r._id, orderType: 'delivery', tableType: 'counter', status,
      orderNumber: num, items: [{ name: 'Chai', price: 50, quantity: 1 }],
      subtotal: 50, total: 50, charges: [],
      delivery: {
        address: 'x', pinCode: '400001',
        ...(rider ? { riderId: rider._id, riderName: rider.name, assignedAt: new Date() } : {}),
      },
    });
  }
  async function seedRider(r, name = 'Ravi') {
    return Rider.create({ restaurantId: r._id, name, phone: '9000000000', isActive: true });
  }
```

Then the tests:

```js
  test('dispatch flips status, stamps times, mirrors pickedUpAt', async () => {
    const { dispatchDeliveryOrder } = await import('../services/deliveryDispatch.service.js');
    const r = await seedR();
    const rider = await seedRider(r);
    const o = await seedOrder(r, { status: 'ready', rider });

    const res = await dispatchDeliveryOrder(o, { by: 'staff', userId: new mongoose.Types.ObjectId() });
    assert.equal(res.ok, true);

    const saved = await Order.findById(o._id).lean();
    assert.equal(saved.status, 'out_for_delivery');
    assert.equal(saved.delivery.dispatchedBy, 'staff');
    assert.equal(saved.delivery.dispatchedEarly, false);
    assert.ok(saved.delivery.dispatchedAt);
    assert.equal(
      new Date(saved.delivery.pickedUpAt).getTime(),
      new Date(saved.delivery.dispatchedAt).getTime(),
      'pickedUpAt must mirror dispatchedAt',
    );
  });

  test('dispatch is refused without a rider', async () => {
    const { dispatchDeliveryOrder } = await import('../services/deliveryDispatch.service.js');
    const r = await seedR();
    const o = await seedOrder(r, { status: 'ready' });
    const res = await dispatchDeliveryOrder(o, { by: 'staff' });
    assert.equal(res.ok, false);
    assert.equal(res.status, 409);
    assert.match(res.error, /rider/i);
    assert.equal((await Order.findById(o._id).lean()).status, 'ready');
  });

  test('staff cannot dispatch from preparing without force, and can with it', async () => {
    const { dispatchDeliveryOrder } = await import('../services/deliveryDispatch.service.js');
    const r = await seedR();
    const rider = await seedRider(r);

    const o1 = await seedOrder(r, { status: 'preparing', rider, num: 'ORD-2' });
    const blocked = await dispatchDeliveryOrder(o1, { by: 'staff' });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.code, 'not_ready');
    assert.equal((await Order.findById(o1._id).lean()).status, 'preparing');

    const o2 = await seedOrder(r, { status: 'preparing', rider, num: 'ORD-3' });
    const forced = await dispatchDeliveryOrder(o2, { by: 'staff', force: true });
    assert.equal(forced.ok, true);
    const saved = await Order.findById(o2._id).lean();
    assert.equal(saved.status, 'out_for_delivery');
    assert.equal(saved.delivery.dispatchedEarly, true);
  });

  test('a rider may never dispatch before ready, force or not', async () => {
    const { dispatchDeliveryOrder } = await import('../services/deliveryDispatch.service.js');
    const r = await seedR();
    const rider = await seedRider(r);
    const o = await seedOrder(r, { status: 'preparing', rider });
    const res = await dispatchDeliveryOrder(o, { by: 'rider', userId: rider._id, force: true });
    assert.equal(res.ok, false);
    assert.equal(res.code, 'not_ready');
    assert.equal((await Order.findById(o._id).lean()).status, 'preparing');
  });

  test('second dispatch is a no-op, not a re-stamp', async () => {
    const { dispatchDeliveryOrder } = await import('../services/deliveryDispatch.service.js');
    const r = await seedR();
    const rider = await seedRider(r);
    const o = await seedOrder(r, { status: 'ready', rider });
    await dispatchDeliveryOrder(o, { by: 'staff' });
    const firstAt = (await Order.findById(o._id).lean()).delivery.dispatchedAt;

    const again = await dispatchDeliveryOrder(await Order.findById(o._id), { by: 'rider', userId: rider._id });
    assert.equal(again.ok, false);
    assert.equal(again.status, 409);
    assert.equal(
      new Date((await Order.findById(o._id).lean()).delivery.dispatchedAt).getTime(),
      new Date(firstAt).getTime(),
      'dispatchedAt must not move on a repeat dispatch',
    );
  });

  test('a delivered order cannot be dispatched again', async () => {
    const { dispatchDeliveryOrder } = await import('../services/deliveryDispatch.service.js');
    const r = await seedR();
    const rider = await seedRider(r);
    const o = await seedOrder(r, { status: 'delivered', rider });
    const res = await dispatchDeliveryOrder(o, { by: 'staff' });
    assert.equal(res.ok, false);
    assert.equal(res.status, 409);
  });

  test('non-delivery orders are rejected', async () => {
    const { dispatchDeliveryOrder } = await import('../services/deliveryDispatch.service.js');
    const r = await seedR();
    const o = await Order.create({
      restaurantId: r._id, orderType: 'counter', tableType: 'counter', status: 'ready',
      orderNumber: 'ORD-9', items: [{ name: 'Chai', price: 50, quantity: 1 }],
      subtotal: 50, total: 50, charges: [],
    });
    const res = await dispatchDeliveryOrder(o, { by: 'staff' });
    assert.equal(res.ok, false);
    assert.equal(res.status, 400);
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/deliveryDispatch.test.js`
Expected: FAIL — `Cannot find module '../services/deliveryDispatch.service.js'`.

- [ ] **Step 3: Write the service**

Create `server/src/services/deliveryDispatch.service.js`:

```js
/**
 * The one code path that sends a delivery order out.
 *
 * Assignment names a rider; dispatch is what actually flips the order to
 * out_for_delivery, starts the delivery clock and tells the customer. Staff
 * (Orders / SpotMap) and the rider (Fleet app) both route through here so the
 * two surfaces cannot drift apart — every guard lives in this file and nowhere
 * else.
 */
import { getOrderPushContext, sendPushForOrder } from './push.service.js';
import { recordOrderAudit } from './orderAudit.service.js';
// Both siblings in server/src/services/ — relative './', not '../services/'.

/** Statuses from which a run may still be sent out. */
const DISPATCHABLE = ['preparing', 'ready'];

/**
 * @param {import('mongoose').Document} order  Hydrated Order doc (not lean — this saves it)
 * @param {object}  opts
 * @param {'rider'|'staff'} opts.by
 * @param {import('mongoose').Types.ObjectId} [opts.userId]  Staff id or Rider id, per `by`
 * @param {boolean} [opts.force]   Staff-only: send out while still `preparing`
 * @param {object}  [opts.req]     For the audit row + `req.app.get('io')`
 * @returns {Promise<{ok: true, order: object} | {ok: false, status: number, error: string, code?: string}>}
 */
export async function dispatchDeliveryOrder(order, { by, userId = null, force = false, req = null } = {}) {
  if (!order) return { ok: false, status: 404, error: 'Order not found' };
  if (order.orderType !== 'delivery') {
    return { ok: false, status: 400, error: 'Only delivery orders can be dispatched' };
  }
  if (order.status === 'out_for_delivery') {
    return { ok: false, status: 409, error: 'Order is already out for delivery', code: 'already_dispatched' };
  }
  if (!DISPATCHABLE.includes(order.status)) {
    return { ok: false, status: 409, error: `Cannot dispatch an order that is ${order.status}` };
  }
  if (!order.delivery?.riderId) {
    return { ok: false, status: 409, error: 'Assign a rider before sending this out', code: 'no_rider' };
  }

  // A rider may only confirm pickup once the kitchen says the food exists. Staff may
  // override — they can see the counter — but it is recorded as an early dispatch.
  const early = order.status === 'preparing';
  if (early && (by === 'rider' || !force)) {
    return {
      ok: false,
      status: 409,
      error: 'The kitchen has not marked this order ready',
      code: 'not_ready',
    };
  }

  const now = new Date();
  order.status = 'out_for_delivery';
  order.delivery.dispatchedAt = now;
  order.delivery.dispatchedBy = by;
  order.delivery.dispatchedByUser = userId || undefined;
  order.delivery.dispatchedEarly = early;
  order.delivery.pickedUpAt = now; // mirror — actualDeliveryMinutes measures from here
  await order.save();

  if (req) {
    await recordOrderAudit({
      req,
      order,
      action: 'dispatch',
      changes: [{ field: 'status', from: early ? 'preparing' : 'ready', to: 'out_for_delivery' }],
      note: `by ${by}${order.delivery.riderName ? ` · ${order.delivery.riderName}` : ''}${early ? ' · before ready' : ''}`,
    });
  }

  const io = req?.app?.get?.('io');
  if (io) {
    const payload = order.toObject();
    io.to(`restaurant:${order.restaurantId}`).emit('order:updated', payload);
    io.of('/customer').to(`order:${order._id}`).emit('order:updated', payload);
  }

  // The customer is told the food is on the way HERE, and only here — this is the
  // move that fixes the premature "out for delivery" push.
  try {
    const ctx = await getOrderPushContext(order);
    sendPushForOrder(order._id, 'Out for delivery', 'Your order is on the way.', ctx)
      .catch((err) => console.error('[push]', err.message));
  } catch (err) {
    console.warn('[dispatch] push context failed (non-fatal):', err?.message);
  }

  return { ok: true, order };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/deliveryDispatch.test.js`
Expected: PASS, 9 tests.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/deliveryDispatch.service.js server/src/controllers/deliveryDispatch.test.js
git commit -m "feat(delivery): add dispatchDeliveryOrder as the single dispatch path"
```

---

### Task 3: `assignRider` stops dispatching; add unassign and reassign

**Files:**
- Modify: `server/src/controllers/order.controller.js:2525-2573`
- Test: `server/src/controllers/deliveryDispatch.test.js` (append)

**Interfaces:**
- Consumes: `Order.delivery.riderHistory` (Task 1).
- Produces: `assignRider` accepts `{ riderId: string | null }`. Never writes `order.status`. Appends to `riderHistory`. Later tasks rely on `delivery.assignedAt` being set on assign and `delivery.riderId` being `undefined` after an unassign.

- [ ] **Step 1: Write the failing test**

Append to `server/src/controllers/deliveryDispatch.test.js`. This needs an Express app, so add it to the `before` hook — insert these lines at the end of the existing `before`:

```js
    const express = (await import('express')).default;
    const c = await import('./order.controller.js');
    app = express();
    app.use(express.json());
    const staff = (req, _res, next) => {
      req.user = { id: staffId.toString(), email: 'owner@x.com', role: 'owner', restaurantId: req.params.restaurantId };
      req.app.set('io', null);
      next();
    };
    app.patch('/o/:restaurantId/orders/:orderId/assign-rider', staff, c.assignRider);
```

and widen the `describe`'s declarations to `let mongod, app, staffId, Restaurant, Order, Rider, OrderAudit;`, adding `staffId = new mongoose.Types.ObjectId();` as the first line of `before`.

Then the tests:

```js
  test('assigning a rider does NOT change status', async () => {
    const { default: supertest } = await import('supertest');
    const r = await seedR();
    const rider = await seedRider(r);
    const o = await seedOrder(r, { status: 'preparing' });

    const res = await supertest(app)
      .patch(`/o/${r._id}/orders/${o._id}/assign-rider`)
      .send({ riderId: rider._id.toString() });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const saved = await Order.findById(o._id).lean();
    assert.equal(saved.status, 'preparing', 'assignment must never dispatch');
    assert.equal(String(saved.delivery.riderId), String(rider._id));
    assert.equal(saved.delivery.riderName, 'Ravi');
    assert.ok(saved.delivery.assignedAt);
    assert.equal(saved.delivery.dispatchedAt, undefined);
    assert.equal(saved.delivery.pickedUpAt, undefined);
    assert.equal(saved.delivery.riderHistory.length, 1);
  });

  test('riderId null unassigns and closes the history row', async () => {
    const { default: supertest } = await import('supertest');
    const r = await seedR();
    const rider = await seedRider(r);
    const o = await seedOrder(r, { status: 'ready' });

    await supertest(app).patch(`/o/${r._id}/orders/${o._id}/assign-rider`).send({ riderId: rider._id.toString() });
    const res = await supertest(app).patch(`/o/${r._id}/orders/${o._id}/assign-rider`).send({ riderId: null });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const saved = await Order.findById(o._id).lean();
    assert.equal(saved.delivery.riderId, undefined);
    assert.equal(saved.delivery.riderName, undefined);
    assert.equal(saved.status, 'ready');
    assert.equal(saved.delivery.riderHistory.length, 1);
    assert.ok(saved.delivery.riderHistory[0].clearedAt);
    assert.equal((await OrderAudit.find({ orderId: o._id, action: 'unassign_rider' })).length, 1);
  });

  test('reassigning a dispatched order keeps dispatchedAt', async () => {
    const { default: supertest } = await import('supertest');
    const { dispatchDeliveryOrder } = await import('../services/deliveryDispatch.service.js');
    const r = await seedR();
    const ravi = await seedRider(r, 'Ravi');
    const sunil = await seedRider(r, 'Sunil');
    const o = await seedOrder(r, { status: 'ready', rider: ravi });
    await dispatchDeliveryOrder(o, { by: 'staff' });
    const dispatchedAt = (await Order.findById(o._id).lean()).delivery.dispatchedAt;

    const res = await supertest(app)
      .patch(`/o/${r._id}/orders/${o._id}/assign-rider`)
      .send({ riderId: sunil._id.toString() });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const saved = await Order.findById(o._id).lean();
    assert.equal(saved.delivery.riderName, 'Sunil');
    assert.equal(saved.status, 'out_for_delivery');
    assert.equal(
      new Date(saved.delivery.dispatchedAt).getTime(),
      new Date(dispatchedAt).getTime(),
      'reassignment must not reset the delivery clock',
    );
    assert.equal(saved.delivery.riderHistory.length, 2);
  });

  test('a delivered order cannot be reassigned', async () => {
    const { default: supertest } = await import('supertest');
    const r = await seedR();
    const rider = await seedRider(r);
    const o = await seedOrder(r, { status: 'delivered', rider });
    const other = await seedRider(r, 'Sunil');
    const res = await supertest(app)
      .patch(`/o/${r._id}/orders/${o._id}/assign-rider`)
      .send({ riderId: other._id.toString() });
    assert.equal(res.status, 409);
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/deliveryDispatch.test.js`
Expected: FAIL — the first test finds `status === 'out_for_delivery'` because today's `assignRider` dispatches; the unassign test 400s on `riderId required`.

- [ ] **Step 3: Rewrite `assignRider`**

Replace the whole body of `assignRider` in `server/src/controllers/order.controller.js` (currently lines 2525-2573) with:

```js
/**
 * Name (or clear) the rider for a delivery run. This does NOT send the order out —
 * that is POST /orders/:id/dispatch. Pass `riderId: null` to unassign.
 */
export async function assignRider(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { orderId } = req.params;
    const hasRiderId = Object.prototype.hasOwnProperty.call(req.body || {}, 'riderId');
    const { riderId } = req.body || {};
    if (!hasRiderId) {
      return res.status(400).json({ error: 'riderId required (use null to unassign)' });
    }

    const order = await Order.findOne({ _id: orderId, restaurantId });
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }
    if (order.orderType !== 'delivery') {
      return res.status(400).json({ error: 'Only delivery orders can have a rider assigned' });
    }
    if (order.status === 'delivered' || order.status === 'cancelled') {
      return res.status(409).json({ error: `Cannot change the rider on a ${order.status} order` });
    }

    order.delivery = order.delivery || {};
    const previousName = order.delivery.riderName || null;
    const now = new Date();

    // Close the outgoing rider's history row (if any) before writing the new one.
    if (order.delivery.riderId && Array.isArray(order.delivery.riderHistory)) {
      const open = order.delivery.riderHistory.find((h) => !h.clearedAt);
      if (open) open.clearedAt = now;
    }

    if (riderId === null) {
      order.delivery.riderId = undefined;
      order.delivery.riderName = undefined;
      order.delivery.assignedAt = undefined;
      order.delivery.assignedBy = undefined;
      await order.save();

      await recordOrderAudit({
        req, order, action: 'unassign_rider',
        changes: [{ field: 'delivery.riderName', from: previousName, to: null }],
      });
    } else {
      const rider = await Rider.findOne({ _id: riderId, restaurantId, isActive: true }).lean();
      if (!rider) {
        return res.status(404).json({ error: 'Rider not found' });
      }
      order.delivery.riderId = rider._id;
      order.delivery.riderName = rider.name;
      order.delivery.assignedAt = now;
      order.delivery.assignedBy = req.user?.id || undefined;
      order.delivery.riderHistory = [
        ...(order.delivery.riderHistory || []),
        { riderId: rider._id, riderName: rider.name, assignedAt: now },
      ];
      await order.save();

      await recordOrderAudit({
        req, order, action: 'assign_rider',
        changes: [{ field: 'delivery.riderName', from: previousName, to: rider.name }],
      });
    }

    const io = req.app.get('io');
    if (io) {
      const payload = order.toObject();
      io.to(`restaurant:${restaurantId}`).emit('order:updated', payload);
      io.of('/customer').to(`order:${orderId}`).emit('order:updated', payload);
    }

    res.json(order);
  } catch (err) {
    next(err);
  }
}
```

Note what left: the `order.status = 'out_for_delivery'`, the `pickedUpAt` stamp, and the customer push all moved to the dispatch service in Task 2. Do not leave a copy behind.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/deliveryDispatch.test.js`
Expected: PASS, 13 tests.

Then confirm the existing audit suite still passes (it asserts `assign_rider` writes exactly one row):

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/orderAuditInstrumentation.test.js`
Expected: PASS, unchanged.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/order.controller.js server/src/controllers/deliveryDispatch.test.js
git commit -m "refactor(delivery): assignRider names a rider without dispatching; add unassign/reassign"
```

---

### Task 4: Staff dispatch endpoint

**Files:**
- Modify: `server/src/controllers/order.controller.js` (add `dispatchOrderController` directly below `assignRider`)
- Modify: `server/src/routes/order.routes.js:101-106`
- Test: `server/src/controllers/deliveryDispatch.test.js` (append)

**Interfaces:**
- Consumes: `dispatchDeliveryOrder` (Task 2).
- Produces: `POST /api/v1/restaurants/:restaurantId/orders/:orderId/dispatch`, body `{ force?: boolean }`, auth `requireOrdersTableMap` + `requireActivePlan`. Returns the saved order, or `{ error }` with the service's status. Task 6's UI calls this.

- [ ] **Step 1: Write the failing test**

Register the route in the `before` hook, right after the assign-rider line:

```js
    app.post('/o/:restaurantId/orders/:orderId/dispatch', staff, c.dispatchOrderController);
```

Then append the tests:

```js
  test('staff dispatch endpoint sends a ready order out', async () => {
    const { default: supertest } = await import('supertest');
    const r = await seedR();
    const rider = await seedRider(r);
    const o = await seedOrder(r, { status: 'ready', rider });

    const res = await supertest(app).post(`/o/${r._id}/orders/${o._id}/dispatch`).send({});
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.status, 'out_for_delivery');
    assert.equal((await OrderAudit.find({ orderId: o._id, action: 'dispatch' })).length, 1);
  });

  test('staff dispatch surfaces not_ready, and force clears it', async () => {
    const { default: supertest } = await import('supertest');
    const r = await seedR();
    const rider = await seedRider(r);
    const o = await seedOrder(r, { status: 'preparing', rider });

    const blocked = await supertest(app).post(`/o/${r._id}/orders/${o._id}/dispatch`).send({});
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.code, 'not_ready');

    const forced = await supertest(app).post(`/o/${r._id}/orders/${o._id}/dispatch`).send({ force: true });
    assert.equal(forced.status, 200, JSON.stringify(forced.body));
    assert.equal((await Order.findById(o._id).lean()).delivery.dispatchedEarly, true);
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/deliveryDispatch.test.js`
Expected: FAIL — `c.dispatchOrderController is not a function`.

- [ ] **Step 3: Add the controller and route**

At the top of `server/src/controllers/order.controller.js`, beside the other service imports:

```js
import { dispatchDeliveryOrder } from '../services/deliveryDispatch.service.js';
```

Directly below `assignRider`:

```js
/** Staff-side dispatch (Orders page / SpotMap). `force` sends out before the kitchen is ready. */
export async function dispatchOrderController(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { orderId } = req.params;
    const order = await Order.findOne({ _id: orderId, restaurantId });
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const result = await dispatchDeliveryOrder(order, {
      by: 'staff',
      userId: req.user?.id || null,
      force: req.body?.force === true,
      req,
    });
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error, ...(result.code && { code: result.code }) });
    }
    res.json(result.order);
  } catch (err) {
    next(err);
  }
}
```

In `server/src/routes/order.routes.js`, immediately after the existing `assign-rider` block (lines 101-106):

```js
router.post(
  '/:restaurantId/orders/:orderId/dispatch',
  requireOrdersTableMap,
  requireActivePlan,
  orderController.dispatchOrderController
);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/deliveryDispatch.test.js`
Expected: PASS, 15 tests.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/order.controller.js server/src/routes/order.routes.js server/src/controllers/deliveryDispatch.test.js
git commit -m "feat(delivery): add the staff dispatch endpoint"
```

---

### Task 5: Rider pickup endpoint

**Files:**
- Modify: `server/src/controllers/riderDelivery.controller.js`
- Modify: `server/src/routes/riderApp.routes.js`
- Test: `server/src/controllers/deliveryDispatch.test.js` (append)

**Interfaces:**
- Consumes: `dispatchDeliveryOrder` (Task 2).
- Produces: `POST /api/v1/rider/orders/:orderId/pickup`, auth `requireRiderAuth`, no body. Task 8's Fleet UI calls this. Also **modifies `listMyDeliveries` and `getDeliveryDetail` to include `ready`** — a rider must be able to see an assigned order before it is dispatched, which today's `status: { $in: ['out_for_delivery', 'delivered'] }` filter forbids.

- [ ] **Step 1: Write the failing test**

Register the rider routes in `before`, after the dispatch line. Note the rider middleware shape differs from staff — `req.user` carries `riderId` and no email:

```js
    const rc = await import('./riderDelivery.controller.js');
    app.post('/rider/orders/:orderId/pickup', (req, _res, next) => {
      req.user = { id: currentRiderId.toString(), riderId: currentRiderId.toString(), restaurantId: currentRestaurantId.toString(), role: 'rider' };
      req.app.set('io', null);
      next();
    }, rc.riderPickup);
    app.get('/rider/orders', (req, _res, next) => {
      req.user = { id: currentRiderId.toString(), riderId: currentRiderId.toString(), restaurantId: currentRestaurantId.toString(), role: 'rider' };
      next();
    }, rc.listMyDeliveries);
```

Add `let currentRiderId, currentRestaurantId;` to the `describe`'s declarations — tests set them before calling, since the fake middleware closes over them.

```js
  test('rider pickup dispatches a ready order', async () => {
    const { default: supertest } = await import('supertest');
    const r = await seedR();
    const rider = await seedRider(r);
    const o = await seedOrder(r, { status: 'ready', rider });
    currentRiderId = rider._id; currentRestaurantId = r._id;

    const res = await supertest(app).post(`/rider/orders/${o._id}/pickup`).send({});
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const saved = await Order.findById(o._id).lean();
    assert.equal(saved.status, 'out_for_delivery');
    assert.equal(saved.delivery.dispatchedBy, 'rider');
    assert.equal(String(saved.delivery.dispatchedByUser), String(rider._id));
    assert.equal(saved.delivery.dispatchedEarly, false);
  });

  test('rider pickup is refused before the kitchen is ready', async () => {
    const { default: supertest } = await import('supertest');
    const r = await seedR();
    const rider = await seedRider(r);
    const o = await seedOrder(r, { status: 'preparing', rider });
    currentRiderId = rider._id; currentRestaurantId = r._id;

    const res = await supertest(app).post(`/rider/orders/${o._id}/pickup`).send({});
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'not_ready');
  });

  test('a rider cannot pick up an order assigned to someone else', async () => {
    const { default: supertest } = await import('supertest');
    const r = await seedR();
    const ravi = await seedRider(r, 'Ravi');
    const sunil = await seedRider(r, 'Sunil');
    const o = await seedOrder(r, { status: 'ready', rider: ravi });
    currentRiderId = sunil._id; currentRestaurantId = r._id;

    const res = await supertest(app).post(`/rider/orders/${o._id}/pickup`).send({});
    assert.equal(res.status, 404);
    assert.equal((await Order.findById(o._id).lean()).status, 'ready');
  });

  test('the rider list includes assigned-but-not-dispatched orders', async () => {
    const { default: supertest } = await import('supertest');
    const r = await seedR();
    const rider = await seedRider(r);
    await seedOrder(r, { status: 'ready', rider, num: 'ORD-R1' });
    currentRiderId = rider._id; currentRestaurantId = r._id;

    const res = await supertest(app).get('/rider/orders');
    assert.equal(res.status, 200);
    assert.equal(res.body.orders.length, 1);
    assert.equal(res.body.orders[0].status, 'ready');
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/deliveryDispatch.test.js`
Expected: FAIL — `rc.riderPickup is not a function`.

- [ ] **Step 3: Add the controller and route**

In `server/src/controllers/riderDelivery.controller.js`, add the import at the top:

```js
import { dispatchDeliveryOrder } from '../services/deliveryDispatch.service.js';
```

Widen the status filter in **both** `listMyDeliveries` and `getDeliveryDetail` — a rider must see a run before they pick it up. Replace both occurrences of

```js
      status: { $in: ['out_for_delivery', 'delivered'] },
```

with

```js
      status: { $in: ['ready', 'out_for_delivery', 'delivered'] },
```

In `listMyDeliveries`, also add `delivery.dispatchedAt` to the projection so the app can tell the two states apart — the `.select(...)` string already includes `delivery`, which covers the whole subdocument, so **no change is needed there**; confirm by reading the select before moving on.

Append the new handler:

```js
/**
 * Rider confirms the food is in hand and they are leaving. This is what flips the
 * order to out_for_delivery — assignment alone no longer does. Only the assigned
 * rider, and only once the kitchen has marked it ready.
 */
export async function riderPickup(req, res, next) {
  try {
    const { restaurantId, riderId } = req.user;
    const { orderId } = req.params;
    const order = await Order.findOne({
      _id: orderId,
      restaurantId,
      'delivery.riderId': riderId,
    });
    if (!order) {
      return res.status(404).json({ error: 'Order not found' });
    }

    const result = await dispatchDeliveryOrder(order, { by: 'rider', userId: riderId, req });
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error, ...(result.code && { code: result.code }) });
    }
    res.json(result.order);
  } catch (err) {
    next(err);
  }
}
```

In `server/src/routes/riderApp.routes.js`, add above the existing status route:

```js
router.post('/orders/:orderId/pickup', requireRiderAuth, riderDeliveryController.riderPickup);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/deliveryDispatch.test.js`
Expected: PASS, 19 tests.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/riderDelivery.controller.js server/src/routes/riderApp.routes.js server/src/controllers/deliveryDispatch.test.js
git commit -m "feat(delivery): rider pickup endpoint; riders see ready orders before dispatch"
```

---

### Task 6: Orders page — Send out, and unassign

**Files:**
- Modify: `client/src/pages/owner/OrdersPage.jsx:114-123` (`getNextAction`), `:434-439` (`assignRider`), `:942-1010` and `:1026-1060` (the two action call sites)
- Test: `client/src/pages/owner/__tests__/deliveryDispatch.test.jsx` (create)

**Interfaces:**
- Consumes: `POST /restaurants/:rid/orders/:oid/dispatch` (Task 4), `PATCH .../assign-rider` with `riderId: null` (Task 3).
- Produces: `getNextAction(order)` now returns `{ label, next }` for status advances **or** `{ label, kind: 'dispatch', early }` for dispatch. Task 7 does not consume this — SpotMap has its own tiles.

- [ ] **Step 1: Write the failing test**

Create `client/src/pages/owner/__tests__/deliveryDispatch.test.jsx`:

```jsx
import { describe, it, expect } from 'vitest';
import { getNextAction } from '../OrdersPage.jsx';

const base = { orderType: 'delivery', delivery: { riderId: 'r1', riderName: 'Ravi' } };

describe('getNextAction — delivery', () => {
  it('offers Send out once a rider is named and the kitchen is ready', () => {
    expect(getNextAction({ ...base, status: 'ready' }))
      .toMatchObject({ label: 'Send out', kind: 'dispatch', early: false });
  });

  it('offers Send out from preparing, flagged early', () => {
    expect(getNextAction({ ...base, status: 'preparing' }))
      .toMatchObject({ label: 'Send out', kind: 'dispatch', early: true });
  });

  it('offers nothing without a rider', () => {
    expect(getNextAction({ orderType: 'delivery', status: 'ready', delivery: {} })).toBeNull();
  });

  it('does not offer Send out twice', () => {
    const dispatched = { ...base, status: 'out_for_delivery', delivery: { ...base.delivery, dispatchedAt: '2026-08-01T10:00:00Z' } };
    expect(getNextAction(dispatched)).toMatchObject({ label: 'Delivered ✓', next: 'delivered' });
  });

  it('leaves dine-in and counter untouched', () => {
    expect(getNextAction({ orderType: 'counter', status: 'ready' }))
      .toMatchObject({ label: 'Served ✓', next: 'served' });
    expect(getNextAction({ orderType: 'dine_in', status: 'ready' }))
      .toMatchObject({ label: 'Served ✓', next: 'served' });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/__tests__/deliveryDispatch.test.jsx`
Expected: FAIL — `getNextAction is not exported`, and the first two assertions would fail anyway (today it returns `{ label: 'Out for delivery', next: 'out_for_delivery' }` and only at `ready`).

> If vitest fails to start with a rollup/architecture error rather than a test failure, that is a known environment issue on this Mac, not a regression — run it under nvm Node 22 (x64), not brew Node 25 (arm64).

- [ ] **Step 3: Update the component**

In `client/src/pages/owner/OrdersPage.jsx`, replace `getNextAction` (lines 114-123) and **export it** for the test:

```jsx
export function getNextAction(order) {
  // Kitchen-prep transitions (received→preparing, preparing→ready) are owned by the
  // KDS — intentionally NOT surfaced here. The Orders page keeps front-of-house actions.
  if (order.status === 'ready' && (order.orderType === 'dine_in' || order.orderType === 'counter'))
    return { label: 'Served ✓', next: 'served' };
  // Naming a rider no longer sends the food out — dispatch is its own act.
  if (order.orderType === 'delivery' && order.delivery?.riderId && !order.delivery?.dispatchedAt
      && (order.status === 'ready' || order.status === 'preparing'))
    return { label: 'Send out', kind: 'dispatch', early: order.status === 'preparing' };
  if (order.status === 'out_for_delivery') return { label: 'Delivered ✓', next: 'delivered' };
  return null;
}
```

Add the dispatch handler beside `assignRider` (after line 439), and widen `assignRider` to allow clearing:

```jsx
  const assignRider = (orderId, riderId) => {
    // riderId === null unassigns; '' is the placeholder option and means "no change".
    if (riderId === '') return;
    axios.patch(`/restaurants/${restaurantId}/orders/${orderId}/assign-rider`, { riderId })
      .then(() => fetchOrders())
      .catch((err) => setError(err.response?.data?.error || 'Assign failed'));
  };

  const dispatchOrder = (order, early) => {
    if (early && !window.confirm("The kitchen hasn't marked this ready. Send it out anyway?")) return;
    axios.post(`/restaurants/${restaurantId}/orders/${order._id}/dispatch`, early ? { force: true } : {})
      .then(() => { fetchOrders(); fetchSummary(); })
      .catch((err) => setError(err.response?.data?.error || 'Dispatch failed'));
  };
```

At **both** action call sites (line 979 and line 1055), replace

```jsx
                            <button onClick={() => advanceOrder(order, action.next)}
```

with

```jsx
                            <button onClick={() => (action.kind === 'dispatch' ? dispatchOrder(order, action.early) : advanceOrder(order, action.next))}
```

Finally, replace the assign block at lines 1002-1011 so an assigned-but-not-dispatched order shows who has it plus a way to take it back:

```jsx
                          {order.orderType === 'delivery' && !order.delivery?.riderId &&
                            ['received', 'preparing', 'ready'].includes(order.status) && (
                            <select
                              className="rounded-full bg-black/[0.04] px-2 py-1 text-[11px] text-gray-500"
                              onChange={(e) => assignRider(order._id, e.target.value)}
                              defaultValue="">
                              <option value="">Assign rider</option>
                              {riders.map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}
                            </select>
                          )}
                          {order.orderType === 'delivery' && order.delivery?.riderId && !order.delivery?.dispatchedAt && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-1 text-[11px] text-amber-700">
                              {order.delivery.riderName}
                              <button
                                type="button"
                                onClick={() => assignRider(order._id, null)}
                                aria-label={`Unassign ${order.delivery.riderName}`}
                                className="text-amber-500 hover:text-amber-800">
                                <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                                  <path d="M18 6 6 18M6 6l12 12" />
                                </svg>
                              </button>
                            </span>
                          )}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/__tests__/deliveryDispatch.test.jsx`
Expected: PASS, 5 tests.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/OrdersPage.jsx client/src/pages/owner/__tests__/deliveryDispatch.test.jsx
git commit -m "feat(orders): Send out replaces auto-dispatch on assign; add unassign"
```

---

### Task 7: SpotMap — distinguish assigned from out for delivery

**Files:**
- Modify: `client/src/pages/owner/spotmap/SpotMapPage.jsx:399-435` (delivery tiles), `:511-545` (rider picker)

**Interfaces:**
- Consumes: `POST .../dispatch` (Task 4), `PATCH .../assign-rider` with `null` (Task 3).
- Produces: nothing other tasks consume.

- [ ] **Step 1: Read the current tile and picker**

Run: `sed -n '395,440p;505,550p' client/src/pages/owner/spotmap/SpotMapPage.jsx`

There is no test for this file today and adding a render harness for the full SpotMap page is disproportionate for a badge change — the behaviour it depends on (`getNextAction`, the endpoints) is covered by Tasks 4 and 6. Verify this task in the browser instead, per Step 4.

- [ ] **Step 2: Add the dispatch handler**

Beside the existing `assignRider` handler (around line 229), add:

```jsx
  const dispatchDelivery = useCallback((orderId, early) => {
    if (early && !window.confirm("The kitchen hasn't marked this ready. Send it out anyway?")) return;
    axios.post(`/restaurants/${restaurantId}/orders/${orderId}/dispatch`, early ? { force: true } : {})
      .then(() => fetchDelivery())
      .catch(() => {});
  }, [restaurantId, fetchDelivery]);
```

- [ ] **Step 3: Split the tile state**

In the delivery tile body (near line 407 where `riderName` is read), replace the rider line with a three-state badge:

```jsx
            {(() => {
              const d = o.delivery || {};
              if (!d.riderId) return <span className="w-full truncate text-[11px] text-slate-400">No rider</span>;
              if (!d.dispatchedAt) return (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); dispatchDelivery(o._id, o.status === 'preparing'); }}
                  className="w-full truncate rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-700">
                  {d.riderName} · Send out
                </button>
              );
              return <span className="w-full truncate text-[11px] font-semibold text-blue-600">{d.riderName} · On the way</span>;
            })()}
```

`e.stopPropagation()` matters — the tile itself opens the settle sheet.

- [ ] **Step 4: Verify in the browser**

Run the dev server from the repo you normally use for fixes, open `/spotmap` on a store with delivery enabled, and confirm: a delivery order with no rider shows "No rider"; assigning one shows an amber "Name · Send out" chip **and the order stays out of the out-for-delivery lane**; tapping Send out turns it blue and shows "On the way"; tapping the tile body (not the chip) still opens the settle sheet.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/spotmap/SpotMapPage.jsx
git commit -m "feat(spotmap): show assigned vs dispatched on delivery tiles"
```

---

### Task 8: Fleet app — Picked up

**Files:**
- Modify: `fleet-pwa/src/api.js`, `fleet-pwa/src/pages/OrderDetailPage.jsx`, `fleet-pwa/src/pages/DeliveriesPage.jsx:32-33`

**Interfaces:**
- Consumes: `POST /rider/orders/:oid/pickup` (Task 5).
- Produces: `markPickedUp(orderId) → Promise<order>` in `fleet-pwa/src/api.js`.

- [ ] **Step 1: Add the API call**

In `fleet-pwa/src/api.js`, beside `markDelivered`:

```js
export function markPickedUp(orderId) {
  return fetch(`${baseURL}/rider/orders/${orderId}/pickup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: '{}',
  }).then(async (r) => {
    if (r.status === 401) throw new Error('Unauthorized');
    if (r.status === 404) throw new Error('Order not found');
    const body = await r.json();
    if (!r.ok) throw new Error(body?.error || 'Could not confirm pickup');
    return body;
  });
}
```

- [ ] **Step 2: Add the button**

In `fleet-pwa/src/pages/OrderDetailPage.jsx`, import it (`import { getOrderDetail, markDelivered, markPickedUp } from '../api.js';`), add state and a handler beside `handleMarkDelivered`:

```jsx
  const [picking, setPicking] = useState(false);

  const handlePickedUp = () => {
    if (!orderId || order?.status !== 'ready') return;
    setPicking(true);
    setError('');
    markPickedUp(orderId)
      .then((updated) => setOrder(updated))
      .catch((err) => setError(err.message || 'Failed to update'))
      .finally(() => setPicking(false));
  };
```

Then, immediately **above** the existing `{order.status === 'out_for_delivery' && (` block:

```jsx
          {order.status === 'ready' && (
            <button
              type="button"
              onClick={handlePickedUp}
              disabled={picking}
              className="w-full rounded-xl bg-primary-600 py-3 font-medium text-white hover:bg-primary-700 disabled:opacity-60"
            >
              {picking ? '…' : 'Picked up — start delivery'}
            </button>
          )}
          {['received', 'preparing'].includes(order.status) && (
            <div className="rounded-xl border border-gray-200 bg-white px-4 py-3 text-center text-gray-500">
              Waiting for the kitchen
            </div>
          )}
```

- [ ] **Step 3: Show the new state in the list**

In `fleet-pwa/src/pages/DeliveriesPage.jsx`, replace the two filter lines (32-33):

```jsx
  const toCollect = (data.orders || []).filter((o) => ['received', 'preparing', 'ready'].includes(o.status));
  const active = (data.orders || []).filter((o) => o.status === 'out_for_delivery');
  const delivered = (data.orders || []).filter((o) => o.status === 'delivered');
```

Add a section above the existing "Out for delivery" one, mirroring its markup:

```jsx
            {toCollect.length > 0 && (
              <section>
                <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-amber-600">
                  To collect
                </h2>
                <ul className="space-y-2">
                  {toCollect.map((order) => (
                    <li
                      key={order._id}
                      onClick={() => navigate(`/orders/${order._id}`)}
                      className="cursor-pointer rounded-xl border-2 border-amber-200 bg-white p-4 shadow-sm transition hover:border-amber-400"
                    >
                      <div className="flex justify-between">
                        <span className="font-medium text-gray-900">#{order.tokenNumber ?? order.orderNumber}</span>
                        <span className="text-xs text-amber-600">
                          {order.status === 'ready' ? 'Ready — collect' : 'Kitchen preparing'}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-sm text-gray-600">{order.delivery?.address || '—'}</p>
                    </li>
                  ))}
                </ul>
              </section>
            )}
```

Also update the empty-state condition so an assigned-not-collected order does not read as "nothing assigned": the existing `(data.orders || []).length === 0` check already covers this correctly — confirm it does before moving on.

- [ ] **Step 4: Verify against a running server**

Start the API, log into the Fleet app as a rider with an assigned `ready` order, and confirm: the order appears under "To collect"; opening it shows "Picked up — start delivery"; tapping it moves the order to "Out for delivery" and reveals "Mark as delivered"; an order still `preparing` shows "Waiting for the kitchen" and no button.

- [ ] **Step 5: Commit**

```bash
git add fleet-pwa/src/api.js fleet-pwa/src/pages/OrderDetailPage.jsx fleet-pwa/src/pages/DeliveriesPage.jsx
git commit -m "feat(fleet): rider confirms pickup to start the delivery"
```

---

## Final verification

- [ ] **Full server suite, one Mongo file at a time:**

```bash
cd server
for f in src/controllers/deliveryDispatch.test.js src/controllers/orderAuditInstrumentation.test.js \
         src/controllers/settleDeliveryOrder.test.js src/controllers/createManualOrder.delivery.test.js \
         src/controllers/ordersSummary.rollup.test.js; do
  echo "── $f"; MONGOMS_ARCH=arm64 node --test "$f" || echo "FAILED: $f";
done
```

Expected: all pass. `settleDeliveryOrder`, `createManualOrder.delivery` and `ordersSummary.rollup` construct orders directly rather than through `assignRider`, so none of them should be affected — if one breaks, that is a real regression, not a fixture problem.

- [ ] **Client tests:** `cd client && npx vitest run src/pages/owner/__tests__/deliveryDispatch.test.jsx`

- [ ] **Manual end-to-end**, on a dev store with delivery enabled — this is the check that proves the phase:
  1. Place a delivery order from the PWA.
  2. In Orders, assign a rider while the order is still `preparing`. **Confirm the status stays `preparing`, the KDS still shows it as cooking, and no "on the way" push fires.** This is the defect being fixed.
  3. Move it to `ready` on the KDS; tap Send out; confirm the push arrives now and the status becomes `out_for_delivery`.
  4. Unassign a rider from a different, undispatched order and confirm the dropdown returns.
  5. From the Fleet app, on a third order, use Picked up instead — confirm identical results with `dispatchedBy: 'rider'`.

- [ ] **Confirm nothing money-side moved:** `git diff main --stat -- server/src/services/cashPosition.service.js server/src/services/drawerClose.service.js` must be empty.

---

## Notes for the implementer

- **`delivery.dispatchedAt` is the source of truth for "has it left".** Do not test `status === 'out_for_delivery'` in new UI code — a reassignment or a future failure state could change status while the run has genuinely started.
- **The customer push lives in exactly one place** (`deliveryDispatch.service.js`). If you find yourself adding a second `sendPushForOrder(… 'Out for delivery' …)` call, you are rebuilding the bug this phase removes.
- **`assignRider` is called by three surfaces** — Orders page, SpotMap, and `OrderDetailDrawer` (`OrdersPage.jsx:1141`). The drawer passes through the same handler, so Task 6's change covers it; verify the drawer still assigns after Task 6.
- Phases 2-4 (rider notifications, collection + cash ledger, drawer math) are separate plans. Do not start them here, and in particular **do not touch the cash services** — Phase 4 ships alone and with its own regression test for a reason.
