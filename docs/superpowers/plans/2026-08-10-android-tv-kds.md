# Android TV KDS Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put the KDS on an Android TV as a real installed app that pairs once and never asks for a password.

**Architecture:** A Trusted Web Activity renders the existing `/kitchen` route in Chrome, so KDS changes ship with the normal web deploy. The TV authenticates as a *device*, not a user, using a long-lived token minted by the pairing flow the print agent already uses — generalised with a `deviceKind` rather than copied a third time. The device token is accepted on exactly the six routes the KDS calls.

**Tech Stack:** Node/Express + Mongoose (server), React + Vite (dashboard), Kotlin 2.0 / AGP 8.5 / Gradle 8.7 (Android), `androidx.browser` TrustedWebActivityIntentBuilder.

**Spec:** `docs/superpowers/specs/2026-08-10-android-tv-kds-design.md`

## Global Constraints

- Server is **ES modules** (`"type": "module"`) — use `import`/`export`.
- Server tests: `node --test`, run with `MONGOMS_ARCH=arm64` on this machine.
- Client tests: `npx vitest run` from `client/`.
- Android minSdk **24**, target **34**. Kotlin 2.0, AGP 8.5, Gradle 8.7.
- API error shape is `{ error: 'message' }`.
- **No emoji in UI** — inline `<svg>` only.
- Device tokens have **no expiry**; revocation is the only control. Same contract as `printAgents[].token`.
- Existing print-agent pairing must keep working unchanged — `deviceKind` defaults to `'print_agent'`.
- Do not push to `origin/main` without explicit per-time approval.

## File Structure

| File | Responsibility |
|---|---|
| `server/src/models/PairingSession.js` | add `deviceKind` |
| `server/src/models/Restaurant.js` | add `kdsDevices[]` subdoc |
| `server/src/controllers/pairing.controller.js` | branch start/claim on `deviceKind` |
| `server/src/middleware/deviceAuth.middleware.js` | **new** — authenticate a device, scope to KDS routes |
| `server/src/routes/pairing.routes.js` | KDS pair-start route |
| `server/src/routes/order.routes.js` | accept device auth on the six KDS routes |
| `server/src/sockets/order.socket.js` | accept `kdsToken` in the handshake |
| `client/src/pages/owner/settings/*` | pair-a-screen UI, list, revoke |
| `client/src/index.css` | `:focus-visible` rings |
| `print-agent-android/tv-kds/` | **new module** — TWA host + pairing screen |

---

### Task 1: `deviceKind` on pairing, `kdsDevices[]` on the restaurant

**Files:**
- Modify: `server/src/models/PairingSession.js`
- Modify: `server/src/models/Restaurant.js` (after the `printAgents` block, ~line 600)
- Test: `server/src/models/kdsDevice.model.test.js` (create)

**Interfaces:**
- Produces: `PairingSession.deviceKind: 'print_agent' | 'kds'` (default `'print_agent'`); `Restaurant.kdsDevices[]` with `{ token, deviceId, deviceLabel, platform, version, lastSeenAt, createdAt }`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/models/kdsDevice.model.test.js
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('KDS device model', () => {
  let mongod, Restaurant, PairingSession;
  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('./Restaurant.js')).default;
    PairingSession = (await import('./PairingSession.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  test('a pairing session defaults to print_agent so existing pairings are untouched', async () => {
    const s = await PairingSession.create({
      restaurantId: new mongoose.Types.ObjectId(), shortCode: 'ABC234',
      agentToken: 't', expiresAt: new Date(Date.now() + 60000),
    });
    assert.equal(s.deviceKind, 'print_agent');
  });

  test('a pairing session can be marked as a kitchen screen', async () => {
    const s = await PairingSession.create({
      restaurantId: new mongoose.Types.ObjectId(), shortCode: 'ABC235',
      agentToken: 't', deviceKind: 'kds', expiresAt: new Date(Date.now() + 60000),
    });
    assert.equal(s.deviceKind, 'kds');
  });

  test('a restaurant holds paired kitchen screens separately from print agents', async () => {
    const r = await Restaurant.create({
      name: 'KDS Cafe', slug: 'kds-' + Date.now(), orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      kdsDevices: [{ token: 'tok-1', deviceId: 'dev-1', deviceLabel: 'Kitchen TV', platform: 'android_tv', version: '1.0.0' }],
    });
    assert.equal(r.kdsDevices.length, 1);
    assert.equal(r.kdsDevices[0].deviceId, 'dev-1');
    assert.equal(r.printAgents.length, 0, 'must not land in printAgents');
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/models/kdsDevice.model.test.js`
Expected: FAIL — `deviceKind` is `undefined`, `kdsDevices` is stripped by strict mode.

- [ ] **Step 3: Add the fields**

In `PairingSession.js`, after `restaurantId`:

```js
    /**
     * What kind of device this code will pair. Defaults to print_agent so every
     * existing row and every already-shipped agent build keeps working.
     */
    deviceKind: { type: String, enum: ['print_agent', 'kds'], default: 'print_agent', index: true },
```

In `Restaurant.js`, immediately after the `printAgents` block:

```js
    /**
     * Paired kitchen screens (Android TV). Deliberately NOT reused from printAgents[]:
     * the two kinds are listed, authorised and revoked differently, and printerKeys is
     * meaningless for a screen. Shapes mirror each other so one Settings component can
     * render both.
     *
     * Security note: token is plaintext for parity with printAgents[].token.
     * TODO(print-agent-v2): hash at rest alongside that migration.
     */
    kdsDevices: {
      type: [{
        _id: false,
        token: { type: String, required: true },
        deviceId: { type: String },
        deviceLabel: { type: String, maxlength: 80 },
        platform: { type: String, enum: ['android_tv'] },
        version: { type: String, maxlength: 64 },
        lastSeenAt: { type: Date },
        createdAt: { type: Date, default: Date.now },
      }],
      default: undefined,
    },
```

- [ ] **Step 4: Run the test — it should pass**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/models/kdsDevice.model.test.js`
Expected: PASS (3/3)

- [ ] **Step 5: Commit**

```bash
git add server/src/models/PairingSession.js server/src/models/Restaurant.js server/src/models/kdsDevice.model.test.js
git commit -m "feat(kds): pairing sessions carry a device kind, restaurants hold paired screens"
```

---

### Task 2: Pair a kitchen screen

**Files:**
- Modify: `server/src/controllers/pairing.controller.js`
- Modify: `server/src/routes/pairing.routes.js`
- Test: `server/src/controllers/kdsPairing.test.js` (create)

**Interfaces:**
- Consumes: `PairingSession.deviceKind`, `Restaurant.kdsDevices[]` (Task 1).
- Produces: `POST /restaurants/me/kds/pair/start` → `{ pairingId, shortCode, expiresAt }`; `POST /kds/pair/claim` with `{ code, deviceId, platform: 'android_tv', appVersion }` → `{ token, serverUrl }`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/kdsPairing.test.js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('KDS pairing', () => {
  let mongod, app, Restaurant, PairingSession, restaurant;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    PairingSession = (await import('../models/PairingSession.js')).default;
    const { startKdsPairing, claimKdsPairing } = await import('./pairing.controller.js');
    app = express();
    app.use(express.json());
    app.post('/start', (req, _res, next) => { req.user = { restaurantId: String(restaurant._id), role: 'owner' }; next(); }, startKdsPairing);
    app.post('/claim', claimKdsPairing);
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), PairingSession.deleteMany({})]);
    restaurant = await Restaurant.create({
      name: 'KDS Cafe', slug: 'kds-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
    });
  });

  test('start issues a 6-character code marked as a kitchen screen', async () => {
    const res = await request(app).post('/start').send({ deviceLabel: 'Kitchen TV' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.match(res.body.shortCode.replace('-', ''), /^[0-9A-Z]{6}$/);
    const s = await PairingSession.findById(res.body.pairingId).lean();
    assert.equal(s.deviceKind, 'kds');
  });

  test('claim mints a token and stores the screen, not a print agent', async () => {
    const started = await request(app).post('/start').send({ deviceLabel: 'Kitchen TV' });
    const res = await request(app).post('/claim')
      .send({ code: started.body.shortCode, deviceId: 'tv-1', platform: 'android_tv', appVersion: '1.0.0' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.ok(res.body.token, 'a device token is returned');

    const r = await Restaurant.findById(restaurant._id).lean();
    assert.equal(r.kdsDevices.length, 1);
    assert.equal(r.kdsDevices[0].token, res.body.token);
    assert.equal(r.kdsDevices[0].deviceLabel, 'Kitchen TV');
    assert.equal((r.printAgents || []).length, 0, 'a screen must never land in printAgents');
  });

  test('a print-agent code cannot be claimed as a screen', async () => {
    const s = await PairingSession.create({
      restaurantId: restaurant._id, shortCode: 'PRNT23', agentToken: 't',
      deviceKind: 'print_agent', expiresAt: new Date(Date.now() + 60000),
    });
    const res = await request(app).post('/claim')
      .send({ code: s.shortCode, deviceId: 'tv-1', platform: 'android_tv' });
    assert.equal(res.status, 404, 'wrong device kind must not pair');
  });

  test('a second claim with the same deviceId is idempotent, not a duplicate', async () => {
    const started = await request(app).post('/start').send({});
    const body = { code: started.body.shortCode, deviceId: 'tv-1', platform: 'android_tv' };
    const first = await request(app).post('/claim').send(body);
    const second = await request(app).post('/claim').send(body);
    assert.equal(second.status, 200);
    assert.equal(second.body.token, first.body.token);
    const r = await Restaurant.findById(restaurant._id).lean();
    assert.equal(r.kdsDevices.length, 1, 'one device, not two');
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/kdsPairing.test.js`
Expected: FAIL — `startKdsPairing` is not exported.

- [ ] **Step 3: Implement both handlers**

Append to `server/src/controllers/pairing.controller.js`:

```js
/**
 * POST /api/v1/restaurants/me/kds/pair/start
 * Auth: requireOwnerOrManager
 * Body: { deviceLabel?: string }
 *
 * Same machinery as the print-agent pairing — only the deviceKind differs, so a
 * screen code can never pair a printer and vice versa.
 */
export async function startKdsPairing(req, res, next) {
  try {
    const restaurantId = req.user?.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });
    const deviceLabel = String(req.body?.deviceLabel || '').trim().slice(0, 80) || undefined;

    let session = null;
    for (let attempt = 0; attempt < 5 && !session; attempt++) {
      try {
        session = await PairingSession.create({
          restaurantId,
          shortCode: generateShortCode(),
          agentToken: randomUUID(),
          deviceKind: 'kds',
          deviceLabel,
          expiresAt: new Date(Date.now() + PAIRING_TTL_MS),
        });
      } catch (err) {
        if (err?.code === 11000) continue;
        throw err;
      }
    }
    if (!session) return res.status(500).json({ error: 'Could not allocate a unique pairing code' });

    res.json({
      pairingId: session._id.toString(),
      shortCode: formatShortCode(session.shortCode),
      expiresAt: session.expiresAt,
    });
  } catch (err) { next(err); }
}

/**
 * POST /api/v1/kds/pair/claim
 * Unauthenticated; rate-limited at the route layer.
 * Body: { code, deviceId, platform: 'android_tv', appVersion? }
 */
export async function claimKdsPairing(req, res, next) {
  try {
    const { code: rawCode, deviceId, platform, appVersion } = req.body || {};
    if (!rawCode || !deviceId || platform !== 'android_tv') {
      return res.status(400).json({ error: 'code, deviceId, and platform are required' });
    }
    const code = normalizeShortCode(rawCode);
    const now = new Date();

    const claimed = await PairingSession.findOneAndUpdate(
      { shortCode: code, deviceKind: 'kds', expiresAt: { $gt: now }, status: 'pending' },
      { $set: { status: 'claimed', claimedByAgentId: deviceId, claimedAt: now } },
      { new: true },
    );

    if (claimed) {
      await Restaurant.updateOne(
        { _id: claimed.restaurantId },
        {
          $push: {
            kdsDevices: {
              token: claimed.agentToken,
              deviceId,
              deviceLabel: claimed.deviceLabel,
              platform: 'android_tv',
              version: String(appVersion || '').slice(0, 64) || undefined,
              createdAt: now,
              lastSeenAt: null,
            },
          },
        },
      );
      return res.json({ token: claimed.agentToken, serverUrl: publicServerUrl() });
    }

    // Lost the race, or the code is wrong/expired. A retry from the SAME device is
    // idempotent — a TV that missed our response must not end up unpairable.
    const existing = await PairingSession.findOne({
      shortCode: code, deviceKind: 'kds', expiresAt: { $gt: now },
    }).lean();
    if (existing && existing.status === 'claimed' && existing.claimedByAgentId === deviceId) {
      return res.json({ token: existing.agentToken, serverUrl: publicServerUrl() });
    }
    return res.status(404).json({ error: 'That code is not valid. Ask for a new one.' });
  } catch (err) { next(err); }
}
```

`claimKdsPairing` must not double-push on an idempotent retry — the `$push` only runs on the winning branch, so the second call returns the existing token without touching `kdsDevices`.

- [ ] **Step 4: Run the test — it should pass**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/kdsPairing.test.js`
Expected: PASS (4/4)

- [ ] **Step 5: Register the routes**

In `server/src/routes/pairing.routes.js`, alongside the print-agent routers already there. The existing routers are mounted under `/api/v1/restaurants/me/print-agent` and `/api/v1/print-agent`, so KDS pairing needs **its own two routers** — a kitchen screen must not be paired through a `print-agent` URL:

```js
const CLAIM_RATE_LIMIT = {
  windowMs: 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too_many_requests' },
};
const claimRateLimit = rateLimit(CLAIM_RATE_LIMIT);
const kdsClaimRateLimit = rateLimit(CLAIM_RATE_LIMIT);

/** Authenticated start — mounted under /api/v1/restaurants/me/kds in app.js */
export const restaurantKdsRouter = express.Router();
restaurantKdsRouter.post('/pair/start', requireOwnerOrManager, startKdsPairing);

/** Public claim — mounted under /api/v1/kds in app.js */
export const publicKdsRouter = express.Router();
publicKdsRouter.post('/pair/claim', kdsClaimRateLimit, claimKdsPairing);
```

Separate limiter instances so a print agent retrying its claim cannot spend a TV's budget — both sit behind one restaurant NAT IP.

Add `startKdsPairing, claimKdsPairing` to the existing import from `../controllers/pairing.controller.js`, and mount the new routers in `server/src/app.js` next to the existing pairing mounts (~lines 325-326):

```js
app.use('/api/v1/restaurants/me/kds', restaurantKdsRouter);
app.use('/api/v1/kds', publicKdsRouter);
```

Final paths: `POST /api/v1/restaurants/me/kds/pair/start` and `POST /api/v1/kds/pair/claim` — matching the Interfaces block above, which Tasks 5 and 7 code against.

- [ ] **Step 6: Confirm print-agent pairing still passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/pairing.controller.test.js src/controllers/kdsPairing.test.js`
Expected: PASS — the existing suite is untouched.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/pairing.controller.js server/src/routes/pairing.routes.js server/src/controllers/kdsPairing.test.js
git commit -m "feat(kds): pair a kitchen screen with a short code"
```

---

### Task 3: Device auth, scoped to the KDS surface

**Files:**
- Create: `server/src/middleware/deviceAuth.middleware.js`
- Test: `server/src/middleware/deviceAuth.middleware.test.js`

**Interfaces:**
- Consumes: `Restaurant.kdsDevices[]` (Task 1).
- Produces: `allowKdsDevice` — Express middleware. On a valid `Authorization: Bearer <deviceToken>` it sets `req.device = { restaurantId, deviceId, kind: 'kds' }` and `req.user = { restaurantId, role: 'kds_device' }`, then calls `next()`. With no device token it calls `next()` untouched so normal user auth still runs.

- [ ] **Step 1: Write the failing test**

```js
// server/src/middleware/deviceAuth.middleware.test.js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('allowKdsDevice', () => {
  let mongod, app, Restaurant, restaurant;

  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    const { allowKdsDevice } = await import('./deviceAuth.middleware.js');
    app = express();
    app.get('/probe', allowKdsDevice, (req, res) => res.json({ device: req.device || null }));
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
    restaurant = await Restaurant.create({
      name: 'KDS Cafe', slug: 'kds-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      kdsDevices: [{ token: 'good-token', deviceId: 'tv-1', platform: 'android_tv' }],
    });
  });

  test('a paired screen is recognised', async () => {
    const res = await request(app).get('/probe').set('Authorization', 'Bearer good-token');
    assert.equal(res.status, 200);
    assert.equal(res.body.device.deviceId, 'tv-1');
    assert.equal(res.body.device.restaurantId, String(restaurant._id));
  });

  test('an unknown token is not a device — the request falls through to user auth', async () => {
    const res = await request(app).get('/probe').set('Authorization', 'Bearer nope');
    assert.equal(res.status, 200);
    assert.equal(res.body.device, null);
  });

  test('a revoked screen stops being recognised immediately', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $pull: { kdsDevices: { deviceId: 'tv-1' } } });
    const res = await request(app).get('/probe').set('Authorization', 'Bearer good-token');
    assert.equal(res.body.device, null);
  });

  test('lastSeenAt is stamped so the dashboard can show the screen as live', async () => {
    await request(app).get('/probe').set('Authorization', 'Bearer good-token');
    await new Promise((r) => setTimeout(r, 50));
    const r = await Restaurant.findById(restaurant._id).lean();
    assert.ok(r.kdsDevices[0].lastSeenAt, 'lastSeenAt should be set');
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/middleware/deviceAuth.middleware.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

```js
// server/src/middleware/deviceAuth.middleware.js
import Restaurant from '../models/Restaurant.js';

/**
 * Authenticate a paired KITCHEN SCREEN, not a user.
 *
 * A TV is unattended: a 24h user JWT would drop it out mid-service and someone
 * would retype a password on a shared screen with a remote. So it carries a
 * long-lived device token instead, revocable per screen from the dashboard.
 *
 * This middleware never rejects. An unrecognised token simply is not a device, and
 * the request falls through to normal user auth — so mounting it in front of a
 * route cannot break that route for staff.
 *
 * Scope is enforced by WHERE this is mounted: only the six routes the KDS calls.
 * Nothing here grants access to settings, menus, reports or the cash register.
 */
export async function allowKdsDevice(req, _res, next) {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) return next();
    const token = header.slice(7);
    if (!token) return next();

    const restaurant = await Restaurant.findOne({ 'kdsDevices.token': token })
      .select('_id kdsDevices')
      .lean();
    if (!restaurant) return next();

    const device = (restaurant.kdsDevices || []).find((d) => d.token === token);
    if (!device) return next();

    req.device = { restaurantId: String(restaurant._id), deviceId: device.deviceId, kind: 'kds' };
    // Downstream controllers read req.user.restaurantId via assertRestaurantMatch.
    req.user = { restaurantId: String(restaurant._id), role: 'kds_device', id: `kds:${device.deviceId}` };

    // Fire-and-forget liveness, mirroring the print agent's socket heartbeat.
    Restaurant.updateOne(
      { _id: restaurant._id, 'kdsDevices.token': token },
      { $set: { 'kdsDevices.$.lastSeenAt': new Date() } },
    ).catch(() => {});

    return next();
  } catch (err) { return next(err); }
}
```

- [ ] **Step 4: Run the test — it should pass**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/middleware/deviceAuth.middleware.test.js`
Expected: PASS (4/4)

- [ ] **Step 5: Commit**

```bash
git add server/src/middleware/deviceAuth.middleware.js server/src/middleware/deviceAuth.middleware.test.js
git commit -m "feat(kds): authenticate a paired screen as a device"
```

---

### Task 4: Let the six KDS routes accept a screen

**Files:**
- Modify: `server/src/routes/order.routes.js`
- Test: `server/src/routes/kdsRouteScope.test.js` (create)

**Interfaces:**
- Consumes: `allowKdsDevice` (Task 3).
- Produces: the six routes below accept either a user JWT or a device token. Every other route rejects a device token.

The six, verified against what the KDS actually calls (`useKitchenOrders.js:23`, `pages/kitchen/**`):

| Method | Route |
|---|---|
| GET | `/restaurants/:rid/orders` |
| GET | `/restaurants/:rid/riders` |
| POST | `/restaurants/:rid/orders/bulk-status` |
| POST | `/restaurants/:rid/orders/mark-cafe-items-done` |
| POST | `/restaurants/:rid/orders/wave-done-batch` |
| PATCH | `/restaurants/:rid/orders/:orderId/kitchen-reject` |

- [ ] **Step 1: Write the failing test**

```js
// server/src/routes/kdsRouteScope.test.js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

/**
 * A TV lifted from a kitchen must not become a way into the books. The device token
 * opens exactly the board's own routes and nothing else.
 */
describe('KDS device route scope', () => {
  let mongod, app, Restaurant, restaurant, token;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    process.env.JWT_SECRET = 'x'.repeat(40);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    app = (await import('../app.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
    token = 'kds-token-1';
    restaurant = await Restaurant.create({
      name: 'KDS Cafe', slug: 'kds-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      kdsDevices: [{ token, deviceId: 'tv-1', platform: 'android_tv' }],
    });
  });

  const auth = (r) => r.set('Authorization', `Bearer ${token}`);

  test('the board can read its orders', async () => {
    const res = await auth(request(app).get(`/api/v1/restaurants/${restaurant._id}/orders`));
    assert.notEqual(res.status, 401, 'a paired screen must be able to read the board');
    assert.notEqual(res.status, 403);
  });

  test('the board cannot read the cash register', async () => {
    const res = await auth(request(app).get(`/api/v1/restaurants/${restaurant._id}/shifts/current`));
    assert.ok(res.status === 401 || res.status === 403, `expected rejection, got ${res.status}`);
  });

  test('the board cannot change settings', async () => {
    const res = await auth(request(app).patch('/api/v1/restaurants/me/settings').send({ gstRatePercent: 0 }));
    assert.ok(res.status === 401 || res.status === 403, `expected rejection, got ${res.status}`);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/routes/kdsRouteScope.test.js`
Expected: FAIL — the orders read returns 401; the device token is not accepted anywhere yet.

- [ ] **Step 3: Mount `allowKdsDevice` in front of `authenticate` on those six routes only**

In `server/src/routes/order.routes.js`, import it and insert it before the existing auth guard on each of the six. For example:

```js
import { allowKdsDevice } from '../middleware/deviceAuth.middleware.js';

// ...
router.get('/:restaurantId/orders', allowKdsDevice, requireKitchen, orderController.listOrders);
```

`allowKdsDevice` populates `req.user` for a recognised device, so the existing role guard sees `role: 'kds_device'`. Add that role to the kitchen guard's allow-list in `server/src/middleware/auth.middleware.js` — a screen is exactly a kitchen client.

Repeat for `bulk-status`, `mark-cafe-items-done`, `wave-done-batch`, `kitchen-reject`, and the riders route in its own router file. **Do not** mount it globally.

- [ ] **Step 4: Run the test — it should pass**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/routes/kdsRouteScope.test.js`
Expected: PASS (3/3)

- [ ] **Step 5: Run the whole order/auth suite for regressions**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/routes/*.test.js src/middleware/*.test.js`
Expected: no new failures.

- [ ] **Step 6: Commit**

```bash
git add server/src/routes/order.routes.js server/src/middleware/auth.middleware.js server/src/routes/kdsRouteScope.test.js
git commit -m "feat(kds): the six board routes accept a paired screen, nothing else does"
```

---

### Task 5: Dashboard — pair, list and revoke a screen

**Files:**
- Create: `client/src/components/owner/PairKitchenScreenModal.jsx`
- Create: `client/src/components/owner/PairedScreensList.jsx`
- Modify: `client/src/api/printAgent.js` (add the three KDS calls beside the print-agent ones)
- Modify: `client/src/pages/owner/settings/settingsCategories.jsx` (surface both in the devices section)
- Test: `client/src/components/owner/__tests__/pairedScreensList.test.jsx`

**Interfaces:**
- Consumes: `POST /restaurants/me/kds/pair/start` (Task 2), `GET/DELETE /restaurants/me/kds-devices` (added below).
- Produces: `startKdsPairing()`, `listKdsDevices()`, `revokeKdsDevice(deviceId)` in `client/src/api/printAgent.js`.

- [ ] **Step 1: Add the list + revoke endpoints**

In `server/src/controllers/restaurant.controller.js`, beside `getPrintAgentStatus`:

```js
/** GET /restaurants/me/kds-devices — paired screens with liveness. */
export async function getKdsDevices(req, res, next) {
  try {
    const r = await Restaurant.findById(req.user.restaurantId).select('kdsDevices').lean();
    const STALE_MS = 90 * 1000;
    const devices = (r?.kdsDevices || []).map((d) => ({
      deviceId: d.deviceId,
      deviceLabel: d.deviceLabel || 'Kitchen screen',
      version: d.version || null,
      lastSeenAt: d.lastSeenAt || null,
      connected: !!d.lastSeenAt && Date.now() - new Date(d.lastSeenAt).getTime() < STALE_MS,
    }));
    res.json({ devices, total: devices.length });
  } catch (err) { next(err); }
}

/** DELETE /restaurants/me/kds-devices/:deviceId — revoke one screen. */
export async function revokeKdsDevice(req, res, next) {
  try {
    await Restaurant.updateOne(
      { _id: req.user.restaurantId },
      { $pull: { kdsDevices: { deviceId: req.params.deviceId } } },
    );
    res.json({ ok: true });
  } catch (err) { next(err); }
}
```

Register both in `server/src/routes/restaurant.routes.js` with `requireOwnerOrManager`.

- [ ] **Step 2: Write the failing component test**

```jsx
// client/src/components/owner/__tests__/pairedScreensList.test.jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import PairedScreensList from '../PairedScreensList.jsx';

describe('PairedScreensList', () => {
  const devices = [
    { deviceId: 'tv-1', deviceLabel: 'Kitchen TV', version: '1.0.0', connected: true, lastSeenAt: new Date().toISOString() },
    { deviceId: 'tv-2', deviceLabel: 'Pass TV', version: '1.0.0', connected: false, lastSeenAt: null },
  ];

  it('shows each screen and whether it is live', () => {
    render(<PairedScreensList devices={devices} onRevoke={vi.fn()} />);
    expect(screen.getByText('Kitchen TV')).toBeInTheDocument();
    expect(screen.getByText('Pass TV')).toBeInTheDocument();
    expect(screen.getByText(/live/i)).toBeInTheDocument();
    expect(screen.getByText(/offline/i)).toBeInTheDocument();
  });

  it('revokes the screen the operator picked, not the first one', () => {
    const onRevoke = vi.fn();
    render(<PairedScreensList devices={devices} onRevoke={onRevoke} />);
    fireEvent.click(screen.getAllByRole('button', { name: /remove/i })[1]);
    expect(onRevoke).toHaveBeenCalledWith('tv-2');
  });

  it('says so when no screen is paired yet', () => {
    render(<PairedScreensList devices={[]} onRevoke={vi.fn()} />);
    expect(screen.getByText(/no kitchen screen paired/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 3: Run it and watch it fail**

Run: `cd client && npx vitest run src/components/owner/__tests__/pairedScreensList.test.jsx`
Expected: FAIL — component does not exist.

- [ ] **Step 4: Implement the list**

```jsx
// client/src/components/owner/PairedScreensList.jsx
/**
 * Paired kitchen screens. Mirrors PairedDevicesList (print agents) deliberately —
 * an owner should learn one interaction for both device kinds.
 */
export default function PairedScreensList({ devices = [], onRevoke }) {
  if (devices.length === 0) {
    return <p className="text-[13px] text-gray-500">No kitchen screen paired yet.</p>;
  }
  return (
    <ul className="divide-y divide-gray-100">
      {devices.map((d) => (
        <li key={d.deviceId} className="flex items-center justify-between py-2.5">
          <span>
            <span className="text-sm font-medium text-gray-900">{d.deviceLabel}</span>
            <span className="ml-2 text-[12px] text-gray-400">{d.version ? `v${d.version}` : ''}</span>
            <span className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
              d.connected ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-500'
            }`}>
              {d.connected ? 'Live' : 'Offline'}
            </span>
          </span>
          <button
            type="button"
            onClick={() => onRevoke(d.deviceId)}
            aria-label={`Remove ${d.deviceLabel}`}
            className="rounded-lg px-3 py-1.5 text-[12px] font-semibold text-red-700 hover:bg-red-50"
          >
            Remove
          </button>
        </li>
      ))}
    </ul>
  );
}
```

- [ ] **Step 5: Run the test — it should pass**

Run: `cd client && npx vitest run src/components/owner/__tests__/pairedScreensList.test.jsx`
Expected: PASS (3/3)

- [ ] **Step 6: Add the pairing modal and wire it into Settings**

`PairKitchenScreenModal.jsx` mirrors `PairNewDeviceModal` — calls `startKdsPairing()`, shows the returned `shortCode` in large type with a countdown to `expiresAt`, and polls `listKdsDevices()` every 3s until the count rises, then closes. Reuse the existing modal's countdown and polling code rather than writing new ones.

In `settingsCategories.jsx`, render `PairedScreensList` + a "Pair a kitchen screen" button in the same devices section that already holds the print agents.

- [ ] **Step 7: Build and commit**

```bash
cd client && npx vite build
git add client/src/components/owner/PairKitchenScreenModal.jsx client/src/components/owner/PairedScreensList.jsx client/src/components/owner/__tests__/pairedScreensList.test.jsx client/src/api/printAgent.js client/src/pages/owner/settings/settingsCategories.jsx server/src/controllers/restaurant.controller.js server/src/routes/restaurant.routes.js
git commit -m "feat(kds): pair, list and revoke kitchen screens from Settings"
```

---

### Task 6: Visible focus for D-pad navigation

**Files:**
- Modify: `client/src/index.css`
- Test: manual — the KDS board with a keyboard.

**Interfaces:** none.

- [ ] **Step 1: Add the focus ring**

The remote drives focus, and focus is currently invisible on the board, which makes D-pad navigation guesswork. `:focus-visible` only shows for keyboard/D-pad, so mouse and touch are unaffected.

```css
/* A TV is driven by a D-pad when the mouse goes missing. Without a visible ring,
   navigating the board is guesswork. :focus-visible keeps mouse/touch untouched. */
:focus-visible {
  outline: 3px solid #ea580c;
  outline-offset: 2px;
  border-radius: 4px;
}
```

- [ ] **Step 2: Verify nothing regressed visually**

Run: `cd client && npx vite build && npx vitest run src/pages/kitchen`
Expected: build clean, kitchen tests pass.

- [ ] **Step 3: Commit**

```bash
git add client/src/index.css
git commit -m "feat(kds): visible focus ring so a D-pad can navigate the board"
```

---

### Task 7: The TV module — manifest, pairing screen, TWA host

**Files:**
- Create: `print-agent-android/tv-kds/build.gradle.kts`
- Create: `print-agent-android/tv-kds/src/main/AndroidManifest.xml`
- Create: `print-agent-android/tv-kds/src/main/kotlin/com/restrobomb/kds/PairingActivity.kt`
- Create: `print-agent-android/tv-kds/src/main/kotlin/com/restrobomb/kds/KdsActivity.kt`
- Create: `print-agent-android/tv-kds/src/main/kotlin/com/restrobomb/kds/PairingApi.kt`
- Create: `print-agent-android/tv-kds/src/test/kotlin/com/restrobomb/kds/PairingApiTest.kt`
- Modify: `print-agent-android/settings.gradle.kts` (add `include(":tv-kds")`)

**Interfaces:**
- Consumes: `POST /kds/pair/claim` (Task 2).
- Produces: an installable TV APK, `applicationId = "com.restrobomb.kds"`.

- [ ] **Step 1: Write the failing test for the claim client**

```kotlin
// print-agent-android/tv-kds/src/test/kotlin/com/restrobomb/kds/PairingApiTest.kt
package com.restrobomb.kds

import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PairingApiTest {

    @Test
    fun `a successful claim yields the device token`() = runTest {
        val api = PairingApi { _, _ -> """{"token":"tok-1","serverUrl":"https://restrobomb.com"}""" }
        val result = api.claim(code = "ABC234", deviceId = "tv-1", appVersion = "1.0.0")
        assertEquals("tok-1", result?.token)
        assertEquals("https://restrobomb.com", result?.serverUrl)
    }

    @Test
    fun `a rejected code yields null rather than throwing`() = runTest {
        val api = PairingApi { _, _ -> """{"error":"That code is not valid. Ask for a new one."}""" }
        assertNull(api.claim(code = "BADBAD", deviceId = "tv-1", appVersion = "1.0.0"))
    }
}
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd print-agent-android && ./gradlew :tv-kds:testDebugUnitTest`
Expected: FAIL — module does not exist.

- [ ] **Step 3: Create the module and manifest**

`settings.gradle.kts`: add `include(":tv-kds")`.

`tv-kds/src/main/AndroidManifest.xml` — every line below is load-bearing on TV:

```xml
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <uses-permission android:name="android.permission.INTERNET" />
    <!-- Without this the app is filtered off TV devices entirely. -->
    <uses-feature android:name="android.hardware.touchscreen" android:required="false" />
    <uses-feature android:name="android.software.leanback" android:required="false" />

    <application
        android:label="RestroBomb KDS"
        android:icon="@mipmap/ic_launcher"
        android:banner="@drawable/tv_banner"
        android:theme="@style/Theme.AppCompat.NoActionBar">

        <activity android:name=".PairingActivity" android:exported="true"
            android:screenOrientation="landscape">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <!-- LEANBACK_LAUNCHER or the Android TV launcher will not list the app. -->
                <category android:name="android.intent.category.LEANBACK_LAUNCHER" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>

        <activity android:name=".KdsActivity" android:exported="false"
            android:screenOrientation="landscape" />
    </application>
</manifest>
```

A **320×180 PNG** at `tv-kds/src/main/res/drawable/tv_banner.png` is required — Android TV shows nothing for an app without one.

- [ ] **Step 4: Implement the claim client**

```kotlin
// print-agent-android/tv-kds/src/main/kotlin/com/restrobomb/kds/PairingApi.kt
package com.restrobomb.kds

import org.json.JSONObject

data class ClaimResult(val token: String, val serverUrl: String)

/**
 * Claims a pairing code. [post] is injected so the whole flow is testable on the JVM
 * without a device — it takes (url, jsonBody) and returns the response body.
 */
class PairingApi(private val post: suspend (String, String) -> String) {

    suspend fun claim(code: String, deviceId: String, appVersion: String): ClaimResult? {
        val body = JSONObject()
            .put("code", code)
            .put("deviceId", deviceId)
            .put("platform", "android_tv")
            .put("appVersion", appVersion)
            .toString()
        val raw = post("/api/v1/kds/pair/claim", body)
        val json = JSONObject(raw)
        if (json.has("error")) return null
        return ClaimResult(json.getString("token"), json.getString("serverUrl"))
    }
}
```

- [ ] **Step 5: Run the test — it should pass**

Run: `cd print-agent-android && ./gradlew :tv-kds:testDebugUnitTest`
Expected: PASS (2/2)

- [ ] **Step 6: Implement the two activities**

`PairingActivity` — on launch, read the stored token from `DataStore`. If present, start `KdsActivity` and finish. If absent, show the operator a large 6-character code entry (the code is generated in the dashboard, typed here) plus the device's own id, call `PairingApi.claim`, store the token on success.

`KdsActivity` — launches the TWA:

```kotlin
val intent = TrustedWebActivityIntentBuilder(Uri.parse("$serverUrl/kitchen"))
    .setToolbarColor(Color.parseColor("#ea580c"))
    .build(customTabsSession)
intent.launchUrl(this, uri)
window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) // a board must never sleep
```

The TWA carries the device token to the web app via a query parameter on first launch, which the KDS stores and then strips from the URL. **This is the one piece the web app must cooperate with** — add a small handler in `client/src/App.jsx` that reads `?kdsToken=`, writes it to the auth store as a device session, and replaces the URL.

- [ ] **Step 7: Digital Asset Links**

Generate the release keystore, take its SHA-256 fingerprint, and serve:

```json
[{
  "relation": ["delegate_permission/common.handle_all_urls"],
  "target": { "namespace": "android_app", "package_name": "com.restrobomb.kds",
              "sha256_cert_fingerprints": ["<FINGERPRINT>"] }
}]
```

at `https://restrobomb.com/.well-known/assetlinks.json`. Without it the TWA shows a URL bar for one to two seconds on every launch.

- [ ] **Step 8: Build and install on the TV**

```bash
cd print-agent-android && ./gradlew :tv-kds:assembleRelease
adb connect <tv-ip>:5555
adb install -r tv-kds/build/outputs/apk/release/tv-kds-release.apk
```

- [ ] **Step 9: Manual TV checklist** — none of the unit tests prove it on hardware

- [ ] App appears in the Android TV launcher with its banner
- [ ] No URL bar after launch (asset links verified)
- [ ] Pairing code accepted; board loads
- [ ] Reboot the TV — still paired, board returns without input
- [ ] D-pad reaches every control with a visible focus ring
- [ ] Screen does not sleep across a full service
- [ ] Revoke from Settings → the TV returns to the pairing screen

- [ ] **Step 10: Commit**

```bash
git add print-agent-android/tv-kds print-agent-android/settings.gradle.kts client/src/App.jsx
git commit -m "feat(kds): Android TV app — pair once, then the board"
```

---

## Self-Review

**Spec coverage**

| Spec requirement | Task |
|---|---|
| `deviceKind` on PairingSession | 1 |
| `kdsDevices[]` on Restaurant | 1 |
| Generalised pairing, print-agent untouched | 2 |
| Device-token auth | 3 |
| Six-route allowlist, seventh 403s | 4 |
| Settings pair / list / revoke | 5 |
| D-pad focus rings | 6 |
| Gradle module, LEANBACK, banner, touchscreen optional | 7 |
| TWA over `/kitchen`, keep-screen-on | 7 |
| Digital Asset Links + release keystore | 7 |
| Install via adb, self-update | 7 |
| `kot_only` renders KitchenDisplayOff | documented in spec; the pairing modal copy in Task 5 should say a printed-ticket outlet has no board |

**Gap found and closed:** the spec's socket-auth paragraph (`screen:kds` registration via `screen:register`) has no task. The TWA runs the normal web KDS, which already registers that screen itself over the user session — but a device-token session must reach the socket too. **Add to Task 4:** extend the socket handshake in `server/src/sockets/order.socket.js` to accept a `kdsToken` alongside the existing `agentToken` lookup, resolving it against `kdsDevices.token` and joining `restaurant:${rid}`.

**Type consistency:** `deviceId` is used throughout (never `agentId`) for screens; `ClaimResult { token, serverUrl }` matches the server's `{ token, serverUrl }`; `allowKdsDevice` is the single exported middleware name.

**Known risk:** Step 6 of Task 7 introduces a `?kdsToken=` handoff into the web app — the only place the device token touches the browser. It must be stripped from the URL immediately and never logged. If that feels too loose at implementation time, the alternative is a TWA-injected header via a custom Chrome service, which is more work but keeps the token out of any URL.

---

### Task 8: A device session in the browser

Added after Task 7, which found that a paired TV pairs, stores its token, opens the TWA — and sees the login page. The dashboard's auth is cookie-based end to end, so nothing on the client spends the device token. This task closes that.

**Files:**
- Create: `server/src/routes/kdsBootstrap.routes.js`
- Create: `server/src/controllers/kdsBootstrap.controller.js`
- Create: `server/src/controllers/kdsBootstrap.test.js`
- Modify: `server/src/controllers/pairing.controller.js` (`claimKdsPairing` response)
- Modify: `server/src/app.js` (mount the bootstrap router)
- Modify: `client/src/api/axiosInstance.js` (Bearer for a device session)
- Modify: `client/src/App.jsx` (`captureKdsDeviceToken` already exists — export a reader)
- Modify: the `ProtectedOwner` guard and `OwnerLayout` restaurant bootstrap
- Modify: `client/src/hooks/useSocket.js` (or wherever `auth: { token }` is built)
- Test: `client/src/__tests__/kdsDeviceSession.test.jsx`

**Interfaces:**
- Consumes: `allowKdsDevice` / `kdsScreenOr` (Task 3-4); `captureKdsDeviceToken` and the `rb-kds-device-token` localStorage key (Task 7); the `kdsToken` socket handshake branch (Task 4).
- Produces: `GET /api/v1/kds/bootstrap` → the minimal restaurant shape the board needs; `claimKdsPairing` response gains `restaurantId`.

**The security boundary this task must not breach.** The eight-route allowlist exists so a TV lifted from a kitchen is not a way into the books. `/restaurants/me` returns the entire restaurant document — plan tier, integration state, every setting — so it must **not** be added to the allowlist. The bootstrap route returns only what `/kitchen` actually reads, and nothing else.

- [ ] **Step 1: Write the failing server test**

Determine what the board genuinely needs by reading what `KitchenDisplay.jsx`, `RailView.jsx`, `CafeView.jsx` and `kitchenDisplayEnabled()` consume from `RestaurantContext` — do not guess, and do not copy the whole document "to be safe". Write the test to assert the response contains exactly those fields and, explicitly, that it does **not** contain `plan`, `integrations`, `printAgents`, `kdsDevices`, `paymentGateway` or any other credential-bearing field.

```js
// server/src/controllers/kdsBootstrap.test.js — shape of the assertions
test('a paired screen gets only what the board reads', async () => {
  const res = await request(app).get('/api/v1/kds/bootstrap')
    .set('Authorization', `Bearer ${deviceToken}`);
  assert.equal(res.status, 200);
  assert.equal(res.body.name, 'Test Kitchen');
  for (const secret of ['plan', 'integrations', 'printAgents', 'kdsDevices', 'paymentGateway', 'settings.paymentGateway']) {
    assert.equal(res.body[secret], undefined, `${secret} must not reach a screen`);
  }
});

test('a staff JWT is refused — this route is for devices', async () => {
  const res = await request(app).get('/api/v1/kds/bootstrap')
    .set('Authorization', `Bearer ${ownerJwt}`);
  assert.equal(res.status, 401);
});
```

- [ ] **Step 2: Run it, watch it fail**

Run: `cd server && node --test src/controllers/kdsBootstrap.test.js`
Expected: FAIL — the route does not exist, so every case 404s.

- [ ] **Step 3: Build the route**

Mount it under `/api/v1/kds` beside the existing claim route, guarded so only a device reaches it. Project the fields in the Mongo query itself rather than fetching the document and deleting keys — a projection cannot leak a field somebody adds to the schema later, and a delete-list can.

- [ ] **Step 4: Add `restaurantId` to the claim response**

Task 7 found the TV cannot detect its own revocation because it has no restaurant id to build an allowlisted URL with. Add it to `claimKdsPairing`'s response. Update the existing claim tests to assert it.

- [ ] **Step 5: Run both server suites**

Run: `cd server && node --test src/controllers/kdsBootstrap.test.js src/controllers/kdsPairing.test.js`
Expected: PASS.

- [ ] **Step 6: Write the failing client test**

Cover: axios attaches `Authorization: Bearer <device token>` when a device token is stored and no staff session exists; it does **not** attach one for a logged-in human; `ProtectedOwner` admits a device session to `/kitchen` and still bounces it from every other owner route; the socket connects with `auth: { kdsToken }` on the device path; and a 401 on a device request shows "This screen was removed" rather than redirecting to `/login`.

- [ ] **Step 7: Run it, watch it fail; then implement; then run it again**

Run: `cd client && npx vitest run src/__tests__/kdsDeviceSession.test.jsx`

The device path must be a **branch**, not a new default: a logged-in human's request path, guard behaviour and socket auth must be byte-identical to today. Assert that, don't assume it.

- [ ] **Step 8: Commit**

```bash
git add server/src/routes/kdsBootstrap.routes.js server/src/controllers/kdsBootstrap.controller.js server/src/controllers/kdsBootstrap.test.js server/src/controllers/pairing.controller.js server/src/app.js client/src/api/axiosInstance.js client/src/App.jsx client/src/hooks/useSocket.js client/src/__tests__/kdsDeviceSession.test.jsx
git commit -m "feat(kds): a paired screen can actually render the board"
```
