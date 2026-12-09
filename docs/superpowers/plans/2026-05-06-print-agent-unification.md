# Print Agent Unification — Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the maze of LAN-direct + Web-Bluetooth-manual + USB-network-URL paths with one model — every merchant installs an EXE (or Android app, parallel work) that drains a relay queue tagged with a routing key (`bill`, `kot`, station). Server always queues, agent always drains, browser keeps Web Bluetooth manual click + `window.print()` as fallbacks.

**Architecture:** Cloud emits `print:job { jobId, printerKey, payload, label, type }` to the restaurant's socket room. The Desktop EXE (Windows V1) reads its local `config.json` printer-key map and dispatches to the right driver (Bluetooth via `noble`, Windows print queue, LAN TCP). First-to-ack wins; pending jobs auto-expire after 1 hour. Browser dashboard shrinks to management + setup + manual fallback.

**Tech Stack:** Node.js + Express + Mongoose (server). React + Vite + Tailwind (dashboard). Electron + `pkg` + `@abandonware/noble` (Desktop EXE, Windows-only V1). `node:test` for tests, project convention.

**Plan-time deviations from spec (acknowledged after exploring code):**

- The existing `print:ack` wire protocol uses `status: 'ok' | 'fail'` (per `order.socket.js:97`), not `'printed' | 'failed'`. Plan keeps the existing wire convention; the controller maps wire `'ok' → 'printed'` and `'fail' → 'failed'` for the internal `PrintJob.status` field. Existing agent code (`print-agent-desktop/src/agent.js`) already emits the wire format — no breakage.
- The 30-min replay-on-reconnect loop in `order.socket.js:125-148` already loads pending jobs and emits them. After this work, it must include `printerKey` in the emitted payload.
- CLAUDE.md's KOT pattern note (lines mentioning "auto-print only when `settings.printerType === 'lan'`") becomes false after the gate-removal task. Updated in the same PR.

---

## File structure

**New files:**

| Path | Responsibility |
|---|---|
| `print-agent-desktop/src/printers/bluetooth.js` | `noble`-backed Windows BLE adapter — discover + pair + print |
| `print-agent-desktop/src/printers/windowsQueue.js` | Extracted USB/Windows-print-queue printing |
| `print-agent-desktop/src/printers/lan.js` | Extracted raw TCP printing |
| `print-agent-desktop/src/printerRouter.js` | New — `routeAndPrint({printerKey, escposBytes})` dispatching |
| `print-agent-desktop/src/agentId.js` | Persistent UUID generated on first install |
| `print-agent-desktop/test/printerRouter.test.js` | Unit tests for the router |
| `print-agent-desktop/test/bluetooth.test.js` | Unit tests for BT adapter (noble mocked) |
| `print-agent-desktop/test/agent.test.js` | Integration tests for socket connect + job handling |
| `client/src/components/owner/AgentStatusPill.jsx` | Top-bar status pill |
| `client/src/components/owner/PrinterModeSelector.jsx` | Settings → Printer & Agent UI |
| `client/src/components/owner/PrinterModeMigrationBanner.jsx` | One-time banner after deploy |

**Modified files:**

| Path | Change |
|---|---|
| `server/src/models/Restaurant.js` | Add `printers` Map, `printAgentStatus` subdoc, collapse `printerType` enum, add `dismissedFlags` if missing |
| `server/src/models/PrintJob.js` | Add `printerKey` field + `agentAcked` subdoc + 1-hour TTL on pending |
| `server/src/services/printer.service.js` | Drop `printerType === 'lan'` gate in `printOrderReceipt`; drop direct-TCP branch from `sendToPrinter`; pass `printerKey: 'bill'` to `queuePrintJob` |
| `server/src/services/kot.service.js` | Drop `printerType === 'lan'` gate in `printOrderKOT`; pass `printerKey: 'kot'` to `queuePrintJob` |
| `server/src/sockets/order.socket.js` | Add `agent:hello` handler; include `printerKey` in `print:job` emit + replay payload |
| `server/src/controllers/restaurant.controller.js` | Add `getPrintAgentStatus` handler |
| `server/src/routes/restaurant.routes.js` | Add `GET /me/print-agent/status` route |
| `server/src/scripts/migrate-printer-types.js` | New — one-time migration script for legacy `printerType` values |
| `print-agent-desktop/package.json` | Add `@abandonware/noble`; add test script |
| `print-agent-desktop/src/config.js` | Add `printers` field structure + `agentId` getter |
| `print-agent-desktop/src/printer.js` | Convert from monolithic functions to thin wrapper that re-exports `printerRouter.routeAndPrint` |
| `print-agent-desktop/src/agent.js` | Emit `agent:hello` on connect; route incoming `print:job` by `printerKey` |
| `print-agent-desktop/setup-ui/index.html` | Add Steps 2-4 of setup wizard (discover, assign, test) — uses safe DOM methods (no innerHTML on untrusted strings) |
| `print-agent-desktop/src/setup-server.js` | Add HTTP endpoints for the new wizard steps |
| `client/src/pages/owner/SettingsPage.jsx` | Replace existing printer card with new `PrinterModeSelector` |
| `client/src/layouts/OwnerLayout.jsx` | Mount `<AgentStatusPill>` in topbar; mount `<PrinterModeMigrationBanner>` once |
| `CLAUDE.md` | Update KOT pattern note (no longer LAN-only); update Dyno aggregator note's reference to printer modes if needed |

**Files to delete:**

```
print-agent/                                          # entire folder (headless single-printer Node script, superseded)
```

---

## Tasks

### Task 1: Schema deltas — `Restaurant.printers`, `printAgentStatus`, collapsed enum + `PrintJob.printerKey` + `agentAcked`

**Files:**
- Modify: `server/src/models/Restaurant.js`
- Modify: `server/src/models/PrintJob.js`
- Create: `server/src/models/printAgentSchemas.test.js`

- [ ] **Step 1: Create the test file**

Create `server/src/models/printAgentSchemas.test.js`:

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('Print agent schema deltas', () => {
  let mongoServer, Restaurant, PrintJob;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('./Restaurant.js')).default;
    PrintJob = (await import('./PrintJob.js')).default;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), PrintJob.deleteMany({})]);
  });

  test('Restaurant.printers Map round-trips entries', async () => {
    const r = await Restaurant.create({
      name: 'Test',
      slug: 'test-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printers: {
        bill: { printerKey: 'bill', label: 'Counter Munbyn', transport: 'usb' },
        kot: { printerKey: 'kot', label: 'Kitchen MUNBYN-P3', transport: 'bluetooth' },
      },
    });
    const reloaded = await Restaurant.findById(r._id).lean();
    assert.equal(reloaded.printers.bill.label, 'Counter Munbyn');
    assert.equal(reloaded.printers.bill.transport, 'usb');
    assert.equal(reloaded.printers.kot.transport, 'bluetooth');
  });

  test('Restaurant.printAgentStatus persists and reads back', async () => {
    const r = await Restaurant.create({
      name: 'Test',
      slug: 'test-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgentStatus: {
        agentId: 'abc-123',
        version: '1.2.0',
        printerKeys: ['bill', 'kot'],
        lastSeenAt: new Date(),
      },
    });
    const reloaded = await Restaurant.findById(r._id).lean();
    assert.equal(reloaded.printAgentStatus.agentId, 'abc-123');
    assert.equal(reloaded.printAgentStatus.version, '1.2.0');
    assert.deepEqual(reloaded.printAgentStatus.printerKeys, ['bill', 'kot']);
    assert.ok(reloaded.printAgentStatus.lastSeenAt instanceof Date);
  });

  test('Restaurant.settings.printerType accepts new values agent/bluetooth/browser_print', async () => {
    for (const pt of ['none', 'agent', 'bluetooth', 'browser_print']) {
      const r = await Restaurant.create({
        name: 'Test', slug: 'test-' + pt + Date.now(),
        orderType: 'delivery',
        owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'h' },
        plan: { tier: 'starter', isActive: true },
        settings: { printerType: pt },
      });
      assert.equal(r.settings.printerType, pt);
    }
  });

  test('Restaurant.settings.printerType rejects old values lan/usb/local/network/browser', async () => {
    for (const pt of ['lan', 'usb', 'local', 'network', 'browser']) {
      await assert.rejects(
        async () => await Restaurant.create({
          name: 'Test', slug: 'rej-' + pt + Date.now(),
          orderType: 'delivery',
          owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'h' },
          plan: { tier: 'starter', isActive: true },
          settings: { printerType: pt },
        }),
        /printerType/i,
      );
    }
  });

  test('PrintJob.printerKey defaults to "bill"', async () => {
    const j = await PrintJob.create({
      restaurantId: new mongoose.Types.ObjectId(),
      payload: 'eHl6',
      label: 'test',
    });
    assert.equal(j.printerKey, 'bill');
  });

  test('PrintJob.agentAcked subdoc accepts ack data', async () => {
    const j = await PrintJob.create({
      restaurantId: new mongoose.Types.ObjectId(),
      printerKey: 'kot',
      payload: 'eHl6',
      label: 'test',
      agentAcked: {
        agentId: 'abc-123',
        status: 'printed',
        ackedAt: new Date(),
      },
    });
    const reloaded = await PrintJob.findById(j._id).lean();
    assert.equal(reloaded.agentAcked.status, 'printed');
    assert.equal(reloaded.agentAcked.agentId, 'abc-123');
  });
});
```

- [ ] **Step 2: Run, verify FAIL**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb/.worktrees/print-agent-unify/server
node --test src/models/printAgentSchemas.test.js
```

Expected: failures because `printers`, `printAgentStatus` don't exist; new `printerType` enum values rejected; old enum values still accepted; `printerKey` and `agentAcked` not on `PrintJob`.

- [ ] **Step 3: Update `Restaurant.js` — collapse `printerType` enum**

In `server/src/models/Restaurant.js`, find the line:

```js
      printerType: { type: String, enum: ['none', 'local', 'network', 'lan', 'usb', 'browser'], default: 'none' },
```

Replace with:

```js
      printerType: { type: String, enum: ['none', 'agent', 'bluetooth', 'browser_print'], default: 'none' },
```

- [ ] **Step 4: Add `Restaurant.printers` Map**

In `server/src/models/Restaurant.js`, add a new top-level field on `RestaurantSchema` (alongside `settings`, `integrations`, etc.):

```js
    /** Per-key printer declarations (the "what" — keys + transport hint).
     *  Physical mapping (BT address, USB queue name, IP) lives only on the agent's local config.json — never sent to cloud. */
    printers: {
      type: Map,
      of: new Schema(
        {
          printerKey: { type: String, required: true },
          label: { type: String },
          transport: { type: String, enum: ['bluetooth', 'usb', 'lan'], required: true },
          enabled: { type: Boolean, default: true },
          createdAt: { type: Date, default: Date.now },
        },
        { _id: false }
      ),
      default: undefined,
    },
```

- [ ] **Step 5: Add `Restaurant.printAgentStatus`**

In `server/src/models/Restaurant.js`, immediately after the `printers` field added in Step 4:

```js
    /** Last-known state of the merchant's print agent (EXE or Android app). Updated on every agent:hello WS event. */
    printAgentStatus: {
      agentId: { type: String },
      version: { type: String },
      printerKeys: { type: [String], default: undefined },
      lastSeenAt: { type: Date },
    },
```

- [ ] **Step 6: Update `PrintJob.js` — add `printerKey` + `agentAcked` + pending TTL**

In `server/src/models/PrintJob.js`, modify the schema body:

```js
const PrintJobSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    /** 'receipt' for ESC/POS thermal, 'invoice' for PDF network, 'kot' for kitchen order ticket */
    type: { type: String, enum: ['receipt', 'invoice', 'kot'], default: 'receipt' },
    /** Routing key — agent uses this to pick the physical printer. 'bill' | 'kot' | <station> */
    printerKey: { type: String, default: 'bill' },
    /** Base64-encoded ESC/POS or PDF bytes */
    payload: { type: String, required: true },
    /** pending → printed | failed */
    status: { type: String, enum: ['pending', 'printed', 'failed'], default: 'pending', index: true },
    /** Human-readable label shown in relay logs */
    label: { type: String },
    printedAt: { type: Date },
    failReason: { type: String },
    /** Number of relay pickup attempts */
    attempts: { type: Number, default: 0 },
    /** Set when an agent acks. First-to-ack wins via conditional update on status='pending'. */
    agentAcked: {
      agentId: { type: String },
      status: { type: String, enum: ['printed', 'failed'] },
      ackedAt: { type: Date },
      errorMessage: { type: String },
    },
  },
  { timestamps: true }
);
```

Then modify the indexes section at the bottom:

```js
/** Compound index for relay polling: pending jobs for a restaurant, oldest first */
PrintJobSchema.index({ restaurantId: 1, status: 1, createdAt: 1 });

/** Auto-expire printed/failed jobs after 24 hours */
PrintJobSchema.index({ printedAt: 1 }, { expireAfterSeconds: 86400, partialFilterExpression: { status: { $in: ['printed', 'failed'] } } });

/** Auto-expire pending jobs after 1 hour (no agent picked them up) */
PrintJobSchema.index({ createdAt: 1 }, { expireAfterSeconds: 3600, partialFilterExpression: { status: 'pending' } });
```

- [ ] **Step 7: Run, verify PASS (6 tests)**

```bash
cd server && node --test src/models/printAgentSchemas.test.js
```

- [ ] **Step 8: Commit**

```bash
git add server/src/models/Restaurant.js server/src/models/PrintJob.js server/src/models/printAgentSchemas.test.js
git commit -m "feat(print-agent): schema deltas — printers Map, printAgentStatus, collapsed enum, printerKey + agentAcked"
```

---

### Task 2: One-time migration script for legacy `printerType` values

**Files:**
- Create: `server/src/scripts/migrate-printer-types.js`
- Create: `server/src/scripts/migrate-printer-types.test.js`

- [ ] **Step 1: Write the failing test**

Create `server/src/scripts/migrate-printer-types.test.js`:

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('migrate-printer-types', () => {
  let mongoServer, Restaurant, runMigration;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    runMigration = (await import('./migrate-printer-types.js')).runMigration;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
  });

  async function makeWithRawPrinterType(raw) {
    const slug = 'r-' + raw + '-' + Date.now();
    await Restaurant.collection.insertOne({
      name: 'Test', slug,
      orderType: 'delivery',
      owner: { name: 'O', email: 'o' + slug + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { printerType: raw },
    });
    return slug;
  }

  test('migrates lan → agent', async () => {
    const slug = await makeWithRawPrinterType('lan');
    const result = await runMigration();
    assert.equal(result.migrated, 1);
    const r = await Restaurant.collection.findOne({ slug });
    assert.equal(r.settings.printerType, 'agent');
  });

  test('migrates usb → agent', async () => {
    const slug = await makeWithRawPrinterType('usb');
    await runMigration();
    const r = await Restaurant.collection.findOne({ slug });
    assert.equal(r.settings.printerType, 'agent');
  });

  test('migrates local → agent', async () => {
    const slug = await makeWithRawPrinterType('local');
    await runMigration();
    const r = await Restaurant.collection.findOne({ slug });
    assert.equal(r.settings.printerType, 'agent');
  });

  test('migrates network → browser_print', async () => {
    const slug = await makeWithRawPrinterType('network');
    await runMigration();
    const r = await Restaurant.collection.findOne({ slug });
    assert.equal(r.settings.printerType, 'browser_print');
  });

  test('migrates browser → bluetooth', async () => {
    const slug = await makeWithRawPrinterType('browser');
    await runMigration();
    const r = await Restaurant.collection.findOne({ slug });
    assert.equal(r.settings.printerType, 'bluetooth');
  });

  test('leaves none unchanged', async () => {
    const slug = await makeWithRawPrinterType('none');
    await runMigration();
    const r = await Restaurant.collection.findOne({ slug });
    assert.equal(r.settings.printerType, 'none');
  });

  test('flags migrated restaurants for the dashboard banner', async () => {
    await makeWithRawPrinterType('lan');
    await runMigration();
    const r = await Restaurant.collection.findOne({});
    assert.equal(r.dismissedFlags?.printerModeMigration, false);
  });

  test('idempotent — second run is a no-op', async () => {
    await makeWithRawPrinterType('lan');
    await runMigration();
    const second = await runMigration();
    assert.equal(second.migrated, 0);
  });
});
```

- [ ] **Step 2: Run, verify FAIL**

```bash
cd server && node --test src/scripts/migrate-printer-types.test.js
```

- [ ] **Step 3: Implement the migration**

Create `server/src/scripts/migrate-printer-types.js`:

```js
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const MAPPING = {
  lan: 'agent',
  usb: 'agent',
  local: 'agent',
  network: 'browser_print',
  browser: 'bluetooth',
};

/**
 * One-time migration of Restaurant.settings.printerType from the legacy enum
 * (none/local/network/lan/usb/browser) to the simplified enum
 * (none/agent/bluetooth/browser_print).
 *
 * Sets dismissedFlags.printerModeMigration=false so the dashboard shows a
 * one-time banner. Idempotent — re-running on a clean DB is a no-op.
 *
 * @returns {Promise<{migrated: number, byMapping: Record<string, number>}>}
 */
export async function runMigration() {
  const byMapping = Object.fromEntries(Object.keys(MAPPING).map((k) => [k, 0]));
  let migrated = 0;

  for (const [from, to] of Object.entries(MAPPING)) {
    const result = await Restaurant.collection.updateMany(
      { 'settings.printerType': from },
      {
        $set: {
          'settings.printerType': to,
          'dismissedFlags.printerModeMigration': false,
        },
      }
    );
    byMapping[from] = result.modifiedCount;
    migrated += result.modifiedCount;
  }

  return { migrated, byMapping };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error('MONGODB_URI required'); process.exit(1); }
  await mongoose.connect(uri);
  const result = await runMigration();
  console.log('Migration complete:', JSON.stringify(result, null, 2));
  await mongoose.disconnect();
}
```

- [ ] **Step 4: Run, verify PASS (8 tests)**

```bash
cd server && node --test src/scripts/migrate-printer-types.test.js
```

- [ ] **Step 5: Commit**

```bash
git add server/src/scripts/migrate-printer-types.js server/src/scripts/migrate-printer-types.test.js
git commit -m "feat(print-agent): migration script for legacy printerType values"
```

---

### Task 3: Drop the `printerType === 'lan'` gate in `printOrderReceipt`; queue with `printerKey: 'bill'`

**Files:**
- Modify: `server/src/services/printer.service.js`
- Modify: `server/src/services/printer.service.test.js`

- [ ] **Step 1: Append failing test**

Append to `server/src/services/printer.service.test.js` (create the file if it doesn't exist with the standard test scaffolding):

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('printOrderReceipt — always queues with printerKey=bill', () => {
  let mongoServer, Restaurant, PrintJob, printOrderReceipt;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    PrintJob = (await import('../models/PrintJob.js')).default;
    process.env.PRINT_MODE = 'relay';
    printOrderReceipt = (await import('./printer.service.js')).printOrderReceipt;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), PrintJob.deleteMany({})]);
  });

  async function makeRestaurant(printerType = 'agent') {
    return await Restaurant.create({
      name: 'T', slug: 'r-' + printerType + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o' + Math.random() + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { printerType },
    });
  }

  test('printerType=agent → queues a PrintJob with printerKey=bill', async () => {
    const r = await makeRestaurant('agent');
    await printOrderReceipt(
      { _id: new mongoose.Types.ObjectId(), orderNumber: 'ORD-0001', items: [], total: 0 },
      r
    );
    const jobs = await PrintJob.find({ restaurantId: r._id });
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].printerKey, 'bill');
    assert.equal(jobs[0].type, 'receipt');
  });

  test('printerType=bluetooth → still queues (gate dropped)', async () => {
    const r = await makeRestaurant('bluetooth');
    await printOrderReceipt(
      { _id: new mongoose.Types.ObjectId(), orderNumber: 'ORD-0002', items: [], total: 0 },
      r
    );
    const jobs = await PrintJob.find({ restaurantId: r._id });
    assert.equal(jobs.length, 1);
  });

  test('printerType=browser_print → still queues (gate dropped)', async () => {
    const r = await makeRestaurant('browser_print');
    await printOrderReceipt(
      { _id: new mongoose.Types.ObjectId(), orderNumber: 'ORD-0003', items: [], total: 0 },
      r
    );
    const jobs = await PrintJob.find({ restaurantId: r._id });
    assert.equal(jobs.length, 1);
  });

  test('printerType=none → does NOT queue (no printer configured)', async () => {
    const r = await makeRestaurant('none');
    await printOrderReceipt(
      { _id: new mongoose.Types.ObjectId(), orderNumber: 'ORD-0004', items: [], total: 0 },
      r
    );
    const jobs = await PrintJob.find({ restaurantId: r._id });
    assert.equal(jobs.length, 0);
  });
});
```

- [ ] **Step 2: Run, verify FAIL**

```bash
cd server && node --test src/services/printer.service.test.js
```

- [ ] **Step 3: Modify `printer.service.js`'s `printOrderReceipt`**

Open `server/src/services/printer.service.js`. Locate `printOrderReceipt`. Replace its body with:

```js
export async function printOrderReceipt(order, restaurantOrName) {
  let restaurant = restaurantOrName;
  if (typeof restaurantOrName === 'string') {
    restaurant = { name: restaurantOrName, settings: {} };
  }
  const settings = restaurant?.settings || {};
  if (settings.printerType === 'none') {
    return;
  }
  try {
    const buf = buildEscPosOrderReceipt(order, restaurant);
    const restaurantId = restaurant._id || restaurant.id;
    const label = `Bill #${order?.orderNumber || order?._id}`;
    await queuePrintJob(restaurantId, buf, { type: 'receipt', printerKey: 'bill', label });
    console.log(`[printer] Queued bill print for ${label}`);
  } catch (err) {
    console.error('[printer] queue receipt failed:', err.message);
  }
}
```

- [ ] **Step 4: Run, verify PASS (4 tests)**

```bash
cd server && node --test src/services/printer.service.test.js
```

- [ ] **Step 5: Commit**

```bash
git add server/src/services/printer.service.js server/src/services/printer.service.test.js
git commit -m "feat(print-agent): drop printerType=lan gate from printOrderReceipt; always queue with printerKey=bill"
```

---

### Task 4: Drop the gate in `printOrderKOT`; queue with `printerKey: 'kot'`

**Files:**
- Modify: `server/src/services/kot.service.js`
- Modify: `server/src/services/kot.service.test.js`

- [ ] **Step 1: Find existing gate + tests**

```bash
grep -n "no_lan_printer\|printerType" /Users/dashdub/Documents/SaaS/restrobomb/.worktrees/print-agent-unify/server/src/services/kot.service.js
```

- [ ] **Step 2: Append failing test**

Append to `server/src/services/kot.service.test.js`:

```js
describe('printOrderKOT — always queues (gate dropped, V1 print agent unification)', () => {
  beforeEach(async () => {
    process.env.PRINT_MODE = 'relay';
  });

  test('printerType=agent → KOT queues with printerKey=kot', async () => {
    const r = await Restaurant.create({
      name: 'T', slug: 'kot-agent-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o' + Math.random() + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { printerType: 'agent', kot: { enabled: true } },
    });
    const o = await Order.create({
      restaurantId: r._id, customerName: 't', items: [{ name: 'Tea', quantity: 1, price: 20 }],
      subtotal: 20, total: 20, status: 'received', orderType: 'delivery',
    });
    const result = await printOrderKOT(o, r, { triggeredBy: 'auto-punch' });
    assert.equal(result.printed, true);
    const jobs = await PrintJob.find({ restaurantId: r._id, type: 'kot' });
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].printerKey, 'kot');
  });

  test('printerType=bluetooth → KOT still queues (gate dropped)', async () => {
    const r = await Restaurant.create({
      name: 'T', slug: 'kot-bt-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o' + Math.random() + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { printerType: 'bluetooth', kot: { enabled: true } },
    });
    const o = await Order.create({
      restaurantId: r._id, customerName: 't', items: [{ name: 'Tea', quantity: 1, price: 20 }],
      subtotal: 20, total: 20, status: 'received', orderType: 'delivery',
    });
    const result = await printOrderKOT(o, r, { triggeredBy: 'auto-punch' });
    assert.equal(result.printed, true);
  });

  test('printerType=none → KOT skipped (no printer configured)', async () => {
    const r = await Restaurant.create({
      name: 'T', slug: 'kot-none-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o' + Math.random() + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { printerType: 'none', kot: { enabled: true } },
    });
    const o = await Order.create({
      restaurantId: r._id, customerName: 't', items: [{ name: 'Tea', quantity: 1, price: 20 }],
      subtotal: 20, total: 20, status: 'received', orderType: 'delivery',
    });
    const result = await printOrderKOT(o, r, { triggeredBy: 'auto-punch' });
    assert.equal(result.printed, false);
    assert.equal(result.reason, 'no_printer');
  });

  test('settings.kot.enabled=false still skips (toggle stays)', async () => {
    const r = await Restaurant.create({
      name: 'T', slug: 'kot-off-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o' + Math.random() + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { printerType: 'agent', kot: { enabled: false } },
    });
    const o = await Order.create({
      restaurantId: r._id, customerName: 't', items: [{ name: 'Tea', quantity: 1, price: 20 }],
      subtotal: 20, total: 20, status: 'received', orderType: 'delivery',
    });
    const result = await printOrderKOT(o, r, { triggeredBy: 'auto-punch' });
    assert.equal(result.printed, false);
    assert.equal(result.reason, 'disabled');
  });
});
```

- [ ] **Step 3: Run, verify FAIL on the agent/bluetooth tests**

```bash
cd server && node --test src/services/kot.service.test.js
```

- [ ] **Step 4: Modify `printOrderKOT` in `kot.service.js`**

Find the existing skip block in `printOrderKOT`:

```js
  if (!settings.printerType || settings.printerType === 'none') {
    return { printed: false, reason: 'no_printer' };
  }
  if (settings.printerType !== 'lan' || !settings.lanPrinterIp) {
    return { printed: false, reason: 'no_lan_printer' };
  }
```

Replace with:

```js
  if (!settings.printerType || settings.printerType === 'none') {
    return { printed: false, reason: 'no_printer' };
  }
```

Then in the same function, replace the `sendToPrinter` call:

```js
    await sendToPrinter(restaurantId, settings.lanPrinterIp, settings.lanPrinterPort, buffer, label, { type: 'kot' });
```

with:

```js
    await queuePrintJob(restaurantId, buffer, { type: 'kot', printerKey: 'kot', label });
```

(Add `import { queuePrintJob } from './printer.service.js';` at the top if not already imported.)

- [ ] **Step 5: Run, verify PASS**

```bash
cd server && node --test src/services/kot.service.test.js
```

- [ ] **Step 6: Commit**

```bash
git add server/src/services/kot.service.js server/src/services/kot.service.test.js
git commit -m "feat(print-agent): drop printerType=lan gate from printOrderKOT; queue with printerKey=kot"
```

---

### Task 5: Extend `queuePrintJob` to accept and emit `printerKey`; drop direct-TCP path from `sendToPrinter`

**Files:**
- Modify: `server/src/services/printer.service.js`
- Modify: `server/src/services/printer.service.test.js`

- [ ] **Step 1: Append failing tests**

Append to `server/src/services/printer.service.test.js`:

```js
describe('queuePrintJob — printerKey + emit', () => {
  beforeEach(async () => {
    await PrintJob.deleteMany({});
    process.env.PRINT_MODE = 'relay';
  });

  test('persists printerKey on the PrintJob doc', async () => {
    const queuePrintJob = (await import('./printer.service.js')).queuePrintJob;
    const restaurantId = new mongoose.Types.ObjectId();
    const buf = Buffer.from('test');
    await queuePrintJob(restaurantId, buf, { type: 'kot', printerKey: 'tandoor', label: 'Test KOT' });
    const job = await PrintJob.findOne({ restaurantId });
    assert.equal(job.printerKey, 'tandoor');
    assert.equal(job.type, 'kot');
    assert.equal(job.label, 'Test KOT');
  });

  test('defaults printerKey to "bill" when omitted', async () => {
    const queuePrintJob = (await import('./printer.service.js')).queuePrintJob;
    const restaurantId = new mongoose.Types.ObjectId();
    const buf = Buffer.from('test');
    await queuePrintJob(restaurantId, buf, { type: 'receipt', label: 'Test bill' });
    const job = await PrintJob.findOne({ restaurantId });
    assert.equal(job.printerKey, 'bill');
  });
});
```

- [ ] **Step 2: Run, verify FAIL**

```bash
cd server && node --test src/services/printer.service.test.js
```

- [ ] **Step 3: Update `queuePrintJob` to accept `printerKey`**

In `server/src/services/printer.service.js`, find:

```js
export async function queuePrintJob(restaurantId, buffer, opts = {}) {
  const job = await PrintJob.create({
    restaurantId,
    type: opts.type || 'receipt',
    payload: buffer.toString('base64'),
    label: opts.label || 'Print job',
  });
  console.log(`[printer] Queued print job ${job._id} for restaurant ${restaurantId}`);
  return job;
}
```

Replace with:

```js
export async function queuePrintJob(restaurantId, buffer, opts = {}) {
  const job = await PrintJob.create({
    restaurantId,
    type: opts.type || 'receipt',
    printerKey: opts.printerKey || 'bill',
    payload: buffer.toString('base64'),
    label: opts.label || 'Print job',
  });
  if (_io && restaurantId) {
    _io.to(`restaurant:${restaurantId}`).emit('print:job', {
      jobId: job._id.toString(),
      printerKey: job.printerKey,
      payload: job.payload,
      label: job.label || opts.label || 'Print job',
      type: job.type,
    });
  }
  console.log(`[printer] Queued ${job.type} print job ${job._id} (printerKey=${job.printerKey})`);
  return job;
}
```

- [ ] **Step 4: Drop direct-TCP from `sendToPrinter` (keep PRINT_MODE=direct as dev escape)**

In the same file, locate `sendToPrinter`:

```js
export async function sendToPrinter(restaurantId, host, port, buffer, label, opts = {}) {
  const rid = restaurantId?.toString?.() ?? restaurantId;
  const type = opts.type || 'receipt';

  if (PRINT_MODE === 'relay') {
    const job = await queuePrintJob(rid, buffer, { type, label });
    if (_io && rid) {
      _io.to(`restaurant:${rid}`).emit('print:job', {
        jobId: job._id.toString(),
        payload: job.payload,
        label: job.label || label || 'Print job',
        type: job.type || type,
      });
    }
    return job;
  }

  return sendEscPosToLan(host, port, buffer);
}
```

Replace with:

```js
export async function sendToPrinter(restaurantId, host, port, buffer, label, opts = {}) {
  const rid = restaurantId?.toString?.() ?? restaurantId;
  const type = opts.type || 'receipt';
  const printerKey = opts.printerKey || (type === 'kot' ? 'kot' : 'bill');

  if (PRINT_MODE === 'direct' && host) {
    return sendEscPosToLan(host, port, buffer);
  }

  return queuePrintJob(rid, buffer, { type, printerKey, label });
}
```

- [ ] **Step 5: Run, verify all printer.service tests pass**

```bash
cd server && node --test src/services/printer.service.test.js
```

- [ ] **Step 6: Commit**

```bash
git add server/src/services/printer.service.js server/src/services/printer.service.test.js
git commit -m "feat(print-agent): queuePrintJob persists+emits printerKey; sendToPrinter defaults to relay queue"
```

---

### Task 6: Socket — emit `printerKey` in `print:job` payload + replay; add `agent:hello` handler

**Files:**
- Modify: `server/src/sockets/order.socket.js`

- [ ] **Step 1: Update the replay loop to include `printerKey`**

In `server/src/sockets/order.socket.js`, find the replay block (around line 134-140):

```js
        for (const job of pendingJobs) {
          socket.emit('print:job', {
            jobId: job._id.toString(),
            payload: job.payload,
            label: job.label,
            type: job.type,
          });
        }
```

Replace with:

```js
        for (const job of pendingJobs) {
          socket.emit('print:job', {
            jobId: job._id.toString(),
            printerKey: job.printerKey || 'bill',
            payload: job.payload,
            label: job.label,
            type: job.type,
          });
        }
```

- [ ] **Step 2: Add the `agent:hello` handler**

In the same file, inside the `if (agentToken)` block (around line 90, before the `socket.on('print:ack', ...)`):

```js
      socket.on('agent:hello', async (payload) => {
        if (socket.data.role !== 'print_agent') return;
        const { agentId, version, printerKeys } = payload || {};
        if (!agentId) return;
        try {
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
          console.log(`[print] Agent ${agentId} hello (v${version}, keys=${(printerKeys || []).join(',')}) for restaurant ${restaurantId}`);
        } catch (e) {
          console.error('[print] agent:hello handler error:', e.message);
        }
      });
```

- [ ] **Step 3: Sanity check — file parses + all existing tests still pass**

```bash
cd server && node --check src/sockets/order.socket.js
node --test src/services/printer.service.test.js src/services/kot.service.test.js
```

- [ ] **Step 4: Commit**

```bash
git add server/src/sockets/order.socket.js
git commit -m "feat(print-agent): include printerKey in print:job emit + replay; add agent:hello handler"
```

---

### Task 7: `GET /restaurants/me/print-agent/status` endpoint

**Files:**
- Modify: `server/src/controllers/restaurant.controller.js`
- Modify: `server/src/routes/restaurant.routes.js`
- Create: `server/src/controllers/printAgentStatus.test.js`

- [ ] **Step 1: Write failing test**

Create `server/src/controllers/printAgentStatus.test.js`:

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('GET /me/print-agent/status', () => {
  let mongoServer, app, Restaurant, getPrintAgentStatus;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    getPrintAgentStatus = (await import('./restaurant.controller.js')).getPrintAgentStatus;

    app = express();
    app.use(express.json());
    app.get('/test/agent-status', (req, res, next) => {
      req.user = { restaurantId: req.query.rid };
      next();
    }, getPrintAgentStatus);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
  });

  test('returns connected=true if lastSeenAt within 90s', async () => {
    const supertest = (await import('supertest')).default;
    const r = await Restaurant.create({
      name: 'T', slug: 't-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgentStatus: {
        agentId: 'abc', version: '1.0.0', printerKeys: ['bill', 'kot'],
        lastSeenAt: new Date(Date.now() - 30 * 1000),
      },
    });
    const res = await supertest(app).get(`/test/agent-status?rid=${r._id}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.connected, true);
    assert.equal(res.body.agentId, 'abc');
    assert.equal(res.body.version, '1.0.0');
    assert.deepEqual(res.body.printerKeys, ['bill', 'kot']);
  });

  test('returns connected=false if lastSeenAt older than 90s', async () => {
    const supertest = (await import('supertest')).default;
    const r = await Restaurant.create({
      name: 'T', slug: 't-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgentStatus: {
        agentId: 'abc', version: '1.0.0', printerKeys: ['bill'],
        lastSeenAt: new Date(Date.now() - 5 * 60 * 1000),
      },
    });
    const res = await supertest(app).get(`/test/agent-status?rid=${r._id}`);
    assert.equal(res.body.connected, false);
    assert.ok(res.body.lastSeenAt);
  });

  test('returns connected=false + null fields if never connected', async () => {
    const supertest = (await import('supertest')).default;
    const r = await Restaurant.create({
      name: 'T', slug: 't-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
    });
    const res = await supertest(app).get(`/test/agent-status?rid=${r._id}`);
    assert.equal(res.body.connected, false);
    assert.equal(res.body.agentId, null);
    assert.equal(res.body.lastSeenAt, null);
  });
});
```

- [ ] **Step 2: Run, verify FAIL**

```bash
cd server && node --test src/controllers/printAgentStatus.test.js
```

- [ ] **Step 3: Add `getPrintAgentStatus` controller**

In `server/src/controllers/restaurant.controller.js`, append:

```js
const AGENT_STALE_MS = 90 * 1000;

/** GET /api/v1/restaurants/me/print-agent/status — auth: requireOwner */
export async function getPrintAgentStatus(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });
    const r = await Restaurant.findById(restaurantId).select('printAgentStatus').lean();
    if (!r) return res.status(404).json({ error: 'Restaurant not found' });
    const status = r.printAgentStatus || {};
    const lastSeenAt = status.lastSeenAt || null;
    const connected = !!(lastSeenAt && Date.now() - lastSeenAt.getTime() < AGENT_STALE_MS);
    res.json({
      connected,
      agentId: status.agentId || null,
      version: status.version || null,
      printerKeys: status.printerKeys || [],
      lastSeenAt,
    });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 4: Wire the route**

In `server/src/routes/restaurant.routes.js`, find where existing `/me/...` routes are mounted (e.g. `/me/print-agent-token`). Add alongside them:

```js
router.get('/me/print-agent/status', requireOwner, requireActivePlan, restaurantController.getPrintAgentStatus);
```

- [ ] **Step 5: Run, verify PASS**

```bash
cd server && node --test src/controllers/printAgentStatus.test.js
node --check src/routes/restaurant.routes.js
```

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/restaurant.controller.js server/src/routes/restaurant.routes.js server/src/controllers/printAgentStatus.test.js
git commit -m "feat(print-agent): GET /me/print-agent/status — drives dashboard status pill"
```

---

### Task 8: Add `noble` dependency + create `bluetooth.js` driver in `print-agent-desktop`

**Files:**
- Modify: `print-agent-desktop/package.json`
- Create: `print-agent-desktop/src/printers/bluetooth.js`
- Create: `print-agent-desktop/test/bluetooth.test.js`

- [ ] **Step 1: Add `noble` to `print-agent-desktop/package.json`**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb/.worktrees/print-agent-unify/print-agent-desktop
npm install --save @abandonware/noble
```

If `npm install` fails on macOS due to noble's BLE peer dependencies, use:

```bash
npm install --save @abandonware/noble --no-optional --ignore-scripts
```

- [ ] **Step 2: Add a test script to `package.json`**

In `print-agent-desktop/package.json`, add to `scripts`:

```json
"test": "node --test test/"
```

- [ ] **Step 3: Write failing test for `bluetooth.js` API surface**

Create `print-agent-desktop/test/bluetooth.test.js`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as bt from '../src/printers/bluetooth.js';

describe('bluetooth driver — API surface', () => {
  test('exports discoverBluetoothPrinters function', () => {
    assert.equal(typeof bt.discoverBluetoothPrinters, 'function');
  });
  test('exports printToBluetooth function', () => {
    assert.equal(typeof bt.printToBluetooth, 'function');
  });
  test('exports KNOWN_PRINTER_SERVICE_UUIDS array', () => {
    assert.ok(Array.isArray(bt.KNOWN_PRINTER_SERVICE_UUIDS));
    assert.ok(bt.KNOWN_PRINTER_SERVICE_UUIDS.length > 0);
  });
  test('discoverBluetoothPrinters returns a promise', () => {
    const p = bt.discoverBluetoothPrinters({ scanSeconds: 0 });
    assert.ok(p && typeof p.then === 'function');
  });
});
```

- [ ] **Step 4: Run, verify FAIL**

```bash
cd print-agent-desktop && node --test test/bluetooth.test.js
```

- [ ] **Step 5: Implement `bluetooth.js`**

Create `print-agent-desktop/src/printers/bluetooth.js`:

```js
import { createRequire } from 'module';

let _noble = null;
function getNoble() {
  if (_noble) return _noble;
  const require = createRequire(import.meta.url);
  _noble = require('@abandonware/noble');
  return _noble;
}

export const KNOWN_PRINTER_SERVICE_UUIDS = [
  '49535343fe7d4ae58fa99fafd205e455',
  '6e400001b5a3f393e0a9e50e24dcca9e',
  '0000ffe000001000800000805f9b34fb',
  '000018f000001000800000805f9b34fb',
];

const CHUNK_SIZE = 180;

export async function discoverBluetoothPrinters({ scanSeconds = 8 } = {}) {
  const noble = getNoble();
  const found = new Map();
  return new Promise((resolve, reject) => {
    const onDiscover = (peripheral) => {
      const advertisedSvcs = (peripheral.advertisement.serviceUuids || []).map((u) => u.toLowerCase().replace(/-/g, ''));
      const hasPrinterSvc = advertisedSvcs.some((s) => KNOWN_PRINTER_SERVICE_UUIDS.includes(s));
      const name = peripheral.advertisement.localName || '';
      const looksLikePrinter = /printer|pos|munbyn|epson|star|thermal/i.test(name);
      if (!hasPrinterSvc && !looksLikePrinter) return;
      found.set(peripheral.id, {
        id: peripheral.id,
        name: name || 'Unnamed printer',
        address: peripheral.address || peripheral.id,
        rssi: peripheral.rssi,
      });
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
      cleanup();
      resolve(Array.from(found.values()));
    }, scanSeconds * 1000);
  });
}

export async function printToBluetooth(deviceId, escposBytes) {
  const noble = getNoble();
  const peripheral = noble._peripherals?.[deviceId];
  if (!peripheral) {
    throw new Error(`BLE peripheral ${deviceId} not in noble cache — re-run discoverBluetoothPrinters first`);
  }

  await new Promise((resolve, reject) => {
    peripheral.connect((err) => err ? reject(err) : resolve());
  });

  try {
    const { characteristics } = await new Promise((resolve, reject) => {
      peripheral.discoverAllServicesAndCharacteristics((err, services, characteristics) => {
        if (err) return reject(err);
        resolve({ services, characteristics });
      });
    });

    const writable = characteristics.find((c) => c.properties.includes('write') || c.properties.includes('writeWithoutResponse'));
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
```

- [ ] **Step 6: Run, verify PASS (4 tests)**

```bash
cd print-agent-desktop && node --test test/bluetooth.test.js
```

- [ ] **Step 7: Commit**

```bash
git add print-agent-desktop/package.json print-agent-desktop/package-lock.json print-agent-desktop/src/printers/bluetooth.js print-agent-desktop/test/bluetooth.test.js
git commit -m "feat(print-agent): add noble + bluetooth.js driver (Windows BLE)"
```

---

### Task 9: Extract `windowsQueue.js` and `lan.js` from existing `printer.js`

**Files:**
- Create: `print-agent-desktop/src/printers/windowsQueue.js`
- Create: `print-agent-desktop/src/printers/lan.js`

- [ ] **Step 1: Create `windowsQueue.js`**

Create `print-agent-desktop/src/printers/windowsQueue.js`:

```js
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

export async function printToWindowsQueue(printerName, escposBytes) {
  if (!printerName) throw new Error('printerName required');
  const tmpDir = process.env.TEMP || 'C:\\Windows\\Temp';
  const tmpFile = path.join(tmpDir, 'rbprint_' + Date.now() + '.bin');
  fs.writeFileSync(tmpFile, escposBytes);
  try {
    execFileSync('cmd', ['/c', 'copy', '/b', tmpFile, '\\\\localhost\\' + printerName], {
      stdio: 'ignore',
      timeout: 15000,
      windowsHide: true,
    });
  } finally {
    try { fs.unlinkSync(tmpFile); } catch { /* ignore */ }
  }
}

export function detectWindowsPrinters() {
  try {
    const raw = execFileSync(
      'powershell',
      ['-NoProfile', '-Command', 'Get-Printer | Select-Object -Property Name,PortName,PrinterStatus | ConvertTo-Json'],
      { encoding: 'utf-8', timeout: 10000, windowsHide: true }
    );
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list
      .filter((p) => p.Name)
      .map((p) => ({ name: p.Name, type: 'windows', address: p.Name, port: p.PortName || '' }));
  } catch {
    return [];
  }
}
```

- [ ] **Step 2: Create `lan.js`**

Create `print-agent-desktop/src/printers/lan.js`:

```js
import net from 'net';
import os from 'os';

export function printToLan(ip, port, escposBytes) {
  const portNum = Number(port) || 9100;
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host: ip, port: portNum }, () => {
      sock.write(escposBytes, (err) => {
        if (err) { sock.destroy(); reject(err); return; }
        sock.end();
      });
    });
    const timeout = setTimeout(() => {
      sock.destroy();
      reject(new Error('LAN printer connection timeout'));
    }, 12000);
    sock.on('error', (err) => { clearTimeout(timeout); reject(err); });
    sock.on('close', () => { clearTimeout(timeout); resolve(); });
  });
}

export async function scanLanPrinters() {
  const ifaces = os.networkInterfaces();
  const subnets = [];
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal && iface.netmask === '255.255.255.0') {
        const parts = iface.address.split('.');
        subnets.push(parts[0] + '.' + parts[1] + '.' + parts[2]);
      }
    }
  }

  const found = [];
  const TIMEOUT = 300;
  function probe(ip) {
    return new Promise((resolve) => {
      const sock = net.createConnection({ host: ip, port: 9100, timeout: TIMEOUT }, () => {
        sock.destroy();
        resolve(ip);
      });
      sock.on('error', () => resolve(null));
      sock.on('timeout', () => { sock.destroy(); resolve(null); });
    });
  }
  for (const subnet of subnets) {
    for (let batch = 1; batch <= 254; batch += 30) {
      const promises = [];
      for (let i = batch; i < Math.min(batch + 30, 255); i++) promises.push(probe(subnet + '.' + i));
      const results = await Promise.all(promises);
      for (const ip of results) {
        if (ip) found.push({ name: 'LAN Printer (' + ip + ')', type: 'lan', address: ip, port: 9100 });
      }
    }
  }
  return found;
}
```

- [ ] **Step 3: Verify both files parse**

```bash
cd print-agent-desktop
node --check src/printers/windowsQueue.js src/printers/lan.js
```

- [ ] **Step 4: Commit**

```bash
git add print-agent-desktop/src/printers/windowsQueue.js print-agent-desktop/src/printers/lan.js
git commit -m "feat(print-agent): extract windowsQueue and lan drivers from monolithic printer.js"
```

---

### Task 10: Create `printerRouter.js`; refactor `printer.js` to thin re-export

**Files:**
- Create: `print-agent-desktop/src/printerRouter.js`
- Create: `print-agent-desktop/src/agentId.js`
- Create: `print-agent-desktop/test/printerRouter.test.js`
- Modify: `print-agent-desktop/src/config.js`
- Modify: `print-agent-desktop/src/printer.js`

- [ ] **Step 1: Write failing test for router**

Create `print-agent-desktop/test/printerRouter.test.js`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { routeAndPrint } from '../src/printerRouter.js';

describe('printerRouter — routeAndPrint', () => {
  test('routes printerKey="bill" with transport=usb to windows queue driver', async () => {
    let called = null;
    await routeAndPrint(
      { printerKey: 'bill', escposBytes: Buffer.from('test') },
      {
        config: { printers: { bill: { transport: 'usb', name: 'POS-58' } } },
        drivers: {
          windowsQueue: async (name, bytes) => { called = { driver: 'windowsQueue', name, bytes }; },
        },
      }
    );
    assert.equal(called.driver, 'windowsQueue');
    assert.equal(called.name, 'POS-58');
    assert.deepEqual([...called.bytes], [...Buffer.from('test')]);
  });

  test('routes transport=bluetooth to BT driver', async () => {
    let called = null;
    await routeAndPrint(
      { printerKey: 'kot', escposBytes: Buffer.from('kot bytes') },
      {
        config: { printers: { kot: { transport: 'bluetooth', deviceId: 'bt-xyz' } } },
        drivers: {
          bluetooth: async (deviceId, bytes) => { called = { driver: 'bluetooth', deviceId, bytes }; },
        },
      }
    );
    assert.equal(called.driver, 'bluetooth');
    assert.equal(called.deviceId, 'bt-xyz');
  });

  test('routes transport=lan to LAN driver', async () => {
    let called = null;
    await routeAndPrint(
      { printerKey: 'tandoor', escposBytes: Buffer.from('lan') },
      {
        config: { printers: { tandoor: { transport: 'lan', ip: '192.168.1.10', port: 9100 } } },
        drivers: {
          lan: async (ip, port, bytes) => { called = { driver: 'lan', ip, port, bytes }; },
        },
      }
    );
    assert.equal(called.driver, 'lan');
    assert.equal(called.ip, '192.168.1.10');
    assert.equal(called.port, 9100);
  });

  test('throws when printerKey is not in config', async () => {
    await assert.rejects(
      () => routeAndPrint(
        { printerKey: 'unknown', escposBytes: Buffer.from('x') },
        { config: { printers: { bill: { transport: 'usb', name: 'POS' } } }, drivers: {} }
      ),
      /No printer assigned for key "unknown"/
    );
  });

  test('throws when transport is unknown', async () => {
    await assert.rejects(
      () => routeAndPrint(
        { printerKey: 'bill', escposBytes: Buffer.from('x') },
        { config: { printers: { bill: { transport: 'parallel', port: 'LPT1' } } }, drivers: {} }
      ),
      /Unknown transport: parallel/
    );
  });
});
```

- [ ] **Step 2: Run, verify FAIL**

```bash
cd print-agent-desktop && node --test test/printerRouter.test.js
```

- [ ] **Step 3: Implement `printerRouter.js`**

Create `print-agent-desktop/src/printerRouter.js`:

```js
import { readConfig } from './config.js';
import { printToWindowsQueue } from './printers/windowsQueue.js';
import { printToLan } from './printers/lan.js';
import { printToBluetooth } from './printers/bluetooth.js';

export async function routeAndPrint({ printerKey, escposBytes }, overrides = {}) {
  const config = overrides.config ?? readConfig();
  const target = config.printers?.[printerKey];
  if (!target) throw new Error(`No printer assigned for key "${printerKey}"`);

  const drivers = {
    windowsQueue: printToWindowsQueue,
    bluetooth: printToBluetooth,
    lan: printToLan,
    ...overrides.drivers,
  };

  switch (target.transport) {
    case 'usb':
    case 'windows':
      return drivers.windowsQueue(target.name, escposBytes);
    case 'bluetooth':
      return drivers.bluetooth(target.deviceId, escposBytes);
    case 'lan':
      return drivers.lan(target.ip, target.port || 9100, escposBytes);
    default:
      throw new Error(`Unknown transport: ${target.transport}`);
  }
}
```

- [ ] **Step 4: Run router tests, verify PASS (5 tests)**

```bash
cd print-agent-desktop && node --test test/printerRouter.test.js
```

- [ ] **Step 5: Create `agentId.js`**

Create `print-agent-desktop/src/agentId.js`:

```js
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import os from 'os';

const ID_FILE = path.join(os.homedir(), '.restrobomb-print-agent', 'agent-id');

export function getAgentId() {
  try {
    if (fs.existsSync(ID_FILE)) {
      const id = fs.readFileSync(ID_FILE, 'utf-8').trim();
      if (id) return id;
    }
  } catch { /* fall through */ }
  const id = crypto.randomUUID();
  try {
    fs.mkdirSync(path.dirname(ID_FILE), { recursive: true });
    fs.writeFileSync(ID_FILE, id, 'utf-8');
  } catch (err) {
    console.error('[agentId] could not persist:', err.message);
  }
  return id;
}
```

- [ ] **Step 6: Update `config.js` to support `printers` map**

In `print-agent-desktop/src/config.js`, append:

```js
export function readConfigWithPrinters() {
  const config = readConfig();
  return { ...config, printers: config.printers || {} };
}

export function setPrinter(printerKey, printerConfig) {
  const config = readConfig();
  config.printers = config.printers || {};
  config.printers[printerKey] = printerConfig;
  writeConfig(config);
}

export function removePrinter(printerKey) {
  const config = readConfig();
  if (!config.printers) return;
  delete config.printers[printerKey];
  writeConfig(config);
}
```

- [ ] **Step 7: Replace `printer.js` with a thin re-export**

Replace the entire contents of `print-agent-desktop/src/printer.js` with:

```js
export { routeAndPrint } from './printerRouter.js';
export { detectWindowsPrinters } from './printers/windowsQueue.js';
export { scanLanPrinters } from './printers/lan.js';
export { discoverBluetoothPrinters } from './printers/bluetooth.js';

export async function printBuffer(buffer, label) {
  const { routeAndPrint } = await import('./printerRouter.js');
  return routeAndPrint({ printerKey: 'bill', escposBytes: buffer });
}

export async function testPrint(printerKey = 'bill') {
  const { routeAndPrint } = await import('./printerRouter.js');
  const ESC = 0x1b;
  const GS = 0x1d;
  const lines = [
    Buffer.from([ESC, 0x40]),
    Buffer.from([ESC, 0x61, 0x01]),
    Buffer.from([ESC, 0x45, 0x01]),
    Buffer.from('RestroBomb Print Agent\n'),
    Buffer.from([ESC, 0x45, 0x00]),
    Buffer.from('--------------------------------\n'),
    Buffer.from(`Test print for ${printerKey}\n`),
    Buffer.from(new Date().toLocaleString('en-IN') + '\n'),
    Buffer.from('--------------------------------\n'),
    Buffer.from('\n\n\n'),
    Buffer.from([GS, 0x56, 0x00]),
  ];
  return routeAndPrint({ printerKey, escposBytes: Buffer.concat(lines) });
}
```

- [ ] **Step 8: Verify everything still parses**

```bash
cd print-agent-desktop && node --check src/printer.js src/printerRouter.js src/agentId.js src/config.js
```

- [ ] **Step 9: Commit**

```bash
git add print-agent-desktop/src/printerRouter.js print-agent-desktop/src/agentId.js print-agent-desktop/src/config.js print-agent-desktop/src/printer.js print-agent-desktop/test/printerRouter.test.js
git commit -m "feat(print-agent): printerRouter + agentId; refactor printer.js to thin re-export"
```

---

### Task 11: Update `agent.js` — emit `agent:hello`, route incoming `print:job` by `printerKey`

**Files:**
- Modify: `print-agent-desktop/src/agent.js`
- Create: `print-agent-desktop/test/agent.test.js`

- [ ] **Step 1: Write failing integration test**

Create `print-agent-desktop/test/agent.test.js`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { handlePrintJob } from '../src/agent.js';

describe('agent — handlePrintJob', () => {
  test('routes by printerKey, calls socket.emit print:ack with status=ok on success', async () => {
    let acked = null;
    const socket = {
      emit: (event, payload) => { if (event === 'print:ack') acked = payload; },
    };
    let routed = null;
    const fakeRoute = async ({ printerKey, escposBytes }) => {
      routed = { printerKey, length: escposBytes.length };
    };
    await handlePrintJob(socket, {
      jobId: 'job-1',
      printerKey: 'kot',
      payload: Buffer.from('hello').toString('base64'),
      label: 'Test KOT',
    }, { agentId: 'agent-test', route: fakeRoute });
    assert.equal(routed.printerKey, 'kot');
    assert.equal(routed.length, 5);
    assert.equal(acked.jobId, 'job-1');
    assert.equal(acked.status, 'ok');
    assert.equal(acked.agentId, 'agent-test');
  });

  test('emits print:ack with status=fail on driver error', async () => {
    let acked = null;
    const socket = {
      emit: (event, payload) => { if (event === 'print:ack') acked = payload; },
    };
    const fakeRoute = async () => { throw new Error('printer offline'); };
    await handlePrintJob(socket, {
      jobId: 'job-2', printerKey: 'bill', payload: Buffer.from('x').toString('base64'),
    }, { agentId: 'agent-test', route: fakeRoute });
    assert.equal(acked.status, 'fail');
    assert.equal(acked.error, 'printer offline');
    assert.equal(acked.jobId, 'job-2');
  });

  test('defaults printerKey to "bill" when missing', async () => {
    let routed = null;
    const socket = { emit: () => {} };
    const fakeRoute = async ({ printerKey }) => { routed = printerKey; };
    await handlePrintJob(socket, {
      jobId: 'job-3', payload: Buffer.from('x').toString('base64'),
    }, { agentId: 'a', route: fakeRoute });
    assert.equal(routed, 'bill');
  });
});
```

- [ ] **Step 2: Run, verify FAIL**

```bash
cd print-agent-desktop && node --test test/agent.test.js
```

- [ ] **Step 3: Update `agent.js`**

Replace `print-agent-desktop/src/agent.js` with:

```js
import { io } from 'socket.io-client';
import { routeAndPrint } from './printerRouter.js';
import { readConfigWithPrinters } from './config.js';
import { getAgentId } from './agentId.js';
import { EventEmitter } from 'events';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const pkg = require('../package.json');

export const agentEvents = new EventEmitter();

let socket = null;

export async function handlePrintJob(socket, job, ctx) {
  const { jobId, printerKey, payload, label } = job || {};
  const route = ctx?.route ?? routeAndPrint;
  const agentId = ctx?.agentId;
  try {
    const buffer = Buffer.from(payload, 'base64');
    await route({ printerKey: printerKey || 'bill', escposBytes: buffer });
    socket.emit('print:ack', { jobId, status: 'ok', agentId });
    agentEvents.emit?.('status', 'connected', `Printed: ${label || jobId}`);
  } catch (err) {
    console.error(`[agent] print failed [${label || jobId}]:`, err.message);
    socket.emit('print:ack', { jobId, status: 'fail', error: err.message, agentId });
    agentEvents.emit?.('status', 'connected', `Print failed: ${err.message}`);
  }
}

export function startAgent() {
  const config = readConfigWithPrinters();
  if (!config.agentToken) {
    agentEvents.emit('status', 'error', 'No agent token configured');
    return;
  }

  const url = config.serverUrl.replace(/\/$/, '');
  const agentId = getAgentId();
  console.log('[agent] Connecting to ' + url + '... (agentId=' + agentId + ')');
  agentEvents.emit('status', 'connecting', 'Connecting to ' + url);

  socket = io(url, {
    auth: { agentToken: config.agentToken },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 30000,
  });

  socket.on('connect', () => {
    console.log('[agent] Connected — sending agent:hello');
    agentEvents.emit('status', 'connected', 'Connected to RestroBomb');
    socket.emit('agent:hello', {
      agentId,
      version: pkg.version,
      printerKeys: Object.keys(readConfigWithPrinters().printers || {}),
    });
  });

  socket.on('disconnect', (reason) => {
    console.warn('[agent] Disconnected: ' + reason);
    agentEvents.emit('status', 'disconnected', 'Disconnected: ' + reason);
  });

  socket.on('connect_error', (err) => {
    console.error('[agent] Connection error: ' + err.message);
    agentEvents.emit('status', 'error', 'Connection error: ' + err.message);
  });

  socket.on('print:job', (job) => handlePrintJob(socket, job, { agentId }));

  return socket;
}

export function stopAgent() {
  if (socket) { socket.disconnect(); socket = null; }
}

export function validateToken(serverUrl, token) {
  return new Promise((resolve) => {
    const url = serverUrl.replace(/\/$/, '');
    const testSocket = io(url, {
      auth: { agentToken: token },
      transports: ['websocket', 'polling'],
      reconnection: false,
      timeout: 8000,
    });
    const cleanup = (result) => { testSocket.disconnect(); resolve(result); };
    testSocket.on('connect', () => cleanup(true));
    testSocket.on('connect_error', () => cleanup(false));
    setTimeout(() => cleanup(false), 10000);
  });
}
```

- [ ] **Step 4: Run, verify all tests pass (3 agent + 5 router + 4 bluetooth = 12)**

```bash
cd print-agent-desktop && node --test test/
```

- [ ] **Step 5: Commit**

```bash
git add print-agent-desktop/src/agent.js print-agent-desktop/test/agent.test.js
git commit -m "feat(print-agent): agent.js routes print:job by printerKey + emits agent:hello"
```

---

### Task 12: Setup wizard — discover step + assign step + test step (using safe DOM methods)

**Files:**
- Modify: `print-agent-desktop/setup-ui/index.html`
- Modify: `print-agent-desktop/src/setup-server.js`

The wizard's JS uses `document.createElement` + `textContent` for ALL untrusted content (printer names from BLE / Windows queue could contain arbitrary strings). No `innerHTML` for untrusted strings.

- [ ] **Step 1: Add HTTP endpoints to `setup-server.js`**

In `print-agent-desktop/src/setup-server.js`, append (assume Express-like API, adapt to existing pattern):

```js
import { detectWindowsPrinters, scanLanPrinters, discoverBluetoothPrinters } from './printer.js';
import { setPrinter, removePrinter, readConfigWithPrinters } from './config.js';
import { testPrint } from './printer.js';

app.get('/api/setup/discover', async (req, res) => {
  try {
    const [windows, lan, bluetooth] = await Promise.all([
      Promise.resolve(detectWindowsPrinters()),
      scanLanPrinters().catch(() => []),
      discoverBluetoothPrinters({ scanSeconds: 6 }).catch(() => []),
    ]);
    res.json({ windows, lan, bluetooth });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/setup/assign', (req, res) => {
  try {
    const { printerKey, transport, name, deviceId, ip, port } = req.body || {};
    if (!printerKey || !transport) return res.status(400).json({ error: 'printerKey + transport required' });
    const printerConfig = { transport };
    if (transport === 'bluetooth') printerConfig.deviceId = deviceId;
    if (transport === 'usb' || transport === 'windows') printerConfig.name = name;
    if (transport === 'lan') { printerConfig.ip = ip; printerConfig.port = port || 9100; }
    setPrinter(printerKey, printerConfig);
    res.json({ ok: true, printers: readConfigWithPrinters().printers });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/setup/assign/:printerKey', (req, res) => {
  removePrinter(req.params.printerKey);
  res.json({ ok: true, printers: readConfigWithPrinters().printers });
});

app.post('/api/setup/test', async (req, res) => {
  try {
    const { printerKey } = req.body || {};
    if (!printerKey) return res.status(400).json({ error: 'printerKey required' });
    await testPrint(printerKey);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/setup/config', (req, res) => {
  const config = readConfigWithPrinters();
  res.json({
    agentToken: config.agentToken ? '***' : null,
    serverUrl: config.serverUrl,
    printers: config.printers,
  });
});
```

- [ ] **Step 2: Add UI for the three new wizard steps (safe DOM methods only)**

In `print-agent-desktop/setup-ui/index.html`, after the existing token-paste step, add the static markup:

```html
<!-- Step 2: Discover printers -->
<div id="step-discover" class="step" hidden>
  <h2>Step 2 — Discover printers</h2>
  <button id="btn-discover">Scan now</button>
  <div id="discover-status"></div>
  <div id="discover-results"></div>
  <button id="btn-discover-next" disabled>Next →</button>
</div>

<!-- Step 3: Assign printers -->
<div id="step-assign" class="step" hidden>
  <h2>Step 3 — Assign printers</h2>
  <div class="row">
    <label for="assign-bill">Bill printer:</label>
    <select id="assign-bill"></select>
    <button class="btn-test" data-key="bill">Test</button>
  </div>
  <div class="row">
    <label for="assign-kot">KOT printer:</label>
    <select id="assign-kot"></select>
    <button class="btn-test" data-key="kot">Test</button>
  </div>
  <div id="custom-keys"></div>
  <button id="btn-add-custom">+ Add custom printer (e.g. tandoor, bar)</button>
  <button id="btn-assign-next">Done</button>
</div>
```

Then add the JS — note: every place that puts a printer-supplied string into the DOM uses `textContent`, never `innerHTML`. `createElement` for structural nodes:

```html
<script>
async function discover() {
  const statusEl = document.getElementById('discover-status');
  const resultsEl = document.getElementById('discover-results');
  statusEl.textContent = 'Scanning...';

  const res = await fetch('/api/setup/discover');
  const { windows, lan, bluetooth } = await res.json();
  const all = [
    ...windows.map((p) => ({ label: '[USB] ' + p.name, transport: 'usb', name: p.name })),
    ...lan.map((p) => ({ label: '[LAN] ' + p.address, transport: 'lan', ip: p.address, port: p.port })),
    ...bluetooth.map((p) => ({ label: '[BT] ' + p.name + ' (' + p.id + ')', transport: 'bluetooth', deviceId: p.id })),
  ];
  window._discovered = all;

  // Safe text — no innerHTML
  statusEl.textContent = 'Found ' + all.length + ' printer(s)';

  // Clear + repopulate results using textContent for each line
  resultsEl.textContent = '';
  all.forEach((p, i) => {
    const div = document.createElement('div');
    div.textContent = (i + 1) + '. ' + p.label;
    resultsEl.appendChild(div);
  });

  document.getElementById('btn-discover-next').disabled = all.length === 0;
  populateSelects(all);
}

function populateSelects(printers) {
  ['assign-bill', 'assign-kot'].forEach((id) => {
    const sel = document.getElementById(id);
    if (!sel) return;
    sel.textContent = '';  // clear

    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = '— select —';
    sel.appendChild(placeholder);

    printers.forEach((p, i) => {
      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = p.label;  // safe text — printer names can contain anything
      sel.appendChild(opt);
    });
  });
  // Also re-populate any custom-key selects already added
  document.querySelectorAll('[id^="assign-"]').forEach((sel) => {
    if (sel.id === 'assign-bill' || sel.id === 'assign-kot') return;
    sel.textContent = '';
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = '— select —';
    sel.appendChild(placeholder);
    printers.forEach((p, i) => {
      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = p.label;
      sel.appendChild(opt);
    });
  });
}

async function assignPrinter(printerKey, idx) {
  const p = window._discovered[Number(idx)];
  if (!p) return;
  await fetch('/api/setup/assign', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ printerKey, ...p }),
  });
}

document.getElementById('btn-discover').onclick = discover;
document.getElementById('assign-bill').onchange = (e) => assignPrinter('bill', e.target.value);
document.getElementById('assign-kot').onchange = (e) => assignPrinter('kot', e.target.value);

document.querySelectorAll('.btn-test').forEach((btn) => {
  btn.onclick = async () => {
    const key = btn.dataset.key;
    const original = btn.textContent;
    btn.textContent = 'Printing…';
    try {
      const res = await fetch('/api/setup/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ printerKey: key }),
      });
      const data = await res.json();
      btn.textContent = data.ok ? 'Test ✓' : ('Failed: ' + (data.error || 'unknown'));
    } catch (err) {
      btn.textContent = 'Failed: ' + err.message;
    }
    setTimeout(() => { btn.textContent = original; }, 3000);
  };
});

document.getElementById('btn-add-custom').onclick = () => {
  const key = (prompt('Custom printer key (e.g. tandoor, bar):') || '').trim().toLowerCase();
  if (!key) return;
  // Whitelist: lowercase letters/numbers/hyphen only — defends against injecting weird IDs
  if (!/^[a-z0-9-]+$/.test(key)) {
    alert('Key must be lowercase letters, numbers, hyphen only');
    return;
  }
  const container = document.getElementById('custom-keys');

  const row = document.createElement('div');
  row.className = 'row';

  const label = document.createElement('label');
  label.textContent = key + ' printer:';
  label.htmlFor = 'assign-' + key;

  const sel = document.createElement('select');
  sel.id = 'assign-' + key;
  sel.onchange = (e) => assignPrinter(key, e.target.value);

  const testBtn = document.createElement('button');
  testBtn.textContent = 'Test';
  testBtn.dataset.key = key;
  testBtn.onclick = async () => {
    const original = testBtn.textContent;
    testBtn.textContent = 'Printing…';
    try {
      const res = await fetch('/api/setup/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ printerKey: key }),
      });
      const data = await res.json();
      testBtn.textContent = data.ok ? 'Test ✓' : ('Failed: ' + (data.error || 'unknown'));
    } catch (err) {
      testBtn.textContent = 'Failed: ' + err.message;
    }
    setTimeout(() => { testBtn.textContent = original; }, 3000);
  };

  row.appendChild(label);
  row.appendChild(sel);
  row.appendChild(testBtn);
  container.appendChild(row);

  // Re-populate the new select with the discovered printers
  if (window._discovered) populateSelects(window._discovered);
};
</script>
```

- [ ] **Step 3: Verify HTML + JS files parse**

```bash
cd print-agent-desktop && node --check src/setup-server.js
```

- [ ] **Step 4: Commit**

```bash
git add print-agent-desktop/setup-ui/index.html print-agent-desktop/src/setup-server.js
git commit -m "feat(print-agent): setup wizard — discover + assign + test print steps (safe DOM)"
```

---

### Task 13: Build verification of the EXE — `npm run build:exe` must still succeed (or document Windows-only)

**Files:** none modified — verification only.

- [ ] **Step 1: Try the existing build pipeline**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb/.worktrees/print-agent-unify/print-agent-desktop
npm run build:exe 2>&1 | tail -30
```

- [ ] **Step 2: Document the result**

If the build succeeds on the dev machine: great.

If the build fails because noble's native module can't be packaged on a non-Windows dev machine: this is expected. The final binary requires a Windows packaging machine. Document in the commit message.

- [ ] **Step 3: Commit (only if any fixes were needed)**

If you needed any tweaks to `package.json` or build config to keep `pkg` happy with the new files:

```bash
git add print-agent-desktop/package.json
git commit -m "build(print-agent): include printers/ + new src files in pkg targets"
```

(If no changes needed: skip this commit.)

---

### Task 14: Dashboard — `Settings → Printer & Agent` UI rewrite

**Files:**
- Create: `client/src/components/owner/PrinterModeSelector.jsx`
- Modify: `client/src/pages/owner/SettingsPage.jsx`

- [ ] **Step 1: Find the existing printer card in `SettingsPage.jsx`**

```bash
grep -n "printerType\|Receipt printer\|Browser print" /Users/dashdub/Documents/SaaS/restrobomb/.worktrees/print-agent-unify/client/src/pages/owner/SettingsPage.jsx | head -10
```

- [ ] **Step 2: Create the new component**

Create `client/src/components/owner/PrinterModeSelector.jsx`:

```jsx
import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';

const MODE_DESCRIPTIONS = {
  agent: 'EXE or Android app drives printing — silent, multi-printer support. Recommended.',
  bluetooth: 'Browser-side Web Bluetooth — manual click to print, single printer.',
  browser_print: 'System print dialog — works with any printer your device knows. You confirm each print.',
  none: 'No printer configured.',
};

export default function PrinterModeSelector({ restaurant, onSettingsSaved }) {
  const [mode, setMode] = useState(restaurant?.settings?.printerType || 'none');
  const [agentStatus, setAgentStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [savingToken, setSavingToken] = useState(false);

  useEffect(() => {
    if (mode === 'agent') {
      axios.get('/restaurants/me/print-agent/status')
        .then((res) => setAgentStatus(res.data))
        .catch(() => setAgentStatus({ connected: false }));
    }
  }, [mode]);

  async function saveMode(next) {
    setBusy(true);
    try {
      await axios.patch('/restaurants/me/settings', { printerType: next });
      setMode(next);
      onSettingsSaved?.();
    } catch (err) {
      alert('Failed: ' + (err.response?.data?.error || err.message));
    } finally {
      setBusy(false);
    }
  }

  async function regenerateToken() {
    if (!confirm('Regenerating the agent token will disconnect the current EXE/Android app. Proceed?')) return;
    setSavingToken(true);
    try {
      const res = await axios.post('/restaurants/me/print-agent-token');
      const token = res.data.printAgentToken || res.data.token;
      window.prompt('Copy this token into your print agent app:', token);
    } catch (err) {
      alert('Failed: ' + (err.response?.data?.error || err.message));
    } finally {
      setSavingToken(false);
    }
  }

  return (
    <div className="space-y-4">
      <h3 className="font-semibold text-gray-900">Printer mode</h3>
      <div className="space-y-2">
        {['agent', 'bluetooth', 'browser_print', 'none'].map((m) => (
          <label key={m} className="flex items-start gap-2 cursor-pointer">
            <input type="radio" name="printerType" value={m} checked={mode === m}
              onChange={() => saveMode(m)} disabled={busy} className="mt-1" />
            <span>
              <span className="font-medium">{m === 'agent' ? 'Agent (recommended)' :
                m === 'bluetooth' ? 'Web Bluetooth (manual)' :
                m === 'browser_print' ? 'Browser print (manual)' : 'None'}</span>
              <span className="block text-xs text-gray-600">{MODE_DESCRIPTIONS[m]}</span>
            </span>
          </label>
        ))}
      </div>

      {mode === 'agent' && (
        <div className="border rounded p-4 mt-4 bg-gray-50">
          <h4 className="font-semibold text-gray-900 mb-2">Print agent</h4>
          {agentStatus?.connected ? (
            <p className="text-sm text-green-700">● Connected ({agentStatus.version || 'unknown version'})</p>
          ) : agentStatus?.lastSeenAt ? (
            <p className="text-sm text-amber-700">● Offline (last seen {new Date(agentStatus.lastSeenAt).toLocaleString('en-IN')})</p>
          ) : (
            <p className="text-sm text-red-700">● Never connected — install the agent and paste a token</p>
          )}
          {agentStatus?.printerKeys?.length > 0 && (
            <div className="mt-2">
              <p className="text-xs text-gray-600 mb-1">Configured printers (synced from agent):</p>
              <ul className="text-sm">
                {agentStatus.printerKeys.map((k) => (
                  <li key={k}>✓ {k}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="mt-3 flex gap-2">
            <button onClick={regenerateToken} disabled={savingToken}
              className="px-3 py-1.5 text-sm bg-orange-500 text-white rounded hover:bg-orange-600 disabled:opacity-50">
              {savingToken ? 'Generating…' : 'Generate / regenerate token'}
            </button>
            <a href="/downloads/print-agent-setup.exe"
               className="px-3 py-1.5 text-sm bg-gray-200 rounded hover:bg-gray-300">
              Download EXE installer
            </a>
          </div>
          <p className="text-xs text-gray-500 mt-3">Android app coming soon.</p>
        </div>
      )}

      {mode === 'bluetooth' && (
        <p className="text-sm text-gray-600">Use the existing "Print KOT" / "Print bill" buttons on order rows. The browser will pair with your BT printer on first click.</p>
      )}

      {mode === 'browser_print' && (
        <p className="text-sm text-gray-600">When you click a print button, your system print dialog opens. Choose your printer and confirm.</p>
      )}
    </div>
  );
}
```

- [ ] **Step 3: Mount it in `SettingsPage.jsx`**

In `client/src/pages/owner/SettingsPage.jsx`, find the existing "Receipt printer" card. Replace it with:

```jsx
import PrinterModeSelector from '../../components/owner/PrinterModeSelector';

<Card title="Printer & Agent">
  <PrinterModeSelector restaurant={restaurant} onSettingsSaved={refreshRestaurant} />
</Card>
```

(Adapt to existing component structure — `refreshRestaurant` may be a different name; match the pattern.)

- [ ] **Step 4: Verify build**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb/.worktrees/print-agent-unify/client && npm run build 2>&1 | tail -5
```

- [ ] **Step 5: Commit**

```bash
git add client/src/components/owner/PrinterModeSelector.jsx client/src/pages/owner/SettingsPage.jsx
git commit -m "feat(print-agent): Settings → Printer & Agent UI — 3-mode picker + agent status"
```

---

### Task 15: Dashboard — `<AgentStatusPill>` topbar indicator

**Files:**
- Create: `client/src/components/owner/AgentStatusPill.jsx`
- Modify: `client/src/layouts/OwnerLayout.jsx`

- [ ] **Step 1: Create the pill component**

Create `client/src/components/owner/AgentStatusPill.jsx`:

```jsx
import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';

export default function AgentStatusPill({ printerType }) {
  const [status, setStatus] = useState(null);

  useEffect(() => {
    if (printerType !== 'agent') return;
    let timer;
    const poll = async () => {
      try {
        const res = await axios.get('/restaurants/me/print-agent/status');
        setStatus(res.data);
      } catch {
        setStatus({ connected: false });
      }
      timer = setTimeout(poll, 30 * 1000);
    };
    poll();
    return () => clearTimeout(timer);
  }, [printerType]);

  if (printerType !== 'agent') return null;
  if (!status) return null;

  let icon, text, color;
  if (status.connected) {
    icon = '✅'; text = 'Agent connected'; color = 'text-green-700';
  } else if (status.lastSeenAt) {
    const mins = Math.round((Date.now() - new Date(status.lastSeenAt).getTime()) / 60000);
    icon = '⚠️'; text = `Agent offline (${mins} min)`; color = 'text-amber-700';
  } else {
    icon = '❌'; text = 'Agent never connected'; color = 'text-red-700';
  }

  return (
    <Link to="/settings" className={`flex items-center gap-1 text-xs ${color} hover:underline`} title="Print agent status — click to manage">
      <span>{icon}</span>
      <span>{text}</span>
    </Link>
  );
}
```

- [ ] **Step 2: Mount in `OwnerLayout.jsx`**

In `client/src/layouts/OwnerLayout.jsx`, find the topbar JSX. Add the pill near the right side:

```jsx
import AgentStatusPill from '../components/owner/AgentStatusPill';

<AgentStatusPill printerType={restaurant?.settings?.printerType} />
```

- [ ] **Step 3: Verify build**

```bash
cd client && npm run build 2>&1 | tail -5
```

- [ ] **Step 4: Commit**

```bash
git add client/src/components/owner/AgentStatusPill.jsx client/src/layouts/OwnerLayout.jsx
git commit -m "feat(print-agent): AgentStatusPill in dashboard topbar"
```

---

### Task 16: Migration banner

**Files:**
- Create: `client/src/components/owner/PrinterModeMigrationBanner.jsx`
- Modify: `client/src/layouts/OwnerLayout.jsx`
- Modify: `server/src/controllers/restaurant.controller.js` (only if `dismissedFlags` endpoint absent)
- Modify: `server/src/routes/restaurant.routes.js` (only if endpoint absent)
- Modify: `server/src/models/Restaurant.js` (only if `dismissedFlags` field absent)

- [ ] **Step 1: Create the banner**

Create `client/src/components/owner/PrinterModeMigrationBanner.jsx`:

```jsx
import { useState } from 'react';
import { Link } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';

export default function PrinterModeMigrationBanner({ restaurant }) {
  const dismissed = restaurant?.dismissedFlags?.printerModeMigration;
  const [hidden, setHidden] = useState(dismissed !== false);

  if (hidden) return null;

  async function dismiss() {
    setHidden(true);
    try {
      await axios.patch('/restaurants/me/dismissed-flags', { printerModeMigration: true });
    } catch (err) {
      console.warn('Failed to persist banner dismissal:', err.message);
    }
  }

  return (
    <div className="bg-blue-50 border-b border-blue-200 px-4 py-2 flex items-center justify-between text-sm">
      <span className="text-blue-900">
        <strong>Printer settings simplified.</strong> Your previous printer mode was migrated. Visit{' '}
        <Link to="/settings" className="underline">Settings → Printer & Agent</Link> to review.
      </span>
      <button onClick={dismiss} className="ml-4 text-blue-700 hover:text-blue-900">Dismiss</button>
    </div>
  );
}
```

- [ ] **Step 2: Add the `dismissed-flags` PATCH endpoint** (if not already present)

```bash
grep -rn "dismissedFlags\|dismissed-flags" /Users/dashdub/Documents/SaaS/restrobomb/.worktrees/print-agent-unify/server/src --include="*.js" | head -5
```

If missing, add to `restaurant.controller.js`:

```js
export async function updateDismissedFlags(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });
    const updates = {};
    for (const [k, v] of Object.entries(req.body || {})) {
      if (typeof v === 'boolean') updates[`dismissedFlags.${k}`] = v;
    }
    if (Object.keys(updates).length === 0) return res.status(400).json({ error: 'No flags provided' });
    await Restaurant.updateOne({ _id: restaurantId }, { $set: updates });
    res.json({ ok: true });
  } catch (err) { next(err); }
}
```

And in `restaurant.routes.js`:

```js
router.patch('/me/dismissed-flags', requireOwner, requireActivePlan, restaurantController.updateDismissedFlags);
```

If `Restaurant.dismissedFlags` field is not declared in the schema, add to `Restaurant.js`:

```js
dismissedFlags: { type: Schema.Types.Mixed, default: undefined },
```

- [ ] **Step 3: Mount the banner in `OwnerLayout.jsx`**

```jsx
import PrinterModeMigrationBanner from '../components/owner/PrinterModeMigrationBanner';

<PrinterModeMigrationBanner restaurant={restaurant} />
```

- [ ] **Step 4: Verify build**

```bash
cd client && npm run build 2>&1 | tail -5
```

- [ ] **Step 5: Commit**

```bash
git add client/src/components/owner/PrinterModeMigrationBanner.jsx client/src/layouts/OwnerLayout.jsx server/src/controllers/restaurant.controller.js server/src/routes/restaurant.routes.js server/src/models/Restaurant.js
git commit -m "feat(print-agent): one-time migration banner + dismissedFlags endpoint"
```

---

### Task 17: Decommission `print-agent/`

**Files to delete:**

- `print-agent/` (entire folder)

- [ ] **Step 1: Confirm nothing references it**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb/.worktrees/print-agent-unify
grep -rn "print-agent[^/-]\|print-agent/index\|print-agent/install" --include="*.md" --include="*.json" --include="*.js" --include="*.sh" --exclude-dir=node_modules --exclude-dir=print-agent --exclude-dir=print-agent-desktop | head -10
```

Expected: only matches in CLAUDE.md (updated in Task 18) and possibly readme files. No code imports.

- [ ] **Step 2: Remove the folder**

```bash
rm -rf print-agent/
```

- [ ] **Step 3: Commit**

```bash
git add print-agent/
git commit -m "feat(print-agent): decommission headless print-agent (superseded by print-agent-desktop)"
```

---

### Task 18: Update CLAUDE.md

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: Find the existing print-agent + KOT references**

```bash
grep -n "print-agent\|printerType.*lan\|KOTs auto-print only" CLAUDE.md
```

- [ ] **Step 2: Update the project-structure table**

The table currently lists `print-agent/` + `print-agent-desktop/`. Change to just `print-agent-desktop/`:

```markdown
| `print-agent-desktop/` | Local thermal-printer bridge (Electron + noble for BT) — Windows EXE | — |
```

- [ ] **Step 3: Update the KOT pattern note**

In the Key Patterns section, find the KOT note that says "auto-print only when `settings.printerType === 'lan'`". Replace with:

```markdown
- **KOT (Kitchen Order Tickets):** Every `printOrderReceipt` call site also calls `printOrderKOT(order, restaurant, { triggeredBy })` from `server/src/services/kot.service.js`. Both functions queue a `PrintJob` (with `printerKey: 'bill'` for receipts, `'kot'` for KOTs) whenever `settings.printerType !== 'none'`. The print agent (EXE or Android app) drains the queue and routes by `printerKey` to the right physical printer. Browser-side `KotReprintMenu` / "Print bill" buttons remain as manual fallback. Slips have no prices, double-height item names, station tags via `[STATIONNAME]`, and special instructions in inverse text. The `Order.kotPrints[]` array is the audit trail. Toggle: `Restaurant.settings.kot.enabled` (default `true`). Manual reprint endpoint: `POST /restaurants/:rid/orders/print { orderId, type: 'kot', kotSequence? }`. Bluetooth raw-bytes endpoint: `GET /orders/:id/receipt-escpos?type=kot`. Test print: `POST /restaurants/me/settings/test-print?type=kot`.
```

- [ ] **Step 4: Add a new "Print agent unification" Key Patterns bullet**

Append to the Key Patterns section:

```markdown
- **Print agent (Phase 1 unification, 2026-05-06 spec):** Every receipt and KOT queues to `PrintJob` with a `printerKey` (`bill`, `kot`, or custom station). `print:job` socket event fires to `restaurant:${rid}` room. The desktop EXE (Windows V1, `print-agent-desktop/`) or Android app (Phase 2) connects with `Restaurant.printAgentToken`, drains the queue, and dispatches to the right physical printer via `printerRouter.routeAndPrint`. Drivers: `printers/bluetooth.js` (noble), `printers/windowsQueue.js`, `printers/lan.js`. First-to-ack wins (Mongo conditional update on `status: 'pending'`). Pending jobs auto-expire after 1 hour. Three printer modes: `agent` (default, silent), `bluetooth` (browser-side Web Bluetooth manual), `browser_print` (`window.print()` dialog). Cloud agent status: `Restaurant.printAgentStatus.{agentId, version, printerKeys, lastSeenAt}` updated on every `agent:hello` event. Endpoint: `GET /restaurants/me/print-agent/status` drives the dashboard's `<AgentStatusPill>`.
```

- [ ] **Step 5: Commit**

```bash
git add CLAUDE.md
git commit -m "docs(claude): update for print agent unification — new pattern + collapsed enum + decommissioned print-agent/"
```

---

## Self-review summary

**Spec coverage check:**

| Spec section | Implementing task |
|---|---|
| §5.1 `Restaurant.printers` Map | Task 1 |
| §5.2 `PrintJob.printerKey` + `agentAcked` | Task 1 |
| §5.3 Collapsed `printerType` enum | Task 1 (schema) + Task 2 (migration) |
| §6.1 Drop gate in `printOrderReceipt` | Task 3 |
| §6.1 Drop gate in `printOrderKOT` | Task 4 |
| §6.2 Extend `queuePrintJob` with `printerKey` | Task 5 |
| §6.3 `print:ack` handler — wire format `'ok' \| 'fail'` already exists | (no new task; documented as plan-time deviation) |
| §6.4 `agent:hello` handler + `Restaurant.printAgentStatus` | Task 6 |
| §6.5 Drop direct-TCP from `sendToPrinter` | Task 5 |
| §6.6 `GET /me/print-agent/status` | Task 7 |
| §7.1 `printers/bluetooth.js` | Task 8 |
| §7.2 `printerRouter.js` | Task 10 |
| §7.3 `agent.js` updates | Task 11 |
| §7.4 Setup wizard discover/assign/test | Task 12 |
| §7.5 `agent:hello` already covered in Task 11 | Task 11 |
| §8.1 Settings → Printer & Agent UI | Task 14 |
| §8.2 `<AgentStatusPill>` | Task 15 |
| §8.3 Migration banner | Task 16 |
| §8.4 Existing manual buttons unchanged | (no task — explicit no-op) |
| §8.5 Owner token regenerate — already exists | (used in Task 14 UI; no new endpoint) |
| §8.6 EXE download link | Task 14 (button placeholder; CDN host is operational, not code) |
| §9 Decommission `print-agent/` | Task 17 |
| §10 Tests | Embedded in each task |
| §11 Rollout | Operational, no code task |

**Placeholder scan:** No "TBD" / "TODO" markers in any task. All code blocks are complete and runnable. The few "if it doesn't exist" branches (e.g. Task 16 `dismissedFlags` endpoint) include explicit fallback instructions.

**Type consistency:** `routeAndPrint({printerKey, escposBytes}, overrides)` consistent across Tasks 10, 11, 12. `agent:hello { agentId, version, printerKeys }` consistent in Tasks 6, 11. `print:job { jobId, printerKey, payload, label, type }` consistent in Tasks 5, 6, 11. `PrintJob` field names (`printerKey`, `agentAcked`) consistent across Tasks 1, 5, 6, 7. `Restaurant.printAgentStatus` field names consistent across Tasks 1, 6, 7.

**Security note for Task 12:** the setup wizard's UI is loopback-only (localhost served by `setup-server.js`), but printer names from BLE / Windows queue can contain arbitrary strings. The wizard JS uses `document.createElement` + `textContent` for ALL untrusted content. No `innerHTML` for printer-supplied strings. Custom-key input is whitelisted to `/^[a-z0-9-]+$/` to prevent injecting keys with HTML content elsewhere.

**Deviations from spec acknowledged at top of plan:**
- `print:ack` wire format kept as `'ok' | 'fail'` (existing) instead of `'printed' | 'failed'`. Internal `PrintJob.status` still uses internal vocabulary.
- 30-min replay loop in `order.socket.js` updated to include `printerKey` in payload (Task 6).
- CLAUDE.md KOT pattern note rewritten in Task 18.
