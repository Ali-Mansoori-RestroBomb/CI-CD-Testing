# Cafe/QSR Spot-Map — Phase 2 (Per-Item Serve + Auto-Serve) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add per-item serve to the cafe/QSR pickup/token board — tap a single item to mark it served, a DONE-ALL to serve the rest, the order auto-completes (status `served`) when its last live item is served, and settling a bill auto-serves anything still open.

**Architecture:** Add `served`/`servedAt` to the Order item subdoc; a new `markItemsServed` controller (mirrors `markCafeItemsDone`) flips item flags and auto-promotes the order to `served` when all non-voided items are served; `markBillDone` auto-serves remaining items before closing. The KDS `CafeView` gains per-item serve buttons + DONE ALL. The behaviour-changing parts (settle auto-serve, the board UI) are gated behind the existing `spotMapOrdering` flag; the schema field and endpoint are additive/dormant otherwise.

**Tech Stack:** Node ESM + Express + Mongoose (`node --test` + mongodb-memory-server); React + Vite + Vitest.

## Global Constraints

- **ES modules** throughout server.
- **Server DB tests:** prefix `MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod` (local env can't exec the bundled mongod).
- **Client tests:** Vitest from `client/`, node 22 x64.
- **No emoji in UI — real inline `<svg>` icons only.**
- **Additive + reversible:** behaviour changes (settle auto-serve, board serve UI) gated behind `restaurant.flags.spotMapOrdering`. The `served` field + serve endpoint are additive (dormant until the new UI calls them).
- **Serve is per-line, binary** (a line is served or not — not partial qty). An order flips to `status: 'served'` (+ `servedAt`) only when **every non-voided** item is served.
- **Reuse the established socket pattern:** every order mutation calls `emitOrderUpdatedWithQueuePosition(io, restaurantId, order)`.
- **Auth:** serve endpoint gated `requireKitchen` (owner/manager/supervisor/kitchen), matching the other KDS mutations.
- **Voided items** (`item.billAdjustment.voided === true`) are excluded from both the serve action and the all-served check.

---

## File Structure

**Server — modify:**
- `server/src/models/Order.js` — add `served`/`servedAt` to `OrderItemSchema`
- `server/src/controllers/order.controller.js` — add `markItemsServed`
- `server/src/routes/order.routes.js` — add the serve route
- `server/src/controllers/table.controller.js` — flag-gated auto-serve in `markBillDone`
- Tests: `server/src/controllers/markItemsServed.test.js`, `server/src/controllers/markBillDone.autoserve.test.js`

**Client — modify:**
- `client/src/api/*` (the kitchen/orders API module CafeView uses) — `markItemsServed` helper
- `client/src/pages/kitchen/CafeView.jsx` — per-item serve buttons + DONE ALL (flag-gated)
- Tests: a CafeView serve test under the kitchen `__tests__`

---

## Task 1: `served` / `servedAt` on the order item

**Files:**
- Modify: `server/src/models/Order.js` (`OrderItemSchema`, ~line 25-53)
- Test: `server/src/controllers/markItemsServed.test.js` (schema portion)

**Interfaces:**
- Produces: `Order.items[].served` (Boolean, default false) + `Order.items[].servedAt` (Date).

- [ ] **Step 1: Write the failing test**

```javascript
// server/src/controllers/markItemsServed.test.js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('order item served field', () => {
  let mongoServer, Order;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Order.deleteMany({}); });

  test('item.served defaults to false', async () => {
    const o = await Order.create({ restaurantId: new mongoose.Types.ObjectId(), orderNumber: 'O1', items: [{ name: 'Tea', quantity: 1, price: 50 }], subtotal: 50, total: 50 });
    assert.equal(o.items[0].served, false);
    assert.equal(o.items[0].servedAt, undefined);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/markItemsServed.test.js`
Expected: FAIL — `o.items[0].served` is `undefined` (field absent).

- [ ] **Step 3: Add the fields**

In `server/src/models/Order.js`, inside `OrderItemSchema`, after the `preparedQty` field, add:
```javascript
  /** Cafe/QSR per-item serve (handed to customer). Order flips to 'served' when all non-voided items are served. */
  served: { type: Boolean, default: false },
  servedAt: { type: Date },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/markItemsServed.test.js`
Expected: PASS (1 test).

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Order.js server/src/controllers/markItemsServed.test.js
git commit -m "feat(spotmap): add per-item served/servedAt on order items"
```

---

## Task 2: `markItemsServed` controller + route

**Files:**
- Modify: `server/src/controllers/order.controller.js` (add `markItemsServed`)
- Modify: `server/src/routes/order.routes.js` (add the route)
- Modify: `server/src/controllers/markItemsServed.test.js` (append behaviour tests)

**Interfaces:**
- Consumes: `assertRestaurantMatch`, `emitOrderUpdatedWithQueuePosition` (both already in order.controller.js).
- Produces: `POST /:restaurantId/orders/mark-items-served` body `{ entries: [{ orderId, itemIndex }] }`. Marks each named item `served=true, servedAt=now` (skips voided/already-served). For each touched order, if **every non-voided item** is served and status ∉ {served, delivered, cancelled}, set `status='served'` + `servedAt=now`. Returns `{ updated, servedOrderIds }`. Emits `order:updated` per order.

- [ ] **Step 1: Write the failing tests** (append)

```javascript
describe('markItemsServed', () => {
  let mongoServer, Order, markItemsServed;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
    ({ markItemsServed } = await import('./order.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Order.deleteMany({}); });

  function res() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }
  const reqFor = (rid, entries) => ({ params: { restaurantId: rid.toString() }, body: { entries }, app: { get: () => null } });

  test('serving one of two items does NOT complete the order', async () => {
    const rid = new mongoose.Types.ObjectId();
    const o = await Order.create({ restaurantId: rid, orderNumber: 'O1', status: 'ready', items: [{ name: 'A', quantity: 1, price: 10 }, { name: 'B', quantity: 1, price: 10 }], subtotal: 20, total: 20 });
    const r = res();
    await markItemsServed(reqFor(rid, [{ orderId: o._id.toString(), itemIndex: 0 }]), r, (e) => { if (e) throw e; });
    const fresh = await Order.findById(o._id).lean();
    assert.equal(fresh.items[0].served, true);
    assert.equal(fresh.items[1].served, false);
    assert.equal(fresh.status, 'ready'); // not all served → unchanged
    assert.equal(r.body.servedOrderIds.length, 0);
  });

  test('serving the last item completes the order (status served)', async () => {
    const rid = new mongoose.Types.ObjectId();
    const o = await Order.create({ restaurantId: rid, orderNumber: 'O2', status: 'ready', items: [{ name: 'A', quantity: 1, price: 10 }], subtotal: 10, total: 10 });
    const r = res();
    await markItemsServed(reqFor(rid, [{ orderId: o._id.toString(), itemIndex: 0 }]), r, (e) => { if (e) throw e; });
    const fresh = await Order.findById(o._id).lean();
    assert.equal(fresh.status, 'served');
    assert.ok(fresh.servedAt);
    assert.equal(r.body.servedOrderIds.length, 1);
  });

  test('voided items are ignored by the all-served check', async () => {
    const rid = new mongoose.Types.ObjectId();
    const o = await Order.create({ restaurantId: rid, orderNumber: 'O3', status: 'ready', items: [{ name: 'A', quantity: 1, price: 10 }, { name: 'B', quantity: 1, price: 10, billAdjustment: { voided: true } }], subtotal: 10, total: 10 });
    const r = res();
    await markItemsServed(reqFor(rid, [{ orderId: o._id.toString(), itemIndex: 0 }]), r, (e) => { if (e) throw e; });
    const fresh = await Order.findById(o._id).lean();
    assert.equal(fresh.status, 'served'); // only live item A served → complete
  });

  test('rejects empty entries with 400', async () => {
    const r = res();
    await markItemsServed(reqFor(new mongoose.Types.ObjectId(), []), r, () => {});
    assert.equal(r.code, 400);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/markItemsServed.test.js`
Expected: FAIL — `markItemsServed` is not exported.

- [ ] **Step 3: Implement `markItemsServed`** (append in `order.controller.js`, near `markCafeItemsDone`)

```javascript
export async function markItemsServed(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { entries } = req.body;
    if (!Array.isArray(entries) || entries.length === 0) {
      return res.status(400).json({ error: 'entries (array of { orderId, itemIndex }) required' });
    }
    const orderIds = [...new Set(entries.map((e) => e.orderId))];
    const orders = await Order.find({ _id: { $in: orderIds }, restaurantId });
    const orderMap = new Map(orders.map((o) => [o._id.toString(), o]));
    const io = req.app.get('io');
    const now = new Date();
    const servedOrderIds = [];

    for (const { orderId, itemIndex } of entries) {
      const order = orderMap.get(orderId?.toString());
      if (!order || itemIndex == null) continue;
      const item = order.items?.[itemIndex];
      if (!item || item.billAdjustment?.voided) continue;
      if (!item.served) { item.served = true; item.servedAt = now; order.markModified('items'); }
    }

    for (const order of orders) {
      const liveItems = (order.items || []).filter((it) => !it.billAdjustment?.voided);
      const allServed = liveItems.length > 0 && liveItems.every((it) => it.served);
      if (allServed && !['served', 'delivered', 'cancelled'].includes(order.status)) {
        order.status = 'served';
        order.servedAt = now;
        servedOrderIds.push(order._id);
      }
      await order.save();
      await emitOrderUpdatedWithQueuePosition(io, restaurantId, order);
    }

    res.json({ updated: orders.length, servedOrderIds });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 4: Add the route**

In `server/src/routes/order.routes.js`, after the `mark-cafe-items-done` route, add:
```javascript
router.post(
  '/:restaurantId/orders/mark-items-served',
  requireKitchen,
  requireActivePlan,
  orderController.markItemsServed
);
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/markItemsServed.test.js`
Expected: PASS (5 tests incl. the schema test). Confirm `node --check src/routes/order.routes.js`.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/order.controller.js server/src/routes/order.routes.js server/src/controllers/markItemsServed.test.js
git commit -m "feat(spotmap): markItemsServed endpoint with auto-serve on last item"
```

---

## Task 3: Settle auto-serves remaining items (flag-gated)

**Files:**
- Modify: `server/src/controllers/table.controller.js` (`markBillDone`)
- Test: `server/src/controllers/markBillDone.autoserve.test.js`

**Interfaces:**
- Consumes: `Restaurant` (for the flag), `Order`. `markBillDone` already imports both.
- Produces: when `restaurant.flags.spotMapOrdering` is on, `markBillDone` marks every non-voided unserved item of the session's orders `served` and flips those orders to `status='served'` (+ `servedAt`) before closing the session. When the flag is off, behaviour is unchanged.

- [ ] **Step 1: Write the failing test**

```javascript
// server/src/controllers/markBillDone.autoserve.test.js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('markBillDone auto-serve (flag-gated)', () => {
  let mongoServer, Order, Restaurant, Table, TableSession, markBillDone;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    ({ markBillDone } = await import('./table.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Promise.all([Order.deleteMany({}), Restaurant.deleteMany({}), Table.deleteMany({}), TableSession.deleteMany({})]); });

  function res() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }

  async function seed(flagOn) {
    const r = await Restaurant.create({ name: 'R', owner: { name: 'O', email: `o${Math.random()}@x.c`, phone: '1', passwordHash: 'h' }, segment: 'cafe', flags: { spotMapOrdering: flagOn } });
    const t = await Table.create({ restaurantId: r._id, tableNumber: 1 });
    const s = await TableSession.create({ restaurantId: r._id, tableId: t._id, endedAt: null });
    const o = await Order.create({ restaurantId: r._id, tableId: t._id, sessionId: s._id, orderType: 'dine_in', orderNumber: 'O1', status: 'ready', items: [{ name: 'A', quantity: 1, price: 10 }], subtotal: 10, total: 10 });
    return { r, t, o };
  }
  const reqFor = (r, t) => ({ params: { restaurantId: r._id.toString(), tableId: t._id.toString() }, body: { paymentSplits: [{ method: 'cash', amount: 10 }] }, user: { id: r._id.toString() }, app: { get: () => null } });

  test('flag ON: unserved items auto-served on settle', async () => {
    const { r, t, o } = await seed(true);
    await markBillDone(reqFor(r, t), res(), (e) => { if (e) throw e; });
    const fresh = await Order.findById(o._id).lean();
    assert.equal(fresh.items[0].served, true);
    assert.equal(fresh.status, 'served');
  });

  test('flag OFF: items NOT auto-served on settle', async () => {
    const { r, t, o } = await seed(false);
    await markBillDone(reqFor(r, t), res(), (e) => { if (e) throw e; });
    const fresh = await Order.findById(o._id).lean();
    assert.equal(fresh.items[0].served, false);
    assert.notEqual(fresh.status, 'served');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/markBillDone.autoserve.test.js`
Expected: FAIL — flag-ON test fails (`served` is false, status not 'served') because no auto-serve logic exists yet.

- [ ] **Step 3: Add the flag-gated auto-serve block**

In `server/src/controllers/table.controller.js` `markBillDone`, immediately **before** `sessionDoc.endedAt = now;`, insert:
```javascript
    // Phase 2: when spot-map ordering is on, settling auto-serves any still-open items.
    const rstFlags = await Restaurant.findById(restaurantId).select('flags').lean();
    if (rstFlags?.flags?.spotMapOrdering) {
      const liveOrders = await Order.find({
        restaurantId, tableId: table._id, sessionId: sessionDoc._id,
        orderType: { $in: SESSION_ORDER_TYPES }, status: { $nin: ['served', 'delivered', 'cancelled'] },
      });
      for (const lo of liveOrders) {
        let changed = false;
        for (const it of lo.items || []) {
          if (!it.billAdjustment?.voided && !it.served) { it.served = true; it.servedAt = now; changed = true; }
        }
        if (changed) lo.markModified('items');
        lo.status = 'served';
        lo.servedAt = lo.servedAt || now;
        await lo.save();
      }
    }
```
(`now`, `table`, `sessionDoc`, `SESSION_ORDER_TYPES`, `Restaurant`, `Order` are all already in scope in this function.)

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/markBillDone.autoserve.test.js`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/table.controller.js server/src/controllers/markBillDone.autoserve.test.js
git commit -m "feat(spotmap): settle auto-serves open items when spotMapOrdering on"
```

---

## Task 4: Client API helper `markItemsServed`

**Files:**
- Modify: the kitchen/orders API module that `CafeView.jsx` already imports its mutations from (find it: `CafeView.jsx` calls `markCafeItemsDone` / `updateStatus` via a `useKitchenActions` hook or an api module — open `client/src/pages/kitchen/CafeView.jsx` and follow the import).
- Test: `client/src/pages/kitchen/__tests__/markItemsServed.api.test.js`

**Interfaces:**
- Produces: `markItemsServed(restaurantId, entries)` → `POST /restaurants/:rid/orders/mark-items-served` with `{ entries }`, returns `data`.

- [ ] **Step 1: Write the failing test**

```javascript
// client/src/pages/kitchen/__tests__/markItemsServed.api.test.js
import { describe, it, expect, vi } from 'vitest';
vi.mock('../../../api/axiosInstance.js', () => ({ default: { post: vi.fn(() => Promise.resolve({ data: { servedOrderIds: [] } })) } }));
import axios from '../../../api/axiosInstance.js';
import { markItemsServed } from '../../../api/orders.js';

describe('markItemsServed api', () => {
  it('posts entries to the serve endpoint', async () => {
    await markItemsServed('r1', [{ orderId: 'o1', itemIndex: 0 }]);
    expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/orders/mark-items-served', { entries: [{ orderId: 'o1', itemIndex: 0 }] });
  });
});
```

> **Implementer note:** confirm the real module path + axios import the kitchen mutations use. If kitchen mutations live in `client/src/api/orders.js`, add the helper there and fix the test's import path to match. If they live elsewhere (e.g. a `kitchen.js` api or inline in a hook), add `markItemsServed` to that same module and adjust the test import + the mock path accordingly. Keep the asserted URL/body exactly as above.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/kitchen/__tests__/markItemsServed.api.test.js`
Expected: FAIL — `markItemsServed` not exported (or module path wrong → fix per the note).

- [ ] **Step 3: Add the helper**

In the kitchen/orders api module, mirroring the existing `markCafeItemsDone` helper's style:
```javascript
export async function markItemsServed(restaurantId, entries) {
  const { data } = await axios.post(`/restaurants/${restaurantId}/orders/mark-items-served`, { entries });
  return data;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/kitchen/__tests__/markItemsServed.api.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src/api client/src/pages/kitchen/__tests__/markItemsServed.api.test.js
git commit -m "feat(spotmap): client markItemsServed api helper"
```

---

## Task 5: CafeView per-item serve UI + DONE ALL (flag-gated)

**Files:**
- Modify: `client/src/pages/kitchen/CafeView.jsx`
- Test: `client/src/pages/kitchen/__tests__/CafeViewServe.test.jsx`

**Interfaces:**
- Consumes: `markItemsServed` (Task 4); the restaurant flag.
- Produces: in the **READY** lane of `CafeView`, when `spotMapOrdering` is on, each item line gets a "Serve" tap target that calls `markItemsServed(restaurantId, [{ orderId, itemIndex }])`, and a "DONE ALL" that serves every not-yet-served line; served lines render struck-through/green; the board refreshes via its existing `fetchOrders()` (the auto-served order drops off when status becomes `served`).

> **Implementer note (flag source):** open `CafeView.jsx` + `KitchenDisplay.jsx` and determine how the component already obtains the restaurant (it uses `getLabels(segment)`, so segment/restaurant is available somewhere — `useRestaurant()`, a prop, or a fetch). Read `flags.spotMapOrdering` from that SAME source. If the KDS tree has no restaurant context, fetch `/restaurants/me` once (as other KDS data is fetched) and read `flags`. Gate the new serve UI on that flag; when off, CafeView renders exactly as before.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/kitchen/__tests__/CafeViewServe.test.jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
vi.mock('../../../api/orders.js', () => ({ markItemsServed: vi.fn(() => Promise.resolve({ servedOrderIds: ['o1'] })) }));
import { markItemsServed } from '../../../api/orders.js';
import { ServeItemButton } from '../CafeView.jsx';

describe('ServeItemButton', () => {
  it('calls markItemsServed with the order + item index', async () => {
    const onServed = vi.fn();
    render(<ServeItemButton restaurantId="r1" orderId="o1" itemIndex={2} served={false} onServed={onServed} />);
    fireEvent.click(screen.getByRole('button', { name: /serve/i }));
    await waitFor(() => expect(markItemsServed).toHaveBeenCalledWith('r1', [{ orderId: 'o1', itemIndex: 2 }]));
    await waitFor(() => expect(onServed).toHaveBeenCalled());
  });
  it('shows Served (struck) and no button once served', () => {
    render(<ServeItemButton restaurantId="r1" orderId="o1" itemIndex={2} served={true} onServed={() => {}} />);
    expect(screen.queryByRole('button', { name: /serve/i })).toBeNull();
    expect(screen.getByText(/served/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/kitchen/__tests__/CafeViewServe.test.jsx`
Expected: FAIL — `ServeItemButton` not exported.

- [ ] **Step 3: Add a `ServeItemButton` export + wire it into the READY lane**

In `client/src/pages/kitchen/CafeView.jsx`, add and export a small presentational+action component, then render it per item in the ready-order card (only when the flag is on). Add `import { markItemsServed } from '../../api/orders.js';` (adjust to the real path from Task 4):
```jsx
export function ServeItemButton({ restaurantId, orderId, itemIndex, served, onServed }) {
  if (served) {
    return <span className="text-xs font-bold text-green-700 line-through">Served</span>;
  }
  return (
    <button
      className="shrink-0 rounded bg-green-600 px-2 py-1 text-xs font-bold text-white hover:bg-green-700"
      onClick={async () => { await markItemsServed(restaurantId, [{ orderId, itemIndex }]); onServed?.(); }}
    >Serve</button>
  );
}
```
In the ready-order card render (where `Mark {labels.served}` button currently is), when the flag is on, render a per-item `ServeItemButton` for each `order.items[i]` plus a DONE-ALL button:
```jsx
{spotServe && (
  <>
    {order.items.map((it, i) => (
      <div key={i} className="flex items-center justify-between gap-2 py-0.5 text-sm">
        <span className={it.served ? 'line-through text-gray-400' : ''}>{it.quantity}× {it.name}</span>
        <ServeItemButton restaurantId={restaurantId} orderId={order._id} itemIndex={i} served={!!it.served} onServed={fetchOrders} />
      </div>
    ))}
    <Button size="sm" className="mt-2 w-full min-h-[44px] bg-green-600 text-white font-bold"
      onClick={async () => { await markItemsServed(restaurantId, order.items.map((_, i) => ({ orderId: order._id, itemIndex: i })).filter((_, i) => !order.items[i].served)); fetchOrders(); }}>
      DONE ALL
    </Button>
  </>
)}
```
Keep the existing `Mark {labels.served}` button for the flag-off path. `spotServe`, `restaurantId`, and `fetchOrders` come from the component's existing scope (wire `spotServe` from the flag per the implementer note; `restaurantId`/`fetchOrders` already exist in CafeView's action hook).

- [ ] **Step 4: Run test to verify it passes + build**

Run: `cd client && npx vitest run src/pages/kitchen/__tests__/CafeViewServe.test.jsx` → PASS (2 tests).
Run: `cd client && npm run build` → success.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/kitchen/CafeView.jsx client/src/pages/kitchen/__tests__/CafeViewServe.test.jsx
git commit -m "feat(spotmap): CafeView per-item serve + DONE ALL (flag-gated)"
```

---

## Task 6: Phase 2 verification

**Files:** none (verification only).

- [ ] **Step 1: Server serve + autoserve suites** — `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/markItemsServed.test.js src/controllers/markBillDone.autoserve.test.js` → all pass.
- [ ] **Step 2: Existing billing/order suites still green** — `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/markBillDone.billing.test.js` → pass (no regression to the B2B settle path).
- [ ] **Step 3: Client kitchen suites + build** — `cd client && npx vitest run src/pages/kitchen` → pass; `cd client && npm run build` → success.
- [ ] **Step 4: Manual smoke (deploy note):** with `spotMapOrdering` on, in the cafe Pickup board, a ready order shows per-item Serve; serving the last item drops the order off the board (status served); settling a bill auto-serves open items. With the flag off, CafeView is unchanged.
- [ ] **Step 5: Commit any fixups** — `git add -A && git commit -m "test(spotmap): Phase 2 green" || echo "nothing to commit"`.

---

## Deploy Notes (Phase 2)

- Additive: `served`/`servedAt` default false/undefined on all existing items; no migration.
- Behaviour changes (settle auto-serve, board serve UI) only affect restaurants with `spotMapOrdering` on.
- Phase 3 (extra charges + customizable bill) remains a separate plan against the same flag.
