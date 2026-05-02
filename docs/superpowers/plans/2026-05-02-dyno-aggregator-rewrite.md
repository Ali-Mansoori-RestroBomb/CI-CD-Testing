# Dyno Aggregator Integration — Phase 1 Rewrite Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the wrong aggregator-webhook layer with a DAMS-contract-compliant 8-endpoint webhook server, opaque encrypted token-in-path auth, polling-based status state machine, and operator-side pending-state UX. Decommission the outbound `dynoClient` + HMAC middleware that targeted a non-existent Dyno cloud.

**Architecture:** Build the new code first (additive — different file paths or net-new files), then atomically swap the route mount in `app.js`, then delete the old files. Throughout the build, `main` keeps working because nothing live depends on the old aggregator path. Tests live next to source (`*.test.js`).

**Tech Stack:** Node.js + Express + Mongoose, `node:test` for tests (project convention), AES-256-GCM for token sealing, React + Vite + Tailwind for the dashboard.

**Plan-time discoveries:**

- Wrong-infra refs exist in more places than the spec listed: `order.controller.js`, `aggregator.controller.js`, `menu.controller.js`, `cron.service.js`, `aggregatorSync.service.js`, `aggregatorAutoSync.service.js` plus self-tests. Decommission tasks must scrub all of them.
- `app.js:149` mounts `/api/v1/webhooks/aggregator` to the existing wrong router with a comment about HMAC. The mount is reused; only the router file's contents change.
- Existing `Restaurant.integrations.dyno` already has `accessTokenEncrypted`, `swiggyResId`, `zomatoResId`, and `lastSwiggyWebhookAt`/`lastZomatoWebhookAt`. We extend with three new fields (token issuance metadata) without disturbing the rest.
- Existing `Order` aggregator block already has `externalOrderId`, `externalVendor`, `externalRawPayload`. We add three new fields for the polling-based action state machine.

---

## File structure

**New files:**

| Path | Responsibility |
|---|---|
| `server/src/utils/dynoToken.js` | Pure encrypt/decrypt helpers for the URL-path token |
| `server/src/utils/dynoToken.test.js` | Unit tests for `dynoToken.js` |
| `server/src/middleware/dynoToken.middleware.js` | Express middleware: extracts `:token` param, decrypts, looks up Restaurant, sets `req.restaurant` |
| `server/src/middleware/dynoToken.middleware.test.js` | Integration tests for middleware (Mongo-backed) |
| `server/src/models/DynoStockChange.js` | Pending availability changes awaiting Dyno's app to push |
| `server/src/models/DynoOrderHistory.js` | Last-pushed history snapshot per restaurant |
| `server/src/models/DynoCatalog.js` | Last full catalog snapshot per restaurant + vendor |
| `server/src/services/dynoStatusTransition.service.js` | Operator-side state-machine transitions (`setDynoTargetStatus`, `applyDynoConfirmation`) |
| `server/src/services/dynoStatusTransition.service.test.js` | Tests for the transition service |

**Files to rewrite (same path, totally new contents — old wrong code goes away):**

| Path | Old purpose → New purpose |
|---|---|
| `server/src/routes/aggregator.webhook.routes.js` | 2 wrong routes → 8 correct routes + healthcheck under `:token` |
| `server/src/controllers/aggregator.webhook.controller.js` | 2 wrong handlers → 9 handlers (8 endpoints + healthcheck) |
| `server/src/controllers/aggregator.webhook.controller.test.js` | Tests for the new controllers |

**Files to delete:**

```
server/src/middleware/dynoHmac.middleware.js
server/src/middleware/dynoHmac.middleware.test.js
server/src/services/dynoClient.js
server/src/services/dynoSyncQueue.js
server/src/services/dynoSyncQueue.test.js
```

**Files to modify (light edits):**

| Path | Change |
|---|---|
| `server/src/models/Order.js` | Add `dynoStatusCode`, `dynoStatusResponse`, `dynoStatusUpdatedAt` + sparse index |
| `server/src/models/Restaurant.js` | Add `integrations.dyno.tokenSecret` / `tokenIssuedAt` / `tokenLastUsedAt`; add `integrations.dyno.requestOrderHistory` / `requestAllItems` flags |
| `server/src/models/AggregatorAlert.js` | Add `'reject_unconfirmed'` and `'dyno_error'` to `type` enum |
| `server/src/app.js` | Update comment + middleware order on the webhook mount |
| `server/src/controllers/order.controller.js` | Replace `enqueueDynoStatusSync` after-hook with `setDynoTargetStatus` |
| `server/src/controllers/aggregator.controller.js` | Strip `dynoClient` calls (catalog fetch, test, etc.); rewire to read from `DynoCatalog` instead |
| `server/src/controllers/menu.controller.js` | Replace `dynoSyncQueue` enqueue on availability toggle with `DynoStockChange` insert |
| `server/src/services/aggregatorSync.service.js` | Strip `dynoClient` ref if any (likely just imports) |
| `server/src/services/aggregatorAutoSync.service.js` | Strip `dynoClient` ref + rewire if needed |
| `server/src/services/aggregatorSync.service.test.js` | Update if existing tests assert old behavior |
| `server/src/services/cron.service.js` | Replace `aggregatorReconcile` body with stale-pending detector |
| `server/src/routes/superadmin.aggregator.routes.js` | Add `POST /restaurants/:rid/aggregator/dyno/token/rotate` route |
| `server/src/controllers/superadmin.controller.js` | Add `rotateDynoToken` handler |
| `server/.env.example` | Remove `DYNO_BASE_URL`, `DYNO_WEBHOOK_SECRET` |
| `client/src/components/superadmin/DynoIntegrationPanel.jsx` | Add Webhook URL display + Rotate token button |
| `client/src/components/owner/AggregatorOrderControls.jsx` | Add `Syncing with Dyno…` spinner + Reject placeholder banner (create if missing) |
| `CLAUDE.md` | Update aggregator section to describe new contract |

---

## Tasks

### Task 1: Schema additions — Order + Restaurant + AggregatorAlert + new collections

**Files:**
- Modify: `server/src/models/Order.js`
- Modify: `server/src/models/Restaurant.js`
- Modify: `server/src/models/AggregatorAlert.js`
- Create: `server/src/models/DynoStockChange.js`
- Create: `server/src/models/DynoOrderHistory.js`
- Create: `server/src/models/DynoCatalog.js`
- Create: `server/src/models/dynoModels.test.js`

- [ ] **Step 1: Create the test file with assertions for every schema change**

Create `server/src/models/dynoModels.test.js`:

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('Dyno schema deltas', () => {
  let mongoServer;
  let Order, Restaurant, AggregatorAlert, DynoStockChange, DynoOrderHistory, DynoCatalog;

  before(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('./Order.js')).default;
    Restaurant = (await import('./Restaurant.js')).default;
    AggregatorAlert = (await import('./AggregatorAlert.js')).default;
    DynoStockChange = (await import('./DynoStockChange.js')).default;
    DynoOrderHistory = (await import('./DynoOrderHistory.js')).default;
    DynoCatalog = (await import('./DynoCatalog.js')).default;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      Order.deleteMany({}),
      Restaurant.deleteMany({}),
      AggregatorAlert.deleteMany({}),
      DynoStockChange.deleteMany({}),
      DynoOrderHistory.deleteMany({}),
      DynoCatalog.deleteMany({}),
    ]);
  });

  test('Order schema: dynoStatusCode defaults to 0', async () => {
    const o = await Order.create({
      restaurantId: new mongoose.Types.ObjectId(),
      customerName: 'Test',
      items: [{ name: 'Tea', quantity: 1, price: 20 }],
      subtotal: 20, total: 20, status: 'received',
    });
    assert.equal(o.dynoStatusCode, 0);
    assert.equal(o.dynoStatusResponse, undefined);
    assert.equal(o.dynoStatusUpdatedAt, undefined);
  });

  test('Order schema: dynoStatusCode accepts integer values', async () => {
    const o = await Order.create({
      restaurantId: new mongoose.Types.ObjectId(),
      customerName: 'Test',
      items: [{ name: 'Tea', quantity: 1, price: 20 }],
      subtotal: 20, total: 20, status: 'received',
      dynoStatusCode: 1,
      dynoStatusResponse: { foo: 'bar' },
      dynoStatusUpdatedAt: new Date(),
    });
    const reloaded = await Order.findById(o._id).lean();
    assert.equal(reloaded.dynoStatusCode, 1);
    assert.deepEqual(reloaded.dynoStatusResponse, { foo: 'bar' });
    assert.ok(reloaded.dynoStatusUpdatedAt instanceof Date);
  });

  test('Restaurant schema: integrations.dyno new fields', async () => {
    const r = await Restaurant.create({
      name: 'Test',
      slug: 'test-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      plan: { tier: 'starter', isActive: true },
      integrations: {
        dyno: {
          enabled: true,
          tokenSecret: 'a'.repeat(32),
          tokenIssuedAt: new Date(),
          tokenLastUsedAt: new Date(),
          requestOrderHistory: true,
          requestAllItems: false,
        },
      },
    });
    const reloaded = await Restaurant.findById(r._id).lean();
    assert.equal(reloaded.integrations.dyno.tokenSecret.length, 32);
    assert.ok(reloaded.integrations.dyno.tokenIssuedAt instanceof Date);
    assert.ok(reloaded.integrations.dyno.tokenLastUsedAt instanceof Date);
    assert.equal(reloaded.integrations.dyno.requestOrderHistory, true);
    assert.equal(reloaded.integrations.dyno.requestAllItems, false);
  });

  test('AggregatorAlert schema: accepts new enum values', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const a1 = await AggregatorAlert.create({
      restaurantId, type: 'reject_unconfirmed', payload: { orderId: 'X' },
    });
    const a2 = await AggregatorAlert.create({
      restaurantId, type: 'dyno_error', payload: { errorMessage: 'oops' },
    });
    assert.equal(a1.type, 'reject_unconfirmed');
    assert.equal(a2.type, 'dyno_error');
  });

  test('DynoStockChange: round-trip', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const sc = await DynoStockChange.create({
      restaurantId, vendor: 'swiggy', entityType: 'item', entityId: 'item-1', stockStatus: false,
    });
    assert.equal(sc.isProcessed, false);
    assert.ok(sc.createdAt instanceof Date);
  });

  test('DynoOrderHistory: one doc per restaurant (unique)', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    await DynoOrderHistory.create({ restaurantId, payload: { orders: [] } });
    await assert.rejects(
      () => DynoOrderHistory.create({ restaurantId, payload: { orders: [{}] } }),
      /duplicate/i,
    );
  });

  test('DynoCatalog: unique per (restaurantId, vendor)', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    await DynoCatalog.create({ restaurantId, vendor: 'swiggy', payload: { items: [] } });
    await DynoCatalog.create({ restaurantId, vendor: 'zomato', payload: { items: [] } });  // different vendor — ok
    await assert.rejects(
      () => DynoCatalog.create({ restaurantId, vendor: 'swiggy', payload: { items: [{}] } }),
      /duplicate/i,
    );
  });
});
```

- [ ] **Step 2: Run the test, verify FAIL**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb/.worktrees/dyno-rewrite/server
node --test src/models/dynoModels.test.js
```

Expected: failures because new fields don't exist yet, new model files don't exist.

- [ ] **Step 3: Add Order schema fields**

In `server/src/models/Order.js`, immediately after the existing `externalRawPayload` field (around line 161), insert:

```js
    /** Polling-based action state machine for Dyno aggregator orders.
     *  0=new, 1=please-accept, 2=accepted, 3=please-ready, 4=ready,
     *  5=please-reject (TBD pending Dyno confirmation), 6=rejected (TBD). */
    dynoStatusCode: { type: Number, default: 0 },
    dynoStatusResponse: { type: Schema.Types.Mixed },
    dynoStatusUpdatedAt: { type: Date },
```

Then near the bottom of the file where indexes are declared (around line 184, after the existing aggregator unique index), add:

```js
OrderSchema.index(
  { restaurantId: 1, dynoStatusCode: 1, dynoStatusUpdatedAt: -1 },
  { sparse: true }
);
```

- [ ] **Step 4: Add Restaurant.integrations.dyno fields**

In `server/src/models/Restaurant.js`, find the existing `integrations.dyno` subdoc (search for `accessTokenEncrypted`). Inside the `dyno: { ... }` block, add these fields next to the existing `lastSwiggyWebhookAt` / `lastZomatoWebhookAt` fields:

```js
        /** Token-in-path auth (Phase 1 rewrite, 2026-05-02 spec). */
        tokenSecret: { type: String },
        tokenIssuedAt: { type: Date },
        tokenLastUsedAt: { type: Date },
        /** Owner-toggled request flags — drive the GET polling responses. */
        requestOrderHistory: { type: Boolean, default: false },
        requestAllItems: { type: Boolean, default: false },
```

- [ ] **Step 5: Extend AggregatorAlert enum**

In `server/src/models/AggregatorAlert.js`, find the `type` field's `enum` array. Add `'reject_unconfirmed'` and `'dyno_error'`:

```js
    type: {
      type: String,
      enum: [
        'unmapped_item',
        'parse_failed',
        'duplicate_order',
        'outbound_failed',
        'auto_cancelled',
        'mapping_needed',
        'outlet_paused',
        'sync_failed',
        'orphan_webhook',
        'reject_unconfirmed',
        'dyno_error',
      ],
      required: true,
    },
```

(If the existing enum has different members, preserve them and only add the two new values.)

- [ ] **Step 6: Create DynoStockChange model**

Create `server/src/models/DynoStockChange.js`:

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

const DynoStockChangeSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    vendor: { type: String, enum: ['swiggy', 'zomato'], required: true },
    entityType: { type: String, enum: ['item', 'category'], required: true },
    entityId: { type: String, required: true },
    stockStatus: { type: Boolean, required: true },
    isProcessed: { type: Boolean, default: false, index: true },
    processedAt: { type: Date },
    statusResponse: { type: Schema.Types.Mixed },
  },
  { timestamps: true }
);

DynoStockChangeSchema.index({ restaurantId: 1, isProcessed: 1, createdAt: 1 });

export default mongoose.model('DynoStockChange', DynoStockChangeSchema);
```

- [ ] **Step 7: Create DynoOrderHistory model**

Create `server/src/models/DynoOrderHistory.js`:

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

const DynoOrderHistorySchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, unique: true },
    payload: { type: Schema.Types.Mixed },
    fetchedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export default mongoose.model('DynoOrderHistory', DynoOrderHistorySchema);
```

- [ ] **Step 8: Create DynoCatalog model**

Create `server/src/models/DynoCatalog.js`:

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

const DynoCatalogSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    vendor: { type: String, enum: ['swiggy', 'zomato'], required: true },
    payload: { type: Schema.Types.Mixed },
    fetchedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

DynoCatalogSchema.index({ restaurantId: 1, vendor: 1 }, { unique: true });

export default mongoose.model('DynoCatalog', DynoCatalogSchema);
```

- [ ] **Step 9: Run the test, verify PASS (7 tests)**

```bash
cd server && node --test src/models/dynoModels.test.js
```

Expected: 7/7 passing.

- [ ] **Step 10: Commit**

```bash
git add server/src/models/Order.js server/src/models/Restaurant.js server/src/models/AggregatorAlert.js server/src/models/DynoStockChange.js server/src/models/DynoOrderHistory.js server/src/models/DynoCatalog.js server/src/models/dynoModels.test.js
git commit -m "feat(dyno): add schema deltas + 3 new collections for Phase 1 rewrite"
```

---

### Task 2: Token utility (`dynoToken.js`)

**Files:**
- Create: `server/src/utils/dynoToken.js`
- Create: `server/src/utils/dynoToken.test.js`

- [ ] **Step 1: Write the failing tests**

Create `server/src/utils/dynoToken.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateDynoToken, decryptDynoToken, getDynoTokenKey } from './dynoToken.js';

const TEST_KEY = 'a'.repeat(64); // 32 bytes hex

test('generateDynoToken returns base64url token + 32-hex secret', () => {
  process.env.PAYMENT_ENCRYPTION_KEY = TEST_KEY;
  const restaurantId = '507f1f77bcf86cd799439011';
  const { token, sec } = generateDynoToken({ restaurantId });
  assert.equal(typeof token, 'string');
  assert.match(token, /^[A-Za-z0-9_-]+$/, 'token is base64url');
  assert.equal(sec.length, 32);
  assert.match(sec, /^[0-9a-f]+$/);
});

test('decryptDynoToken round-trips', () => {
  process.env.PAYMENT_ENCRYPTION_KEY = TEST_KEY;
  const restaurantId = '507f1f77bcf86cd799439011';
  const { token, sec } = generateDynoToken({ restaurantId });
  const claims = decryptDynoToken(token);
  assert.equal(claims.rid, restaurantId);
  assert.equal(claims.sec, sec);
});

test('decryptDynoToken throws on tampered ciphertext', () => {
  process.env.PAYMENT_ENCRYPTION_KEY = TEST_KEY;
  const { token } = generateDynoToken({ restaurantId: 'x' });
  // Flip last char of base64url
  const bad = token.slice(0, -1) + (token.slice(-1) === 'A' ? 'B' : 'A');
  assert.throws(() => decryptDynoToken(bad));
});

test('decryptDynoToken throws when key changes', () => {
  process.env.PAYMENT_ENCRYPTION_KEY = TEST_KEY;
  const { token } = generateDynoToken({ restaurantId: 'x' });
  process.env.PAYMENT_ENCRYPTION_KEY = 'b'.repeat(64);
  assert.throws(() => decryptDynoToken(token));
});

test('decryptDynoToken throws on garbage input', () => {
  process.env.PAYMENT_ENCRYPTION_KEY = TEST_KEY;
  assert.throws(() => decryptDynoToken('not-a-real-token'));
});

test('getDynoTokenKey throws if PAYMENT_ENCRYPTION_KEY missing or wrong length', () => {
  delete process.env.PAYMENT_ENCRYPTION_KEY;
  assert.throws(() => getDynoTokenKey(), /PAYMENT_ENCRYPTION_KEY/);
  process.env.PAYMENT_ENCRYPTION_KEY = 'tooshort';
  assert.throws(() => getDynoTokenKey(), /PAYMENT_ENCRYPTION_KEY/);
});
```

- [ ] **Step 2: Run, verify FAIL ("Cannot find module './dynoToken.js'")**

```bash
cd server && node --test src/utils/dynoToken.test.js
```

- [ ] **Step 3: Implement `dynoToken.js`**

Create `server/src/utils/dynoToken.js`:

```js
import crypto from 'crypto';

/** Returns the 32-byte AES key derived from PAYMENT_ENCRYPTION_KEY (64 hex chars). */
export function getDynoTokenKey() {
  const hex = process.env.PAYMENT_ENCRYPTION_KEY;
  if (!hex || hex.length !== 64 || !/^[0-9a-fA-F]+$/.test(hex)) {
    throw new Error('PAYMENT_ENCRYPTION_KEY must be 64 hex chars (32 bytes)');
  }
  return Buffer.from(hex, 'hex');
}

/**
 * Generate a new opaque encrypted URL token + the per-restaurant revocation secret.
 * @param {object} opts { restaurantId: string }
 * @returns {{ token: string, sec: string }}
 *   - token: base64url(IV(12) || ciphertext || GCM_TAG(16))
 *   - sec:   32-char hex (16 bytes random) — caller stores on Restaurant for revocation match
 */
export function generateDynoToken({ restaurantId }) {
  const key = getDynoTokenKey();
  const sec = crypto.randomBytes(16).toString('hex');
  const claims = JSON.stringify({ rid: String(restaurantId), sec });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(claims, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const token = Buffer.concat([iv, ct, tag]).toString('base64url');
  return { token, sec };
}

/**
 * Decrypt + parse a URL token. Throws on tampering, wrong key, or malformed plaintext.
 * @returns {{ rid: string, sec: string }}
 */
export function decryptDynoToken(token) {
  const key = getDynoTokenKey();
  const buf = Buffer.from(token, 'base64url');
  if (buf.length < 12 + 16 + 1) throw new Error('token too short');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(buf.length - 16);
  const ct = buf.subarray(12, buf.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const pt = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  const claims = JSON.parse(pt);
  if (typeof claims.rid !== 'string' || typeof claims.sec !== 'string') {
    throw new Error('invalid token claims');
  }
  return claims;
}
```

- [ ] **Step 4: Run, verify all 6 tests PASS**

```bash
cd server && node --test src/utils/dynoToken.test.js
```

- [ ] **Step 5: Commit**

```bash
git add server/src/utils/dynoToken.js server/src/utils/dynoToken.test.js
git commit -m "feat(dyno): dynoToken — AES-256-GCM seal/unseal helpers for URL tokens"
```

---

### Task 3: Token middleware (`dynoToken.middleware.js`)

**Files:**
- Create: `server/src/middleware/dynoToken.middleware.js`
- Create: `server/src/middleware/dynoToken.middleware.test.js`

- [ ] **Step 1: Write failing tests**

Create `server/src/middleware/dynoToken.middleware.test.js`:

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('verifyDynoToken middleware', () => {
  let mongoServer, Restaurant, verifyDynoToken, generateDynoToken;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    verifyDynoToken = (await import('./dynoToken.middleware.js')).verifyDynoToken;
    generateDynoToken = (await import('../utils/dynoToken.js')).generateDynoToken;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
  });

  function fakeReq(token) {
    return { params: { token } };
  }
  function fakeRes() {
    let _status, _body;
    return {
      status(s) { _status = s; return this; },
      json(b) { _body = b; return this; },
      get statusCode() { return _status; },
      get body() { return _body; },
    };
  }

  async function makeRestaurant({ enabled = true, sec = null, planFeatureOn = true } = {}) {
    return await Restaurant.create({
      name: 'Test',
      slug: 'r-' + Date.now() + Math.random(),
      plan: { tier: 'starter', isActive: true,
              featureOverrides: { aggregatorSync: planFeatureOn } },
      integrations: { dyno: { enabled, tokenSecret: sec || 'pendingsec' } },
    });
  }

  test('valid token sets req.restaurant', async () => {
    const r = await makeRestaurant();
    const { token, sec } = generateDynoToken({ restaurantId: r._id.toString() });
    r.integrations.dyno.tokenSecret = sec;
    await r.save();

    const req = fakeReq(token);
    const res = fakeRes();
    let nextCalled = false;
    await verifyDynoToken(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    assert.equal(req.restaurant._id.toString(), r._id.toString());
  });

  test('invalid token → 401', async () => {
    const req = fakeReq('garbage');
    const res = fakeRes();
    await verifyDynoToken(req, res, () => assert.fail('next should not run'));
    assert.equal(res.statusCode, 401);
  });

  test('revoked secret (mismatch) → 401', async () => {
    const r = await makeRestaurant();
    const { token } = generateDynoToken({ restaurantId: r._id.toString() });
    // Don't update r.integrations.dyno.tokenSecret — leave default 'pendingsec' which won't match
    const req = fakeReq(token);
    const res = fakeRes();
    await verifyDynoToken(req, res, () => assert.fail('next should not run'));
    assert.equal(res.statusCode, 401);
  });

  test('integration disabled → 403', async () => {
    const r = await makeRestaurant({ enabled: false });
    const { token, sec } = generateDynoToken({ restaurantId: r._id.toString() });
    r.integrations.dyno.tokenSecret = sec;
    r.integrations.dyno.enabled = false;
    await r.save();
    const req = fakeReq(token);
    const res = fakeRes();
    await verifyDynoToken(req, res, () => assert.fail('next should not run'));
    assert.equal(res.statusCode, 403);
  });

  test('aggregatorSync plan feature off → 403', async () => {
    const r = await makeRestaurant({ planFeatureOn: false });
    const { token, sec } = generateDynoToken({ restaurantId: r._id.toString() });
    r.integrations.dyno.tokenSecret = sec;
    await r.save();
    const req = fakeReq(token);
    const res = fakeRes();
    await verifyDynoToken(req, res, () => assert.fail('next should not run'));
    assert.equal(res.statusCode, 403);
  });

  test('tokenLastUsedAt is updated on success', async () => {
    const r = await makeRestaurant();
    const { token, sec } = generateDynoToken({ restaurantId: r._id.toString() });
    r.integrations.dyno.tokenSecret = sec;
    r.integrations.dyno.tokenLastUsedAt = null;
    await r.save();

    const req = fakeReq(token);
    const res = fakeRes();
    await verifyDynoToken(req, res, () => {});
    // Wait for fire-and-forget update
    await new Promise((r) => setTimeout(r, 100));
    const reloaded = await Restaurant.findById(r._id).lean();
    assert.ok(reloaded.integrations.dyno.tokenLastUsedAt instanceof Date);
  });
});
```

- [ ] **Step 2: Run, verify FAIL**

```bash
cd server && node --test src/middleware/dynoToken.middleware.test.js
```

- [ ] **Step 3: Implement the middleware**

Create `server/src/middleware/dynoToken.middleware.js`:

```js
import crypto from 'crypto';
import Restaurant from '../models/Restaurant.js';
import { decryptDynoToken } from '../utils/dynoToken.js';
import { hasPlanFeature } from '../config/plans.js';

/**
 * Express middleware: extracts `:token` URL param, verifies, sets `req.restaurant`.
 * Returns 401 on invalid/revoked token; 403 on disabled integration or plan feature off.
 */
export async function verifyDynoToken(req, res, next) {
  const token = req.params.token;
  if (!token) return res.status(401).json({ error: 'missing token' });

  let claims;
  try {
    claims = decryptDynoToken(token);
  } catch {
    return res.status(401).json({ error: 'invalid token' });
  }

  const restaurant = await Restaurant.findById(claims.rid)
    .select('integrations.dyno plan name slug')
    .lean();
  if (!restaurant) return res.status(401).json({ error: 'invalid token' });

  const stored = restaurant.integrations?.dyno?.tokenSecret;
  if (!stored) return res.status(401).json({ error: 'invalid token' });
  // timingSafeEqual requires equal-length buffers
  let secMatch = false;
  try {
    secMatch =
      stored.length === claims.sec.length &&
      crypto.timingSafeEqual(Buffer.from(stored), Buffer.from(claims.sec));
  } catch {
    secMatch = false;
  }
  if (!secMatch) return res.status(401).json({ error: 'invalid token' });

  if (!restaurant.integrations.dyno.enabled) {
    return res.status(403).json({ error: 'dyno integration disabled' });
  }
  if (!hasPlanFeature(restaurant.plan, 'aggregatorSync')) {
    return res.status(403).json({ error: 'aggregatorSync feature not enabled' });
  }

  // Fire-and-forget update — don't slow webhook hot path
  Restaurant.updateOne(
    { _id: restaurant._id },
    { $set: { 'integrations.dyno.tokenLastUsedAt': new Date() } }
  ).catch(() => {});

  req.restaurant = restaurant;
  req.aggregatorContext = { restaurantId: restaurant._id, ridString: claims.rid };
  next();
}
```

- [ ] **Step 4: Run, verify all 6 tests PASS**

```bash
cd server && node --test src/middleware/dynoToken.middleware.test.js
```

- [ ] **Step 5: Commit**

```bash
git add server/src/middleware/dynoToken.middleware.js server/src/middleware/dynoToken.middleware.test.js
git commit -m "feat(dyno): verifyDynoToken middleware — token-in-path auth + revocation"
```

---

### Task 4: Webhook routes file + healthcheck + controller skeleton

**Files:**
- Rewrite: `server/src/routes/aggregator.webhook.routes.js`
- Rewrite: `server/src/controllers/aggregator.webhook.controller.js`
- Create: `server/src/controllers/aggregator.webhook.controller.test.js`

- [ ] **Step 1: Write failing test for healthcheck**

Create `server/src/controllers/aggregator.webhook.controller.test.js`:

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('aggregator.webhook.controller — healthcheck', () => {
  let mongoServer, app;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    const router = (await import('../routes/aggregator.webhook.routes.js')).default;
    app = express();
    app.use(express.json());
    app.use('/api/v1/webhooks/aggregator', router);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  test('GET /dyno/status returns up-and-running message (no auth)', async () => {
    const { default: supertest } = await import('supertest');
    const res = await supertest(app).get('/api/v1/webhooks/aggregator/dyno/status');
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 200);
    assert.match(res.body.message, /up and running/i);
  });
});
```

(`supertest` is already a dev dep in this project. If not, add it: `cd server && npm install --save-dev supertest`.)

- [ ] **Step 2: Run, verify FAIL**

```bash
cd server && node --test src/controllers/aggregator.webhook.controller.test.js
```

- [ ] **Step 3: Rewrite the routes file**

Replace the entire contents of `server/src/routes/aggregator.webhook.routes.js` with:

```js
import express from 'express';
import rateLimit from 'express-rate-limit';
import { verifyDynoToken } from '../middleware/dynoToken.middleware.js';
import {
  healthcheck,
  receiveOrders,
  pollOrderActions,
  reportOrderStatus,
  receiveOrderHistory,
  pollItemActions,
  receiveCatalog,
  reportItemStatus,
  reportCategoryStatus,
  receiveError,
} from '../controllers/aggregator.webhook.controller.js';

const router = express.Router();

const webhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 600, // generous — Dyno's app polls every few seconds across many merchants
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many webhook requests' },
  keyGenerator: () => 'dyno-global',
});

// Healthcheck — public, no token. Used by Dyno's app to verify URL reachability.
router.get('/dyno/status', healthcheck);

// All other endpoints use token-in-path auth via verifyDynoToken.
// Mounted under /:token so the URL operator pastes is opaque.
const tokenRouter = express.Router({ mergeParams: true });
tokenRouter.use(webhookLimiter, express.json({ limit: '1mb' }), verifyDynoToken);

tokenRouter.post('/orders', receiveOrders);
tokenRouter.get('/:restaurantId/orders/status', pollOrderActions);
tokenRouter.post('/orders/:orderId/status', reportOrderStatus);
tokenRouter.post('/:restaurantId/orders/history', receiveOrderHistory);
tokenRouter.get('/:restaurantId/items', pollItemActions);
tokenRouter.post('/:restaurantId/items', receiveCatalog);
tokenRouter.post('/:restaurantId/items/status', reportItemStatus);
tokenRouter.post('/:restaurantId/categories/status', reportCategoryStatus);
tokenRouter.post('/errors', receiveError);

router.use('/dyno/:token', tokenRouter);

export default router;
```

- [ ] **Step 4: Rewrite the controller with healthcheck + stubs for the others**

Replace the entire contents of `server/src/controllers/aggregator.webhook.controller.js` with:

```js
/**
 * Dyno aggregator webhook controllers.
 * Phase 1 contract from DAMS reference (github.com/dynoapis/dams).
 * See docs/superpowers/specs/2026-05-02-dyno-aggregator-rewrite-design.md.
 *
 * Auth: token-in-path via verifyDynoToken middleware. After middleware,
 * `req.restaurant` is set to the looked-up Restaurant doc.
 *
 * Convention: all handlers always 200 on parse-success, individual row
 * failures become AggregatorAlert rows. Never reject the batch.
 */

export function healthcheck(req, res) {
  res.json({ status: 200, message: 'Server is up and running' });
}

// Stubs — implemented in subsequent tasks.
export async function receiveOrders(req, res) { res.status(501).json({ error: 'not implemented' }); }
export async function pollOrderActions(req, res) { res.status(501).json({ error: 'not implemented' }); }
export async function reportOrderStatus(req, res) { res.status(501).json({ error: 'not implemented' }); }
export async function receiveOrderHistory(req, res) { res.status(501).json({ error: 'not implemented' }); }
export async function pollItemActions(req, res) { res.status(501).json({ error: 'not implemented' }); }
export async function receiveCatalog(req, res) { res.status(501).json({ error: 'not implemented' }); }
export async function reportItemStatus(req, res) { res.status(501).json({ error: 'not implemented' }); }
export async function reportCategoryStatus(req, res) { res.status(501).json({ error: 'not implemented' }); }
export async function receiveError(req, res) { res.status(501).json({ error: 'not implemented' }); }
```

- [ ] **Step 5: Run, verify the healthcheck test PASSES**

```bash
cd server && node --test src/controllers/aggregator.webhook.controller.test.js
```

- [ ] **Step 6: Verify the existing app.js mount still works (no syntax errors)**

```bash
cd server && node --check src/app.js
```

- [ ] **Step 7: Commit**

```bash
git add server/src/routes/aggregator.webhook.routes.js server/src/controllers/aggregator.webhook.controller.js server/src/controllers/aggregator.webhook.controller.test.js
git commit -m "feat(dyno): rewrite webhook routes + controller skeleton with token-in-path"
```

---

### Task 5: `POST /orders` — receive new orders

**Files:**
- Modify: `server/src/controllers/aggregator.webhook.controller.js` (implement `receiveOrders`)
- Modify: `server/src/controllers/aggregator.webhook.controller.test.js` (add `receiveOrders` tests)

- [ ] **Step 1: Append failing tests for `receiveOrders`**

Append to `server/src/controllers/aggregator.webhook.controller.test.js` inside a new `describe('POST /orders', ...)` block. Set up shared helpers at the top of the file (move them out of the healthcheck describe if helpful):

```js
import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import { generateDynoToken } from '../utils/dynoToken.js';

async function makeRestaurant() {
  const r = await Restaurant.create({
    name: 'T', slug: 't-' + Date.now() + Math.random(),
    plan: { tier: 'starter', isActive: true, featureOverrides: { aggregatorSync: true } },
    integrations: { dyno: { enabled: true } },
    settings: { aggregator: { autoAccept: false } },
  });
  const { token, sec } = generateDynoToken({ restaurantId: r._id.toString() });
  r.integrations.dyno.tokenSecret = sec;
  await r.save();
  return { restaurant: r, token };
}

describe('POST /orders', () => {
  // ... uses the same `app` set up in the outer describe
  beforeEach(async () => {
    await Order.deleteMany({});
    await Restaurant.deleteMany({});
  });

  test('valid Swiggy order creates an Order doc with status=pending_approval', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    const res = await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({
        orders: [
          { vendor: 'Swiggy', orderId: 'SW123', resId: 'res-99', status: 'NEW', data: { foo: 'bar' } },
        ],
      });
    assert.equal(res.status, 200);
    assert.equal(res.body[0].status, 200);
    assert.equal(res.body[0].orderId, 'SW123');
    const order = await Order.findOne({ externalOrderId: 'SW123' });
    assert.ok(order);
    assert.equal(order.source, 'swiggy');
    assert.equal(order.externalVendor, 'swiggy');
    assert.equal(order.status, 'pending_approval');
    assert.equal(order.dynoStatusCode, 0);
    assert.deepEqual(order.externalRawPayload, { foo: 'bar' });
  });

  test('autoAccept restaurant: order created with status=received and dynoStatusCode=1', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    restaurant.settings.aggregator.autoAccept = true;
    await restaurant.save();
    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({ orders: [{ vendor: 'Zomato', orderId: 'Z-1', resId: 'r', status: 'NEW', data: {} }] });
    const order = await Order.findOne({ externalOrderId: 'Z-1' });
    assert.equal(order.status, 'received');
    assert.equal(order.dynoStatusCode, 1);
  });

  test('duplicate orderId returns "Updated Successfully" without inserting', async () => {
    const { default: supertest } = await import('supertest');
    const { token } = await makeRestaurant();
    const body = { orders: [{ vendor: 'Swiggy', orderId: 'SW-DUP', resId: 'r', status: 'NEW', data: {} }] };
    await supertest(app).post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`).send(body);
    const res = await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({ orders: [{ ...body.orders[0], status: 'PREPARING' }] });
    assert.match(res.body[0].message, /Updated Successfully/);
    const count = await Order.countDocuments({ externalOrderId: 'SW-DUP' });
    assert.equal(count, 1);
  });

  test('invalid token → 401', async () => {
    const { default: supertest } = await import('supertest');
    const res = await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/invalid-token-blob/orders`)
      .send({ orders: [] });
    assert.equal(res.status, 401);
  });

  test('missing orderId → individual row errors but batch succeeds', async () => {
    const { default: supertest } = await import('supertest');
    const { token } = await makeRestaurant();
    const res = await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({ orders: [{ vendor: 'Swiggy', orderId: '', resId: 'r', status: 'NEW', data: {} }] });
    assert.equal(res.status, 200);
    assert.equal(res.body[0].status, 400);
  });
});
```

- [ ] **Step 2: Run, verify the new tests FAIL (501 not-implemented)**

```bash
cd server && node --test src/controllers/aggregator.webhook.controller.test.js
```

- [ ] **Step 3: Implement `receiveOrders`**

In `server/src/controllers/aggregator.webhook.controller.js`, replace the `receiveOrders` stub:

```js
import Order from '../models/Order.js';
import AggregatorAlert from '../models/AggregatorAlert.js';

export async function receiveOrders(req, res) {
  const restaurant = req.restaurant;
  const restaurantId = restaurant._id;
  const orders = Array.isArray(req.body?.orders) ? req.body.orders : [];
  const autoAccept = restaurant.settings?.aggregator?.autoAccept === true;
  const results = [];

  for (const incoming of orders) {
    const { vendor, orderId, resId, status, data } = incoming || {};
    if (!orderId) {
      results.push({ status: 400, orderId: orderId || 'null', message: 'Order No. should not be null!' });
      continue;
    }
    const vendorLower = String(vendor || '').toLowerCase();
    if (vendorLower !== 'swiggy' && vendorLower !== 'zomato') {
      results.push({ status: 400, orderId, message: `unknown vendor "${vendor}"` });
      continue;
    }

    try {
      const existing = await Order.findOne({ restaurantId, externalOrderId: orderId });
      if (existing) {
        existing.externalRawPayload = data;
        if (status) existing.set('externalStatus', status); // informational
        await existing.save();
        results.push({ status: 200, orderId, message: `Order No. ${orderId} Updated Successfully` });
        continue;
      }

      const initialStatus = autoAccept ? 'received' : 'pending_approval';
      const initialDynoCode = autoAccept ? 1 : 0;

      const newOrder = await Order.create({
        restaurantId,
        source: vendorLower,
        externalOrderId: orderId,
        externalVendor: vendorLower,
        externalRawPayload: data,
        status: initialStatus,
        dynoStatusCode: initialDynoCode,
        dynoStatusUpdatedAt: autoAccept ? new Date() : undefined,
        // Bare minimum to satisfy required fields — vendor adapter will populate items in a follow-up
        customerName: 'Aggregator order',
        items: [],
        subtotal: 0,
        total: 0,
      });

      // Emit socket event for ring (manual-accept path) — autoAccept skips ring
      if (!autoAccept) {
        const io = req.app.get('io');
        io?.to(`restaurant:${restaurantId}`).emit('order:new_aggregator', newOrder.toObject());
      }

      results.push({ status: 200, orderId, message: `Order No. ${orderId} Inserted Successfully` });
    } catch (err) {
      console.error('[dyno-webhook] receiveOrders row failed:', err.message);
      await AggregatorAlert.create({
        restaurantId, type: 'parse_failed',
        payload: { orderId, vendor: vendorLower, error: err.message, raw: data },
      }).catch(() => {});
      results.push({ status: 500, orderId, message: `Failed: ${err.message}` });
    }
  }

  res.json(results);
}
```

(Note: the spec calls for vendor adapter parsing of `data` into Order.items. That's a follow-up step in this task — the existing `swiggyAdapter.js` / `zomatoAdapter.js` files do this. For now we store the raw payload and leave items empty; a subsequent implementer task can wire the adapter.)

**Important**: At the top of `aggregator.webhook.controller.js`, also add the imports for `Order` and `AggregatorAlert` if they're not already present.

- [ ] **Step 4: Wire vendor adapter for items parsing**

In the same `receiveOrders` function, between the `findOne` check and the `Order.create`, parse items via the existing adapter:

```js
import * as swiggyAdapter from '../adapters/swiggyAdapter.js';
import * as zomatoAdapter from '../adapters/zomatoAdapter.js';

// Inside receiveOrders, before Order.create:
let normalized;
try {
  const adapter = vendorLower === 'swiggy' ? swiggyAdapter : zomatoAdapter;
  normalized = adapter.parseWebhook(data);
} catch (err) {
  await AggregatorAlert.create({
    restaurantId, type: 'parse_failed',
    payload: { orderId, vendor: vendorLower, error: err.message },
  }).catch(() => {});
  results.push({ status: 400, orderId, message: `parse failed: ${err.message}` });
  continue;
}
// then in Order.create, replace `customerName: 'Aggregator order', items: [], subtotal: 0, total: 0` with:
// ...normalized,  // expects { customerName, customerPhone?, items, subtotal, total, ... }
```

(Confirm the adapter return shape during implementation — if it differs, use the actual fields.)

- [ ] **Step 5: Run, verify all tests in this file PASS**

```bash
cd server && node --test src/controllers/aggregator.webhook.controller.test.js
```

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/aggregator.webhook.controller.js server/src/controllers/aggregator.webhook.controller.test.js
git commit -m "feat(dyno): POST /orders — receive new aggregator orders, dedupe + autoAccept"
```

---

### Task 6: `GET /:restaurantId/orders/status` — Dyno polls for actions

**Files:**
- Modify: `server/src/controllers/aggregator.webhook.controller.js` (implement `pollOrderActions`)
- Modify: `server/src/controllers/aggregator.webhook.controller.test.js` (add tests)

- [ ] **Step 1: Append failing tests**

```js
describe('GET /:restaurantId/orders/status', () => {
  beforeEach(async () => { await Order.deleteMany({}); await Restaurant.deleteMany({}); });

  test('returns only orders with dynoStatusCode in {1,3,5}', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    await Order.create([
      { restaurantId: restaurant._id, customerName: 'a', items: [], subtotal: 0, total: 0, status: 'pending_approval', externalOrderId: 'A', externalVendor: 'swiggy', externalRawPayload: {}, dynoStatusCode: 1, dynoStatusUpdatedAt: new Date() },
      { restaurantId: restaurant._id, customerName: 'b', items: [], subtotal: 0, total: 0, status: 'received', externalOrderId: 'B', externalVendor: 'swiggy', externalRawPayload: {}, dynoStatusCode: 2, dynoStatusUpdatedAt: new Date() },
      { restaurantId: restaurant._id, customerName: 'c', items: [], subtotal: 0, total: 0, status: 'received', externalOrderId: 'C', externalVendor: 'swiggy', externalRawPayload: {}, dynoStatusCode: 3, dynoStatusUpdatedAt: new Date() },
    ]);
    const res = await supertest(app).get(`/api/v1/webhooks/aggregator/dyno/${token}/${restaurant._id}/orders/status`);
    assert.equal(res.status, 200);
    const ids = res.body.orders.map((o) => o.orderId).sort();
    assert.deepEqual(ids, ['A', 'C']);
    assert.equal(res.body.orders.find(o => o.orderId === 'A').status, 1);
    assert.equal(res.body.orders.find(o => o.orderId === 'C').status, 3);
  });

  test('orderHistory flag mirrors restaurant.integrations.dyno.requestOrderHistory', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    restaurant.integrations.dyno.requestOrderHistory = true;
    await restaurant.save();
    const res = await supertest(app).get(`/api/v1/webhooks/aggregator/dyno/${token}/${restaurant._id}/orders/status`);
    assert.equal(res.body.orderHistory, true);
  });

  test('stale entries (older than 24h) are not returned', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    const oneDayAgo = new Date(Date.now() - 25 * 60 * 60 * 1000);
    await Order.create({
      restaurantId: restaurant._id, customerName: 'old', items: [], subtotal: 0, total: 0, status: 'pending_approval',
      externalOrderId: 'OLD', externalVendor: 'swiggy', externalRawPayload: {},
      dynoStatusCode: 1, dynoStatusUpdatedAt: oneDayAgo,
    });
    const res = await supertest(app).get(`/api/v1/webhooks/aggregator/dyno/${token}/${restaurant._id}/orders/status`);
    assert.equal(res.body.orders.length, 0);
  });
});
```

- [ ] **Step 2: Run, verify FAIL**

```bash
cd server && node --test src/controllers/aggregator.webhook.controller.test.js
```

- [ ] **Step 3: Implement `pollOrderActions`**

Replace the `pollOrderActions` stub:

```js
export async function pollOrderActions(req, res) {
  const restaurantId = req.restaurant._id;
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const orders = await Order.find({
    restaurantId,
    dynoStatusCode: { $in: [1, 3, 5] },
    dynoStatusUpdatedAt: { $gte: cutoff },
  })
    .select('externalOrderId externalRawPayload dynoStatusCode')
    .lean();

  const list = orders.map((o) => ({
    orderId: o.externalOrderId,
    resId: o.externalRawPayload?.resId || o.externalRawPayload?.restaurant_id || '',
    status: o.dynoStatusCode,
  }));

  res.json({
    orderHistory: req.restaurant.integrations?.dyno?.requestOrderHistory === true,
    orders: list,
  });
}
```

- [ ] **Step 4: Run, verify tests PASS**

```bash
cd server && node --test src/controllers/aggregator.webhook.controller.test.js
```

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/aggregator.webhook.controller.js server/src/controllers/aggregator.webhook.controller.test.js
git commit -m "feat(dyno): GET /orders/status — polling response with codes 1/3/5 within 24h"
```

---

### Task 7: `POST /orders/:orderId/status` — Dyno reports back

**Files:**
- Modify: `server/src/controllers/aggregator.webhook.controller.js` (implement `reportOrderStatus`)
- Modify: `server/src/controllers/aggregator.webhook.controller.test.js` (add tests)

- [ ] **Step 1: Append failing tests**

```js
describe('POST /orders/:orderId/status', () => {
  beforeEach(async () => { await Order.deleteMany({}); await Restaurant.deleteMany({}); });

  test('1→2 flips Order.status to received', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    const o = await Order.create({
      restaurantId: restaurant._id, customerName: 't', items: [], subtotal: 0, total: 0,
      status: 'pending_approval',
      externalOrderId: 'X1', externalVendor: 'swiggy', externalRawPayload: {},
      dynoStatusCode: 1, dynoStatusUpdatedAt: new Date(),
    });
    const res = await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders/X1/status`)
      .send({ statusCode: 2, statusResponse: { ok: true } });
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 2);
    const reloaded = await Order.findById(o._id);
    assert.equal(reloaded.status, 'received');
    assert.equal(reloaded.dynoStatusCode, 2);
    assert.deepEqual(reloaded.dynoStatusResponse, { ok: true });
  });

  test('3→4 flips Order.status to ready', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    await Order.create({
      restaurantId: restaurant._id, customerName: 't', items: [], subtotal: 0, total: 0,
      status: 'received',
      externalOrderId: 'X2', externalVendor: 'swiggy', externalRawPayload: {},
      dynoStatusCode: 3, dynoStatusUpdatedAt: new Date(),
    });
    const res = await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders/X2/status`)
      .send({ statusCode: 4, statusResponse: {} });
    assert.equal(res.status, 200);
    const reloaded = await Order.findOne({ externalOrderId: 'X2' });
    assert.equal(reloaded.status, 'ready');
    assert.equal(reloaded.dynoStatusCode, 4);
  });

  test('illegal transition 1→4 logs AggregatorAlert', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    await Order.create({
      restaurantId: restaurant._id, customerName: 't', items: [], subtotal: 0, total: 0,
      status: 'pending_approval',
      externalOrderId: 'X3', externalVendor: 'swiggy', externalRawPayload: {},
      dynoStatusCode: 1, dynoStatusUpdatedAt: new Date(),
    });
    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders/X3/status`)
      .send({ statusCode: 4, statusResponse: {} });
    const alert = await AggregatorAlert.findOne({ type: 'sync_failed' });
    assert.ok(alert);
  });

  test('unknown orderId → 200 with informational message (matches DAMS forgiving behavior)', async () => {
    const { default: supertest } = await import('supertest');
    const { token } = await makeRestaurant();
    const res = await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders/UNKNOWN/status`)
      .send({ statusCode: 2, statusResponse: {} });
    assert.equal(res.status, 200); // forgive — Dyno may push status for orders we lost
  });
});
```

- [ ] **Step 2: Run, verify FAIL**

```bash
cd server && node --test src/controllers/aggregator.webhook.controller.test.js
```

- [ ] **Step 3: Implement `reportOrderStatus`**

```js
const VALID_TRANSITIONS = { 1: 2, 3: 4, 5: 6 };

export async function reportOrderStatus(req, res) {
  const restaurantId = req.restaurant._id;
  const { orderId } = req.params;
  const { statusCode, statusResponse } = req.body || {};

  const order = await Order.findOne({ restaurantId, externalOrderId: orderId });
  if (!order) {
    // Forgive — Dyno may push status for orders we never saw or lost
    return res.json({ status: statusCode, message: `Order ${orderId} not found locally; ignored` });
  }

  const expectedNext = VALID_TRANSITIONS[order.dynoStatusCode];
  if (expectedNext !== statusCode) {
    await AggregatorAlert.create({
      restaurantId, type: 'sync_failed',
      payload: { orderId, fromCode: order.dynoStatusCode, gotCode: statusCode },
    }).catch(() => {});
    // Still record what Dyno sent, but don't act on the side-effects
    order.dynoStatusResponse = statusResponse;
    order.dynoStatusUpdatedAt = new Date();
    await order.save();
    return res.json({ status: statusCode, message: `unexpected transition; logged` });
  }

  order.dynoStatusCode = statusCode;
  order.dynoStatusResponse = statusResponse;
  order.dynoStatusUpdatedAt = new Date();

  // Side effects per code
  if (statusCode === 2) order.status = 'received';
  else if (statusCode === 4) {
    order.status = 'ready';
    order.readyAt = new Date();
  } else if (statusCode === 6) order.status = 'cancelled';

  await order.save();

  const io = req.app.get('io');
  io?.to(`restaurant:${restaurantId}`).emit('order:updated', order.toObject());

  res.json({ status: statusCode, message: `Updated the status to ${statusCode} for order Id ${orderId}` });
}
```

- [ ] **Step 4: Run, verify tests PASS**

```bash
cd server && node --test src/controllers/aggregator.webhook.controller.test.js
```

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/aggregator.webhook.controller.js server/src/controllers/aggregator.webhook.controller.test.js
git commit -m "feat(dyno): POST /orders/:oid/status — report back, validate transitions, side-effects"
```

---

### Task 8: `POST /:restaurantId/orders/history` — receive history dump

**Files:**
- Modify: `server/src/controllers/aggregator.webhook.controller.js` (implement `receiveOrderHistory`)
- Modify: `server/src/controllers/aggregator.webhook.controller.test.js` (add test)

- [ ] **Step 1: Append failing test**

```js
describe('POST /:restaurantId/orders/history', () => {
  beforeEach(async () => { await Restaurant.deleteMany({}); });

  test('persists DynoOrderHistory and clears the request flag', async () => {
    const { default: supertest } = await import('supertest');
    const DynoOrderHistory = (await import('../models/DynoOrderHistory.js')).default;
    const { restaurant, token } = await makeRestaurant();
    restaurant.integrations.dyno.requestOrderHistory = true;
    await restaurant.save();

    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/${restaurant._id}/orders/history`)
      .send({ status: false, statusResponse: { orders: [{ id: 'A' }, { id: 'B' }] } });

    const hist = await DynoOrderHistory.findOne({ restaurantId: restaurant._id });
    assert.ok(hist);
    assert.equal(hist.payload.orders.length, 2);

    const reloaded = await Restaurant.findById(restaurant._id);
    assert.equal(reloaded.integrations.dyno.requestOrderHistory, false);
  });
});
```

- [ ] **Step 2: Run, verify FAIL**

```bash
cd server && node --test src/controllers/aggregator.webhook.controller.test.js
```

- [ ] **Step 3: Implement `receiveOrderHistory`**

```js
import DynoOrderHistory from '../models/DynoOrderHistory.js';
import Restaurant from '../models/Restaurant.js';

export async function receiveOrderHistory(req, res) {
  const restaurantId = req.restaurant._id;
  const { status, statusResponse } = req.body || {};

  if (statusResponse) {
    await DynoOrderHistory.findOneAndUpdate(
      { restaurantId },
      { restaurantId, payload: statusResponse, fetchedAt: new Date() },
      { upsert: true, new: true }
    );
  }

  // Clear the request flag (Dyno has fulfilled it). The body's `status` reflects Dyno's view of it.
  await Restaurant.updateOne(
    { _id: restaurantId },
    { $set: { 'integrations.dyno.requestOrderHistory': false } }
  );

  res.json({ status: 200, message: 'Order History Status Updated Successfully' });
}
```

- [ ] **Step 4: Run, verify PASS**

```bash
cd server && node --test src/controllers/aggregator.webhook.controller.test.js
```

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/aggregator.webhook.controller.js server/src/controllers/aggregator.webhook.controller.test.js
git commit -m "feat(dyno): POST /orders/history — persist DynoOrderHistory snapshot"
```

---

### Task 9: `GET /:restaurantId/items` — Dyno polls for stock changes

**Files:**
- Modify: `server/src/controllers/aggregator.webhook.controller.js` (implement `pollItemActions`)
- Modify: `server/src/controllers/aggregator.webhook.controller.test.js` (add tests)

- [ ] **Step 1: Append failing tests**

```js
describe('GET /:restaurantId/items', () => {
  beforeEach(async () => { await Restaurant.deleteMany({}); });

  test('returns unprocessed DynoStockChange rows split by entityType', async () => {
    const { default: supertest } = await import('supertest');
    const DynoStockChange = (await import('../models/DynoStockChange.js')).default;
    await DynoStockChange.deleteMany({});
    const { restaurant, token } = await makeRestaurant();
    await DynoStockChange.create([
      { restaurantId: restaurant._id, vendor: 'swiggy', entityType: 'item', entityId: 'i1', stockStatus: false },
      { restaurantId: restaurant._id, vendor: 'swiggy', entityType: 'category', entityId: 'c1', stockStatus: true },
      { restaurantId: restaurant._id, vendor: 'swiggy', entityType: 'item', entityId: 'i2', stockStatus: true, isProcessed: true },
    ]);
    const res = await supertest(app).get(`/api/v1/webhooks/aggregator/dyno/${token}/${restaurant._id}/items`);
    assert.equal(res.status, 200);
    assert.equal(res.body.restaurantId, restaurant._id.toString());
    assert.equal(res.body.items.length, 1);
    assert.equal(res.body.items[0].id, 'i1');
    assert.equal(res.body.categories.length, 1);
    assert.equal(res.body.categories[0].id, 'c1');
    assert.equal(res.body.getAllItems, false);
  });

  test('getAllItems flag mirrors requestAllItems on Restaurant', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    restaurant.integrations.dyno.requestAllItems = true;
    await restaurant.save();
    const res = await supertest(app).get(`/api/v1/webhooks/aggregator/dyno/${token}/${restaurant._id}/items`);
    assert.equal(res.body.getAllItems, true);
  });
});
```

- [ ] **Step 2: Run, verify FAIL**

```bash
cd server && node --test src/controllers/aggregator.webhook.controller.test.js
```

- [ ] **Step 3: Implement `pollItemActions`**

```js
import DynoStockChange from '../models/DynoStockChange.js';

export async function pollItemActions(req, res) {
  const restaurantId = req.restaurant._id;
  const rows = await DynoStockChange.find({ restaurantId, isProcessed: false }).lean();

  const items = [];
  const categories = [];
  for (const row of rows) {
    const entry = { id: row.entityId, aggregator: row.vendor, stockStatus: row.stockStatus };
    if (row.entityType === 'category') categories.push(entry);
    else items.push(entry);
  }

  res.json({
    restaurantId: String(restaurantId),
    getAllItems: req.restaurant.integrations?.dyno?.requestAllItems === true,
    categories,
    items,
  });
}
```

- [ ] **Step 4: Run, verify PASS**

```bash
cd server && node --test src/controllers/aggregator.webhook.controller.test.js
```

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/aggregator.webhook.controller.js server/src/controllers/aggregator.webhook.controller.test.js
git commit -m "feat(dyno): GET /items — returns pending stock changes + getAllItems flag"
```

---

### Task 10: `POST /:restaurantId/items` — receive full catalog dump

**Files:**
- Modify: `server/src/controllers/aggregator.webhook.controller.js` (implement `receiveCatalog`)
- Modify: `server/src/controllers/aggregator.webhook.controller.test.js` (add test)

- [ ] **Step 1: Append failing test**

```js
describe('POST /:restaurantId/items', () => {
  beforeEach(async () => { await Restaurant.deleteMany({}); });

  test('persists DynoCatalog and clears requestAllItems flag', async () => {
    const { default: supertest } = await import('supertest');
    const DynoCatalog = (await import('../models/DynoCatalog.js')).default;
    await DynoCatalog.deleteMany({});
    const { restaurant, token } = await makeRestaurant();
    restaurant.integrations.dyno.requestAllItems = true;
    await restaurant.save();

    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/${restaurant._id}/items`)
      .send({ aggregator: 'swiggy', items: [{ id: 'i1' }], categories: [{ id: 'c1' }] });

    const cat = await DynoCatalog.findOne({ restaurantId: restaurant._id, vendor: 'swiggy' });
    assert.ok(cat);
    assert.equal(cat.payload.items.length, 1);

    const reloaded = await Restaurant.findById(restaurant._id);
    assert.equal(reloaded.integrations.dyno.requestAllItems, false);
  });

  test('vendor inferred from body.aggregator field; defaults to "swiggy" if missing', async () => {
    const { default: supertest } = await import('supertest');
    const DynoCatalog = (await import('../models/DynoCatalog.js')).default;
    await DynoCatalog.deleteMany({});
    const { restaurant, token } = await makeRestaurant();
    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/${restaurant._id}/items`)
      .send({ items: [] }); // no aggregator field
    const cat = await DynoCatalog.findOne({ restaurantId: restaurant._id });
    assert.ok(['swiggy', 'zomato'].includes(cat.vendor));
  });
});
```

- [ ] **Step 2: Run, verify FAIL**

```bash
cd server && node --test src/controllers/aggregator.webhook.controller.test.js
```

- [ ] **Step 3: Implement `receiveCatalog`**

```js
import DynoCatalog from '../models/DynoCatalog.js';

export async function receiveCatalog(req, res) {
  const restaurantId = req.restaurant._id;
  const body = req.body || {};
  // Vendor inference: explicit `aggregator` field wins; else fall back to swiggy (most common)
  const vendor = ['swiggy', 'zomato'].includes(String(body.aggregator || '').toLowerCase())
    ? String(body.aggregator).toLowerCase()
    : 'swiggy';

  await DynoCatalog.findOneAndUpdate(
    { restaurantId, vendor },
    { restaurantId, vendor, payload: body, fetchedAt: new Date() },
    { upsert: true, new: true }
  );

  await Restaurant.updateOne(
    { _id: restaurantId },
    { $set: { 'integrations.dyno.requestAllItems': false } }
  );

  res.json({ status: 200, message: 'Request is Successful' });
}
```

- [ ] **Step 4: Run, verify PASS**

```bash
cd server && node --test src/controllers/aggregator.webhook.controller.test.js
```

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/aggregator.webhook.controller.js server/src/controllers/aggregator.webhook.controller.test.js
git commit -m "feat(dyno): POST /items — persist DynoCatalog snapshot"
```

---

### Task 11: `POST /:restaurantId/items/status` + `POST /:restaurantId/categories/status`

**Files:**
- Modify: `server/src/controllers/aggregator.webhook.controller.js` (implement `reportItemStatus`, `reportCategoryStatus`)
- Modify: `server/src/controllers/aggregator.webhook.controller.test.js` (add tests)

- [ ] **Step 1: Append failing tests**

```js
describe('POST /:restaurantId/items/status', () => {
  beforeEach(async () => { await Restaurant.deleteMany({}); });

  test('marks DynoStockChange as processed when isProcessed=true', async () => {
    const { default: supertest } = await import('supertest');
    const DynoStockChange = (await import('../models/DynoStockChange.js')).default;
    await DynoStockChange.deleteMany({});
    const { restaurant, token } = await makeRestaurant();
    const sc = await DynoStockChange.create({
      restaurantId: restaurant._id, vendor: 'swiggy', entityType: 'item',
      entityId: 'item-X', stockStatus: false,
    });
    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/${restaurant._id}/items/status`)
      .send({
        aggregator: 'swiggy', entityId: 'item-X', isProcessed: true,
        statusResponse: { ok: true }, stockStatus: false,
      });
    const reloaded = await DynoStockChange.findById(sc._id);
    assert.equal(reloaded.isProcessed, true);
    assert.ok(reloaded.processedAt instanceof Date);
    assert.deepEqual(reloaded.statusResponse, { ok: true });
  });

  test('logs AggregatorAlert when statusResponse indicates failure', async () => {
    const { default: supertest } = await import('supertest');
    const DynoStockChange = (await import('../models/DynoStockChange.js')).default;
    await DynoStockChange.deleteMany({});
    const { restaurant, token } = await makeRestaurant();
    await DynoStockChange.create({
      restaurantId: restaurant._id, vendor: 'swiggy', entityType: 'item',
      entityId: 'item-Y', stockStatus: false,
    });
    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/${restaurant._id}/items/status`)
      .send({
        aggregator: 'swiggy', entityId: 'item-Y', isProcessed: true,
        statusResponse: { error: 'aggregator down' }, stockStatus: false,
      });
    const alert = await AggregatorAlert.findOne({ type: 'sync_failed' });
    assert.ok(alert);
  });
});

describe('POST /:restaurantId/categories/status', () => {
  beforeEach(async () => { await Restaurant.deleteMany({}); });

  test('marks category-typed DynoStockChange as processed', async () => {
    const { default: supertest } = await import('supertest');
    const DynoStockChange = (await import('../models/DynoStockChange.js')).default;
    await DynoStockChange.deleteMany({});
    const { restaurant, token } = await makeRestaurant();
    await DynoStockChange.create({
      restaurantId: restaurant._id, vendor: 'zomato', entityType: 'category',
      entityId: 'cat-Z', stockStatus: true,
    });
    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/${restaurant._id}/categories/status`)
      .send({
        aggregator: 'zomato', entityId: 'cat-Z', isProcessed: true,
        statusResponse: { ok: true }, stockStatus: true,
      });
    const reloaded = await DynoStockChange.findOne({ entityId: 'cat-Z' });
    assert.equal(reloaded.isProcessed, true);
  });
});
```

- [ ] **Step 2: Run, verify FAIL**

- [ ] **Step 3: Implement both handlers (shared private helper)**

```js
async function _markEntityProcessed(req, res, entityType) {
  const restaurantId = req.restaurant._id;
  const { aggregator, entityId, isProcessed, statusResponse, stockStatus } = req.body || {};
  const vendor = String(aggregator || '').toLowerCase();
  if (!entityId || !['swiggy', 'zomato'].includes(vendor)) {
    return res.status(400).json({ status: 400, message: 'aggregator + entityId required' });
  }

  const update = {
    isProcessed: !!isProcessed,
    statusResponse,
    stockStatus,
  };
  if (isProcessed) update.processedAt = new Date();

  const row = await DynoStockChange.findOneAndUpdate(
    { restaurantId, vendor, entityType, entityId },
    { $set: update },
    { new: true }
  );

  // Heuristic: failure if statusResponse contains an `error` or `success: false`
  const failed =
    statusResponse &&
    typeof statusResponse === 'object' &&
    (statusResponse.error || statusResponse.success === false);
  if (failed) {
    await AggregatorAlert.create({
      restaurantId, type: 'sync_failed',
      payload: { entityType, entityId, vendor, statusResponse },
    }).catch(() => {});
  }

  res.json({ status: 200, message: `Stock for ID ${entityId} Updated Successfully` });
}

export async function reportItemStatus(req, res) { return _markEntityProcessed(req, res, 'item'); }
export async function reportCategoryStatus(req, res) { return _markEntityProcessed(req, res, 'category'); }
```

- [ ] **Step 4: Run, verify PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/aggregator.webhook.controller.js server/src/controllers/aggregator.webhook.controller.test.js
git commit -m "feat(dyno): POST /items/status + /categories/status — mark processed + alert on failure"
```

---

### Task 12: `POST /errors` — Dyno's app self-error log

**Files:**
- Modify: `server/src/controllers/aggregator.webhook.controller.js` (implement `receiveError`)
- Modify: `server/src/controllers/aggregator.webhook.controller.test.js` (add test)

- [ ] **Step 1: Append failing test**

```js
describe('POST /errors', () => {
  beforeEach(async () => { await Restaurant.deleteMany({}); });

  test('appends AggregatorAlert(type=dyno_error) and returns DAMS-shape response', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    await AggregatorAlert.deleteMany({});
    const res = await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/errors`)
      .send({ accessToken: 'ignored', errorMessage: 'Firefox crashed', resId: 'res-99' });
    assert.equal(res.status, 200);
    assert.equal(res.body.status, true);
    const alert = await AggregatorAlert.findOne({ restaurantId: restaurant._id, type: 'dyno_error' });
    assert.ok(alert);
    assert.equal(alert.payload.errorMessage, 'Firefox crashed');
  });
});
```

- [ ] **Step 2: Run, verify FAIL**

- [ ] **Step 3: Implement `receiveError`**

```js
export async function receiveError(req, res) {
  const restaurantId = req.restaurant._id;
  const { accessToken, errorMessage, resId } = req.body || {};
  await AggregatorAlert.create({
    restaurantId, type: 'dyno_error',
    payload: { errorMessage, resId, accessTokenInfo: accessToken ? '[present]' : '[absent]' },
  }).catch((err) => console.error('[dyno-error] alert create failed:', err.message));
  res.json({ status: true, message: 'Inserted Successfully!' });
}
```

- [ ] **Step 4: Run, verify PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/aggregator.webhook.controller.js server/src/controllers/aggregator.webhook.controller.test.js
git commit -m "feat(dyno): POST /errors — log Dyno's app errors as AggregatorAlert"
```

---

### Task 13: `dynoStatusTransition.service.js` — operator-side state machine helper

**Files:**
- Create: `server/src/services/dynoStatusTransition.service.js`
- Create: `server/src/services/dynoStatusTransition.service.test.js`

- [ ] **Step 1: Write failing tests**

Create `server/src/services/dynoStatusTransition.service.test.js`:

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('dynoStatusTransition service', () => {
  let mongoServer, Order, setDynoTargetStatus;

  before(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
    setDynoTargetStatus = (await import('./dynoStatusTransition.service.js')).setDynoTargetStatus;
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Order.deleteMany({}); });

  test('setDynoTargetStatus(orderId, 1) sets dynoStatusCode=1 + timestamp', async () => {
    const o = await Order.create({
      restaurantId: new mongoose.Types.ObjectId(), customerName: 't',
      items: [], subtotal: 0, total: 0, status: 'pending_approval',
      externalOrderId: 'X', externalVendor: 'swiggy', externalRawPayload: {},
    });
    const result = await setDynoTargetStatus(o._id, 1);
    assert.equal(result.ok, true);
    const reloaded = await Order.findById(o._id);
    assert.equal(reloaded.dynoStatusCode, 1);
    assert.ok(reloaded.dynoStatusUpdatedAt instanceof Date);
  });

  test('setDynoTargetStatus rejects invalid codes', async () => {
    const o = await Order.create({
      restaurantId: new mongoose.Types.ObjectId(), customerName: 't',
      items: [], subtotal: 0, total: 0, status: 'pending_approval',
      externalOrderId: 'X', externalVendor: 'swiggy', externalRawPayload: {},
    });
    const result = await setDynoTargetStatus(o._id, 99);
    assert.equal(result.ok, false);
    assert.match(result.reason, /invalid/i);
  });

  test('setDynoTargetStatus on non-existent order returns ok:false', async () => {
    const result = await setDynoTargetStatus(new mongoose.Types.ObjectId(), 1);
    assert.equal(result.ok, false);
  });
});
```

- [ ] **Step 2: Run, verify FAIL**

- [ ] **Step 3: Implement `dynoStatusTransition.service.js`**

```js
import Order from '../models/Order.js';

const VALID_TARGET_CODES = new Set([1, 3, 5]);

/**
 * Mark an Order with a target Dyno status code that the polling endpoint
 * will return on Dyno's next poll. Used when operator clicks Accept/Ready/Reject.
 *
 * @param {string|ObjectId} orderId
 * @param {1|3|5} targetCode
 * @returns {{ ok: boolean, currentCode?: number, reason?: string }}
 */
export async function setDynoTargetStatus(orderId, targetCode) {
  if (!VALID_TARGET_CODES.has(targetCode)) {
    return { ok: false, reason: `invalid target code ${targetCode}` };
  }
  const order = await Order.findOneAndUpdate(
    { _id: orderId, externalVendor: { $in: ['swiggy', 'zomato'] } },
    { $set: { dynoStatusCode: targetCode, dynoStatusUpdatedAt: new Date() } },
    { new: true }
  );
  if (!order) return { ok: false, reason: 'order not found or not aggregator-sourced' };
  return { ok: true, currentCode: order.dynoStatusCode };
}
```

- [ ] **Step 4: Run, verify PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/services/dynoStatusTransition.service.js server/src/services/dynoStatusTransition.service.test.js
git commit -m "feat(dyno): dynoStatusTransition — setDynoTargetStatus for operator-side state machine"
```

---

### Task 14: Wire `updateOrderStatus` to use `setDynoTargetStatus`

**Files:**
- Modify: `server/src/controllers/order.controller.js`

- [ ] **Step 1: Locate the existing `enqueueDynoStatusSync` call**

```bash
grep -n "enqueueDynoStatusSync\|dynoSyncQueue\|dynoClient" /Users/dashdub/Documents/SaaS/restrobomb/.worktrees/dyno-rewrite/server/src/controllers/order.controller.js
```

- [ ] **Step 2: Replace the call site with `setDynoTargetStatus`**

In `order.controller.js`, find the block in `updateOrderStatus` that calls `enqueueDynoStatusSync(order, restaurant)` (likely around line 1672–1684 inside the `if (order.source === 'swiggy' || order.source === 'zomato')` branch). Replace the `enqueueDynoStatusSync` call with:

```js
import { setDynoTargetStatus } from '../services/dynoStatusTransition.service.js';

// Inside updateOrderStatus, in the aggregator branch:
if (order.source === 'swiggy' || order.source === 'zomato') {
  try {
    // Map our new Order.status to a Dyno target code
    let targetCode = null;
    if (status === 'received') targetCode = 1;          // operator clicked Accept
    else if (status === 'ready') targetCode = 3;        // operator clicked Mark Ready
    else if (status === 'cancelled') targetCode = 5;    // operator clicked Reject (Phase 1 placeholder)

    if (targetCode != null) {
      await setDynoTargetStatus(order._id, targetCode);
    }

    // For Reject (code 5), append the placeholder alert per spec §10
    if (targetCode === 5) {
      const AggregatorAlert = (await import('../models/AggregatorAlert.js')).default;
      await AggregatorAlert.create({
        restaurantId: order.restaurantId,
        type: 'reject_unconfirmed',
        payload: { orderId: order._id, externalOrderId: order.externalOrderId },
      }).catch(() => {});
    }

    // Cancel any pending ring (existing behavior)
    if (order.status !== 'pending_approval') {
      const { getRingService } = await import('../services/aggregatorRing.singleton.js');
      const reason = order.status === 'cancelled' ? 'rejected' : 'accepted';
      getRingService().cancel(String(order._id), reason);
    }
  } catch (err) {
    console.error('[dyno] updateOrderStatus aggregator hook failed:', err.message);
  }
}
```

Remove any remaining `enqueueDynoStatusSync` import and call.

- [ ] **Step 3: Verify the file parses**

```bash
cd server && node --check src/controllers/order.controller.js
```

- [ ] **Step 4: Run order.controller related tests if any**

```bash
cd server && grep -rn "describe.*order\|order.controller" src/controllers/*.test.js | head -3
```

If a test file exists, run it. Otherwise just verify the broader smoke:

```bash
cd server && node --test src/controllers/aggregator.webhook.controller.test.js
```

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/order.controller.js
git commit -m "feat(dyno): rewire updateOrderStatus to use setDynoTargetStatus + reject placeholder alert"
```

---

### Task 15: Wire `MenuItem` availability toggle to enqueue `DynoStockChange`

**Files:**
- Modify: `server/src/controllers/menu.controller.js` (or wherever availability is currently being pushed to dynoSyncQueue)

- [ ] **Step 1: Find the existing dynoSyncQueue caller**

```bash
grep -n "dynoSyncQueue\|enqueueDyno" /Users/dashdub/Documents/SaaS/restrobomb/.worktrees/dyno-rewrite/server/src/controllers/menu.controller.js
```

If the call site is in `menu.controller.js`, locate the block that currently enqueues a Dyno sync when an item availability toggles.

- [ ] **Step 2: Replace with `DynoStockChange` insert**

Replace the existing `enqueueDynoSync` (or similar) call with one or two `DynoStockChange.create` calls — one per vendor mapping:

```js
import DynoStockChange from '../models/DynoStockChange.js';

// Inside the availability toggle handler, after MenuItem.save():
const item = updatedMenuItem;
const inserts = [];
if (item.externalIds?.swiggyItemId) {
  inserts.push({
    restaurantId: item.restaurantId,
    vendor: 'swiggy',
    entityType: 'item',
    entityId: item.externalIds.swiggyItemId,
    stockStatus: !!item.isAvailable,
  });
}
if (item.externalIds?.zomatoItemId) {
  inserts.push({
    restaurantId: item.restaurantId,
    vendor: 'zomato',
    entityType: 'item',
    entityId: item.externalIds.zomatoItemId,
    stockStatus: !!item.isAvailable,
  });
}
if (inserts.length) {
  await DynoStockChange.insertMany(inserts).catch((err) =>
    console.error('[dyno] enqueue stock change failed:', err.message)
  );
}
```

If `menu.controller.js` doesn't have a current dynoSyncQueue caller — search broader:

```bash
grep -rn "dynoSyncQueue" /Users/dashdub/Documents/SaaS/restrobomb/.worktrees/dyno-rewrite/server/src --include="*.js"
```

Apply the same replacement pattern wherever found.

- [ ] **Step 3: Verify file parses + run any menu tests**

```bash
cd server && node --check src/controllers/menu.controller.js
```

- [ ] **Step 4: Commit**

```bash
git add server/src/controllers/menu.controller.js
git commit -m "feat(dyno): MenuItem availability toggle enqueues DynoStockChange (replaces dynoSyncQueue)"
```

---

### Task 16: Strip `dynoClient` references from remaining callers

**Files:**
- Modify: `server/src/controllers/aggregator.controller.js`
- Modify: `server/src/services/aggregatorSync.service.js`
- Modify: `server/src/services/aggregatorAutoSync.service.js`
- Modify: `server/src/services/aggregatorSync.service.test.js` (if it asserts old behavior)

- [ ] **Step 1: Find every `dynoClient` reference**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb/.worktrees/dyno-rewrite
grep -rn "dynoClient" server/src --include="*.js"
```

- [ ] **Step 2: For each file, replace or remove the reference**

The `dynoClient` was used for: catalog fetch (replace with reading `DynoCatalog` model), test ping (replace with reading `Restaurant.integrations.dyno.tokenLastUsedAt` to show "last seen X ago"), accept/ready/reject (replace with `setDynoTargetStatus` — already done in Task 14).

Concrete edits:

**`aggregator.controller.js`** — handlers that use `dynoClient.get('/items')` or `dynoClient.test()`:

```js
// OLD
const catalog = await dynoClient.get(`/api/v1/${vendor}/items/${resId}`, { token });

// NEW
import DynoCatalog from '../models/DynoCatalog.js';
const cat = await DynoCatalog.findOne({ restaurantId, vendor }).lean();
const catalog = cat?.payload || null;
```

For "Test connection" handlers, check `tokenLastUsedAt` instead:

```js
const lastSeen = restaurant.integrations.dyno.tokenLastUsedAt;
if (!lastSeen) return res.json({ ok: false, message: 'Dyno app has never connected' });
const age = Date.now() - lastSeen.getTime();
if (age > 10 * 60 * 1000) return res.json({ ok: false, message: `Last seen ${Math.round(age / 60000)} min ago` });
return res.json({ ok: true, message: `Connected (last seen ${Math.round(age / 1000)}s ago)` });
```

**`aggregatorSync.service.js`** and **`aggregatorAutoSync.service.js`** — likely just import statements + maybe a small call. Remove the imports; if a function call exists, replace with `setDynoTargetStatus`.

**`aggregatorSync.service.test.js`** — if any test asserts a `dynoClient` mock or `dynoSyncQueue` interaction, remove or refactor those assertions.

- [ ] **Step 3: After each file, verify no remaining `dynoClient` refs**

```bash
grep -rn "dynoClient" server/src --include="*.js"
```

Should return zero hits.

- [ ] **Step 4: Run the test suites in scope to catch regressions**

```bash
cd server && node --test src/services/aggregatorSync.service.test.js src/controllers/aggregator.webhook.controller.test.js
```

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/aggregator.controller.js server/src/services/aggregatorSync.service.js server/src/services/aggregatorAutoSync.service.js server/src/services/aggregatorSync.service.test.js
git commit -m "refactor(dyno): strip dynoClient/dynoSyncQueue refs from existing aggregator services"
```

---

### Task 17: Decommission — delete the wrong files

**Files to delete:**

```
server/src/middleware/dynoHmac.middleware.js
server/src/middleware/dynoHmac.middleware.test.js
server/src/services/dynoClient.js
server/src/services/dynoSyncQueue.js
server/src/services/dynoSyncQueue.test.js
```

- [ ] **Step 1: Confirm no remaining references before deleting**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb/.worktrees/dyno-rewrite
grep -rn "dynoHmac\|verifyDynoHmac\|dynoSyncQueue\|enqueueDynoStatusSync\|from.*dynoClient" server/src --include="*.js"
```

Expected: zero hits.

- [ ] **Step 2: Delete the files**

```bash
rm server/src/middleware/dynoHmac.middleware.js
rm server/src/middleware/dynoHmac.middleware.test.js
rm server/src/services/dynoClient.js
rm server/src/services/dynoSyncQueue.js
rm server/src/services/dynoSyncQueue.test.js
```

- [ ] **Step 3: Update `app.js` mount comment**

In `server/src/app.js` near line 147–149, the current comment says "HMAC over raw bytes, so mount before express.json()". Update it:

```js
// Dyno aggregator webhooks: token-in-path auth (verifyDynoToken middleware).
// Healthcheck is public; all other endpoints are gated by /:token.
app.use('/api/v1/webhooks/aggregator', aggregatorWebhookRoutes);
```

- [ ] **Step 4: Verify the server starts cleanly**

```bash
cd server && node --check src/app.js
```

- [ ] **Step 5: Commit**

```bash
git add -A server/src/middleware/dynoHmac.middleware.js server/src/middleware/dynoHmac.middleware.test.js server/src/services/dynoClient.js server/src/services/dynoSyncQueue.js server/src/services/dynoSyncQueue.test.js server/src/app.js
git commit -m "feat(dyno): decommission dynoHmac middleware + dynoClient + dynoSyncQueue"
```

---

### Task 18: Strip env vars from `.env.example`

**Files:**
- Modify: `server/.env.example`

- [ ] **Step 1: Remove the obsolete vars**

Edit `server/.env.example`. Remove the lines defining `DYNO_BASE_URL` and `DYNO_WEBHOOK_SECRET`. Keep `PAYMENT_ENCRYPTION_KEY` (used by the new token system).

- [ ] **Step 2: Add a comment explaining what replaced them**

In the aggregator section (or near the existing PAYMENT_ENCRYPTION_KEY line), add:

```
# Dyno aggregator: token-in-path auth uses PAYMENT_ENCRYPTION_KEY (above).
# Old DYNO_BASE_URL + DYNO_WEBHOOK_SECRET removed in 2026-05-02 rewrite.
```

- [ ] **Step 3: Commit**

```bash
git add server/.env.example
git commit -m "docs(env): remove obsolete DYNO_BASE_URL + DYNO_WEBHOOK_SECRET"
```

---

### Task 19: Reconciliation cron — replace with stale-pending detector

**Files:**
- Modify: `server/src/services/cron.service.js`

- [ ] **Step 1: Locate existing `aggregatorReconcile` cron**

```bash
grep -n "aggregatorReconcile\|aggregator.*cron\|aggregator.*5.*min" /Users/dashdub/Documents/SaaS/restrobomb/.worktrees/dyno-rewrite/server/src/services/cron.service.js
```

- [ ] **Step 2: Replace its body with stale-pending detection**

Find the cron callback that previously polled the fictional Dyno API. Replace with:

```js
import Order from '../models/Order.js';
import AggregatorAlert from '../models/AggregatorAlert.js';

// Inside the cron's callback (every 5 min):
async function detectStalePendingDynoOrders() {
  const cutoff = new Date(Date.now() - 5 * 60 * 1000);  // 5 min ago
  const stuck = await Order.find({
    dynoStatusCode: { $in: [1, 3, 5] },
    dynoStatusUpdatedAt: { $lt: cutoff },
  })
    .select('_id restaurantId externalOrderId dynoStatusCode dynoStatusUpdatedAt')
    .lean();

  for (const o of stuck) {
    // Avoid duplicate alerts for the same stuck order — check if one already exists in the last hour
    const existing = await AggregatorAlert.findOne({
      restaurantId: o.restaurantId,
      type: 'sync_failed',
      'payload.orderId': o._id.toString(),
      createdAt: { $gte: new Date(Date.now() - 60 * 60 * 1000) },
    });
    if (existing) continue;
    await AggregatorAlert.create({
      restaurantId: o.restaurantId,
      type: 'sync_failed',
      payload: {
        orderId: o._id.toString(),
        externalOrderId: o.externalOrderId,
        codeStuckAt: o.dynoStatusCode,
        stuckSince: o.dynoStatusUpdatedAt,
      },
    }).catch((err) => console.error('[dyno-cron] stale alert failed:', err.message));
  }
}
```

Replace the reference `aggregatorReconcile` invocation in the cron schedule to call this new function.

- [ ] **Step 3: Verify file parses**

```bash
cd server && node --check src/services/cron.service.js
```

- [ ] **Step 4: Commit**

```bash
git add server/src/services/cron.service.js
git commit -m "feat(dyno): cron — replace aggregatorReconcile with stale-pending detector"
```

---

### Task 20: Log redaction — mask token in URL

**Files:**
- Modify: wherever the morgan/pino access logger is configured (likely `server/src/app.js` or a logger module)

- [ ] **Step 1: Find the logger setup**

```bash
grep -rn "morgan\|pino\|app.use.*morgan\|httpLogger" /Users/dashdub/Documents/SaaS/restrobomb/.worktrees/dyno-rewrite/server/src --include="*.js" | head -5
```

- [ ] **Step 2: Add URL-redaction**

If using `morgan`, define a custom token to mask and use it in the format string:

```js
import morgan from 'morgan';

morgan.token('redacted-url', (req) =>
  req.originalUrl.replace(/(\/dyno\/)([A-Za-z0-9_-]{40,})/, '$1<redacted>')
);
app.use(morgan(':method :redacted-url :status :response-time ms'));
```

If using `pino-http` instead, add a `serializers.req` that redacts the URL similarly.

- [ ] **Step 3: Commit**

```bash
git add server/src/app.js  # or wherever the logger lives
git commit -m "chore(dyno): redact token-in-path from access logs"
```

---

### Task 21: Superadmin token rotate endpoint

**Files:**
- Modify: `server/src/routes/superadmin.aggregator.routes.js`
- Modify: `server/src/controllers/superadmin.controller.js` (or create a dyno-specific superadmin controller)
- Create: a small test for the rotate endpoint

- [ ] **Step 1: Add the route**

In `server/src/routes/superadmin.aggregator.routes.js`, add:

```js
import { rotateDynoToken } from '../controllers/superadmin.controller.js';

router.post('/restaurants/:rid/aggregator/dyno/token/rotate', rotateDynoToken);
```

- [ ] **Step 2: Add the controller**

In `server/src/controllers/superadmin.controller.js` (or create a new file `superadmin.dyno.controller.js`), add:

```js
import Restaurant from '../models/Restaurant.js';
import { generateDynoToken } from '../utils/dynoToken.js';

export async function rotateDynoToken(req, res) {
  const { rid } = req.params;
  const restaurant = await Restaurant.findById(rid);
  if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

  const { token, sec } = generateDynoToken({ restaurantId: rid });
  restaurant.integrations = restaurant.integrations || {};
  restaurant.integrations.dyno = restaurant.integrations.dyno || {};
  restaurant.integrations.dyno.tokenSecret = sec;
  restaurant.integrations.dyno.tokenIssuedAt = new Date();
  restaurant.integrations.dyno.tokenLastUsedAt = null;
  await restaurant.save();

  const baseUrl = process.env.PUBLIC_API_BASE_URL || 'https://api.restrobomb.com';
  const tokenUrl = `${baseUrl}/api/v1/webhooks/aggregator/dyno/${token}/orders`;

  res.json({
    tokenUrl,
    issuedAt: restaurant.integrations.dyno.tokenIssuedAt,
  });
}
```

(If `PUBLIC_API_BASE_URL` isn't an existing env var, use whatever the project uses — grep for `BASE_URL`, `API_BASE`, or a config module.)

- [ ] **Step 3: Quick test that the endpoint responds 200 with a token URL**

Create or extend `server/src/controllers/superadmin.controller.test.js`:

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
// ...standard mongo-memory-server setup...

describe('rotateDynoToken', () => {
  // ...
  test('issues a token URL', async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    const r = await Restaurant.create({ name: 'T', slug: 't-' + Date.now(), plan: { tier: 'starter', isActive: true } });
    const { default: supertest } = await import('supertest');
    const res = await supertest(app)
      .post(`/api/v1/superadmin/restaurants/${r._id}/aggregator/dyno/token/rotate`);
    assert.equal(res.status, 200);
    assert.match(res.body.tokenUrl, /\/api\/v1\/webhooks\/aggregator\/dyno\/[A-Za-z0-9_-]+\/orders$/);
  });
});
```

(The test setup wires the existing superadmin auth middleware — if there's a require-superadmin guard, you'll need to mock the user. Match the pattern of any existing superadmin controller test.)

- [ ] **Step 4: Run, verify PASS**

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/superadmin.aggregator.routes.js server/src/controllers/superadmin.controller.js
git commit -m "feat(dyno): superadmin endpoint to rotate Dyno token + display URL"
```

---

### Task 22: Superadmin UI — `DynoIntegrationPanel.jsx`

**Files:**
- Modify: `client/src/components/superadmin/DynoIntegrationPanel.jsx`

- [ ] **Step 1: Read current component to understand its shape**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb/.worktrees/dyno-rewrite
cat client/src/components/superadmin/DynoIntegrationPanel.jsx | head -80
```

- [ ] **Step 2: Add the Webhook URL card section**

Inside the existing JSX, add a new section that displays the URL from the latest rotate response and a Rotate button:

```jsx
import { useState } from 'react';
import axios from '../../api/axiosInstance.js';

// inside the component:
const [tokenUrl, setTokenUrl] = useState(restaurant.integrations?.dyno?.tokenIssuedAt ? '<click rotate to view>' : null);
const [busy, setBusy] = useState(false);
const lastUsedAt = restaurant.integrations?.dyno?.tokenLastUsedAt;

async function rotateToken() {
  if (!confirm('Rotating invalidates the existing URL. The Dyno app will stop working until you paste the new URL. Proceed?')) return;
  setBusy(true);
  try {
    const res = await axios.post(`/superadmin/restaurants/${restaurant._id}/aggregator/dyno/token/rotate`);
    setTokenUrl(res.data.tokenUrl);
  } catch (err) {
    alert('Failed: ' + (err.response?.data?.error || err.message));
  } finally {
    setBusy(false);
  }
}

function copyUrl() {
  if (!tokenUrl || tokenUrl.startsWith('<')) return;
  navigator.clipboard?.writeText(tokenUrl);
}

// JSX block to render:
<div className="border rounded p-4 mt-4 bg-gray-50">
  <h4 className="font-semibold text-gray-900 mb-2">Dyno Webhook URL</h4>
  {lastUsedAt ? (
    <p className="text-xs text-gray-600 mb-2">Last seen: {new Date(lastUsedAt).toLocaleString('en-IN')}</p>
  ) : (
    <p className="text-xs text-amber-600 mb-2">Dyno's app has not connected yet.</p>
  )}
  {tokenUrl && (
    <input
      readOnly
      value={tokenUrl}
      className="w-full px-2 py-1 text-xs font-mono bg-white border rounded mb-2"
      onFocus={(e) => e.target.select()}
    />
  )}
  <div className="flex gap-2">
    <button onClick={rotateToken} disabled={busy} className="px-3 py-1.5 text-sm bg-orange-500 text-white rounded hover:bg-orange-600 disabled:opacity-50">
      {busy ? 'Rotating…' : 'Rotate token'}
    </button>
    {tokenUrl && !tokenUrl.startsWith('<') && (
      <button onClick={copyUrl} className="px-3 py-1.5 text-sm bg-gray-200 rounded hover:bg-gray-300">Copy URL</button>
    )}
  </div>
  <p className="text-xs text-gray-500 mt-2">
    Paste this URL into the Dyno Windows/Android app's webhook setting.
  </p>
</div>
```

- [ ] **Step 3: Verify the client builds**

```bash
cd client && npm run build 2>&1 | tail -5
```

- [ ] **Step 4: Commit**

```bash
git add client/src/components/superadmin/DynoIntegrationPanel.jsx
git commit -m "feat(dyno): superadmin Dyno panel — display Webhook URL + Rotate token button"
```

---

### Task 23: Operator UI — pending-state spinner + Reject placeholder banner

**Files:**
- Modify (or create): `client/src/components/owner/AggregatorOrderControls.jsx`
- Modify (lightly): wherever order rows are rendered to use the new control if applicable

- [ ] **Step 1: Find where aggregator orders are rendered**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb/.worktrees/dyno-rewrite
grep -rn "source.*swiggy\|source.*zomato\|aggregator.*order" client/src/pages client/src/components --include="*.jsx" | head -10
```

- [ ] **Step 2: Add a small `<DynoSyncStatus order={order} />` indicator**

If the rendering location is inside an existing component (`OrdersPage.jsx`, `KitchenDisplay`, etc.), create a small reusable indicator at `client/src/components/aggregator/DynoSyncStatus.jsx`:

```jsx
export default function DynoSyncStatus({ order }) {
  const code = order?.dynoStatusCode;
  if (!code || ![1, 3, 5].includes(code)) return null;
  const label = code === 1 ? 'Sending Accept to Dyno…' :
                code === 3 ? 'Sending Mark Ready to Dyno…' :
                'Sending Reject to Dyno…';
  return (
    <div className="inline-flex items-center gap-1 text-xs text-amber-700">
      <span className="inline-block w-2 h-2 bg-amber-500 rounded-full animate-pulse"></span>
      {label}
    </div>
  );
}
```

In each order-row rendering location, render `<DynoSyncStatus order={order} />` next to the order's status pill.

- [ ] **Step 3: Add the Reject-placeholder banner**

When operator clicks Reject on an aggregator order, surface a one-shot toast/banner: "Reject sent to Dyno — confirm in Dyno's app if the order doesn't clear within 1 minute." Use the existing `setError` / `setSuccess` inline pattern (no toast library in this codebase).

In whichever `handleReject` function exists (likely in `OrdersPage.jsx`), after the PATCH succeeds, check if `order.source === 'swiggy' || order.source === 'zomato'` and show the banner:

```js
if (order.source === 'swiggy' || order.source === 'zomato') {
  setSuccess?.('Reject sent to Dyno — confirm in Dyno\'s app if the order doesn\'t clear within 1 minute.');
}
```

- [ ] **Step 4: Verify build**

```bash
cd client && npm run build 2>&1 | tail -5
```

- [ ] **Step 5: Commit**

```bash
git add client/src/components/aggregator/DynoSyncStatus.jsx client/src/pages/owner/OrdersPage.jsx
git commit -m "feat(dyno): operator UX — pending-sync indicator + reject placeholder banner"
```

---

### Task 24: Update `CLAUDE.md`

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: Find the existing Dyno Aggregator section**

```bash
grep -n "Dyno Aggregator Integration\|aggregator.webhook" /Users/dashdub/Documents/SaaS/restrobomb/.worktrees/dyno-rewrite/CLAUDE.md
```

- [ ] **Step 2: Replace the architecture summary with the new contract**

Locate the "Dyno Aggregator Integration" subsection. Replace its description with:

```markdown
### Dyno Aggregator Integration (`server/src/services/{dyno*,aggregator*}` + `client/src/components/aggregator/`)

Swiggy/Zomato connectivity via the **Dyno Windows/Android app** running on the merchant's counter PC. The app pushes events to + polls our 8-endpoint webhook server. We never call Dyno outbound. Gated by the `aggregatorSync` plan feature and off by default.

**Design spec:** `docs/superpowers/specs/2026-05-02-dyno-aggregator-rewrite-design.md`
**Implementation plan:** `docs/superpowers/plans/2026-05-02-dyno-aggregator-rewrite.md`

**Auth model:** opaque encrypted token-in-path. Superadmin clicks "Rotate token" → server generates `{ token, sec }`, stores `sec` on `Restaurant.integrations.dyno.tokenSecret`, displays the URL `https://api.restrobomb.com/api/v1/webhooks/aggregator/dyno/<token>/orders`. Operator pastes into Dyno's app. `verifyDynoToken` middleware decrypts, matches secret, sets `req.restaurant`.

**The 8 endpoints + healthcheck:**

| Method | Path under `/api/v1/webhooks/aggregator/` | Direction | Purpose |
|---|---|---|---|
| `GET` | `/dyno/status` | public | Healthcheck (Dyno's app verifies URL) |
| `POST` | `/dyno/<T>/orders` | Dyno → us | Push new orders |
| `GET` | `/dyno/<T>/:rid/orders/status` | Dyno polls | Returns pending actions (codes 1, 3, 5) |
| `POST` | `/dyno/<T>/orders/:oid/status` | Dyno → us | Reports back (1→2, 3→4, 5→6) |
| `POST` | `/dyno/<T>/:rid/orders/history` | Dyno → us | 40-order history dump |
| `GET` | `/dyno/<T>/:rid/items` | Dyno polls | Returns pending stock changes |
| `POST` | `/dyno/<T>/:rid/items` | Dyno → us | Full catalog snapshot |
| `POST` | `/dyno/<T>/:rid/items/status` | Dyno → us | Item stock-change result |
| `POST` | `/dyno/<T>/:rid/categories/status` | Dyno → us | Category stock-change result |
| `POST` | `/dyno/<T>/errors` | Dyno → us | Dyno's app self-error log |

**Status code state machine:** 0=new, 1=please-accept, 2=accepted, 3=please-ready, 4=ready, 5=please-reject (TBD pending Dyno confirmation), 6=rejected (TBD).

**Operator workflow:**
- Operator clicks Accept → `setDynoTargetStatus(orderId, 1)` → Dyno polls within seconds, sees code 1, drives Swiggy/Zomato to accept, POSTs back `{ statusCode: 2 }`. We flip Order.status = 'received'.
- Same pattern for Mark Ready (3 → 4) and Reject (5 → 6, placeholder pending Dyno confirmation).

**Removed (deprecated by 2026-05-02 rewrite):**
- `dynoClient.js` (no outbound API exists)
- `dynoSyncQueue.js`
- `dynoHmac.middleware.js` (no body signing in actual contract)
- `DYNO_BASE_URL`, `DYNO_WEBHOOK_SECRET` env vars

**Auth env var:** `PAYMENT_ENCRYPTION_KEY` (64 hex chars) — same key used by other secret-at-rest features.
```

(Adapt to fit the existing CLAUDE.md structure — preserve the surrounding sections.)

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md
git commit -m "docs(claude): update Dyno aggregator section to match 2026-05-02 rewrite"
```

---

## Self-review summary

**Spec coverage check:**

| Spec section | Implementing task |
|---|---|
| §6 Data model | Task 1 |
| §7.1 POST /orders | Task 5 |
| §7.2 GET /orders/status | Task 6 |
| §7.3 POST /orders/:oid/status | Task 7 |
| §7.4 POST /orders/history | Task 8 |
| §7.5 GET /items | Task 9 |
| §7.6 POST /items | Task 10 |
| §7.7 POST /items/status | Task 11 |
| §7.8 POST /categories/status | Task 11 |
| §7.9 POST /errors | Task 12 |
| §7.10 GET /status (healthcheck) | Task 4 |
| §8 Token utility + middleware | Tasks 2, 3 |
| §9 Operator UX (token UI + dashboard accept/reject + item sync) | Tasks 22, 23, 15 |
| §10 Reject Phase 1 placeholder | Task 14 |
| §11 dynoStatusTransition service | Task 13 |
| §12 Decommission | Tasks 16, 17, 18 |
| §13 New files | Tasks 1–13 |
| §14 Tests | Embedded in each task |
| §15 Open questions for Dyno | (Operational, no task) |
| §16 Rollout | (Operational, no task) |

Cron rewrite + log redaction (mentioned across §11.3 and §8.4) are Tasks 19 and 20.

**Placeholder scan:** No "TBD" / "TODO" markers in the task code. The "TBD pending Dyno confirmation" reference for Reject codes is in the spec text + implementation comments (Task 14), not in code that an implementer needs to fill in. The existing "find where aggregator orders are rendered" instruction (Task 23 Step 1) is a literal grep command, not a placeholder.

**Type consistency:** `setDynoTargetStatus(orderId, targetCode)` defined in Task 13 and called identically in Task 14. `verifyDynoToken` defined in Task 3 and used in Task 4. `generateDynoToken({ restaurantId })` consistently called in Tasks 2, 3, 21. Status code constants (0/1/2/3/4/5/6) used consistently across Tasks 5, 6, 7, 11, 13, 14, 19. Schema field names (`dynoStatusCode`, `dynoStatusResponse`, `dynoStatusUpdatedAt`, `tokenSecret`, `tokenIssuedAt`, `tokenLastUsedAt`, `requestOrderHistory`, `requestAllItems`) consistent across Tasks 1, 3, 5, 6, 7, 8, 9, 10, 13, 14, 19, 21.
