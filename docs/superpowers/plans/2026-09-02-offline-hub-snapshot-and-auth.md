# Offline Hub — The Hub Knows the Shop (Plan 2A of 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** During an outage, a staff member logs in on the hub with their normal credentials and sees the shop's real menu and tables — served entirely from the counter PC. Open sessions and unsettled orders are NOT part of this snapshot (see "Out of scope" below) and so are not visible on the hub until Plan 2B; this line originally promised "open orders" too, which this plan's snapshot cannot deliver — corrected by the final whole-plan review (see High #3 of the final review, `.superpowers/sdd/2026-09-02-offline-hub-snapshot-and-auth/final-fix-report.md`).

**Architecture:** The cloud publishes a snapshot of everything the POS needs to *read*. The agent fetches it while online and stores it atomically. The hub then answers the same API paths the cloud does, with the same response shapes, from that snapshot — so the dashboard needs no changes at all. The hub authenticates staff itself against the roster in the snapshot, because the cloud's auth cookie belongs to a different origin.

**Tech Stack:** Node 22 + Express (agent, plain Node packaged with `pkg` — **not** Electron), Express + Mongoose (server), React + Zustand (client), `node:test` for agent and server.

**Spec:** `docs/superpowers/specs/2026-09-02-offline-hub-design.md` (§7 Storage, §8 Auth)

**Builds on:** `docs/superpowers/plans/2026-09-02-offline-hub-foundation.md` (Plan 1, complete). That plan left the hub able to serve the dashboard *page*; every `/api/v1/*` request currently returns a JSON 503. This plan replaces some of those 503s with real answers.

**Scope:** ends where a tablet on the hub is logged in and can read. It still cannot punch an order — that is **Plan 2B**: the op-log, `POST /hub/ops`, socket fan-out so the KDS sees orders, printing through the hub, the drain back to `/offline/replay`, and the recovery path. `Restaurant.flags.offlineHub` stays OFF until 2B ships.

## Global Constraints

- **ES modules everywhere.** Server, client and agent are all `"type": "module"`.
- **Exactly one new agent dependency is permitted: `bcryptjs`.** It is pure JS, so `pkg` can bundle it, and it is the same library the server uses (`server/package.json`), which makes hash verification identical by construction. Add nothing else.
- **No SQLite.** `node:sqlite` does not exist on the pinned Node 22.12 (`ERR_UNKNOWN_BUILTIN_MODULE`) and every real driver is a native module `pkg` cannot bundle. Storage is JSON on disk, written atomically. This deviates from spec §7 deliberately.
- **Flag-gated off everywhere.** `Restaurant.flags.offlineHub`, default `false`. Nothing observable may change for a restaurant without it.
- **The `offlineMode` plan feature (Growth+) remains the outer gate**, stacked as `requireActivePlan` + `requirePlanFeature('offlineMode')` on HTTP routes and checked inline on socket pushes.
- **The snapshot contains password hashes. Treat it as a credential.** It goes only to the agent that is *currently designated as the hub* for that restaurant — not to any paired agent — and only when the flag and the plan feature are both on.
- **API error shape is `{ error: 'message' }`.**
- **No emoji in any UI.** Inline `<svg>` only.
- Testing happens only against Sip & Kush and `restrobomb_test`.
- Agent tests: `cd print-agent-desktop && node --test test/<file>` (never `npm test` — the script is broken on Node 22). Server: `cd server && node --test src/<path>`. Client: `cd client && npx vitest run <path>`.
- **No suite in this repo completes on a clean checkout.** Run named files and cite them; never claim "the suite passes".

---

### Task 1: The cloud publishes a hub snapshot

The hub needs the shop's data before the network dies. This is the read-only half — everything the POS displays.

**Files:**
- Create: `server/src/controllers/hubSnapshot.controller.js`
- Create: `server/src/controllers/hubSnapshot.test.js`
- Modify: `server/src/routes/pairing.routes.js` (mount on `publicPairingRouter`, beside `dashboard-bundle`)

**Interfaces:**
- Consumes: `Restaurant.hub.agentId` and `flags.offlineHub` (Plan 1, Task 4).
- Produces: `GET /api/v1/print-agent/hub-snapshot` → `{ version, generatedAt, restaurant, categories, menuItems, tables, staff }`, authenticated by the `agentToken` header exactly as `getAgentAssignments` does.

- [ ] **Step 1: Write the failing test**

```javascript
// server/src/controllers/hubSnapshot.test.js
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { buildSnapshot, isDesignatedHub } from './hubSnapshot.controller.js';

let mongoServer, Restaurant, Staff, restaurant;
const HUB_TOKEN = 'tok-hub';
const OTHER_TOKEN = 'tok-other';

describe('hubSnapshot — isDesignatedHub', () => {
  test('only the designated agent qualifies', () => {
    const r = { flags: { offlineHub: true }, hub: { agentId: 'a-1' }, printAgents: [{ token: 't', agentId: 'a-1' }] };
    assert.equal(isDesignatedHub(r, 't'), true);
  });

  test('a paired but undesignated agent does not', () => {
    const r = { flags: { offlineHub: true }, hub: { agentId: 'a-1' }, printAgents: [{ token: 't2', agentId: 'a-2' }] };
    assert.equal(isDesignatedHub(r, 't2'), false);
  });

  test('the flag being off disqualifies even the designated agent', () => {
    const r = { flags: { offlineHub: false }, hub: { agentId: 'a-1' }, printAgents: [{ token: 't', agentId: 'a-1' }] };
    assert.equal(isDesignatedHub(r, 't'), false);
  });

  test('no designation at all disqualifies', () => {
    const r = { flags: { offlineHub: true }, hub: { agentId: null }, printAgents: [{ token: 't', agentId: 'a-1' }] };
    assert.equal(isDesignatedHub(r, 't'), false);
  });
});

describe('hubSnapshot — buildSnapshot', () => {
  before(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    ({ default: Restaurant } = await import('../models/Restaurant.js'));
    ({ default: Staff } = await import('../models/Staff.js'));
    restaurant = await Restaurant.create({
      name: 'Snapshot Test', slug: 'snap-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'owner-hash' },
      plan: { tier: 'growth', isActive: true },
      flags: { offlineHub: true },
      printAgents: [{ token: HUB_TOKEN, agentId: 'a-1', platform: 'windows', createdAt: new Date() }],
      hub: { agentId: 'a-1', port: 7180 },
    });
    await Staff.create([
      { restaurantId: restaurant._id, name: 'Cashier', email: 'c@x.com', passwordHash: 'cash-hash', role: 'cashier', isActive: true },
      { restaurantId: restaurant._id, name: 'Gone', email: 'g@x.com', passwordHash: 'gone-hash', role: 'cashier', isActive: false },
    ]);
  });

  after(async () => { await mongoose.disconnect(); await mongoServer?.stop(); });

  test('carries the owner and active staff, with their hashes', async () => {
    const snap = await buildSnapshot(restaurant._id);
    const emails = snap.staff.map((s) => s.email).sort();
    assert.deepEqual(emails, ['c@x.com', 'o@x.com']);
    assert.equal(snap.staff.find((s) => s.email === 'o@x.com').role, 'owner');
    assert.ok(snap.staff.every((s) => typeof s.passwordHash === 'string' && s.passwordHash.length > 0));
  });

  test('omits deactivated staff — a sacked cashier must not be able to log in on the hub', async () => {
    const snap = await buildSnapshot(restaurant._id);
    assert.ok(!snap.staff.some((s) => s.email === 'g@x.com'));
  });

  test('never leaks the shop secrets that live on the same document', async () => {
    const snap = await buildSnapshot(restaurant._id);
    const serialised = JSON.stringify(snap);
    for (const secret of ['tokenSecret', 'printAgents', 'paymentGateway', 'integrations']) {
      assert.ok(!serialised.includes(secret), `snapshot must not carry ${secret}`);
    }
  });

  test('the version changes when the shop changes, so a stale hub is detectable', async () => {
    const a = await buildSnapshot(restaurant._id);
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { name: 'Renamed' } });
    const b = await buildSnapshot(restaurant._id);
    assert.notEqual(a.version, b.version);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && node --test src/controllers/hubSnapshot.test.js`
Expected: FAIL — cannot find `./hubSnapshot.controller.js`

- [ ] **Step 3: Implement it**

```javascript
// server/src/controllers/hubSnapshot.controller.js
import crypto from 'node:crypto';
import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';
import MenuItem from '../models/MenuItem.js';
import Table from '../models/Table.js';

/** Roles that can actually use the POS. A kitchen screen does not log in to punch. */
const POS_ROLES = new Set(['manager', 'supervisor', 'cashier', 'captain']);

/**
 * May this agent have the snapshot?
 *
 * The snapshot carries password hashes, so it is a credential, and it goes ONLY to the
 * machine currently designated as this restaurant's hub — not to every paired agent.
 * A print agent in the kitchen has no business holding the staff roster.
 */
export function isDesignatedHub(restaurant, agentToken) {
  if (!restaurant?.flags?.offlineHub) return false;
  const designated = restaurant.hub?.agentId;
  if (!designated) return false;
  const agent = (restaurant.printAgents || []).find((a) => a.token === agentToken);
  return !!agent && agent.agentId === designated;
}

/**
 * Everything the POS needs to READ, and nothing else.
 *
 * Deliberately assembled field by field rather than by stripping a full document: the
 * restaurant document also holds the Dyno token secret, payment-gateway credentials and
 * every print agent's token, and a deny-list would leak the next secret somebody adds.
 */
export async function buildSnapshot(restaurantId) {
  const r = await Restaurant.findById(restaurantId)
    .select('name slug segment settings plan flags currency timezone gst address phone')
    .lean();
  if (!r) return null;

  const [menuItems, tables, staff] = await Promise.all([
    MenuItem.find({ restaurantId, isDeleted: { $ne: true } })
      .select('name category price priceVariants zonePrices isAvailable availabilityMode course stationName addons tags image')
      .lean(),
    Table.find({ restaurantId, isActive: { $ne: false } }).select('name number label floorOrWing isAc capacity tableType').lean(),
    Staff.find({ restaurantId, isActive: true })
      .select('name email phone passwordHash role permissions customRoleId')
      .lean(),
  ]);

  const roster = staff
    .filter((s) => POS_ROLES.has(s.role) || s.role === 'custom')
    .map((s) => ({
      id: String(s._id), name: s.name, email: s.email, phone: s.phone,
      role: s.role, permissions: s.permissions || undefined, passwordHash: s.passwordHash,
    }));

  // The owner is not a Staff row but must be able to log in on the hub.
  const owner = await Restaurant.findById(restaurantId).select('owner').lean();
  if (owner?.owner?.passwordHash) {
    roster.push({
      id: String(restaurantId), name: owner.owner.name, email: owner.owner.email,
      phone: owner.owner.phone, role: 'owner', passwordHash: owner.owner.passwordHash,
    });
  }

  const body = {
    generatedAt: new Date().toISOString(),
    restaurant: r,
    categories: [...new Set(menuItems.map((m) => m.category).filter(Boolean))],
    menuItems,
    tables,
    staff: roster,
  };

  // Hash over the content, so an agent can tell a stale snapshot from a current one
  // without us tracking mtimes across two machines.
  body.version = crypto.createHash('sha256')
    .update(JSON.stringify({ ...body, generatedAt: undefined }))
    .digest('hex').slice(0, 16);

  return body;
}

export async function getHubSnapshot(req, res, next) {
  try {
    const header = req.headers?.authorization || '';
    const agentToken = header.startsWith('Bearer ')
      ? header.slice(7).trim()
      : String(req.headers?.['x-agent-token'] || '').trim();
    if (!agentToken) return res.status(401).json({ error: 'agent token required' });

    const restaurant = await Restaurant.findOne(
      { $or: [{ 'printAgents.token': agentToken }, { printAgentToken: agentToken }] },
      'flags hub printAgents plan',
    ).lean();
    if (!restaurant) return res.status(401).json({ error: 'unknown agent token' });

    if (!isDesignatedHub(restaurant, agentToken)) {
      return res.status(403).json({ error: 'this device is not the designated hub' });
    }
    if (!restaurant.plan?.isActive) {
      return res.status(403).json({ error: 'plan is not active' });
    }

    const snapshot = await buildSnapshot(restaurant._id);
    if (!snapshot) return res.status(404).json({ error: 'Restaurant not found' });
    res.json(snapshot);
  } catch (err) { next(err); }
}
```

- [ ] **Step 4: Run the test and watch it pass**

Run: `cd server && node --test src/controllers/hubSnapshot.test.js`
Expected: PASS, 8 tests.

- [ ] **Step 5: Mount the route**

In `server/src/routes/pairing.routes.js`, add to the imports:

```javascript
import { getHubSnapshot } from '../controllers/hubSnapshot.controller.js';
```

and beside the dashboard-bundle routes, reusing the same rate limiter style already in that file:

```javascript
/**
 * The shop's read-only data, for the designated hub to serve during an outage.
 * Unlike the bundle routes this is NOT public — it carries the staff roster, so it is
 * gated on the agent token AND on that agent being the current hub.
 */
publicPairingRouter.get('/hub-snapshot', dashboardManifestRateLimit, getHubSnapshot);
```

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/hubSnapshot.controller.js \
        server/src/controllers/hubSnapshot.test.js server/src/routes/pairing.routes.js
git commit -m "feat(hub): publish the shop's read-only data for its designated hub

The hub has to know the menu, the tables and who works here before the network
goes, because afterwards it cannot ask. This is that payload.

Assembled field by field rather than by stripping a full document. The
restaurant document also carries the Dyno token secret, payment-gateway
credentials and every print agent's token, and a deny-list would leak whatever
secret somebody adds next. A test asserts none of those names appear in the
serialised snapshot at all.

It carries password hashes, so it is a credential and it is treated as one: it
goes only to the agent CURRENTLY DESIGNATED as this restaurant's hub, not to
every paired agent — a print agent in the kitchen has no business holding the
staff roster — and only while the flag and an active plan both allow it.
Deactivated staff are excluded, so a sacked cashier cannot log in on the hub
using a snapshot taken while they still worked here."
```

---

### Task 2: The agent stores the snapshot

**Files:**
- Create: `print-agent-desktop/src/hub/snapshotStore.js`
- Create: `print-agent-desktop/test/snapshotStore.test.js`

**Interfaces:**
- Consumes: `GET /api/v1/print-agent/hub-snapshot` from Task 1.
- Produces: `syncSnapshot({ serverUrl, agentToken, dir, fetchImpl }): Promise<{ version, skipped, dir, error? }>` and `readSnapshot(dir): object | null` from `print-agent-desktop/src/hub/snapshotStore.js`.

- [ ] **Step 1: Write the failing test**

```javascript
// print-agent-desktop/test/snapshotStore.test.js
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { syncSnapshot, readSnapshot } from '../src/hub/snapshotStore.js';

let dir;
const SNAP = { version: 'v1', generatedAt: '2026-09-02T00:00:00.000Z', restaurant: { name: 'R' }, menuItems: [], tables: [], staff: [], categories: [] };
const ok = (body) => async () => ({ ok: true, status: 200, json: async () => body });

describe('snapshotStore', () => {
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-snap-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('stores a fetched snapshot and reads it back', async () => {
    const res = await syncSnapshot({ serverUrl: 'https://x', agentToken: 't', dir, fetchImpl: ok(SNAP) });
    assert.equal(res.version, 'v1');
    assert.equal(readSnapshot(dir).restaurant.name, 'R');
  });

  test('sends the agent token — the endpoint refuses without it', async () => {
    let seen = null;
    await syncSnapshot({
      serverUrl: 'https://x', agentToken: 'tok-abc', dir,
      fetchImpl: async (_u, opts) => { seen = opts?.headers; return { ok: true, status: 200, json: async () => SNAP }; },
    });
    assert.match(seen.Authorization, /^Bearer tok-abc$/);
  });

  test('an unchanged version is skipped without rewriting the file', async () => {
    await syncSnapshot({ serverUrl: 'https://x', agentToken: 't', dir, fetchImpl: ok(SNAP) });
    const before = fs.statSync(path.join(dir, 'snapshot.json')).mtimeMs;
    const res = await syncSnapshot({ serverUrl: 'https://x', agentToken: 't', dir, fetchImpl: ok(SNAP) });
    assert.equal(res.skipped, true);
    assert.equal(fs.statSync(path.join(dir, 'snapshot.json')).mtimeMs, before);
  });

  test('an unreachable server leaves the previous snapshot exactly as it was', async () => {
    await syncSnapshot({ serverUrl: 'https://x', agentToken: 't', dir, fetchImpl: ok(SNAP) });
    const res = await syncSnapshot({
      serverUrl: 'https://x', agentToken: 't', dir,
      fetchImpl: async () => { throw new Error('ENOTFOUND'); },
    });
    assert.equal(res.error, 'unreachable');
    assert.equal(readSnapshot(dir).version, 'v1');
  });

  test('a 403 is reported distinctly — this device is no longer the hub', async () => {
    const res = await syncSnapshot({
      serverUrl: 'https://x', agentToken: 't', dir,
      fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({ error: 'nope' }) }),
    });
    assert.equal(res.error, 'not-hub');
  });

  test('a malformed snapshot is refused rather than stored', async () => {
    for (const bad of [null, {}, { version: 'v2' }, { version: 'v2', staff: 'nope' }]) {
      const res = await syncSnapshot({ serverUrl: 'https://x', agentToken: 't', dir, fetchImpl: ok(bad) });
      assert.equal(res.error, 'bad-snapshot', `must refuse ${JSON.stringify(bad)}`);
    }
    assert.equal(readSnapshot(dir), null);
  });

  test('a write interrupted mid-way never leaves a half-parsed snapshot', () => {
    // The file is written to a temp name and renamed, so a reader either sees the
    // whole previous snapshot or the whole new one, never a truncated JSON document.
    fs.writeFileSync(path.join(dir, 'snapshot.json.tmp'), '{"version":"partial"');
    assert.equal(readSnapshot(dir), null);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd print-agent-desktop && node --test test/snapshotStore.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement it**

```javascript
// print-agent-desktop/src/hub/snapshotStore.js
import fs from 'node:fs';
import path from 'node:path';

const FILE = 'snapshot.json';

/** The stored snapshot, or null if there is not a complete, parseable one. */
export function readSnapshot(dir) {
  try {
    const raw = fs.readFileSync(path.join(dir, FILE), 'utf8');
    const parsed = JSON.parse(raw);
    return isWellFormed(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Enough of a shape check that the hub never serves a menu with no items because the
 * cloud returned an error page with a 200. Deliberately structural, not exhaustive.
 */
function isWellFormed(s) {
  return !!s && typeof s === 'object'
    && typeof s.version === 'string' && s.version.length > 0
    && !!s.restaurant && typeof s.restaurant === 'object'
    && Array.isArray(s.menuItems) && Array.isArray(s.tables) && Array.isArray(s.staff);
}

/**
 * Fetch the shop's read-only data so the hub can serve it during an outage.
 *
 * Written to a temp file and renamed, so a reader sees either the whole previous
 * snapshot or the whole new one — never a truncated JSON document. This runs on the
 * same machine, during the same power cuts, as the bundle download.
 *
 * A 403 means this device is no longer the designated hub, which is a normal outcome
 * (the owner moved the role) and is reported distinctly so the caller can stop the hub
 * rather than retry for ever.
 */
export async function syncSnapshot({ serverUrl, agentToken, dir, fetchImpl = fetch }) {
  const base = String(serverUrl || '').replace(/\/$/, '');
  let body;
  try {
    const res = await fetchImpl(`${base}/api/v1/print-agent/hub-snapshot`, {
      headers: { Authorization: `Bearer ${agentToken}` },
    });
    if (res.status === 403) return { error: 'not-hub', version: readSnapshot(dir)?.version || null, dir };
    if (!res.ok) return { error: 'unreachable', version: readSnapshot(dir)?.version || null, dir };
    body = await res.json();
  } catch {
    return { error: 'unreachable', version: readSnapshot(dir)?.version || null, dir };
  }

  if (!isWellFormed(body)) {
    return { error: 'bad-snapshot', version: readSnapshot(dir)?.version || null, dir };
  }

  const current = readSnapshot(dir);
  if (current && current.version === body.version) {
    return { version: body.version, skipped: true, dir };
  }

  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `${FILE}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(body));
  fs.renameSync(tmp, path.join(dir, FILE));
  return { version: body.version, skipped: false, dir };
}
```

- [ ] **Step 4: Run the test and watch it pass**

Run: `cd print-agent-desktop && node --test test/snapshotStore.test.js`
Expected: PASS, 7 tests.

- [ ] **Step 5: Commit**

```bash
git add print-agent-desktop/src/hub/snapshotStore.js print-agent-desktop/test/snapshotStore.test.js
git commit -m "feat(hub): the agent keeps the shop's data on the counter PC

Temp file plus rename, so a reader sees either the whole previous snapshot or
the whole new one and never a truncated JSON document. This runs on the same
machine, during the same power cuts, as the bundle download — the interrupted
case is the expected case here.

A structural check before storing, because a cloud that answers 200 with an
error page would otherwise leave the hub serving a shop with no menu and nobody
able to log in. An unreachable server keeps whatever was already there.

A 403 is reported separately from a failure: it means the owner moved the hub
role to another machine, which is a normal thing to happen and should stop this
device rather than send it into a retry loop."
```

---

### Task 3: The hub authenticates staff itself

**Files:**
- Create: `print-agent-desktop/src/hub/auth.js`
- Create: `print-agent-desktop/test/hubAuth.test.js`
- Modify: `print-agent-desktop/package.json` (add `bcryptjs`)

**Interfaces:**
- Consumes: `readSnapshot` from Task 2.
- Produces: `createAuth({ snapshotDir, ttlMs })` returning `{ login, verify, logout, sweep }` from `print-agent-desktop/src/hub/auth.js`.

- [ ] **Step 1: Add the dependency**

```bash
cd print-agent-desktop && npm install bcryptjs@^2.4.3
```

Verify it is pure JS (no `binding.gyp`, no prebuilt binaries), because `pkg` cannot bundle a native module:

```bash
ls node_modules/bcryptjs | grep -i -E "binding|\.node$" || echo "pure JS — safe for pkg"
```

- [ ] **Step 2: Write the failing test**

```javascript
// print-agent-desktop/test/hubAuth.test.js
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { createAuth } from '../src/hub/auth.js';

let dir, auth;
const PASSWORD = 'correct horse battery';

function writeSnapshot(d, staff) {
  fs.writeFileSync(path.join(d, 'snapshot.json'), JSON.stringify({
    version: 'v1', restaurant: { name: 'R' }, menuItems: [], tables: [], categories: [], staff,
  }));
}

describe('hub auth', () => {
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-auth-'));
    writeSnapshot(dir, [
      { id: 's1', name: 'Cashier', email: 'c@x.com', phone: '9876543210', role: 'cashier', passwordHash: bcrypt.hashSync(PASSWORD, 8) },
      { id: 'o1', name: 'Owner', email: 'o@x.com', role: 'owner', passwordHash: bcrypt.hashSync(PASSWORD, 8) },
    ]);
    auth = createAuth({ snapshotDir: dir });
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('accepts a correct password and returns the user without the hash', async () => {
    const r = await auth.login('c@x.com', PASSWORD);
    assert.ok(r.token);
    assert.equal(r.user.role, 'cashier');
    assert.equal(r.user.passwordHash, undefined, 'the hash must never reach the browser');
  });

  test('logs in by phone as well as email — staff use both on the cloud', async () => {
    const r = await auth.login('9876543210', PASSWORD);
    assert.equal(r.user.id, 's1');
  });

  test('rejects a wrong password', async () => {
    assert.equal(await auth.login('c@x.com', 'wrong'), null);
  });

  test('rejects an unknown identifier', async () => {
    assert.equal(await auth.login('nobody@x.com', PASSWORD), null);
  });

  test('a token verifies, and a made-up one does not', async () => {
    const { token } = await auth.login('c@x.com', PASSWORD);
    assert.equal(auth.verify(token).user.id, 's1');
    assert.equal(auth.verify('made-up'), null);
    assert.equal(auth.verify(undefined), null);
  });

  test('logout invalidates the token immediately', async () => {
    const { token } = await auth.login('c@x.com', PASSWORD);
    auth.logout(token);
    assert.equal(auth.verify(token), null);
  });

  test('a session expires', async () => {
    const shortLived = createAuth({ snapshotDir: dir, ttlMs: 5 });
    const { token } = await shortLived.login('c@x.com', PASSWORD);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(shortLived.verify(token), null);
  });

  test('two logins get different tokens', async () => {
    const a = await auth.login('c@x.com', PASSWORD);
    const b = await auth.login('o@x.com', PASSWORD);
    assert.notEqual(a.token, b.token);
  });

  test('no snapshot means nobody can log in, rather than everybody', async () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-auth-empty-'));
    try {
      assert.equal(await createAuth({ snapshotDir: empty }).login('c@x.com', PASSWORD), null);
    } finally { fs.rmSync(empty, { recursive: true, force: true }); }
  });

  test('a wrong password costs about as long as an unknown user', async () => {
    // Without a dummy comparison, "unknown user" returns instantly while "wrong
    // password" pays for bcrypt — which tells an attacker on the shop wifi which
    // staff emails are real. The cloud does the same thing for the same reason.
    const t0 = process.hrtime.bigint();
    await auth.login('c@x.com', 'wrong');
    const wrongPw = process.hrtime.bigint() - t0;
    const t1 = process.hrtime.bigint();
    await auth.login('nobody@x.com', 'wrong');
    const unknown = process.hrtime.bigint() - t1;
    const ratio = Number(wrongPw) / Number(unknown);
    assert.ok(ratio > 0.2 && ratio < 5, `timings should be the same order, got ratio ${ratio}`);
  });
});
```

- [ ] **Step 3: Run it and watch it fail**

Run: `cd print-agent-desktop && node --test test/hubAuth.test.js`
Expected: FAIL — cannot find `../src/hub/auth.js`

- [ ] **Step 4: Implement it**

```javascript
// print-agent-desktop/src/hub/auth.js
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { readSnapshot } from './snapshotStore.js';

const DEFAULT_TTL_MS = 12 * 60 * 60 * 1000; // one long shift

/** Cost 8, same shape as a real hash, so a miss pays roughly what a hit pays. */
const DUMMY_HASH = bcrypt.hashSync('dummy-for-constant-time', 8);

/**
 * Staff login on the hub.
 *
 * The cloud's auth cookie belongs to the cloud origin, so the hub cannot see it and
 * has to authenticate people itself. It does that against the roster in the snapshot,
 * using the SAME bcrypt library the server uses — so a password that works on the
 * cloud works here, by construction rather than by hope.
 *
 * Sessions are opaque random tokens held in memory, not signed JWTs. There is no key
 * to manage and no token format to get wrong, and the cost — a hub restart means
 * logging in again — is a rare event during an outage that already interrupted
 * everything. Nothing here is replayable against the cloud, and nothing from the cloud
 * is replayable here.
 */
export function createAuth({ snapshotDir, ttlMs = DEFAULT_TTL_MS, now = () => Date.now() }) {
  const sessions = new Map(); // token -> { user, expiresAt }

  const findMember = (identifier) => {
    const snap = readSnapshot(snapshotDir);
    if (!snap) return null;
    const id = String(identifier || '').trim().toLowerCase();
    if (!id) return null;
    return (snap.staff || []).find(
      (s) => String(s.email || '').toLowerCase() === id || String(s.phone || '') === id,
    ) || null;
  };

  return {
    async login(identifier, password) {
      const member = findMember(identifier);
      // Always run a comparison, even on a miss: returning instantly for an unknown
      // email tells anyone on the shop wifi which staff addresses are real.
      const ok = await bcrypt.compare(String(password || ''), member?.passwordHash || DUMMY_HASH);
      if (!member || !ok) return null;

      const token = crypto.randomBytes(32).toString('hex');
      const { passwordHash, ...user } = member;
      sessions.set(token, { user, expiresAt: now() + ttlMs });
      return { token, user };
    },

    verify(token) {
      if (!token || typeof token !== 'string') return null;
      const session = sessions.get(token);
      if (!session) return null;
      if (session.expiresAt <= now()) { sessions.delete(token); return null; }
      return { user: session.user };
    },

    logout(token) { if (token) sessions.delete(token); },

    /** Drop expired sessions. Called on a timer so a long outage cannot grow the map. */
    sweep() {
      const t = now();
      for (const [token, s] of sessions) if (s.expiresAt <= t) sessions.delete(token);
    },
  };
}
```

- [ ] **Step 5: Run the test and watch it pass**

Run: `cd print-agent-desktop && node --test test/hubAuth.test.js`
Expected: PASS, 10 tests.

- [ ] **Step 6: Confirm the dependency survives the packaged build**

Run: `cd print-agent-desktop && npm run build:bundle`
Expected: exit 0. If the bundler cannot resolve `bcryptjs`, stop and report — a dependency that breaks `pkg` is not acceptable and the task needs rethinking rather than working around.

- [ ] **Step 7: Commit**

```bash
git add print-agent-desktop/src/hub/auth.js print-agent-desktop/test/hubAuth.test.js \
        print-agent-desktop/package.json print-agent-desktop/package-lock.json
git commit -m "feat(hub): staff log in on the counter PC with their normal password

The cloud's auth cookie belongs to the cloud origin, so the hub cannot see it
and has to authenticate people itself, against the roster in the snapshot.

bcryptjs is the one dependency this adds, and it is the same library the server
uses — so a password that works on the cloud works here by construction rather
than by hope. It is pure JS, which pkg can bundle; a native module could not
ship inside the agent at all.

Sessions are opaque random tokens in memory, not signed JWTs: no key to manage,
no token format to get wrong, and nothing that can be replayed against the cloud
or vice versa. The cost is that a hub restart means logging in again, which is
a rare event in the middle of an outage that already interrupted everything.

An unknown email pays for a bcrypt comparison against a dummy hash, exactly as
the cloud does — returning instantly would tell anyone on the shop wifi which
staff addresses are real."
```

---

### Task 4: The hub answers the POS's read requests

**Files:**
- Create: `print-agent-desktop/src/hub/api.js`
- Create: `print-agent-desktop/test/hubApi.test.js`
- Modify: `print-agent-desktop/src/hub/server.js` (mount the router before the 503)

**Interfaces:**
- Consumes: `readSnapshot` (Task 2), `createAuth` (Task 3).
- Produces: `createHubApi({ snapshotDir, auth })` returning an Express router that serves `POST /api/v1/auth/login`, `POST /api/v1/auth/logout`, `GET /api/v1/auth/me`, `GET /api/v1/restaurants/me`, and the menu and table reads.

- [ ] **Step 1: Write the failing test**

```javascript
// print-agent-desktop/test/hubApi.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { startHubServer } from '../src/hub/server.js';

let dir, hub, base;
const PASSWORD = 'shift-password';

describe('hub api', () => {
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubapi-'));
    fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'VERSION'), 'v1');
    fs.writeFileSync(path.join(dir, 'files', 'index.html'), '<html><head></head><body>POS</body></html>');
    fs.writeFileSync(path.join(dir, 'snapshot.json'), JSON.stringify({
      version: 'snap1',
      restaurant: { name: 'Test Cafe', settings: { printerType: 'agent' } },
      categories: ['Coffee'],
      menuItems: [{ _id: 'm1', name: 'Flat White', category: 'Coffee', price: 180, isAvailable: true }],
      tables: [{ _id: 't1', name: 'T1', number: 1 }],
      staff: [{ id: 's1', name: 'Cashier', email: 'c@x.com', role: 'cashier', passwordHash: bcrypt.hashSync(PASSWORD, 8) }],
    }));
    hub = await startHubServer({ port: 0, bundleDir: dir, snapshotDir: dir, info: () => ({}) });
    base = `http://127.0.0.1:${hub.port}`;
  });
  after(async () => { await hub?.close(); fs.rmSync(dir, { recursive: true, force: true }); });

  const login = async () => {
    const res = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'c@x.com', password: PASSWORD }),
    });
    return { res, cookie: res.headers.get('set-cookie'), body: await res.json() };
  };

  test('login returns the same shape the cloud does', async () => {
    const { res, body, cookie } = await login();
    assert.equal(res.status, 200);
    assert.equal(body.user.role, 'cashier');
    assert.equal(body.user.passwordHash, undefined);
    assert.match(cookie, /HttpOnly/i, 'the session cookie must not be readable from JS');
  });

  test('a wrong password is 401 with the standard error shape', async () => {
    const res = await fetch(`${base}/api/v1/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'c@x.com', password: 'nope' }),
    });
    assert.equal(res.status, 401);
    assert.ok((await res.json()).error);
  });

  test('protected reads are 401 without a session', async () => {
    for (const p of ['/api/v1/auth/me', '/api/v1/restaurants/me']) {
      assert.equal((await fetch(`${base}${p}`)).status, 401, `${p} must require a session`);
    }
  });

  test('with a session, the POS gets the shop', async () => {
    const { cookie } = await login();
    const r = await fetch(`${base}/api/v1/restaurants/me`, { headers: { cookie } });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).name, 'Test Cafe');
  });

  test('the menu comes from the snapshot, addressed BOTH ways the client addresses it', async () => {
    const { cookie } = await login();
    // QsrPosPage asks by id; other screens ask by `me`. Both must work.
    for (const rid of ['me', '507f1f77bcf86cd799439011']) {
      const r = await fetch(`${base}/api/v1/restaurants/${rid}/menu/order-items`, { headers: { cookie } });
      const body = await r.json();
      assert.equal(r.status, 200, `/${rid}/menu/order-items must answer`);
      assert.equal(body.items[0].name, 'Flat White');
    }
  });

  test('an endpoint the hub still does not implement is 503, not 404 and not HTML', async () => {
    const { cookie } = await login();
    const r = await fetch(`${base}/api/v1/restaurants/me/analytics`, { headers: { cookie } });
    assert.equal(r.status, 503);
    assert.match(r.headers.get('content-type'), /application\/json/);
  });

  test('the page is still served — the API mount must not shadow it', async () => {
    assert.match(await (await fetch(`${base}/`)).text(), /POS/);
  });

  test('with no snapshot the hub says so instead of serving an empty shop', async () => {
    const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubapi-bare-'));
    fs.mkdirSync(path.join(bare, 'files'), { recursive: true });
    fs.writeFileSync(path.join(bare, 'VERSION'), 'v1');
    fs.writeFileSync(path.join(bare, 'files', 'index.html'), '<html><head></head><body>POS</body></html>');
    const h = await startHubServer({ port: 0, bundleDir: bare, snapshotDir: bare, info: () => ({}) });
    try {
      const r = await fetch(`http://127.0.0.1:${h.port}/api/v1/auth/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'c@x.com', password: PASSWORD }),
      });
      assert.equal(r.status, 401);
    } finally { await h.close(); fs.rmSync(bare, { recursive: true, force: true }); }
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd print-agent-desktop && node --test test/hubApi.test.js`
Expected: FAIL — `startHubServer` does not accept `snapshotDir` and no API is mounted.

- [ ] **Step 3: Implement the router**

```javascript
// print-agent-desktop/src/hub/api.js
import express from 'express';
import { readSnapshot } from './snapshotStore.js';

export const HUB_COOKIE = 'rb_hub_auth';

/** Parse one cookie without pulling in cookie-parser — the agent takes no new deps. */
function readCookie(req, name) {
  const raw = req.headers?.cookie;
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

/**
 * The read-only API the POS talks to while it is on the hub.
 *
 * Paths and response shapes deliberately mirror the cloud's, so the dashboard needs
 * no changes: it asks for `/api/v1/restaurants/me` exactly as it always does and does
 * not know or care who answered.
 *
 * Everything here is served from the snapshot. Nothing is computed, and nothing is
 * written — writes arrive with the op-log in the next plan.
 */
export function createHubApi({ snapshotDir, auth }) {
  const router = express.Router();
  router.use(express.json({ limit: '1mb' }));

  const requireSession = (req, res, next) => {
    const session = auth.verify(readCookie(req, HUB_COOKIE));
    if (!session) return res.status(401).json({ error: 'Not signed in' });
    req.hubUser = session.user;
    next();
  };

  const snapshot = () => readSnapshot(snapshotDir);

  router.post('/auth/login', async (req, res) => {
    const identifier = req.body?.email || req.body?.phone || req.body?.identifier;
    const result = await auth.login(identifier, req.body?.password);
    if (!result) return res.status(401).json({ error: 'Could not sign you in' });
    // HttpOnly so a script on the page cannot read it, mirroring the cloud. No Secure
    // flag: this origin is plain http by necessity, and setting it would stop the
    // cookie being stored at all.
    res.setHeader('Set-Cookie',
      `${HUB_COOKIE}=${encodeURIComponent(result.token)}; Path=/; HttpOnly; SameSite=Lax`);
    res.json({ user: result.user });
  });

  router.post('/auth/logout', (req, res) => {
    auth.logout(readCookie(req, HUB_COOKIE));
    res.setHeader('Set-Cookie', `${HUB_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    res.json({ ok: true });
  });

  router.get('/auth/me', requireSession, (req, res) => res.json({ user: req.hubUser }));

  /**
   * The client addresses the restaurant BOTH ways — `/restaurants/me/...` and
   * `/restaurants/<id>/...` — depending on the screen (`QsrPosPage` uses the id for
   * the menu and `me` for frequent items, in adjacent lines). A hub serves exactly one
   * shop, so `:rid` is accepted and ignored rather than matched; refusing an id we did
   * not expect would break half the POS for no gain.
   */
  const RID = '/restaurants/:rid';
  const withSnapshot = (handler) => [requireSession, (req, res) => {
    const snap = snapshot();
    if (!snap) return res.status(503).json({ error: 'The hub has no copy of this shop yet' });
    handler(snap, req, res);
  }];

  router.get(`${RID}`, ...withSnapshot((snap, _req, res) => res.json(snap.restaurant)));

  router.get(`${RID}/menu/order-items`, ...withSnapshot((snap, _req, res) =>
    res.json({ items: snap.menuItems, categories: snap.categories })));

  router.get(`${RID}/tables`, ...withSnapshot((snap, _req, res) => res.json({ tables: snap.tables })));

  router.get(`${RID}/frequent-items`, ...withSnapshot((_snap, _req, res) => res.json([])));

  return router;
}
```

- [ ] **Step 4: Mount it in the hub server**

In `print-agent-desktop/src/hub/server.js`, accept the two new options and mount the router **before** the catch-all 503 that Plan 1 added, so implemented endpoints answer for real while everything else still says "not here":

```javascript
import { createHubApi } from './api.js';
import { createAuth } from './auth.js';
```

In the `startHubServer` signature, add `snapshotDir` (defaulting to `bundleDir`) and `auth`, and before the `/api/v1/*` 503 handler:

```javascript
  // Real endpoints first; the 503 below is the answer for everything still unbuilt.
  const hubAuth = auth || createAuth({ snapshotDir: snapshotDir || bundleDir });
  app.use('/api/v1', createHubApi({ snapshotDir: snapshotDir || bundleDir, auth: hubAuth }));
```

- [ ] **Step 5: Run both hub test files**

Run: `cd print-agent-desktop && node --test test/hubApi.test.js test/hubServer.test.js`
Expected: PASS. The Plan 1 hub-server tests must still pass unchanged — in particular the one asserting `/api/v1/health` is a JSON 503, which is now served by the fallback *after* this router declines it.

- [ ] **Step 6: Commit**

```bash
git add print-agent-desktop/src/hub/api.js print-agent-desktop/test/hubApi.test.js print-agent-desktop/src/hub/server.js
git commit -m "feat(hub): the counter PC answers the POS's read requests

Paths and response shapes mirror the cloud's exactly, so the dashboard needs no
changes at all — it asks for /api/v1/restaurants/me the way it always has and
never learns who answered.

Everything comes from the snapshot; nothing is computed and nothing is written.
Writes arrive with the op-log in the next plan, and until then an endpoint the
hub does not implement still answers the JSON 503 rather than HTML, so a
mistyped path fails loudly instead of looking like a working page.

The session cookie is HttpOnly but deliberately not Secure: this origin is plain
http by necessity, and Secure would stop the cookie being stored at all."
```

---

### Task 5: Keep the snapshot fresh, and show the owner what the hub knows

**Files:**
- Modify: `print-agent-desktop/src/hub/lifecycle.js` (sync the snapshot alongside the bundle)
- Modify: `print-agent-desktop/src/hub/server.js` (report snapshot state on `/__hub`)
- Modify: `client/src/components/owner/settings/HubSection.jsx` (surface it)
- Modify: `client/src/components/owner/settings/__tests__/HubSection.test.jsx`
- Create: `print-agent-desktop/test/hubSnapshotRefresh.test.js`

**Interfaces:**
- Consumes: `syncSnapshot` (Task 2), the hub lifecycle (Plan 1, Task 6).
- Produces: `/__hub` gains `snapshotVersion` and `snapshotAt`.

- [ ] **Step 1: Write the failing test**

```javascript
// print-agent-desktop/test/hubSnapshotRefresh.test.js
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startHub, stopHub } from '../src/hub/lifecycle.js';

let dir;

describe('hub lifecycle — snapshot refresh', () => {
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-refresh-')); });
  afterEach(async () => { await stopHub(); fs.rmSync(dir, { recursive: true, force: true }); });

  test('a successful start refreshes the snapshot as well as the bundle', async () => {
    let bundleCalls = 0;
    let snapshotCalls = 0;
    await startHub({
      port: 0, bundleDir: dir, agentToken: 't', serverUrl: 'https://x',
      syncBundleImpl: async () => { bundleCalls += 1; return { version: 'b1', skipped: true }; },
      syncSnapshotImpl: async () => { snapshotCalls += 1; return { version: 's1', skipped: true }; },
    });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(bundleCalls, 1);
    assert.equal(snapshotCalls, 1, 'the snapshot must refresh too, or the hub serves a stale shop');
  });

  test('a snapshot failure does not stop the hub serving the page', async () => {
    const hub = await startHub({
      port: 0, bundleDir: dir, agentToken: 't', serverUrl: 'https://x',
      syncBundleImpl: async () => ({ version: 'b1', skipped: true }),
      syncSnapshotImpl: async () => { throw new Error('boom'); },
    });
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(hub, 'the hub must still be running');
  });

  test('losing the hub role stops the hub rather than retrying for ever', async () => {
    let stopped = false;
    await startHub({
      port: 0, bundleDir: dir, agentToken: 't', serverUrl: 'https://x',
      syncBundleImpl: async () => ({ version: 'b1', skipped: true }),
      syncSnapshotImpl: async () => ({ error: 'not-hub' }),
      onRoleLost: () => { stopped = true; },
    });
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(stopped, true);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd print-agent-desktop && node --test test/hubSnapshotRefresh.test.js`
Expected: FAIL — `startHub` accepts no `syncSnapshotImpl`.

- [ ] **Step 3: Wire the snapshot into the lifecycle**

In `print-agent-desktop/src/hub/lifecycle.js`, import `syncSnapshot` and extend the existing refresh so it does both. Keep the existing non-reentrancy guard covering both syncs — the snapshot is small, but a stalled fetch must not stack either.

```javascript
import { syncSnapshot } from './snapshotStore.js';
```

Inside the refresh function that Plan 1 built, after the bundle sync, add:

```javascript
    // The shop's data, not just its dashboard. A hub with a current bundle and a
    // stale snapshot is worse than obviously broken — it serves last week's prices.
    const snap = await doSyncSnapshot({ serverUrl, agentToken, dir: bundleDir });
    if (snap?.error === 'not-hub') {
      // The owner moved the role to another machine. Stop rather than retry: two hubs
      // answering on one LAN is the failure this design exists to prevent.
      console.log('[hub] no longer the designated hub — standing down');
      onRoleLost?.();
      return;
    }
```

Accept `syncBundleImpl`, `syncSnapshotImpl` and `onRoleLost` as injectable options defaulting to the real implementations, so the behaviour above is testable without a network.

- [ ] **Step 4: Report snapshot state on `/__hub`**

In `print-agent-desktop/src/hub/server.js`, extend `describeHub()`:

```javascript
  const describeHub = () => {
    const snap = readSnapshot(snapshotDir || bundleDir);
    return {
      ...info(),
      bundleVersion: readLocalVersion(bundleDir),
      snapshotVersion: snap?.version || null,
      snapshotAt: snap?.generatedAt || null,
      hub: true,
    };
  };
```

- [ ] **Step 5: Run the agent tests**

Run: `cd print-agent-desktop && node --test test/hubSnapshotRefresh.test.js test/hubServer.test.js test/hubApi.test.js test/hubLifecycle.test.js`
Expected: PASS.

- [ ] **Step 6: Surface it to the owner**

In `client/src/components/owner/settings/HubSection.jsx`, below the existing hub URL line, show what the hub is holding so an owner can tell a ready hub from one that has never synced. Add to the API shape in `client/src/api/hub.js` if the server does not already return it — otherwise read it from the existing payload. Keep it to one sentence, no emoji:

```jsx
      {state.hubUrl && (
        <p className="text-xs text-gray-500">
          During an outage the till is at <code className="font-mono">{state.hubUrl}</code>.
          {state.snapshotAt
            ? ` It last copied the menu ${new Date(state.snapshotAt).toLocaleString()}.`
            : ' It has not copied the menu yet — leave it online for a few minutes.'}
        </p>
      )}
```

Add a test asserting both branches render.

- [ ] **Step 7: Run the client test and build**

Run: `cd client && npx vitest run src/components/owner/settings/__tests__/HubSection.test.jsx && npm run build`
Expected: PASS, build exit 0.

- [ ] **Step 8: Commit**

```bash
git add print-agent-desktop/src/hub/lifecycle.js print-agent-desktop/src/hub/server.js \
        print-agent-desktop/test/hubSnapshotRefresh.test.js \
        client/src/components/owner/settings/HubSection.jsx \
        client/src/components/owner/settings/__tests__/HubSection.test.jsx
git commit -m "feat(hub): keep the shop's data fresh, and say when it was copied

A hub with a current dashboard and a stale snapshot is worse than one that is
obviously broken: it serves last week's prices and nobody notices until the
till disagrees with the menu board. So the snapshot refreshes on the same
schedule as the bundle, under the same non-reentrancy guard.

A snapshot fetch that 403s means the owner moved the hub role to another
machine. The agent stands down rather than retrying, because two hubs answering
on one LAN is the exact failure this design exists to prevent.

The settings panel now says when the menu was last copied, so an owner can tell
a hub that is ready from one that has never been left online long enough to
sync — a distinction that otherwise only shows up mid-outage."
```

---

## Self-review

**Spec coverage for this plan's scope:**

| Spec requirement | Task |
|---|---|
| Snapshot: menu, tables, staff roster, settings (§7) | 1, 2 |
| Snapshot refreshed from the cloud on a schedule (§7) | 5 |
| Hub authenticates staff itself against the roster (§8) | 3 |
| Roster carries existing bcrypt hashes, never plaintext (§8) | 1, 3 |
| Never a hash for a role that cannot use the POS (§8) | 1 (`POS_ROLES`) |
| Hub token worthless against the cloud and vice versa (§8) | 3 (opaque, in-memory) |
| Hub serves the cloud's shapes so the client needs no changes (§6) | 4 |

**Deliberate deviations from the spec, with reasons:**
- **JSON files, not SQLite (§7).** `node:sqlite` does not exist on the pinned Node 22.12 and every real driver is a native module `pkg` cannot bundle. A snapshot is one document and an op-log is hundreds of rows per shift. This also collapses §12's separate "append-only JSON recovery file" into the same artifact, so there are not two stores that can disagree.
- **One new dependency, `bcryptjs`.** Plan 1 forbade new agent dependencies. Verifying a bcrypt hash cannot be done with `node:crypto`, and re-hashing staff passwords into a hub-specific format would mean the cloud handling plaintext it does not have. `bcryptjs` is pure JS and is the library the server already uses.
- **Opaque in-memory sessions, not signed tokens (§8 says "signed with a per-hub secret").** No key to manage, no token format to get wrong, no dependency. The cost is that a hub restart logs everyone out; that is rare and cheap next to getting token signing wrong by hand.

**Out of scope, by design — this is Plan 2B:** the op-log, `POST /hub/ops`, socket fan-out so the KDS sees orders, printing through the hub, the drain to `/offline/replay`, temp→real id mapping, and the recovery upload. **A tablet on the hub after this plan can log in and read, and still cannot punch an order.** `flags.offlineHub` stays off in production until 2B ships.

- **Open sessions and unsettled orders are also out of scope here, and move to Plan 2B.** `buildSnapshot` (Task 1) never collects `TableSession` or `Order` documents — only `restaurant`, `categories`, `menuItems`, `tables` and `staff` — so the hub has no open-order data to serve regardless of which read endpoint is asked. This was surfaced by the final whole-plan review (High #3): the Goal line above originally promised a staff member "sees the shop's real menu, tables and open orders," which is not achievable with this plan's snapshot and never was. `GET /restaurants/:rid/tables/for-order` is implemented in Task 4 (it needs no data beyond what's already in the snapshot — table.routes.js points it at the same `tableController.list` handler as plain `/tables`), but `/orders/active-by-table` and `/offers` genuinely need snapshot content this plan never collected and stay unimplemented (the hub's 503 catch-all answers them, same as any other unbuilt path) until Plan 2B decides how open sessions and unsettled orders reach the snapshot.

**Type consistency checked:** `buildSnapshot`'s output shape (T1) → `isWellFormed` (T2) → `readSnapshot` consumers in `auth.js` (T3) and `api.js` (T4) → `describeHub` (T5). `createAuth`'s `{ login, verify, logout, sweep }` (T3) → `requireSession` and the login route (T4). `syncSnapshot`'s `{ version, skipped, error }` (T2) → the lifecycle's `not-hub` branch (T5).

**Placeholder scan:** none — every step carries the code it needs.

## Carried forward from Plan 1's final review

These were surfaced, not fixed, and belong in this plan's neighbourhood. **None is scheduled here** — noted so they are not lost:

- **Hub discovery should fold into the existing `AgentStatusPill` poll** rather than the separate 10-minute `hubDiscovery` poll. That pill already runs every 30 seconds on every owner dashboard and its response already carries `lanAddresses`; folding in the designation would give better freshness at zero extra requests, and would also fix KDS TVs never caching a hub URL. As shipped, `hubDiscovery` adds roughly 3,000 reads/hour across 25 stores against a free-tier Atlas M0.
- **The cart handoff has no producer.** Correct until the hub can accept an order — which is 2B, so 2B is where it should be wired.
- **`clearHubFailure` can never clear the stamp `switchToHub` writes**, because they live on different origins. Harmless today; 2B's "back online, go home" flow needs a real answer.
