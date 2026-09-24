# Local LAN Print Fallback (Phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When the cloud is unreachable but the local network and the print agent PC are both fine, a tablet's KOT/bill printing keeps working — routed straight to the print agent over the LAN, bypassing the cloud entirely for that one job.

**Architecture:** The print-agent-desktop app gains a small local Express server (bound to the LAN interface, not just localhost) exposing `GET /health` and `POST /print`, authenticated with the same `agentToken` the agent already uses for its cloud socket. The agent reports its own LAN IP + this server's port on every heartbeat (`agent:hello`); the server persists it on the matching `Restaurant.printAgents[]` entry and returns it (along with that agent's own token) from the existing `GET /restaurants/me/print-agent/status` endpoint. The owner dashboard client caches this while online (refreshed every successful health-check ping) and, when the cloud ping starts failing, probes the cached address directly; `printDispatcher.js` gets one more rung in its existing agent → Bluetooth → browser-print fallback chain, tried before Bluetooth.

**Tech Stack:** Node.js, Express (already a dependency in print-agent-desktop via setup-server.js), Socket.IO (agent↔cloud), Mongoose, Zustand (client store), vitest (client tests), node:test (server + agent tests).

**Spec:** `docs/superpowers/specs/2026-08-28-local-lan-print-fallback-design.md`

## Global Constraints

- No port forwarding, no internet-facing exposure — the local server binds to the LAN interface only, never proxied through the internet.
- Reuse the existing long-lived `agentToken` as the local auth secret — do not mint a new short-lived token (spec §6, explicit decision).
- No `PrintJob` document / print-audit-trail entry is created for a locally-printed job (spec §7, explicit decision — matches the existing Bluetooth/browser-print fallback).
- No changes to `print-agent-android` in this phase (spec §3).
- Every new/changed function needs a test that fails against the pre-fix behavior and passes against the fix — this codebase's established rigor (see any recent commit in `server/src/services/orderRollup.js`'s history for the pattern: write the test, `git stash` the fix, confirm the test fails, `git stash pop`, confirm it passes).
- Match the codebase's existing test conventions exactly: print-agent-desktop and server use `node:test` (`node --test <file>`); client uses `vitest` (`npx vitest run <file>`, from `client/`).

---

## File Structure

```
print-agent-desktop/
  src/
    localServer.js          NEW — the local HTTP server (health + print)
    agent.js                 MODIFIED — sendHello() reports localAddress
    main.js                   MODIFIED — starts/stops the local server
  test/
    localServer.test.js     NEW

server/
  src/
    models/Restaurant.js               MODIFIED — printAgents[].localAddress field
    sockets/order.socket.js            MODIFIED — agent:hello persists localAddress
    controllers/restaurant.controller.js  MODIFIED — status endpoint returns it
    controllers/printAgentStatus.test.js  MODIFIED — new assertions
  src/sockets/
    order.socket.localAddress.test.js NEW

client/
  src/
    store/connectionStore.js           MODIFIED — cache + probe local agents
    services/printDispatcher.js        MODIFIED — new fallback rung
    store/__tests__/connectionStore.test.js    NEW
    services/__tests__/printDispatcher.test.js NEW
```

---

### Task 1: Agent's local print server core

**Files:**
- Create: `print-agent-desktop/src/localServer.js`
- Test: `print-agent-desktop/test/localServer.test.js`

**Interfaces:**
- Consumes: `readConfig()` from `./config.js` (returns `{ agentToken, printers, ... }`), `routeAndPrint({ printerKey, escposBytes, type }, overrides)` from `./printerRouter.js` (returns `Promise<{ printerKey, requestedKey, rerouted }>`, throws on no printer configured).
- Produces (used by Task 2): `startLocalServer(overrides?) => Promise<http.Server|null>` (resolves the listening server, or `null` if the port failed to bind — never rejects), `stopLocalServer() => void`, `getLocalIPv4() => string|null`, `getLocalServerPort() => number|null`.

- [ ] **Step 1: Write the failing tests**

Create `print-agent-desktop/test/localServer.test.js`:

```javascript
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import os from 'os';

describe('localServer', () => {
  let tmpDir;
  let localServer;
  const port = 19201; // avoid clashing with the real 19200 default or setup-server's 19100/19101

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-local-server-test-'));
    process.env.RESTROBOMB_AGENT_DIR_OVERRIDE = tmpDir;
    process.env.RESTROBOMB_LOCAL_PRINT_PORT = String(port);
    localServer = await import(`../src/localServer.js?bust=${Date.now()}`);
  });

  after(() => {
    localServer.stopLocalServer();
  });

  beforeEach(() => {
    // Fresh config.json per test: no agentToken, no printers, until a test writes one.
    fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify({ agentToken: '', printers: {} }));
  });

  test('getLocalIPv4 returns a non-internal IPv4 address or null', () => {
    const ip = localServer.getLocalIPv4();
    if (ip !== null) {
      assert.match(ip, /^\d+\.\d+\.\d+\.\d+$/);
    }
  });

  test('getLocalServerPort is null before the server starts', () => {
    assert.equal(localServer.getLocalServerPort(), null);
  });

  test('starts and binds the configured port; getLocalServerPort reflects it', async () => {
    const server = await localServer.startLocalServer();
    assert.ok(server, 'server should have started');
    assert.equal(localServer.getLocalServerPort(), port);
    localServer.stopLocalServer();
    assert.equal(localServer.getLocalServerPort(), null);
  });

  test('GET /health responds 200 without any auth', async () => {
    await localServer.startLocalServer();
    try {
      const res = await fetch(`http://localhost:${port}/health`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.ok, true);
    } finally {
      localServer.stopLocalServer();
    }
  });

  test('POST /print rejects a missing Authorization header with 401', async () => {
    fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify({ agentToken: 'secret-tok', printers: { bill: { transport: 'lan', ip: '10.0.0.5', port: 9100 } } }));
    await localServer.startLocalServer();
    try {
      const res = await fetch(`http://localhost:${port}/print`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ printerKey: 'bill', payload: Buffer.from('x').toString('base64') }),
      });
      assert.equal(res.status, 401);
    } finally {
      localServer.stopLocalServer();
    }
  });

  test('POST /print rejects the wrong token with 401', async () => {
    fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify({ agentToken: 'secret-tok', printers: { bill: { transport: 'lan', ip: '10.0.0.5', port: 9100 } } }));
    await localServer.startLocalServer();
    try {
      const res = await fetch(`http://localhost:${port}/print`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer wrong-tok' },
        body: JSON.stringify({ printerKey: 'bill', payload: Buffer.from('x').toString('base64') }),
      });
      assert.equal(res.status, 401);
    } finally {
      localServer.stopLocalServer();
    }
  });

  test('POST /print with the correct token routes through the injected router', async () => {
    fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify({ agentToken: 'secret-tok', printers: { bill: { transport: 'lan', ip: '10.0.0.5', port: 9100 } } }));
    let routed = null;
    await localServer.startLocalServer({
      route: async ({ printerKey, escposBytes, type }) => {
        routed = { printerKey, length: escposBytes.length, type };
        return { printerKey, requestedKey: printerKey, rerouted: false };
      },
    });
    try {
      const res = await fetch(`http://localhost:${port}/print`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer secret-tok' },
        body: JSON.stringify({ printerKey: 'kot', type: 'kot', payload: Buffer.from('hello').toString('base64') }),
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.ok, true);
      assert.equal(routed.printerKey, 'kot');
      assert.equal(routed.type, 'kot');
      assert.equal(routed.length, 5);
    } finally {
      localServer.stopLocalServer();
    }
  });

  test('POST /print with no payload returns 400', async () => {
    fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify({ agentToken: 'secret-tok', printers: {} }));
    await localServer.startLocalServer();
    try {
      const res = await fetch(`http://localhost:${port}/print`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer secret-tok' },
        body: JSON.stringify({ printerKey: 'bill' }),
      });
      assert.equal(res.status, 400);
    } finally {
      localServer.stopLocalServer();
    }
  });

  test('POST /print surfaces a router error as a 500 with the message', async () => {
    fs.writeFileSync(path.join(tmpDir, 'config.json'), JSON.stringify({ agentToken: 'secret-tok', printers: {} }));
    await localServer.startLocalServer({
      route: async () => { throw new Error('No printer assigned for key "bill"'); },
    });
    try {
      const res = await fetch(`http://localhost:${port}/print`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer secret-tok' },
        body: JSON.stringify({ printerKey: 'bill', payload: Buffer.from('x').toString('base64') }),
      });
      assert.equal(res.status, 500);
      const body = await res.json();
      assert.equal(body.ok, false);
      assert.match(body.error, /No printer assigned/);
    } finally {
      localServer.stopLocalServer();
    }
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd print-agent-desktop && node --test test/localServer.test.js`
Expected: FAIL — `Cannot find module '../src/localServer.js'` (or similar), since the file doesn't exist yet.

- [ ] **Step 3: Write the implementation**

Create `print-agent-desktop/src/localServer.js`:

```javascript
import express from 'express';
import os from 'os';
import { routeAndPrint } from './printerRouter.js';
import { readConfig } from './config.js';
import { getAgentId } from './agentId.js';

const LOCAL_PRINT_PORT = Number(process.env.RESTROBOMB_LOCAL_PRINT_PORT) || 19200;

let server = null;
let boundPort = null;

/**
 * First non-internal IPv4 address on this machine, or null if none — this
 * machine's OWN address, not a scan (see scanLanPrinters() in printers/lan.js
 * for the equivalent subnet-scanning filter this mirrors).
 */
export function getLocalIPv4() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) return iface.address;
    }
  }
  return null;
}

/** The port the local server is actually bound to, or null if not running. */
export function getLocalServerPort() {
  return boundPort;
}

/**
 * Local HTTP server for LAN print fallback (Phase 1 of the local-print-fallback
 * design). Binds to every interface (0.0.0.0), not just localhost — a tablet on
 * the same WiFi reaches it directly when the cloud is unreachable. `/print`
 * requires this agent's own agentToken; `/health` mirrors the cloud's
 * unauthenticated health check.
 *
 * Never rejects: a port already in use (another instance, a stale process) logs
 * and resolves null rather than crashing the whole agent — printing keeps working
 * via the cloud/Bluetooth/browser-print paths exactly as before this feature.
 *
 * @param {{ route?: function }} [overrides] — inject a fake router for tests
 * @returns {Promise<import('http').Server|null>}
 */
export function startLocalServer(overrides = {}) {
  const route = overrides.route ?? routeAndPrint;
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  app.get('/health', (req, res) => {
    res.json({ ok: true, agentId: getAgentId() });
  });

  app.post('/print', async (req, res) => {
    const auth = req.get('authorization') || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
    const config = readConfig();
    if (!config.agentToken || token !== config.agentToken) {
      return res.status(401).json({ error: 'invalid_token' });
    }
    const { printerKey, payload, type } = req.body || {};
    if (!payload) return res.status(400).json({ error: 'payload required' });
    try {
      const escposBytes = Buffer.from(payload, 'base64');
      const result = await route({ printerKey: printerKey || 'bill', escposBytes, type });
      res.json({ ok: true, printerKey: result?.printerKey, rerouted: !!result?.rerouted });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  return new Promise((resolve) => {
    const s = app.listen(LOCAL_PRINT_PORT, '0.0.0.0', () => {
      server = s;
      boundPort = LOCAL_PRINT_PORT;
      console.log(`[local-print] Listening on 0.0.0.0:${LOCAL_PRINT_PORT}`);
      resolve(s);
    });
    s.on('error', (err) => {
      boundPort = null;
      console.error('[local-print] Failed to start local print server:', err.message);
      resolve(null);
    });
  });
}

export function stopLocalServer() {
  if (server) {
    server.close();
    server = null;
    boundPort = null;
  }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd print-agent-desktop && node --test test/localServer.test.js`
Expected: PASS (all 9 tests)

- [ ] **Step 5: Run the full print-agent-desktop suite to confirm no regressions**

Run: `cd print-agent-desktop && npm test`
Expected: PASS (all existing suites plus the new one)

- [ ] **Step 6: Commit**

```bash
git add print-agent-desktop/src/localServer.js print-agent-desktop/test/localServer.test.js
git commit -m "feat(print-agent): local LAN print server (Phase 1 core)"
```

---

### Task 2: Wire the local server into the agent lifecycle + report it on heartbeat

**Files:**
- Modify: `print-agent-desktop/src/agent.js`
- Modify: `print-agent-desktop/src/main.js`
- Test: `print-agent-desktop/test/agent.test.js`

**Interfaces:**
- Consumes: `getLocalIPv4()`, `getLocalServerPort()`, `startLocalServer()`, `stopLocalServer()` from `./localServer.js` (Task 1).
- Produces: `agent:hello` socket payload now optionally includes `localAddress: { ip: string, port: number }` (used by Task 3's server-side handler).

- [ ] **Step 1: Write the failing test**

In `print-agent-desktop/test/agent.test.js`, change the existing top import line from:

```javascript
import { handlePrintJob, startHeartbeat, stopHeartbeat } from '../src/agent.js';
```

to:

```javascript
import { handlePrintJob, startHeartbeat, stopHeartbeat, sendHelloForTest } from '../src/agent.js';
```

Then append this new `describe` block at the very end of the file, after the last `});` that closes `describe('agent — handlePrintJob', ...)`:

```javascript
describe('agent — sendHello reports localAddress', () => {
  test('includes localAddress when the local server has a bound IP + port', () => {
    let emitted = null;
    const socket = { emit: (event, payload) => { if (event === 'agent:hello') emitted = payload; } };
    sendHelloForTest(socket, 'agent-1', { getIp: () => '192.168.1.50', getPort: () => 19200 });
    assert.equal(emitted.agentId, 'agent-1');
    assert.deepEqual(emitted.localAddress, { ip: '192.168.1.50', port: 19200 });
  });

  test('omits localAddress when the local server never bound (no ip or no port)', () => {
    let emitted = null;
    const socket = { emit: (event, payload) => { if (event === 'agent:hello') emitted = payload; } };
    sendHelloForTest(socket, 'agent-1', { getIp: () => null, getPort: () => 19200 });
    assert.equal(emitted.localAddress, undefined);

    emitted = null;
    sendHelloForTest(socket, 'agent-1', { getIp: () => '192.168.1.50', getPort: () => null });
    assert.equal(emitted.localAddress, undefined);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd print-agent-desktop && node --test test/agent.test.js`
Expected: FAIL — `sendHelloForTest` is not exported from `../src/agent.js`.

- [ ] **Step 3: Implement**

In `print-agent-desktop/src/agent.js`, add the import and modify `sendHello` to accept injectable IP/port getters (production call sites use the real ones; the export lets the test drive it without touching the real network interfaces):

```javascript
import { getLocalIPv4, getLocalServerPort } from './localServer.js';
```

Replace the existing `sendHello` function:

```javascript
function sendHello(s, agentId, getters = {}) {
  const getIp = getters.getIp ?? getLocalIPv4;
  const getPort = getters.getPort ?? getLocalServerPort;
  const hello = {
    agentId,
    version: pkg.version,
    printerKeys: Object.keys(readConfigWithPrinters().printers || {}),
  };
  const ip = getIp();
  const port = getPort();
  if (ip && port) hello.localAddress = { ip, port };
  s.emit('agent:hello', hello);
}

/** Test-only entry point for sendHello's localAddress logic (see agent.test.js). */
export function sendHelloForTest(s, agentId, getters) {
  sendHello(s, agentId, getters);
}
```

`startHeartbeat`'s existing `opts.send ?? sendHello` default keeps working unchanged — the heartbeat re-detects the IP on every 30s tick for free, satisfying the spec's "repeats periodically" requirement without a second timer.

In `print-agent-desktop/src/main.js`, add the import and wire start/stop:

```javascript
import { startLocalServer, stopLocalServer } from './localServer.js';
```

Modify `launchAgent`:

```javascript
function launchAgent() {
  console.log('[main] Starting print agent...');
  startLocalServer();
  startAgent();

  startTray({
    onOpenSettings: () => {
      console.log('[main] Opening settings...');
      stopAgent();
      stopLocalServer();
      startSetupServer(() => {
        launchAgent();
      });
      open(SETUP_URL).catch(() => {
        console.log('[main] Open ' + SETUP_URL + ' in your browser');
      });
    },
    onRestart: () => {
      console.log('[main] Restarting agent...');
      stopAgent();
      startAgent();
    },
    onQuit: () => {
      console.log('[main] Quitting...');
      shutdown();
    },
  });
}
```

Modify `shutdown`:

```javascript
function shutdown() {
  closeAllBluetoothConnections();
  stopAgent();
  stopLocalServer();
  stopSetupServer();
  killTray();
  process.exit(0);
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd print-agent-desktop && node --test test/agent.test.js`
Expected: PASS (all tests in the file, including the 2 new ones)

- [ ] **Step 5: Run the full print-agent-desktop suite**

Run: `cd print-agent-desktop && npm test`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add print-agent-desktop/src/agent.js print-agent-desktop/src/main.js print-agent-desktop/test/agent.test.js
git commit -m "feat(print-agent): report local server address on every heartbeat"
```

---

### Task 3: Server persists localAddress from agent:hello

**Files:**
- Modify: `server/src/models/Restaurant.js`
- Modify: `server/src/sockets/order.socket.js`
- Test: `server/src/sockets/order.socket.localAddress.test.js` (new)

**Interfaces:**
- Consumes: `agent:hello` socket payload now optionally carrying `localAddress: { ip: string, port: number }` (from Task 2).
- Produces: `Restaurant.printAgents[].localAddress = { ip, port, updatedAt }` (used by Task 4).

- [ ] **Step 1: Write the failing test**

Create `server/src/sockets/order.socket.localAddress.test.js`:

```javascript
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Server } from 'socket.io';
import { io as Client } from 'socket.io-client';
import http from 'http';

describe('order.socket — agent:hello persists localAddress', () => {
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

  test('a localAddress on agent:hello is persisted onto the matching printAgents[] entry', async () => {
    const r = await Restaurant.create({
      name: 'R', slug: 'r-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgents: [{ token: 'local-tok-1', platform: 'windows', createdAt: new Date() }],
    });

    const client = Client(`http://localhost:${port}`, {
      auth: { agentToken: 'local-tok-1' },
      reconnection: false,
      transports: ['websocket'],
    });

    await new Promise((resolve, reject) => {
      client.on('connect', resolve);
      client.on('connect_error', reject);
    });
    client.emit('agent:hello', {
      agentId: 'agent-x',
      version: '1.0.0',
      printerKeys: ['bill', 'kot'],
      localAddress: { ip: '192.168.1.77', port: 19200 },
    });
    // agent:hello's DB write is async with no ack — give it a beat to land.
    await new Promise((r) => setTimeout(r, 300));

    const fresh = await Restaurant.findById(r._id).select('printAgents').lean();
    const entry = fresh.printAgents.find((a) => a.token === 'local-tok-1');
    assert.equal(entry.localAddress.ip, '192.168.1.77');
    assert.equal(entry.localAddress.port, 19200);
    assert.ok(entry.localAddress.updatedAt);

    client.disconnect();
  });

  test('no localAddress on the payload leaves any previously-stored one untouched', async () => {
    const r = await Restaurant.create({
      name: 'R', slug: 'r2-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o2@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgents: [{
        token: 'local-tok-2', platform: 'windows', createdAt: new Date(),
        localAddress: { ip: '10.0.0.9', port: 19200, updatedAt: new Date('2026-01-01') },
      }],
    });

    const client = Client(`http://localhost:${port}`, {
      auth: { agentToken: 'local-tok-2' },
      reconnection: false,
      transports: ['websocket'],
    });
    await new Promise((resolve, reject) => {
      client.on('connect', resolve);
      client.on('connect_error', reject);
    });
    client.emit('agent:hello', { agentId: 'agent-y', version: '1.0.0', printerKeys: ['bill'] });
    await new Promise((r) => setTimeout(r, 300));

    const fresh = await Restaurant.findById(r._id).select('printAgents').lean();
    const entry = fresh.printAgents.find((a) => a.token === 'local-tok-2');
    assert.equal(entry.localAddress.ip, '10.0.0.9', 'stale value kept, not wiped to null');

    client.disconnect();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd server && node --test src/sockets/order.socket.localAddress.test.js`
Expected: FAIL — `entry.localAddress` is `undefined` (schema doesn't have the field, handler doesn't persist it).

- [ ] **Step 3: Implement — schema field**

In `server/src/models/Restaurant.js`, inside the `printAgents` array's subdocument definition, add the field right after `printerKeysManual` and before `lastSeenAt`:

```javascript
        printerKeysManual: { type: Boolean, default: false },
        /**
         * This agent's own LAN address, reported on every agent:hello heartbeat.
         * Lets a tablet reach this SPECIFIC print agent directly when the cloud is
         * unreachable — see docs/superpowers/specs/2026-08-28-local-lan-print-fallback-design.md.
         * Only ever set from the agent's own heartbeat; a stale value (agent's IP
         * changed while offline) simply times out on the client-side probe rather
         * than being actively invalidated here.
         */
        localAddress: {
          ip: { type: String },
          port: { type: Number },
          updatedAt: { type: Date },
        },
        lastSeenAt: { type: Date },
```

- [ ] **Step 4: Implement — socket handler**

In `server/src/sockets/order.socket.js`, inside the `agent:hello` handler, change:

```javascript
      socket.on('agent:hello', async (payload) => {
        if (socket.data.role !== 'print_agent') return;
        const { agentId, version, printerKeys } = payload || {};
```

to:

```javascript
      socket.on('agent:hello', async (payload) => {
        if (socket.data.role !== 'print_agent') return;
        const { agentId, version, printerKeys, localAddress } = payload || {};
```

Then, right before the existing `const result = await Restaurant.updateOne(...)` call that sets `agentId`/`version`/`lastSeenAt`, build the `$set` object so `localAddress` can be added conditionally without duplicating the whole `updateOne` call. Replace:

```javascript
          const result = await Restaurant.updateOne(
            { _id: restaurant._id, 'printAgents.token': agentToken },
            {
              $set: {
                'printAgents.$.agentId': String(agentId).slice(0, 200),
                'printAgents.$.version': version ? String(version).slice(0, 64) : undefined,
                'printAgents.$.lastSeenAt': new Date(),
              },
            }
          );
```

with:

```javascript
          const heartbeatSet = {
            'printAgents.$.agentId': String(agentId).slice(0, 200),
            'printAgents.$.version': version ? String(version).slice(0, 64) : undefined,
            'printAgents.$.lastSeenAt': new Date(),
          };
          // A tablet needs this to reach the agent directly when the cloud is down —
          // see local-lan-print-fallback-design.md §4.2/§5. Only set when the agent
          // actually reports one; omitting it here leaves any previously-stored value
          // untouched rather than wiping it to null on every reconnect.
          if (localAddress && typeof localAddress.ip === 'string' && Number.isFinite(Number(localAddress.port))) {
            heartbeatSet['printAgents.$.localAddress'] = {
              ip: localAddress.ip.slice(0, 45),
              port: Number(localAddress.port),
              updatedAt: new Date(),
            };
          }
          const result = await Restaurant.updateOne(
            { _id: restaurant._id, 'printAgents.token': agentToken },
            { $set: heartbeatSet }
          );
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `cd server && node --test src/sockets/order.socket.localAddress.test.js`
Expected: PASS (both tests)

- [ ] **Step 6: Run the full order.socket suite to confirm no regressions**

Run: `cd server && node --test src/sockets/order.socket.test.js src/sockets/__tests__/order.socket.guard.test.js`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add server/src/models/Restaurant.js server/src/sockets/order.socket.js server/src/sockets/order.socket.localAddress.test.js
git commit -m "feat(print-agent): server persists each agent's local LAN address"
```

---

### Task 4: Server exposes localAddress + the agent's own token via the status endpoint

**Files:**
- Modify: `server/src/controllers/restaurant.controller.js`
- Modify: `server/src/controllers/printAgentStatus.test.js`

**Interfaces:**
- Consumes: `Restaurant.printAgents[].localAddress` (from Task 3), `Restaurant.printAgents[].token` (existing field).
- Produces: `GET /restaurants/me/print-agent/status` response's `agents[]` entries now include `localAddress: { ip, port } | null` and `token: string` (used by Task 5).

- [ ] **Step 1: Write the failing test**

Add to `server/src/controllers/printAgentStatus.test.js`, as a new test inside the existing `describe('GET /me/print-agent/status', ...)` block (append after the last existing test, before the closing `});`):

```javascript
  test('exposes localAddress + this agent\'s own token when the agent has reported one', async () => {
    const supertest = (await import('supertest')).default;
    const r = await Restaurant.create({
      name: 'R', slug: 'local-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgents: [
        {
          token: 'tok-with-local',
          agentId: 'agent-1',
          deviceLabel: 'Counter PC',
          platform: 'windows',
          lastSeenAt: new Date(),
          createdAt: new Date(),
          localAddress: { ip: '192.168.1.20', port: 19200, updatedAt: new Date() },
        },
        {
          token: 'tok-no-local',
          agentId: 'agent-2',
          deviceLabel: 'Kitchen PC',
          platform: 'windows',
          lastSeenAt: new Date(),
          createdAt: new Date(),
        },
      ],
    });

    const res = await supertest(app).get(`/test/agent-status?rid=${r._id}`);
    assert.equal(res.status, 200);
    const withLocal = res.body.agents.find((a) => a.agentId === 'agent-1');
    const withoutLocal = res.body.agents.find((a) => a.agentId === 'agent-2');
    assert.deepEqual(withLocal.localAddress, { ip: '192.168.1.20', port: 19200 });
    assert.equal(withLocal.token, 'tok-with-local');
    assert.equal(withoutLocal.localAddress, null);
    assert.equal(withoutLocal.token, 'tok-no-local');
  });
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd server && node --test src/controllers/printAgentStatus.test.js`
Expected: FAIL — `withLocal.localAddress` is `undefined`, not the expected object (field not in the response yet).

- [ ] **Step 3: Implement**

In `server/src/controllers/restaurant.controller.js`, inside `getPrintAgentStatus`, change the `arrayAgents` mapping:

```javascript
    const arrayAgents = (r.printAgents || []).map((a) => ({
      agentId: a.agentId || null,
      deviceLabel: a.deviceLabel || null,
      platform: a.platform || null,
      version: a.version || null,
      printerKeys: a.printerKeys || [],
      lastSeenAt: a.lastSeenAt || null,
      connected: !!(a.lastSeenAt && now - new Date(a.lastSeenAt).getTime() < AGENT_STALE_MS),
    }));
```

to:

```javascript
    const arrayAgents = (r.printAgents || []).map((a) => ({
      agentId: a.agentId || null,
      deviceLabel: a.deviceLabel || null,
      platform: a.platform || null,
      version: a.version || null,
      printerKeys: a.printerKeys || [],
      lastSeenAt: a.lastSeenAt || null,
      connected: !!(a.lastSeenAt && now - new Date(a.lastSeenAt).getTime() < AGENT_STALE_MS),
      // Local LAN print fallback (Phase 1): lets a tablet reach THIS SPECIFIC agent
      // directly once the cloud is unreachable — see
      // docs/superpowers/specs/2026-08-28-local-lan-print-fallback-design.md §4.2/§6.
      // token is scoped to this one paired device, never a secret that would work
      // against another agent on the same restaurant.
      localAddress: a.localAddress?.ip && a.localAddress?.port
        ? { ip: a.localAddress.ip, port: a.localAddress.port }
        : null,
      token: a.token,
    }));
```

Leave the legacy `printAgentStatus` fallback branch (a few lines below) unchanged — legacy single-token pairing predates `printAgents[]` entirely and never reports a `localAddress`; it will correctly fall through to `localAddress: null` by simply not having the field added, since that branch builds its own separate object literal that doesn't go through this `.map()`.

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd server && node --test src/controllers/printAgentStatus.test.js`
Expected: PASS (all 5 tests — 4 existing + 1 new)

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/restaurant.controller.js server/src/controllers/printAgentStatus.test.js
git commit -m "feat(print-agent): status endpoint returns each agent's local address + token"
```

---

### Task 5: Client caches local agent addresses and probes them when offline

**Files:**
- Modify: `client/src/store/connectionStore.js`
- Test: `client/src/store/__tests__/connectionStore.test.js` (new)

**Interfaces:**
- Consumes: `getAgentStatus()` from `../api/printAgent.js` (returns `{ agents: [{ agentId, localAddress: {ip,port}|null, token, ... }], anyConnected, totalAgents }` — Task 4's shape).
- Produces (used by Task 6): `useConnectionStore.getState().localAgents` (array of `{ agentId, ip, port, token }`), `.localPrintAvailable` (boolean), `.reachableLocalAgent` (`{agentId,ip,port,token}|null`), `.refreshLocalAgents()` (async, no return value used), `.probeLocalAgents()` (async, returns the reachable agent object or `null`).

- [ ] **Step 1: Write the failing tests**

Create `client/src/store/__tests__/connectionStore.test.js`:

```javascript
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

vi.mock('../../api/axiosInstance.js', () => ({ default: { get: vi.fn() } }));
vi.mock('../../api/printAgent.js', () => ({ getAgentStatus: vi.fn() }));

import axios from '../../api/axiosInstance.js';
import { getAgentStatus } from '../../api/printAgent.js';
import { useConnectionStore } from '../connectionStore.js';

const LOCAL_AGENTS_KEY = 'rb-local-print-agents';

describe('connectionStore — local agent cache + probe', () => {
  beforeEach(() => {
    localStorage.clear();
    useConnectionStore.setState({ localAgents: [], localPrintAvailable: false, reachableLocalAgent: null });
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('refreshLocalAgents caches only agents that reported a localAddress + token', async () => {
    getAgentStatus.mockResolvedValue({
      agents: [
        { agentId: 'a1', localAddress: { ip: '192.168.1.10', port: 19200 }, token: 'tok-1' },
        { agentId: 'a2', localAddress: null, token: 'tok-2' },
        { agentId: 'a3', localAddress: { ip: '192.168.1.11', port: 19200 }, token: null },
      ],
    });
    await useConnectionStore.getState().refreshLocalAgents();
    const agents = useConnectionStore.getState().localAgents;
    expect(agents).toHaveLength(1);
    expect(agents[0]).toMatchObject({ agentId: 'a1', ip: '192.168.1.10', port: 19200, token: 'tok-1' });
    expect(JSON.parse(localStorage.getItem(LOCAL_AGENTS_KEY))).toHaveLength(1);
  });

  it('refreshLocalAgents leaves the cache untouched if the fetch fails (offline)', async () => {
    localStorage.setItem(LOCAL_AGENTS_KEY, JSON.stringify([{ agentId: 'old', ip: '1.2.3.4', port: 19200, token: 't' }]));
    useConnectionStore.setState({ localAgents: [{ agentId: 'old', ip: '1.2.3.4', port: 19200, token: 't' }] });
    getAgentStatus.mockRejectedValue(new Error('network down'));
    await useConnectionStore.getState().refreshLocalAgents();
    expect(useConnectionStore.getState().localAgents).toEqual([{ agentId: 'old', ip: '1.2.3.4', port: 19200, token: 't' }]);
  });

  it('probeLocalAgents finds the first cached agent that answers /health', async () => {
    useConnectionStore.setState({
      localAgents: [
        { agentId: 'dead', ip: '10.0.0.1', port: 19200, token: 't1' },
        { agentId: 'alive', ip: '10.0.0.2', port: 19200, token: 't2' },
      ],
    });
    const fetchMock = vi.fn(async (url) => {
      if (String(url).includes('10.0.0.1')) throw new Error('unreachable');
      return { ok: true };
    });
    vi.stubGlobal('fetch', fetchMock);
    const found = await useConnectionStore.getState().probeLocalAgents();
    expect(found).toMatchObject({ agentId: 'alive' });
    expect(useConnectionStore.getState().localPrintAvailable).toBe(true);
    expect(useConnectionStore.getState().reachableLocalAgent).toMatchObject({ agentId: 'alive' });
  });

  it('probeLocalAgents sets localPrintAvailable=false when nothing answers', async () => {
    useConnectionStore.setState({ localAgents: [{ agentId: 'dead', ip: '10.0.0.1', port: 19200, token: 't1' }] });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('unreachable'); }));
    const found = await useConnectionStore.getState().probeLocalAgents();
    expect(found).toBeNull();
    expect(useConnectionStore.getState().localPrintAvailable).toBe(false);
    expect(useConnectionStore.getState().reachableLocalAgent).toBeNull();
  });

  it('probeLocalAgents with an empty cache resolves null without calling fetch', async () => {
    useConnectionStore.setState({ localAgents: [] });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const found = await useConnectionStore.getState().probeLocalAgents();
    expect(found).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd client && npx vitest run src/store/__tests__/connectionStore.test.js`
Expected: FAIL — `refreshLocalAgents`/`probeLocalAgents` are not functions on the store (don't exist yet), and `localAgents`/`localPrintAvailable`/`reachableLocalAgent` are `undefined`.

- [ ] **Step 3: Implement**

In `client/src/store/connectionStore.js`, add the import and helpers near the top (after the existing imports):

```javascript
import { getAgentStatus } from '../api/printAgent.js';

const LOCAL_AGENTS_KEY = 'rb-local-print-agents';
const LOCAL_PROBE_TIMEOUT_MS = 1500;

function loadCachedLocalAgents() {
  try {
    const raw = localStorage.getItem(LOCAL_AGENTS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCachedLocalAgents(agents) {
  try { localStorage.setItem(LOCAL_AGENTS_KEY, JSON.stringify(agents)); } catch { /* ignore */ }
}
```

Inside the `create((set, get) => ({ ... }))` object, add these fields and actions (placed after the existing `stuckCount`/`setStuckCount` block, before `setForcedOffline`):

```javascript
  // Local LAN print fallback (Phase 1) — cached while online, tried once the cloud
  // ping starts failing. See docs/superpowers/specs/2026-08-28-local-lan-print-fallback-design.md.
  localAgents: loadCachedLocalAgents(),
  localPrintAvailable: false,
  reachableLocalAgent: null,
  /**
   * Cache each paired agent's LAN address + its own token while the cloud is
   * reachable, so printDispatcher has something to try once it isn't. Cheap (one
   * already-authenticated GET); called from ping() on every successful check so the
   * cache never drifts far behind the agent's real address.
   */
  refreshLocalAgents: async () => {
    try {
      const status = await getAgentStatus();
      const agents = (status?.agents || [])
        .filter((a) => a.localAddress?.ip && a.localAddress?.port && a.token)
        .map((a) => ({ agentId: a.agentId, ip: a.localAddress.ip, port: a.localAddress.port, token: a.token }));
      set({ localAgents: agents });
      saveCachedLocalAgents(agents);
    } catch {
      // offline, or the request itself failed — keep whatever was already cached
    }
  },
  /**
   * Cloud is unreachable — try every cached local agent with a short timeout. The
   * first to answer /health wins; printDispatcher reads reachableLocalAgent to route
   * the actual print. A stale cached address (agent's IP changed since the tablet
   * was last online) just times out here — no worse than not having this at all,
   * and self-heals the next time refreshLocalAgents() runs.
   */
  probeLocalAgents: async () => {
    const agents = get().localAgents;
    for (const agent of agents) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), LOCAL_PROBE_TIMEOUT_MS);
        const res = await fetch(`http://${agent.ip}:${agent.port}/health`, { signal: controller.signal });
        clearTimeout(timer);
        if (res.ok) {
          set({ localPrintAvailable: true, reachableLocalAgent: agent });
          return agent;
        }
      } catch {
        // this one's unreachable — try the next
      }
    }
    set({ localPrintAvailable: false, reachableLocalAgent: null });
    return null;
  },
```

Then wire `ping()` to call these at the right moments. Replace the existing `ping` action:

```javascript
  /** Ping /health and require a real restrobomb body (defeats captive portals). */
  ping: async () => {
    if (get().forcedOffline) { get().setOnline(false); return false; }
    // The browser's own signal is instant + authoritative when false (no network at all).
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { get().setOnline(false); return false; }
    try {
      const res = await axios.get('/health', { timeout: PING_TIMEOUT, _skipOfflineQueue: true });
      // Server must be reachable AND its DB connected. A server that can't reach its
      // database can't serve orders — treat that as offline (in dev the server is local
      // so it answers /health even when the laptop's wifi — and thus Atlas — is down).
      const ok = res?.data?.server === 'restrobomb' && res?.data?.db !== 'disconnected';
      if (ok) { fails = 0; get().setOnline(true); }
      else { fails += 1; if (fails >= FAIL_THRESHOLD) get().setOnline(false); }
      set({ lastCheck: Date.now() });
      return ok;
    } catch {
      fails += 1;
      if (fails >= FAIL_THRESHOLD) get().setOnline(false);
      set({ lastCheck: Date.now() });
      return false;
    }
  },
```

with:

```javascript
  /** Ping /health and require a real restrobomb body (defeats captive portals). */
  ping: async () => {
    if (get().forcedOffline) { get().setOnline(false); return false; }
    // The browser's own signal is instant + authoritative when false (no network at all).
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      get().setOnline(false);
      await get().probeLocalAgents();
      return false;
    }
    try {
      const res = await axios.get('/health', { timeout: PING_TIMEOUT, _skipOfflineQueue: true });
      // Server must be reachable AND its DB connected. A server that can't reach its
      // database can't serve orders — treat that as offline (in dev the server is local
      // so it answers /health even when the laptop's wifi — and thus Atlas — is down).
      const ok = res?.data?.server === 'restrobomb' && res?.data?.db !== 'disconnected';
      if (ok) {
        fails = 0;
        get().setOnline(true);
        set({ localPrintAvailable: false, reachableLocalAgent: null });
        get().refreshLocalAgents();
      } else {
        fails += 1;
        if (fails >= FAIL_THRESHOLD) { get().setOnline(false); await get().probeLocalAgents(); }
      }
      set({ lastCheck: Date.now() });
      return ok;
    } catch {
      fails += 1;
      if (fails >= FAIL_THRESHOLD) { get().setOnline(false); await get().probeLocalAgents(); }
      set({ lastCheck: Date.now() });
      return false;
    }
  },
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd client && npx vitest run src/store/__tests__/connectionStore.test.js`
Expected: PASS (all 5 tests)

- [ ] **Step 5: Commit**

```bash
git add client/src/store/connectionStore.js client/src/store/__tests__/connectionStore.test.js
git commit -m "feat(client): cache and probe local print-agent addresses when offline"
```

---

### Task 6: Print dispatcher tries the local agent before Bluetooth/browser-print

**Files:**
- Modify: `client/src/services/printDispatcher.js`
- Test: `client/src/services/__tests__/printDispatcher.test.js` (new)

**Interfaces:**
- Consumes: `useConnectionStore.getState().localPrintAvailable`, `.reachableLocalAgent`, `.probeLocalAgents()` (from Task 5); `bytesToBase64(bytes)` from `./logoRaster.js` (existing, returns a base64 string for a `Uint8Array`); `buildKotBytes`, `buildBillBytes`, `buildSessionBillBytes` (existing, already imported in this file, each returns a `Uint8Array`).
- Produces: `dispatchPrint(...)` can now resolve `{ dispatchedVia: 'local-agent', message: '...' }` in addition to its existing `'agent' | 'web-bluetooth' | 'browser-print'` values.

- [ ] **Step 1: Write the failing tests**

Create `client/src/services/__tests__/printDispatcher.test.js`:

```javascript
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../api/axiosInstance.js', () => ({ default: { post: vi.fn(), get: vi.fn() } }));
vi.mock('../bluetoothPrinter.js', () => ({ printEscPosViaBluetooth: vi.fn(), isBluetoothSupported: vi.fn(() => false) }));
vi.mock('../browserPrinter.js', () => ({ printOrderReceiptViaBrowser: vi.fn(), printInvoiceViaBrowser: vi.fn() }));
vi.mock('../../api/printAgent.js', () => ({ getAgentStatus: vi.fn() }));
vi.mock('../escpos/kot.js', () => ({ buildKotBytes: vi.fn(() => new Uint8Array([1, 2, 3])) }));
vi.mock('../escpos/bill.js', () => ({
  buildBillBytes: vi.fn(() => new Uint8Array([4, 5, 6])),
  buildSessionBillBytes: vi.fn(() => new Uint8Array([7, 8, 9])),
}));

import { getAgentStatus } from '../../api/printAgent.js';
import { isBluetoothSupported } from '../bluetoothPrinter.js';
import { useConnectionStore } from '../../store/connectionStore.js';
import { dispatchPrint } from '../printDispatcher.js';

const restaurant = { _id: 'r1', settings: { printerType: 'agent' } };
const order = { _id: 'o1', items: [] };

describe('printDispatcher — local LAN agent fallback rung', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    isBluetoothSupported.mockReturnValue(false);
    useConnectionStore.setState({ localPrintAvailable: false, reachableLocalAgent: null, localAgents: [] });
  });

  it('tries the local agent when the cloud check fails and one is cached as reachable', async () => {
    getAgentStatus.mockRejectedValue(new Error('offline'));
    useConnectionStore.setState({
      localPrintAvailable: true,
      reachableLocalAgent: { agentId: 'a1', ip: '192.168.1.10', port: 19200, token: 'tok-1' },
    });
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ ok: true }) }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await dispatchPrint({ restaurant, order, type: 'kot', source: 'kot-reprint' });

    expect(result.dispatchedVia).toBe('local-agent');
    expect(fetchMock).toHaveBeenCalledWith(
      'http://192.168.1.10:19200/print',
      expect.objectContaining({ method: 'POST' }),
    );
    const [, opts] = fetchMock.mock.calls[0];
    expect(opts.headers.authorization).toBe('Bearer tok-1');
    const body = JSON.parse(opts.body);
    expect(body.printerKey).toBe('kot');
    expect(body.type).toBe('kot');

    vi.unstubAllGlobals();
  });

  it('probes for a local agent when none is cached as reachable yet', async () => {
    getAgentStatus.mockRejectedValue(new Error('offline'));
    useConnectionStore.setState({
      localPrintAvailable: false,
      reachableLocalAgent: null,
      localAgents: [{ agentId: 'a1', ip: '192.168.1.10', port: 19200, token: 'tok-1' }],
    });
    const fetchMock = vi.fn(async (url) => ({ ok: true, json: async () => ({ ok: true }) }));
    vi.stubGlobal('fetch', fetchMock);

    const result = await dispatchPrint({ restaurant, order, type: 'bill', source: 'bill-print' });

    expect(result.dispatchedVia).toBe('local-agent');
    // First call is the health probe, second is the actual print.
    expect(fetchMock).toHaveBeenCalledWith('http://192.168.1.10:19200/health', expect.anything());
    expect(fetchMock).toHaveBeenCalledWith('http://192.168.1.10:19200/print', expect.anything());

    vi.unstubAllGlobals();
  });

  it('falls through to Bluetooth when no local agent is reachable', async () => {
    getAgentStatus.mockRejectedValue(new Error('offline'));
    isBluetoothSupported.mockReturnValue(true);
    useConnectionStore.setState({ localPrintAvailable: false, reachableLocalAgent: null, localAgents: [] });

    const result = await dispatchPrint({ restaurant, order, type: 'kot', source: 'kot-reprint' });

    expect(result.dispatchedVia).toBe('web-bluetooth');
  });

  it('falls through to Bluetooth when the local agent no longer accepts the print (e.g. printer down)', async () => {
    getAgentStatus.mockRejectedValue(new Error('offline'));
    isBluetoothSupported.mockReturnValue(true);
    useConnectionStore.setState({
      localPrintAvailable: true,
      reachableLocalAgent: { agentId: 'a1', ip: '192.168.1.10', port: 19200, token: 'tok-1' },
    });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500 })));

    const result = await dispatchPrint({ restaurant, order, type: 'kot', source: 'kot-reprint' });

    expect(result.dispatchedVia).toBe('web-bluetooth');

    vi.unstubAllGlobals();
  });

  it('is not tried at all when the cloud agent check succeeds', async () => {
    getAgentStatus.mockResolvedValue({ anyConnected: true });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const result = await dispatchPrint({ restaurant, order, type: 'kot', source: 'kot-reprint' });

    expect(result.dispatchedVia).toBe('agent');
    expect(fetchMock).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd client && npx vitest run src/services/__tests__/printDispatcher.test.js`
Expected: FAIL — all 5 tests fail; the local-agent rung doesn't exist yet, so requests fall straight to Bluetooth/browser-print or the assertions on `fetch` calls never happen.

- [ ] **Step 3: Implement**

In `client/src/services/printDispatcher.js`, add the import:

```javascript
import { bytesToBase64 } from './logoRaster.js';
```

Replace the `printerType === 'agent'` branch inside `dispatchPrint`:

```javascript
  // Agent mode: queue server-side. If no connected agent, fall through to browser.
  if (printerType === 'agent') {
    let agentConnected = false;
    try {
      const status = await getAgentStatus();
      agentConnected = !!status?.anyConnected;
    } catch {
      // status fetch failed — assume no agent and fall through to manual
    }
    if (agentConnected) {
      await postServerSidePrint({ restaurantId, order, bill, type });
      return { dispatchedVia: 'agent', message: 'Sent to printer' };
    }
    // No agent connected — graceful fallback. Prefer Web Bluetooth if supported.
    if (isBluetoothSupported()) {
      await runWebBluetoothPath({ restaurantId, order, bill, type, restaurant });
      return {
        dispatchedVia: 'web-bluetooth',
        message: 'Agent offline — printed via Web Bluetooth from this browser',
      };
    }
    // Last resort: system print dialog.
    runBrowserPrintPath({ restaurant, order, bill, type });
    return { dispatchedVia: 'browser-print', message: 'Agent offline — opened system print dialog' };
  }
```

with:

```javascript
  // Agent mode: queue server-side. If no connected agent, fall through to browser.
  if (printerType === 'agent') {
    let agentConnected = false;
    try {
      const status = await getAgentStatus();
      agentConnected = !!status?.anyConnected;
    } catch {
      // status fetch failed — assume no agent and fall through to manual
    }
    if (agentConnected) {
      await postServerSidePrint({ restaurantId, order, bill, type });
      return { dispatchedVia: 'agent', message: 'Sent to printer' };
    }

    // Cloud path failed. Before falling all the way to Bluetooth/browser-print, try
    // reaching the print agent directly over the LAN — same machine, same printers,
    // just without the cloud round-trip. See
    // docs/superpowers/specs/2026-08-28-local-lan-print-fallback-design.md.
    const connState = useConnectionStore.getState();
    const localAgent = connState.localPrintAvailable && connState.reachableLocalAgent
      ? connState.reachableLocalAgent
      : await connState.probeLocalAgents();
    if (localAgent) {
      try {
        await runLocalAgentPath({ order, bill, type, restaurant, agent: localAgent });
        return { dispatchedVia: 'local-agent', message: 'Cloud unreachable — printed over the local network' };
      } catch {
        // The agent didn't actually take the job (printer down, timeout mid-request)
        // — fall through exactly as if it had never been reachable.
      }
    }

    // No agent reachable at all — graceful fallback. Prefer Web Bluetooth if supported.
    if (isBluetoothSupported()) {
      await runWebBluetoothPath({ restaurantId, order, bill, type, restaurant });
      return {
        dispatchedVia: 'web-bluetooth',
        message: 'Agent offline — printed via Web Bluetooth from this browser',
      };
    }
    // Last resort: system print dialog.
    runBrowserPrintPath({ restaurant, order, bill, type });
    return { dispatchedVia: 'browser-print', message: 'Agent offline — opened system print dialog' };
  }
```

Then add the new helper function, placed after `runWebBluetoothPath` (before `runBrowserPrintPath`):

```javascript
/**
 * POST print bytes straight to the paired agent's local /print, bypassing the
 * cloud entirely. Builds ESC/POS bytes client-side — the same builders the
 * offline-Bluetooth path already uses — since there's no cloud round-trip here to
 * fetch pre-built bytes from.
 */
async function runLocalAgentPath({ order, bill, type, restaurant, agent }) {
  let bytes;
  if (type === 'kot') bytes = buildKotBytes(order, restaurant);
  else if (type === 'invoice') bytes = buildSessionBillBytes(bill, restaurant);
  else bytes = buildBillBytes(order, restaurant); // order | bill
  const res = await fetch(`http://${agent.ip}:${agent.port}/print`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${agent.token}` },
    body: JSON.stringify({
      printerKey: type === 'kot' ? 'kot' : 'bill',
      type,
      payload: bytesToBase64(bytes),
    }),
  });
  if (!res.ok) throw new Error(`local agent responded ${res.status}`);
  const body = await res.json();
  if (!body?.ok) throw new Error(body?.error || 'local agent print failed');
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd client && npx vitest run src/services/__tests__/printDispatcher.test.js`
Expected: PASS (all 5 tests)

- [ ] **Step 5: Run the full client test suite scoped to touched files, to confirm no regressions**

Run: `cd client && npx vitest run src/services/__tests__/printDispatcher.test.js src/store/__tests__/connectionStore.test.js`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add client/src/services/printDispatcher.js client/src/services/__tests__/printDispatcher.test.js
git commit -m "feat(client): print dispatcher tries the local LAN agent before Bluetooth"
```

---

## After all 6 tasks: manual verification (spec §10)

Not automatable — requires real hardware at Jalaram Kathiyawadi:

1. Deploy this branch's server + client + a new print-agent-desktop build to Jalaram.
2. With the agent PC and a tablet both on the restaurant WiFi, pull the WAN/internet link (unplug the router's uplink, or block outbound on the agent PC).
3. Punch a KOT/bill print from the tablet. Confirm it prints, and confirm no `PrintJob` document was created for it (spec §7 — expected, not a bug).
4. Reconnect the WAN. Confirm the next print goes back through the normal cloud-agent path (check for a new `PrintJob` document this time).
5. Confirm a captain's app doesn't show anything alarming during the outage — Phase 2 (tablet status sync) hasn't shipped yet, so no live cross-tablet awareness is expected during this test; that's the known, documented gap Phase 2 closes.

This step cannot run unsupervised — flag it to a human (or hold for the pilot visit) rather than skipping it silently.
