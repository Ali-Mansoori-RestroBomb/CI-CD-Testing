# Printing Windows EXE — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Polish the existing Windows print-agent EXE — fix the 4 audit-flagged BT/config/error bugs, add the short-code pairing flow that consumes the new `/pair/claim` endpoint, and document the deploy/distribute step.

**Architecture:** The EXE is already structured well — `agent.js` runs a Socket.IO client, `printerRouter.js` dispatches by `printerKey`, three drivers under `printers/`, setup wizard via local HTTP server + static HTML, tray via `systray2`. This plan does not restructure anything — it patches behavior bugs and adds one new setup-wizard step (Step 1: enter pairing code).

**Tech Stack:** Node.js (ES modules), `socket.io-client`, `@abandonware/noble`, `systray2`, packaged via `pkg`. Tests use `node:test`; build via `npm run build:exe`.

**Related spec:** `docs/superpowers/specs/2026-05-21-printing-multi-device-strategy-design.md` §7 Windows EXE updates.
**Related audit:** `docs/audit-2026-05-21-printing-end-to-end.md` issues 5.1–5.5.
**Predecessors (already merged):**
- `docs/superpowers/plans/2026-05-21-printing-server-foundation.md` (server endpoints live)
- `docs/superpowers/plans/2026-05-21-printing-dashboard.md` (dashboard pair-modal live)

---

## File structure

**Modify:**
- `print-agent-desktop/src/config.js` — config migration (`config.printer` → `config.printers.bill`); add server URL override
- `print-agent-desktop/src/printers/bluetooth.js` — startup re-discover by saved deviceId; keep-alive 5 min after print; idle close
- `print-agent-desktop/src/printers/windowsQueue.js` — capture stderr from `copy /b`
- `print-agent-desktop/src/setup-server.js` — new POST `/api/claim-pairing-code` endpoint that exchanges short code → token via the cloud's `/pair/claim`
- `print-agent-desktop/setup-ui/index.html` — add Step 1 "Enter pairing code" UI; relegate the legacy "paste token" path to a collapsed "Advanced" section
- `print-agent-desktop/test/bluetooth.test.js` — extend with reconnect cache + keep-alive tests
- `print-agent-desktop/src/main.js` — wire BT graceful-close into shutdown
- `CLAUDE.md` — document the EXE pairing flow + the deploy/distribute step

**Create:**
- `print-agent-desktop/test/config.test.js` — config migration tests
- `print-agent-desktop/test/windowsQueue.test.js` — stderr capture test (mocked)
- `print-agent-desktop/test/setup-server.test.js` — short-code pairing endpoint test

**Delete:** nothing.

---

## Phase 1 — Bug fixes from audit

### Task 1: Config migration on startup — legacy `config.printer` → `config.printers.bill`

**Files:**
- Modify: `print-agent-desktop/src/config.js`
- Create: `print-agent-desktop/test/config.test.js`

The current `DEFAULT_CONFIG` has a singular `printer: { type, name, ip, port }` field (legacy single-printer shape). The new code path uses `config.printers` (a map keyed by `printerKey`). Existing installs upgraded from V1 have `config.printer` populated but `config.printers` undefined → first `print:job` throws `No printer assigned for key "bill"`.

**Audit:** Issue 5.4.

- [ ] **Step 1: Write the failing test**

Create `print-agent-desktop/test/config.test.js`:

```js
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import os from 'os';

describe('config migration', () => {
  let tmpDir;
  let configModule;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-agent-cfg-'));
    process.env.RESTROBOMB_AGENT_DIR_OVERRIDE = tmpDir;
    // bust ESM cache so config.js re-reads the env override
    configModule = await import(`../src/config.js?bust=${Date.now()}`);
  });

  test('migrates legacy { printer: { type: "windows", name: "POS-58" } } into printers.bill', () => {
    const cfgPath = path.join(tmpDir, 'config.json');
    fs.writeFileSync(cfgPath, JSON.stringify({
      serverUrl: 'https://api.example.com',
      agentToken: 'tok-abc',
      printer: { type: 'windows', name: 'POS-58' },
    }, null, 2));

    const cfg = configModule.readConfigWithPrinters();
    assert.ok(cfg.printers, 'printers map present after migration');
    assert.ok(cfg.printers.bill, 'bill printerKey populated');
    assert.equal(cfg.printers.bill.transport, 'usb');
    assert.equal(cfg.printers.bill.name, 'POS-58');
  });

  test('migrates legacy { printer: { type: "lan", ip: "1.2.3.4", port: 9100 } } correctly', () => {
    const cfgPath = path.join(tmpDir, 'config.json');
    fs.writeFileSync(cfgPath, JSON.stringify({
      serverUrl: 'https://api.example.com',
      agentToken: 'tok-abc',
      printer: { type: 'lan', ip: '1.2.3.4', port: 9100 },
    }, null, 2));

    const cfg = configModule.readConfigWithPrinters();
    assert.ok(cfg.printers.bill);
    assert.equal(cfg.printers.bill.transport, 'lan');
    assert.equal(cfg.printers.bill.ip, '1.2.3.4');
    assert.equal(cfg.printers.bill.port, 9100);
  });

  test('preserves existing printers map when present (no double-migration)', () => {
    const cfgPath = path.join(tmpDir, 'config.json');
    fs.writeFileSync(cfgPath, JSON.stringify({
      serverUrl: 'https://api.example.com',
      agentToken: 'tok-abc',
      printer: { type: 'windows', name: 'OLD-58' },
      printers: { kot: { transport: 'bluetooth', deviceId: 'abc' } },
    }, null, 2));

    const cfg = configModule.readConfigWithPrinters();
    assert.equal(cfg.printers.kot.transport, 'bluetooth');
    assert.equal(cfg.printers.bill, undefined, 'no bill entry — printers map already had keys');
  });

  test('no migration when neither config.printer nor config.printers exist', () => {
    const cfgPath = path.join(tmpDir, 'config.json');
    fs.writeFileSync(cfgPath, JSON.stringify({
      serverUrl: 'https://api.example.com',
      agentToken: 'tok-abc',
    }, null, 2));

    const cfg = configModule.readConfigWithPrinters();
    assert.deepEqual(cfg.printers, {});
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd print-agent-desktop && node --test test/config.test.js`
Expected: FAIL — migration logic doesn't exist yet AND the env override doesn't exist on the module.

- [ ] **Step 3: Add env override + migration to config.js**

In `print-agent-desktop/src/config.js`, find the `APP_DIR` declaration at line 5-8:

```js
const APP_DIR = path.join(
  process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
  'RestroBomb Print Agent'
);
```

Replace it with:

```js
const APP_DIR = process.env.RESTROBOMB_AGENT_DIR_OVERRIDE || path.join(
  process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
  'RestroBomb Print Agent'
);
```

Then find `readConfigWithPrinters` (around line 68-71):

```js
export function readConfigWithPrinters() {
  const config = readConfig();
  return { ...config, printers: config.printers || {} };
}
```

Replace it with the migration-aware version:

```js
const LEGACY_PRINTER_TYPE_MAP = {
  windows: 'usb',
  usb: 'usb',
  bluetooth: 'bluetooth',
  ble: 'bluetooth',
  lan: 'lan',
};

export function readConfigWithPrinters() {
  const config = readConfig();
  const printers = config.printers || {};

  // Migration: if legacy `config.printer` exists AND the new `printers` map is empty,
  // synthesize a `bill` entry from the legacy fields.
  if (Object.keys(printers).length === 0 && config.printer && config.printer.type) {
    const legacy = config.printer;
    const transport = LEGACY_PRINTER_TYPE_MAP[String(legacy.type).toLowerCase()];
    if (transport) {
      const entry = { transport };
      if (transport === 'usb' && legacy.name) entry.name = legacy.name;
      if (transport === 'lan') {
        if (legacy.ip) entry.ip = legacy.ip;
        if (legacy.port) entry.port = Number(legacy.port) || 9100;
      }
      if (transport === 'bluetooth' && legacy.deviceId) entry.deviceId = legacy.deviceId;
      printers.bill = entry;
      writeConfig({ printers });
    }
  }

  return { ...config, printers };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd print-agent-desktop && node --test test/config.test.js`
Expected: PASS — all 4 tests green.

- [ ] **Step 5: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync
git add print-agent-desktop/src/config.js print-agent-desktop/test/config.test.js
git commit -m "fix(print-agent): migrate legacy config.printer to config.printers.bill" -m "V1 installs persisted a singular config.printer = { type, name, ip, port }. The current routeAndPrint reads from config.printers (a map keyed by printerKey). After upgrade, V1 users hit 'No printer assigned for key bill' on every print. Now: on readConfigWithPrinters(), if config.printers is empty AND config.printer.type exists, synthesize config.printers.bill from the legacy fields. Persist the migration so later launches skip this path. Idempotent. Also adds RESTROBOMB_AGENT_DIR_OVERRIDE env var so tests can use a temp dir for the config file. Closes audit issue 5.4." -m "Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: Bluetooth driver — startup re-discover by saved device IDs

**Files:**
- Modify: `print-agent-desktop/src/printers/bluetooth.js`
- Modify: `print-agent-desktop/test/bluetooth.test.js`

The current `printToBluetooth` looks up the peripheral in `noble._peripherals` — a cache populated by `discoverBluetoothPrinters`. After every EXE restart, that cache is empty, so the next print throws "BLE peripheral not in noble cache". The fix: when the cache miss happens, run a short targeted scan filtered by the requested deviceId. **Audit:** Issue 5.1.

- [ ] **Step 1: Read the existing test file**

Open `print-agent-desktop/test/bluetooth.test.js` to understand the existing testing pattern + mock setup. Note: noble is hard to mock; the existing tests likely use a dependency-injection pattern.

- [ ] **Step 2: Append a failing test**

Add this test inside the existing `describe('bluetooth driver')`:

```js
test('printToBluetooth re-discovers by deviceId when noble cache is empty', async () => {
  const fakeNoble = {
    state: 'poweredOn',
    _peripherals: {},  // empty cache — simulates fresh process
    listeners: {},
    on(event, fn) { (this.listeners[event] ||= []).push(fn); },
    once(event, fn) { (this.listeners[event] ||= []).push(fn); },
    removeListener(event, fn) {
      this.listeners[event] = (this.listeners[event] || []).filter((f) => f !== fn);
    },
    startScanning(_uuids, _allow, cb) {
      setImmediate(() => {
        const peripheral = makeMockPeripheral('target-id');
        (this.listeners.discover || []).forEach((fn) => fn(peripheral));
      });
      cb?.(null);
    },
    stopScanning() {},
  };

  const { printToBluetooth } = await import(`../src/printers/bluetooth.js?bust=${Date.now()}`);
  await printToBluetooth('target-id', Buffer.from([0x1b, 0x40]), { nobleOverride: fakeNoble });
  // No throw — rediscovery succeeded.
});

function makeMockPeripheral(id) {
  return {
    id,
    address: 'aa:bb:cc',
    advertisement: { localName: 'POS-58' },
    connect(cb) { setImmediate(() => cb?.(null)); },
    disconnect() {},
    discoverAllServicesAndCharacteristics(cb) {
      const writable = {
        properties: ['write'],
        write(_data, _no, cb2) { setImmediate(() => cb2?.(null)); },
      };
      setImmediate(() => cb?.(null, [], [writable]));
    },
  };
}
```

(If the existing bluetooth.test.js already has a similar mock pattern, reuse it.)

- [ ] **Step 3: Run test to verify it fails**

Run: `cd print-agent-desktop && node --test test/bluetooth.test.js`
Expected: FAIL — current driver throws "not in noble cache" instead of re-discovering.

- [ ] **Step 4: Update `bluetooth.js`**

In `print-agent-desktop/src/printers/bluetooth.js`, find the `printToBluetooth` function (lines 84-117). Modify the cache-miss path to re-discover. The new signature accepts an optional second-arg object `{ nobleOverride }` for tests.

Implementation:

```js
export async function printToBluetooth(deviceId, escposBytes, { nobleOverride } = {}) {
  const noble = nobleOverride || getNoble();
  let peripheral = noble._peripherals?.[deviceId];

  if (!peripheral) {
    console.log(`[bluetooth] peripheral ${deviceId} not in cache, scanning…`);
    peripheral = await rediscoverPeripheral(noble, deviceId, 8);
    if (!peripheral) {
      throw new Error(`BLE peripheral ${deviceId} not found after rescan`);
    }
  }

  await new Promise((resolve, reject) => {
    peripheral.connect((err) => err ? reject(err) : resolve());
  });

  try {
    const { characteristics } = await new Promise((resolve, reject) => {
      peripheral.discoverAllServicesAndCharacteristics((err, services, chars) => {
        if (err) return reject(err);
        resolve({ services, characteristics: chars });
      });
    });

    const writable = characteristics.find((c) =>
      c.properties.includes('write') || c.properties.includes('writeWithoutResponse'));
    if (!writable) throw new Error('No writable BLE characteristic found on peripheral');

    const u8 = escposBytes instanceof Uint8Array ? escposBytes : new Uint8Array(escposBytes);
    for (let i = 0; i < u8.length; i += CHUNK_SIZE) {
      const slice = Buffer.from(u8.subarray(i, Math.min(i + CHUNK_SIZE, u8.length)));
      await new Promise((resolve, reject) => {
        const useResponse = writable.properties.includes('write');
        writable.write(slice, !useResponse, (err) => err ? reject(err) : resolve());
      });
    }
  } finally {
    try { peripheral.disconnect(); } catch {}
  }
}

async function rediscoverPeripheral(noble, deviceId, scanSeconds) {
  return new Promise((resolve, reject) => {
    let found = null;
    const onDiscover = (peripheral) => {
      if (peripheral.id === deviceId) {
        found = peripheral;
        cleanup();
        resolve(found);
      }
    };
    const cleanup = () => {
      noble.removeListener('discover', onDiscover);
      try { noble.stopScanning(); } catch {}
    };
    noble.on('discover', onDiscover);

    const start = () => {
      try {
        noble.startScanning([], false, (err) => {
          if (err) { cleanup(); reject(err); }
        });
      } catch (err) { cleanup(); reject(err); }
    };

    if (noble.state === 'poweredOn') start();
    else noble.once('stateChange', (state) => {
      if (state === 'poweredOn') start();
      else { cleanup(); reject(new Error(`BLE not available (state: ${state})`)); }
    });

    setTimeout(() => {
      if (!found) {
        cleanup();
        resolve(null);
      }
    }, scanSeconds * 1000);
  });
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd print-agent-desktop && node --test test/bluetooth.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add print-agent-desktop/src/printers/bluetooth.js print-agent-desktop/test/bluetooth.test.js
git commit -m "fix(print-agent): BT driver re-discovers peripheral on cache miss" -m "After every EXE restart, noble._peripherals cache is empty — the first print:job for a paired BT printer threw 'not in noble cache'. Now: on cache miss, run a targeted 8-second BLE scan filtered by deviceId, and use the freshly-discovered peripheral. Adds an optional { nobleOverride } parameter so tests can inject a mock noble instance. Closes audit issue 5.1." -m "Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: Bluetooth driver — keep-alive 5 min after print

**Files:**
- Modify: `print-agent-desktop/src/printers/bluetooth.js`
- Modify: `print-agent-desktop/test/bluetooth.test.js`
- Modify: `print-agent-desktop/src/main.js` (wire graceful close on shutdown)

The current `printToBluetooth` calls `disconnect()` after every print. For a busy kitchen (40 KOTs/hour) this is a connect storm — BLE connect is 2-5s, so total agent overhead is dominated by connect/disconnect. Keep the connection alive for 5 min of idle, then close. **Audit:** Issue 5.2.

- [ ] **Step 1: Append a failing test**

Add to `test/bluetooth.test.js`:

```js
test('printToBluetooth keeps connection alive after print and reuses on next print within 5 min', async () => {
  let connectCount = 0;
  let disconnectCount = 0;
  const peripheral = {
    id: 'reuse-target',
    advertisement: { localName: 'POS-58' },
    connect(cb) { connectCount++; setImmediate(() => cb?.(null)); },
    disconnect() { disconnectCount++; },
    discoverAllServicesAndCharacteristics(cb) {
      const writable = {
        properties: ['write'],
        write(_d, _no, cb2) { setImmediate(() => cb2?.(null)); },
      };
      setImmediate(() => cb?.(null, [], [writable]));
    },
  };
  const fakeNoble = {
    _peripherals: { 'reuse-target': peripheral },
    state: 'poweredOn',
  };

  const { printToBluetooth } = await import(`../src/printers/bluetooth.js?bust=${Date.now()}`);
  await printToBluetooth('reuse-target', Buffer.from([0x1b, 0x40]), { nobleOverride: fakeNoble });
  await printToBluetooth('reuse-target', Buffer.from([0x1b, 0x40]), { nobleOverride: fakeNoble });

  assert.equal(connectCount, 1, 'expected single connect (keep-alive reuse)');
  assert.equal(disconnectCount, 0, 'expected no disconnect during keep-alive window');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd print-agent-desktop && node --test test/bluetooth.test.js`
Expected: FAIL — current driver disconnects after each print.

- [ ] **Step 3: Add a keep-alive cache**

In `print-agent-desktop/src/printers/bluetooth.js`, near the top, add:

```js
const KEEP_ALIVE_MS = 5 * 60 * 1000;
const _connectionCache = new Map();   // deviceId → { peripheral, writable, idleTimer }

function closeConnection(deviceId) {
  const entry = _connectionCache.get(deviceId);
  if (!entry) return;
  clearTimeout(entry.idleTimer);
  try { entry.peripheral.disconnect(); } catch {}
  _connectionCache.delete(deviceId);
}

function scheduleIdleClose(deviceId) {
  const entry = _connectionCache.get(deviceId);
  if (!entry) return;
  clearTimeout(entry.idleTimer);
  entry.idleTimer = setTimeout(() => closeConnection(deviceId), KEEP_ALIVE_MS);
}
```

Refactor `printToBluetooth` to use the cache:

```js
export async function printToBluetooth(deviceId, escposBytes, { nobleOverride } = {}) {
  const noble = nobleOverride || getNoble();
  let cached = _connectionCache.get(deviceId);

  if (!cached) {
    let peripheral = noble._peripherals?.[deviceId];
    if (!peripheral) {
      console.log(`[bluetooth] peripheral ${deviceId} not in cache, scanning…`);
      peripheral = await rediscoverPeripheral(noble, deviceId, 8);
      if (!peripheral) throw new Error(`BLE peripheral ${deviceId} not found after rescan`);
    }

    await new Promise((resolve, reject) => {
      peripheral.connect((err) => err ? reject(err) : resolve());
    });

    const { characteristics } = await new Promise((resolve, reject) => {
      peripheral.discoverAllServicesAndCharacteristics((err, services, chars) => {
        if (err) return reject(err);
        resolve({ services, characteristics: chars });
      });
    });

    const writable = characteristics.find((c) =>
      c.properties.includes('write') || c.properties.includes('writeWithoutResponse'));
    if (!writable) {
      try { peripheral.disconnect(); } catch {}
      throw new Error('No writable BLE characteristic found on peripheral');
    }

    cached = { peripheral, writable, idleTimer: null };
    _connectionCache.set(deviceId, cached);
  }

  try {
    const u8 = escposBytes instanceof Uint8Array ? escposBytes : new Uint8Array(escposBytes);
    for (let i = 0; i < u8.length; i += CHUNK_SIZE) {
      const slice = Buffer.from(u8.subarray(i, Math.min(i + CHUNK_SIZE, u8.length)));
      await new Promise((resolve, reject) => {
        const useResponse = cached.writable.properties.includes('write');
        cached.writable.write(slice, !useResponse, (err) => err ? reject(err) : resolve());
      });
    }
    scheduleIdleClose(deviceId);
  } catch (err) {
    closeConnection(deviceId);
    throw err;
  }
}

export function closeAllBluetoothConnections() {
  for (const id of [..._connectionCache.keys()]) closeConnection(id);
}
```

Wire `closeAllBluetoothConnections()` into the EXE shutdown path. In `print-agent-desktop/src/main.js`, find the `shutdown()` function and add:

```js
import { closeAllBluetoothConnections } from './printers/bluetooth.js';
// ...
function shutdown() {
  closeAllBluetoothConnections();
  stopAgent();
  stopSetupServer();
  killTray();
  process.exit(0);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd print-agent-desktop && node --test test/bluetooth.test.js`
Expected: PASS — keep-alive reuse works.

- [ ] **Step 5: Commit**

```bash
git add print-agent-desktop/src/printers/bluetooth.js print-agent-desktop/test/bluetooth.test.js print-agent-desktop/src/main.js
git commit -m "perf(print-agent): BT connection keep-alive (5 min idle)" -m "Connect/disconnect per print costs 2-5s in BLE. For 40 KOTs/hour that's the dominant overhead. Keep the connection alive for 5 min after a successful print; reset the idle timer on every print. Close gracefully on EXE shutdown. Write failures drop the cached connection so the next print reconnects fresh. Closes audit issue 5.2." -m "Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: Windows queue driver — capture stderr from `copy /b`

**Files:**
- Modify: `print-agent-desktop/src/printers/windowsQueue.js`
- Create: `print-agent-desktop/test/windowsQueue.test.js`

The current call uses `stdio: 'ignore'`, swallowing both stdout and stderr. When `copy /b` fails (printer offline, queue paused, name wrong), the agent throws but only with the non-zero exit code — no diagnostic. **Audit:** Issue 5.3.

- [ ] **Step 1: Write a failing test**

Create `print-agent-desktop/test/windowsQueue.test.js`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

describe('windowsQueue driver', () => {
  test('printToWindowsQueue throws with stderr text on failure', async () => {
    let captured = null;
    const mockRunSync = (_cmd, _args, opts) => {
      const err = new Error('Command failed');
      err.stderr = Buffer.from('The system cannot find the printer.\r\n');
      err.status = 1;
      captured = opts;
      throw err;
    };

    const mod = await import(`../src/printers/windowsQueue.js?bust=${Date.now()}`);
    await assert.rejects(
      () => mod.printToWindowsQueue('NoSuchPrinter', Buffer.from([0x1b]), { runSyncOverride: mockRunSync }),
      (err) => /cannot find the printer/i.test(err.message),
    );
    assert.deepEqual(captured?.stdio, ['ignore', 'pipe', 'pipe']);
  });
});
```

- [ ] **Step 2: Run to verify fail**

Run: `cd print-agent-desktop && node --test test/windowsQueue.test.js`
Expected: FAIL — current driver swallows stderr and has no override hook.

- [ ] **Step 3: Update `windowsQueue.js`**

Replace the body of `printToWindowsQueue` in `print-agent-desktop/src/printers/windowsQueue.js`. The new signature accepts an optional second-arg object `{ runSyncOverride }` for tests.

```js
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

export async function printToWindowsQueue(printerName, escposBytes, { runSyncOverride } = {}) {
  if (!printerName) throw new Error('printerName required');
  const runSync = runSyncOverride || execFileSync;
  const tmpDir = process.env.TEMP || 'C:\\Windows\\Temp';
  const tmpFile = path.join(tmpDir, 'rbprint_' + Date.now() + '.bin');
  fs.writeFileSync(tmpFile, escposBytes);
  try {
    runSync('cmd', ['/c', 'copy', '/b', tmpFile, '\\\\localhost\\' + printerName], {
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 15000,
      windowsHide: true,
    });
  } catch (err) {
    const stderr = err?.stderr ? String(err.stderr).trim() : '';
    const stdout = err?.stdout ? String(err.stdout).trim() : '';
    const detail = stderr || stdout || err?.message || 'unknown copy /b failure';
    const wrapped = new Error(`Windows print failed: ${detail}`);
    wrapped.exitCode = err?.status;
    wrapped.stderr = stderr;
    throw wrapped;
  } finally {
    try { fs.unlinkSync(tmpFile); } catch { /* ignore cleanup errors */ }
  }
}
```

(Leave `detectWindowsPrinters` unchanged at the bottom of the file.)

- [ ] **Step 4: Run test to verify pass**

Run: `cd print-agent-desktop && node --test test/windowsQueue.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add print-agent-desktop/src/printers/windowsQueue.js print-agent-desktop/test/windowsQueue.test.js
git commit -m "fix(print-agent): capture stderr from copy /b for diagnostic errors" -m "Previous stdio: 'ignore' swallowed both stdout and stderr. When Windows print failed (printer offline, queue paused, name wrong), the agent threw with just a non-zero exit code — useless for diagnosis on the dashboard. Now: stdio is ['ignore', 'pipe', 'pipe']; on failure, stderr/stdout text is included in the thrown Error's message (and on .stderr + .exitCode properties for structured access). Closes audit issue 5.3." -m "Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Phase 2 — Short-code pairing setup-wizard step

### Task 5: New endpoint in `setup-server.js` to exchange short code for token

**Files:**
- Modify: `print-agent-desktop/src/setup-server.js`
- Create: `print-agent-desktop/test/setup-server.test.js`

The setup wizard currently asks for a paste-able long-lived token (legacy flow). The new flow asks for a 6-character short code, which the local setup-server POSTs to the cloud's `/api/v1/print-agent/pair/claim` endpoint. On success, the local agent persists `agentToken` + `serverUrl` to `config.json`.

- [ ] **Step 1: Read the current `setup-server.js`**

Run: `cat print-agent-desktop/src/setup-server.js | head -80` to understand its existing endpoints + Express style.

- [ ] **Step 2: Write a failing test for the new endpoint**

Create `print-agent-desktop/test/setup-server.test.js`:

```js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import os from 'os';
import http from 'http';

describe('setup-server /api/claim-pairing-code', () => {
  let tmpDir;
  let claimEndpointCalls = [];
  let mockCloudServer;
  let mockCloudPort;
  let setupServer;
  const setupPort = 19101;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rb-setup-test-'));
    process.env.RESTROBOMB_AGENT_DIR_OVERRIDE = tmpDir;
    process.env.RESTROBOMB_SETUP_PORT = String(setupPort);

    mockCloudServer = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        if (req.url === '/api/v1/print-agent/pair/claim' && req.method === 'POST') {
          const payload = JSON.parse(body);
          claimEndpointCalls.push(payload);
          if (payload.code === 'GOOD01') {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ token: 'tok-cloud-issued', serverUrl: `http://localhost:${mockCloudPort}` }));
          } else if (payload.code === 'GONE01') {
            res.writeHead(404, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: 'invalid_or_expired' }));
          } else {
            res.writeHead(400, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: 'bad_request' }));
          }
        } else {
          res.writeHead(404);
          res.end();
        }
      });
    });
    await new Promise((r) => mockCloudServer.listen(0, r));
    mockCloudPort = mockCloudServer.address().port;
    process.env.RESTROBOMB_DEFAULT_SERVER_URL = `http://localhost:${mockCloudPort}`;

    setupServer = await import(`../src/setup-server.js?bust=${Date.now()}`);
  });

  after(async () => {
    if (setupServer?.stopSetupServer) setupServer.stopSetupServer();
    mockCloudServer.close();
  });

  beforeEach(() => {
    claimEndpointCalls = [];
  });

  test('valid short code: returns 200, persists token + serverUrl to config.json', async () => {
    await new Promise((r) => setupServer.startSetupServer(r));
    const res = await fetch(`http://localhost:${setupPort}/api/claim-pairing-code`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'GOOD-01', serverUrl: `http://localhost:${mockCloudPort}` }),
    });
    assert.equal(res.status, 200);

    const cfg = JSON.parse(fs.readFileSync(path.join(tmpDir, 'config.json'), 'utf-8'));
    assert.equal(cfg.agentToken, 'tok-cloud-issued');
    assert.equal(cfg.serverUrl, `http://localhost:${mockCloudPort}`);

    assert.equal(claimEndpointCalls.length, 1);
    assert.equal(claimEndpointCalls[0].code, 'GOOD01');
    assert.equal(claimEndpointCalls[0].platform, 'windows');
    assert.ok(claimEndpointCalls[0].agentId, 'agentId present');
  });

  test('invalid short code: returns 404, does NOT persist', async () => {
    fs.writeFileSync(path.join(tmpDir, 'config.json'), '{}');
    await new Promise((r) => setupServer.startSetupServer(r));
    const res = await fetch(`http://localhost:${setupPort}/api/claim-pairing-code`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: 'GONE01', serverUrl: `http://localhost:${mockCloudPort}` }),
    });
    assert.equal(res.status, 404);
    const cfg = JSON.parse(fs.readFileSync(path.join(tmpDir, 'config.json'), 'utf-8'));
    assert.ok(!cfg.agentToken);
  });
});
```

- [ ] **Step 3: Run to verify fail**

Run: `cd print-agent-desktop && node --test test/setup-server.test.js`
Expected: FAIL — endpoint doesn't exist.

- [ ] **Step 4: Add the endpoint**

Open `print-agent-desktop/src/setup-server.js`. After the existing endpoints (e.g., `POST /api/save-config`), add the handler:

```js
app.post('/api/claim-pairing-code', express.json(), async (req, res) => {
  const rawCode = String(req.body?.code || '').replace(/[-\s]/g, '').toUpperCase();
  const serverUrl = String(req.body?.serverUrl || '').replace(/\/$/, '');
  if (!rawCode || !serverUrl) {
    return res.status(400).json({ error: 'code and serverUrl required' });
  }
  const agentId = getAgentId();
  const platform = 'windows';
  const appVersion = pkg.version;

  try {
    const claimRes = await fetch(`${serverUrl}/api/v1/print-agent/pair/claim`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: rawCode, agentId, platform, appVersion }),
    });
    const body = await claimRes.json().catch(() => ({}));
    if (!claimRes.ok) {
      return res.status(claimRes.status).json({ error: body?.error || 'claim_failed' });
    }
    if (!body?.token) {
      return res.status(502).json({ error: 'no_token_in_response' });
    }
    writeConfig({
      agentToken: body.token,
      serverUrl: body.serverUrl || serverUrl,
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(502).json({ error: err.message || 'fetch_failed' });
  }
});
```

Ensure the file's imports include:

```js
import express from 'express';
import { writeConfig } from './config.js';
import { getAgentId } from './agentId.js';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const pkg = require('../package.json');
```

If `setupPort` is hardcoded to 19100, allow override via `RESTROBOMB_SETUP_PORT` env var so tests can use a different port.

- [ ] **Step 5: Run to verify pass**

Run: `cd print-agent-desktop && node --test test/setup-server.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add print-agent-desktop/src/setup-server.js print-agent-desktop/test/setup-server.test.js
git commit -m "feat(print-agent): setup-server endpoint for short-code pairing" -m "POST /api/claim-pairing-code { code, serverUrl } proxies to the cloud's /api/v1/print-agent/pair/claim, persists agentToken + serverUrl to local config.json on success. Normalizes the short code (strips hyphens, uppercases). Sends agentId (stable per-install UUID), platform: 'windows', appVersion from package.json. Returns 200 on success, propagates the cloud's status code on failure. Setup-server port overridable via RESTROBOMB_SETUP_PORT for tests." -m "Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

### Task 6: Setup wizard UI — add Step 1 "Enter pairing code"

**Files:**
- Modify: `print-agent-desktop/setup-ui/index.html`

Add a new step (or replace the existing token-paste step) that asks for the 6-character pairing code. On submit, POST to `/api/claim-pairing-code`. On 200, advance to the printer-discovery step. The legacy "paste long token" path can stay as an "Advanced" collapsible.

- [ ] **Step 1: Read the existing wizard HTML**

Run: `cat print-agent-desktop/setup-ui/index.html | head -100` to understand the existing step layout, styling, and JavaScript patterns. Don't modify other steps unless necessary.

- [ ] **Step 2: Insert a "Pair with restaurant" step at the start**

Add a new step section. Pattern (adapt to match the existing styling):

```html
<div id="step-pair" class="step active">
  <h2>Step 1: Pair with your restaurant</h2>
  <p>Open the RestroBomb dashboard, go to Settings → Printer &amp; Agent → "Pair new device", and type the 6-character code here.</p>
  <form id="pair-form" autocomplete="off">
    <label for="server-url">Server URL</label>
    <input id="server-url" type="url" required value="https://api.restrobomb.com" />
    <label for="pair-code">Pairing code</label>
    <input id="pair-code" type="text" required maxlength="7" placeholder="XXX-XXX" autocapitalize="characters" />
    <button type="submit">Pair</button>
    <p id="pair-error" class="error" hidden></p>
    <details>
      <summary>Advanced — paste a long token</summary>
      <p>If your restaurant gave you a 36-character token directly, paste it below:</p>
      <textarea id="legacy-token" rows="2" placeholder="00000000-0000-0000-0000-000000000000"></textarea>
      <button type="button" id="legacy-save">Save token</button>
    </details>
  </form>
</div>
```

JavaScript handler (add to the existing `<script>` block):

```js
document.getElementById('pair-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = document.getElementById('pair-code').value.trim();
  const serverUrl = document.getElementById('server-url').value.trim();
  const errEl = document.getElementById('pair-error');
  errEl.hidden = true;
  try {
    const res = await fetch('/api/claim-pairing-code', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, serverUrl }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      errEl.textContent = body?.error === 'invalid_or_expired'
        ? 'That code expired or was already used. Generate a new one from the dashboard.'
        : (body?.error || `Failed (${res.status})`);
      errEl.hidden = false;
      return;
    }
    document.getElementById('step-pair').classList.remove('active');
    document.getElementById('step-printer').classList.add('active');
  } catch (err) {
    errEl.textContent = err.message || 'Network error';
    errEl.hidden = false;
  }
});
```

Match the existing styles + step IDs (read the file first before patching).

- [ ] **Step 3: Manual smoke**

Run: `cd print-agent-desktop && npm start`. The setup wizard should open at `http://localhost:19100` if no config exists. Walk through:

1. Generate a pairing code in the dashboard (Settings → Printer & Agent → Pair new device).
2. Type the code into the EXE wizard.
3. Wizard advances to printer-discovery step.
4. Verify `config.json` has the new `agentToken` + `serverUrl`.

- [ ] **Step 4: Commit**

```bash
git add print-agent-desktop/setup-ui/index.html
git commit -m "feat(print-agent): wizard short-code pairing step" -m "Replaces the previous token-paste flow as the primary path: field for serverUrl (default https://api.restrobomb.com), 6-character pair code input (hyphen tolerated), POST /api/claim-pairing-code → token persisted, advance to printer step. 'Advanced' collapsible retains the legacy paste-token path for one release in case operators have unscanned codes. Operator can now pair without copying a 36-char UUID — they just type the 6-char code shown in the dashboard." -m "Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Phase 3 — Server URL env override + CLAUDE.md

### Task 7: `RESTROBOMB_SERVER_URL` env override in `config.js`

**Files:**
- Modify: `print-agent-desktop/src/config.js`

**Audit:** Issue 5.5.

- [ ] **Step 1: Override serverUrl from env when present**

In `print-agent-desktop/src/config.js`, find `DEFAULT_CONFIG` and replace the `serverUrl` line:

```js
const DEFAULT_CONFIG = {
  serverUrl: process.env.RESTROBOMB_SERVER_URL || process.env.RESTROBOMB_DEFAULT_SERVER_URL || 'https://api.restrobomb.com',
  agentToken: '',
  printer: {
    type: 'windows',
    name: '',
    ip: '',
    port: 9100,
  },
};
```

(`RESTROBOMB_DEFAULT_SERVER_URL` is what the test in Task 5 sets; `RESTROBOMB_SERVER_URL` is the operator-facing name from the audit/spec.)

- [ ] **Step 2: Verify no test regression**

Run: `cd print-agent-desktop && node --test test/`
Expected: all tests pass (~12-15 tests across 5 files).

- [ ] **Step 3: Commit**

```bash
git add print-agent-desktop/src/config.js
git commit -m "feat(print-agent): RESTROBOMB_SERVER_URL env override" -m "Dev installs no longer require hand-editing config.json to change the server URL. Setting RESTROBOMB_SERVER_URL=http://localhost:5000 makes the default config point at a local server. Prod installs keep the hardcoded https://api.restrobomb.com default. Closes audit issue 5.5." -m "Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

### Task 8: Update CLAUDE.md with EXE pairing flow

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: Append a new bullet after the dashboard pairing one**

Find the "Dashboard pairing UI" bullet in CLAUDE.md's print-agent section. Insert immediately after it:

```markdown
- **Windows EXE pairing + bug fixes (2026-05-22):** EXE consumes the dashboard's pair codes via a new local-server endpoint and persists the cloud-issued token to its config file.
  - **New setup-wizard step:** `POST /api/claim-pairing-code { code, serverUrl }` on the local 19100 server proxies to the cloud's `/api/v1/print-agent/pair/claim`. Strips hyphens, sends `agentId` + `platform: 'windows'` + `appVersion`. On 200, persists `agentToken` + `serverUrl` to `config.json`. The legacy paste-long-token path stays as an "Advanced" collapsible for one release.
  - **Config migration:** legacy `config.printer = { type, name, ip, port }` is auto-migrated to `config.printers.bill` on first launch using a legacy→transport map (`windows/usb → usb`, `bluetooth/ble → bluetooth`, `lan → lan`). Idempotent.
  - **BT driver re-discovers on cache miss:** previously, every EXE restart threw "not in noble cache" until the operator re-ran discovery. Now a missing peripheral triggers an 8-second targeted BLE scan filtered by deviceId.
  - **BT keep-alive (5 min):** connection stays open after print; idle timer resets on every print; closes gracefully on EXE shutdown. Cuts overhead from ~3s/print to <100ms.
  - **Windows `copy /b` stderr capture:** failure errors now carry the printer-driver text ("system cannot find the printer", etc.) instead of a bare non-zero exit code.
  - **`RESTROBOMB_SERVER_URL` env override** for dev installs (and also `RESTROBOMB_AGENT_DIR_OVERRIDE` for test isolation, `RESTROBOMB_SETUP_PORT` to avoid clashing with the default 19100).
  - **Closes audit issues:** 5.1, 5.2, 5.3, 5.4, 5.5.
  - **Distribute step:** build the new installer via `cd print-agent-desktop && npm run build:exe && npm run build:setup`. Upload the installer to DO Spaces and update `PRINT_AGENT_WINDOWS_URL` env var on the cloud server so `GET /print-agent/version` returns the new download URL.
```

- [ ] **Step 2: Commit**

```bash
git add CLAUDE.md
git commit -m "docs(claude): Windows EXE pairing + bug fixes" -m "Documents the 2026-05-22 EXE work: new setup-wizard /api/claim-pairing-code endpoint, config auto-migration (legacy printer → printers.bill), BT driver re-discover on cache miss + keep-alive (5 min), Windows copy /b stderr capture, RESTROBOMB_SERVER_URL env override. Closes audit issues 5.1-5.5." -m "Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

### Task 9: Build a fresh EXE installer + smoke (operator runbook)

**Files:**
- None (build + manual verification)

- [ ] **Step 1: Build the EXE + installer**

Run: `cd print-agent-desktop && npm run build:exe`
Expected: produces a packed binary (check existing `build:exe` script output for the path).

Run: `cd print-agent-desktop && npm run build:setup`
Expected: produces the installer artifact (check `installer/build.js` output path).

- [ ] **Step 2: Manual smoke on a Windows VM (operator runbook)**

If you have access to a Windows machine or VM:

1. Uninstall any previous version. Delete `%APPDATA%/RestroBomb Print Agent/` to start fresh.
2. Install the new EXE.
3. Setup wizard opens at `http://localhost:19100`.
4. Type a fresh pairing code from the dashboard's Settings → Printer & Agent.
5. Wizard advances to printer-discovery step.
6. (If a real BT thermal printer is available) Pair it. Send a test print.
7. Restart the EXE (close from tray, relaunch). Verify it reconnects to the cloud + reuses the BT pairing without re-discovery.

If no Windows access at hand: this step is for the operator at deploy time.

- [ ] **Step 3: Optional — upload to DO Spaces + update env**

Out of scope for this plan (ops task). Deployer needs to:
1. Upload the new installer to DO Spaces.
2. Set `PRINT_AGENT_WINDOWS_VERSION` and `PRINT_AGENT_WINDOWS_URL` env vars on the cloud server.
3. Restart the cloud server so `GET /print-agent/version` returns the new URL.

No commit unless installer build artifacts are committed (usually not).

---

## Self-review (controller's responsibility)

**Spec coverage** (against `2026-05-21-printing-multi-device-strategy-design.md` §7):

| Spec section | Plan task | Notes |
|---|---|---|
| §7.1 BT reconnect on startup | Task 2 | ✓ |
| §7.2 BT keep-alive 5 min | Task 3 | ✓ |
| §7.3 Windows queue stderr capture | Task 4 | ✓ |
| §7.4 Config migration | Task 1 | ✓ |
| §7.5 Server URL env override | Task 7 | ✓ |
| §7.6 Short-code pairing in setup wizard | Tasks 5+6 | ✓ |

**Placeholder scan:** every task has concrete code. No "TBD" or "TODO" placeholders. Tasks where the existing file shape is unknown (Tasks 5, 6) include explicit "read the file first" guidance with `cat` commands.

**Type consistency:** the new `config.printers[printerKey]` shape (`{ transport, name?, ip?, port?, deviceId? }`) is used consistently in Task 1 (migration writes), Task 2 (BT reads), Task 3 (BT reads), Task 4 (Windows uses `name`). Test patterns share the same `RESTROBOMB_AGENT_DIR_OVERRIDE` env var.

**Dependency order:**
- Tasks 1–4 are independent (different files).
- Task 5 depends on Task 1 (uses `writeConfig` and the dir override).
- Task 6 depends on Task 5.
- Task 7 is independent.
- Task 8 (CLAUDE.md) is last.
- Task 9 is the build/smoke step after all code lands.

---

**End of plan.**
