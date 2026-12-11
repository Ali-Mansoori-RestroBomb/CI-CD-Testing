# Self-Order QR — Device Wallet, Online Pay & POS Reconciliation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give self-order-QR customers an on-device order/token wallet, let stores optionally take online payment on that flow, and surface paid/unpaid reconciliation for self-order orders across the Orders page, Dashboard token board, and Fast POS.

**Architecture:** One enabling data-model field (`Order.intake`) distinguishes self-order-QR / kiosk / staff-punched counter orders that today all share `orderType:'counter'`. The customer wallet is client-side only (`localStorage`) and reuses the existing public order-status poll (`getOrderStatus`) for live status. Online payment reuses the already-wired `usePaymentGateway` + `createPaymentOrder`/`verifyPayment`, gated by a new per-store `settings.selfOrderQr.paymentMode`. Staff surfaces read `intake` + the existing `payment.status` and reuse the existing counter **settle** endpoint.

**Tech Stack:** Node + Express + Mongoose (server, ES modules); React + Vite (customer-pwa, client); server model tests = `node:test` + `mongodb-memory-server`; server controller tests = vitest + supertest; PWA/client tests = vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-07-24-self-order-wallet-design.md`

## Global Constraints

- ES modules throughout server (`import`/`export`).
- API error shape: `{ error: 'message' }`.
- Icons must be inline SVG, never emoji characters (project rule).
- **Test runners (match the target exactly):**
  - Server **model** tests → `node:test`. Run from `server/`: `MONGOMS_ARCH=arm64 node --test src/models/<file>.test.js`.
  - Server **controller/route** tests → vitest + supertest, mocking `../../middleware/auth.middleware.js`. Files in `server/src/controllers/__tests__/`. Run from `server/`: `MONGOMS_ARCH=arm64 npx vitest run src/controllers/__tests__/<file>.js`.
  - customer-pwa / client tests → vitest + Testing Library under **nvm node 22**: `nvm use 22` then `npx vitest run <file>` from `customer-pwa/` (or `client/`).
- `Order.intake` enum is the single source of truth for intake values: `['pos','self_qr','kiosk','qr_dinein','online']`, default `'pos'`.
- `settings.selfOrderQr.paymentMode` enum: `['counter','online','both']`, default `'counter'` (preserves current behavior for every existing store).
- Never break order placement over intake: an unrecognized `req.body.intake` falls back to the derived default; it is never a 4xx.
- Wallet reads/writes fail soft (try/catch); a `localStorage` failure must never block ordering.
- Reuse the existing counter settle endpoint `POST /restaurants/:restaurantId/orders/:orderId/settle` (`settleCounterOrder`) — do NOT add a new settle path.

---

## File Structure

**Server (modify):**
- `server/src/models/Order.js` — add `intake` field (Task 1).
- `server/src/models/Restaurant.js` — add `settings.selfOrderQr` subschema (Task 2).
- `server/src/controllers/order.controller.js` — `createOrder` reads/validates `intake` (Task 3).
- `server/src/controllers/restaurant.controller.js` — `patchMe` accepts `selfOrderQr.paymentMode` (Task 4).
- `server/src/controllers/public.controller.js` — counter/kiosk public config exposes `selfOrderQr.paymentMode` (Task 4).

**Customer PWA (new/modify):**
- `customer-pwa/src/selfOrderWallet.js` — localStorage wallet util (Task 5, create).
- `customer-pwa/src/components/menu/MyOrders.jsx` — wallet screen (Task 6, create).
- `customer-pwa/src/layouts/CustomerSessionLayout.jsx` — send `intake:'self_qr'`, write wallet on placement, "My orders (N)" pill + route (Task 7, modify).
- `customer-pwa/src/kiosk/KioskApp.jsx` — send `intake:'kiosk'` (Task 7, modify).
- `customer-pwa/src/layouts/CustomerSessionLayout.jsx` — online-pay branch by `paymentMode` (Task 8, modify).

**Client dashboard (modify):**
- `client/src/pages/owner/OrdersPage.jsx` — Self-order tag + PAID/COLLECT badge + Settle for unpaid (Task 9).
- `client/src/components/TokenDisplay.jsx` — paid indicator on tiles (Task 10).
- `client/src/pages/owner/QsrPosPage.jsx` — incoming self-order strip + settle (Task 11).

---

## Phase 1 — Server: data model + config

### Task 1: `Order.intake` field

**Files:**
- Modify: `server/src/models/Order.js` (add field next to `orderType` at ~line 83)
- Test: `server/src/models/orderIntake.test.js`

**Interfaces:**
- Produces: `Order.intake` (String enum `['pos','self_qr','kiosk','qr_dinein','online']`, default `'pos'`).

- [ ] **Step 1: Write the failing test**

```js
// server/src/models/orderIntake.test.js
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Order from './Order.js';

let mongo;
before(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });

const base = () => ({
  restaurantId: new mongoose.Types.ObjectId(),
  orderType: 'counter',
  items: [{ name: 'Tea', price: 20, quantity: 1 }],
  subtotal: 20, total: 20,
});

describe('Order.intake', () => {
  it('defaults to pos', () => {
    const o = new Order(base());
    assert.equal(o.intake, 'pos');
  });
  it('accepts self_qr', () => {
    const o = new Order({ ...base(), intake: 'self_qr' });
    assert.equal(o.intake, 'self_qr');
  });
  it('rejects an out-of-enum intake', async () => {
    const o = new Order({ ...base(), intake: 'telepathy' });
    await assert.rejects(() => o.validate());
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `MONGOMS_ARCH=arm64 node --test src/models/orderIntake.test.js`
Expected: FAIL (`intake` undefined → defaults assertion fails / enum not enforced).

- [ ] **Step 3: Add the field** in `Order.js`, immediately after the `orderType` line (~83):

```js
    /**
     * Intake channel — which surface created this order. Distinguishes the three
     * flows that all use orderType:'counter' (self-order QR, kiosk, staff punch).
     *   pos        — staff-punched (Fast POS / take-order). Default.
     *   self_qr    — customer's own phone via the printed self-order QR.
     *   kiosk      — locked-tablet kiosk app.
     *   qr_dinein  — dine-in QR-scan flow.
     *   online     — aggregator / online-direct.
     */
    intake: { type: String, enum: ['pos', 'self_qr', 'kiosk', 'qr_dinein', 'online'], default: 'pos' },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `MONGOMS_ARCH=arm64 node --test src/models/orderIntake.test.js`
Expected: PASS (3/3).

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Order.js server/src/models/orderIntake.test.js
git commit -m "feat(orders): add Order.intake channel field"
```

### Task 2: `Restaurant.settings.selfOrderQr` subschema

**Files:**
- Modify: `server/src/models/Restaurant.js` (add sibling of `serviceModel`, after the `serviceModel` block ~line 247)
- Test: `server/src/models/selfOrderQrSettings.test.js`

**Interfaces:**
- Produces: `restaurant.settings.selfOrderQr = { paymentMode }` with `paymentMode` enum `['counter','online','both']`, default `'counter'`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/models/selfOrderQrSettings.test.js
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from './Restaurant.js';

let mongo;
before(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });

const owner = { name: 'O', email: 'e', phone: '1', passwordHash: 'h' };

describe('settings.selfOrderQr', () => {
  it('defaults paymentMode to counter', async () => {
    const r = await Restaurant.create({ name: 'S', owner: { ...owner, email: 's1@x.com' } });
    assert.equal(r.settings.selfOrderQr.paymentMode, 'counter');
  });
  it('rejects an invalid paymentMode', async () => {
    const r = new Restaurant({ name: 'S', owner: { ...owner, email: 's2@x.com' }, settings: { selfOrderQr: { paymentMode: 'crypto' } } });
    await assert.rejects(() => r.validate());
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `MONGOMS_ARCH=arm64 node --test src/models/selfOrderQrSettings.test.js`
Expected: FAIL (`selfOrderQr` undefined).

- [ ] **Step 3: Add the subschema** in `Restaurant.js`, immediately after the `serviceModel: { ... }` block (the closing `},` at ~line 247, inside `settings`):

```js
      // Self-order QR (printed QR → customer phone → counter route). Separate
      // from kiosk.paymentMode by design: a tablet kiosk and a customer's own
      // phone often want different rules. Default 'counter' = today's behavior.
      selfOrderQr: {
        paymentMode: { type: String, enum: ['counter', 'online', 'both'], default: 'counter' },
      },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `MONGOMS_ARCH=arm64 node --test src/models/selfOrderQrSettings.test.js`
Expected: PASS (2/2).

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Restaurant.js server/src/models/selfOrderQrSettings.test.js
git commit -m "feat(settings): add selfOrderQr.paymentMode subschema"
```

### Task 3: `createOrder` reads/validates `intake`

`createOrder` (server/src/controllers/order.controller.js:224) is the public customer create path used by BOTH the counter route and the kiosk. `createManualOrder` (:770) is the staff path and must keep the `'pos'` default. This task tags the persisted order from the request body, defaulting by `orderType` when unspecified.

**Files:**
- Modify: `server/src/controllers/order.controller.js` — in `createOrder`, at the `orderData` assembly (~line 660, the object with `orderType: isDelivery ? ... : (isCounter ? 'counter' : 'dine_in')`)
- Test: `server/src/controllers/__tests__/orderIntake.controller.test.js`

**Interfaces:**
- Consumes: `Order.intake` (Task 1).
- Produces: `createOrder` persists `order.intake` = `req.body.intake` when it is in the enum, else a derived default: `counter → 'self_qr'`, `dine_in → 'qr_dinein'`, `delivery → 'online'`.

- [ ] **Step 1: Write the failing test** (follow the mock pattern in `src/controllers/__tests__/brainExtension.test.js`: `vi.mock('../../middleware/auth.middleware.js')`; mount only the public order router on a mini express app; seed a Restaurant + a counter Table via MongoMemoryServer).

```js
// server/src/controllers/__tests__/orderIntake.controller.test.js — key cases
it('persists intake:self_qr from the body for a counter order', async () => {
  const res = await request(app).post(`/api/v1/public/restaurants/${rid}/orders`)
    .send({ tableToken: counterToken, intake: 'self_qr', items: [{ menuItemId, quantity: 1 }] });
  expect(res.status).toBe(201);
  const saved = await Order.findById(res.body._id ?? res.body.order?._id).lean();
  expect(saved.intake).toBe('self_qr');
});
it('falls back to self_qr for a counter order with no/invalid intake', async () => {
  const res = await request(app).post(`/api/v1/public/restaurants/${rid}/orders`)
    .send({ tableToken: counterToken, intake: 'nonsense', items: [{ menuItemId, quantity: 1 }] });
  expect(res.status).toBe(201);
  const saved = await Order.findById(res.body._id ?? res.body.order?._id).lean();
  expect(saved.intake).toBe('self_qr');
});
```

(Exact route path + response shape: mirror an existing public-order test if one exists — grep `public/restaurants` in `src/controllers/__tests__/`; reuse its request URL and body scaffold. If none exists, mount `public.routes.js` and read the order-create route it declares.)

- [ ] **Step 2: Run test to verify it fails**

Run: `MONGOMS_ARCH=arm64 npx vitest run src/controllers/__tests__/orderIntake.controller.test.js`
Expected: FAIL (`saved.intake` is `'pos'`, not `'self_qr'`).

- [ ] **Step 3: Implement** — in `createOrder`, before the `orderData` object literal, add:

```js
    const ALLOWED_INTAKE = ['pos', 'self_qr', 'kiosk', 'qr_dinein', 'online'];
    const derivedIntake = isDelivery ? 'online' : (isCounter ? 'self_qr' : 'qr_dinein');
    const intake = ALLOWED_INTAKE.includes(req.body?.intake) ? req.body.intake : derivedIntake;
```

Then add `intake,` as a field inside the `orderData` object (next to `orderType`).

- [ ] **Step 4: Run test to verify it passes**

Run: `MONGOMS_ARCH=arm64 npx vitest run src/controllers/__tests__/orderIntake.controller.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/order.controller.js server/src/controllers/__tests__/orderIntake.controller.test.js
git commit -m "feat(orders): tag intake channel on public order create"
```

### Task 4: `patchMe` accepts `selfOrderQr.paymentMode`; public config exposes it

**Files:**
- Modify: `server/src/controllers/restaurant.controller.js` — in `patchMe`, next to the `serviceModel` whitelist (~line 227)
- Modify: `server/src/controllers/public.controller.js` — `getKioskConfig` (~2911) select + payload; and ensure the counter flow can read it (the counter route reads the same kiosk-config; add `paymentMode` to the returned object)
- Test: `server/src/controllers/__tests__/selfOrderQrConfig.test.js`

**Interfaces:**
- Consumes: `settings.selfOrderQr.paymentMode` (Task 2).
- Produces:
  - `PATCH /restaurants/me` accepts body `{ selfOrderQr: { paymentMode } }`; stores only when `paymentMode ∈ {counter,online,both}`; ignores anything else.
  - `GET /public/restaurants/:id/kiosk-config` response includes `selfOrderPaymentMode: <mode>` (default `'counter'`).

- [ ] **Step 1: Write the failing test**

```js
// selfOrderQrConfig.test.js — key cases (vitest + supertest, mocked auth injecting req.user.restaurantId)
it('patchMe stores a valid selfOrderQr.paymentMode', async () => {
  const res = await request(app).patch('/api/v1/restaurants/me').send({ selfOrderQr: { paymentMode: 'both' } });
  expect(res.status).toBe(200);
  const r = await Restaurant.findById(rid).lean();
  expect(r.settings.selfOrderQr.paymentMode).toBe('both');
});
it('patchMe ignores an invalid paymentMode (keeps default)', async () => {
  await request(app).patch('/api/v1/restaurants/me').send({ selfOrderQr: { paymentMode: 'weird' } });
  const r = await Restaurant.findById(rid).lean();
  expect(r.settings.selfOrderQr.paymentMode).toBe('counter');
});
it('kiosk-config exposes selfOrderPaymentMode', async () => {
  await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.selfOrderQr.paymentMode': 'online', 'settings.kiosk.enabled': true } });
  const res = await request(publicApp).get(`/api/v1/public/restaurants/${rid}/kiosk-config`);
  expect(res.body.selfOrderPaymentMode).toBe('online');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `MONGOMS_ARCH=arm64 npx vitest run src/controllers/__tests__/selfOrderQrConfig.test.js`
Expected: FAIL.

- [ ] **Step 3a: Implement patchMe** — in `restaurant.controller.js`, after the `serviceModel` whitelist block (~235), add:

```js
      if (incoming.selfOrderQr && typeof incoming.selfOrderQr === 'object') {
        const validSO = {};
        if (['counter', 'online', 'both'].includes(incoming.selfOrderQr.paymentMode)) {
          validSO.paymentMode = incoming.selfOrderQr.paymentMode;
        }
        incoming.selfOrderQr = { ...(current?.settings?.selfOrderQr || {}), ...validSO };
      }
```

(Confirm `incoming` is the settings-merge object used for `serviceModel`; match that variable exactly. If `selfOrderQr` is not already in the settings whitelist that `patchMe` allows through, add it to that allow-list the same way `serviceModel` is allowed.)

- [ ] **Step 3b: Implement public config** — in `public.controller.js` `getKioskConfig`:
  1. Extend the select at ~2914 to include the field: `.select('name plan settings.kiosk settings.serviceModel settings.selfOrderQr')`.
  2. In the returned payload object (near the `dineInLabel` line ~2934) add:
     ```js
       selfOrderPaymentMode: restaurant.settings?.selfOrderQr?.paymentMode ?? 'counter',
     ```

- [ ] **Step 4: Run test to verify it passes**

Run: `MONGOMS_ARCH=arm64 npx vitest run src/controllers/__tests__/selfOrderQrConfig.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/restaurant.controller.js server/src/controllers/public.controller.js server/src/controllers/__tests__/selfOrderQrConfig.test.js
git commit -m "feat(settings): owner + public config for selfOrderQr.paymentMode"
```

---

## Phase 2 — Customer PWA: wallet + online pay

### Task 5: `selfOrderWallet` localStorage util

**Files:**
- Create: `customer-pwa/src/selfOrderWallet.js`
- Test: `customer-pwa/src/__tests__/selfOrderWallet.test.js`

**Interfaces:**
- Produces:
  - `addOrder(restaurantId, entry)` — prepends `entry`; de-dupes by `orderId` (existing entry replaced, kept at front).
  - `getOrders(restaurantId)` — returns non-expired entries (placedAt within 24h), newest first.
  - `updateOrderStatus(restaurantId, orderId, { orderStatus, paymentStatus })` — patches matching entry.
  - `pruneExpired(restaurantId)` — drops entries older than 24h; called internally by `getOrders`.
  - Entry shape: `{ orderId, orderNumber, tokenNumber, items:[{name,qty}], total, paymentStatus:'paid'|'unpaid', orderStatus, placedAt:number(ms) }`.
- All functions wrap storage access in try/catch and never throw.

- [ ] **Step 1: Write the failing test**

```js
// customer-pwa/src/__tests__/selfOrderWallet.test.js
import { describe, it, expect, beforeEach } from 'vitest';
import { addOrder, getOrders, updateOrderStatus } from '../selfOrderWallet.js';

const R = 'r1';
const mk = (over = {}) => ({ orderId: 'o1', orderNumber: 'ORD-1', tokenNumber: 42, items: [{ name: 'Tea', qty: 1 }], total: 20, paymentStatus: 'unpaid', orderStatus: 'received', placedAt: Date.now(), ...over });

beforeEach(() => localStorage.clear());

describe('selfOrderWallet', () => {
  it('adds and reads newest-first', () => {
    addOrder(R, mk({ orderId: 'o1', tokenNumber: 1 }));
    addOrder(R, mk({ orderId: 'o2', tokenNumber: 2 }));
    const list = getOrders(R);
    expect(list.map((o) => o.orderId)).toEqual(['o2', 'o1']);
  });
  it('de-dupes by orderId, keeping it at front', () => {
    addOrder(R, mk({ orderId: 'o1' }));
    addOrder(R, mk({ orderId: 'o2' }));
    addOrder(R, mk({ orderId: 'o1' }));
    expect(getOrders(R).map((o) => o.orderId)).toEqual(['o1', 'o2']);
    expect(getOrders(R)).toHaveLength(2);
  });
  it('prunes entries older than 24h', () => {
    addOrder(R, mk({ orderId: 'old', placedAt: Date.now() - 25 * 3600 * 1000 }));
    addOrder(R, mk({ orderId: 'new' }));
    expect(getOrders(R).map((o) => o.orderId)).toEqual(['new']);
  });
  it('updateOrderStatus patches paid + status', () => {
    addOrder(R, mk({ orderId: 'o1', paymentStatus: 'unpaid', orderStatus: 'received' }));
    updateOrderStatus(R, 'o1', { orderStatus: 'ready', paymentStatus: 'paid' });
    const [e] = getOrders(R);
    expect(e.orderStatus).toBe('ready');
    expect(e.paymentStatus).toBe('paid');
  });
  it('never throws when storage is unavailable', () => {
    expect(() => getOrders('nope')).not.toThrow();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run (from `customer-pwa/`): `nvm use 22 && npx vitest run src/__tests__/selfOrderWallet.test.js`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `selfOrderWallet.js`**

```js
const PREFIX = 'tableos_selforder_';
const TTL_MS = 24 * 60 * 60 * 1000;
const key = (rid) => `${PREFIX}${rid}`;

function read(rid) {
  try {
    const raw = localStorage.getItem(key(rid));
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}
function write(rid, list) {
  try { localStorage.setItem(key(rid), JSON.stringify(list)); } catch { /* fail soft */ }
}
function fresh(list) {
  const cutoff = Date.now() - TTL_MS;
  return list.filter((e) => typeof e.placedAt === 'number' && e.placedAt >= cutoff);
}

export function addOrder(rid, entry) {
  if (!rid || !entry?.orderId) return;
  const list = fresh(read(rid)).filter((e) => e.orderId !== entry.orderId);
  write(rid, [entry, ...list]);
}
export function getOrders(rid) {
  const list = fresh(read(rid));
  write(rid, list); // persist prune
  return list;
}
export function pruneExpired(rid) { write(rid, fresh(read(rid))); }
export function updateOrderStatus(rid, orderId, patch = {}) {
  const list = read(rid).map((e) => (e.orderId === orderId ? { ...e, ...patch } : e));
  write(rid, list);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `nvm use 22 && npx vitest run src/__tests__/selfOrderWallet.test.js`
Expected: PASS (5/5).

- [ ] **Step 5: Commit**

```bash
git add customer-pwa/src/selfOrderWallet.js customer-pwa/src/__tests__/selfOrderWallet.test.js
git commit -m "feat(pwa): self-order device wallet storage util"
```

### Task 6: `MyOrders` screen

**Files:**
- Create: `customer-pwa/src/components/menu/MyOrders.jsx`
- Test: `customer-pwa/src/__tests__/myOrders.test.jsx`

**Interfaces:**
- Consumes: `getOrders`, `updateOrderStatus` (Task 5); `getOrderStatus(orderNumber, restaurantId)` from `../../api.js` (existing public poll).
- Produces: `MyOrders({ restaurantId, onClose })` — renders each wallet entry: large `#<tokenNumber>`, a `PAID` / `UNPAID · ₹<total>` badge, item list, and a status pill (`received|preparing|ready`). On mount and every 15s it refreshes each non-terminal order via `getOrderStatus` and writes back with `updateOrderStatus`. Empty state: "No orders yet". Icons inline SVG.

- [ ] **Step 1: Write the failing test**

```jsx
// customer-pwa/src/__tests__/myOrders.test.jsx
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { addOrder } from '../selfOrderWallet.js';
import MyOrders from '../components/menu/MyOrders.jsx';

vi.mock('../api.js', () => ({ getOrderStatus: vi.fn().mockResolvedValue({ status: 'preparing' }) }));

beforeEach(() => localStorage.clear());

describe('MyOrders', () => {
  it('renders token, paid state and total from the wallet', () => {
    addOrder('r1', { orderId: 'o1', orderNumber: 'ORD-9', tokenNumber: 42, items: [{ name: 'Tea', qty: 2 }], total: 40, paymentStatus: 'paid', orderStatus: 'received', placedAt: Date.now() });
    render(<MyOrders restaurantId="r1" onClose={() => {}} />);
    expect(screen.getByText('42')).toBeInTheDocument();
    expect(screen.getByText(/PAID/i)).toBeInTheDocument();
    expect(screen.getByText(/Tea/)).toBeInTheDocument();
  });
  it('shows an empty state when the wallet is empty', () => {
    render(<MyOrders restaurantId="r1" onClose={() => {}} />);
    expect(screen.getByText(/No orders yet/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `nvm use 22 && npx vitest run src/__tests__/myOrders.test.jsx`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `MyOrders.jsx`** — a presentational list driven by `getOrders(restaurantId)` held in state; `useEffect` polls `getOrderStatus` per non-terminal entry every 15s, calling `updateOrderStatus` then re-reading. Terminal statuses = `served|delivered|cancelled`. Render token big, badge from `paymentStatus`, `₹total`, items (`name × qty`), status pill. Use inline `<svg>` for any icon. A close/back control invokes `onClose`.

- [ ] **Step 4: Run test to verify it passes**

Run: `nvm use 22 && npx vitest run src/__tests__/myOrders.test.jsx`
Expected: PASS (2/2).

- [ ] **Step 5: Commit**

```bash
git add customer-pwa/src/components/menu/MyOrders.jsx customer-pwa/src/__tests__/myOrders.test.jsx
git commit -m "feat(pwa): My Orders wallet screen"
```

### Task 7: Wire intake tag + wallet write + "My orders" entry

**Files:**
- Modify: `customer-pwa/src/layouts/CustomerSessionLayout.jsx` (counter placement ~1076–1150; confirmation/`orderResult` ~812)
- Modify: `customer-pwa/src/kiosk/KioskApp.jsx` (`buildKioskOrderPayload` ~65–90)
- Test: `customer-pwa/src/__tests__/counterWalletWiring.test.jsx`

**Interfaces:**
- Consumes: `addOrder` (Task 5), `MyOrders` (Task 6).
- Produces: the counter placement sends `intake:'self_qr'` in the order body and, on success, calls `addOrder(restaurantId, {...})`. The counter flow header shows a **"My orders (N)"** pill when `getOrders(restaurantId).length > 0` that opens `MyOrders`. Kiosk payload includes `intake:'kiosk'`.

- [ ] **Step 1: Write the failing test** — render the counter layout's success handler in isolation OR assert the payload builder. Minimum viable test (payload + wallet write), mocking `placeOrder`:

```jsx
// counterWalletWiring.test.jsx — assert wallet write on counter success
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getOrders } from '../selfOrderWallet.js';
// Import the extracted helper (see Step 3): recordSelfOrder(restaurantId, orderResult)
import { recordSelfOrder } from '../layouts/counterWallet.js';

beforeEach(() => localStorage.clear());

it('records a placed counter order into the wallet', () => {
  recordSelfOrder('r1', { _id: 'o1', orderNumber: 'ORD-3', tokenNumber: 7, total: 60, items: [{ name: 'Tea', quantity: 3 }], payment: { status: 'pending' } });
  const [e] = getOrders('r1');
  expect(e.tokenNumber).toBe(7);
  expect(e.paymentStatus).toBe('unpaid');
  expect(e.items).toEqual([{ name: 'Tea', qty: 3 }]);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `nvm use 22 && npx vitest run src/__tests__/counterWalletWiring.test.jsx`
Expected: FAIL (`counterWallet.js` not found).

- [ ] **Step 3: Implement**
  1. Create `customer-pwa/src/layouts/counterWallet.js` with a small pure mapper (keeps `CustomerSessionLayout` thin and testable):

     ```js
     import { addOrder } from '../selfOrderWallet.js';
     export function recordSelfOrder(restaurantId, order) {
       if (!restaurantId || !order?._id) return;
       addOrder(restaurantId, {
         orderId: order._id,
         orderNumber: order.orderNumber,
         tokenNumber: order.tokenNumber,
         items: (order.items || []).map((i) => ({ name: i.name, qty: i.quantity })),
         total: order.total,
         paymentStatus: order.payment?.status === 'paid' ? 'paid' : 'unpaid',
         orderStatus: order.status || 'received',
         placedAt: Date.now(),
       });
     }
     ```
  2. In `CustomerSessionLayout.jsx`, in the counter order body sent to `placeOrder(...)` (near the `paymentMethod,` field ~1141), add `intake: 'self_qr',`.
  3. After a successful counter placement (where `setOrderResult(...)` is called for counter, ~812/1149), call `recordSelfOrder(tableInfo.restaurantId, orderResult)`.
  4. Add a "My orders (N)" pill in the counter header: compute `getOrders(restaurantId).length`; when `> 0`, render a button (inline SVG bag icon + count) that toggles a `showMyOrders` state rendering `<MyOrders restaurantId={...} onClose={() => setShowMyOrders(false)} />`.
  5. In `KioskApp.jsx` `buildKioskOrderPayload` return object (~88, next to `orderType: 'counter'`), add `intake: 'kiosk',`.

- [ ] **Step 4: Run test to verify it passes**

Run: `nvm use 22 && npx vitest run src/__tests__/counterWalletWiring.test.jsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add customer-pwa/src/layouts/counterWallet.js customer-pwa/src/layouts/CustomerSessionLayout.jsx customer-pwa/src/kiosk/KioskApp.jsx customer-pwa/src/__tests__/counterWalletWiring.test.jsx
git commit -m "feat(pwa): tag self_qr/kiosk intake + record wallet + My orders entry"
```

### Task 8: Online-payment branch by `paymentMode` on the self-order flow

**Files:**
- Modify: `customer-pwa/src/layouts/CustomerSessionLayout.jsx` (checkout for the counter route; reads config from the counter/kiosk public config)
- Test: `customer-pwa/src/__tests__/selfOrderPaymentMode.test.jsx`

**Interfaces:**
- Consumes: `selfOrderPaymentMode` from the public config the counter route already fetches; `usePaymentGateway` / `createPaymentOrder` + `verifyPayment` (existing).
- Produces: a helper `resolveSelfOrderPay(mode, chosen)` deciding the flow: `counter → 'counter'`; `online → 'online'`; `both → chosen` (`'online'|'counter'`). When the resolved flow is `'online'`, checkout runs the existing gateway path and the order is placed with `payment.status:'paid'`; when `'counter'`, today's unpaid placement.

- [ ] **Step 1: Write the failing test** (pure resolver — keep the branch logic testable outside the big component):

```jsx
// selfOrderPaymentMode.test.jsx
import { describe, it, expect } from 'vitest';
import { resolveSelfOrderPay } from '../layouts/selfOrderPay.js';

describe('resolveSelfOrderPay', () => {
  it('counter mode never charges online', () => {
    expect(resolveSelfOrderPay('counter', 'online')).toBe('counter');
  });
  it('online mode always charges online', () => {
    expect(resolveSelfOrderPay('online', 'counter')).toBe('online');
  });
  it('both mode honors the customer choice', () => {
    expect(resolveSelfOrderPay('both', 'online')).toBe('online');
    expect(resolveSelfOrderPay('both', 'counter')).toBe('counter');
  });
  it('defaults to counter when mode is missing', () => {
    expect(resolveSelfOrderPay(undefined, undefined)).toBe('counter');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `nvm use 22 && npx vitest run src/__tests__/selfOrderPaymentMode.test.jsx`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement**
  1. Create `customer-pwa/src/layouts/selfOrderPay.js`:

     ```js
     export function resolveSelfOrderPay(mode, chosen) {
       if (mode === 'online') return 'online';
       if (mode === 'both') return chosen === 'online' ? 'online' : 'counter';
       return 'counter';
     }
     ```
  2. In `CustomerSessionLayout.jsx` counter checkout: read `selfOrderPaymentMode` from the fetched config; when the route is the self-order counter flow and `mode !== 'counter'`, present a pay choice for `both` (two buttons: "Pay now" / "Pay at counter") or auto-run online for `online`. Use `resolveSelfOrderPay` to pick, then run the existing gateway checkout (`createPaymentOrder` → gateway → `verifyPayment`) for `'online'`, else the current unpaid placement. On online success, the placed order should carry `payment.status:'paid'` (the existing gateway/verify path already stamps this — confirm by reading the existing dine-in online-pay branch in this same file and reuse it).

- [ ] **Step 4: Run test to verify it passes**

Run: `nvm use 22 && npx vitest run src/__tests__/selfOrderPaymentMode.test.jsx`
Expected: PASS (4/4).

- [ ] **Step 5: Commit**

```bash
git add customer-pwa/src/layouts/selfOrderPay.js customer-pwa/src/layouts/CustomerSessionLayout.jsx customer-pwa/src/__tests__/selfOrderPaymentMode.test.jsx
git commit -m "feat(pwa): online payment option on self-order QR flow"
```

---

## Phase 3 — Staff surfaces (client dashboard)

### Task 9: Orders page — Self-order tag + PAID/COLLECT badge + Settle

`OrdersPage.jsx` already has `isCounterOrder(order)` and `isCounterPaid(order)` (`payment?.status === 'paid'`) and imports `SettleSheet`. This task adds the intake-aware label/badge and ensures the Settle action is reachable for unpaid self-order rows.

**Files:**
- Modify: `client/src/pages/owner/OrdersPage.jsx`
- Test: `client/src/pages/owner/__tests__/ordersPageSelfOrder.test.jsx`

**Interfaces:**
- Consumes: `order.intake` (Task 3), `order.payment.status`, existing `SettleSheet` + settle endpoint.
- Produces: a helper `selfOrderBadge(order)` → `{ label: 'PAID' | 'COLLECT ₹<total>', tone: 'success'|'warning' }` for `intake:'self_qr'` orders; the row renders a "Self-order" tag and this badge; unpaid self-order rows expose the existing Settle action.

- [ ] **Step 1: Write the failing test**

```jsx
// ordersPageSelfOrder.test.jsx
import { describe, it, expect } from 'vitest';
import { selfOrderBadge } from '../OrdersPage.jsx';

describe('selfOrderBadge', () => {
  it('paid self-order → PAID/success', () => {
    expect(selfOrderBadge({ intake: 'self_qr', total: 260, payment: { status: 'paid' } }))
      .toEqual({ label: 'PAID', tone: 'success' });
  });
  it('unpaid self-order → COLLECT ₹total/warning', () => {
    expect(selfOrderBadge({ intake: 'self_qr', total: 180, payment: { status: 'pending' } }))
      .toEqual({ label: 'COLLECT ₹180', tone: 'warning' });
  });
  it('non-self-order → null', () => {
    expect(selfOrderBadge({ intake: 'pos', total: 100 })).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run (from `client/`): `nvm use 22 && npx vitest run src/pages/owner/__tests__/ordersPageSelfOrder.test.jsx`
Expected: FAIL (`selfOrderBadge` not exported).

- [ ] **Step 3: Implement** — add and `export` in `OrdersPage.jsx`:

```js
export function selfOrderBadge(order) {
  if (order?.intake !== 'self_qr') return null;
  return order.payment?.status === 'paid'
    ? { label: 'PAID', tone: 'success' }
    : { label: `COLLECT ₹${order.total ?? 0}`, tone: 'warning' };
}
```

Render, in the order row: when `selfOrderBadge(order)` is non-null, a "Self-order" tag + a badge using the returned `tone`/`label`. For unpaid (`tone: 'warning'`) rows, ensure the existing Settle control (via `SettleSheet`) is offered (it already exists for counter orders — extend the condition to include unpaid `self_qr`).

- [ ] **Step 4: Run test to verify it passes**

Run: `nvm use 22 && npx vitest run src/pages/owner/__tests__/ordersPageSelfOrder.test.jsx`
Expected: PASS (3/3).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/OrdersPage.jsx client/src/pages/owner/__tests__/ordersPageSelfOrder.test.jsx
git commit -m "feat(orders-page): self-order tag + PAID/COLLECT badge + settle"
```

### Task 10: Token board — paid indicator

**Files:**
- Modify: `client/src/components/TokenDisplay.jsx`
- Test: `client/src/components/__tests__/tokenDisplayPaid.test.jsx`

**Interfaces:**
- Consumes: token order objects (must include `payment.status` — ensure the fetch/socket payload TokenDisplay consumes carries it; the order:ready/order:new events already emit the order).
- Produces: a helper `tokenPaidState(order)` → `'paid' | 'collect'` for counter orders; tiles for `intake:'self_qr'` show a small PAID dot (inline SVG) vs a "COLLECT" marker.

- [ ] **Step 1: Write the failing test**

```jsx
// tokenDisplayPaid.test.jsx
import { describe, it, expect } from 'vitest';
import { tokenPaidState } from '../TokenDisplay.jsx';

describe('tokenPaidState', () => {
  it('paid → paid', () => expect(tokenPaidState({ payment: { status: 'paid' } })).toBe('paid'));
  it('unpaid → collect', () => expect(tokenPaidState({ payment: { status: 'pending' } })).toBe('collect'));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `nvm use 22 && npx vitest run src/components/__tests__/tokenDisplayPaid.test.jsx`
Expected: FAIL (`tokenPaidState` not exported).

- [ ] **Step 3: Implement** — add and `export` in `TokenDisplay.jsx`:

```js
export function tokenPaidState(order) {
  return order?.payment?.status === 'paid' ? 'paid' : 'collect';
}
```

Render a small inline-SVG PAID dot on tiles where `order.intake === 'self_qr'` and `tokenPaidState(order) === 'paid'`, and a subtle "COLLECT" marker when `'collect'`. (Confirm the tile's order object includes `intake` + `payment.status`; if the socket/fetch payload omits them, include them where TokenDisplay maps its order data.)

- [ ] **Step 4: Run test to verify it passes**

Run: `nvm use 22 && npx vitest run src/components/__tests__/tokenDisplayPaid.test.jsx`
Expected: PASS (2/2).

- [ ] **Step 5: Commit**

```bash
git add client/src/components/TokenDisplay.jsx client/src/components/__tests__/tokenDisplayPaid.test.jsx
git commit -m "feat(token-board): paid indicator on self-order tiles"
```

### Task 11: Fast POS — incoming self-order strip

**Files:**
- Modify: `client/src/pages/owner/QsrPosPage.jsx`
- Test: `client/src/pages/owner/__tests__/qsrIncomingStrip.test.jsx`

**Interfaces:**
- Consumes: orders API filtered to `intake:'self_qr'` (reuse the orders list API with a filter, or filter client-side the orders already fetched); `order.payment.status`; existing settle endpoint.
- Produces: a helper `incomingSelfOrders(orders)` → only `intake:'self_qr'` orders not yet served/cancelled, newest first; a strip renders each with token, `PAID`/`COLLECT ₹X`, and a Settle button for unpaid ones. `intake:'pos'` (staff punches) are excluded.

- [ ] **Step 1: Write the failing test**

```jsx
// qsrIncomingStrip.test.jsx
import { describe, it, expect } from 'vitest';
import { incomingSelfOrders } from '../QsrPosPage.jsx';

describe('incomingSelfOrders', () => {
  it('keeps only active self_qr orders, newest first', () => {
    const out = incomingSelfOrders([
      { _id: 'a', intake: 'self_qr', status: 'received', tokenNumber: 1, createdAt: 1 },
      { _id: 'b', intake: 'pos', status: 'received', tokenNumber: 2, createdAt: 2 },
      { _id: 'c', intake: 'self_qr', status: 'served', tokenNumber: 3, createdAt: 3 },
      { _id: 'd', intake: 'self_qr', status: 'preparing', tokenNumber: 4, createdAt: 4 },
    ]);
    expect(out.map((o) => o._id)).toEqual(['d', 'a']);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `nvm use 22 && npx vitest run src/pages/owner/__tests__/qsrIncomingStrip.test.jsx`
Expected: FAIL (`incomingSelfOrders` not exported).

- [ ] **Step 3: Implement** — add and `export` in `QsrPosPage.jsx`:

```js
const ACTIVE = new Set(['received', 'preparing', 'ready', 'pending_approval', 'payment_pending']);
export function incomingSelfOrders(orders = []) {
  return orders
    .filter((o) => o.intake === 'self_qr' && ACTIVE.has(o.status))
    .sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1));
}
```

Fetch/subscribe to orders (reuse the page's existing data source or the orders API; also listen to `order:new` socket for live arrivals), render an "Incoming (self-order)" strip from `incomingSelfOrders(orders)` — each item: `#token`, badge (PAID vs COLLECT ₹total), and for unpaid a Settle button hitting `POST /restaurants/:rid/orders/:orderId/settle`. Icons inline SVG.

- [ ] **Step 4: Run test to verify it passes**

Run: `nvm use 22 && npx vitest run src/pages/owner/__tests__/qsrIncomingStrip.test.jsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/QsrPosPage.jsx client/src/pages/owner/__tests__/qsrIncomingStrip.test.jsx
git commit -m "feat(fast-pos): incoming self-order strip with settle"
```

---

## Self-Review

- **Spec coverage:**
  - `Order.intake` enabling change → Task 1, set on create → Task 3. ✅
  - Client-side wallet (storage + screen + write points + live status) → Tasks 5, 6, 7. ✅
  - `settings.selfOrderQr.paymentMode` (schema + owner patch + public config) → Tasks 2, 4. ✅
  - Online payment flow (counter/online/both) → Task 8. ✅
  - Staff surfaces: Orders page → Task 9, token board → Task 10, Fast POS → Task 11. ✅
  - Paid-marking: online path stamps `payment.status:'paid'` (Task 8 reuses existing gateway/verify); pay-at-counter settle reuses existing endpoint (Tasks 9/11). ✅
- **Out-of-scope honored:** no server-backed wallet, no per-spot QRs, no intake-segmented reports, no tip persistence, no push. ✅
- **Placeholder scan:** every code step shows real code; anchors are exact file:line or exact function names (`createOrder`, `getKioskConfig`, `patchMe`, `getOrderStatus`, `settleCounterOrder`, `isCounterPaid`, `TokenDisplay`, `QsrPosPage`). Where a big-file edit can't be shown byte-for-byte (Tasks 7, 8, 9, 10, 11), the pure logic is extracted into a small tested helper and the wiring is described against a named anchor. ✅
- **Type consistency:** intake enum identical across Tasks 1/3; `paymentMode` enum identical across Tasks 2/4/8; wallet entry shape (`orderId/orderNumber/tokenNumber/items[{name,qty}]/total/paymentStatus/orderStatus/placedAt`) identical across Tasks 5/6/7; `paymentStatus` values `'paid'|'unpaid'` consistent (wallet) vs `payment.status` `'paid'|'pending'` (server) — the mapper in Task 7 (`recordSelfOrder`) and Task 6 refresh translate `payment.status==='paid' ? 'paid' : 'unpaid'`, so the boundary is explicit. ✅
- **Deferred verification for implementers:** Tasks 3, 4, 7, 8, 10 each contain a "confirm the exact variable/payload" note where the anchor must be read in-file before editing (e.g. `patchMe`'s settings-merge variable, TokenDisplay's order payload carrying `intake`/`payment.status`). These are real, bounded reads — not placeholders.
```
