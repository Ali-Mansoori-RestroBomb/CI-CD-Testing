# Offline Hub — Foundation and the Failover Switch (Plan 1 of 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** During an outage, a staff tablet moves itself to the counter PC and shows a logged-in POS with the shop's real menu and tables — served by the agent, over the LAN, with no typing.

**Architecture:** The counter PC's existing print agent gains a "hub" role: a second Express server on `0.0.0.0:7180` that serves a downloaded copy of the dashboard build plus a small read-only API backed by a JSON snapshot. Because the hub serves the *page*, the client's API calls are same-origin, which sidesteps the mixed-content rule that makes a LAN API impossible from an HTTPS page. The client learns the hub's address while online, and navigates to it when the cloud goes away.

**Tech Stack:** Node 22 + Express (agent, plain Node packaged with `pkg` — **not** Electron), React + Zustand + Vite (client), Express + Mongoose (server), `node:test` for agent and server, vitest for client.

**Spec:** `docs/superpowers/specs/2026-09-02-offline-hub-design.md`

**Scope:** This plan ends where a tablet can *look* at the POS on the hub. It cannot punch yet.
- **Plan 2 (hub takes orders):** op-log, `POST /hub/ops`, socket fan-out so the KDS sees offline orders, printing through the hub, drain to `/offline/replay`, the append-only recovery file and its upload path.
- **Plan 3:** the Android POS shell.

## Global Constraints

- **ES modules everywhere.** The server, client and agent are all `"type": "module"` — use `import`/`export`.
- **No new runtime dependencies in the agent.** It is packaged with `pkg`; every dep must survive bundling. This plan adds none — the snapshot is a JSON file, not a database. (Storage is Plan 2's decision, where the op-log lives.)
- **Flag-gated off everywhere.** `Restaurant.flags.offlineHub`, default `false`. Enable per store with `server/src/scripts/set-store-flag.js`. Sip & Kush first.
- **The `offlineMode` plan feature (Growth+) remains the outer gate.** The hub is an upgrade inside it, not a separate entitlement.
- **Testing happens only against Sip & Kush and `restrobomb_test`.** Never another live store.
- **No emoji in any UI.** Inline `<svg>` only — the client has no icon library.
- **API error shape is `{ error: 'message' }`.**
- Agent tests: `cd print-agent-desktop && npm test` (`node --test test/`).
- Server node tests: `cd server && npm run test:node`. Client: `cd client && npx vitest run <file>`.
- **Neither the client nor the server suite completes a full run on clean `main`** (client dies ~file 309/335, server stalls ~315/468). Always run and cite *specific files*, never "the suite passes".

---

### Task 1: The agent reports its LAN addresses

The client must know the hub's address *before* the network dies — discovery at the moment of failure is impossible. The agent already sends `agent:hello`; this adds its IPv4 addresses to that payload and stores them where the dashboard already looks.

**Files:**
- Create: `print-agent-desktop/src/lanAddress.js`
- Create: `print-agent-desktop/test/lanAddress.test.js`
- Modify: `print-agent-desktop/src/agent.js:19-23` (the `agent:hello` payload)
- Modify: `server/src/models/Restaurant.js` (`printAgents[]` subdoc, after `printerKeys`)
- Modify: `server/src/sockets/order.socket.js:318-343` (`agent:hello` handler)
- Modify: `server/src/controllers/restaurant.controller.js:956-964` (`getPrintAgentStatus`)
- Create: `server/src/sockets/agentLanAddresses.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces: `getLanAddresses(): string[]` from `print-agent-desktop/src/lanAddress.js`. `GET /restaurants/me/print-agent/status` gains `lanAddresses: string[]` on each agent.

- [ ] **Step 1: Write the failing test for address enumeration**

```javascript
// print-agent-desktop/test/lanAddress.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { getLanAddresses } from '../src/lanAddress.js';

describe('lanAddress — getLanAddresses', () => {
  const ifaces = {
    lo0: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
    en0: [
      { family: 'IPv4', address: '192.168.0.188', internal: false },
      { family: 'IPv6', address: 'fe80::1', internal: false },
    ],
    en1: [{ family: 'IPv4', address: '10.0.0.5', internal: false }],
  };

  test('returns only external IPv4 addresses', () => {
    assert.deepEqual(getLanAddresses({ interfaces: () => ifaces }), ['192.168.0.188', '10.0.0.5']);
  });

  test('skips loopback and IPv6', () => {
    const out = getLanAddresses({ interfaces: () => ifaces });
    assert.ok(!out.includes('127.0.0.1'));
    assert.ok(!out.some((a) => a.includes(':')));
  });

  test('link-local 169.254.x.x is excluded — it means DHCP failed, nothing can reach us there', () => {
    const out = getLanAddresses({
      interfaces: () => ({ en0: [{ family: 'IPv4', address: '169.254.9.9', internal: false }] }),
    });
    assert.deepEqual(out, []);
  });

  test('never throws, even if the OS returns nothing', () => {
    assert.deepEqual(getLanAddresses({ interfaces: () => ({}) }), []);
    assert.deepEqual(getLanAddresses({ interfaces: () => { throw new Error('nope'); } }), []);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd print-agent-desktop && node --test test/lanAddress.test.js`
Expected: FAIL — `Cannot find module '../src/lanAddress.js'`

- [ ] **Step 3: Implement it**

```javascript
// print-agent-desktop/src/lanAddress.js
import os from 'node:os';

/**
 * This machine's IPv4 addresses that another device on the LAN could actually reach.
 *
 * The client caches these WHILE ONLINE, because discovery at the moment the network
 * dies is impossible: an HTTPS page cannot probe a LAN address (mixed content), and a
 * blocked fetch hangs rather than failing, so it cannot even be attempted cheaply.
 *
 * 169.254.x.x is excluded deliberately. A link-local address means DHCP failed, so the
 * machine is not on the shop's network and advertising it would send tablets nowhere.
 *
 * @param {{ interfaces?: () => object }} [deps] injectable for tests
 * @returns {string[]}
 */
export function getLanAddresses(deps = {}) {
  const interfaces = deps.interfaces || (() => os.networkInterfaces());
  try {
    const out = [];
    const ifaces = interfaces() || {};
    for (const name of Object.keys(ifaces)) {
      for (const iface of ifaces[name] || []) {
        if (!iface || iface.family !== 'IPv4' || iface.internal) continue;
        if (iface.address.startsWith('169.254.')) continue;
        out.push(iface.address);
      }
    }
    return out;
  } catch {
    // An agent that cannot enumerate its interfaces must still print. Report nothing.
    return [];
  }
}
```

- [ ] **Step 4: Run the test and watch it pass**

Run: `cd print-agent-desktop && node --test test/lanAddress.test.js`
Expected: PASS, 4 tests.

- [ ] **Step 5: Put the addresses on `agent:hello`**

In `print-agent-desktop/src/agent.js`, add the import beside the others at the top:

```javascript
import { getLanAddresses } from './lanAddress.js';
```

Then extend the payload at line 19:

```javascript
  s.emit('agent:hello', {
    agentId,
    version: pkg.version,
    printerKeys: Object.keys(readConfigWithPrinters().printers || {}),
    // Cached by every dashboard while online, so a tablet already knows where the
    // hub lives by the time it cannot ask.
    lanAddresses: getLanAddresses(),
  });
```

- [ ] **Step 6: Add the field to the model**

In `server/src/models/Restaurant.js`, inside the `printAgents[]` subdoc, immediately after `printerKeysManual`:

```javascript
        /**
         * This device's LAN IPv4 addresses, as it last reported them. Read by the
         * dashboard so a tablet can cache the hub's address while the network is
         * still up — see docs/superpowers/specs/2026-09-02-offline-hub-design.md §5.
         * Advisory only: an address here is where the agent WAS, not proof it is
         * reachable now, and DHCP can move it (see the printer-DHCP history).
         */
        lanAddresses: { type: [String], default: undefined },
```

- [ ] **Step 7: Persist them in the `agent:hello` handler**

In `server/src/sockets/order.socket.js`, in the `agent:hello` handler, destructure the new field and set it in the same positional update that already writes `agentId`/`version`/`lastSeenAt`:

```javascript
        const { agentId, version, printerKeys, lanAddresses } = payload || {};
```

```javascript
          const result = await Restaurant.updateOne(
            { _id: restaurant._id, 'printAgents.token': agentToken },
            {
              $set: {
                'printAgents.$.agentId': String(agentId).slice(0, 200),
                'printAgents.$.version': version ? String(version).slice(0, 64) : undefined,
                'printAgents.$.lastSeenAt': new Date(),
                // Capped: an agent reporting dozens of interfaces (VPNs, virtual
                // adapters) must not grow the document without bound.
                'printAgents.$.lanAddresses': Array.isArray(lanAddresses)
                  ? lanAddresses.map(String).filter((a) => /^\d{1,3}(\.\d{1,3}){3}$/.test(a)).slice(0, 8)
                  : undefined,
              },
            }
          );
```

- [ ] **Step 8: Return them from the status endpoint**

In `server/src/controllers/restaurant.controller.js`, in `getPrintAgentStatus`'s `arrayAgents` map, after `printerKeys`:

```javascript
      lanAddresses: a.lanAddresses || [],
```

- [ ] **Step 9: Write the server-side test**

```javascript
// server/src/sockets/agentLanAddresses.test.js
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { io as ioClient } from 'socket.io-client';

const TOKEN = 'agent-token-lan-test';
let mongoServer, Restaurant, attachOrderSocket, httpServer, ioServer, port, restaurant;

describe('agent:hello — lanAddresses reach printAgents[]', () => {
  before(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    ({ default: Restaurant } = await import('../models/Restaurant.js'));
    ({ attachOrderSocket } = await import('./order.socket.js'));
    // Fixture shape copied from server/src/sockets/order.socket.test.js — Restaurant
    // requires slug and the owner subdoc, and creation fails validation without them.
    restaurant = await Restaurant.create({
      name: 'LAN Test', slug: 'lan-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'lan@test.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgents: [{ token: TOKEN, agentId: 'a-1', platform: 'windows', createdAt: new Date() }],
    });
    httpServer = createServer();
    ioServer = new Server(httpServer);
    attachOrderSocket(ioServer);
    await new Promise((r) => httpServer.listen(0, r));
    port = httpServer.address().port;
  });

  after(async () => {
    ioServer?.close(); httpServer?.close();
    await mongoose.disconnect(); await mongoServer?.stop();
  });

  const hello = async (payload) => {
    const c = ioClient(`http://localhost:${port}`, { auth: { agentToken: TOKEN }, transports: ['websocket'] });
    await new Promise((r) => c.on('connect', r));
    c.emit('agent:hello', payload);
    await new Promise((r) => setTimeout(r, 250));
    c.close();
    const fresh = await Restaurant.findById(restaurant._id).lean();
    return fresh.printAgents[0];
  };

  test('stores the reported addresses', async () => {
    const agent = await hello({ agentId: 'a-1', version: '1.3.0', lanAddresses: ['192.168.0.188', '10.0.0.5'] });
    assert.deepEqual(agent.lanAddresses, ['192.168.0.188', '10.0.0.5']);
  });

  test('rejects anything that is not a dotted quad — this value is handed to a browser', async () => {
    const agent = await hello({ agentId: 'a-1', lanAddresses: ['192.168.0.9', 'evil.example.com', 'javascript:alert(1)'] });
    assert.deepEqual(agent.lanAddresses, ['192.168.0.9']);
  });

  test('caps the list so a VPN-laden machine cannot grow the document', async () => {
    const many = Array.from({ length: 20 }, (_, i) => `10.0.0.${i + 1}`);
    const agent = await hello({ agentId: 'a-1', lanAddresses: many });
    assert.equal(agent.lanAddresses.length, 8);
  });
});
```

- [ ] **Step 10: Run the server test**

Run: `cd server && node --test src/sockets/agentLanAddresses.test.js`
Expected: PASS, 3 tests.

- [ ] **Step 11: Commit**

```bash
git add print-agent-desktop/src/lanAddress.js print-agent-desktop/test/lanAddress.test.js \
        print-agent-desktop/src/agent.js server/src/models/Restaurant.js \
        server/src/sockets/order.socket.js server/src/sockets/agentLanAddresses.test.js \
        server/src/controllers/restaurant.controller.js
git commit -m "feat(hub): the agent tells the cloud where to find it on the LAN

A tablet cannot discover the hub once the network is gone: an HTTPS page is
blocked from probing a LAN address, and the blocked fetch hangs rather than
failing, so it cannot even be tried cheaply. Discovery has to happen while
things still work. The agent already says hello on every connect, so it now
carries its IPv4 addresses along, and the dashboard's existing status poll
hands them to every device long before they are needed.

Link-local 169.254.x.x is dropped: it means DHCP failed, so the machine is not
on the shop's network and advertising it would send tablets nowhere. The server
keeps only dotted quads and at most eight of them — this value ends up in a
browser's address bar, and a machine full of VPN adapters should not be able to
grow the document."
```

---

### Task 2: The agent survives a reboot

A printer bridge that needs someone to start it is an inconvenience. A hub that needs someone to start it is useless, because the power cut and the internet outage are usually the same event. There is no Startup shortcut, scheduled task or service registration anywhere in `installer/` today.

**Files:**
- Create: `print-agent-desktop/src/autostart.js`
- Create: `print-agent-desktop/test/autostart.test.js`
- Modify: `print-agent-desktop/src/main.js` (call it once the agent launches)

**Interfaces:**
- Consumes: nothing.
- Produces: `ensureAutostart({ exePath, run }): Promise<{ ok: boolean, skipped?: string, error?: string }>` from `print-agent-desktop/src/autostart.js`.

- [ ] **Step 1: Write the failing test**

```javascript
// print-agent-desktop/test/autostart.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { ensureAutostart, buildRegisterArgs } from '../src/autostart.js';

describe('autostart — buildRegisterArgs', () => {
  test('registers an ONLOGON scheduled task with highest privileges', () => {
    const args = buildRegisterArgs('C:\\Program Files\\RestroBomb\\agent.exe');
    assert.equal(args[0], '/Create');
    assert.ok(args.includes('/SC'));
    assert.ok(args.includes('ONLOGON'));
    assert.ok(args.includes('/F'), 'must overwrite an existing task or upgrades leave a stale one');
    assert.ok(args.includes('RestroBombPrintAgent'));
  });

  test('quotes the exe path — Program Files has a space in it', () => {
    const args = buildRegisterArgs('C:\\Program Files\\RestroBomb\\agent.exe');
    const tr = args[args.indexOf('/TR') + 1];
    assert.equal(tr, '"C:\\Program Files\\RestroBomb\\agent.exe"');
  });
});

describe('autostart — ensureAutostart', () => {
  test('does nothing off Windows, and says so rather than failing', async () => {
    const res = await ensureAutostart({ platform: 'darwin', exePath: '/x', run: async () => { throw new Error('must not run'); } });
    assert.equal(res.ok, true);
    assert.equal(res.skipped, 'not-windows');
  });

  test('registers the task on Windows', async () => {
    let called = null;
    const res = await ensureAutostart({
      platform: 'win32', exePath: 'C:\\rb\\agent.exe',
      run: async (cmd, args) => { called = { cmd, args }; },
    });
    assert.equal(res.ok, true);
    assert.equal(called.cmd, 'schtasks');
    assert.ok(called.args.includes('RestroBombPrintAgent'));
  });

  test('a failure to register never stops the agent starting', async () => {
    const res = await ensureAutostart({
      platform: 'win32', exePath: 'C:\\rb\\agent.exe',
      run: async () => { throw new Error('Access is denied.'); },
    });
    assert.equal(res.ok, false);
    assert.match(res.error, /Access is denied/);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd print-agent-desktop && node --test test/autostart.test.js`
Expected: FAIL — `Cannot find module '../src/autostart.js'`

- [ ] **Step 3: Implement it**

```javascript
// print-agent-desktop/src/autostart.js
import { execFile } from 'node:child_process';

const TASK_NAME = 'RestroBombPrintAgent';

/** `schtasks /Create` arguments. Split out so the quoting is testable without running anything. */
export function buildRegisterArgs(exePath) {
  return [
    '/Create',
    '/TN', TASK_NAME,
    // Quoted: the default install path contains a space, and schtasks otherwise
    // registers only "C:\Program" and the task silently never runs.
    '/TR', `"${exePath}"`,
    '/SC', 'ONLOGON',
    '/RL', 'HIGHEST',
    // Overwrite: without /F an upgrade leaves the previous task pointing at the old
    // binary, and the machine quietly starts the wrong version after a reboot.
    '/F',
  ];
}

const defaultRun = (cmd, args) => new Promise((resolve, reject) => {
  execFile(cmd, args, (err, stdout) => (err ? reject(err) : resolve(stdout)));
});

/**
 * Make sure the agent comes back on its own after a reboot.
 *
 * A printer bridge that waits for someone to double-click it is an inconvenience.
 * A HUB that does is useless: the power cut and the internet outage are usually the
 * same event, so the one moment the shop needs its local server is the moment nobody
 * has logged into the counter PC yet.
 *
 * Fails OPEN. A locked-down machine that refuses the task registration still gets a
 * working agent for this session — it just will not come back by itself, which is
 * exactly today's behaviour and no worse.
 */
export async function ensureAutostart({ platform = process.platform, exePath = process.execPath, run = defaultRun } = {}) {
  if (platform !== 'win32') return { ok: true, skipped: 'not-windows' };
  try {
    await run('schtasks', buildRegisterArgs(exePath));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}
```

- [ ] **Step 4: Run the test and watch it pass**

Run: `cd print-agent-desktop && node --test test/autostart.test.js`
Expected: PASS, 6 tests.

- [ ] **Step 5: Call it when the agent launches**

In `print-agent-desktop/src/main.js`, add the import:

```javascript
import { ensureAutostart } from './autostart.js';
```

and inside `launchAgent()`, immediately after `startAgent();`:

```javascript
  // Best-effort, fire-and-forget: the agent must start whether or not the machine
  // lets us register a boot task.
  ensureAutostart().then((r) => {
    if (r.skipped) return;
    console.log(r.ok ? '[main] Autostart registered.' : `[main] Autostart not registered: ${r.error}`);
  });
```

- [ ] **Step 6: Verify the whole agent suite still passes**

Run: `cd print-agent-desktop && npm test`
Expected: PASS. Record the test count — it is the baseline for later tasks.

- [ ] **Step 7: Commit**

```bash
git add print-agent-desktop/src/autostart.js print-agent-desktop/test/autostart.test.js print-agent-desktop/src/main.js
git commit -m "feat(hub): the agent comes back by itself after a power cut

Nothing in installer/ has ever registered a Startup shortcut, scheduled task or
service, so the agent returns only when a person starts it. That is survivable
for a printer bridge and fatal for a hub: the power cut and the internet outage
are usually the same event, so the one moment a shop needs its local server is
the moment nobody has logged into the counter PC yet.

An ONLOGON scheduled task, registered with /F so an upgrade repoints it instead
of leaving a task aimed at the old binary. The exe path is quoted because the
default install lives under Program Files and schtasks would otherwise register
'C:\\Program' and never run.

Fails open. A hardened machine that refuses the registration still gets a
working agent for this session — no worse than today."
```

---

### Task 3: The cloud publishes the dashboard build

> **WARNING — the code in this task as written carries two Critical defects, found in review and
> fixed in commit `20c69a9d`. Do not re-execute this task from the code blocks below.**
>
> 1. `resolveBundleFile` checks containment lexically. `path.resolve` does not resolve symlinks, so a
>    symlink inside the bundle directory pointing outside it passes the check and `res.sendFile`
>    streams the target — on an unauthenticated endpoint. The fix resolves real paths on both sides
>    before re-applying the `root + path.sep` test.
> 2. `buildManifest` re-walks and SHA-256s all 175 files on every request: ~21.5ms of blocked event
>    loop, uncached, unauthenticated, on the one process serving every tenant. The fix caches on a
>    statSync-only mtime signature and adds per-route rate limiters.
>
> The tests below are also insufficient: weakening `root + path.sep` to bare `root` — reintroducing
> the prefix-sibling hole — leaves all five passing. See the final state of
> `server/src/controllers/dashboardBundle.controller.js` and its test file for what shipped.


The hub serves the real dashboard, so it needs to fetch it. A manifest of files with hashes, and the files themselves — no archive format, because the agent is packaged with `pkg` and must not gain a dependency. Measured in the spike: 175 files, 5.2 MB raw.

**Files:**
- Create: `server/src/controllers/dashboardBundle.controller.js`
- Create: `server/src/controllers/dashboardBundle.test.js`
- Modify: `server/src/routes/pairing.routes.js` (mount on `publicPairingRouter`, beside `/version`)

**Interfaces:**
- Consumes: nothing.
- Produces: `GET /api/v1/print-agent/dashboard-bundle/manifest` → `{ version: string, files: [{ path, sha256, size }] }`; `GET /api/v1/print-agent/dashboard-bundle/file?path=<relative>` → the file bytes.

- [ ] **Step 1: Write the failing test**

```javascript
// server/src/controllers/dashboardBundle.test.js
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildManifest, resolveBundleFile } from './dashboardBundle.controller.js';

let dir;

describe('dashboardBundle — buildManifest', () => {
  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-bundle-'));
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), '<html>hi</html>');
    fs.writeFileSync(path.join(dir, 'assets', 'app.js'), 'console.log(1)');
  });
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('lists every file with a hash and a size', () => {
    const m = buildManifest(dir);
    const paths = m.files.map((f) => f.path).sort();
    assert.deepEqual(paths, ['assets/app.js', 'index.html']);
    for (const f of m.files) {
      assert.match(f.sha256, /^[0-9a-f]{64}$/);
      assert.ok(f.size > 0);
    }
  });

  test('the version changes when any file changes, so a stale hub is detectable', () => {
    const before1 = buildManifest(dir).version;
    fs.writeFileSync(path.join(dir, 'index.html'), '<html>changed</html>');
    assert.notEqual(buildManifest(dir).version, before1);
  });

  test('a missing dist directory yields an empty manifest rather than throwing', () => {
    const m = buildManifest(path.join(dir, 'does-not-exist'));
    assert.deepEqual(m.files, []);
  });

  // In the same describe as buildManifest on purpose: a sibling describe's tests run
  // AFTER this one's `after` hook has deleted the fixture directory.
  test('resolveBundleFile resolves a normal path', () => {
    assert.equal(resolveBundleFile(dir, 'assets/app.js'), path.join(dir, 'assets/app.js'));
  });

  test('resolveBundleFile refuses to escape the bundle directory', () => {
    for (const evil of ['../../../etc/passwd', '/etc/passwd', 'assets/../../secret', '..\\..\\win.ini']) {
      assert.equal(resolveBundleFile(dir, evil), null, `must refuse ${evil}`);
    }
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && node --test src/controllers/dashboardBundle.test.js`
Expected: FAIL — cannot find `./dashboardBundle.controller.js`

- [ ] **Step 3: Implement it**

```javascript
// server/src/controllers/dashboardBundle.controller.js
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/**
 * Where the built dashboard lives on this server. Configurable because the API and
 * the static site are not always deployed side by side.
 */
export const BUNDLE_DIR = process.env.DASHBOARD_BUNDLE_DIR
  || path.resolve(process.cwd(), '../client/dist');

function walk(root, dir = root, out = []) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(root, full, out);
    else if (e.isFile()) out.push(full);
  }
  return out;
}

/**
 * Every file in the built dashboard, with a hash so the agent can fetch only what
 * changed, and one version over the whole set so a hub can tell it is stale.
 *
 * A manifest plus per-file GETs rather than a tarball: the agent is packaged with
 * `pkg` and cannot take an archive dependency, and 175 files over keep-alive once
 * per deploy is cheap. It also makes each file individually verifiable and the
 * download resumable.
 */
export function buildManifest(dir = BUNDLE_DIR) {
  const files = walk(dir).map((full) => {
    const buf = fs.readFileSync(full);
    return {
      path: path.relative(dir, full).split(path.sep).join('/'),
      sha256: crypto.createHash('sha256').update(buf).digest('hex'),
      size: buf.length,
    };
  }).sort((a, b) => a.path.localeCompare(b.path));

  const version = crypto.createHash('sha256')
    .update(files.map((f) => `${f.path}:${f.sha256}`).join('\n'))
    .digest('hex').slice(0, 16);

  return { version, files };
}

/**
 * Turn a requested relative path into an absolute one, or null if it tries to leave
 * the bundle. This endpoint is unauthenticated, so path traversal here would read
 * arbitrary files off the API server.
 */
export function resolveBundleFile(dir, rel) {
  if (typeof rel !== 'string' || !rel) return null;
  if (rel.includes('\0') || rel.includes('\\')) return null;
  const abs = path.resolve(dir, rel);
  const root = path.resolve(dir);
  if (abs !== root && !abs.startsWith(root + path.sep)) return null;
  return abs;
}

export function getBundleManifest(_req, res) {
  res.json(buildManifest());
}

export function getBundleFile(req, res) {
  const abs = resolveBundleFile(BUNDLE_DIR, req.query.path);
  if (!abs) return res.status(400).json({ error: 'bad path' });
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return res.status(404).json({ error: 'not found' });
  res.sendFile(abs);
}
```

- [ ] **Step 4: Run the test and watch it pass**

Run: `cd server && node --test src/controllers/dashboardBundle.test.js`
Expected: PASS, 5 tests.

- [ ] **Step 5: Mount the routes**

In `server/src/routes/pairing.routes.js`, add to the imports:

```javascript
import { getBundleManifest, getBundleFile } from '../controllers/dashboardBundle.controller.js';
```

and beside the existing `publicPairingRouter.get('/version', getAgentVersion);`:

```javascript
/**
 * The dashboard build, for a hub to serve during an outage. Unauthenticated for the
 * same reason /version is: an agent needs it before it can prove anything, and the
 * contents are the public dashboard bundle that any browser can already download.
 */
publicPairingRouter.get('/dashboard-bundle/manifest', getBundleManifest);
publicPairingRouter.get('/dashboard-bundle/file', getBundleFile);
```

- [ ] **Step 6: Verify against the real build**

Run:
```bash
cd client && npm run build && cd ../server && \
  DASHBOARD_BUNDLE_DIR=../client/dist node -e "
import('./src/controllers/dashboardBundle.controller.js').then(m => {
  const x = m.buildManifest('../client/dist');
  console.log('version', x.version, 'files', x.files.length);
});"
```
Expected: around 175 files and a 16-character version.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/dashboardBundle.controller.js \
        server/src/controllers/dashboardBundle.test.js server/src/routes/pairing.routes.js
git commit -m "feat(hub): publish the dashboard build for an agent to serve

The hub serves the real dashboard rather than a second POS UI, so it has to get
a copy. A manifest of files with hashes plus per-file GETs, not a tarball: the
agent is packaged with pkg and must not gain an archive dependency, 175 files
over keep-alive once per deploy is cheap, and it makes each file individually
verifiable and the download resumable.

The version is a hash over every file's hash, which is what lets a hub notice
its copy is older than what the cloud is running and refuse to serve it.

resolveBundleFile refuses anything that escapes the bundle directory. The route
is unauthenticated for the same reason /print-agent/version is, so traversal
here would read arbitrary files off the API server."
```

---

### Task 4: The hub role — config, designation, and one hub per shop

Exactly one machine may be the hub. Two op-logs would split a shop in half, and the repo already has the lesson: five copies of the agent printed every ticket five times at Jalaram. The cloud designates the hub, rather than the agents electing one — it is authoritative, needs no LAN protocol, and matches how Petpooja's Bridge Server is configured.

**Files:**
- Modify: `server/src/models/Restaurant.js` (add `hub` to `flags` and a `hub` subdoc)
- Create: `server/src/controllers/hubDesignation.controller.js`
- Create: `server/src/controllers/hubDesignation.test.js`
- Modify: `server/src/routes/restaurant.routes.js:70` area (add the two routes)
- Modify: `print-agent-desktop/src/config.js` (`DEFAULT_CONFIG.hub`)

**Interfaces:**
- Consumes: `getPrintAgentStatus` from Task 1 (for `lanAddresses`).
- Produces: `GET /restaurants/me/hub` → `{ enabled, agentId, port, lanAddresses, hubUrl }`; `PUT /restaurants/me/hub` `{ agentId, port? }` → same shape. Agent config gains `hub: { enabled, port }`.

- [ ] **Step 1: Write the failing test**

```javascript
// server/src/controllers/hubDesignation.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { pickHubUrl } from './hubDesignation.controller.js';

describe('hubDesignation — pickHubUrl', () => {
  const agents = [
    { agentId: 'a-1', lanAddresses: ['192.168.0.10'], connected: true },
    { agentId: 'a-2', lanAddresses: ['192.168.0.20', '10.8.0.2'], connected: true },
  ];

  test('builds the URL from the designated agent', () => {
    assert.equal(pickHubUrl(agents, { agentId: 'a-2', port: 7180 }), 'http://192.168.0.20:7180');
  });

  test('prefers a private 192.168/10/172.16 address over anything else', () => {
    const a = [{ agentId: 'x', lanAddresses: ['100.64.0.1', '192.168.1.5'], connected: true }];
    assert.equal(pickHubUrl(a, { agentId: 'x', port: 7180 }), 'http://192.168.1.5:7180');
  });

  test('no designation means no hub', () => {
    assert.equal(pickHubUrl(agents, null), null);
    assert.equal(pickHubUrl(agents, { agentId: null, port: 7180 }), null);
  });

  test('a designated agent that never reported an address yields no URL', () => {
    assert.equal(pickHubUrl([{ agentId: 'a-3', lanAddresses: [], connected: true }], { agentId: 'a-3', port: 7180 }), null);
  });

  test('a designation pointing at an agent that no longer exists yields no URL', () => {
    assert.equal(pickHubUrl(agents, { agentId: 'gone', port: 7180 }), null);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && node --test src/controllers/hubDesignation.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Add the model fields**

In `server/src/models/Restaurant.js`, inside `flags`:

```javascript
      /** The LAN hub (offline Phase 2). Off everywhere until switched on per outlet —
       *  see docs/superpowers/specs/2026-09-02-offline-hub-design.md §14. */
      offlineHub: { type: Boolean, default: false },
```

and as a top-level field beside `printAgents`:

```javascript
    /**
     * Which paired agent acts as the shop's offline hub, and on what port.
     *
     * Exactly ONE, designated here rather than elected on the LAN. Two hubs would
     * mean two op-logs and a shop split in half at the end of the shift; the same
     * shape as the bug where five copies of the agent printed every ticket five
     * times. Designating from the cloud is authoritative, needs no LAN election
     * protocol, and matches how comparable products are configured at install.
     */
    hub: {
      agentId: { type: String, default: null },
      port: { type: Number, default: 7180 },
      designatedAt: { type: Date, default: null },
    },
```

- [ ] **Step 4: Implement the controller**

```javascript
// server/src/controllers/hubDesignation.controller.js
import Restaurant from '../models/Restaurant.js';

const AGENT_STALE_MS = 90_000;

/** Private ranges first: a shop tablet can reach 192.168.x.x, not a VPN or carrier-NAT address. */
function preferPrivate(addresses) {
  const isPrivate = (a) => /^192\.168\./.test(a) || /^10\./.test(a)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(a);
  return addresses.find(isPrivate) || addresses[0] || null;
}

/**
 * The URL a tablet should navigate to, or null if there is nowhere to go.
 *
 * Returning null is a normal answer, not an error: no designated hub, a hub that has
 * never reported an address, and a designation pointing at an unpaired agent all mean
 * the same thing to a client — stay in Phase 1 device-only mode.
 */
export function pickHubUrl(agents, hub) {
  if (!hub?.agentId) return null;
  const agent = (agents || []).find((a) => a.agentId === hub.agentId);
  if (!agent) return null;
  const address = preferPrivate(agent.lanAddresses || []);
  if (!address) return null;
  return `http://${address}:${hub.port || 7180}`;
}

function shape(r) {
  const now = Date.now();
  const agents = (r.printAgents || []).map((a) => ({
    agentId: a.agentId || null,
    deviceLabel: a.deviceLabel || null,
    lanAddresses: a.lanAddresses || [],
    connected: !!(a.lastSeenAt && now - new Date(a.lastSeenAt).getTime() < AGENT_STALE_MS),
  }));
  return {
    enabled: !!r.flags?.offlineHub,
    agentId: r.hub?.agentId || null,
    port: r.hub?.port || 7180,
    agents,
    hubUrl: r.flags?.offlineHub ? pickHubUrl(agents, r.hub) : null,
  };
}

export async function getHub(req, res, next) {
  try {
    const r = await Restaurant.findById(req.user.restaurantId).select('flags hub printAgents').lean();
    if (!r) return res.status(404).json({ error: 'Restaurant not found' });
    res.json(shape(r));
  } catch (err) { next(err); }
}

export async function setHub(req, res, next) {
  try {
    const agentId = req.body?.agentId ? String(req.body.agentId).slice(0, 200) : null;
    const port = Number(req.body?.port) || 7180;
    if (port < 1024 || port > 65535) return res.status(400).json({ error: 'port must be between 1024 and 65535' });

    const r = await Restaurant.findById(req.user.restaurantId).select('flags hub printAgents');
    if (!r) return res.status(404).json({ error: 'Restaurant not found' });
    if (agentId && !(r.printAgents || []).some((a) => a.agentId === agentId)) {
      return res.status(400).json({ error: 'That device is not paired with this restaurant' });
    }
    r.hub = { agentId, port, designatedAt: agentId ? new Date() : null };
    await r.save();
    res.json(shape(r.toObject()));
  } catch (err) { next(err); }
}
```

- [ ] **Step 5: Run the test and watch it pass**

Run: `cd server && node --test src/controllers/hubDesignation.test.js`
Expected: PASS, 5 tests.

- [ ] **Step 6: Mount the routes**

In `server/src/routes/restaurant.routes.js`, beside the print-agent status route:

```javascript
import { getHub, setHub } from '../controllers/hubDesignation.controller.js';
```

```javascript
router.get('/me/hub', requireRestaurant, getHub);
router.put('/me/hub', requireOwnerOrManager, setHub);
```

- [ ] **Step 7: Add the agent's own config slot**

In `print-agent-desktop/src/config.js`, extend `DEFAULT_CONFIG`:

```javascript
const DEFAULT_CONFIG = {
  serverUrl: process.env.RESTROBOMB_SERVER_URL || process.env.RESTROBOMB_DEFAULT_SERVER_URL || 'https://app.restrobomb.com',
  agentToken: '',
  printer: { type: 'windows', name: '', ip: '', port: 9100 },
  /**
   * Whether this machine acts as the shop's offline hub. The CLOUD decides — the
   * agent caches the last answer here so it can still take the role after a power
   * cut, when nothing can be asked.
   */
  hub: { enabled: false, port: 7180, bundleVersion: null },
};
```

- [ ] **Step 8: Commit**

```bash
git add server/src/models/Restaurant.js server/src/controllers/hubDesignation.controller.js \
        server/src/controllers/hubDesignation.test.js server/src/routes/restaurant.routes.js \
        print-agent-desktop/src/config.js
git commit -m "feat(hub): one machine is the hub, and the cloud says which

Two hubs would mean two op-logs and a shop split in half at the end of a shift
— the same shape as five copies of the agent printing every ticket five times.
So the designation lives on the restaurant, not in a LAN election: it is
authoritative, needs no discovery protocol to get right, and matches how
comparable products are configured at install time.

pickHubUrl returns null for every 'there is nowhere to go' case — no
designation, no reported address, a designation pointing at an agent that was
unpaired — because they all mean the same thing to a tablet: stay in device-only
mode. Private ranges are preferred over VPN and carrier-NAT addresses, which a
shop tablet cannot reach.

Off everywhere behind flags.offlineHub."
```

---

### Task 5: The agent downloads and stores the bundle

**Files:**
- Create: `print-agent-desktop/src/bundleStore.js`
- Create: `print-agent-desktop/test/bundleStore.test.js`

**Interfaces:**
- Consumes: `GET /print-agent/dashboard-bundle/manifest` and `/file` from Task 3.
- Produces: `syncBundle({ serverUrl, dir, fetchImpl }): Promise<{ version, downloaded, skipped, dir }>` and `readLocalVersion(dir): string | null` from `print-agent-desktop/src/bundleStore.js`.

- [ ] **Step 1: Write the failing test**

```javascript
// print-agent-desktop/test/bundleStore.test.js
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { syncBundle, readLocalVersion } from '../src/bundleStore.js';

let dir;
const MANIFEST = {
  version: 'v1abc',
  files: [
    // sha256 of "hello"
    { path: 'index.html', sha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824', size: 5 },
  ],
};

const fakeFetch = (manifest, body = 'hello', log = []) => async (url) => {
  log.push(url);
  if (url.includes('/manifest')) return { ok: true, json: async () => manifest };
  return { ok: true, arrayBuffer: async () => new TextEncoder().encode(body).buffer };
};

describe('bundleStore — syncBundle', () => {
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubbundle-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('downloads every file and records the version', async () => {
    const res = await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: fakeFetch(MANIFEST) });
    assert.equal(res.version, 'v1abc');
    assert.equal(res.downloaded, 1);
    assert.equal(fs.readFileSync(path.join(dir, 'files', 'index.html'), 'utf8'), 'hello');
    assert.equal(readLocalVersion(dir), 'v1abc');
  });

  test('a second sync at the same version downloads nothing', async () => {
    await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: fakeFetch(MANIFEST) });
    const res = await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: fakeFetch(MANIFEST) });
    assert.equal(res.skipped, true);
    assert.equal(res.downloaded, 0);
  });

  test('a file whose hash does not match is rejected, and the version is NOT recorded', async () => {
    const res = await syncBundle({
      serverUrl: 'https://x', dir,
      fetchImpl: fakeFetch(MANIFEST, 'TAMPERED'),
    });
    assert.equal(res.error, 'hash-mismatch');
    assert.equal(readLocalVersion(dir), null, 'a half-written bundle must never look complete');
  });

  test('a manifest path that escapes the directory is refused', async () => {
    const evil = { version: 'v2', files: [{ path: '../../escape.js', sha256: 'x'.repeat(64), size: 1 }] };
    const res = await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: fakeFetch(evil) });
    assert.equal(res.error, 'bad-path');
    assert.ok(!fs.existsSync(path.join(dir, '..', '..', 'escape.js')));
  });

  test('an unreachable server leaves whatever was already there', async () => {
    await syncBundle({ serverUrl: 'https://x', dir, fetchImpl: fakeFetch(MANIFEST) });
    const res = await syncBundle({
      serverUrl: 'https://x', dir,
      fetchImpl: async () => { throw new Error('ENOTFOUND'); },
    });
    assert.equal(res.error, 'unreachable');
    assert.equal(readLocalVersion(dir), 'v1abc', 'the previous good bundle must survive');
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd print-agent-desktop && node --test test/bundleStore.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement it**

```javascript
// print-agent-desktop/src/bundleStore.js
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const VERSION_FILE = 'VERSION';
const FILES_DIR = 'files';

/** The version of the bundle on disk, or null if there is not a complete one. */
export function readLocalVersion(dir) {
  try { return fs.readFileSync(path.join(dir, VERSION_FILE), 'utf8').trim() || null; }
  catch { return null; }
}

function safeJoin(root, rel) {
  if (typeof rel !== 'string' || !rel || rel.includes('\0') || rel.includes('\\')) return null;
  const abs = path.resolve(root, rel);
  if (abs !== root && !abs.startsWith(root + path.sep)) return null;
  return abs;
}

/**
 * Fetch the dashboard build so the hub can serve it during an outage.
 *
 * The VERSION file is written LAST and only after every file has been verified, so a
 * download interrupted by the power cut that caused the outage leaves an incomplete
 * bundle that readLocalVersion reports as absent. A hub would rather serve nothing
 * than serve half a POS.
 *
 * Every file is checked against the hash in the manifest. The bundle is what staff
 * will be running the till on for the length of an outage; a corrupted or substituted
 * asset is not something to discover mid-service.
 */
export async function syncBundle({ serverUrl, dir, fetchImpl = fetch }) {
  const filesRoot = path.resolve(dir, FILES_DIR);
  let manifest;
  try {
    const res = await fetchImpl(`${serverUrl}/api/v1/print-agent/dashboard-bundle/manifest`);
    if (!res.ok) return { error: 'unreachable', version: readLocalVersion(dir) };
    manifest = await res.json();
  } catch {
    return { error: 'unreachable', version: readLocalVersion(dir) };
  }

  if (manifest.version && manifest.version === readLocalVersion(dir)) {
    return { version: manifest.version, downloaded: 0, skipped: true, dir };
  }

  fs.mkdirSync(filesRoot, { recursive: true });
  let downloaded = 0;
  for (const file of manifest.files || []) {
    const abs = safeJoin(filesRoot, file.path);
    if (!abs) return { error: 'bad-path', version: readLocalVersion(dir) };
    let buf;
    try {
      const res = await fetchImpl(
        `${serverUrl}/api/v1/print-agent/dashboard-bundle/file?path=${encodeURIComponent(file.path)}`
      );
      if (!res.ok) return { error: 'unreachable', version: readLocalVersion(dir) };
      buf = Buffer.from(await res.arrayBuffer());
    } catch {
      return { error: 'unreachable', version: readLocalVersion(dir) };
    }
    if (crypto.createHash('sha256').update(buf).digest('hex') !== file.sha256) {
      return { error: 'hash-mismatch', version: readLocalVersion(dir) };
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, buf);
    downloaded += 1;
  }

  // Last, and only now: this is what makes the bundle count as complete.
  fs.writeFileSync(path.join(dir, VERSION_FILE), manifest.version);
  return { version: manifest.version, downloaded, skipped: false, dir };
}
```

- [ ] **Step 4: Run the test and watch it pass**

Run: `cd print-agent-desktop && node --test test/bundleStore.test.js`
Expected: PASS, 5 tests.

- [ ] **Step 5: Commit**

```bash
git add print-agent-desktop/src/bundleStore.js print-agent-desktop/test/bundleStore.test.js
git commit -m "feat(hub): the agent keeps a verified copy of the dashboard

The VERSION file is written last, and only once every file has been verified,
so a download interrupted by the same power cut that caused the outage leaves a
bundle that reads as absent. A hub would rather serve nothing than half a POS.

Every file is checked against the manifest hash. This bundle is what staff run
the till on for the length of an outage — a corrupted or substituted asset is
not something to find out about mid-service. A manifest path that escapes the
bundle directory is refused outright.

An unreachable server is not an error worth destroying state over: the previous
good bundle stays exactly where it is."
```

---

### Task 6: The hub serves the page

**Files:**
- Create: `print-agent-desktop/src/hub/server.js`
- Create: `print-agent-desktop/test/hubServer.test.js`
- Modify: `print-agent-desktop/src/main.js` (start it when the role is on)

**Interfaces:**
- Consumes: `readLocalVersion` from Task 5.
- Produces: `startHubServer({ port, bundleDir, info, listen }): Promise<{ port, close }>` from `print-agent-desktop/src/hub/server.js`. Serves `GET /__hub`, the bundle, and an SPA fallback.

- [ ] **Step 1: Write the failing test**

```javascript
// print-agent-desktop/test/hubServer.test.js
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startHubServer } from '../src/hub/server.js';

let dir, hub, base;

describe('hub server', () => {
  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubsrv-'));
    fs.mkdirSync(path.join(dir, 'files', 'assets'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'VERSION'), 'v9');
    fs.writeFileSync(path.join(dir, 'files', 'index.html'), '<html>POS</html>');
    fs.writeFileSync(path.join(dir, 'files', 'assets', 'app.js'), 'console.log(1)');
    hub = await startHubServer({
      port: 0, bundleDir: dir,
      info: () => ({ hubId: 'h-1', restaurantId: 'r-1', cloudReachable: false }),
    });
    base = `http://127.0.0.1:${hub.port}`;
  });
  after(async () => hub?.close());

  test('/__hub identifies the hub and the bundle it holds', async () => {
    const res = await fetch(`${base}/__hub`);
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.hubId, 'h-1');
    assert.equal(body.bundleVersion, 'v9');
    assert.equal(body.cloudReachable, false);
  });

  test('serves the bundle', async () => {
    assert.match(await (await fetch(`${base}/`)).text(), /POS/);
    assert.equal(await (await fetch(`${base}/assets/app.js`)).text(), 'console.log(1)');
  });

  test('stamps index.html with a synchronous marker — a probe would resolve too late', async () => {
    const html = await (await fetch(`${base}/`)).text();
    assert.match(html, /window\.__RB_HUB__=/);
    const json = JSON.parse(html.match(/window\.__RB_HUB__=(\{.*?\});<\/script>/)[1]);
    assert.equal(json.hub, true);
    assert.equal(json.bundleVersion, 'v9');
  });

  test('escapes </script> in the marker so a hub value cannot break out of the tag', async () => {
    const h = await startHubServer({
      port: 0, bundleDir: dir, info: () => ({ hubId: '</script><img src=x onerror=alert(1)>' }),
    });
    try {
      const html = await (await fetch(`http://127.0.0.1:${h.port}/`)).text();
      assert.ok(!html.includes('</script><img'), 'the marker must not be able to close its own tag');
    } finally { await h.close(); }
  });

  test('an unknown path falls back to index.html — the dashboard is a client-routed SPA', async () => {
    const res = await fetch(`${base}/spot-map`);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /POS/);
  });

  test('a real asset that is missing 404s rather than returning HTML', async () => {
    // Returning index.html for a missing .js makes the browser report a syntax
    // error in the bundle, which is a miserable thing to debug at a counter.
    assert.equal((await fetch(`${base}/assets/gone.js`)).status, 404);
  });

  test('refuses to escape the bundle directory', async () => {
    // Percent-encoded: fetch normalises a literal `..` away before it is sent, so a
    // raw `/assets/../../VERSION` would test the client, not the server.
    const res = await fetch(`${base}/assets/%2e%2e/%2e%2e/VERSION`);
    assert.notEqual((await res.text()).trim(), 'v9');
  });

  test('a hub with no complete bundle says so instead of serving a blank page', async () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-hubempty-'));
    const h = await startHubServer({ port: 0, bundleDir: empty, info: () => ({}) });
    try {
      const res = await fetch(`http://127.0.0.1:${h.port}/`);
      assert.equal(res.status, 503);
      assert.match(await res.text(), /not ready/i);
    } finally { await h.close(); fs.rmSync(empty, { recursive: true, force: true }); }
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd print-agent-desktop && node --test test/hubServer.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement it**

```javascript
// print-agent-desktop/src/hub/server.js
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { readLocalVersion } from '../bundleStore.js';

/** Files the browser must get byte-for-byte, never an SPA fallback. */
const ASSET_EXT = new Set(['.js', '.mjs', '.css', '.json', '.png', '.jpg', '.jpeg', '.svg',
  '.ico', '.woff', '.woff2', '.webmanifest', '.map', '.txt']);

/**
 * The hub's page and API server, on 0.0.0.0 so tablets on the shop LAN can reach it.
 *
 * It serves the PAGE, not just an API, and that is the whole design. An HTTPS page is
 * blocked from calling http://192.168.x.x as mixed content, so a device cannot simply
 * re-point its API calls at the LAN — it has to NAVIGATE here. Once it has, everything
 * it asks for is same-origin and the browser stops objecting.
 */
export async function startHubServer({ port = 7180, bundleDir, info = () => ({}), host = '0.0.0.0' }) {
  const app = express();
  const filesRoot = path.resolve(bundleDir, 'files');

  const describeHub = () => ({ ...info(), bundleVersion: readLocalVersion(bundleDir), hub: true });

  // Readable as an API too, but the page marker below is what the client actually
  // uses. Deliberately before the static handler so a bundle can never shadow it.
  app.get('/__hub', (_req, res) => res.json(describeHub()));

  /**
   * Stamp the served index.html with a SYNCHRONOUS marker.
   *
   * The client computes its API base URL when its axios module first loads, which
   * happens during the import graph — before any promise could resolve. So the hub
   * cannot be discovered by probing: anything async is already too late. Since the hub
   * is the thing serving the page, it simply says so in the page.
   */
  const sendIndex = (res) => {
    const index = path.join(filesRoot, 'index.html');
    if (!fs.existsSync(index)) return res.status(503).type('text/plain').send('Hub not ready');
    const html = fs.readFileSync(index, 'utf8').replace(
      '</head>',
      `<script>window.__RB_HUB__=${JSON.stringify(describeHub()).replace(/</g, '\\u003c')};</script></head>`,
    );
    res.type('text/html').send(html);
  };

  app.use((req, res, next) => {
    if (!readLocalVersion(bundleDir)) {
      return res.status(503).type('text/plain').send('Hub not ready — the dashboard has not been downloaded yet.');
    }
    next();
  });

  // index.html always goes through sendIndex so it carries the marker — express.static
  // would otherwise serve the unstamped file for "/".
  app.get('/', (_req, res) => sendIndex(res));
  app.use(express.static(filesRoot, { index: false, fallthrough: true }));

  // SPA fallback for client routes only. A missing .js must 404 rather than receive
  // index.html, or the browser reports a syntax error inside the bundle — a miserable
  // thing to debug standing at a counter mid-outage.
  app.use((req, res) => {
    if (ASSET_EXT.has(path.extname(req.path).toLowerCase())) {
      return res.status(404).type('text/plain').send('not found');
    }
    sendIndex(res);
  });

  const server = await new Promise((resolve, reject) => {
    const s = app.listen(port, host, () => resolve(s));
    s.on('error', reject);
  });

  return {
    port: server.address().port,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
```

- [ ] **Step 4: Run the test and watch it pass**

Run: `cd print-agent-desktop && node --test test/hubServer.test.js`
Expected: PASS, 6 tests.

- [ ] **Step 5: Start it from main.js when the role is on**

In `print-agent-desktop/src/main.js`, add imports:

```javascript
import { readConfig, getAppDir } from './config.js';
import { startHubServer } from './hub/server.js';
import path from 'node:path';
```

and inside `launchAgent()`, after the `ensureAutostart()` call:

```javascript
  // The hub role is cached in config so the machine can still take it after a power
  // cut, when the cloud cannot be asked. Failing to bind must never stop printing.
  const cfg = readConfig();
  if (cfg.hub?.enabled) {
    const bundleDir = path.join(getAppDir(), 'bundle');

    // Start serving FIRST, then fetch. A hub with a bundle from the last deploy is
    // useful immediately; one that waits for a download is useless for as long as the
    // download takes, and the download is exactly what fails during an outage.
    startHubServer({
      port: cfg.hub.port || 7180,
      bundleDir,
      info: () => ({ hubId: cfg.agentToken ? 'agent' : null, cloudReachable: null }),
    })
      .then((h) => console.log(`[main] Hub serving on 0.0.0.0:${h.port}`))
      .catch((e) => console.log(`[main] Hub failed to start: ${e.message}`));

    const refreshBundle = () => syncBundle({ serverUrl: cfg.serverUrl, dir: bundleDir })
      .then((r) => {
        if (r.error) console.log(`[main] Bundle not refreshed: ${r.error} (holding ${r.version || 'nothing'})`);
        else if (r.skipped) console.log(`[main] Bundle up to date at ${r.version}`);
        else console.log(`[main] Bundle updated to ${r.version} (${r.downloaded} files)`);
      })
      .catch((e) => console.log(`[main] Bundle refresh failed: ${e.message}`));

    refreshBundle();
    // Hourly. The bundle only changes on a deploy, and a hub that checks constantly
    // is load on an already-strained cluster for no benefit.
    setInterval(refreshBundle, 60 * 60 * 1000).unref?.();
  }
```

Add `syncBundle` to the imports at the top of `main.js`:

```javascript
import { syncBundle } from './bundleStore.js';
```

- [ ] **Step 6: Run the whole agent suite**

Run: `cd print-agent-desktop && npm test`
Expected: PASS, and the count is the Task 2 baseline plus the new tests.

- [ ] **Step 7: Commit**

```bash
git add print-agent-desktop/src/hub/server.js print-agent-desktop/test/hubServer.test.js print-agent-desktop/src/main.js
git commit -m "feat(hub): the counter PC serves the POS to the shop's LAN

Serving the PAGE rather than only an API is the whole design. An HTTPS page is
blocked from calling http://192.168.x.x as mixed content, so a tablet cannot
re-point its API calls at the LAN the way the old Phase 2 plan assumed — it has
to navigate here. Once it has, everything it asks for is same-origin and the
browser stops objecting.

A missing asset 404s instead of receiving the SPA fallback. Handing index.html
back for a missing .js makes the browser report a syntax error inside the
bundle, which is a miserable thing to debug standing at a counter mid-outage.

A hub with no complete bundle answers 503 with a plain sentence rather than a
blank page, and failing to bind never stops the agent printing."
```

---

### Task 7: The client knows it is on a hub

**Files:**
- Create: `client/src/services/hubOrigin.js`
- Create: `client/src/services/__tests__/hubOrigin.test.js`
- Modify: `client/src/api/axiosInstance.js:9` (the `baseURL` constant)
- Modify: `client/src/hooks/useSocket.js:7` (the `SOCKET_URL` constant)

**Interfaces:**
- Consumes: the `window.__RB_HUB__` marker stamped into `index.html` by Task 6.
- Produces: `isHubOrigin(): boolean`, `hubInfo(): object | null`, `apiBaseUrl(builtIn): string`, `socketUrl(builtIn): string` from `client/src/services/hubOrigin.js`.

**Why this reads a global rather than probing:** `main.jsx` imports `connectionStore` for its side effects, which pulls in `axiosInstance`, which computes `baseURL` while the import graph is still loading. Nothing asynchronous can resolve before that. Since the hub is the thing serving the page, it stamps the answer into the HTML and the client reads it synchronously.

- [ ] **Step 1: Write the failing test**

```javascript
// client/src/services/__tests__/hubOrigin.test.js
import { describe, it, expect, beforeEach, afterEach } from 'vitest';

const BUILT_IN = 'https://api.restrobomb.com/api/v1';

/** Fresh module each time — the marker is read once at load, which is the whole point. */
async function loadWith(marker) {
  if (marker === undefined) delete window.__RB_HUB__;
  else window.__RB_HUB__ = marker;
  vi.resetModules();
  return import('../hubOrigin.js');
}

describe('hubOrigin', () => {
  afterEach(() => { delete window.__RB_HUB__; });

  it('uses the built-in cloud base URL when there is no marker', async () => {
    const m = await loadWith(undefined);
    expect(m.isHubOrigin()).toBe(false);
    expect(m.apiBaseUrl(BUILT_IN)).toBe(BUILT_IN);
    expect(m.socketUrl(BUILT_IN)).toBe('https://api.restrobomb.com');
  });

  it('points at the current origin when the hub stamped the page', async () => {
    const m = await loadWith({ hub: true, hubId: 'h-1', bundleVersion: 'v9' });
    expect(m.isHubOrigin()).toBe(true);
    expect(m.apiBaseUrl(BUILT_IN)).toBe(`${window.location.origin}/api/v1`);
    expect(m.socketUrl(BUILT_IN)).toBe(window.location.origin);
    expect(m.hubInfo().bundleVersion).toBe('v9');
  });

  it('a marker without hub:true is ignored', async () => {
    const m = await loadWith({ hubId: 'h-1' });
    expect(m.isHubOrigin()).toBe(false);
    expect(m.apiBaseUrl(BUILT_IN)).toBe(BUILT_IN);
  });

  it('a non-object marker is ignored rather than throwing', async () => {
    for (const junk of ['yes', 0, null, []]) {
      const m = await loadWith(junk);
      expect(m.isHubOrigin()).toBe(false);
    }
  });
});
```

Add `vi` to the vitest import at the top of that file: `import { describe, it, expect, afterEach, vi } from 'vitest';`

- [ ] **Step 2: Run it and watch it fail**

Run: `cd client && npx vitest run src/services/__tests__/hubOrigin.test.js`
Expected: FAIL — cannot resolve `../hubOrigin.js`

- [ ] **Step 3: Implement it**

```javascript
// client/src/services/hubOrigin.js
/**
 * Is this page being served by the shop's offline hub rather than the cloud?
 *
 * The dashboard's API base URL is baked in at build time, which is fine until the
 * same build is served by a counter PC on the LAN — then every absolute cloud URL is
 * wrong and the app must talk to whoever served it.
 *
 * This is read SYNCHRONOUSLY from a marker the hub stamps into index.html, not
 * probed. axios computes its baseURL while the import graph is still loading, so a
 * promise could not possibly resolve in time; and the hub is the thing serving the
 * page, so it can simply say so. /__hub still exists as an API for anything that
 * wants to confirm later.
 */
function readMarker() {
  try {
    const m = typeof window !== 'undefined' ? window.__RB_HUB__ : null;
    if (!m || typeof m !== 'object' || Array.isArray(m) || m.hub !== true) return null;
    return m;
  } catch {
    return null;
  }
}

const hub = readMarker();

export function isHubOrigin() { return !!hub; }
export function hubInfo() { return hub; }

/** The API base to use: same-origin on a hub, the built-in value otherwise. */
export function apiBaseUrl(builtIn) {
  return hub ? `${window.location.origin}/api/v1` : builtIn;
}

/** The socket origin to use, derived the same way the app already derives it. */
export function socketUrl(builtIn) {
  if (hub) return window.location.origin;
  return builtIn.replace(/\/api\/v1.*$/, '');
}
```

- [ ] **Step 4: Run the test and watch it pass**

Run: `cd client && npx vitest run src/services/__tests__/hubOrigin.test.js`
Expected: PASS, 6 tests.

- [ ] **Step 5: Wire it into axios**

In `client/src/api/axiosInstance.js`, replace the `baseURL` constant (line 9) with:

```javascript
import { apiBaseUrl } from '../services/hubOrigin.js';

const BUILT_IN_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1';
const baseURL = apiBaseUrl(BUILT_IN_BASE);
```

- [ ] **Step 6: Wire it into the socket**

In `client/src/hooks/useSocket.js`, replace the `SOCKET_URL` constant (line 7) with:

```javascript
import { socketUrl } from '../services/hubOrigin.js';

const BUILT_IN_SOCKET = import.meta.env.VITE_SOCKET_URL
  || import.meta.env.VITE_API_BASE_URL?.replace(/\/api\/v1.*$/, '')
  || 'http://localhost:5000';
const SOCKET_URL = socketUrl(BUILT_IN_SOCKET);
```

- [ ] **Step 7: Skip PWA registration on a hub**

In `client/src/main.jsx`, guard the existing `registerPWA()` call — a LAN origin is not a secure context, so `navigator.serviceWorker` is `undefined` there and registration is meaningless:

```javascript
import { isHubOrigin } from './services/hubOrigin.js';
```

```javascript
const vapidSet = !!import.meta.env.VITE_VAPID_PUBLIC_KEY;
// Not on a hub: http://192.168.x.x is not a secure context, so navigator.serviceWorker
// does not exist there at all. Nothing to register, and nothing to warn about.
if (!isHubOrigin() && (import.meta.env.PROD || vapidSet)) {
  registerPWA();
}
```

- [ ] **Step 8: Verify the app still builds and the tests pass**

Run: `cd client && npx vitest run src/services/__tests__/hubOrigin.test.js && npm run build`
Expected: tests PASS, build exit 0.

- [ ] **Step 9: Commit**

```bash
git add client/src/services/hubOrigin.js client/src/services/__tests__/hubOrigin.test.js \
        client/src/api/axiosInstance.js client/src/hooks/useSocket.js client/src/main.jsx
git commit -m "feat(hub): the dashboard talks to whoever served it

VITE_API_BASE_URL is baked in at build time, which is fine until the same build
is served by a counter PC on the LAN — then every absolute cloud URL is wrong.

Read synchronously from a marker the hub stamps into index.html, NOT probed.
main.jsx imports connectionStore for its side effects, which pulls in
axiosInstance, which computes its baseURL while the import graph is still
loading — no promise could resolve in time. The hub is the thing serving the
page, so it simply says so in the page. /__hub remains as an API for anything
that wants to confirm later.

A marker without hub:true, or one that is not an object, is ignored: this value
comes from whoever served the page, and the app should not be steerable by a
stray global.

PWA registration is skipped on a hub. A LAN origin is not a secure context, so
navigator.serviceWorker is not merely unusable there, it is undefined."
```

---

### Task 8: The tablet moves itself to the hub

**Files:**
- Create: `client/src/services/hubSwitch.js`
- Create: `client/src/services/__tests__/hubSwitch.test.js`
- Modify: `client/src/store/connectionStore.js` (cache `hubUrl`, trigger the switch)

**Interfaces:**
- Consumes: `GET /restaurants/me/hub` (Task 4), `isHubOrigin` (Task 7).
- Produces: `buildHandoffUrl(hubUrl, pathname, cart)`, `readHandoff()`, `switchToHub({ hubUrl, cart, nav })`, `HUB_URL_KEY`, `HUB_FAILED_KEY` from `client/src/services/hubSwitch.js`.

- [ ] **Step 1: Write the failing test**

```javascript
// client/src/services/__tests__/hubSwitch.test.js
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  buildHandoffUrl, readHandoff, switchToHub, clearHubFailure, HUB_FAILED_KEY,
} from '../hubSwitch.js';

describe('hubSwitch — buildHandoffUrl', () => {
  it('carries the cart in the fragment, never the query string', () => {
    const url = buildHandoffUrl('http://192.168.0.10:7180', '/spot-map', { table: 'T5' });
    expect(url.startsWith('http://192.168.0.10:7180/spot-map#rbhandoff=')).toBe(true);
    expect(url).not.toContain('?');
  });

  it('round-trips the cart', () => {
    const cart = { table: 'T5', items: [{ n: 'Masala Dosa', q: 2 }] };
    const url = buildHandoffUrl('http://h:7180', '/spot-map', cart);
    window.location.hash = url.slice(url.indexOf('#'));
    expect(readHandoff()).toEqual(cart);
  });

  it('omits the fragment entirely when there is no cart', () => {
    expect(buildHandoffUrl('http://h:7180', '/spot-map', null)).toBe('http://h:7180/spot-map');
  });

  it('drops a cart too large to survive a URL rather than truncating it', () => {
    const huge = { items: Array.from({ length: 5000 }, (_, i) => ({ n: `Dish ${i}`, q: 1 })) };
    const url = buildHandoffUrl('http://h:7180', '/spot-map', huge);
    expect(url).toBe('http://h:7180/spot-map');
  });

  it('readHandoff returns null on rubbish instead of throwing', () => {
    window.location.hash = '#rbhandoff=not-base64!!';
    expect(readHandoff()).toBeNull();
    window.location.hash = '';
    expect(readHandoff()).toBeNull();
  });
});

describe('hubSwitch — switchToHub', () => {
  // A real private address: isSafeHubUrl only accepts a dotted quad in a private
  // range, so a placeholder hostname would be refused and every test below would
  // pass for the wrong reason.
  const HUB = 'http://192.168.0.10:7180';

  beforeEach(() => { localStorage.clear(); });

  it('navigates with assign, never replace, so Back still escapes a dead hub', () => {
    const nav = { assign: vi.fn(), replace: vi.fn() };
    expect(switchToHub({ hubUrl: HUB, pathname: '/spot-map', cart: null, nav })).toBe(true);
    expect(nav.assign).toHaveBeenCalledOnce();
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it('stamps the attempt before leaving, so a failed jump is not retried immediately', () => {
    switchToHub({ hubUrl: HUB, pathname: '/', cart: null, nav: { assign: vi.fn() } });
    expect(Number(localStorage.getItem(HUB_FAILED_KEY))).toBeGreaterThan(0);
  });

  it('refuses to switch again within the cooldown', () => {
    const nav = { assign: vi.fn() };
    localStorage.setItem(HUB_FAILED_KEY, String(Date.now()));
    const res = switchToHub({ hubUrl: HUB, pathname: '/', cart: null, nav });
    expect(res).toBe(false);
    expect(nav.assign).not.toHaveBeenCalled();
  });

  it('clearHubFailure re-arms switching', () => {
    localStorage.setItem(HUB_FAILED_KEY, String(Date.now()));
    clearHubFailure();
    const nav = { assign: vi.fn() };
    expect(switchToHub({ hubUrl: HUB, pathname: '/', cart: null, nav })).toBe(true);
  });

  it('refuses a hubUrl that is not a plain http LAN address', () => {
    const nav = { assign: vi.fn() };
    for (const bad of ['javascript:alert(1)', 'https://evil.com', '//evil.com', 'http://evil.com:7180']) {
      localStorage.clear();
      expect(switchToHub({ hubUrl: bad, pathname: '/', cart: null, nav })).toBe(false);
    }
    expect(nav.assign).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd client && npx vitest run src/services/__tests__/hubSwitch.test.js`
Expected: FAIL — cannot resolve `../hubSwitch.js`

- [ ] **Step 3: Implement it**

```javascript
// client/src/services/hubSwitch.js
/**
 * Moving a device from the cloud dashboard to the shop's hub during an outage.
 *
 * This is a NAVIGATION, not a redirect of API calls. An HTTPS page may not call
 * http://192.168.x.x — mixed content — but it may navigate there, and once it has,
 * the hub's API is same-origin and nothing is blocked.
 */
export const HUB_URL_KEY = 'rb_hub_url';
export const HUB_FAILED_KEY = 'rb_hub_failed_at';

/** How long to leave a hub alone after a jump that did not come back. */
const COOLDOWN_MS = 5 * 60 * 1000;

/** Browsers vary on URL length; stay well under the most conservative practical limit. */
const MAX_HANDOFF_CHARS = 8000;

/** Only a plain-http address in a private range. This value ends up in location.assign. */
const PRIVATE_HTTP = /^http:\/\/(192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|127\.0\.0\.1)(:\d{2,5})?$/;

export function isSafeHubUrl(url) {
  return typeof url === 'string' && PRIVATE_HTTP.test(url);
}

/**
 * The URL to jump to, carrying any in-flight cart.
 *
 * The cart rides in the FRAGMENT and never the query string, for the reason
 * BoardUrl.kt already documents for the KDS token: a fragment is never sent to a
 * server, so it cannot land in an access log. Here it also simply has to survive an
 * origin change, which nothing else the page holds does.
 */
export function buildHandoffUrl(hubUrl, pathname, cart) {
  const base = `${hubUrl}${pathname || '/'}`;
  if (!cart) return base;
  let encoded;
  try { encoded = btoa(unescape(encodeURIComponent(JSON.stringify(cart)))); }
  catch { return base; }
  const full = `${base}#rbhandoff=${encoded}`;
  // A cart too big for a URL is dropped whole rather than truncated: half a cart
  // that looks complete is worse than an empty one the captain re-punches.
  return full.length > MAX_HANDOFF_CHARS ? base : full;
}

/** The cart handed over by the previous origin, if any. */
export function readHandoff() {
  try {
    const m = (window.location.hash || '').match(/rbhandoff=([^&]+)/);
    if (!m) return null;
    return JSON.parse(decodeURIComponent(escape(atob(m[1]))));
  } catch {
    return null;
  }
}

/** Remove the handoff from the URL so it does not linger in history. */
export function clearHandoff() {
  try { window.history.replaceState(null, '', window.location.pathname + window.location.search); }
  catch { /* ignore */ }
}

/**
 * Jump to the hub. Returns false if we declined to.
 *
 * `assign`, never `replace`: an HTTPS page cannot check the hub is alive first (the
 * probe is blocked, and worse, hangs), so on the surfaces without a native shell this
 * is a blind jump. Keeping the previous entry means a dead hub costs one Back tap
 * rather than stranding the tablet on an error page.
 */
export function switchToHub({ hubUrl, pathname, cart, nav = window.location, now = Date.now() }) {
  if (!isSafeHubUrl(hubUrl)) return false;
  const failedAt = Number(localStorage.getItem(HUB_FAILED_KEY) || 0);
  if (failedAt && now - failedAt < COOLDOWN_MS) return false;
  try { localStorage.setItem(HUB_FAILED_KEY, String(now)); } catch { /* ignore */ }
  nav.assign(buildHandoffUrl(hubUrl, pathname, cart));
  return true;
}

/** Called once the hub has actually answered, so the next outage may jump again. */
export function clearHubFailure() {
  try { localStorage.removeItem(HUB_FAILED_KEY); } catch { /* ignore */ }
}
```

- [ ] **Step 4: Run the test and watch it pass**

Run: `cd client && npx vitest run src/services/__tests__/hubSwitch.test.js`
Expected: PASS, 10 tests.

- [ ] **Step 5: Clear the failure stamp once we are demonstrably on a hub**

In `client/src/services/hubOrigin.js`, at the end of the module (after `const hub = readMarker();`):

```javascript
// Arriving here at all proves the last jump worked, so re-arm switching for the next
// outage. Imported lazily: hubSwitch does not depend on this module, and keeping the
// edge one-way avoids a cycle if that ever changes.
if (hub) {
  import('./hubSwitch.js').then((m) => m.clearHubFailure()).catch(() => {});
}
```

- [ ] **Step 6: Cache the hub URL and switch when the cloud goes**

In `client/src/store/connectionStore.js`, add at the top:

```javascript
import { HUB_URL_KEY, switchToHub } from '../services/hubSwitch.js';
import { isHubOrigin } from '../services/hubOrigin.js';
```

and extend `setOnline` so that going offline attempts the jump:

```javascript
  setOnline: (online) => {
    if (online && get().forcedOffline) return; // forced-offline test mode wins over any in-flight ping
    if (get().online !== online) {
      set({ online });
      try { bc?.postMessage({ online }); } catch { /* ignore */ }
      // Going offline on the cloud origin with a known hub: move there. Not on the
      // hub itself — it is already the destination, and its own /health is the cloud's.
      if (!online && !isHubOrigin() && !get().forcedOffline) {
        let hubUrl = null;
        try { hubUrl = localStorage.getItem(HUB_URL_KEY); } catch { /* ignore */ }
        if (hubUrl) {
          switchToHub({
            hubUrl,
            pathname: window.location.pathname,
            cart: get().pendingCart,
          });
        }
      }
    }
  },
  /** Set by the POS screens so an in-flight cart survives the jump. */
  pendingCart: null,
  setPendingCart: (cart) => set({ pendingCart: cart }),
```

- [ ] **Step 7: Run the connection-store tests to confirm nothing regressed**

Run: `cd client && npx vitest run src/store/__tests__/connectionHysteresis.test.js src/services/__tests__/hubSwitch.test.js src/services/__tests__/hubOrigin.test.js`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add client/src/services/hubSwitch.js client/src/services/__tests__/hubSwitch.test.js \
        client/src/services/hubOrigin.js client/src/store/connectionStore.js
git commit -m "feat(hub): the tablet moves itself to the counter PC when the cloud goes

Staff do nothing. The screen they are already looking at navigates itself, and
the cart comes with it — because the cart lives in the old origin's memory and
nothing else it holds survives an origin change.

assign, never replace. An HTTPS page cannot check the hub is alive first: the
probe is blocked as mixed content and does not fail cleanly, it hangs for 45
seconds. So on any surface without a native shell this is a blind jump, and
keeping the previous history entry means a dead hub costs one Back tap instead
of stranding a tablet on an error page. A jump is stamped before leaving and
not retried for five minutes; arriving successfully clears the stamp.

Only a plain-http address in a private range is accepted — this value is handed
straight to location.assign, so http://evil.com and javascript: must never
reach it. A cart too large for a URL is dropped whole rather than truncated,
because half a cart that looks complete is worse than an empty one."
```

---

### Task 9: The owner turns it on, and the dashboard caches the address

**Files:**
- Create: `client/src/api/hub.js`
- Create: `client/src/components/owner/settings/HubSection.jsx`
- Create: `client/src/components/owner/settings/__tests__/HubSection.test.jsx`
- Modify: `client/src/pages/owner/settings/sections/OfflineSection.jsx` (render `HubSection`)

**Interfaces:**
- Consumes: `GET/PUT /restaurants/me/hub` (Task 4), `HUB_URL_KEY` (Task 8).
- Produces: `fetchHub()`, `saveHub({ agentId, port })` from `client/src/api/hub.js`; `<HubSection />`.

- [ ] **Step 1: Write the failing test**

```javascript
// client/src/components/owner/settings/__tests__/HubSection.test.jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import HubSection from '../HubSection.jsx';
import { HUB_URL_KEY } from '../../../../services/hubSwitch.js';
import * as api from '../../../../api/hub.js';

vi.mock('../../../../api/hub.js');

const PAYLOAD = {
  enabled: true, agentId: 'a-1', port: 7180, hubUrl: 'http://192.168.0.10:7180',
  agents: [
    { agentId: 'a-1', deviceLabel: 'Counter PC', lanAddresses: ['192.168.0.10'], connected: true },
    { agentId: 'a-2', deviceLabel: 'Kitchen tablet', lanAddresses: [], connected: false },
  ],
};

describe('HubSection', () => {
  beforeEach(() => { localStorage.clear(); vi.resetAllMocks(); });

  it('caches the hub URL so a device knows it before the network dies', async () => {
    api.fetchHub.mockResolvedValue(PAYLOAD);
    render(<HubSection />);
    await waitFor(() => expect(localStorage.getItem(HUB_URL_KEY)).toBe('http://192.168.0.10:7180'));
  });

  it('clears the cached URL when no hub is designated, so nothing jumps nowhere', async () => {
    localStorage.setItem(HUB_URL_KEY, 'http://192.168.0.99:7180');
    api.fetchHub.mockResolvedValue({ ...PAYLOAD, agentId: null, hubUrl: null });
    render(<HubSection />);
    await waitFor(() => expect(localStorage.getItem(HUB_URL_KEY)).toBeNull());
  });

  it('lists paired devices and marks which one is the hub', async () => {
    api.fetchHub.mockResolvedValue(PAYLOAD);
    render(<HubSection />);
    expect(await screen.findByText('Counter PC')).toBeInTheDocument();
    expect(await screen.findByText('Kitchen tablet')).toBeInTheDocument();
  });

  it('says plainly why a device with no reported address cannot be the hub', async () => {
    api.fetchHub.mockResolvedValue(PAYLOAD);
    render(<HubSection />);
    expect(await screen.findByText(/has not reported a network address/i)).toBeInTheDocument();
  });

  it('saves a new designation', async () => {
    api.fetchHub.mockResolvedValue({ ...PAYLOAD, agentId: null, hubUrl: null });
    api.saveHub.mockResolvedValue(PAYLOAD);
    render(<HubSection />);
    await userEvent.click(await screen.findByRole('button', { name: /make this the hub/i }));
    await waitFor(() => expect(api.saveHub).toHaveBeenCalledWith({ agentId: 'a-1', port: 7180 }));
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd client && npx vitest run src/components/owner/settings/__tests__/HubSection.test.jsx`
Expected: FAIL — cannot resolve `../HubSection.jsx`

- [ ] **Step 3: Write the API helper**

```javascript
// client/src/api/hub.js
import axios from './axiosInstance.js';

export async function fetchHub() {
  const { data } = await axios.get('/restaurants/me/hub');
  return data;
}

export async function saveHub({ agentId, port }) {
  const { data } = await axios.put('/restaurants/me/hub', { agentId, port });
  return data;
}
```

- [ ] **Step 4: Write the component**

```jsx
// client/src/components/owner/settings/HubSection.jsx
import { useEffect, useState, useCallback } from 'react';
import { fetchHub, saveHub } from '../../../api/hub.js';
import { HUB_URL_KEY } from '../../../services/hubSwitch.js';

/**
 * Which machine is the shop's offline hub.
 *
 * Rendering this is also what CACHES the hub's address on every device that opens
 * settings — but the same caching happens wherever hub status is fetched, because a
 * device that only ever opens the POS still has to know where to jump. Discovery has
 * to happen while the network is up; once it is down, an HTTPS page cannot ask.
 */
export default function HubSection() {
  const [state, setState] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const apply = useCallback((data) => {
    setState(data);
    try {
      if (data?.hubUrl) localStorage.setItem(HUB_URL_KEY, data.hubUrl);
      else localStorage.removeItem(HUB_URL_KEY);
    } catch { /* private mode — the switch simply will not fire */ }
  }, []);

  useEffect(() => {
    let alive = true;
    fetchHub().then((d) => alive && apply(d)).catch((e) => alive && setError(e?.response?.data?.error || 'Could not load'));
    return () => { alive = false; };
  }, [apply]);

  const designate = async (agentId) => {
    setSaving(true); setError(null);
    try { apply(await saveHub({ agentId, port: state?.port || 7180 })); }
    catch (e) { setError(e?.response?.data?.error || 'Could not save'); }
    finally { setSaving(false); }
  };

  if (error) return <p className="text-sm text-red-600">{error}</p>;
  if (!state) return <p className="text-sm text-gray-500">Loading…</p>;

  return (
    <section className="space-y-4">
      <header>
        <h3 className="text-base font-semibold text-gray-900">Offline server</h3>
        <p className="mt-1 text-sm text-gray-600">
          One machine keeps the shop running when the internet drops. Tablets move to it on their
          own — staff do not need to do anything.
        </p>
      </header>

      <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200">
        {state.agents.map((a) => {
          const isHub = a.agentId === state.agentId;
          const usable = a.lanAddresses.length > 0;
          return (
            <li key={a.agentId} className="flex items-center justify-between gap-4 p-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-gray-900">{a.deviceLabel || a.agentId}</p>
                <p className="text-xs text-gray-500">
                  {usable ? a.lanAddresses.join(', ') : 'This device has not reported a network address yet'}
                  {a.connected ? ' · online' : ' · offline'}
                </p>
              </div>
              {isHub ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-green-50 px-2.5 py-1 text-xs font-medium text-green-700">
                  <svg viewBox="0 0 20 20" fill="currentColor" className="h-3.5 w-3.5" aria-hidden="true">
                    <path fillRule="evenodd" d="M16.7 5.3a1 1 0 0 1 0 1.4l-7.5 7.5a1 1 0 0 1-1.4 0L3.3 9.7a1 1 0 1 1 1.4-1.4l3.3 3.3 6.8-6.8a1 1 0 0 1 1.4 0Z" clipRule="evenodd" />
                  </svg>
                  Hub
                </span>
              ) : (
                <button
                  type="button"
                  disabled={!usable || saving}
                  onClick={() => designate(a.agentId)}
                  className="shrink-0 rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Make this the hub
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {state.hubUrl && (
        <p className="text-xs text-gray-500">
          During an outage the till is at <code className="font-mono">{state.hubUrl}</code>.
        </p>
      )}
    </section>
  );
}
```

- [ ] **Step 5: Run the test and watch it pass**

Run: `cd client && npx vitest run src/components/owner/settings/__tests__/HubSection.test.jsx`
Expected: PASS, 5 tests.

- [ ] **Step 6: Render it inside the existing Offline settings section**

In `client/src/pages/owner/settings/sections/OfflineSection.jsx`, import and render it beneath the existing content:

```jsx
import HubSection from '../../../../components/owner/settings/HubSection.jsx';
```

```jsx
      <HubSection />
```

- [ ] **Step 7: Build and commit**

Run: `cd client && npm run build`
Expected: exit 0.

```bash
git add client/src/api/hub.js client/src/components/owner/settings/HubSection.jsx \
        client/src/components/owner/settings/__tests__/HubSection.test.jsx \
        client/src/pages/owner/settings/sections/OfflineSection.jsx
git commit -m "feat(hub): choose the shop's offline server, and remember where it is

Fetching hub status is also what caches the address on the device, and that is
the point: discovery has to happen while the network is up, because once it is
down an HTTPS page cannot ask anything of a LAN address. No designated hub
clears the cache, so a device never jumps somewhere nothing is listening.

A device that has never reported a network address cannot be chosen, and the
row says why in a sentence rather than sitting there disabled and unexplained."
```

---

## Self-review

**Spec coverage for this plan's scope (spec §16 slices 1–2):**

| Spec requirement | Task |
|---|---|
| Agent reports LAN IP (§5 discovery) | 1 |
| Agent starts on boot (§12 open gap) | 2 |
| Cloud publishes the bundle (§6) | 3 |
| One hub per LAN, designated (§12) | 4 |
| Agent downloads/verifies the bundle (§6) | 5 |
| Hub serves the page + `/__hub` (§6) | 6 |
| Client runtime origin override (§6) | 7 |
| Automatic switch (§5) | 8 |
| Fragment handoff — **library only, no producer** (§5). `setPendingCart`/`readHandoff`/`clearHandoff` exist and are tested, but nothing in this plan ever calls `setPendingCart`, so `switchToHub` always passes `cart: undefined` today. The producer is POS-screen integration, scoped to the op-log plan (it is moot until the hub can accept an order). Corrected 2026-09-02 during the final whole-branch review — this row previously claimed the handoff was delivered alongside the switch. | 8 |
| `flags.offlineHub` gate (§14) | 4, 9 |
| Owner UI | 9 |

**Deferred to Plan 2, by design:** hub auth against the snapshot roster (§8), snapshot read endpoints (§7), the op-log and `POST /hub/ops` (§6), socket fan-out to the KDS, printing through the hub (§9), drain to `/offline/replay` (§10), and the append-only recovery file (§12). **Until Plan 2 lands, a device that jumps to the hub sees a login screen it cannot complete** — the same state the 2026-09-02 spike demonstrated. That is a deliberate milestone boundary, not an oversight, and `flags.offlineHub` must stay off in production until Plan 2 ships.

**Type consistency checked:** `getLanAddresses` (T1) → `lanAddresses` on the model, socket handler, status endpoint and `pickHubUrl` (T4). `readLocalVersion` (T5) → hub server `bundleVersion` (T6). `window.__RB_HUB__` stamped by `sendIndex` (T6) → `readMarker` (T7). `HUB_URL_KEY`/`HUB_FAILED_KEY` (T8) → `connectionStore` and `HubSection` (T9). `apiBaseUrl`/`socketUrl` (T7) → axios and `useSocket`. `isHubOrigin` (T7) → `connectionStore` (T8) and `main.jsx`. `clearHubFailure` (T8) → `hubOrigin` (T7).

**Placeholder scan:** none — every step carries the code it needs.

## Two bugs caught in review, and what they changed

Recorded because both would have cost a day each to find by running the code.

**The marker cannot be probed.** The first draft had the client `await detectHub()` in `main.jsx`. It could never have worked: `main.jsx` imports `connectionStore` for its side effects, that pulls in `axiosInstance`, and `axiosInstance` computes `baseURL` while the import graph is still loading — before any promise resolves. Rather than restructure module loading, the hub now stamps `window.__RB_HUB__` into the `index.html` it serves, and the client reads it synchronously. Simpler, no timeout, no ordering, and it deletes a whole class of race. `/__hub` survives as an API.

**The test fixture was wrong.** `Restaurant.create({ name, ownerEmail })` fails validation — the model requires `slug` and an `owner` subdoc. The shape now matches `server/src/sockets/order.socket.test.js`.
