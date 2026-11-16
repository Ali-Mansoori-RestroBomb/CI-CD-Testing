# KDS Release 1 (Normal KDS Rebuild) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the three divergent KDS views with one adaptive, fulfillment-lane board driven by a server-computed plan — Normal mode only, zero AI.

**Architecture:** A pure server module computes a `kds:plan` (orders bucketed into fulfillment lanes — counter / dine-in / room / delivery — each urgency-sorted with time-based SLA state) exposed at `GET /restaurants/:restaurantId/kds/plan`. The React client renders that plan directly and holds no derived state (refetches on `order:new` / `order:updated` and on a 15s timer), so stale-card races are structurally impossible. Lanes are resolved from `restaurant.settings` + segment defaults, not from a single segment branch.

**Tech Stack:** Node.js + Express (ES modules), Mongoose, Socket.IO, React + Vite + Tailwind + Zustand; server tests `node --test`, client tests `vitest` + `@testing-library/react`.

## Global Constraints

- **ES modules** server-side — use `import`/`export` (`server` is `"type": "module"`).
- **No AI in Release 1** — no LLM, no brain calls, no voice. Smart mode is Release 2.
- **No emoji in UI** — use text or inline `<svg>` icons only (client has no icon library).
- **Tenant isolation** — every KDS endpoint runs behind `requireKitchen` + `requireActivePlan` and must verify `req.user.restaurantId === req.params.restaurantId`.
- **Server test command:** `cd server && node --test <path>` (pure modules need no MongoDB).
- **Client test command:** `cd client && npx vitest run <path>` (Node 22; repo is on v22.12.0).
- **Follow existing patterns:** client API via `src/api/axiosInstance.js`, socket via `src/hooks/useSocket.js`, labels via `src/utils/labels.js`, UI via `src/components/ui/{Button,Badge,Alert}.jsx`.
- **Do not delete** `RailView.jsx`, `CafeView.jsx`, `useKitchenOrders.js`, `useKitchenActions.js` in this release — they become unreferenced but stay on disk for rollback; Release 2 removes them.

---

## File Structure

**Server (new):**
- `server/src/services/kitchen/kdsLanes.js` — fulfillment lane resolution: `FULFILLMENT`, `laneForOrder(order)`, `resolveActiveLanes(restaurant)`.
- `server/src/services/kitchen/kdsPlan.js` — pure board builder: `buildKdsPlan({ orders, restaurant, now })`.
- `server/src/controllers/kds.controller.js` — `getKdsPlan(req, res, next)`.
- `server/src/services/kitchen/__tests__/kdsLanes.test.js`, `kdsPlan.test.js` — tests.

**Server (modified):**
- `server/src/models/Restaurant.js` — add `settings.kds` subdoc.
- `server/src/routes/order.routes.js` — mount `GET /:restaurantId/kds/plan`.

**Client (new):**
- `client/src/pages/kitchen/useKdsPlan.js` — fetch plan + refetch on socket/timer.
- `client/src/pages/kitchen/components/KdsTicket.jsx` — one order card.
- `client/src/pages/kitchen/components/KdsLane.jsx` — one lane column.
- `client/src/pages/kitchen/KdsBoard.jsx` — the adaptive board.
- `client/src/pages/kitchen/__tests__/{kdsTicket,kdsLane,kdsBoard,useKdsPlan}.test.jsx` — tests.

**Client (modified):**
- `client/src/pages/kitchen/KitchenDisplay.jsx` — render `KdsBoard` (drop the 3-view dispatch); keep aggregator ring, availability toast, push registration.

---

## Task 1: Server — fulfillment lane resolver

**Files:**
- Create: `server/src/services/kitchen/kdsLanes.js`
- Test: `server/src/services/kitchen/__tests__/kdsLanes.test.js`

**Interfaces:**
- Produces:
  - `FULFILLMENT = { COUNTER:'counter', DINE_IN:'dine_in', ROOM:'room', DELIVERY:'delivery' }`
  - `laneForOrder(order) -> 'counter'|'dine_in'|'room'|'delivery'`
  - `resolveActiveLanes(restaurant) -> { lanes: Array<{key,identifier,label}>, primaryKey: string }`

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/kitchen/__tests__/kdsLanes.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { FULFILLMENT, laneForOrder, resolveActiveLanes } from '../kdsLanes.js';

describe('laneForOrder', () => {
  it('routes aggregator orders to the delivery lane', () => {
    assert.equal(laneForOrder({ source: 'swiggy', orderType: 'dine_in' }), FULFILLMENT.DELIVERY);
    assert.equal(laneForOrder({ source: 'zomato', orderType: 'counter' }), FULFILLMENT.DELIVERY);
  });
  it('routes room orders to the room lane regardless of orderType', () => {
    assert.equal(laneForOrder({ tableType: 'room', orderType: 'dine_in' }), FULFILLMENT.ROOM);
  });
  it('routes counter and delivery by orderType', () => {
    assert.equal(laneForOrder({ orderType: 'counter' }), FULFILLMENT.COUNTER);
    assert.equal(laneForOrder({ orderType: 'delivery' }), FULFILLMENT.DELIVERY);
  });
  it('defaults to dine-in', () => {
    assert.equal(laneForOrder({ orderType: 'dine_in' }), FULFILLMENT.DINE_IN);
    assert.equal(laneForOrder({}), FULFILLMENT.DINE_IN);
  });
});

describe('resolveActiveLanes', () => {
  it('cafe with tables shows counter (primary) and dine-in', () => {
    const r = { segment: 'cafe', settings: { takeawayEnabled: true } };
    const { lanes, primaryKey } = resolveActiveLanes(r);
    const keys = lanes.map((l) => l.key);
    assert.deepEqual(keys, ['counter', 'dine_in']);
    assert.equal(primaryKey, 'counter');
  });
  it('restro with takeaway shows dine-in (primary) and counter', () => {
    const r = { segment: 'restro', settings: { takeawayEnabled: true } };
    const { lanes, primaryKey } = resolveActiveLanes(r);
    assert.deepEqual(lanes.map((l) => l.key), ['counter', 'dine_in']);
    assert.equal(primaryKey, 'dine_in');
  });
  it('cloud kitchen shows delivery only', () => {
    const r = { segment: 'cloud_kitchen', settings: { deliveryEnabled: true } };
    const { lanes, primaryKey } = resolveActiveLanes(r);
    assert.deepEqual(lanes.map((l) => l.key), ['delivery']);
    assert.equal(primaryKey, 'delivery');
  });
  it('plain restro defaults to a single dine-in lane', () => {
    const { lanes, primaryKey } = resolveActiveLanes({ segment: 'restro', settings: {} });
    assert.deepEqual(lanes.map((l) => l.key), ['dine_in']);
    assert.equal(primaryKey, 'dine_in');
  });
  it('includes room lane when room service is on', () => {
    const r = { segment: 'restro', settings: { roomServiceEnabled: true } };
    assert.ok(resolveActiveLanes(r).lanes.some((l) => l.key === 'room'));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/kitchen/__tests__/kdsLanes.test.js`
Expected: FAIL — `Cannot find module '../kdsLanes.js'`.

- [ ] **Step 3: Write minimal implementation**

```js
// server/src/services/kitchen/kdsLanes.js
export const FULFILLMENT = {
  COUNTER: 'counter',
  DINE_IN: 'dine_in',
  ROOM: 'room',
  DELIVERY: 'delivery',
};

const LANE_META = {
  counter: { key: 'counter', identifier: 'token', label: 'Counter' },
  dine_in: { key: 'dine_in', identifier: 'table', label: 'Dine-in' },
  room: { key: 'room', identifier: 'room', label: 'Room service' },
  delivery: { key: 'delivery', identifier: 'order', label: 'Delivery' },
};

/** Map one order to its fulfillment lane key. */
export function laneForOrder(order) {
  if (order?.source === 'swiggy' || order?.source === 'zomato') return FULFILLMENT.DELIVERY;
  if (order?.tableType === 'room') return FULFILLMENT.ROOM;
  if (order?.orderType === 'counter') return FULFILLMENT.COUNTER;
  if (order?.orderType === 'delivery') return FULFILLMENT.DELIVERY;
  return FULFILLMENT.DINE_IN;
}

/** Returns the LANE_META entry for a key (used by the plan builder). */
export function laneMeta(key) {
  return LANE_META[key] || null;
}

/**
 * Decide which lanes a restaurant runs, from settings + segment defaults.
 * Segment only sets which lane is primary; presence comes from settings.
 */
export function resolveActiveLanes(restaurant) {
  const seg = restaurant?.segment || null;
  const s = restaurant?.settings || {};
  const counterOn = s.takeawayEnabled === true || seg === 'cafe' || seg === 'qsr';
  const deliveryOn = s.deliveryEnabled === true || seg === 'cloud_kitchen';
  const roomOn = s.roomServiceEnabled === true;
  const dineInOn = seg !== 'cloud_kitchen';

  const lanes = [];
  if (counterOn) lanes.push(LANE_META.counter);
  if (dineInOn) lanes.push(LANE_META.dine_in);
  if (roomOn) lanes.push(LANE_META.room);
  if (deliveryOn) lanes.push(LANE_META.delivery);

  const primaryKey =
    seg === 'cloud_kitchen' ? 'delivery'
    : seg === 'cafe' || seg === 'qsr' ? 'counter'
    : 'dine_in';

  return { lanes, primaryKey };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/kitchen/__tests__/kdsLanes.test.js`
Expected: PASS — all assertions green.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/kitchen/kdsLanes.js server/src/services/kitchen/__tests__/kdsLanes.test.js
git commit -m "feat(kds): fulfillment lane resolver (segment is only a default)"
```

---

## Task 2: Server — KDS plan builder

**Files:**
- Create: `server/src/services/kitchen/kdsPlan.js`
- Test: `server/src/services/kitchen/__tests__/kdsPlan.test.js`

**Interfaces:**
- Consumes: `laneForOrder`, `laneMeta`, `resolveActiveLanes` from `./kdsLanes.js`.
- Produces:
  - `DEFAULT_PREP_MINUTES = 15`
  - `buildKdsPlan({ orders, restaurant, now }) -> { lanes: Array<{ key, identifier, label, isPrimary, count, tickets: Ticket[] }>, primaryKey, generatedAt }`
  - `Ticket = { id, orderNumber, tokenNumber, tableNumber, status, orderType, source, isTakeaway, items: [{name, quantity}], createdAt, elapsedMin, remainingMin, sla: 'green'|'amber'|'red' }`

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/kitchen/__tests__/kdsPlan.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildKdsPlan } from '../kdsPlan.js';

const NOW = new Date('2026-06-28T12:00:00.000Z').getTime();
const minsAgo = (m) => new Date(NOW - m * 60000).toISOString();

const restaurant = { segment: 'cafe', settings: { takeawayEnabled: true } };

describe('buildKdsPlan', () => {
  it('buckets orders into their fulfillment lanes', () => {
    const orders = [
      { _id: 'a', orderNumber: 'ORD-1', tokenNumber: 5, orderType: 'counter', status: 'received', items: [], createdAt: minsAgo(1) },
      { _id: 'b', orderNumber: 'ORD-2', tableNumber: 4, orderType: 'dine_in', status: 'preparing', items: [], createdAt: minsAgo(2) },
    ];
    const plan = buildKdsPlan({ orders, restaurant, now: NOW });
    const counter = plan.lanes.find((l) => l.key === 'counter');
    const dine = plan.lanes.find((l) => l.key === 'dine_in');
    assert.equal(counter.count, 1);
    assert.equal(counter.tickets[0].tokenNumber, 5);
    assert.equal(dine.count, 1);
    assert.equal(dine.tickets[0].tableNumber, 4);
  });

  it('marks the primary lane', () => {
    const plan = buildKdsPlan({ orders: [], restaurant, now: NOW });
    assert.equal(plan.primaryKey, 'counter');
    assert.equal(plan.lanes.find((l) => l.key === 'counter').isPrimary, true);
    assert.equal(plan.lanes.find((l) => l.key === 'dine_in').isPrimary, false);
  });

  it('computes SLA: green when fresh, amber near due, red when overdue', () => {
    const orders = [
      { _id: 'g', orderNumber: 'ORD-G', orderType: 'counter', status: 'received', items: [], createdAt: minsAgo(1), estimatedTime: 15 },
      { _id: 'a', orderNumber: 'ORD-A', orderType: 'counter', status: 'received', items: [], createdAt: minsAgo(12), estimatedTime: 15 },
      { _id: 'r', orderNumber: 'ORD-R', orderType: 'counter', status: 'received', items: [], createdAt: minsAgo(30), estimatedTime: 15 },
    ];
    const plan = buildKdsPlan({ orders, restaurant, now: NOW });
    const byId = Object.fromEntries(plan.lanes.find((l) => l.key === 'counter').tickets.map((t) => [t.id, t]));
    assert.equal(byId.g.sla, 'green');
    assert.equal(byId.a.sla, 'amber');
    assert.equal(byId.r.sla, 'red');
  });

  it('sorts a lane overdue-first, then least-remaining, then oldest', () => {
    const orders = [
      { _id: 'fresh', orderNumber: '1', orderType: 'counter', status: 'received', items: [], createdAt: minsAgo(1), estimatedTime: 15 },
      { _id: 'overdue', orderNumber: '2', orderType: 'counter', status: 'received', items: [], createdAt: minsAgo(40), estimatedTime: 15 },
      { _id: 'soon', orderNumber: '3', orderType: 'counter', status: 'received', items: [], createdAt: minsAgo(12), estimatedTime: 15 },
    ];
    const plan = buildKdsPlan({ orders, restaurant, now: NOW });
    const ids = plan.lanes.find((l) => l.key === 'counter').tickets.map((t) => t.id);
    assert.deepEqual(ids, ['overdue', 'soon', 'fresh']);
  });

  it('still surfaces orders whose lane is not in the active set (no lost tickets)', () => {
    const orders = [
      { _id: 'd', orderNumber: 'ORD-D', orderType: 'delivery', status: 'preparing', items: [], createdAt: minsAgo(3) },
    ];
    // cafe with takeaway only — delivery is NOT an active lane, but the order must still show
    const plan = buildKdsPlan({ orders, restaurant, now: NOW });
    const delivery = plan.lanes.find((l) => l.key === 'delivery');
    assert.ok(delivery, 'delivery lane appended because it has tickets');
    assert.equal(delivery.count, 1);
  });

  it('maps items to {name, quantity} only', () => {
    const orders = [
      { _id: 'x', orderNumber: 'ORD-X', orderType: 'counter', status: 'received', createdAt: minsAgo(1),
        items: [{ name: 'Masala Dosa', quantity: 2, menuItemId: 'm1', price: 80 }] },
    ];
    const plan = buildKdsPlan({ orders, restaurant, now: NOW });
    assert.deepEqual(plan.lanes.find((l) => l.key === 'counter').tickets[0].items, [{ name: 'Masala Dosa', quantity: 2 }]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/kitchen/__tests__/kdsPlan.test.js`
Expected: FAIL — `Cannot find module '../kdsPlan.js'`.

- [ ] **Step 3: Write minimal implementation**

```js
// server/src/services/kitchen/kdsPlan.js
import { laneForOrder, laneMeta, resolveActiveLanes } from './kdsLanes.js';

export const DEFAULT_PREP_MINUTES = 15;

function etaInfo(order, now) {
  const created = new Date(order.createdAt).getTime();
  const prepMin = order.estimatedTime != null ? Number(order.estimatedTime) : DEFAULT_PREP_MINUTES;
  const dueAt = created + prepMin * 60000;
  return {
    elapsedMin: Math.floor((now - created) / 60000),
    remainingMin: Math.floor((dueAt - now) / 60000),
  };
}

function slaState(remainingMin, targets) {
  const amberMin = targets?.amberMin ?? 5;
  if (remainingMin <= 0) return 'red';
  if (remainingMin <= amberMin) return 'amber';
  return 'green';
}

function toTicket(order, now, targets) {
  const { elapsedMin, remainingMin } = etaInfo(order, now);
  return {
    id: String(order._id),
    orderNumber: order.orderNumber ?? null,
    tokenNumber: order.tokenNumber ?? null,
    tableNumber: order.tableNumber ?? null,
    status: order.status,
    orderType: order.orderType ?? null,
    source: order.source ?? null,
    isTakeaway: !!order.isTakeaway,
    items: (order.items || []).map((it) => ({ name: it.name, quantity: it.quantity })),
    createdAt: order.createdAt,
    elapsedMin,
    remainingMin,
    sla: slaState(remainingMin, targets),
  };
}

function sortTickets(a, b) {
  const oa = a.remainingMin <= 0 ? 0 : 1;
  const ob = b.remainingMin <= 0 ? 0 : 1;
  if (oa !== ob) return oa - ob;
  if (a.remainingMin !== b.remainingMin) return a.remainingMin - b.remainingMin;
  return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
}

/**
 * Build the full board plan: orders bucketed into fulfillment lanes, each
 * lane urgency-sorted with time-based SLA state. Pure; no I/O.
 */
export function buildKdsPlan({ orders = [], restaurant = {}, now = Date.now() }) {
  const { lanes: activeLanes, primaryKey } = resolveActiveLanes(restaurant);
  const targets = restaurant?.settings?.kds?.targets || {};

  const buckets = new Map();
  for (const order of orders) {
    const key = laneForOrder(order);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(toTicket(order, now, targets));
  }

  // Active lanes first (in their resolved order), then any extra lane that has
  // tickets but is not in the active set — so no order is ever hidden.
  const orderedKeys = activeLanes.map((l) => l.key);
  for (const key of buckets.keys()) {
    if (!orderedKeys.includes(key)) orderedKeys.push(key);
  }

  const lanes = orderedKeys.map((key) => {
    const meta = laneMeta(key) || { key, identifier: 'order', label: key };
    const tickets = (buckets.get(key) || []).sort(sortTickets);
    return { ...meta, isPrimary: key === primaryKey, count: tickets.length, tickets };
  });

  return { lanes, primaryKey, generatedAt: now };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/kitchen/__tests__/kdsPlan.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/kitchen/kdsPlan.js server/src/services/kitchen/__tests__/kdsPlan.test.js
git commit -m "feat(kds): pure board plan builder (lanes, SLA, urgency sort)"
```

---

## Task 3: Server — settings.kds schema, plan endpoint & route

**Files:**
- Modify: `server/src/models/Restaurant.js` (inside the `settings: { ... }` object, near `kitchen: {`)
- Create: `server/src/controllers/kds.controller.js`
- Modify: `server/src/routes/order.routes.js`

**Interfaces:**
- Consumes: `buildKdsPlan` from `../services/kitchen/kdsPlan.js`.
- Produces: `getKdsPlan(req, res, next)` mounted at `GET /restaurants/:restaurantId/kds/plan` returning the plan object from Task 2.

- [ ] **Step 1: Add the `settings.kds` subdoc to the Restaurant model**

In `server/src/models/Restaurant.js`, inside the `settings: { ... }` block (immediately after the `kitchen: { ... }` subdoc closes), add:

```js
      kds: {
        mode: { type: String, enum: ['normal', 'smart'], default: 'normal' },
        targets: {
          prepMinutes: { type: Number, default: 15 },
          amberMin: { type: Number, default: 5 },
        },
      },
```

- [ ] **Step 2: Write the controller**

```js
// server/src/controllers/kds.controller.js
import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import { buildKdsPlan } from '../services/kitchen/kdsPlan.js';

const ACTIVE_STATUSES = ['received', 'preparing', 'ready', 'out_for_delivery'];

/** GET /restaurants/:restaurantId/kds/plan — the Normal-mode board snapshot. */
export async function getKdsPlan(req, res, next) {
  try {
    const { restaurantId } = req.params;
    if (String(req.user?.restaurantId) !== String(restaurantId)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const [orders, restaurant] = await Promise.all([
      Order.find({ restaurantId, status: { $in: ACTIVE_STATUSES } })
        .sort({ createdAt: 1 })
        .limit(200)
        .lean(),
      Restaurant.findById(restaurantId)
        .select('segment settings.kds settings.deliveryEnabled settings.takeawayEnabled settings.roomServiceEnabled')
        .lean(),
    ]);
    const plan = buildKdsPlan({ orders, restaurant: restaurant || {}, now: Date.now() });
    res.json(plan);
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 3: Mount the route**

In `server/src/routes/order.routes.js`, add the import near the other controller imports:

```js
import * as kdsController from '../controllers/kds.controller.js';
```

and add the route (place it just above `export default router;`):

```js
router.get(
  '/:restaurantId/kds/plan',
  requireKitchen,
  requireActivePlan,
  kdsController.getKdsPlan
);
```

- [ ] **Step 4: Verify the server boots and the route responds**

Run: `cd server && node --check src/controllers/kds.controller.js && node --check src/routes/order.routes.js`
Expected: no output (syntax OK).

Then, with the dev server running (`cd server && npm run dev`) and a valid kitchen/owner JWT in `$TOKEN` and restaurant id in `$RID`:

Run: `curl -s -H "Authorization: Bearer $TOKEN" "http://localhost:5000/api/v1/restaurants/$RID/orders/../kds/plan" | head` — or more simply `curl -s -H "Authorization: Bearer $TOKEN" "http://localhost:5000/api/v1/restaurants/$RID/kds/plan"`
Expected: JSON `{ "lanes": [...], "primaryKey": "...", "generatedAt": <number> }`. A `403` means the token's restaurant doesn't match `$RID`; a `200` with `lanes: []` is valid for an idle restaurant.

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Restaurant.js server/src/controllers/kds.controller.js server/src/routes/order.routes.js
git commit -m "feat(kds): settings.kds schema + GET /kds/plan endpoint"
```

---

## Task 4: Client — `useKdsPlan` hook

**Files:**
- Create: `client/src/pages/kitchen/useKdsPlan.js`
- Test: `client/src/pages/kitchen/__tests__/useKdsPlan.test.jsx`

**Interfaces:**
- Produces: `useKdsPlan({ restaurantId, socket }) -> { plan, loading, error, refetch }` where `plan` is the Task 2 plan object (or `null` before first load).

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/kitchen/__tests__/useKdsPlan.test.jsx
import { renderHook, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const getMock = vi.fn();
vi.mock('../../../api/axiosInstance.js', () => ({ default: { get: (...a) => getMock(...a) } }));

import useKdsPlan from '../useKdsPlan.js';

function makeSocket() {
  const handlers = {};
  return {
    on: (ev, fn) => { handlers[ev] = fn; },
    off: vi.fn(),
    emit: (ev) => handlers[ev] && handlers[ev](),
    _handlers: handlers,
  };
}

describe('useKdsPlan', () => {
  beforeEach(() => { getMock.mockReset(); });

  it('fetches the plan on mount', async () => {
    getMock.mockResolvedValue({ data: { lanes: [], primaryKey: 'dine_in', generatedAt: 1 } });
    const socket = makeSocket();
    const { result } = renderHook(() => useKdsPlan({ restaurantId: 'r1', socket }));
    await waitFor(() => expect(result.current.plan).not.toBeNull());
    expect(getMock).toHaveBeenCalledWith('/restaurants/r1/kds/plan');
    expect(result.current.plan.primaryKey).toBe('dine_in');
  });

  it('refetches when an order:updated socket event arrives', async () => {
    getMock.mockResolvedValue({ data: { lanes: [], primaryKey: 'dine_in', generatedAt: 1 } });
    const socket = makeSocket();
    renderHook(() => useKdsPlan({ restaurantId: 'r1', socket }));
    await waitFor(() => expect(getMock).toHaveBeenCalledTimes(1));
    act(() => { socket.emit('order:updated'); });
    await waitFor(() => expect(getMock).toHaveBeenCalledTimes(2));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/kitchen/__tests__/useKdsPlan.test.jsx`
Expected: FAIL — cannot resolve `../useKdsPlan.js`.

- [ ] **Step 3: Write minimal implementation**

```js
// client/src/pages/kitchen/useKdsPlan.js
import { useState, useEffect, useCallback } from 'react';
import axios from '../../api/axiosInstance.js';

const POLL_MS = 15000;

export default function useKdsPlan({ restaurantId, socket }) {
  const [plan, setPlan] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetchPlan = useCallback(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/kds/plan`)
      .then(({ data }) => { setPlan(data); setError(''); })
      .catch(() => setError('Failed to load board'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => { fetchPlan(); }, [fetchPlan]);

  useEffect(() => {
    if (!socket || !restaurantId) return;
    const refetch = () => fetchPlan();
    socket.on('order:new', refetch);
    socket.on('order:updated', refetch);
    return () => { socket.off('order:new', refetch); socket.off('order:updated', refetch); };
  }, [socket, restaurantId, fetchPlan]);

  useEffect(() => {
    const id = setInterval(() => fetchPlan(), POLL_MS);
    return () => clearInterval(id);
  }, [fetchPlan]);

  return { plan, loading, error, refetch: fetchPlan };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/kitchen/__tests__/useKdsPlan.test.jsx`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/kitchen/useKdsPlan.js client/src/pages/kitchen/__tests__/useKdsPlan.test.jsx
git commit -m "feat(kds): useKdsPlan hook (fetch + socket refetch + poll)"
```

---

## Task 5: Client — `KdsTicket` component

**Files:**
- Create: `client/src/pages/kitchen/components/KdsTicket.jsx`
- Test: `client/src/pages/kitchen/__tests__/kdsTicket.test.jsx`

**Interfaces:**
- Consumes: a `Ticket` (Task 2 shape), `identifier` ('token'|'table'|'room'|'order'), `onAdvance(ticketId, nextStatus)`.
- Produces: default export `KdsTicket({ ticket, identifier, onAdvance })`.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/kitchen/__tests__/kdsTicket.test.jsx
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import KdsTicket from '../components/KdsTicket.jsx';

const base = {
  id: 'o1', orderNumber: 'ORD-1', tokenNumber: 7, tableNumber: null,
  status: 'received', orderType: 'counter', source: null, isTakeaway: false,
  items: [{ name: 'Masala Dosa', quantity: 2 }], createdAt: new Date().toISOString(),
  elapsedMin: 1, remainingMin: 12, sla: 'green',
};

describe('KdsTicket', () => {
  it('shows the token id for counter tickets and the item lines', () => {
    render(<KdsTicket ticket={base} identifier="token" onAdvance={() => {}} />);
    expect(screen.getByText('#7')).toBeInTheDocument();
    expect(screen.getByText(/Masala Dosa/)).toBeInTheDocument();
  });

  it('shows the table id for dine-in tickets', () => {
    render(<KdsTicket ticket={{ ...base, tableNumber: 4, orderType: 'dine_in' }} identifier="table" onAdvance={() => {}} />);
    expect(screen.getByText('T4')).toBeInTheDocument();
  });

  it('advances to the next status on action click', () => {
    const onAdvance = vi.fn();
    render(<KdsTicket ticket={base} identifier="token" onAdvance={onAdvance} />);
    fireEvent.click(screen.getByRole('button', { name: /start/i }));
    expect(onAdvance).toHaveBeenCalledWith('o1', 'preparing');
  });

  it('applies the red SLA class when overdue', () => {
    const { container } = render(<KdsTicket ticket={{ ...base, sla: 'red' }} identifier="token" onAdvance={() => {}} />);
    expect(container.querySelector('.border-red-500')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/kitchen/__tests__/kdsTicket.test.jsx`
Expected: FAIL — cannot resolve `../components/KdsTicket.jsx`.

- [ ] **Step 3: Write minimal implementation**

```jsx
// client/src/pages/kitchen/components/KdsTicket.jsx
import Button from '../../../components/ui/Button.jsx';
import { getNextStatus } from '../kitchenUtils.js';

const SLA_BORDER = { green: 'border-green-300', amber: 'border-amber-400', red: 'border-red-500' };
const ACTION_LABEL = { preparing: 'Start', ready: 'Ready', served: 'Serve', out_for_delivery: 'Out', delivered: 'Done' };

function ticketIdLabel(ticket, identifier) {
  if (identifier === 'token') {
    return ticket.tokenNumber != null ? `#${ticket.tokenNumber}` : (ticket.orderNumber || '—');
  }
  if (identifier === 'table' || identifier === 'room') {
    return ticket.tableNumber != null ? `T${ticket.tableNumber}` : (ticket.orderNumber || '—');
  }
  return ticket.orderNumber || '—';
}

export default function KdsTicket({ ticket, identifier, onAdvance }) {
  const next = getNextStatus(ticket.status, ticket.orderType);
  const border = SLA_BORDER[ticket.sla] || 'border-gray-200';
  return (
    <div className={`rounded-xl border-2 ${border} bg-white p-3 shadow-sm`}>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-xl font-bold text-gray-900">{ticketIdLabel(ticket, identifier)}</span>
        <span className="text-xs font-medium text-gray-500">{ticket.elapsedMin}m</span>
      </div>
      <ul className="mb-3 space-y-0.5 text-sm text-gray-700">
        {(ticket.items || []).slice(0, 6).map((it, i) => (
          <li key={i}>{'×'}{it.quantity} {it.name}</li>
        ))}
        {(ticket.items || []).length > 6 && (
          <li className="text-xs text-gray-400">+{ticket.items.length - 6} more</li>
        )}
      </ul>
      {next && (
        <Button size="sm" className="w-full" onClick={() => onAdvance(ticket.id, next)}>
          {ACTION_LABEL[next] || next}
        </Button>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/kitchen/__tests__/kdsTicket.test.jsx`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/kitchen/components/KdsTicket.jsx client/src/pages/kitchen/__tests__/kdsTicket.test.jsx
git commit -m "feat(kds): KdsTicket card (SLA border, id label, advance action)"
```

---

## Task 6: Client — `KdsLane` component

**Files:**
- Create: `client/src/pages/kitchen/components/KdsLane.jsx`
- Test: `client/src/pages/kitchen/__tests__/kdsLane.test.jsx`

**Interfaces:**
- Consumes: a plan `lane` (`{ key, identifier, label, isPrimary, count, tickets }`), `onAdvance`.
- Produces: default export `KdsLane({ lane, onAdvance })` rendering the lane header (label + count) and a `KdsTicket` per ticket.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/kitchen/__tests__/kdsLane.test.jsx
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import KdsLane from '../components/KdsLane.jsx';

const lane = {
  key: 'counter', identifier: 'token', label: 'Counter', isPrimary: true, count: 1,
  tickets: [{
    id: 'o1', orderNumber: 'ORD-1', tokenNumber: 7, tableNumber: null, status: 'received',
    orderType: 'counter', source: null, isTakeaway: false,
    items: [{ name: 'Idli', quantity: 1 }], createdAt: new Date().toISOString(),
    elapsedMin: 0, remainingMin: 14, sla: 'green',
  }],
};

describe('KdsLane', () => {
  it('renders the lane label, count, and its tickets', () => {
    render(<KdsLane lane={lane} onAdvance={() => {}} />);
    expect(screen.getByText('Counter')).toBeInTheDocument();
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByText('#7')).toBeInTheDocument();
  });

  it('shows an empty hint when the lane has no tickets', () => {
    render(<KdsLane lane={{ ...lane, count: 0, tickets: [] }} onAdvance={() => {}} />);
    expect(screen.getByText(/no orders/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/kitchen/__tests__/kdsLane.test.jsx`
Expected: FAIL — cannot resolve `../components/KdsLane.jsx`.

- [ ] **Step 3: Write minimal implementation**

```jsx
// client/src/pages/kitchen/components/KdsLane.jsx
import KdsTicket from './KdsTicket.jsx';

export default function KdsLane({ lane, onAdvance }) {
  return (
    <section className="flex min-w-[16rem] flex-1 flex-col">
      <header className="mb-2 flex items-center justify-between border-b border-gray-200 pb-1">
        <h3 className={`text-sm font-semibold uppercase tracking-wide ${lane.isPrimary ? 'text-primary-700' : 'text-gray-600'}`}>
          {lane.label}
        </h3>
        <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">{lane.count}</span>
      </header>
      {lane.tickets.length === 0 ? (
        <p className="mt-4 text-center text-sm text-gray-400">No orders</p>
      ) : (
        <div className="space-y-3">
          {lane.tickets.map((t) => (
            <KdsTicket key={t.id} ticket={t} identifier={lane.identifier} onAdvance={onAdvance} />
          ))}
        </div>
      )}
    </section>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/kitchen/__tests__/kdsLane.test.jsx`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/kitchen/components/KdsLane.jsx client/src/pages/kitchen/__tests__/kdsLane.test.jsx
git commit -m "feat(kds): KdsLane column (header, count, empty state)"
```

---

## Task 7: Client — `KdsBoard` component

**Files:**
- Create: `client/src/pages/kitchen/KdsBoard.jsx`
- Test: `client/src/pages/kitchen/__tests__/kdsBoard.test.jsx`

**Interfaces:**
- Consumes: `plan` (Task 2 shape, or `null`), `loading`, `error`, `onAdvance`, `labels` (from `getLabels`).
- Produces: default export `KdsBoard({ plan, loading, error, onAdvance, labels })` rendering all lanes side by side, with lane-focus filter chips (All + one per lane).

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/kitchen/__tests__/kdsBoard.test.jsx
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import KdsBoard from '../KdsBoard.jsx';

const plan = {
  primaryKey: 'counter',
  generatedAt: Date.now(),
  lanes: [
    { key: 'counter', identifier: 'token', label: 'Counter', isPrimary: true, count: 1,
      tickets: [{ id: 'c1', orderNumber: 'ORD-1', tokenNumber: 7, tableNumber: null, status: 'received',
        orderType: 'counter', source: null, isTakeaway: false, items: [{ name: 'Idli', quantity: 1 }],
        createdAt: new Date().toISOString(), elapsedMin: 0, remainingMin: 14, sla: 'green' }] },
    { key: 'dine_in', identifier: 'table', label: 'Dine-in', isPrimary: false, count: 1,
      tickets: [{ id: 'd1', orderNumber: 'ORD-2', tokenNumber: null, tableNumber: 4, status: 'preparing',
        orderType: 'dine_in', source: null, isTakeaway: false, items: [{ name: 'Thali', quantity: 1 }],
        createdAt: new Date().toISOString(), elapsedMin: 2, remainingMin: 10, sla: 'green' }] },
  ],
};

describe('KdsBoard', () => {
  it('renders all lanes by default', () => {
    render(<KdsBoard plan={plan} loading={false} error="" onAdvance={() => {}} labels={{ kitchen: 'Kitchen' }} />);
    expect(screen.getByText('Counter')).toBeInTheDocument();
    expect(screen.getByText('Dine-in')).toBeInTheDocument();
    expect(screen.getByText('#7')).toBeInTheDocument();
    expect(screen.getByText('T4')).toBeInTheDocument();
  });

  it('focuses a single lane when its chip is clicked', () => {
    render(<KdsBoard plan={plan} loading={false} error="" onAdvance={() => {}} labels={{ kitchen: 'Kitchen' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Dine-in' }));
    expect(screen.queryByText('#7')).not.toBeInTheDocument();
    expect(screen.getByText('T4')).toBeInTheDocument();
  });

  it('shows a loading state before the first plan', () => {
    render(<KdsBoard plan={null} loading error="" onAdvance={() => {}} labels={{ kitchen: 'Kitchen' }} />);
    expect(screen.getByText(/loading/i)).toBeInTheDocument();
  });

  it('shows an empty state when there are no active orders', () => {
    render(<KdsBoard plan={{ ...plan, lanes: plan.lanes.map((l) => ({ ...l, count: 0, tickets: [] })) }}
      loading={false} error="" onAdvance={() => {}} labels={{ kitchen: 'Kitchen' }} />);
    expect(screen.getByText(/all caught up/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/kitchen/__tests__/kdsBoard.test.jsx`
Expected: FAIL — cannot resolve `../KdsBoard.jsx`.

- [ ] **Step 3: Write minimal implementation**

```jsx
// client/src/pages/kitchen/KdsBoard.jsx
import { useState } from 'react';
import KdsLane from './components/KdsLane.jsx';
import Alert from '../../components/ui/Alert.jsx';

export default function KdsBoard({ plan, loading, error, onAdvance, labels }) {
  const [focus, setFocus] = useState('all');

  if (error) return <Alert variant="error" className="mb-6">{error}</Alert>;
  if (loading && !plan) return <p className="py-20 text-center text-gray-400">Loading board…</p>;
  if (!plan) return null;

  const lanes = focus === 'all' ? plan.lanes : plan.lanes.filter((l) => l.key === focus);
  const totalTickets = plan.lanes.reduce((sum, l) => sum + l.count, 0);

  return (
    <div className="mx-auto max-w-7xl">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-lg font-bold text-gray-900">{labels?.kitchen || 'Kitchen'}</h1>
        <div className="flex flex-wrap gap-2">
          <FocusChip active={focus === 'all'} onClick={() => setFocus('all')} label="All" />
          {plan.lanes.map((l) => (
            <FocusChip key={l.key} active={focus === l.key} onClick={() => setFocus(l.key)} label={l.label} />
          ))}
        </div>
      </div>

      {totalTickets === 0 ? (
        <p className="py-20 text-center text-gray-400">All caught up — no active orders.</p>
      ) : (
        <div className="flex gap-4 overflow-x-auto pb-4">
          {lanes.map((lane) => (
            <KdsLane key={lane.key} lane={lane} onAdvance={onAdvance} />
          ))}
        </div>
      )}
    </div>
  );
}

function FocusChip({ active, onClick, label }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${
        active ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
      }`}
    >
      {label}
    </button>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/kitchen/__tests__/kdsBoard.test.jsx`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/kitchen/KdsBoard.jsx client/src/pages/kitchen/__tests__/kdsBoard.test.jsx
git commit -m "feat(kds): KdsBoard (lane layout + focus filter + empty/loading states)"
```

---

## Task 8: Client — wire `KitchenDisplay` to the new board

**Files:**
- Modify: `client/src/pages/kitchen/KitchenDisplay.jsx`

**Interfaces:**
- Consumes: `useKdsPlan` (Task 4), `KdsBoard` (Task 7), existing `useKitchenActions` (`updateStatus`), `useAggregatorRing`, `getLabels`.
- Produces: the `/kitchen` route now renders `KdsBoard`. `RailView`/`CafeView`/`useKitchenOrders` become unreferenced (left on disk per Global Constraints).

- [ ] **Step 1: Replace the component body**

Replace the entire contents of `client/src/pages/kitchen/KitchenDisplay.jsx` with:

```jsx
// client/src/pages/kitchen/KitchenDisplay.jsx
import { useState, useEffect, useCallback } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useSocket } from '../../hooks/useSocket.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import useKdsPlan from './useKdsPlan.js';
import useKitchenActions from './hooks/useKitchenActions.js';
import KdsBoard from './KdsBoard.jsx';
import { getLabels } from '../../utils/labels.js';
import useAggregatorRing from '../../hooks/useAggregatorRing.js';
import AggregatorRingModal from '../../components/aggregator/AggregatorRingModal.jsx';
import AudioUnlockBanner from '../../components/aggregator/AudioUnlockBanner.jsx';

export default function KitchenDisplay() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;
  const socket = useSocket();
  const labels = getLabels(restaurant?.segment);

  const { plan, loading, error, refetch } = useKdsPlan({ restaurantId, socket });
  const [actionError, setActionError] = useState('');
  const { updateStatus } = useKitchenActions({ restaurantId, fetchOrders: refetch, setError: setActionError });

  const onAdvance = useCallback((orderId, nextStatus) => {
    updateStatus(orderId, nextStatus);
  }, [updateStatus]);

  const { pendingOrder, secondsRemaining, dismiss } = useAggregatorRing({ screen: 'kds' });

  // Passive toast for availability flips — kitchen stays focused but sees stock changes.
  const [availabilityToast, setAvailabilityToast] = useState(null);
  useEffect(() => {
    if (!socket) return;
    const handler = (payload) => {
      const count = payload?.changes?.length || 0;
      if (!count) return;
      setAvailabilityToast({ count, ts: Date.now() });
      setTimeout(() => {
        setAvailabilityToast((cur) => (cur && Date.now() - cur.ts >= 3900 ? null : cur));
      }, 4000);
    };
    socket.on('menu:availability_changed', handler);
    return () => { socket.off('menu:availability_changed', handler); };
  }, [socket]);

  // Push notification registration (unchanged from the previous KDS).
  useEffect(() => {
    const KEY = 'rb-kds-push-registered';
    if (localStorage.getItem(KEY) || !restaurantId) return;
    import('../../utils/ownerPush.js').then(async ({ subscribeDashboardPush, isPushSupported }) => {
      if (!isPushSupported()) return;
      try {
        const result = await subscribeDashboardPush(axios, user);
        if (result.ok) localStorage.setItem(KEY, '1');
      } catch (_) {}
    });
  }, [restaurantId, user]);

  return (
    <>
      <KdsBoard
        plan={plan}
        loading={loading}
        error={error || actionError}
        onAdvance={onAdvance}
        labels={labels}
      />
      <AudioUnlockBanner />
      <AggregatorRingModal order={pendingOrder} secondsRemaining={secondsRemaining} onResolved={dismiss} />
      {availabilityToast && (
        <div className="fixed bottom-6 right-6 z-50 rounded-lg bg-gray-900 px-4 py-2 text-sm font-medium text-white shadow-lg">
          Menu updated — {availabilityToast.count} item{availabilityToast.count > 1 ? 's' : ''} changed availability
        </div>
      )}
    </>
  );
}
```

- [ ] **Step 2: Verify the full kitchen test suite still passes**

Run: `cd client && npx vitest run src/pages/kitchen`
Expected: PASS — the new `kds*.test.jsx` suites are green. The legacy `cafeServeLifecycle.test.jsx` / `CafeViewServe.test.jsx` suites still pass because those components are untouched (just no longer routed).

- [ ] **Step 3: Verify the build compiles**

Run: `cd client && npm run build`
Expected: build succeeds (no unresolved imports). `RailView`/`CafeView`/`useKitchenOrders` remain in the tree but unreferenced — acceptable per Global Constraints.

- [ ] **Step 4: Manual smoke (optional but recommended)**

Run the client (`cd client && npm run dev`) + server, open `/kitchen` for a test restaurant, place/advance an order, and confirm lanes populate, the SLA border colors, the focus chips, and that advancing an order updates the board within ~1s (socket refetch).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/kitchen/KitchenDisplay.jsx
git commit -m "feat(kds): route /kitchen to the new adaptive KdsBoard (Normal mode)"
```

---

## Self-Review

**Spec coverage (Release 1 / Phase A scope only):**
- *Board Engine (deterministic, Normal mode: FIFO/urgency, time-based SLA)* → Tasks 1–2 (`kdsLanes`, `kdsPlan`).
- *`kds:plan` contract exposed to the client* → Task 3 endpoint; the client consumes it via Task 4. (Socket **push** of `kds:plan` is intentionally deferred to Release 2, where the engine becomes stateful for Smart mode; Release 1 uses refetch-on-event + 15s poll, which gives the same server-authoritative, no-derived-state guarantee.)
- *Adaptive fulfillment-lane UI, segment is only a default* → Tasks 1 (resolver), 5–7 (UI), 8 (wiring).
- *No derived client state → stale-card races impossible* → Task 4 (render server plan only) + Task 8.
- *cloud_kitchen gets a real board* → Task 1 resolver returns a delivery lane; Tasks 5–7 render it.
- *`settings.kds` scaffolding* → Task 3 (`mode` default `'normal'` + `targets`). The `slingKds` plan-feature key is **deferred to Release 2**, where it actually gates Smart behavior (YAGNI for Release 1; documented here so it is a conscious decision, not a gap).
- *Normal-mode only, no AI/voice* → no brain or voice code in any task.

**Placeholder scan:** none — every code step contains complete, runnable code; every run step has an exact command and expected result.

**Type consistency:** the `Ticket` shape produced by `buildKdsPlan` (Task 2) is consumed unchanged by `KdsTicket` (Task 5: `tokenNumber`, `tableNumber`, `status`, `orderType`, `items[].{name,quantity}`, `elapsedMin`, `sla`, `id`). Lane shape `{ key, identifier, label, isPrimary, count, tickets }` produced in Task 2 is consumed identically by `KdsLane` (Task 6) and `KdsBoard` (Task 7). `useKdsPlan` returns `{ plan, loading, error, refetch }` consumed by Task 8. `onAdvance(id, nextStatus)` is consistent across Tasks 5–8.

**Out of scope (Release 2, by design):** AI Cook-Next sequencing, predictive ETA from rolling stats, bottleneck alerts, the Hinglish voice loop, the `slingKds` plan gate + owner Smart toggle, socket push of `kds:plan`, and deletion of the legacy `RailView`/`CafeView`/`useKitchenOrders` files.
