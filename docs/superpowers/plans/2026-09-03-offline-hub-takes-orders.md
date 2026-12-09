# Offline Hub — The Hub Takes Orders (Plan 2B of 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** During an outage, a captain punches an order on a tablet, the kitchen screen shows it within a second, the KOT prints, and when the internet returns every order reaches the cloud exactly once.

**Architecture:** The hub becomes a durable, ordered op-log with a socket attached. Devices post the op envelope they *already* build for offline mode; the hub appends it, fans it out to every connected screen, and prints it. On reconnect the hub drains the log to the cloud through the existing replay path. Business rules — pricing, GST, bill maths — stay in the client bundle the hub serves; the hub stores and forwards, it does not compute.

**Tech Stack:** Node 22 + Express + Socket.IO (agent, packaged with `pkg`), Express + Mongoose (server), React + Zustand (client), `node:test` and vitest.

**Spec:** `docs/superpowers/specs/2026-09-02-offline-hub-design.md` (§6 contract, §9 printing, §10 reconnect, §12 recovery)

**Builds on:** Plan 1 (`2026-09-02-offline-hub-foundation.md`) and Plan 2A (`2026-09-02-offline-hub-snapshot-and-auth.md`), both complete. The hub serves the dashboard, holds a snapshot of the shop, authenticates staff, and answers reads. Every write still returns a JSON 503.

**After this plan, `Restaurant.flags.offlineHub` can be switched on for a pilot store.** Plan 3 (the Android shell) makes the switch invisible to staff, but the shop can trade without it.

## Global Constraints

- **ES modules everywhere.**
- **No new agent dependencies except `socket.io`.** The agent already ships `socket.io-client`; the server half is the same project and `pkg`-safe. `bcryptjs` is the only other addition, from 2A. Nothing else.
- **The hub stores and forwards. It does not compute.** No pricing, no GST, no stock maths, no bill totals. Those live in the client bundle the hub serves, and duplicating them is the single most expensive mistake available here.
- **The op envelope is already defined and must not be reshaped.** `client/src/services/offlineOutbox.js` builds `{ clientOpId, opType, ref, targetOrderId, tableId, targetTableId, deviceId, clientTs, payload }` and `server/src/controllers/offline.controller.js` consumes exactly that. The hub is a pipe for it.
- **`OfflineOpAudit`'s unique `(restaurantId, clientOpId)` index is what makes this safe.** Applying an op twice is a no-op, so a device that also holds an op the hub already drained costs nothing. Never weaken that assumption.
- **Flag-gated off.** `Restaurant.flags.offlineHub` default `false`; the `offlineMode` plan feature remains the outer gate on every route and socket push.
- **API error shape `{ error: 'message' }`. No emoji in UI — inline `<svg>` only.**
- Agent tests: `cd print-agent-desktop && node --test test/<file>` (never `npm test`). Server: `cd server && node --test src/<path>`. Client: `cd client && npx vitest run <path>`.
- **No suite in this repo completes on a clean checkout.** Cite named files; never claim "the suite passes".
- **An invariant asserted in a comment is not an invariant.** Plan 2A shipped three defects behind confident comments and one behind a test *named* for a check it did not perform. If a comment claims parity with the cloud, a test must compare against the cloud.

---

### Task 1: The cloud accepts a replay from the hub itself

**Why this exists, and why it is first:** the spec assumes the hub drains to `POST /restaurants/:rid/offline/replay`. It cannot. That route is gated by `requireOrdersTableMap` — a staff JWT — and the hub has no cloud credential; it authenticates staff *locally*, against a snapshot. The agent token is the only thing the cloud trusts from that machine. Without this endpoint the hub can collect a shift's orders and never deliver them.

**Files:**
- Create: `server/src/controllers/hubReplay.controller.js`
- Create: `server/src/controllers/hubReplay.test.js`
- Modify: `server/src/routes/pairing.routes.js`

**Interfaces:**
- Consumes: `replayOps`' internals from `server/src/controllers/offline.controller.js`, and `isDesignatedHub` from `server/src/controllers/hubSnapshot.controller.js`.
- Produces: `POST /api/v1/print-agent/hub-replay` with `{ ops: [...] }`, agent-token authenticated, returning the same `{ results: [...] }` shape the staff replay returns.

- [ ] **Step 1: Read what you are reusing**

Read `server/src/controllers/offline.controller.js` in full — `replayOps`, `dispatchOp`, `invokeController` and `recordOutcome`. Your endpoint must reuse that dispatch path, not reimplement it: it is what makes replay idempotent, what assigns real order numbers from the live sequence, and what classifies terminal vs transient failures. Note that `dispatchOp` builds a synthetic `req` carrying `req.user`, so your handler must supply a `req.user` shaped the same way (`{ restaurantId, id, role }`).

- [ ] **Step 2: Write the failing test**

```javascript
// server/src/controllers/hubReplay.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, Order, OfflineOpAudit, hubReplay, restaurant;
const HUB_TOKEN = 'tok-hub-replay';

function res() {
  return { _code: 200, body: null, status(c) { this._code = c; return this; }, json(b) { this.body = b; return this; } };
}
const req = (ops, token = HUB_TOKEN) => ({
  headers: { authorization: `Bearer ${token}` },
  body: { ops },
  app: { get: () => undefined },
});

describe('hubReplay', () => {
  before(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    ({ default: Restaurant } = await import('../models/Restaurant.js'));
    ({ default: Order } = await import('../models/Order.js'));
    ({ default: OfflineOpAudit } = await import('../models/OfflineOpAudit.js'));
    ({ hubReplay } = await import('./hubReplay.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer?.stop(); });

  beforeEach(async () => {
    await Restaurant.deleteMany({}); await Order.deleteMany({}); await OfflineOpAudit.deleteMany({});
    restaurant = await Restaurant.create({
      name: 'Replay Test', slug: 'rep-' + Date.now(), orderType: 'delivery',
      owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      flags: { offlineHub: true },
      printAgents: [{ token: HUB_TOKEN, agentId: 'a-1', platform: 'windows', createdAt: new Date() }],
      hub: { agentId: 'a-1', port: 7180 },
    });
  });

  const op = (id, ref) => ({
    clientOpId: id, opType: 'create_order', ref, deviceId: 'dev-1',
    clientTs: new Date().toISOString(),
    payload: { orderType: 'counter', items: [{ name: 'Chai', price: 20, quantity: 2 }] },
  });

  test('an unknown agent token is refused', async () => {
    const r = res();
    await hubReplay(req([op('c1', 'A-1')], 'nope'), r, () => {});
    assert.equal(r._code, 401);
  });

  test('a paired but undesignated agent is refused', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'hub.agentId': 'someone-else' } });
    const r = res();
    await hubReplay(req([op('c1', 'A-1')]), r, () => {});
    assert.equal(r._code, 403);
  });

  test('the flag being off refuses the replay', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.offlineHub': false } });
    const r = res();
    await hubReplay(req([op('c1', 'A-1')]), r, () => {});
    assert.equal(r._code, 403);
  });

  test('applies an op and reports the real order number the cloud assigned', async () => {
    const r = res();
    await hubReplay(req([op('c1', 'A-1')]), r, () => {});
    assert.equal(r._code, 200);
    const [result] = r.body.results;
    assert.equal(result.clientOpId, 'c1');
    assert.equal(result.status, 'applied');
    assert.ok(result.orderNumber, 'the cloud must assign a real order number');
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 1);
  });

  test('replaying the same op twice creates ONE order — this is the property the whole design rests on', async () => {
    await hubReplay(req([op('c1', 'A-1')]), res(), () => {});
    const r2 = res();
    await hubReplay(req([op('c1', 'A-1')]), r2, () => {});
    assert.equal(r2.body.results[0].status, 'duplicate');
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 1);
  });

  test('a batch of distinct ops all apply, and each gets its own order', async () => {
    const r = res();
    await hubReplay(req([op('c1', 'A-1'), op('c2', 'A-2'), op('c3', 'A-3')]), r, () => {});
    assert.equal(r.body.results.filter((x) => x.status === 'applied').length, 3);
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 3);
  });

  test('the device ref survives onto the order, so the printed slip stays findable', async () => {
    await hubReplay(req([op('c1', 'A-7')]), res(), () => {});
    const order = await Order.findOne({ restaurantId: restaurant._id }).lean();
    assert.equal(order.offline?.ref, 'A-7');
  });

  test('an empty batch is accepted, not an error', async () => {
    const r = res();
    await hubReplay(req([]), r, () => {});
    assert.equal(r._code, 200);
    assert.deepEqual(r.body.results, []);
  });
});
```

- [ ] **Step 3: Run it and watch it fail**

Run: `cd server && node --test src/controllers/hubReplay.test.js`
Expected: FAIL — cannot find `./hubReplay.controller.js`

- [ ] **Step 4: Implement it**

Export the shared machinery from `offline.controller.js` if it is not already exported (`dispatchOp`, `recordOutcome`, and the `OfflineOpAudit` short-circuit logic), then:

```javascript
// server/src/controllers/hubReplay.controller.js
import Restaurant from '../models/Restaurant.js';
import { isDesignatedHub } from './hubSnapshot.controller.js';
import { replayOpsFor } from './offline.controller.js';
import { hasPlanFeature } from '../config/plans.js';

/**
 * Replay a hub's op-log into the cloud, authenticated by the AGENT's token.
 *
 * The staff replay route (`POST /restaurants/:rid/offline/replay`) is gated on a staff
 * JWT, which a hub does not have and cannot get: it authenticates staff locally against
 * a snapshot, and during an outage there is nothing to mint a cloud token from. The
 * agent token is the only credential the cloud already trusts from that machine.
 *
 * Everything past authentication is the SAME code path as the staff replay — the same
 * dispatch into the real controllers, the same OfflineOpAudit dedupe, the same terminal
 * classification. A second implementation of replay is the one thing that could
 * reintroduce duplicate orders, which is the failure this whole design exists to avoid.
 */
export async function hubReplay(req, res, next) {
  try {
    const header = req.headers?.authorization || '';
    const agentToken = header.startsWith('Bearer ')
      ? header.slice(7).trim()
      : String(req.headers?.['x-agent-token'] || '').trim();
    if (!agentToken) return res.status(401).json({ error: 'agent token required' });

    const restaurant = await Restaurant.findOne(
      { $or: [{ 'printAgents.token': agentToken }, { printAgentToken: agentToken }] },
      'flags hub printAgents plan settings',
    ).lean();
    if (!restaurant) return res.status(401).json({ error: 'unknown agent token' });
    if (!isDesignatedHub(restaurant, agentToken)) {
      return res.status(403).json({ error: 'this device is not the designated hub' });
    }
    if (!restaurant.plan?.isActive || !hasPlanFeature(restaurant, 'offlineMode')) {
      return res.status(403).json({ error: 'offline mode is not enabled for this restaurant' });
    }

    // The synthetic user the shared dispatch path expects. The hub acts for the shop,
    // not for a person: an op already carries the deviceId that produced it.
    const actor = { restaurantId: String(restaurant._id), id: String(restaurant._id), role: 'owner' };
    const results = await replayOpsFor({ ...req, user: actor }, String(restaurant._id));
    res.json({ results });
  } catch (err) { next(err); }
}
```

Refactor `replayOps` in `offline.controller.js` so its body becomes `replayOpsFor(req, restaurantId)` returning the results array, and the existing route handler becomes a thin wrapper that calls it and responds. **Do not copy the loop.**

- [ ] **Step 5: Run the test and watch it pass**

Run: `cd server && node --test src/controllers/hubReplay.test.js src/controllers/offline.replay.test.js`
Expected: PASS. The pre-existing `offline.replay.test.js` must still pass unchanged — it covers the staff route that now delegates to the shared function.

- [ ] **Step 6: Mount the route**

In `server/src/routes/pairing.routes.js`, beside the other hub routes:

```javascript
import { hubReplay } from '../controllers/hubReplay.controller.js';
```

```javascript
/**
 * A hub draining its op-log. Its own rate limiter, not the manifest's: a hub coming
 * back from a long outage posts several large batches in a row, and sharing a bucket
 * with the bundle manifest would lock it out of one while doing the other.
 */
const hubReplayRateLimit = rateLimit({
  windowMs: 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false,
  message: { error: 'too_many_requests' },
});
publicPairingRouter.post('/hub-replay', hubReplayRateLimit, express.json({ limit: '5mb' }), hubReplay);
```

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/hubReplay.controller.js server/src/controllers/hubReplay.test.js \
        server/src/controllers/offline.controller.js server/src/routes/pairing.routes.js
git commit -m "feat(hub): let a hub deliver its own op-log to the cloud

The spec assumed the hub drains to the staff replay route. It cannot: that
route needs a staff JWT, and a hub has none — it authenticates staff locally
against a snapshot, and during an outage there is nothing to mint a cloud token
from. The agent token is the only credential the cloud already trusts from that
machine. Without this endpoint a hub could collect a whole shift and never
deliver it.

Everything past authentication is the SAME path as the staff replay — extracted
to replayOpsFor and called by both, not copied. A second implementation of
replay is the one change that could bring back duplicate orders, which is the
failure the entire offline design exists to prevent.

Its own rate limiter rather than the manifest's: a hub returning from a long
outage posts several large batches in a row, and sharing a bucket would lock it
out of the dashboard bundle while it drains."
```

---

### Task 2: The op-log

**Files:**
- Create: `print-agent-desktop/src/hub/opLog.js`
- Create: `print-agent-desktop/test/opLog.test.js`

**Interfaces:**
- Produces: `createOpLog({ dir })` returning `{ append, all, since, markDrained, pendingDrain, count }`.

- [ ] **Step 1: Write the failing test**

```javascript
// print-agent-desktop/test/opLog.test.js
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOpLog } from '../src/hub/opLog.js';

let dir, log;
const op = (id) => ({
  clientOpId: id, opType: 'create_order', ref: `A-${id}`, deviceId: 'dev-1',
  clientTs: new Date().toISOString(), payload: { items: [{ name: 'Chai', price: 20, quantity: 1 }] },
});

describe('opLog', () => {
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-oplog-')); log = createOpLog({ dir }); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('appends and reads back in order', () => {
    log.append(op('1')); log.append(op('2'));
    assert.deepEqual(log.all().map((e) => e.clientOpId), ['1', '2']);
    assert.deepEqual(log.all().map((e) => e.seq), [1, 2]);
  });

  test('the same clientOpId twice returns the first entry and appends nothing', () => {
    const a = log.append(op('1'));
    const b = log.append(op('1'));
    assert.equal(b.seq, a.seq);
    assert.equal(log.count(), 1);
  });

  test('survives a restart — the log is the durable record, not the memory', () => {
    log.append(op('1')); log.append(op('2'));
    const reopened = createOpLog({ dir });
    assert.equal(reopened.count(), 2);
    assert.equal(reopened.append(op('3')).seq, 3, 'sequence continues across a restart');
  });

  test('since(seq) returns only what a device has not seen', () => {
    log.append(op('1')); log.append(op('2')); log.append(op('3'));
    assert.deepEqual(log.since(1).map((e) => e.clientOpId), ['2', '3']);
    assert.deepEqual(log.since(0).map((e) => e.clientOpId), ['1', '2', '3']);
    assert.deepEqual(log.since(99), []);
  });

  test('a torn final line is ignored, not fatal — the power cut is the expected case', () => {
    log.append(op('1'));
    fs.appendFileSync(path.join(dir, 'oplog.jsonl'), '{"seq":2,"clientOpId":"tr');
    const reopened = createOpLog({ dir });
    assert.equal(reopened.count(), 1, 'the whole log must survive one broken line');
    assert.equal(reopened.append(op('2')).seq, 2);
  });

  test('drained ops are remembered so a second drain does not resend them', () => {
    log.append(op('1')); log.append(op('2'));
    assert.equal(log.pendingDrain().length, 2);
    log.markDrained(['1']);
    assert.deepEqual(log.pendingDrain().map((e) => e.clientOpId), ['2']);
    assert.equal(createOpLog({ dir }).pendingDrain().length, 1, 'drained state survives a restart');
  });

  test('the log is RETAINED after draining, so a disputed shift can be reconstructed', () => {
    log.append(op('1'));
    log.markDrained(['1']);
    assert.equal(log.count(), 1);
    assert.equal(log.all()[0].drainedAt !== undefined, true);
  });

  test('an op missing clientOpId is refused rather than stored', () => {
    assert.throws(() => log.append({ opType: 'create_order' }), /clientOpId/);
    assert.equal(log.count(), 0);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd print-agent-desktop && node --test test/opLog.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement it**

```javascript
// print-agent-desktop/src/hub/opLog.js
import fs from 'node:fs';
import path from 'node:path';

const FILE = 'oplog.jsonl';

/**
 * The shift's orders, as an append-only file.
 *
 * JSON Lines rather than a database: `node:sqlite` does not exist on the pinned Node
 * and every real driver is a native module `pkg` cannot bundle. A shift is hundreds of
 * rows, and append-only is exactly the shape of the data — every op is written once and
 * never edited except to record that it reached the cloud.
 *
 * It is also the RECOVERY artifact. The spec asked for a separate export file beside a
 * database; one file that is both cannot disagree with itself, and a human can read it.
 *
 * Retained after draining rather than truncated: a disputed shift is exactly when
 * someone needs to see what the tills actually recorded.
 */
export function createOpLog({ dir }) {
  const file = path.join(dir, FILE);
  let entries = [];
  let byId = new Map();

  const load = () => {
    entries = []; byId = new Map();
    let raw = '';
    try { raw = fs.readFileSync(file, 'utf8'); } catch { return; }
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      let parsed;
      // A half-written final line is the expected outcome of a power cut, not a
      // corruption to panic over. Skip it; everything before it is intact.
      try { parsed = JSON.parse(line); } catch { continue; }
      if (!parsed?.clientOpId) continue;
      const existing = byId.get(parsed.clientOpId);
      if (existing) { Object.assign(existing, parsed); continue; }
      entries.push(parsed);
      byId.set(parsed.clientOpId, parsed);
    }
  };

  const write = (record) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  };

  load();

  return {
    append(op) {
      if (!op?.clientOpId) throw new Error('op requires a clientOpId');
      const existing = byId.get(op.clientOpId);
      if (existing) return existing;
      const record = { ...op, seq: entries.length + 1, receivedAt: new Date().toISOString() };
      write(record);
      entries.push(record);
      byId.set(record.clientOpId, record);
      return record;
    },
    all() { return entries.slice(); },
    since(seq) { return entries.filter((e) => e.seq > Number(seq || 0)); },
    pendingDrain() { return entries.filter((e) => !e.drainedAt); },
    /** Record that these ops reached the cloud. Appended, not rewritten — the file stays append-only. */
    markDrained(clientOpIds) {
      const at = new Date().toISOString();
      for (const id of clientOpIds) {
        const e = byId.get(id);
        if (!e || e.drainedAt) continue;
        e.drainedAt = at;
        write({ clientOpId: id, seq: e.seq, drainedAt: at });
      }
    },
    count() { return entries.length; },
  };
}
```

- [ ] **Step 4: Run the test and watch it pass**

Run: `cd print-agent-desktop && node --test test/opLog.test.js`
Expected: PASS, 8 tests.

- [ ] **Step 5: Commit**

```bash
git add print-agent-desktop/src/hub/opLog.js print-agent-desktop/test/opLog.test.js
git commit -m "feat(hub): the shift's orders, as an append-only file

JSON Lines rather than a database: node:sqlite does not exist on the pinned
Node and every real driver is a native module pkg cannot bundle. A shift is
hundreds of rows and append-only is the shape of the data — each op is written
once and never edited except to record that it reached the cloud.

It doubles as the recovery artifact the spec wanted as a separate export beside
a database. One file that is both cannot disagree with itself, and a human can
read it with a text editor on a counter PC.

A torn final line is skipped rather than fatal: the power cut is the expected
way this file stops being written, and everything before that line is intact.
The log is retained after draining, because a disputed shift is exactly when
someone needs to see what the tills actually recorded."
```

---

### Task 3: The hub accepts an order and tells every screen

**Files:**
- Create: `print-agent-desktop/src/hub/ops.js`
- Create: `print-agent-desktop/test/hubOps.test.js`
- Modify: `print-agent-desktop/src/hub/api.js`, `print-agent-desktop/src/hub/server.js`
- Modify: `print-agent-desktop/package.json` (add `socket.io`)

**Interfaces:**
- Consumes: `createOpLog` (Task 2), `createAuth` (2A).
- Produces: `POST /api/v1/hub/ops` → `{ seq, ref, clientOpId }`; `GET /api/v1/hub/ops?since=N` → `{ ops: [...] }`; a Socket.IO server emitting `order:new` / `order:updated` on the hub's HTTP server.

- [ ] **Step 1: Add the dependency and confirm it packages**

```bash
cd print-agent-desktop && npm install socket.io@^4.7.5
npm run build:bundle
```

`socket.io-client` is already a dependency, so the same major version of the server half is consistent. **If `build:bundle` fails to resolve it, stop and report** — a dependency that breaks `pkg` cannot ship in this agent, and the fan-out would need a different transport (a plain SSE endpoint is the fallback). Note in your report which happened, and — as the 2A auth task learned the hard way — check whether the bundler actually *reached* the new module, since an unreferenced import proves nothing.

- [ ] **Step 2: Write the failing test**

```javascript
// print-agent-desktop/test/hubOps.test.js
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { io as ioClient } from 'socket.io-client';
import { startHubServer } from '../src/hub/server.js';

let dir, hub, base, cookie;
const PASSWORD = 'shift-pass';

const opBody = (id) => ({
  clientOpId: id, opType: 'create_order', ref: `A-${id}`, deviceId: 'dev-1',
  clientTs: new Date().toISOString(),
  payload: { orderType: 'counter', items: [{ name: 'Chai', price: 20, quantity: 2 }] },
});

describe('hub ops', () => {
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubops-'));
    fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'VERSION'), 'v1');
    fs.writeFileSync(path.join(dir, 'files', 'index.html'), '<html><head></head><body>POS</body></html>');
    fs.writeFileSync(path.join(dir, 'snapshot.json'), JSON.stringify({
      version: 's1', restaurant: { name: 'Cafe' }, categories: [], menuItems: [], tables: [],
      staff: [{ id: 's1', restaurantId: 'r1', name: 'Cashier', email: 'c@x.com', role: 'cashier', passwordHash: bcrypt.hashSync(PASSWORD, 8) }],
    }));
    hub = await startHubServer({ port: 0, bundleDir: dir, snapshotDir: dir, info: () => ({}) });
    base = `http://127.0.0.1:${hub.port}`;
    const r = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'c@x.com', password: PASSWORD }),
    });
    cookie = r.headers.get('set-cookie');
  });
  after(async () => { await hub?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  const post = (body, c = cookie) => fetch(`${base}/api/v1/hub/ops`, {
    method: 'POST', headers: { 'content-type': 'application/json', cookie: c || '' }, body: JSON.stringify(body),
  });

  test('an op without a session is refused', async () => {
    assert.equal((await post(opBody('x'), '')).status, 401);
  });

  test('accepting an op returns its sequence', async () => {
    const r = await post(opBody('c1'));
    const body = await r.json();
    assert.equal(r.status, 200);
    assert.equal(body.seq, 1);
    assert.equal(body.clientOpId, 'c1');
  });

  test('the same op twice returns the same seq and is stored once', async () => {
    const a = await (await post(opBody('c2'))).json();
    const b = await (await post(opBody('c2'))).json();
    assert.equal(a.seq, b.seq);
    const list = await (await fetch(`${base}/api/v1/hub/ops?since=0`, { headers: { cookie } })).json();
    assert.equal(list.ops.filter((o) => o.clientOpId === 'c2').length, 1);
  });

  test('an op with no clientOpId is refused with the standard error shape', async () => {
    const r = await post({ opType: 'create_order' });
    assert.equal(r.status, 400);
    assert.ok((await r.json()).error);
  });

  test('catch-up returns only what a device has not seen', async () => {
    const all = await (await fetch(`${base}/api/v1/hub/ops?since=0`, { headers: { cookie } })).json();
    const last = all.ops[all.ops.length - 1].seq;
    const after = await (await fetch(`${base}/api/v1/hub/ops?since=${last}`, { headers: { cookie } })).json();
    assert.deepEqual(after.ops, []);
  });

  test('a connected screen is told about a new order — this is the whole point of the hub', async () => {
    const socket = ioClient(base, { extraHeaders: { cookie }, transports: ['websocket'] });
    await new Promise((r) => socket.on('connect', r));
    const seen = new Promise((resolve) => socket.on('order:new', resolve));
    await post(opBody('c9'));
    const order = await Promise.race([seen, new Promise((_r, rej) => setTimeout(() => rej(new Error('no order:new within 2s')), 2000))]);
    assert.equal(order.offline?.ref, 'A-c9');
    socket.close();
  });

  test('a socket without a valid session is rejected', async () => {
    const socket = ioClient(base, { extraHeaders: { cookie: 'rb_hub_auth=nonsense' }, transports: ['websocket'] });
    const outcome = await new Promise((resolve) => {
      socket.on('connect', () => resolve('connected'));
      socket.on('connect_error', () => resolve('rejected'));
      setTimeout(() => resolve('timeout'), 2000);
    });
    socket.close();
    assert.equal(outcome, 'rejected');
  });
});
```

- [ ] **Step 3: Run it and watch it fail**

Run: `cd print-agent-desktop && node --test test/hubOps.test.js`
Expected: FAIL — no `/hub/ops` route and no socket server.

- [ ] **Step 4: Implement the ops module**

```javascript
// print-agent-desktop/src/hub/ops.js
/**
 * Turn a stored op into the order shape a screen renders.
 *
 * The hub does NOT compute anything here — no prices, no totals, no tax. The client
 * that punched the order already did all of that and put the finished order in
 * `op.payload`; this only wraps it so the KDS sees the same shape it gets from the
 * cloud's `order:new`. Recomputing would mean a second implementation of the billing
 * rules, which is the one thing this design refuses to have.
 */
export function opToOrder(entry) {
  const payload = entry.payload || {};
  return {
    ...payload,
    _id: `hub-${entry.clientOpId}`,
    status: payload.status || 'received',
    createdAt: entry.clientTs || entry.receivedAt,
    offline: { ref: entry.ref, clientOpId: entry.clientOpId, deviceId: entry.deviceId, seq: entry.seq },
    _hubPending: true,
  };
}

/** Ops the hub accepts. Deliberately the same vocabulary the cloud's replay understands. */
export const ACCEPTED_OP_TYPES = new Set([
  'create_order', 'settle', 'cancel', 'bill_done', 'transfer_session',
]);

export function validateOp(op) {
  if (!op || typeof op !== 'object') return 'op must be an object';
  if (!op.clientOpId || typeof op.clientOpId !== 'string') return 'clientOpId is required';
  if (!op.opType || !ACCEPTED_OP_TYPES.has(op.opType)) return 'unknown opType';
  if (!op.deviceId || typeof op.deviceId !== 'string') return 'deviceId is required';
  return null;
}
```

- [ ] **Step 5: Wire the routes and the socket**

In `print-agent-desktop/src/hub/api.js`, add to `createHubApi`'s options an `opLog` and an `emit` function, then:

```javascript
  router.post('/hub/ops', requireSession, (req, res) => {
    const problem = validateOp(req.body);
    if (problem) return res.status(400).json({ error: problem });
    const entry = opLog.append(req.body);
    // Fan out AFTER the append: a screen must never learn about an order that is not
    // yet durable, or a power cut between the two leaves the kitchen cooking something
    // no till will ever bill for.
    emit(entry);
    res.json({ seq: entry.seq, ref: entry.ref, clientOpId: entry.clientOpId });
  });

  router.get('/hub/ops', requireSession, (req, res) => {
    res.json({ ops: opLog.since(req.query.since) });
  });
```

In `print-agent-desktop/src/hub/server.js`, create the op-log, attach Socket.IO to the same HTTP server, authenticate each socket with the same session cookie the HTTP API uses, and pass an `emit` that broadcasts `order:new` for a `create_order` and `order:updated` for the rest. Close the socket server in `close()`.

- [ ] **Step 6: Run the tests**

Run: `cd print-agent-desktop && node --test test/hubOps.test.js test/hubApi.test.js test/hubServer.test.js`
Expected: PASS. The 2A hub tests must still pass — in particular the JSON 503 for unimplemented paths, which `/hub/ops` no longer is.

- [ ] **Step 7: Commit**

```bash
git add print-agent-desktop/src/hub/ops.js print-agent-desktop/test/hubOps.test.js \
        print-agent-desktop/src/hub/api.js print-agent-desktop/src/hub/server.js \
        print-agent-desktop/package.json print-agent-desktop/package-lock.json
git commit -m "feat(hub): the counter PC takes an order and tells every screen

This is the thing Phase 1 could not do. A captain punches on one tablet and the
kitchen screen has the ticket before they have put the tablet down, because
every device on the LAN is talking to the same op-log.

The hub computes nothing. The client that punched the order already applied the
prices, the variants and the tax, and put the finished order in the payload;
opToOrder only wraps it in the shape the KDS already renders. Recomputing here
would mean a second implementation of the billing rules living on a counter PC,
which is the one thing this design refuses to have.

Fan-out happens after the append, never before: a screen must not learn about an
order that is not yet durable, or a power cut in between leaves the kitchen
cooking something no till will ever bill for."
```

---

### Task 4: The tablet posts to the hub instead of its own outbox

**Files:**
- Modify: `client/src/services/offlineOutbox.js`
- Create: `client/src/services/hubOps.js`
- Create: `client/src/services/__tests__/hubOps.test.js`

**Interfaces:**
- Consumes: `isHubOrigin` (Plan 1), `POST /api/v1/hub/ops` (Task 3).
- Produces: `postOpToHub(op)`; `queueWrite` routes through the hub when on a hub origin.

- [ ] **Step 1: Read what you are changing**

Read `client/src/services/offlineOutbox.js` in full. It already builds the exact op envelope and stores it in IndexedDB, returning an optimistic result the UI renders. **You are changing where the op goes, not what it is.** On a hub origin the op must reach the hub so every other screen sees it; the optimistic return value stays identical, so no screen needs to change.

- [ ] **Step 2: Write the failing test**

```javascript
// client/src/services/__tests__/hubOps.test.js
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { postOpToHub } from '../hubOps.js';

describe('hubOps', () => {
  beforeEach(() => { vi.restoreAllMocks(); });

  it('posts the op envelope unchanged', async () => {
    let sent = null;
    global.fetch = vi.fn(async (_u, opts) => { sent = JSON.parse(opts.body); return { ok: true, json: async () => ({ seq: 1 }) }; });
    const op = { clientOpId: 'c1', opType: 'create_order', ref: 'A-1', deviceId: 'd1', payload: { items: [] } };
    await postOpToHub(op);
    expect(sent).toEqual(op);
  });

  it('sends credentials so the hub session cookie travels', async () => {
    let opts = null;
    global.fetch = vi.fn(async (_u, o) => { opts = o; return { ok: true, json: async () => ({ seq: 1 }) }; });
    await postOpToHub({ clientOpId: 'c1' });
    expect(opts.credentials).toBe('include');
  });

  it('returns null rather than throwing when the hub refuses', async () => {
    global.fetch = vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ error: 'bad' }) }));
    await expect(postOpToHub({ clientOpId: 'c1' })).resolves.toBeNull();
  });

  it('returns null rather than throwing when the hub is unreachable', async () => {
    global.fetch = vi.fn(async () => { throw new Error('ECONNREFUSED'); });
    await expect(postOpToHub({ clientOpId: 'c1' })).resolves.toBeNull();
  });
});
```

- [ ] **Step 3: Run it and watch it fail**

Run: `cd client && npx vitest run src/services/__tests__/hubOps.test.js`
Expected: FAIL — cannot resolve `../hubOps.js`

- [ ] **Step 4: Implement it**

```javascript
// client/src/services/hubOps.js
/**
 * Hand one op to the hub.
 *
 * Same envelope the cloud's replay consumes and the local outbox stores — only the
 * destination differs. Returning null on any failure is deliberate: the caller falls
 * back to this device's own IndexedDB outbox, so a hub that dies mid-shift degrades to
 * Phase 1 device-only mode rather than losing the punch.
 */
export async function postOpToHub(op) {
  try {
    const res = await fetch('/api/v1/hub/ops', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(op),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}
```

- [ ] **Step 5: Route writes through it**

In `client/src/services/offlineOutbox.js`, at each of the four points where an op is built and `idbSet('outbox', ...)` is called, first attempt the hub when `isHubOrigin()` is true. Keep the IndexedDB write as the fallback path when the hub post returns null, and keep the optimistic return value byte-identical either way. Add a test asserting that on a hub origin a successful post does **not** also write to IndexedDB, and that a failed post does.

- [ ] **Step 6: Run the client tests and build**

Run: `cd client && npx vitest run src/services/__tests__/hubOps.test.js src/services/__tests__/offlineOrders.test.js src/services/__tests__/offlineDeadLetter.test.js && npm run build`
Expected: PASS, build exit 0. The existing outbox tests must still pass — off a hub origin nothing changes.

- [ ] **Step 7: Commit**

```bash
git add client/src/services/hubOps.js client/src/services/__tests__/hubOps.test.js client/src/services/offlineOutbox.js
git commit -m "feat(hub): a punch on the hub reaches every screen, not just this tablet

Same op envelope, different destination. On a hub origin the op goes to the
counter PC so the kitchen and the other tablets see it; everywhere else it goes
to this device's own outbox exactly as before.

A failed post falls back to IndexedDB rather than surfacing an error, so a hub
that dies mid-shift degrades to Phase 1 device-only mode and the punch survives.
The optimistic value the UI renders is identical on both paths, so no screen
needed changing."
```

---

### Task 5: The kitchen screen sees the shop's orders

**Files:**
- Create: `client/src/services/hubOrders.js`
- Create: `client/src/services/__tests__/hubOrders.test.js`
- Modify: `client/src/pages/kitchen/KitchenDisplay.jsx`, `client/src/hooks/useSocket.js`

**Interfaces:**
- Consumes: `GET /api/v1/hub/ops`, the hub socket (Task 3), `isHubOrigin` (Plan 1).
- Produces: `useHubOrders()` returning the orders the hub knows about, live.

- [ ] **Step 1: Understand the two socket paths before changing either**

Read `client/src/hooks/useSocket.js`. A paired kitchen screen authenticates with a `kdsToken`; a logged-in user fetches a short-lived token from `/auth/socket-token`. **Neither exists on the hub.** On a hub origin the socket must connect with the hub's own session cookie instead, which the hub's Socket.IO server already accepts (Task 3). Make that a third branch — do not disturb the two cloud paths, which run in production today.

- [ ] **Step 2: Write the failing test**

```javascript
// client/src/services/__tests__/hubOrders.test.js
import { describe, it, expect, vi } from 'vitest';
import { mergeOps } from '../hubOrders.js';

const order = (ref, seq) => ({ clientOpId: `c${seq}`, seq, opType: 'create_order', ref, payload: { items: [] } });

describe('hubOrders — mergeOps', () => {
  it('turns create ops into orders in sequence order', () => {
    const out = mergeOps([], [order('A-2', 2), order('A-1', 1)]);
    expect(out.map((o) => o.offline.ref)).toEqual(['A-1', 'A-2']);
  });

  it('a settle op marks its target, it does not create a second order', () => {
    const created = mergeOps([], [order('A-1', 1)]);
    const out = mergeOps(created, [{ clientOpId: 'c2', seq: 2, opType: 'settle', targetOrderId: 'hub-c1' }]);
    expect(out).toHaveLength(1);
    expect(out[0].status).toBe('settled');
  });

  it('a cancel op removes the order from the board', () => {
    const created = mergeOps([], [order('A-1', 1)]);
    const out = mergeOps(created, [{ clientOpId: 'c2', seq: 2, opType: 'cancel', targetOrderId: 'hub-c1' }]);
    expect(out.find((o) => o._id === 'hub-c1')?.status).toBe('cancelled');
  });

  it('replaying the same op is idempotent — a reconnect must not double the board', () => {
    const once = mergeOps([], [order('A-1', 1)]);
    const twice = mergeOps(once, [order('A-1', 1)]);
    expect(twice).toHaveLength(1);
  });

  it('an unknown opType is ignored rather than throwing', () => {
    expect(() => mergeOps([], [{ clientOpId: 'x', seq: 9, opType: 'nonsense' }])).not.toThrow();
  });
});
```

- [ ] **Step 3: Run it and watch it fail**

Run: `cd client && npx vitest run src/services/__tests__/hubOrders.test.js`
Expected: FAIL — cannot resolve `../hubOrders.js`

- [ ] **Step 4: Implement `mergeOps` and the hook**

`mergeOps(existing, ops)` folds an ordered op list onto a list of orders: `create_order` adds one (built the same way the hub's `opToOrder` does), `settle` and `bill_done` mark the target, `cancel` marks it cancelled, `transfer_session` moves it. Idempotent on `clientOpId`. Then `useHubOrders()` loads `GET /hub/ops?since=0` once, subscribes to the socket, and applies each incoming op through the same `mergeOps`, so a live event and a catch-up take the identical path.

- [ ] **Step 5: Show them on the KDS**

In `KitchenDisplay.jsx`, when `isHubOrigin()` is true, source orders from `useHubOrders()` instead of the cloud fetch. Everything else about the screen — grouping, timers, station filters — stays as it is, because the order shape is the same.

- [ ] **Step 6: Run the tests and build**

Run: `cd client && npx vitest run src/services/__tests__/hubOrders.test.js src/store/__tests__/connectionHysteresis.test.js && npm run build`
Expected: PASS, build exit 0.

- [ ] **Step 7: Commit**

```bash
git add client/src/services/hubOrders.js client/src/services/__tests__/hubOrders.test.js \
        client/src/pages/kitchen/KitchenDisplay.jsx client/src/hooks/useSocket.js
git commit -m "feat(hub): the kitchen sees every till's orders during an outage

The one thing Phase 1 could not do. Until now each device was an island: it kept
selling and the kitchen found out when the network came back.

A live socket event and a catch-up fetch take the identical path through
mergeOps, so a screen that reconnects mid-shift ends up in exactly the state it
would have reached had it never dropped — and replaying an op it already has
changes nothing, because the fold is keyed on clientOpId.

The hub socket is a third auth branch, not a change to the two cloud ones: a
paired screen still uses its device token and a logged-in user still fetches a
socket token, both of which run in production today."
```

---

### Task 6: Printing through the hub

**Files:**
- Modify: `print-agent-desktop/src/hub/api.js`
- Modify: `client/src/services/printDispatcher.js`
- Create: `print-agent-desktop/test/hubPrint.test.js`

**Interfaces:**
- Consumes: `printerRouter.routeAndPrint({ printerKey, escposBytes, type })`, already in the agent process.
- Produces: `POST /api/v1/hub/print` → `{ ok, printerKey, rerouted }`.

- [ ] **Step 1: Write the failing test**

```javascript
// print-agent-desktop/test/hubPrint.test.js
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { startHubServer } from '../src/hub/server.js';

let dir, hub, base, cookie, printed;
const PASSWORD = 'p';

describe('hub print', () => {
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubprint-'));
    fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'VERSION'), 'v1');
    fs.writeFileSync(path.join(dir, 'files', 'index.html'), '<html><head></head><body>x</body></html>');
    fs.writeFileSync(path.join(dir, 'snapshot.json'), JSON.stringify({
      version: 's1', restaurant: {}, categories: [], menuItems: [], tables: [],
      staff: [{ id: 's1', restaurantId: 'r1', email: 'c@x.com', role: 'cashier', passwordHash: bcrypt.hashSync(PASSWORD, 8) }],
    }));
    printed = [];
    hub = await startHubServer({
      port: 0, bundleDir: dir, snapshotDir: dir, info: () => ({}),
      routeAndPrintImpl: async (job) => { printed.push(job); return { printerKey: job.printerKey, requestedKey: job.printerKey, rerouted: false }; },
    });
    base = `http://127.0.0.1:${hub.port}`;
    const r = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'c@x.com', password: PASSWORD }),
    });
    cookie = r.headers.get('set-cookie');
  });
  after(async () => { await hub?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  const print = (body, c = cookie) => fetch(`${base}/api/v1/hub/print`, {
    method: 'POST', headers: { 'content-type': 'application/json', cookie: c || '' }, body: JSON.stringify(body),
  });

  test('printing requires a session', async () => {
    assert.equal((await print({ printerKey: 'kot', escposBytes: 'AAA=' }, '')).status, 401);
  });

  test('bytes reach the printer router', async () => {
    const r = await print({ printerKey: 'kot', escposBytes: Buffer.from('hello').toString('base64'), type: 'kot' });
    assert.equal(r.status, 200);
    assert.equal(printed.at(-1).printerKey, 'kot');
    assert.equal(Buffer.from(printed.at(-1).escposBytes).toString(), 'hello');
  });

  test('a missing printerKey is refused with the standard error shape', async () => {
    const r = await print({ escposBytes: 'AAA=' });
    assert.equal(r.status, 400);
    assert.ok((await r.json()).error);
  });

  test('a printer failure answers an error, it does not crash the hub', async () => {
    const failing = await startHubServer({
      port: 0, bundleDir: dir, snapshotDir: dir, info: () => ({}),
      routeAndPrintImpl: async () => { throw new Error('printer offline'); },
    });
    try {
      const login = await fetch(`http://127.0.0.1:${failing.port}/api/v1/auth/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'c@x.com', password: PASSWORD }),
      });
      const r = await fetch(`http://127.0.0.1:${failing.port}/api/v1/hub/print`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: login.headers.get('set-cookie') },
        body: JSON.stringify({ printerKey: 'kot', escposBytes: 'AAA=' }),
      });
      assert.equal(r.status, 502);
      assert.ok((await r.json()).error);
    } finally { await failing.close(); }
  });
});
```

- [ ] **Step 2: Run it and watch it fail, then implement**

Run: `cd print-agent-desktop && node --test test/hubPrint.test.js` → FAIL.

Add the route to `createHubApi`, taking `routeAndPrint` as an injectable option defaulting to the real `printerRouter.routeAndPrint`. Decode `escposBytes` from base64. Answer `502` on a printer failure — the request was valid, the device was not.

- [ ] **Step 3: Give the client a hub branch**

In `client/src/services/printDispatcher.js`, add the hub between the cloud queue and `local-agent`, returning `dispatchedVia: 'hub'`. The order becomes: cloud queue if reachable, else the hub if we are on one, else this counter's own agent on `127.0.0.1`, else Web Bluetooth, else the print dialog. Reuse `buildOfflineBytes`, which already produces the ESC/POS for the offline paths. Update the JSDoc's `@returns` union — it was already stale once.

- [ ] **Step 4: Run and commit**

Run: `cd print-agent-desktop && node --test test/hubPrint.test.js test/hubApi.test.js` and `cd client && npx vitest run src/services/__tests__/localAgentPrint.test.js && npm run build`

```bash
git add print-agent-desktop/src/hub/api.js print-agent-desktop/test/hubPrint.test.js \
        print-agent-desktop/src/hub/server.js client/src/services/printDispatcher.js
git commit -m "feat(hub): any tablet can print, not just the counter PC

The 127.0.0.1 fix rescued the machine the agent runs on and nothing else,
because an HTTPS page may call loopback and not a LAN address. On the hub the
page is same-origin, so a captain's tablet can hand the counter PC bytes and the
kitchen gets its ticket.

A printer failure answers 502 rather than throwing: the request was valid, the
device was not, and a jammed printer must not take the hub down with it."
```

---

### Task 7: Everything reaches the cloud, exactly once

**Files:**
- Create: `print-agent-desktop/src/hub/drain.js`
- Create: `print-agent-desktop/test/hubDrain.test.js`
- Modify: `print-agent-desktop/src/hub/lifecycle.js`

**Interfaces:**
- Consumes: `createOpLog` (Task 2), `POST /api/v1/print-agent/hub-replay` (Task 1).
- Produces: `drainOpLog({ opLog, serverUrl, agentToken, fetchImpl, emit })` → `{ drained, failed, skipped }`.

- [ ] **Step 1: Write the failing test**

```javascript
// print-agent-desktop/test/hubDrain.test.js
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOpLog } from '../src/hub/opLog.js';
import { drainOpLog } from '../src/hub/drain.js';

let dir, log;
const op = (id) => ({ clientOpId: id, opType: 'create_order', ref: `A-${id}`, deviceId: 'd1', payload: {} });
const okFetch = (results) => async () => ({ ok: true, status: 200, json: async () => ({ results }) });

describe('hub drain', () => {
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-drain-')); log = createOpLog({ dir }); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('sends pending ops and marks the applied ones drained', async () => {
    log.append(op('c1')); log.append(op('c2'));
    const out = await drainOpLog({
      opLog: log, serverUrl: 'https://x', agentToken: 't',
      fetchImpl: okFetch([{ clientOpId: 'c1', status: 'applied', orderNumber: 'ORD-1' }, { clientOpId: 'c2', status: 'applied', orderNumber: 'ORD-2' }]),
    });
    assert.equal(out.drained, 2);
    assert.equal(log.pendingDrain().length, 0);
  });

  test('a duplicate counts as drained — the cloud already has it', async () => {
    log.append(op('c1'));
    await drainOpLog({ opLog: log, serverUrl: 'https://x', agentToken: 't', fetchImpl: okFetch([{ clientOpId: 'c1', status: 'duplicate' }]) });
    assert.equal(log.pendingDrain().length, 0);
  });

  test('a transient failure stays pending so the next drain retries it', async () => {
    log.append(op('c1'));
    await drainOpLog({ opLog: log, serverUrl: 'https://x', agentToken: 't', fetchImpl: okFetch([{ clientOpId: 'c1', status: 'failed', terminal: false }]) });
    assert.equal(log.pendingDrain().length, 1);
  });

  test('a TERMINAL failure is marked drained — retrying for ever is worse than stopping', async () => {
    log.append(op('c1'));
    await drainOpLog({ opLog: log, serverUrl: 'https://x', agentToken: 't', fetchImpl: okFetch([{ clientOpId: 'c1', status: 'failed', terminal: true }]) });
    assert.equal(log.pendingDrain().length, 0);
  });

  test('an unreachable cloud leaves everything pending and does not throw', async () => {
    log.append(op('c1'));
    const out = await drainOpLog({ opLog: log, serverUrl: 'https://x', agentToken: 't', fetchImpl: async () => { throw new Error('offline'); } });
    assert.equal(out.skipped, true);
    assert.equal(log.pendingDrain().length, 1);
  });

  test('nothing pending means no request at all', async () => {
    let called = 0;
    await drainOpLog({ opLog: log, serverUrl: 'https://x', agentToken: 't', fetchImpl: async () => { called += 1; return { ok: true, json: async () => ({ results: [] }) }; } });
    assert.equal(called, 0);
  });

  test('the real order numbers are announced so screens can stop showing a local ref', async () => {
    log.append(op('c1'));
    const seen = [];
    await drainOpLog({
      opLog: log, serverUrl: 'https://x', agentToken: 't', emit: (e) => seen.push(e),
      fetchImpl: okFetch([{ clientOpId: 'c1', status: 'applied', serverId: 'oid1', orderNumber: 'ORD-9' }]),
    });
    assert.equal(seen[0].clientOpId, 'c1');
    assert.equal(seen[0].orderNumber, 'ORD-9');
  });

  test('a large log is sent in batches rather than one enormous request', async () => {
    for (let i = 0; i < 250; i += 1) log.append(op(`c${i}`));
    const sizes = [];
    await drainOpLog({
      opLog: log, serverUrl: 'https://x', agentToken: 't', batchSize: 100,
      fetchImpl: async (_u, opts) => {
        const body = JSON.parse(opts.body);
        sizes.push(body.ops.length);
        return { ok: true, status: 200, json: async () => ({ results: body.ops.map((o) => ({ clientOpId: o.clientOpId, status: 'applied' })) }) };
      },
    });
    assert.deepEqual(sizes, [100, 100, 50]);
    assert.equal(log.pendingDrain().length, 0);
  });
});
```

- [ ] **Step 2: Run it, watch it fail, implement**

Run: `cd print-agent-desktop && node --test test/hubDrain.test.js` → FAIL.

Implement `drainOpLog`: take `pendingDrain()`, send in batches of `batchSize` (default 100) to `POST ${serverUrl}/api/v1/print-agent/hub-replay` with the agent token, mark `applied`, `duplicate` and terminal-`failed` as drained, leave transient failures pending, emit the temp→real mapping, and never throw. Then call it from the hub's refresh cycle in `lifecycle.js`, under the existing non-reentrancy guard.

- [ ] **Step 3: Run everything and commit**

Run: `cd print-agent-desktop && node --test test/hubDrain.test.js test/opLog.test.js test/hubLifecycle.test.js test/hubSnapshotRefresh.test.js`

```bash
git add print-agent-desktop/src/hub/drain.js print-agent-desktop/test/hubDrain.test.js print-agent-desktop/src/hub/lifecycle.js
git commit -m "feat(hub): every order reaches the cloud, exactly once

Batched into the shared replay path, so the cloud assigns the real order and
token numbers from its live sequence and OfflineOpAudit's unique index makes a
resend a no-op. That is why a device holding the same op costs nothing.

A duplicate counts as drained: the cloud already has it. A terminal failure
counts as drained too, because an op that can never apply would otherwise be
resent on every reconnect for ever — the exact bug that left six real punches
stranded for a month. Only a transient failure stays pending.

An unreachable cloud leaves the whole log pending and does not throw. The log is
the shift's takings; it is never destroyed to make a sync look clean."
```

---

### Task 8: A dead counter PC does not take the shift with it

**Files:**
- Create: `server/src/controllers/hubRecovery.controller.js`
- Create: `server/src/controllers/hubRecovery.test.js`
- Modify: `server/src/routes/restaurant.routes.js`
- Create: `client/src/components/owner/settings/HubRecovery.jsx`
- Modify: `client/src/components/owner/settings/HubSection.jsx`

**Interfaces:**
- Consumes: `replayOpsFor` (Task 1).
- Produces: `POST /restaurants/me/hub/recover` accepting an uploaded `oplog.jsonl`, owner-only, returning per-op results.

- [ ] **Step 1: Write the failing test**

```javascript
// server/src/controllers/hubRecovery.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, Order, OfflineOpAudit, recoverFromLog, restaurant;

// The payload must carry a real menuItemId. A bare { name, price, quantity } trips
// createManualOrder's open-item guard, which requires flags.openItems, and the whole
// op fails with "No valid items" — see offline.replay.test.js for the working pattern.
let menuItemId;
const line = (id, ref) => JSON.stringify({
  seq: 1, clientOpId: id, opType: 'create_order', ref, deviceId: 'd1',
  clientTs: new Date().toISOString(),
  payload: { orderType: 'counter', items: [{ menuItemId: String(menuItemId), name: 'Chai', price: 20, quantity: 1 }] },
});

function res() {
  return { _code: 200, body: null, status(c) { this._code = c; return this; }, json(b) { this.body = b; return this; } };
}
const req = (text) => ({
  user: { restaurantId: String(restaurant._id), id: String(restaurant._id), role: 'owner' },
  file: text === undefined ? undefined : { buffer: Buffer.from(text) },
  app: { get: () => undefined },
});

describe('hubRecovery', () => {
  before(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    ({ default: Restaurant } = await import('../models/Restaurant.js'));
    ({ default: Order } = await import('../models/Order.js'));
    ({ default: OfflineOpAudit } = await import('../models/OfflineOpAudit.js'));
    ({ recoverFromLog } = await import('./hubRecovery.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer?.stop(); });

  beforeEach(async () => {
    await Restaurant.deleteMany({}); await Order.deleteMany({}); await OfflineOpAudit.deleteMany({});
    restaurant = await Restaurant.create({
      name: 'Recovery Test', slug: 'rec-' + Date.now(), orderType: 'delivery',
      owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      flags: { offlineHub: true },
    });
    const { default: MenuItem } = await import('../models/MenuItem.js');
    await MenuItem.deleteMany({});
    menuItemId = (await MenuItem.create({
      restaurantId: restaurant._id, name: 'Chai', category: 'Beverages', price: 20, isAvailable: true,
    }))._id;
  });

  test('a valid log replays and creates the orders', async () => {
    const r = res();
    await recoverFromLog(req(line('c1', 'A-1') + '\n' + line('c2', 'A-2') + '\n'), r, () => {});
    assert.equal(r._code, 200);
    assert.equal(r.body.recovered, 2);
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 2);
  });

  test('uploading the same file twice cannot double the takings', async () => {
    const text = line('c1', 'A-1') + '\n';
    await recoverFromLog(req(text), res(), () => {});
    const r2 = res();
    await recoverFromLog(req(text), r2, () => {});
    assert.equal(r2.body.recovered, 0);
    assert.equal(r2.body.alreadyPresent, 1);
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 1);
  });

  test('a torn line is counted and skipped, the intact ones still replay', async () => {
    const r = res();
    await recoverFromLog(req(line('c1', 'A-1') + '\n{"clientOpId":"tr\n' + line('c2', 'A-2') + '\n'), r, () => {});
    assert.equal(r.body.recovered, 2);
    assert.equal(r.body.unreadable, 1);
  });

  test('drain markers carry no opType and are skipped without counting as unreadable', async () => {
    const marker = JSON.stringify({ clientOpId: 'c1', seq: 1, drainedAt: new Date().toISOString() });
    const r = res();
    await recoverFromLog(req(line('c1', 'A-1') + '\n' + marker + '\n'), r, () => {});
    assert.equal(r.body.recovered, 1);
    assert.equal(r.body.unreadable, 0);
  });

  test('no file is a 400 with the standard error shape', async () => {
    const r = res();
    await recoverFromLog(req(undefined), r, () => {});
    assert.equal(r._code, 400);
    assert.ok(r.body.error);
  });

  test('the flag being off refuses the upload and writes nothing', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.offlineHub': false } });
    const r = res();
    await recoverFromLog(req(line('c1', 'A-1') + '\n'), r, () => {});
    assert.equal(r._code, 403);
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 0);
  });

  test('an empty file is accepted and reports nothing recovered', async () => {
    const r = res();
    await recoverFromLog(req(''), r, () => {});
    assert.equal(r._code, 200);
    assert.equal(r.body.recovered, 0);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && node --test src/controllers/hubRecovery.test.js`
Expected: FAIL — cannot find `./hubRecovery.controller.js`

- [ ] **Step 3: Implement it**

```javascript
// server/src/controllers/hubRecovery.controller.js
import Restaurant from '../models/Restaurant.js';
import { replayOpsFor } from './offline.controller.js';
import { hasPlanFeature } from '../config/plans.js';

/**
 * Replay a hub's op-log from an uploaded file.
 *
 * The hub is the SOLE holder of ops punched on its own origin — IndexedDB is
 * per-origin, so the tablets cannot see them once they return to the cloud. If the
 * counter PC dies before it drains, a shift's takings exist in exactly one file. This
 * is the way back: hand `oplog.jsonl` to the dashboard.
 *
 * It goes through `replayOpsFor`, the same path the hub's own drain and the staff
 * replay use, so `OfflineOpAudit`'s unique index applies. Uploading the same file twice
 * cannot double the takings — which matters, because an owner who is not sure whether
 * it worked will try again.
 */
export async function recoverFromLog(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const restaurant = await Restaurant.findById(restaurantId).select('flags plan settings').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (!restaurant.flags?.offlineHub) {
      return res.status(403).json({ error: 'Offline hub is not enabled for this restaurant' });
    }
    if (!restaurant.plan?.isActive || !hasPlanFeature(restaurant, 'offlineMode')) {
      return res.status(403).json({ error: 'Offline mode is not enabled for this restaurant' });
    }
    if (!req.file?.buffer) return res.status(400).json({ error: 'Choose the oplog.jsonl file to upload' });

    const ops = [];
    let unreadable = 0;
    for (const raw of req.file.buffer.toString('utf8').split('\n')) {
      if (!raw.trim()) continue;
      let parsed;
      // A half-written final line is how a power cut ends this file. Count it, so the
      // owner learns something was lost rather than silently recovering less.
      try { parsed = JSON.parse(raw); } catch { unreadable += 1; continue; }
      // A drain marker carries only { clientOpId, seq, drainedAt } — not an op, and not
      // damage either, so skipping it silently is correct.
      if (!parsed?.clientOpId || !parsed?.opType) continue;
      ops.push(parsed);
    }

    const results = await replayOpsFor(req, String(restaurantId), ops);
    res.json({
      recovered: results.filter((r) => r.status === 'applied').length,
      alreadyPresent: results.filter((r) => r.status === 'duplicate').length,
      failed: results.filter((r) => r.status === 'failed' || r.status === 'error').length,
      unreadable,
      results,
    });
  } catch (err) { next(err); }
}
```

`replayOpsFor` must accept an explicit `ops` array as its third argument, defaulting to `req.body?.ops`, so this caller can pass parsed lines rather than fake a body. Make that change in `offline.controller.js` and keep both existing callers working.

- [ ] **Step 4: Mount the route**

In `server/src/routes/restaurant.routes.js`, following the multer pattern already used in `server/src/routes/ops.routes.js`:

```javascript
import multer from 'multer';
import { recoverFromLog } from '../controllers/hubRecovery.controller.js';

// Memory storage, 5 MB. A shift's op-log is tens of KB; a file larger than this is not
// one of ours and is better refused than read into the API process.
const oplogUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
```

```javascript
router.post('/me/hub/recover', requireOwner, requireActivePlan, requirePlanFeature('offlineMode'),
  oplogUpload.single('oplog'), recoverFromLog);
```

- [ ] **Step 5: Run the tests**

Run: `cd server && node --test src/controllers/hubRecovery.test.js src/controllers/hubReplay.test.js src/controllers/offline.replay.test.js`
Expected: PASS. All three callers of `replayOpsFor` must still work — that is the proof the third argument did not break the first two.

- [ ] **Step 6: The dashboard side**

Create `client/src/components/owner/settings/HubRecovery.jsx` — a file input and an upload button, rendered inside the existing Offline settings section beneath `HubSection`, gated on the same `enabled` flag. On success, say in plain words what happened: how many orders were recovered, how many the cloud already had, how many lines were unreadable. **No emoji; inline `<svg>` only.** Include one sentence saying where the file lives — `oplog.jsonl` in the print agent's data directory — so an owner holding a dead PC's drive knows what to look for. Add a test covering a successful upload and a refused one.

- [ ] **Step 7: Run and commit**

Run: `cd client && npx vitest run src/components/owner/settings/__tests__/ && npm run build`

Commit with a message explaining that the hub is the sole holder of ops punched on its own origin, that the file is therefore the only way back from a dead counter PC, that it replays through the same shared path so a second upload cannot double the takings, and that a torn line is counted rather than hidden.

---

## Self-review

**Spec coverage:**

| Spec requirement | Task |
|---|---|
| Op-log, append-only, ordered, retained after drain (§7) | 2 |
| `POST /hub/ops` + `GET /hub/ops?since=N` (§6) | 3 |
| Socket fan-out with the cloud's event names (§6) | 3, 5 |
| Devices post ops to the hub (§4) | 4 |
| The KDS sees every device's orders (§0, §6) | 5 |
| Printing through the hub (§9) | 6 |
| Drain to the shared replay path on reconnect (§10) | 1, 7 |
| Temp→real id mapping announced to screens (§10) | 7 |
| Recovery from the log file (§12) | 8 |

**Deviation from the spec, with its reason:** §10 says the hub drains to `POST /restaurants/:rid/offline/replay`. It cannot — that route requires a staff JWT and the hub has none. Task 1 adds an agent-token-authenticated endpoint that shares the same dispatch code rather than reimplementing it. **Without this the whole plan is undeliverable**, and the spec should be amended.

**Out of scope, deliberately:** anything Plan 3 owns (the Android shell), multi-device conflict resolution beyond op ordering, offline refunds and voids, and the customer scan-to-order PWA.

**Carried in from Plan 2A's final review — these must be handled here, not deferred again:**
- **Hub reads have no role gating.** The cloud requires `requireOrdersTableMap` for the table list; the hub grants any valid session everything. Tolerable while the hub was read-only; **not tolerable now that Task 3 adds writes.** Gate `POST /hub/ops` and `POST /hub/print` on the roles that may punch and print, using the `role` and `permissions` already in the roster.
- **A `role: 'custom'` member has no resolvable permissions on the hub** — the snapshot carries `customRoleId` but not the `CustomRole` preset it points at. Either add the presets to the snapshot or refuse `custom` roles at the hub's write routes. Do not let a write gate read `permissions: undefined` and fail open.
- **Hub sessions are never re-checked against the snapshot**, so a session survives the roster being deleted on demotion, up to its 12-hour TTL. Now that sessions authorise writes, re-check on each write.

**Type consistency checked:** the op envelope from `offlineOutbox.js` → `postOpToHub` (T4) → `validateOp`/`opLog.append` (T2, T3) → `opToOrder`/`mergeOps` (T3, T5) → `drainOpLog` (T7) → `replayOpsFor` (T1) → `OfflineOpAudit`. One shape, end to end, never reshaped.

**Placeholder scan: clean.** Task 8 originally described its tests in prose rather than carrying them, which is the exact placeholder this discipline forbids — an implementer would have invented the contract. It was rewritten with real code before dispatch, after reading the repo's existing upload pattern (`multer` with memory storage and a size limit, as `server/src/routes/ops.routes.js` uses).
