# Delivery Rider Notifications — Phase 2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tell riders when something happens to their run, so Phase 1's dispatch split is usable in a real kitchen instead of being communicated by shouting across the counter.

**Architecture:** Three transports in descending reliability, all additive. A cookie-authenticated `/rider` Socket.IO namespace pushes live events to `rider:<riderId>`; Web Push reaches a rider whose phone is in their pocket; the existing 15 s poll stays as the floor. Server emits are funnelled through one `notifyRider` helper so no call site can forget a transport.

**Tech Stack:** Node 20 ESM + Express + Socket.IO + web-push (`server/`), React + Vite (`fleet-pwa/`).

**Spec:** `docs/superpowers/specs/2026-08-01-delivery-dispatch-rider-cash-design.md`, section "4. Rider notifications".

**Branch:** `feat/delivery-rider-notifications`, forked from `feat/delivery-dispatch-split` (Phase 1, unmerged).

## Global Constraints

- **ES modules throughout `server/`** — `import`/`export`, never `require`.
- **API error shape is `{ error: 'message' }`.**
- **Server tests: one file at a time, `MONGOMS_ARCH=arm64`.** Two Mongo test files in parallel hang on this machine.
- **No emoji in UI** — inline `<svg>` only.
- **Riders never hold a JWT in JS.** The Fleet app authenticates with the httpOnly `rb_rider_auth` cookie (`RIDER_COOKIE` in `services/cookieAuth.js`) and `credentials: 'include'`. The socket must therefore authenticate from `socket.handshake.headers.cookie`, **not** from `socket.handshake.auth.token` like the staff namespace does. Do not "fix" this by exposing the token to JS.
- **This phase touches no money code and no dispatch guards.** `deliveryDispatch.service.js` gains emit calls only — its guard logic is Phase 1's and stays as-is.
- Commit after every task.

---

## File Structure

**Create:**
- `server/src/services/riderNotify.service.js` — the one place that fans an event out to a rider (socket + push). Isolated so `assignRider`, the dispatch service and any future caller share it.
- `server/src/models/RiderPushSubscription.js` — mirrors `OwnerPushSubscription.js`.
- `server/src/controllers/riderNotify.test.js` — integration tests.
- `fleet-pwa/src/useRiderSocket.js` — socket client hook.
- `fleet-pwa/public/sw.js` — service worker (the app has none today).
- `fleet-pwa/src/push.js` — subscription helper, modelled on `client/src/utils/ownerPush.js`.

**Modify:**
- `server/src/sockets/order.socket.js` — add the `/rider` namespace beside the existing `/customer` one (line ~220).
- `server/src/services/push.service.js` — `saveRiderPushSubscription` / `sendPushToRider`.
- `server/src/controllers/order.controller.js` — `assignRider` emits assigned/unassigned.
- `server/src/services/deliveryDispatch.service.js` — emit on dispatch.
- `server/src/controllers/riderDelivery.controller.js` + `server/src/routes/riderApp.routes.js` — push-subscription endpoint.
- `fleet-pwa/src/pages/DeliveriesPage.jsx` — live refresh + new-assignment cue.
- `fleet-pwa/index.html`, `fleet-pwa/package.json` — SW registration, `socket.io-client` dep.

**Responsibility split:** the namespace owns *who is listening*; `riderNotify.service.js` owns *what reaches them*; call sites own *when*. A call site must never talk to `io` or `webpush` directly.

---

### Task 1: `/rider` socket namespace

**Files:**
- Modify: `server/src/sockets/order.socket.js`
- Test: `server/src/controllers/riderNotify.test.js` (create)

**Interfaces:**
- Produces: a `/rider` namespace. Clients connect with `withCredentials: true`; the server reads `rb_rider_auth` from the handshake cookie, verifies it, requires `role === 'rider'`, and joins `rider:<riderId>`. Exports `emitToRider(riderId, event, payload)` for Task 2.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/riderNotify.test.js`:

```js
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';

describe('rider notifications', () => {
  test('parseRiderCookie pulls the rider token out of a cookie header', async () => {
    const { parseRiderCookie } = await import('../sockets/order.socket.js');
    assert.equal(parseRiderCookie('rb_rider_auth=abc123'), 'abc123');
    assert.equal(parseRiderCookie('foo=1; rb_rider_auth=abc123; bar=2'), 'abc123');
    assert.equal(parseRiderCookie('rb_auth=staff-token'), null, 'must not match the STAFF cookie');
    assert.equal(parseRiderCookie(''), null);
    assert.equal(parseRiderCookie(undefined), null);
  });

  test('parseRiderCookie url-decodes the value', async () => {
    const { parseRiderCookie } = await import('../sockets/order.socket.js');
    assert.equal(parseRiderCookie('rb_rider_auth=a%20b'), 'a b');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/riderNotify.test.js`
Expected: FAIL — `parseRiderCookie is not a function`.

- [ ] **Step 3: Implement**

In `server/src/sockets/order.socket.js`, add the import and helper near the top:

```js
import { RIDER_COOKIE } from '../services/cookieAuth.js';

/**
 * Pull the rider JWT out of a raw Cookie header. Riders authenticate by httpOnly
 * cookie — the Fleet app never holds the token in JS — so the socket handshake
 * carries it here rather than in `auth.token` like the staff namespace.
 */
export function parseRiderCookie(cookieHeader) {
  if (!cookieHeader || typeof cookieHeader !== 'string') return null;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== RIDER_COOKIE) continue;
    try {
      return decodeURIComponent(part.slice(eq + 1).trim()) || null;
    } catch {
      return part.slice(eq + 1).trim() || null;
    }
  }
  return null;
}

/** Emit to one rider's room on the /rider namespace. No-op if io isn't registered. */
export function emitToRider(riderId, event, payload) {
  if (!_io || !riderId) return;
  _io.of('/rider').to(`rider:${riderId}`).emit(event, payload);
}
```

Then, inside `attachOrderSocket(io)` beside the `/customer` namespace:

```js
  // Rider namespace: authenticated from the httpOnly rider cookie (the Fleet app
  // has no token in JS). One room per rider so a run only reaches its own rider.
  const riderNs = io.of('/rider');
  riderNs.on('connection', (socket) => {
    const token = parseRiderCookie(socket.handshake.headers?.cookie);
    if (!token) { socket.disconnect(true); return; }
    let payload;
    try {
      payload = verifyToken(token);
    } catch {
      socket.disconnect(true);
      return;
    }
    const riderId = payload?.riderId ?? payload?.id;
    if (payload?.role !== 'rider' || !riderId) { socket.disconnect(true); return; }
    socket.join(`rider:${riderId}`);
  });
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/riderNotify.test.js`
Expected: PASS, 2 tests.

- [ ] **Step 5: Commit**

```bash
git add server/src/sockets/order.socket.js server/src/controllers/riderNotify.test.js
git commit -m "feat(fleet): cookie-authenticated /rider socket namespace"
```

---

### Task 2: `riderNotify` service + wiring

**Files:**
- Create: `server/src/services/riderNotify.service.js`
- Modify: `server/src/controllers/order.controller.js` (`assignRider`), `server/src/services/deliveryDispatch.service.js`
- Test: `server/src/controllers/riderNotify.test.js` (append)

**Interfaces:**
- Produces: `notifyRider(riderId, kind, { order, restaurantId })` where `kind ∈ 'assigned' | 'unassigned' | 'dispatched'`. Fires the socket event and (Task 4) the push. Never throws — a notification failure must not fail the assignment.

- [ ] **Step 1: Write the failing test**

Append to `server/src/controllers/riderNotify.test.js`:

```js
  test('notifyRider builds a compact payload and never throws', async () => {
    const { buildRiderEvent } = await import('../services/riderNotify.service.js');
    const order = {
      _id: 'o1', orderNumber: 'ORD-1', tokenNumber: 7, status: 'ready',
      total: 250, delivery: { address: '12 Hill Rd', riderName: 'Ravi' },
    };
    const ev = buildRiderEvent('assigned', order);
    assert.equal(ev.kind, 'assigned');
    assert.equal(ev.orderId, 'o1');
    assert.equal(ev.orderNumber, 'ORD-1');
    assert.equal(ev.tokenNumber, 7);
    assert.equal(ev.status, 'ready');
    assert.equal(ev.address, '12 Hill Rd');
    // The rider does not need the whole order document over the wire.
    assert.equal(ev.items, undefined);
  });

  test('buildRiderEvent tolerates a bare order', async () => {
    const { buildRiderEvent } = await import('../services/riderNotify.service.js');
    const ev = buildRiderEvent('unassigned', { _id: 'o2' });
    assert.equal(ev.kind, 'unassigned');
    assert.equal(ev.orderId, 'o2');
    assert.equal(ev.address, null);
  });

  test('notifyRider swallows transport errors', async () => {
    const { notifyRider } = await import('../services/riderNotify.service.js');
    // No io registered and no push configured in the test env — must resolve, not reject.
    await notifyRider('rider-1', 'assigned', { order: { _id: 'o3' }, restaurantId: 'r1' });
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/riderNotify.test.js`
Expected: FAIL — cannot find module `riderNotify.service.js`.

- [ ] **Step 3: Implement the service**

Create `server/src/services/riderNotify.service.js`:

```js
/**
 * Everything a rider is told about a run goes through here.
 *
 * Two transports: the /rider socket (instant, needs the app open) and Web Push
 * (reaches a phone in a pocket). Call sites must never touch io or webpush
 * directly — that is how one of them ends up forgotten on a new code path.
 *
 * Never throws. A rider not hearing about an assignment is bad; an assignment
 * failing because a push endpoint 410'd is worse.
 */
import { emitToRider } from '../sockets/order.socket.js';
import { sendPushToRider } from './push.service.js';

const TITLES = {
  assigned: 'New delivery assigned',
  unassigned: 'Delivery reassigned',
  dispatched: 'Delivery started',
};

/** Compact wire payload — the rider's list only needs these fields. */
export function buildRiderEvent(kind, order) {
  return {
    kind,
    orderId: order?._id?.toString?.() || order?._id || null,
    orderNumber: order?.orderNumber ?? null,
    tokenNumber: order?.tokenNumber ?? null,
    status: order?.status ?? null,
    total: order?.total ?? null,
    address: order?.delivery?.address ?? null,
    at: new Date().toISOString(),
  };
}

function pushBody(kind, ev) {
  const ref = ev.tokenNumber != null ? `#${ev.tokenNumber}` : (ev.orderNumber || 'Order');
  if (kind === 'assigned') return `${ref}${ev.address ? ` · ${ev.address}` : ''}`;
  if (kind === 'unassigned') return `${ref} is no longer yours`;
  return `${ref} is on the way`;
}

/**
 * @param {string} riderId
 * @param {'assigned'|'unassigned'|'dispatched'} kind
 * @param {{ order: object, restaurantId?: string }} ctx
 */
export async function notifyRider(riderId, kind, { order } = {}) {
  if (!riderId) return;
  const ev = buildRiderEvent(kind, order);
  try {
    emitToRider(riderId.toString?.() || riderId, `delivery:${kind}`, ev);
  } catch (err) {
    console.warn('[riderNotify] socket emit failed (non-fatal):', err?.message);
  }
  // Unassignment is the one case we do NOT push — a buzz saying "never mind"
  // while riding is noise. The socket updates the list if the app is open.
  if (kind === 'unassigned') return;
  try {
    await sendPushToRider(riderId, {
      title: TITLES[kind] || 'Delivery update',
      body: pushBody(kind, ev),
      tag: `delivery-${ev.orderId}`,
    });
  } catch (err) {
    console.warn('[riderNotify] push failed (non-fatal):', err?.message);
  }
}
```

- [ ] **Step 4: Add a temporary `sendPushToRider` stub so the service imports**

In `server/src/services/push.service.js`, append (Task 3 replaces the body):

```js
// ---------- Rider (Fleet app) notifications ----------

/** Web push to one rider's devices. Implemented in Phase 2 Task 3. */
export async function sendPushToRider(_riderId, _payload) {
  return;
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/riderNotify.test.js`
Expected: PASS, 5 tests.

- [ ] **Step 6: Wire the call sites**

In `server/src/controllers/order.controller.js`, add the import:

```js
import { notifyRider } from '../services/riderNotify.service.js';
```

In `assignRider`, in the `riderId === null` branch after `recordOrderAudit`:

```js
      if (previousRiderId) notifyRider(previousRiderId, 'unassigned', { order }).catch(() => {});
```

and capture `const previousRiderId = order.delivery.riderId;` alongside `previousName` at the top of the mutation block.

In the assign branch after `recordOrderAudit`:

```js
      notifyRider(rider._id, 'assigned', { order }).catch(() => {});
      // A reassignment silently strands the previous rider otherwise.
      if (previousRiderId && String(previousRiderId) !== String(rider._id)) {
        notifyRider(previousRiderId, 'unassigned', { order }).catch(() => {});
      }
```

In `server/src/services/deliveryDispatch.service.js`, add the import and, after the push block, notify the rider that their run is now live (so a staff-side "Send out" reaches the rider's phone):

```js
  if (by === 'staff') {
    notifyRider(order.delivery.riderId, 'dispatched', { order }).catch(() => {});
  }
```

Guard on `by === 'staff'` — a rider who tapped Picked up themselves does not need to be told.

- [ ] **Step 7: Verify Phase 1 still passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/deliveryDispatch.test.js`
Expected: PASS, 22 tests — unchanged.

- [ ] **Step 8: Commit**

```bash
git add server/src/services/riderNotify.service.js server/src/services/push.service.js \
        server/src/controllers/order.controller.js server/src/services/deliveryDispatch.service.js \
        server/src/controllers/riderNotify.test.js
git commit -m "feat(fleet): notifyRider service wired into assign/unassign/dispatch"
```

---

### Task 3: Rider push subscriptions

**Files:**
- Create: `server/src/models/RiderPushSubscription.js`
- Modify: `server/src/services/push.service.js`, `server/src/controllers/riderDelivery.controller.js`, `server/src/routes/riderApp.routes.js`
- Test: `server/src/controllers/riderNotify.test.js` (append)

**Interfaces:**
- Produces: `POST /api/v1/rider/push-subscription` (rider auth, body `{ subscription }`), `GET /api/v1/rider/push-config` returning `{ vapidPublicKey }`. `saveRiderPushSubscription(restaurantId, riderId, subscription)` and a real `sendPushToRider(riderId, { title, body, tag })`.

- [ ] **Step 1: Write the failing test**

Append to `server/src/controllers/riderNotify.test.js` — this one needs Mongo, so add a `before`/`after` pair inside a nested describe:

```js
  describe('rider push subscriptions', () => {
    let mongod, mongoose, RiderPushSubscription;
    before(async () => {
      mongoose = (await import('mongoose')).default;
      const { MongoMemoryServer } = await import('mongodb-memory-server');
      mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
      await mongoose.connect(mongod.getUri());
      RiderPushSubscription = (await import('../models/RiderPushSubscription.js')).default;
      await RiderPushSubscription.init();
    });
    after(async () => { await mongoose.disconnect(); await mongod.stop(); });

    test('saving is idempotent per endpoint', async () => {
      const { saveRiderPushSubscription } = await import('../services/push.service.js');
      const rid = new mongoose.Types.ObjectId();
      const riderId = new mongoose.Types.ObjectId();
      const sub = { endpoint: 'https://push.example/abc', keys: { p256dh: 'p', auth: 'a' } };
      await saveRiderPushSubscription(rid, riderId, sub);
      await saveRiderPushSubscription(rid, riderId, sub);
      assert.equal(await RiderPushSubscription.countDocuments({ riderId }), 1);
    });

    test('an invalid subscription is rejected', async () => {
      const { saveRiderPushSubscription } = await import('../services/push.service.js');
      await assert.rejects(
        () => saveRiderPushSubscription('r', 'x', { endpoint: 'https://e' }),
        /Invalid subscription/,
      );
    });
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/riderNotify.test.js`
Expected: FAIL — cannot find `RiderPushSubscription.js`.

- [ ] **Step 3: Create the model**

`server/src/models/RiderPushSubscription.js` — mirrors `OwnerPushSubscription.js`:

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

const RiderPushSubscriptionSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    riderId: { type: Schema.Types.ObjectId, ref: 'Rider', required: true },
    subscription: {
      endpoint: { type: String, required: true },
      keys: {
        p256dh: { type: String, required: true },
        auth: { type: String, required: true },
      },
    },
  },
  { timestamps: true }
);

RiderPushSubscriptionSchema.index({ riderId: 1 });
RiderPushSubscriptionSchema.index({ 'subscription.endpoint': 1 }, { unique: true });

export default mongoose.model('RiderPushSubscription', RiderPushSubscriptionSchema);
```

- [ ] **Step 4: Implement save + send**

In `server/src/services/push.service.js`, add the import beside the others:

```js
import RiderPushSubscriptionModel from '../models/RiderPushSubscription.js';
```

Replace the Task 2 stub block with:

```js
// ---------- Rider (Fleet app) notifications ----------

export async function saveRiderPushSubscription(restaurantId, riderId, subscription) {
  if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
    throw new Error('Invalid subscription object');
  }
  await RiderPushSubscriptionModel.findOneAndUpdate(
    { 'subscription.endpoint': subscription.endpoint },
    {
      $set: {
        restaurantId,
        riderId,
        subscription: {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.keys.p256dh, auth: subscription.keys.auth },
        },
      },
    },
    { upsert: true, new: true }
  );
}

/**
 * Web push to one rider's devices. No quiet hours: a rider is only assigned a run
 * during a shift, and a missed assignment is the failure this exists to prevent.
 */
export async function sendPushToRider(riderId, { title, body, tag = 'delivery' }) {
  if (!isPushConfigured() || !riderId) return;
  const subs = await RiderPushSubscriptionModel.find({ riderId }).lean();
  if (subs.length === 0) return;
  const payload = JSON.stringify({ title, body, tag });
  for (const doc of subs) {
    try {
      await webpush.sendNotification(
        { endpoint: doc.subscription.endpoint, keys: doc.subscription.keys },
        payload,
        URGENT_PUSH_OPTIONS
      );
    } catch (err) {
      if (err.statusCode === 410 || err.statusCode === 404) {
        await RiderPushSubscriptionModel.deleteOne({ _id: doc._id }).catch(() => {});
      } else {
        console.error('[push] rider send failed', String(riderId), err.message);
      }
    }
  }
}
```

- [ ] **Step 5: Add the endpoints**

In `server/src/controllers/riderDelivery.controller.js`:

```js
import { saveRiderPushSubscription } from '../services/push.service.js';

export async function saveRiderPush(req, res, next) {
  try {
    const { restaurantId, riderId } = req.user;
    const subscription = req.body?.subscription || req.body;
    await saveRiderPushSubscription(restaurantId, riderId, subscription);
    res.status(201).json({ ok: true });
  } catch (err) {
    if (/Invalid subscription/.test(err.message)) {
      return res.status(400).json({ error: 'Invalid subscription' });
    }
    next(err);
  }
}

export async function getRiderPushConfig(_req, res) {
  res.json({ vapidPublicKey: process.env.VAPID_PUBLIC_KEY || '' });
}
```

In `server/src/routes/riderApp.routes.js`:

```js
router.get('/push-config', requireRiderAuth, riderDeliveryController.getRiderPushConfig);
router.post('/push-subscription', requireRiderAuth, riderDeliveryController.saveRiderPush);
```

- [ ] **Step 6: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/riderNotify.test.js`
Expected: PASS, 7 tests.

- [ ] **Step 7: Commit**

```bash
git add server/src/models/RiderPushSubscription.js server/src/services/push.service.js \
        server/src/controllers/riderDelivery.controller.js server/src/routes/riderApp.routes.js \
        server/src/controllers/riderNotify.test.js
git commit -m "feat(fleet): rider push subscriptions and delivery"
```

---

### Task 4: Fleet app — live socket

**Files:**
- Modify: `fleet-pwa/package.json` (add `socket.io-client`), `fleet-pwa/src/pages/DeliveriesPage.jsx`
- Create: `fleet-pwa/src/useRiderSocket.js`

**Interfaces:**
- Consumes: the `/rider` namespace (Task 1) and `delivery:*` events (Task 2).
- Produces: `useRiderSocket(onEvent)` — connects with `withCredentials: true`, calls `onEvent(payload)` per event, cleans up on unmount.

- [ ] **Step 1: Install the dependency**

```bash
cd fleet-pwa && npm install socket.io-client@^4.8.1
```

If npm fails on this machine's disk, stop and report — do not hand-edit `package.json` without a lockfile update.

- [ ] **Step 2: Write the hook**

Create `fleet-pwa/src/useRiderSocket.js`:

```js
import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || 'http://localhost:5000';

/**
 * Live rider events. Authenticates with the httpOnly rider cookie — hence
 * withCredentials; there is no token in JS to send.
 *
 * The 15s poll in DeliveriesPage stays as the floor: sockets drop, and the app
 * must still work when this never connects.
 */
export function useRiderSocket(onEvent) {
  const handler = useRef(onEvent);
  handler.current = onEvent;

  useEffect(() => {
    const socket = io(`${SOCKET_URL}/rider`, {
      withCredentials: true,
      transports: ['websocket', 'polling'],
    });
    const fwd = (kind) => (payload) => handler.current?.({ ...payload, kind });
    const onAssigned = fwd('assigned');
    const onUnassigned = fwd('unassigned');
    const onDispatched = fwd('dispatched');
    socket.on('delivery:assigned', onAssigned);
    socket.on('delivery:unassigned', onUnassigned);
    socket.on('delivery:dispatched', onDispatched);
    return () => {
      socket.off('delivery:assigned', onAssigned);
      socket.off('delivery:unassigned', onUnassigned);
      socket.off('delivery:dispatched', onDispatched);
      socket.disconnect();
    };
  }, []);
}
```

- [ ] **Step 3: Wire it into the list**

In `fleet-pwa/src/pages/DeliveriesPage.jsx`, import `useRiderSocket` and add below the existing poll effect:

```jsx
  // Live: refetch immediately on any event, and flag a new assignment so the
  // rider notices without reading the screen.
  const [flash, setFlash] = useState(null);
  useRiderSocket((ev) => {
    fetchOrders();
    if (ev?.kind === 'assigned') {
      setFlash(ev.tokenNumber != null ? `#${ev.tokenNumber}` : (ev.orderNumber || 'New order'));
      setTimeout(() => setFlash(null), 6000);
    }
  });
```

and render the cue at the top of `<main>`:

```jsx
        {flash && (
          <div className="mb-4 rounded-xl border-2 border-amber-400 bg-amber-50 px-4 py-3 text-center font-semibold text-amber-800">
            New delivery assigned — {flash}
          </div>
        )}
```

- [ ] **Step 4: Verify**

Start the API and the Fleet app, log in as a rider, assign that rider an order from the dashboard, and confirm the list updates within a second without waiting for the 15 s poll, and the amber banner appears.

- [ ] **Step 5: Commit**

```bash
git add fleet-pwa/package.json fleet-pwa/package-lock.json fleet-pwa/src/useRiderSocket.js \
        fleet-pwa/src/pages/DeliveriesPage.jsx
git commit -m "feat(fleet): live rider socket with new-assignment cue"
```

---

### Task 5: Fleet app — Web Push

**Files:**
- Create: `fleet-pwa/public/sw.js`, `fleet-pwa/src/push.js`
- Modify: `fleet-pwa/src/pages/DeliveriesPage.jsx` (enable-notifications prompt), `fleet-pwa/src/api.js`

**Interfaces:**
- Consumes: `GET /rider/push-config`, `POST /rider/push-subscription` (Task 3).
- Produces: a registered service worker that renders `push` events.

**Note:** the Fleet app has **no service worker today** — no `public/` directory and no `vite-plugin-pwa`. A plain hand-written SW in `public/` is enough here; do not pull in `vite-plugin-pwa` for this, as it would also add a precache manifest and an update lifecycle this app has never had.

- [ ] **Step 1: Write the service worker**

Create `fleet-pwa/public/sw.js`:

```js
/* Fleet rider service worker — push display only, no precaching. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
  const title = data.title || 'Delivery update';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || '',
      tag: data.tag || 'delivery',
      renotify: true,
      vibrate: [200, 100, 200],
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) if ('focus' in c) return c.focus();
      return self.clients.openWindow('/');
    })
  );
});
```

- [ ] **Step 2: Write the subscription helper**

Create `fleet-pwa/src/push.js`, modelled on `client/src/utils/ownerPush.js` but taking the VAPID key from the server (the Fleet app has no `VITE_VAPID_PUBLIC_KEY`):

```js
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; ++i) out[i] = raw.charCodeAt(i);
  return out;
}

export function isPushSupported() {
  return typeof Notification !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window;
}

export function pushPermission() {
  return typeof Notification !== 'undefined' ? Notification.permission : 'denied';
}

/** Ask, subscribe, and register with the server. Returns {ok} or {ok:false,error}. */
export async function enableRiderPush(getConfig, postSubscription) {
  if (!isPushSupported()) return { ok: false, error: 'Not supported on this device' };
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return { ok: false, error: 'Permission denied' };

  const { vapidPublicKey } = await getConfig();
  if (!vapidPublicKey) return { ok: false, error: 'Push not configured on the server' };

  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  const existing = await reg.pushManager.getSubscription();
  const sub = existing || await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
  });
  const json = sub.toJSON ? sub.toJSON() : null;
  if (!json?.keys?.p256dh || !json?.keys?.auth) return { ok: false, error: 'Invalid subscription' };
  await postSubscription(json);
  return { ok: true };
}
```

- [ ] **Step 3: Add the API calls**

In `fleet-pwa/src/api.js`:

```js
export function getPushConfig() {
  return fetch(`${baseURL}/rider/push-config`, { credentials: 'include' }).then((r) => r.json());
}

export function savePushSubscription(subscription) {
  return fetch(`${baseURL}/rider/push-subscription`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ subscription }),
  }).then((r) => r.json());
}
```

- [ ] **Step 4: Add the prompt**

In `DeliveriesPage.jsx` header area, show a one-tap enable when permission is `default`:

```jsx
        {isPushSupported() && pushPermission() === 'default' && (
          <button
            type="button"
            onClick={() => enableRiderPush(getPushConfig, savePushSubscription)
              .then((r) => { if (!r.ok) setError(r.error); else setPushOn(true); })}
            className="mt-2 w-full rounded-lg bg-primary-600 px-3 py-2 text-sm font-medium text-white"
          >
            Turn on delivery alerts
          </button>
        )}
```

with `const [pushOn, setPushOn] = useState(false);` and the imports.

- [ ] **Step 5: Verify on a real phone**

Desktop browsers will subscribe, but the case that matters is a rider's phone with the app backgrounded. Assign an order and confirm the notification arrives with the app closed.

- [ ] **Step 6: Commit**

```bash
git add fleet-pwa/public/sw.js fleet-pwa/src/push.js fleet-pwa/src/api.js fleet-pwa/src/pages/DeliveriesPage.jsx
git commit -m "feat(fleet): rider web push with service worker"
```

---

## Final verification

- [ ] Server suites, one at a time:

```bash
cd server
for f in src/controllers/riderNotify.test.js src/controllers/deliveryDispatch.test.js \
         src/controllers/orderAuditInstrumentation.test.js src/controllers/settleDeliveryOrder.test.js; do
  echo "── $f"; MONGOMS_ARCH=arm64 node --test "$f" || echo "FAILED: $f";
done
```

- [ ] Money code untouched: `git diff main --stat -- server/src/services/cashPosition.service.js server/src/services/drawerClose.service.js` must be empty.
- [ ] Phase 1 dispatch guards unchanged: `deliveryDispatch.test.js` still 22/22.
- [ ] Manual: two browsers — dashboard and Fleet app — assign, reassign, unassign, Send out. Each should reach the rider within a second.

## Notes for the implementer

- **Unassignment deliberately does not push.** A buzz saying "never mind" while riding is noise; the socket handles it when the app is open. Do not "fix" this.
- **Reassignment notifies both riders** — the new one and the one who lost it. Missing the second is how a rider ends up delivering an order that is no longer theirs.
- **Do not add quiet hours to `sendPushToRider`.** `sendPushForOrder` has them for customers; a rider is only assigned during a shift, and suppressing a 23:30 assignment defeats the feature.
