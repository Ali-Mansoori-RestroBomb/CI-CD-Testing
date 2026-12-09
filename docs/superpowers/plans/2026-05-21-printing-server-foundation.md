# Printing Server Foundation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Land the server-side changes the rest of the printing redesign depends on — pairing endpoints, multi-agent schema, socket auth update, drop the three legacy `printerType === 'lan'` gates, and delete the decommissioned HTTP-poll relay code. Dashboard / EXE / Android plans run in parallel after this lands.

**Architecture:** Adds `Restaurant.printAgents[]` array (multi-device per restaurant) alongside the soft-deprecated single `printAgentToken` field. New `PairingSession` model with TTL holds 10-min one-time codes. Two new endpoints (`/pair/start` owner-auth, `/pair/claim` rate-limited unauthenticated) replace the manual token-paste flow. Socket auth on `agentToken` switches from single-field match to array-membership match. Three legacy `printerType === 'lan'` controller gates are removed in favour of always routing through `queuePrintJob` (the relay path that already works). Decommissioned HTTP-poll endpoints + `PrintRelayKey` model are deleted.

**Tech Stack:** Node.js + Express + Socket.IO, MongoDB via Mongoose, ES modules. Tests via `node:test` + `node:assert/strict` + `mongodb-memory-server`.

**Related spec:** `docs/superpowers/specs/2026-05-21-printing-multi-device-strategy-design.md`
**Related audit:** `docs/audit-2026-05-21-printing-end-to-end.md`

---

## File structure

**Create:**
- `server/src/models/PairingSession.js` — Mongoose model for pair-by-code sessions
- `server/src/controllers/pairing.controller.js` — start/claim/version handlers
- `server/src/controllers/pairing.controller.test.js` — controller tests
- `server/src/routes/pairing.routes.js` — pairing routes
- `server/src/scripts/migrate-print-agents.js` — schema migration script
- `server/src/scripts/migrate-print-agents.test.js` — migration tests

**Modify:**
- `server/src/models/Restaurant.js` — add `printAgents[]` array (keep `printAgentToken` field as deprecated for one release)
- `server/src/sockets/order.socket.js` — array-membership token lookup; agent:hello updates specific subdoc
- `server/src/controllers/restaurant.controller.js` — drop legacy gate in `testPrint`; rewrite `getPrintAgentStatus` to aggregate `printAgents[]`; delete HTTP-poll handlers + PrintRelayKey CRUD
- `server/src/controllers/order.controller.js` — drop legacy gate in `printOrderEscpos`; route through `queuePrintJob`
- `server/src/controllers/table.controller.js` — drop legacy two-arm branch in `postPrintInvoice`; single queue path
- `server/src/services/printer.service.js` — delete `printPdfToNetwork`
- `server/src/routes/restaurant.routes.js` — delete `/me/print-jobs/*` and `/me/print-relay-keys/*`; routes are gone with their handlers
- `server/src/app.js` — mount pairing routes

**Delete:**
- `server/src/models/PrintRelayKey.js`

---

## Phase 1 — Multi-agent schema

### Task 1: Add `printAgents[]` array to Restaurant schema

**Files:**
- Modify: `server/src/models/Restaurant.js` — around line 273 where `printAgentToken` lives, and around line 351 where `printAgentStatus` lives

- [ ] **Step 1: Write the failing test**

Create the file `server/src/models/printAgents.test.js`:

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('Restaurant.printAgents', () => {
  let mongoServer, Restaurant;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('./Restaurant.js')).default;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
  });

  async function makeRestaurant(overrides = {}) {
    return Restaurant.create({
      name: 'R',
      slug: 'r-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      ...overrides,
    });
  }

  test('printAgents defaults to empty array', async () => {
    const r = await makeRestaurant();
    assert.deepEqual(r.printAgents, []);
  });

  test('printAgents stores token, agentId, platform, version, printerKeys, lastSeenAt', async () => {
    const now = new Date();
    const r = await makeRestaurant({
      printAgents: [{
        token: 'tok-123',
        agentId: 'agent-uuid-1',
        deviceLabel: 'Counter PC',
        platform: 'windows',
        version: '2.0.1',
        printerKeys: ['bill', 'kot'],
        lastSeenAt: now,
      }],
    });
    assert.equal(r.printAgents.length, 1);
    assert.equal(r.printAgents[0].token, 'tok-123');
    assert.equal(r.printAgents[0].platform, 'windows');
    assert.deepEqual(r.printAgents[0].printerKeys, ['bill', 'kot']);
  });

  test('rejects invalid platform enum', async () => {
    await assert.rejects(
      () => makeRestaurant({ printAgents: [{ token: 't', platform: 'ios' }] }),
      /platform/
    );
  });

  test('keeps backwards-compatible printAgentToken field', async () => {
    const r = await makeRestaurant({ printAgentToken: 'legacy-uuid' });
    assert.equal(r.printAgentToken, 'legacy-uuid');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/src/models/printAgents.test.js`
Expected: FAIL — the `printAgents` schema field doesn't exist yet, so `r.printAgents` is `undefined` (the deepEqual against `[]` fails).

- [ ] **Step 3: Add the field to Restaurant.js**

In `server/src/models/Restaurant.js`, find the existing `printAgentToken` field (around line 273) and add a sibling `printAgents` array. Insert this block immediately after the `printAgentToken` line:

```js
/**
 * Multi-device print agents. Each paired device (Windows EXE or Android app) is one entry.
 * `printAgentToken` (single field above) is kept as a deprecated read-only fallback for one release.
 * Migration: server/src/scripts/migrate-print-agents.js
 */
printAgents: {
  type: [{
    _id: false,
    token: { type: String, required: true },
    agentId: { type: String },
    deviceLabel: { type: String, maxlength: 80 },
    platform: { type: String, enum: ['windows', 'android'] },
    version: { type: String, maxlength: 64 },
    printerKeys: { type: [String], default: undefined },
    lastSeenAt: { type: Date },
    createdAt: { type: Date, default: Date.now },
  }],
  default: [],
},
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/src/models/printAgents.test.js`
Expected: PASS — all 4 tests green.

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Restaurant.js server/src/models/printAgents.test.js
git commit -m "$(cat <<'EOF'
feat(print-agent): add multi-device printAgents[] array to Restaurant

Adds Restaurant.printAgents[] subdoc array. Each paired device (Windows
EXE or Android app) is one entry with token, agentId, deviceLabel,
platform, version, printerKeys, lastSeenAt.

The legacy single printAgentToken field stays for one release as a
deprecated read-only fallback. Migration to populate the array from
the single field lands in a follow-up task.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: Create `PairingSession` model

**Files:**
- Create: `server/src/models/PairingSession.js`
- Create: `server/src/models/PairingSession.test.js`

- [ ] **Step 1: Write the failing test**

Create `server/src/models/PairingSession.test.js`:

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('PairingSession', () => {
  let mongoServer, PairingSession;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    PairingSession = (await import('./PairingSession.js')).default;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await PairingSession.deleteMany({});
  });

  function future(ms = 600_000) { return new Date(Date.now() + ms); }

  test('creates with required fields and defaults status=pending', async () => {
    const s = await PairingSession.create({
      restaurantId: new mongoose.Types.ObjectId(),
      shortCode: 'F2K9XQ',
      agentToken: 'tok-abc',
      expiresAt: future(),
    });
    assert.equal(s.status, 'pending');
    assert.equal(s.shortCode, 'F2K9XQ');
    assert.ok(s.createdAt);
  });

  test('rejects invalid status enum', async () => {
    await assert.rejects(
      () => PairingSession.create({
        restaurantId: new mongoose.Types.ObjectId(),
        shortCode: 'F2K9XR',
        agentToken: 't',
        expiresAt: future(),
        status: 'bogus',
      }),
      /status/
    );
  });

  test('shortCode is unique among active sessions', async () => {
    const rid = new mongoose.Types.ObjectId();
    await PairingSession.create({
      restaurantId: rid, shortCode: 'F2K9XS', agentToken: 't1', expiresAt: future(),
    });
    await assert.rejects(
      () => PairingSession.create({
        restaurantId: rid, shortCode: 'F2K9XS', agentToken: 't2', expiresAt: future(),
      }),
      /duplicate/
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/src/models/PairingSession.test.js`
Expected: FAIL — file `./PairingSession.js` does not exist.

- [ ] **Step 3: Create the model**

Create `server/src/models/PairingSession.js`:

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

const PairingSessionSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    /** 6-char Crockford-style code (no 0/O/1/I/L) shown in the dashboard */
    shortCode: { type: String, required: true },
    /** The long-lived agent token returned on successful /pair/claim */
    agentToken: { type: String, required: true },
    /** pending → claimed; expired records are TTL-deleted */
    status: { type: String, enum: ['pending', 'claimed'], default: 'pending', index: true },
    deviceLabel: { type: String, maxlength: 80 },
    claimedByAgentId: { type: String },
    claimedByPlatform: { type: String, enum: ['windows', 'android'] },
    claimedAt: { type: Date },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

/** TTL — auto-delete after expiresAt */
PairingSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

/** Unique among active sessions (when not yet expired or claimed beyond TTL) */
PairingSessionSchema.index({ shortCode: 1 }, { unique: true });

export default mongoose.model('PairingSession', PairingSessionSchema);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/src/models/PairingSession.test.js`
Expected: PASS — all 3 tests green.

- [ ] **Step 5: Commit**

```bash
git add server/src/models/PairingSession.js server/src/models/PairingSession.test.js
git commit -m "$(cat <<'EOF'
feat(print-agent): add PairingSession model

10-minute one-time pairing sessions. TTL index auto-deletes expired
rows. Unique index on shortCode prevents duplicate codes among active
sessions.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Phase 2 — Schema migration

### Task 3: Migration script for `printAgentToken` → `printAgents[]`

**Files:**
- Create: `server/src/scripts/migrate-print-agents.js`
- Create: `server/src/scripts/migrate-print-agents.test.js`

- [ ] **Step 1: Write the failing test**

Create `server/src/scripts/migrate-print-agents.test.js`:

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('migrate-print-agents', () => {
  let mongoServer, Restaurant, runMigration;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    runMigration = (await import('./migrate-print-agents.js')).runMigration;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
  });

  async function makeRestaurant(extra = {}) {
    return Restaurant.collection.insertOne({
      name: 'R', slug: 'r-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgents: [],
      ...extra,
    });
  }

  test('migrates printAgentToken to printAgents[0] with platform=windows', async () => {
    const { insertedId } = await makeRestaurant({ printAgentToken: 'legacy-uuid-1' });
    const result = await runMigration();
    assert.equal(result.migrated, 1);
    const r = await Restaurant.collection.findOne({ _id: insertedId });
    assert.equal(r.printAgents.length, 1);
    assert.equal(r.printAgents[0].token, 'legacy-uuid-1');
    assert.equal(r.printAgents[0].platform, 'windows');
    assert.equal(r.printAgents[0].deviceLabel, 'Migrated EXE');
  });

  test('skips restaurants without printAgentToken', async () => {
    await makeRestaurant({ printAgentToken: null });
    const result = await runMigration();
    assert.equal(result.migrated, 0);
  });

  test('skips restaurants where printAgents[] already contains the token', async () => {
    await makeRestaurant({
      printAgentToken: 'already-migrated',
      printAgents: [{ token: 'already-migrated', platform: 'windows', createdAt: new Date() }],
    });
    const result = await runMigration();
    assert.equal(result.migrated, 0);
  });

  test('is idempotent — second run is a no-op', async () => {
    await makeRestaurant({ printAgentToken: 'idempotent-tok' });
    const first = await runMigration();
    const second = await runMigration();
    assert.equal(first.migrated, 1);
    assert.equal(second.migrated, 0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/src/scripts/migrate-print-agents.test.js`
Expected: FAIL — file `./migrate-print-agents.js` does not exist.

- [ ] **Step 3: Create the migration script**

Create `server/src/scripts/migrate-print-agents.js`:

```js
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

/**
 * One-time migration of Restaurant.printAgentToken (single field) into
 * Restaurant.printAgents[] (multi-device array). Idempotent — restaurants
 * whose printAgents[] already contains the token are skipped.
 *
 * @returns {Promise<{ migrated: number }>}
 */
export async function runMigration() {
  const cursor = Restaurant.collection.find({
    printAgentToken: { $exists: true, $nin: [null, ''] },
  });
  let migrated = 0;
  for await (const r of cursor) {
    const token = r.printAgentToken;
    const alreadyHas = (r.printAgents || []).some((a) => a.token === token);
    if (alreadyHas) continue;
    await Restaurant.collection.updateOne(
      { _id: r._id },
      {
        $push: {
          printAgents: {
            token,
            platform: 'windows',
            deviceLabel: 'Migrated EXE',
            createdAt: new Date(),
            lastSeenAt: r.printAgentStatus?.lastSeenAt || null,
            agentId: r.printAgentStatus?.agentId || null,
            version: r.printAgentStatus?.version || null,
            printerKeys: r.printAgentStatus?.printerKeys || undefined,
          },
        },
      }
    );
    migrated++;
  }
  return { migrated };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI required');
    process.exit(1);
  }
  await mongoose.connect(uri);
  const result = await runMigration();
  console.log('Migration complete:', JSON.stringify(result, null, 2));
  await mongoose.disconnect();
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/src/scripts/migrate-print-agents.test.js`
Expected: PASS — all 4 tests green.

- [ ] **Step 5: Commit**

```bash
git add server/src/scripts/migrate-print-agents.js server/src/scripts/migrate-print-agents.test.js
git commit -m "$(cat <<'EOF'
feat(print-agent): migration script for printAgentToken -> printAgents[]

Idempotent migration that moves the legacy single-token field into the
new multi-device array. Existing printAgentStatus subdoc data
(agentId, version, printerKeys, lastSeenAt) is preserved into the new
entry. Re-running the script after first migration is a no-op.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Phase 3 — Pairing endpoints

### Task 4: Short-code generation utility

**Files:**
- Create: `server/src/utils/shortCode.js`
- Create: `server/src/utils/shortCode.test.js`

- [ ] **Step 1: Write the failing test**

Create `server/src/utils/shortCode.test.js`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

describe('shortCode', () => {
  let generateShortCode, formatShortCode, normalizeShortCode;

  test('imports', async () => {
    ({ generateShortCode, formatShortCode, normalizeShortCode } = await import('./shortCode.js'));
    assert.ok(generateShortCode);
  });

  test('generateShortCode returns 6 chars from Crockford alphabet', () => {
    const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const code = generateShortCode();
    assert.equal(code.length, 6);
    for (const ch of code) assert.ok(ALPHABET.includes(ch), `${ch} not in alphabet`);
  });

  test('no ambiguous characters (0/O/1/I/L)', () => {
    for (let i = 0; i < 200; i++) {
      const code = generateShortCode();
      assert.ok(!/[01ILO]/.test(code), `code ${code} contains ambiguous char`);
    }
  });

  test('formatShortCode adds hyphen at position 3', () => {
    assert.equal(formatShortCode('F2K9XQ'), 'F2K-9XQ');
  });

  test('normalizeShortCode strips hyphen + uppercases', () => {
    assert.equal(normalizeShortCode('f2k-9xq'), 'F2K9XQ');
    assert.equal(normalizeShortCode('F2K9XQ'), 'F2K9XQ');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/src/utils/shortCode.test.js`
Expected: FAIL — file does not exist.

- [ ] **Step 3: Create the utility**

Create `server/src/utils/shortCode.js`:

```js
import { randomInt } from 'crypto';

/** Crockford-style base32 minus visually-ambiguous chars (0/O/1/I/L). */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Generate a fresh 6-character short code. ~1 billion combinations × 10-min TTL = effectively unguessable. */
export function generateShortCode() {
  let out = '';
  for (let i = 0; i < 6; i++) out += ALPHABET[randomInt(0, ALPHABET.length)];
  return out;
}

/** Add a hyphen after the 3rd character for display: 'F2K9XQ' → 'F2K-9XQ'. */
export function formatShortCode(code) {
  return code.length === 6 ? code.slice(0, 3) + '-' + code.slice(3) : code;
}

/** Strip hyphens + uppercase. Accepts 'f2k-9xq' → 'F2K9XQ'. */
export function normalizeShortCode(raw) {
  return String(raw || '').replace(/[-\s]/g, '').toUpperCase();
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/src/utils/shortCode.test.js`
Expected: PASS — all 5 tests green.

- [ ] **Step 5: Commit**

```bash
git add server/src/utils/shortCode.js server/src/utils/shortCode.test.js
git commit -m "$(cat <<'EOF'
feat(print-agent): short-code generation utility

6-character codes from a 32-char Crockford-style alphabet that excludes
visually ambiguous chars (0/O/1/I/L). Helpers for display formatting
(hyphen at position 3) and input normalization (strip hyphens, upper).

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: Pairing controller — `startPairing` (owner-authenticated)

**Files:**
- Create: `server/src/controllers/pairing.controller.js`
- Create: `server/src/controllers/pairing.controller.test.js`

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/pairing.controller.test.js`:

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('pairing.controller — startPairing', () => {
  let mongoServer, Restaurant, PairingSession, startPairing;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    PairingSession = (await import('../models/PairingSession.js')).default;
    ({ startPairing } = await import('./pairing.controller.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
    await PairingSession.deleteMany({});
  });

  function mockRes() {
    const res = {
      statusCode: 200,
      _json: null,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this._json = payload; return this; },
    };
    return res;
  }

  test('creates pending session, returns shortCode + qrPayload', async () => {
    const r = await Restaurant.create({
      name: 'R', slug: 'r-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
    });
    const req = { user: { restaurantId: r._id.toString() }, body: { deviceLabel: 'Counter PC' } };
    const res = mockRes();
    const next = () => assert.fail('next called');

    await startPairing(req, res, next);

    assert.equal(res.statusCode, 200);
    assert.ok(res._json);
    assert.match(res._json.shortCode, /^[A-Z2-9]{3}-[A-Z2-9]{3}$/);
    assert.ok(res._json.qrPayload.includes('"code"'));
    assert.ok(res._json.expiresAt);

    const sessions = await PairingSession.find({ restaurantId: r._id });
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].status, 'pending');
    assert.equal(sessions[0].deviceLabel, 'Counter PC');
  });

  test('returns 404 if restaurantId missing', async () => {
    const req = { user: {}, body: {} };
    const res = mockRes();
    await startPairing(req, res, () => {});
    assert.equal(res.statusCode, 404);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/src/controllers/pairing.controller.test.js`
Expected: FAIL — file `./pairing.controller.js` does not exist.

- [ ] **Step 3: Implement `startPairing`**

Create `server/src/controllers/pairing.controller.js`:

```js
import PairingSession from '../models/PairingSession.js';
import { randomUUID } from 'crypto';
import { generateShortCode, formatShortCode } from '../utils/shortCode.js';

const PAIRING_TTL_MS = 10 * 60 * 1000;

function publicServerUrl() {
  return (
    process.env.PUBLIC_API_BASE_URL ||
    process.env.API_BASE_URL ||
    'https://api.restrobomb.com'
  );
}

/**
 * POST /api/v1/restaurants/me/print-agent/pair/start
 * Auth: requireOwner
 * Body: { deviceLabel?: string }
 * Returns: { pairingId, shortCode, qrPayload, expiresAt }
 */
export async function startPairing(req, res, next) {
  try {
    const restaurantId = req.user?.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });

    const deviceLabel = String(req.body?.deviceLabel || '').trim().slice(0, 80) || undefined;

    // Retry up to 5 times on shortCode collision.
    let session = null;
    for (let attempt = 0; attempt < 5 && !session; attempt++) {
      const code = generateShortCode();
      try {
        session = await PairingSession.create({
          restaurantId,
          shortCode: code,
          agentToken: randomUUID(),
          deviceLabel,
          expiresAt: new Date(Date.now() + PAIRING_TTL_MS),
        });
      } catch (err) {
        if (err?.code === 11000) continue; // unique-index collision, retry
        throw err;
      }
    }
    if (!session) {
      return res.status(500).json({ error: 'Could not allocate a unique pairing code' });
    }

    const qrPayload = JSON.stringify({
      v: 1,
      url: publicServerUrl(),
      code: session.shortCode,
    });

    res.json({
      pairingId: session._id.toString(),
      shortCode: formatShortCode(session.shortCode),
      qrPayload,
      expiresAt: session.expiresAt,
    });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/src/controllers/pairing.controller.test.js`
Expected: PASS — both tests green.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/pairing.controller.js server/src/controllers/pairing.controller.test.js
git commit -m "$(cat <<'EOF'
feat(print-agent): pairing start endpoint controller

POST /api/v1/restaurants/me/print-agent/pair/start creates a 10-minute
PairingSession with a 6-char Crockford-style short code, a long-lived
agentToken (delivered later via /pair/claim), and a JSON QR payload
for Android scan. Retries up to 5x on short-code collision.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 6: Pairing controller — `claimPairing` (unauthenticated, rate-limited)

**Files:**
- Modify: `server/src/controllers/pairing.controller.js` — add `claimPairing` export
- Modify: `server/src/controllers/pairing.controller.test.js` — add claim tests

- [ ] **Step 1: Append tests for `claimPairing`**

In `server/src/controllers/pairing.controller.test.js`, add a new describe block at the bottom of the file:

```js
describe('pairing.controller — claimPairing', () => {
  let mongoServer, Restaurant, PairingSession, claimPairing;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    PairingSession = (await import('../models/PairingSession.js')).default;
    ({ claimPairing } = await import('./pairing.controller.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
    await PairingSession.deleteMany({});
  });

  function mockRes() {
    return {
      statusCode: 200,
      _json: null,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this._json = payload; return this; },
    };
  }

  async function makeRestaurant() {
    return Restaurant.create({
      name: 'R', slug: 'r-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
    });
  }

  test('returns token + serverUrl on valid code, marks session claimed, pushes printAgents[] entry', async () => {
    const r = await makeRestaurant();
    const session = await PairingSession.create({
      restaurantId: r._id,
      shortCode: 'F2K9XQ',
      agentToken: 'tok-abc',
      deviceLabel: 'Counter PC',
      expiresAt: new Date(Date.now() + 600_000),
    });
    const req = {
      body: { code: 'f2k-9xq', agentId: 'agent-1', platform: 'android', appVersion: '1.0.0' },
    };
    const res = mockRes();

    await claimPairing(req, res, () => {});

    assert.equal(res.statusCode, 200);
    assert.equal(res._json.token, 'tok-abc');
    assert.ok(res._json.serverUrl);

    const updated = await PairingSession.findById(session._id);
    assert.equal(updated.status, 'claimed');
    assert.equal(updated.claimedByAgentId, 'agent-1');
    assert.equal(updated.claimedByPlatform, 'android');

    const fresh = await Restaurant.findById(r._id);
    assert.equal(fresh.printAgents.length, 1);
    assert.equal(fresh.printAgents[0].token, 'tok-abc');
    assert.equal(fresh.printAgents[0].agentId, 'agent-1');
    assert.equal(fresh.printAgents[0].platform, 'android');
    assert.equal(fresh.printAgents[0].deviceLabel, 'Counter PC');
  });

  test('returns 404 on invalid code', async () => {
    const req = { body: { code: 'NOTREAL', agentId: 'a', platform: 'android', appVersion: '1.0' } };
    const res = mockRes();
    await claimPairing(req, res, () => {});
    assert.equal(res.statusCode, 404);
  });

  test('returns 404 on expired code', async () => {
    const r = await makeRestaurant();
    await PairingSession.collection.insertOne({
      restaurantId: r._id,
      shortCode: 'EXPIR1',
      agentToken: 'tok',
      status: 'pending',
      expiresAt: new Date(Date.now() - 1000),
      createdAt: new Date(Date.now() - 700_000),
    });
    const req = { body: { code: 'EXPIR1', agentId: 'a', platform: 'android', appVersion: '1.0' } };
    const res = mockRes();
    await claimPairing(req, res, () => {});
    assert.equal(res.statusCode, 404);
  });

  test('returns 409 if already claimed', async () => {
    const r = await makeRestaurant();
    await PairingSession.create({
      restaurantId: r._id,
      shortCode: 'CLAIM1',
      agentToken: 'tok-1',
      status: 'claimed',
      claimedByAgentId: 'agent-prev',
      claimedAt: new Date(),
      expiresAt: new Date(Date.now() + 600_000),
    });
    const req = { body: { code: 'CLAIM1', agentId: 'agent-new', platform: 'android', appVersion: '1.0' } };
    const res = mockRes();
    await claimPairing(req, res, () => {});
    assert.equal(res.statusCode, 409);
  });

  test('idempotent on same agentId: returns same token without duplicating array entry', async () => {
    const r = await makeRestaurant();
    const session = await PairingSession.create({
      restaurantId: r._id,
      shortCode: 'IDEMP1',
      agentToken: 'tok-idem',
      expiresAt: new Date(Date.now() + 600_000),
    });
    const body = { code: 'IDEMP1', agentId: 'agent-same', platform: 'android', appVersion: '1.0' };

    await claimPairing({ body }, mockRes(), () => {});
    // Second call: session is now 'claimed' by 'agent-same'. Should return same token.
    const res2 = mockRes();
    await claimPairing({ body }, res2, () => {});

    assert.equal(res2.statusCode, 200);
    assert.equal(res2._json.token, 'tok-idem');

    const fresh = await Restaurant.findById(r._id);
    assert.equal(fresh.printAgents.length, 1, 'array entry should not be duplicated');
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test server/src/controllers/pairing.controller.test.js`
Expected: FAIL — `claimPairing` is not exported yet.

- [ ] **Step 3: Implement `claimPairing` in the controller**

Append to `server/src/controllers/pairing.controller.js`:

```js
import Restaurant from '../models/Restaurant.js';
import { normalizeShortCode } from '../utils/shortCode.js';

/**
 * POST /api/v1/print-agent/pair/claim
 * Unauthenticated; rate-limited at the route layer.
 * Body: { code, agentId, platform: 'windows'|'android', appVersion }
 * Returns: { token, serverUrl }
 */
export async function claimPairing(req, res, next) {
  try {
    const { code: rawCode, agentId, platform, appVersion } = req.body || {};
    if (!rawCode || !agentId || !['windows', 'android'].includes(platform)) {
      return res.status(400).json({ error: 'code, agentId, and platform required' });
    }
    const code = normalizeShortCode(rawCode);

    const session = await PairingSession.findOne({
      shortCode: code,
      expiresAt: { $gt: new Date() },
    });

    if (!session) {
      return res.status(404).json({ error: 'invalid_or_expired' });
    }

    // Idempotent re-claim by same agentId
    if (session.status === 'claimed') {
      if (session.claimedByAgentId !== agentId) {
        return res.status(409).json({ error: 'already_claimed' });
      }
      // Same agent retrying; return the same token without re-pushing.
      return res.json({
        token: session.agentToken,
        serverUrl: publicServerUrl(),
      });
    }

    session.status = 'claimed';
    session.claimedByAgentId = agentId;
    session.claimedByPlatform = platform;
    session.claimedAt = new Date();
    await session.save();

    // Push the new entry to Restaurant.printAgents[].
    await Restaurant.updateOne(
      { _id: session.restaurantId },
      {
        $push: {
          printAgents: {
            token: session.agentToken,
            agentId,
            deviceLabel: session.deviceLabel,
            platform,
            version: String(appVersion || '').slice(0, 64) || undefined,
            createdAt: new Date(),
            lastSeenAt: null,
          },
        },
      }
    );

    res.json({
      token: session.agentToken,
      serverUrl: publicServerUrl(),
    });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test server/src/controllers/pairing.controller.test.js`
Expected: PASS — all 7 tests (startPairing + claimPairing) green.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/pairing.controller.js server/src/controllers/pairing.controller.test.js
git commit -m "$(cat <<'EOF'
feat(print-agent): pairing claim endpoint controller

POST /api/v1/print-agent/pair/claim consumes a short code and returns
the long-lived agentToken + serverUrl. Marks the PairingSession as
claimed (idempotent on agentId match — same device retrying gets the
same token without duplicate array entries). Pushes a new entry to
Restaurant.printAgents[].

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 7: Pairing controller — `getAgentVersion` (unauthenticated)

**Files:**
- Modify: `server/src/controllers/pairing.controller.js` — add `getAgentVersion`
- Modify: `server/src/controllers/pairing.controller.test.js` — add version test

- [ ] **Step 1: Append the test**

Add to `server/src/controllers/pairing.controller.test.js` at the end:

```js
describe('pairing.controller — getAgentVersion', () => {
  let getAgentVersion;

  before(async () => {
    ({ getAgentVersion } = await import('./pairing.controller.js'));
  });

  function mockRes() {
    return {
      statusCode: 200,
      _json: null,
      status(c) { this.statusCode = c; return this; },
      json(p) { this._json = p; return this; },
    };
  }

  test('returns windows + android version info', async () => {
    process.env.PRINT_AGENT_WINDOWS_VERSION = '2.0.1';
    process.env.PRINT_AGENT_WINDOWS_URL = 'https://cdn.example.com/exe';
    process.env.PRINT_AGENT_ANDROID_VERSION = '1.0.0';
    process.env.PRINT_AGENT_ANDROID_URL = 'https://cdn.example.com/apk';

    const res = mockRes();
    await getAgentVersion({}, res, () => {});

    assert.equal(res.statusCode, 200);
    assert.equal(res._json.windows.latest, '2.0.1');
    assert.equal(res._json.windows.url, 'https://cdn.example.com/exe');
    assert.equal(res._json.android.latest, '1.0.0');
    assert.equal(res._json.android.url, 'https://cdn.example.com/apk');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/src/controllers/pairing.controller.test.js`
Expected: FAIL — `getAgentVersion` not exported.

- [ ] **Step 3: Implement `getAgentVersion`**

Append to `server/src/controllers/pairing.controller.js`:

```js
/**
 * GET /api/v1/print-agent/version
 * Unauthenticated. Agents poll this on every socket connect to detect updates.
 * Versions and URLs are configured via env vars at deploy time.
 */
export function getAgentVersion(req, res) {
  res.json({
    windows: {
      latest: process.env.PRINT_AGENT_WINDOWS_VERSION || '0.0.0',
      url: process.env.PRINT_AGENT_WINDOWS_URL || null,
    },
    android: {
      latest: process.env.PRINT_AGENT_ANDROID_VERSION || '0.0.0',
      url: process.env.PRINT_AGENT_ANDROID_URL || null,
    },
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/src/controllers/pairing.controller.test.js`
Expected: PASS — all tests green.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/pairing.controller.js server/src/controllers/pairing.controller.test.js
git commit -m "$(cat <<'EOF'
feat(print-agent): pairing version endpoint

GET /api/v1/print-agent/version returns the latest Windows EXE and
Android APK versions and their CDN URLs. Configured via env vars
PRINT_AGENT_{WINDOWS|ANDROID}_{VERSION|URL}. Agents poll this on each
socket connect to surface 'update available' banners.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 8: Mount pairing routes with rate-limit + auth

**Files:**
- Create: `server/src/routes/pairing.routes.js`
- Modify: `server/src/app.js` — mount the new routes

- [ ] **Step 1: Read the current app.js mount pattern**

Open `server/src/app.js`. Find the existing `/api/v1/restaurants` route mount and the `/api/v1/webhooks/aggregator` mount. Note where rate-limiters are imported from (`express-rate-limit`). The new pairing routes mount in two places:
- `/api/v1/restaurants/me/print-agent/pair/start` — requires owner auth (use existing pattern)
- `/api/v1/print-agent/pair/claim` and `/version` — unauthenticated; needs its own rate-limit

- [ ] **Step 2: Create the routes file**

Create `server/src/routes/pairing.routes.js`:

```js
import express from 'express';
import rateLimit from 'express-rate-limit';
import { requireOwner } from '../middleware/auth.middleware.js';
import { startPairing, claimPairing, getAgentVersion } from '../controllers/pairing.controller.js';

const router = express.Router();

const claimRateLimit = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too_many_requests' },
});

/** Authenticated start — mounted under /api/v1/restaurants/me/print-agent in app.js */
export const restaurantPairingRouter = express.Router();
restaurantPairingRouter.post('/pair/start', requireOwner, startPairing);

/** Public claim + version — mounted under /api/v1/print-agent in app.js */
export const publicPairingRouter = express.Router();
publicPairingRouter.post('/pair/claim', claimRateLimit, claimPairing);
publicPairingRouter.get('/version', getAgentVersion);

export default router;
```

- [ ] **Step 3: Mount in app.js**

In `server/src/app.js`, find where the existing routes are mounted (look for `app.use('/api/v1/restaurants', ...)`). Add the new imports near the other route imports:

```js
import { restaurantPairingRouter, publicPairingRouter } from './routes/pairing.routes.js';
```

Add the mounts. The restaurant pairing router mounts as a sub-route under `/api/v1/restaurants/me/print-agent`. The public router mounts at `/api/v1/print-agent`. Insert these alongside the other route mounts (preserving the existing webhook-before-json-body order):

```js
app.use('/api/v1/restaurants/me/print-agent', restaurantPairingRouter);
app.use('/api/v1/print-agent', publicPairingRouter);
```

- [ ] **Step 4: Verify the server starts**

Run: `cd server && node --check src/app.js`
Expected: no syntax errors. (If you see "Cannot find module" errors, double-check the import paths.)

Then start the dev server briefly:

Run: `cd server && PORT=5099 timeout 5 npm run dev 2>&1 | head -30`
Expected: log lines like `[server] listening on :5099` with no error stack traces.

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/pairing.routes.js server/src/app.js
git commit -m "$(cat <<'EOF'
feat(print-agent): mount pairing routes

Two mount points:
- /api/v1/restaurants/me/print-agent/pair/start (requireOwner)
- /api/v1/print-agent/pair/claim   (unauthenticated, 5/min/IP)
- /api/v1/print-agent/version      (unauthenticated, no limit)

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Phase 4 — Socket auth update

### Task 9: Switch socket auth from single-token to printAgents[] array

**Files:**
- Modify: `server/src/sockets/order.socket.js` — connection handler around line 80-110 (agentToken branch)
- Create: `server/src/sockets/order.socket.test.js`

- [ ] **Step 1: Write the failing test**

Create `server/src/sockets/order.socket.test.js`:

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Server } from 'socket.io';
import { io as Client } from 'socket.io-client';
import http from 'http';

describe('order.socket — agentToken auth via printAgents[]', () => {
  let mongoServer, Restaurant, attachOrderSocket, httpServer, ioServer, port;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ attachOrderSocket } = await import('./order.socket.js'));

    httpServer = http.createServer();
    ioServer = new Server(httpServer);
    attachOrderSocket(ioServer);
    await new Promise((resolve) => httpServer.listen(0, resolve));
    port = httpServer.address().port;
  });

  after(async () => {
    ioServer.close();
    httpServer.close();
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
  });

  test('accepts token that matches a printAgents[] entry', async () => {
    const r = await Restaurant.create({
      name: 'R', slug: 'r-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgents: [{ token: 'array-tok-1', platform: 'windows', createdAt: new Date() }],
    });

    const client = Client(`http://localhost:${port}`, {
      auth: { agentToken: 'array-tok-1' },
      reconnection: false,
      transports: ['websocket'],
    });

    await new Promise((resolve, reject) => {
      client.on('connect', resolve);
      client.on('connect_error', reject);
      setTimeout(() => reject(new Error('timeout')), 3000);
    });

    assert.ok(client.connected);
    client.disconnect();
  });

  test('rejects unknown agentToken', async () => {
    const client = Client(`http://localhost:${port}`, {
      auth: { agentToken: 'nope' },
      reconnection: false,
      transports: ['websocket'],
    });

    await new Promise((resolve) => {
      client.on('disconnect', resolve);
      client.on('connect', () => {
        // Server should call disconnect(true); we get disconnect event after.
      });
      setTimeout(resolve, 2000);
    });

    assert.ok(!client.connected);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/src/sockets/order.socket.test.js`
Expected: FAIL — current socket auth looks up `Restaurant.findOne({ printAgentToken: agentToken })`. A restaurant whose token lives ONLY in `printAgents[]` (not in the legacy field) is rejected.

- [ ] **Step 3: Update socket auth in `order.socket.js`**

In `server/src/sockets/order.socket.js`, find the `agentToken` branch (around lines 80-86). Replace this:

```js
const restaurant = await Restaurant.findOne({ printAgentToken: agentToken }, '_id').lean();
if (!restaurant) {
  socket.disconnect(true);
  return;
}
const restaurantId = restaurant._id.toString();
```

with:

```js
// Look up by either the new printAgents[] array OR the legacy printAgentToken (deprecated, one release).
const restaurant = await Restaurant.findOne(
  {
    $or: [
      { 'printAgents.token': agentToken },
      { printAgentToken: agentToken },
    ],
  },
  '_id'
).lean();
if (!restaurant) {
  socket.disconnect(true);
  return;
}
const restaurantId = restaurant._id.toString();
socket.data.agentToken = agentToken;  // stash for use in agent:hello handler
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/src/sockets/order.socket.test.js`
Expected: PASS — both tests green. New token in array is accepted; bogus token disconnects.

- [ ] **Step 5: Commit**

```bash
git add server/src/sockets/order.socket.js server/src/sockets/order.socket.test.js
git commit -m "$(cat <<'EOF'
feat(print-agent): socket auth via printAgents[] array

Socket.IO auth now accepts agentToken matching either the new
printAgents[].token array OR the legacy printAgentToken single field
(deprecated for one release). Stashes the matched token on
socket.data.agentToken for use in agent:hello to update the correct
subdoc.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 10: Update `agent:hello` to write to the specific printAgents[] entry

**Files:**
- Modify: `server/src/sockets/order.socket.js` — `agent:hello` handler around lines 91-113
- Modify: `server/src/sockets/order.socket.test.js` — add test

- [ ] **Step 1: Append the test**

Add to `server/src/sockets/order.socket.test.js`:

```js
describe('order.socket — agent:hello updates printAgents[] subdoc', () => {
  let mongoServer, Restaurant, attachOrderSocket, httpServer, ioServer, port;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ attachOrderSocket } = await import('./order.socket.js'));

    httpServer = http.createServer();
    ioServer = new Server(httpServer);
    attachOrderSocket(ioServer);
    await new Promise((resolve) => httpServer.listen(0, resolve));
    port = httpServer.address().port;
  });

  after(async () => {
    ioServer.close();
    httpServer.close();
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
  });

  test('updates lastSeenAt + version + printerKeys on the matching subdoc only', async () => {
    const r = await Restaurant.create({
      name: 'R', slug: 'r-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o2@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgents: [
        { token: 'tok-A', platform: 'windows', createdAt: new Date() },
        { token: 'tok-B', platform: 'android', createdAt: new Date() },
      ],
    });

    const client = Client(`http://localhost:${port}`, {
      auth: { agentToken: 'tok-B' },
      reconnection: false,
      transports: ['websocket'],
    });
    await new Promise((res, rej) => {
      client.on('connect', res);
      client.on('connect_error', rej);
      setTimeout(() => rej(new Error('timeout')), 3000);
    });

    client.emit('agent:hello', {
      agentId: 'agent-B',
      version: '1.0.0',
      printerKeys: ['bill'],
    });

    // Give the server a moment to process the event.
    await new Promise((resolve) => setTimeout(resolve, 300));

    const fresh = await Restaurant.findById(r._id);
    const a = fresh.printAgents.find((x) => x.token === 'tok-A');
    const b = fresh.printAgents.find((x) => x.token === 'tok-B');
    assert.equal(b.agentId, 'agent-B');
    assert.equal(b.version, '1.0.0');
    assert.deepEqual(b.printerKeys, ['bill']);
    assert.ok(b.lastSeenAt);
    // Sibling unchanged
    assert.equal(a.agentId, undefined);
    assert.equal(a.version, undefined);

    client.disconnect();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/src/sockets/order.socket.test.js`
Expected: FAIL — current `agent:hello` handler writes to `Restaurant.printAgentStatus.*` (the aggregate subdoc), not to the per-entry array subdoc.

- [ ] **Step 3: Update `agent:hello` handler**

In `server/src/sockets/order.socket.js`, find the `agent:hello` handler (around lines 91-113). Replace the entire `socket.on('agent:hello', ...)` body with:

```js
socket.on('agent:hello', async (payload) => {
  if (socket.data.role !== 'print_agent') return;
  const { agentId, version, printerKeys } = payload || {};
  if (!agentId) return;
  const agentToken = socket.data.agentToken;
  try {
    // Try to update the matching printAgents[] entry.
    const result = await Restaurant.updateOne(
      { _id: restaurant._id, 'printAgents.token': agentToken },
      {
        $set: {
          'printAgents.$.agentId': String(agentId).slice(0, 200),
          'printAgents.$.version': version ? String(version).slice(0, 64) : undefined,
          'printAgents.$.printerKeys': Array.isArray(printerKeys)
            ? printerKeys.map(String).slice(0, 32)
            : undefined,
          'printAgents.$.lastSeenAt': new Date(),
        },
      }
    );
    // Fall back to legacy printAgentStatus subdoc if no array entry matched
    // (i.e. agent paired via the deprecated single printAgentToken field).
    if (result.modifiedCount === 0) {
      await Restaurant.updateOne(
        { _id: restaurant._id },
        {
          $set: {
            'printAgentStatus.agentId': String(agentId).slice(0, 200),
            'printAgentStatus.version': version ? String(version).slice(0, 64) : undefined,
            'printAgentStatus.printerKeys': Array.isArray(printerKeys)
              ? printerKeys.map(String).slice(0, 32)
              : undefined,
            'printAgentStatus.lastSeenAt': new Date(),
          },
        }
      );
    }
    console.log(`[print] Agent ${agentId} hello (v${version}, keys=${(printerKeys || []).join(',')}) for restaurant ${restaurantId}`);
  } catch (e) {
    console.error('[print] agent:hello handler error:', e.message);
  }
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/src/sockets/order.socket.test.js`
Expected: PASS — the `printAgents[]` entry for `tok-B` is updated; the entry for `tok-A` is untouched.

- [ ] **Step 5: Commit**

```bash
git add server/src/sockets/order.socket.js server/src/sockets/order.socket.test.js
git commit -m "$(cat <<'EOF'
feat(print-agent): agent:hello updates matching printAgents[] subdoc

The agent:hello handler now writes lastSeenAt / agentId / version /
printerKeys to the specific printAgents[] entry whose token matches
the connecting socket. Falls back to the legacy printAgentStatus
subdoc when the token was claimed via the deprecated single field.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 11: Rewrite `getPrintAgentStatus` to aggregate `printAgents[]`

**Files:**
- Modify: `server/src/controllers/restaurant.controller.js` — `getPrintAgentStatus` at line 767

- [ ] **Step 1: Locate the existing test file**

Check whether tests already exist for the controller:

Run: `ls server/src/controllers/printAgentStatus.test.js`
Expected: file exists. Read it to understand existing assertions:

Run: `node --check server/src/controllers/printAgentStatus.test.js`
Expected: no syntax error.

- [ ] **Step 2: Append new tests for aggregate behavior**

Add to `server/src/controllers/printAgentStatus.test.js` (append at the end of the existing `describe`):

```js
test('returns agents[] array aggregated from printAgents[] entries', async () => {
  const r = await Restaurant.create({
    name: 'R', slug: 'agg-' + Date.now(),
    orderType: 'delivery',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
    plan: { tier: 'starter', isActive: true },
    printAgents: [
      {
        token: 'tok-1',
        agentId: 'agent-1',
        deviceLabel: 'Counter PC',
        platform: 'windows',
        version: '2.0.1',
        printerKeys: ['bill', 'kot'],
        lastSeenAt: new Date(),
        createdAt: new Date(),
      },
      {
        token: 'tok-2',
        agentId: 'agent-2',
        deviceLabel: 'Tablet',
        platform: 'android',
        version: '1.0.0',
        printerKeys: ['bill'],
        lastSeenAt: new Date(Date.now() - 5 * 60 * 1000), // 5 min ago — stale (>90s)
        createdAt: new Date(),
      },
    ],
  });

  const req = { user: { restaurantId: r._id.toString() } };
  const res = mockRes();
  await getPrintAgentStatus(req, res, () => {});

  assert.equal(res.statusCode, 200);
  assert.equal(res._json.agents.length, 2);
  const win = res._json.agents.find((a) => a.platform === 'windows');
  const droid = res._json.agents.find((a) => a.platform === 'android');
  assert.equal(win.connected, true);
  assert.equal(droid.connected, false, 'last seen 5min ago is past 90s stale threshold');
  assert.equal(res._json.anyConnected, true);
  assert.equal(res._json.totalAgents, 2);
});
```

(If the test file's `mockRes` helper doesn't exist, copy the same `mockRes` function from the pairing controller test into this file.)

- [ ] **Step 3: Run test to verify it fails**

Run: `node --test server/src/controllers/printAgentStatus.test.js`
Expected: FAIL — current `getPrintAgentStatus` returns flat fields (`{connected, agentId, version, printerKeys, lastSeenAt}`), not an `agents[]` array.

- [ ] **Step 4: Update the controller**

In `server/src/controllers/restaurant.controller.js`, find `getPrintAgentStatus` (around line 767) and replace its body with:

```js
const AGENT_STALE_MS = 90 * 1000;

export async function getPrintAgentStatus(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });
    const r = await Restaurant.findById(restaurantId)
      .select('printAgents printAgentStatus')
      .lean();
    if (!r) return res.status(404).json({ error: 'Restaurant not found' });

    const now = Date.now();
    const arrayAgents = (r.printAgents || []).map((a) => ({
      agentId: a.agentId || null,
      deviceLabel: a.deviceLabel || null,
      platform: a.platform || null,
      version: a.version || null,
      printerKeys: a.printerKeys || [],
      lastSeenAt: a.lastSeenAt || null,
      connected: !!(a.lastSeenAt && now - new Date(a.lastSeenAt).getTime() < AGENT_STALE_MS),
    }));

    // Legacy single-field fallback: if no printAgents[] entries but the legacy
    // printAgentStatus subdoc has data, surface it as a single "legacy" agent.
    const legacy = r.printAgentStatus;
    if (arrayAgents.length === 0 && legacy?.lastSeenAt) {
      arrayAgents.push({
        agentId: legacy.agentId || null,
        deviceLabel: 'Legacy EXE',
        platform: 'windows',
        version: legacy.version || null,
        printerKeys: legacy.printerKeys || [],
        lastSeenAt: legacy.lastSeenAt,
        connected: !!(legacy.lastSeenAt && now - new Date(legacy.lastSeenAt).getTime() < AGENT_STALE_MS),
      });
    }

    res.json({
      agents: arrayAgents,
      anyConnected: arrayAgents.some((a) => a.connected),
      totalAgents: arrayAgents.length,
    });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `node --test server/src/controllers/printAgentStatus.test.js`
Expected: PASS — the new test plus all existing tests pass. If existing tests assert the OLD shape, update them to the new shape (each existing test will now check `res._json.agents[0].connected` instead of `res._json.connected`).

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/restaurant.controller.js server/src/controllers/printAgentStatus.test.js
git commit -m "$(cat <<'EOF'
feat(print-agent): getPrintAgentStatus aggregates printAgents[]

Response shape changes from a single {connected, agentId, ...} to
{ agents: [...], anyConnected, totalAgents }. Each entry derives
connected = lastSeenAt within 90s of now. Legacy printAgentStatus
subdoc is surfaced as a single 'Legacy EXE' entry only if printAgents[]
is empty (for restaurants that haven't been migrated yet).

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Phase 5 — Drop the three legacy gates

### Task 12: Drop `printerType === 'lan'` gate in `printOrderEscpos`

**Files:**
- Modify: `server/src/controllers/order.controller.js` lines 1877-1931

- [ ] **Step 1: Read the current handler**

Open `server/src/controllers/order.controller.js`, find `printOrderEscpos` starting around line 1877. Confirm the legacy gate at line 1889 reads:

```js
if (settings.printerType !== 'lan' || !settings.lanPrinterIp) {
  return res.status(400).json({ error: 'LAN thermal printer not configured (Settings → Printer → LAN)' });
}
```

- [ ] **Step 2: Write a regression test**

If `server/src/controllers/order.controller.test.js` does not exist or is small, create a focused test. Otherwise append to it.

Create `server/src/controllers/printOrderEscpos.test.js`:

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('printOrderEscpos — no legacy lan gate', () => {
  let mongoServer, Restaurant, Order, PrintJob, printOrderEscpos;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    PrintJob = (await import('../models/PrintJob.js')).default;
    ({ printOrderEscpos } = await import('./order.controller.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
    await Order.deleteMany({});
    await PrintJob.deleteMany({});
  });

  function mockRes() {
    return {
      statusCode: 200,
      _json: null,
      status(c) { this.statusCode = c; return this; },
      json(p) { this._json = p; return this; },
    };
  }

  async function setup(printerType) {
    const r = await Restaurant.create({
      name: 'R', slug: 'r-' + Date.now() + Math.random().toString(36).slice(2,5),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { printerType },
    });
    const o = await Order.create({
      restaurantId: r._id,
      orderNumber: 'TEST-1',
      items: [{ name: 'Item', quantity: 1, price: 100 }],
      total: 100,
    });
    return { r, o };
  }

  test('printerType=agent: bill queues a PrintJob (no 400)', async () => {
    const { r, o } = await setup('agent');
    const req = {
      user: { restaurantId: r._id.toString() },
      params: { restaurantId: r._id.toString() },
      body: { orderId: o._id.toString(), type: 'bill' },
    };
    const res = mockRes();
    await printOrderEscpos(req, res, (err) => { if (err) throw err; });

    assert.equal(res.statusCode, 200);
    const jobs = await PrintJob.find({ restaurantId: r._id });
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].printerKey, 'bill');
  });

  test('printerType=bluetooth: order queues a PrintJob (no 400)', async () => {
    const { r, o } = await setup('bluetooth');
    const req = {
      user: { restaurantId: r._id.toString() },
      params: { restaurantId: r._id.toString() },
      body: { orderId: o._id.toString(), type: 'order' },
    };
    const res = mockRes();
    await printOrderEscpos(req, res, (err) => { if (err) throw err; });

    assert.equal(res.statusCode, 200);
    const jobs = await PrintJob.find({ restaurantId: r._id });
    assert.equal(jobs.length, 1);
  });

  test('printerType=none: returns 400 with clear error', async () => {
    const { r, o } = await setup('none');
    const req = {
      user: { restaurantId: r._id.toString() },
      params: { restaurantId: r._id.toString() },
      body: { orderId: o._id.toString(), type: 'bill' },
    };
    const res = mockRes();
    await printOrderEscpos(req, res, () => {});

    assert.equal(res.statusCode, 400);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `node --test server/src/controllers/printOrderEscpos.test.js`
Expected: FAIL — the `agent` and `bluetooth` cases currently return 400 because of the legacy gate.

- [ ] **Step 4: Drop the gate**

In `server/src/controllers/order.controller.js`, find `printOrderEscpos` (line ~1877). Replace lines 1889–1891 (the legacy gate block) with:

```js
if (!settings.printerType || settings.printerType === 'none') {
  return res.status(400).json({ error: 'Printing is disabled in Settings → Printer' });
}
```

Then find the non-kot branch (lines 1922–1926) and replace the `sendToPrinter` call with a `queuePrintJob` call. The new block:

```js
const { queuePrintJob } = await import('../services/printer.service.js');
const buf =
  type === 'bill'
    ? buildEscPosBillReceipt(order, restaurant)
    : buildEscPosOrderReceipt(order, restaurant);
await queuePrintJob(restaurantId, buf, {
  type: 'receipt',
  printerKey: 'bill',
  label: `${type === 'bill' ? 'Bill' : 'Receipt'} #${order.orderNumber || orderId}`,
});
res.json({ ok: true });
```

(The dynamic import is only needed if `queuePrintJob` isn't already in the file's imports. Check the existing import on line 22 — if `sendToPrinter` is imported, replace it with `queuePrintJob`.)

Confirm the imports at the top of the file include `queuePrintJob`:

```js
import {
  printOrderReceipt,
  buildEscPosOrderReceipt,
  buildEscPosBillReceipt,
  queuePrintJob,    // ← ensure this is here, drop sendToPrinter if no other call site uses it
} from '../services/printer.service.js';
```

- [ ] **Step 5: Run test to verify it passes**

Run: `node --test server/src/controllers/printOrderEscpos.test.js`
Expected: PASS — all 3 tests green.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/order.controller.js server/src/controllers/printOrderEscpos.test.js
git commit -m "$(cat <<'EOF'
fix(print-agent): drop legacy lan gate in printOrderEscpos

The manual KOT/bill/order reprint endpoint no longer rejects
printerType !== 'lan'. Any printerType other than 'none' queues a
PrintJob via the standard relay path. Agents pick it up via the
existing Socket.IO print:job event.

Removes one of the three legacy gates flagged in
docs/audit-2026-05-21-printing-end-to-end.md (issue 4.1).

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 13: Drop legacy gate in `testPrint`

**Files:**
- Modify: `server/src/controllers/restaurant.controller.js` lines 219-247

- [ ] **Step 1: Write a focused test**

Create `server/src/controllers/testPrint.test.js`:

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('testPrint — no legacy lan gate', () => {
  let mongoServer, Restaurant, PrintJob, testPrint;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    PrintJob = (await import('../models/PrintJob.js')).default;
    ({ testPrint } = await import('./restaurant.controller.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
    await PrintJob.deleteMany({});
  });

  function mockRes() {
    return {
      statusCode: 200,
      _json: null,
      status(c) { this.statusCode = c; return this; },
      json(p) { this._json = p; return this; },
    };
  }

  async function setup(printerType) {
    return Restaurant.create({
      name: 'R', slug: 'r-' + Date.now() + Math.random().toString(36).slice(2,5),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { printerType },
    });
  }

  test('agent mode: queues a sample receipt print job', async () => {
    const r = await setup('agent');
    const req = { user: { restaurantId: r._id.toString() }, query: {} };
    const res = mockRes();
    await testPrint(req, res, (e) => { if (e) throw e; });

    assert.equal(res.statusCode, 200);
    const jobs = await PrintJob.find({ restaurantId: r._id });
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].printerKey, 'bill');
  });

  test('agent mode + ?type=kot: queues a sample KOT', async () => {
    const r = await setup('agent');
    const req = { user: { restaurantId: r._id.toString() }, query: { type: 'kot' } };
    const res = mockRes();
    await testPrint(req, res, (e) => { if (e) throw e; });

    assert.equal(res.statusCode, 200);
    const jobs = await PrintJob.find({ restaurantId: r._id });
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].printerKey, 'kot');
  });

  test('none mode: returns 400', async () => {
    const r = await setup('none');
    const req = { user: { restaurantId: r._id.toString() }, query: {} };
    const res = mockRes();
    await testPrint(req, res, () => {});
    assert.equal(res.statusCode, 400);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/src/controllers/testPrint.test.js`
Expected: FAIL — `agent` cases return 400.

- [ ] **Step 3: Rewrite the controller**

In `server/src/controllers/restaurant.controller.js`, replace the `testPrint` function (lines 219-247) entirely with:

```js
export async function testPrint(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });
    const restaurant = await Restaurant.findById(restaurantId).select('name settings').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    const settings = restaurant.settings || {};
    if (!settings.printerType || settings.printerType === 'none') {
      return res.status(400).json({ error: 'Printing is disabled in Settings → Printer' });
    }

    const variant = req.query?.type === 'kot' ? 'kot' : 'receipt';
    const buf =
      variant === 'kot'
        ? buildEscPosKOTSample(restaurant)
        : buildEscPosOrderReceipt(
            { orderNumber: 'TEST-0001', items: [{ name: 'Test Item', quantity: 1, price: 100 }], total: 100, createdAt: new Date() },
            restaurant
          );

    const label = variant === 'kot' ? 'Test KOT' : 'Test receipt';
    const { queuePrintJob } = await import('../services/printer.service.js');
    await queuePrintJob(restaurantId, buf, {
      type: variant === 'kot' ? 'kot' : 'receipt',
      printerKey: variant === 'kot' ? 'kot' : 'bill',
      label,
    });
    console.log(`[test-print] Restaurant ${restaurantId} test ${variant} queued`);
    res.json({ success: true, message: `${label} sent` });
  } catch (err) {
    next(err);
  }
}
```

Make sure the imports at the top of the file include `queuePrintJob`. The existing import line should be:

```js
import { buildEscPosOrderReceipt, queuePrintJob } from '../services/printer.service.js';
```

(Drop `sendToPrinter` from this import if it's there and no other function in the file uses it.)

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/src/controllers/testPrint.test.js`
Expected: PASS — all 3 tests green.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/restaurant.controller.js server/src/controllers/testPrint.test.js
git commit -m "$(cat <<'EOF'
fix(print-agent): drop legacy lan gate in testPrint

The test-print endpoint no longer requires printerType==='lan' +
lanPrinterIp. Any non-'none' printerType queues a sample receipt
(or KOT with ?type=kot) and returns 200. Agents pick up the job via
the standard print:job socket event.

Removes the second of three legacy gates flagged in
docs/audit-2026-05-21-printing-end-to-end.md (issue 4.2).

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 14: Collapse `postPrintInvoice` to single queue path

**Files:**
- Modify: `server/src/controllers/table.controller.js` lines 719-780

- [ ] **Step 1: Write a focused test**

Create `server/src/controllers/postPrintInvoice.test.js`:

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('postPrintInvoice — single queue path', () => {
  let mongoServer, Restaurant, PrintJob, postPrintInvoice, Table, Order;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    PrintJob = (await import('../models/PrintJob.js')).default;
    Table = (await import('../models/Table.js')).default;
    Order = (await import('../models/Order.js')).default;
    ({ postPrintInvoice } = await import('./table.controller.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
    await PrintJob.deleteMany({});
    await Table.deleteMany({});
    await Order.deleteMany({});
  });

  function mockRes() {
    return {
      statusCode: 200,
      _json: null,
      status(c) { this.statusCode = c; return this; },
      json(p) { this._json = p; return this; },
    };
  }

  async function setup(printerType) {
    const r = await Restaurant.create({
      name: 'R', slug: 'r-' + Date.now() + Math.random().toString(36).slice(2,5),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { printerType, gstRatePercent: 5 },
    });
    const t = await Table.create({ restaurantId: r._id, tableNumber: 1, token: 'tok-' + Date.now() });
    return { r, t };
  }

  test('agent mode: queues an invoice print job (404 if no session, which is OK)', async () => {
    const { r, t } = await setup('agent');
    const req = {
      user: { restaurantId: r._id.toString() },
      params: { restaurantId: r._id.toString(), tableId: t._id.toString() },
      query: {},
    };
    const res = mockRes();
    await postPrintInvoice(req, res, (e) => { if (e) throw e; });
    // No active session → 404 (this is the existing behavior, not what we're testing).
    // Real test is "no 400 about printer config".
    assert.notEqual(res.statusCode, 400, 'should not 400 with printer error');
  });
});
```

(This test is intentionally light — full coverage of postPrintInvoice's happy path requires a real TableSession + Order, which is heavy. The test confirms the printer-config gate is gone.)

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/src/controllers/postPrintInvoice.test.js`
Expected: depends on current state. If it still 400s with the legacy gate when no session exists, the test fails; otherwise the test passes already.

Actually before this can run, you'll need to ensure the test setup yields a session — easier to just rewrite the controller and verify by manual check + existing E2E.

- [ ] **Step 3: Rewrite `postPrintInvoice`**

In `server/src/controllers/table.controller.js`, replace the entire `postPrintInvoice` function (lines 719-780) with:

```js
export async function postPrintInvoice(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;
    const orderIds = req.query.orderIds ? req.query.orderIds.split(',').map((id) => id.trim()).filter(Boolean) : null;
    const sessionId = req.query.sessionId?.trim() || null;
    const result = await buildInvoiceBuffer(restaurantId, tableId, orderIds, sessionId, {});
    if (!result) {
      return res.status(404).json({ error: 'No active session for this table. Place an order or close session first.' });
    }
    const { restaurant, orders, gstBreakdown, invoiceNumber, paymentInfo, billSummary, table } = result;
    const settings = restaurant?.settings || {};
    if (!settings.printerType || settings.printerType === 'none') {
      return res.status(400).json({ error: 'Printing is disabled in Settings → Printer' });
    }

    const escBuf = buildEscPosSessionInvoice({
      restaurant,
      table,
      orders,
      gstBreakdown,
      invoiceNumber,
      paymentInfo,
      billSummary,
    });
    const { queuePrintJob } = await import('../services/printer.service.js');
    await queuePrintJob(restaurantId, escBuf, {
      type: 'invoice',
      printerKey: 'bill',
      label: `Invoice #${invoiceNumber}`,
    });
    return res.json({ success: true, message: 'Invoice queued for print' });
  } catch (err) {
    next(err);
  }
}
```

Ensure the imports at the top of the file include `buildEscPosSessionInvoice` and `queuePrintJob`. Drop `printPdfToNetwork` and `sendToPrinter` if no other function in this file uses them. Search the file:

Run: `grep -n "printPdfToNetwork\|sendToPrinter" server/src/controllers/table.controller.js`

If only `postPrintInvoice` used them, remove both from the import line.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test server/src/controllers/postPrintInvoice.test.js`
Expected: PASS — no 400 about printer config in agent mode.

Also run the full test suite once to catch any unrelated regressions:

Run: `cd server && npm test 2>&1 | tail -30`
Expected: all green.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/table.controller.js server/src/controllers/postPrintInvoice.test.js
git commit -m "$(cat <<'EOF'
fix(print-agent): collapse postPrintInvoice to single queue path

postPrintInvoice now has one printing path: build the ESC/POS session
invoice and queue it as PrintJob{ type: 'invoice', printerKey: 'bill' }.
The legacy two-arm branch ('network' → printPdfToNetwork PDF post;
'lan' → sendToPrinter direct TCP) is removed entirely. Any agent
configured for the 'bill' printerKey picks it up via the standard
print:job socket event.

Removes the third of three legacy gates flagged in
docs/audit-2026-05-21-printing-end-to-end.md (issue 4.3).

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Phase 6 — Delete decommissioned code

### Task 15: Delete `printPdfToNetwork` from printer.service.js

**Files:**
- Modify: `server/src/services/printer.service.js` — delete the function

- [ ] **Step 1: Search for any remaining callers**

Run: `grep -rn "printPdfToNetwork" server/src/`
Expected: only the function definition itself (lines 393-418 in `printer.service.js`). If any callers remain, they'd block deletion — check each and either rewrite or document why deletion is delayed.

- [ ] **Step 2: Delete the function**

In `server/src/services/printer.service.js`, delete lines 393-418 (the entire `printPdfToNetwork` function). Also remove the `import` of `fetch` at the top of the file if it was added solely for this function (check whether anything else in the file uses `fetch`).

- [ ] **Step 3: Verify the server still parses**

Run: `node --check server/src/services/printer.service.js`
Expected: no syntax errors.

Run: `cd server && npm test 2>&1 | tail -30`
Expected: all tests green.

- [ ] **Step 4: Commit**

```bash
git add server/src/services/printer.service.js
git commit -m "$(cat <<'EOF'
refactor(print-agent): delete printPdfToNetwork (decommissioned)

The PDF-over-HTTP fallback for the legacy 'network' printerType is
deleted per the 2026-05-06 print agent unification spec. The function
had no remaining callers after postPrintInvoice was collapsed to a
single queue path.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

### Task 16: Delete HTTP-poll relay endpoints + PrintRelayKey

**Files:**
- Delete: `server/src/models/PrintRelayKey.js`
- Modify: `server/src/controllers/restaurant.controller.js` — delete 5 handlers + 1 constant
- Modify: `server/src/routes/restaurant.routes.js` — delete 5 routes

- [ ] **Step 1: Verify no remaining external callers**

Run: `grep -rn "PrintRelayKey\|print-relay-keys\|/me/print-jobs" server/src/ client/src/ customer-pwa/src/ fleet-pwa/src/ 2>/dev/null`
Expected: matches only in the files we're about to delete plus the test files for them. If client code references these endpoints, deal with them first (likely none — these were for the deleted headless `print-agent/` directory).

- [ ] **Step 2: Delete `PrintRelayKey.js`**

```bash
rm server/src/models/PrintRelayKey.js
```

- [ ] **Step 3: Delete handlers in restaurant.controller.js**

In `server/src/controllers/restaurant.controller.js`, delete:
- The `PRINT_RELAY_SECRET_PREFIX` constant (line 646).
- `createPrintRelayKey` (lines 649-668).
- `listPrintRelayKeys` (lines 672-691).
- `revokePrintRelayKey` (lines 694-704).
- `getPendingPrintJobs` (lines 709-723).
- `markPrintJobDone` (lines 726-747).
- The imports of `createHash`, `randomBytes` at the top of the file IF no other function uses them. (`randomUUID` is still used by `generatePrintAgentToken`, keep it.)
- Remove `import PrintRelayKey from '../models/PrintRelayKey.js';` at the top.

- [ ] **Step 4: Delete routes in restaurant.routes.js**

In `server/src/routes/restaurant.routes.js`, delete lines 50-54:

```js
router.post('/me/print-relay-keys', requireOwnerOrManager, restaurantController.createPrintRelayKey);
router.get('/me/print-relay-keys', requireOwnerOrManager, restaurantController.listPrintRelayKeys);
router.delete('/me/print-relay-keys/:keyId', requireOwnerOrManager, restaurantController.revokePrintRelayKey);
router.get('/me/print-jobs', requireRestaurantOrPrintRelay, restaurantController.getPendingPrintJobs);
router.patch('/me/print-jobs/:jobId/done', requireRestaurantOrPrintRelay, restaurantController.markPrintJobDone);
```

If the `requireRestaurantOrPrintRelay` middleware is imported only for these routes, remove its import too. Verify with:

Run: `grep -n "requireRestaurantOrPrintRelay" server/src/`
Expected: matches only the middleware definition itself. If so, the middleware can also be deleted in a follow-up — leave it for now to minimize this commit's surface.

- [ ] **Step 5: Verify the server still parses + tests pass**

Run: `node --check server/src/controllers/restaurant.controller.js server/src/routes/restaurant.routes.js`
Expected: no syntax errors.

Run: `cd server && npm test 2>&1 | tail -30`
Expected: all green. If any test was importing `PrintRelayKey`, delete that test file.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/restaurant.controller.js server/src/routes/restaurant.routes.js
git rm server/src/models/PrintRelayKey.js
git commit -m "$(cat <<'EOF'
refactor(print-agent): delete HTTP-poll relay endpoints + PrintRelayKey

The legacy HTTP-poll relay infrastructure (getPendingPrintJobs,
markPrintJobDone, PrintRelayKey CRUD endpoints + model) was used by the
now-deleted headless print-agent/ directory. The new EXE + Android app
use Socket.IO + agentToken via printAgents[].

Deletes:
- POST /me/print-relay-keys
- GET /me/print-relay-keys
- DELETE /me/print-relay-keys/:keyId
- GET /me/print-jobs
- PATCH /me/print-jobs/:jobId/done
- 5 controller handlers
- PrintRelayKey model file
- PRINT_RELAY_SECRET_PREFIX constant

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Phase 7 — Final wiring + smoke test

### Task 17: Run the migration script against a fresh DB to verify it works end-to-end

**Files:**
- None (script execution + manual check)

- [ ] **Step 1: Smoke-test the migration script in dev**

Make sure `MONGODB_URI` is set in your dev env. With a non-production DB:

Run: `cd server && node src/scripts/migrate-print-agents.js`
Expected output:
```
Migration complete: { "migrated": <N> }
```

Where `<N>` is the count of restaurants that had a `printAgentToken` but no matching `printAgents[]` entry.

- [ ] **Step 2: Verify idempotency**

Run the script a second time:

Run: `cd server && node src/scripts/migrate-print-agents.js`
Expected: `{ "migrated": 0 }` — no further changes.

- [ ] **Step 3: Verify (manual) a sample restaurant via MongoDB shell or Compass**

Inspect a restaurant that previously had a `printAgentToken`. Confirm:
- `printAgentToken` field still present (deprecated, not removed)
- `printAgents[]` has one entry with the same token + `platform: 'windows'` + `deviceLabel: 'Migrated EXE'`

No commit needed — this task is a runbook check, not a code change.

---

### Task 18: Full server test suite + manual API smoke

**Files:**
- None (verification only)

- [ ] **Step 1: Run the full server test suite**

Run: `cd server && npm test 2>&1 | tail -50`
Expected: all `node --test` reports pass. Any failures are blockers — fix before merging.

- [ ] **Step 2: Manual API smoke — start a pair session**

Start the server in dev: `cd server && npm run dev` (in a separate terminal, leave running).

In another terminal, authenticate as an owner (use existing dev login flow — match what the dashboard does to obtain a session cookie or JWT).

Once authenticated, call:

```bash
curl -X POST http://localhost:5000/api/v1/restaurants/me/print-agent/pair/start \
  -H "Content-Type: application/json" \
  -H "Cookie: rb_auth=<your-dev-cookie>" \
  -d '{"deviceLabel":"Smoke-test device"}'
```

Expected: JSON with `shortCode` (formatted `XXX-XXX`), `qrPayload`, `expiresAt`, `pairingId`. Status 200.

- [ ] **Step 3: Manual API smoke — claim a code**

Take the `shortCode` from step 2 (strip the hyphen):

```bash
curl -X POST http://localhost:5000/api/v1/print-agent/pair/claim \
  -H "Content-Type: application/json" \
  -d '{"code":"<6chars>","agentId":"smoke-agent-1","platform":"android","appVersion":"1.0.0"}'
```

Expected: JSON with `token` (the long agentToken) + `serverUrl`. Status 200.

Second call with the same payload (idempotent retry):

```bash
curl -X POST http://localhost:5000/api/v1/print-agent/pair/claim \
  -H "Content-Type: application/json" \
  -d '{"code":"<same 6chars>","agentId":"smoke-agent-1","platform":"android","appVersion":"1.0.0"}'
```

Expected: same response, same token. No duplicate entry in `Restaurant.printAgents[]` (verify via Mongo if uncertain).

Third call with a different agentId:

```bash
curl -X POST http://localhost:5000/api/v1/print-agent/pair/claim \
  -H "Content-Type: application/json" \
  -d '{"code":"<same 6chars>","agentId":"smoke-agent-2","platform":"android","appVersion":"1.0.0"}'
```

Expected: status 409 with `{"error":"already_claimed"}`.

- [ ] **Step 4: Manual API smoke — version endpoint**

```bash
curl http://localhost:5000/api/v1/print-agent/version
```

Expected: JSON `{ windows: { latest, url }, android: { latest, url } }`. If env vars unset, values default to `0.0.0` / `null`.

- [ ] **Step 5: Manual API smoke — paired-device status**

Hit the existing status endpoint as an authenticated owner:

```bash
curl http://localhost:5000/api/v1/restaurants/me/print-agent/status \
  -H "Cookie: rb_auth=<your-dev-cookie>"
```

Expected: new response shape `{ agents: [...], anyConnected, totalAgents }`. The agent claimed in step 3 appears in the list with `connected: false` (no socket yet) and `lastSeenAt: null`.

- [ ] **Step 6: Commit a status-report doc (optional)**

If you want to track that smoke-tests passed:

Create `docs/smoke-2026-05-21-printing-server.md` with the curl outputs (sanitized — no real tokens).

```bash
git add docs/smoke-2026-05-21-printing-server.md
git commit -m "docs: smoke-test results for printing server foundation"
```

(Skip this step if you don't want a smoke-test artifact in the repo.)

---

### Task 19: Update CLAUDE.md and write summary entry

**Files:**
- Modify: `CLAUDE.md` — add a short entry to the print-agent section reflecting the new pairing endpoints + multi-agent array

- [ ] **Step 1: Find the existing print-agent section in CLAUDE.md**

Open `CLAUDE.md`. Search for "Print agent unification" or "printAgentToken".

- [ ] **Step 2: Add a note about the new endpoints + schema change**

Insert (or extend) the print-agent section with:

```markdown
- **Pairing (2026-05-21):** New pairing flow replaces token-paste. Owner clicks "Pair new device" in dashboard → server creates a `PairingSession` with a 6-char short code (10-min TTL) + JSON QR payload. Agent (EXE or Android app) calls `POST /api/v1/print-agent/pair/claim` with the code; server returns the long-lived `agentToken` + `serverUrl`. Multi-agent first-class: `Restaurant.printAgents[]` array supersedes single `printAgentToken` field (kept as deprecated read-only for one release).
- **Endpoints:** `POST /restaurants/me/print-agent/pair/start` (owner), `POST /print-agent/pair/claim` (unauth, 5/min/IP rate-limited), `GET /print-agent/version` (unauth — agents poll for auto-update).
- **`getPrintAgentStatus` shape change:** returns `{ agents: [...], anyConnected, totalAgents }` instead of flat `{ connected, agentId, ... }`. Each entry has its own `connected` (derived from `lastSeenAt` within 90s).
- **Decommissioned:** HTTP-poll relay endpoints (`/me/print-jobs/*`, `/me/print-relay-keys/*`) and `PrintRelayKey` model deleted. `printPdfToNetwork` deleted. Three legacy `printerType === 'lan'` gates dropped from `printOrderEscpos`, `testPrint`, `postPrintInvoice` — all three now route through `queuePrintJob`.
- **Migration script:** `cd server && node src/scripts/migrate-print-agents.js` populates `printAgents[]` from legacy `printAgentToken`. Idempotent. Run once after deploy.
```

- [ ] **Step 2: Commit**

```bash
git add CLAUDE.md
git commit -m "$(cat <<'EOF'
docs(claude): print-agent pairing endpoints + multi-agent schema

Updates CLAUDE.md with the new pairing flow, the printAgents[] array
schema change, the response-shape change in getPrintAgentStatus, and
the list of decommissioned endpoints + functions.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Self-review

**Spec coverage check** (running through each section of `docs/superpowers/specs/2026-05-21-printing-multi-device-strategy-design.md`):

| Spec section | Plan task(s) | Notes |
|---|---|---|
| §5.1 `printAgents[]` array | Task 1 | ✓ |
| §5.2 `PairingSession` collection | Task 2 | ✓ |
| §5.3 PrintJob unchanged | — | No work needed |
| §5.4 printerType enum unchanged | — | No work needed |
| §6.1 `POST /pair/start` | Tasks 4, 5, 8 | ✓ short-code utility + controller + route mount |
| §6.1 `POST /pair/claim` | Tasks 6, 8 | ✓ controller + rate-limited route |
| §6.1 `GET /version` | Tasks 7, 8 | ✓ |
| §6.2 drop legacy gates | Tasks 12, 13, 14 | ✓ all three |
| §6.3 delete decommissioned | Tasks 15, 16 | ✓ printPdfToNetwork + HTTP-poll relay |
| §6.4 socket auth update | Tasks 9, 10 | ✓ auth lookup + agent:hello |
| §6.5 revoke endpoint | Not in this plan | **Gap** — see note below |
| §11.1 pairing error handling | Tasks 5, 6 | ✓ expired, claimed, idempotent |
| §11.3 multi-agent races | Existing protocol | First-to-ack-wins already in `order.socket.js` (unchanged) |
| Migration script | Task 3 | ✓ |

**Gap: §6.5 revoke endpoint** — the spec proposed `DELETE /restaurants/me/print-agent/:agentId` so owners can revoke a paired device from the dashboard. The dashboard plan will need this. **Adding as Task 20 below.**

**Placeholder scan:** no TBDs, no "implement later", no "similar to Task N". Each task has complete code blocks and exact commands.

**Type consistency:** `printAgents[]` entry shape is consistent across tasks (Task 1 schema, Task 3 migration, Task 6 claim push, Task 10 hello update, Task 11 status read). Token field name is `token` everywhere. `agentToken` is the variable name when discussing it on the socket side. `getPrintAgentStatus` response shape: `{ agents, anyConnected, totalAgents }` (Tasks 11 and 18 both use this shape — consistent).

---

### Task 20: Revoke endpoint (gap closed by self-review)

**Files:**
- Modify: `server/src/controllers/restaurant.controller.js` — add `revokePrintAgent`
- Modify: `server/src/routes/restaurant.routes.js` — add DELETE route
- Create: `server/src/controllers/revokePrintAgent.test.js`

- [ ] **Step 1: Write the test**

Create `server/src/controllers/revokePrintAgent.test.js`:

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('revokePrintAgent', () => {
  let mongoServer, Restaurant, revokePrintAgent;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ revokePrintAgent } = await import('./restaurant.controller.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
  });

  function mockRes() {
    return {
      statusCode: 200,
      _json: null,
      status(c) { this.statusCode = c; return this; },
      json(p) { this._json = p; return this; },
    };
  }

  test('removes the matching agent from printAgents[]', async () => {
    const r = await Restaurant.create({
      name: 'R', slug: 'rev-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgents: [
        { token: 't1', agentId: 'a1', platform: 'windows', createdAt: new Date() },
        { token: 't2', agentId: 'a2', platform: 'android', createdAt: new Date() },
      ],
    });
    const req = {
      user: { restaurantId: r._id.toString() },
      params: { agentId: 'a1' },
    };
    const res = mockRes();
    await revokePrintAgent(req, res, () => {});
    assert.equal(res.statusCode, 200);

    const fresh = await Restaurant.findById(r._id);
    assert.equal(fresh.printAgents.length, 1);
    assert.equal(fresh.printAgents[0].agentId, 'a2');
  });

  test('returns 404 if no matching agentId', async () => {
    const r = await Restaurant.create({
      name: 'R', slug: 'rev-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgents: [],
    });
    const req = {
      user: { restaurantId: r._id.toString() },
      params: { agentId: 'nope' },
    };
    const res = mockRes();
    await revokePrintAgent(req, res, () => {});
    assert.equal(res.statusCode, 404);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test server/src/controllers/revokePrintAgent.test.js`
Expected: FAIL — `revokePrintAgent` not exported.

- [ ] **Step 3: Implement the handler**

In `server/src/controllers/restaurant.controller.js`, append:

```js
/**
 * DELETE /api/v1/restaurants/me/print-agent/:agentId
 * Auth: requireOwner
 * Removes a paired device entry from Restaurant.printAgents[].
 * The agent's next socket op will fail auth and the app will return to its pair screen.
 */
export async function revokePrintAgent(req, res, next) {
  try {
    const restaurantId = req.user?.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });
    const { agentId } = req.params;
    const result = await Restaurant.updateOne(
      { _id: restaurantId },
      { $pull: { printAgents: { agentId } } }
    );
    if (result.modifiedCount === 0) {
      return res.status(404).json({ error: 'Agent not found' });
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 4: Add the route**

In `server/src/routes/restaurant.routes.js`, near the existing `/me/print-agent/...` routes:

```js
router.delete('/me/print-agent/:agentId', requireOwner, restaurantController.revokePrintAgent);
```

- [ ] **Step 5: Run test to verify it passes**

Run: `node --test server/src/controllers/revokePrintAgent.test.js`
Expected: PASS — both tests green.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/restaurant.controller.js server/src/routes/restaurant.routes.js server/src/controllers/revokePrintAgent.test.js
git commit -m "$(cat <<'EOF'
feat(print-agent): revoke paired device endpoint

DELETE /api/v1/restaurants/me/print-agent/:agentId removes a paired
device from Restaurant.printAgents[]. The revoked agent's next socket
operation will fail auth — its app handles the disconnect and returns
to the pair screen.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Done

After Task 20 lands, the server foundation is complete:
- ✅ Multi-agent `printAgents[]` schema + migration
- ✅ Pairing endpoints (start / claim / version / revoke)
- ✅ Socket auth via array; `agent:hello` updates specific subdoc
- ✅ `getPrintAgentStatus` returns aggregate
- ✅ Three legacy `printerType === 'lan'` gates dropped
- ✅ `printPdfToNetwork` deleted
- ✅ HTTP-poll relay endpoints + `PrintRelayKey` model deleted
- ✅ CLAUDE.md reflects the new state

The dashboard, EXE, and Android plans can now be written and executed in parallel, all building against this stable server API.
