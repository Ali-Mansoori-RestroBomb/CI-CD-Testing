# KOT Printing — Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Print a kitchen-formatted ESC/POS slip alongside today's punch-time receipt — no prices, double-height items, station tags, special instructions in inverse text. Plus a manual reprint button and a Settings toggle.

**Architecture:** A new `kot.service.js` exports `buildEscPosKOT`, `buildEscPosKOTSample`, and `printOrderKOT(order, restaurant, opts)`. It reuses `printer.service.js`'s `sendToPrinter()` for transport (LAN direct or relay queue). Each `printOrderReceipt` call site gets a parallel `printOrderKOT` call. The `Order.kotPrints[]` array tracks slips printed (audit + reprint source). A `Restaurant.settings.kot.enabled` toggle (default `true`) is the kill switch.

**Tech Stack:** Node.js + Express + Mongoose (server). React + Vite + Tailwind (dashboard). `node:test` for tests (project convention is `*.test.js` next to the source file).

**Plan-time deviations from spec** (acknowledged after exploring the codebase):

- The spec proposed per-item `kotPrintedAt` / `kotSequence` fields to support add-on KOTs. Discovery: no in-order item-append endpoint exists in this codebase. Each "punch" creates a fresh `Order` doc, so add-on KOTs naturally map to "next Order's initial KOT". The per-item fields are therefore dropped. `Order.kotPrints[]` alone is enough.
- The slip layout's "ADD-ON #N" header is replaced with a "REPRINT" header for manual reprints (the only multi-slip case in Phase 1).
- Aggregator-accepted orders (Swiggy/Zomato) get **no auto-KOT** in Phase 1 — they don't auto-print receipts today either. Manual reprint button still works.

---

## File structure

**New files:**

- `server/src/services/kot.service.js` — KOT builder + `printOrderKOT` + reprint logic.
- `server/src/services/kot.service.test.js` — `node:test` integration tests for builder, print lifecycle, reprint, settings, failure path.
- `client/src/components/owner/KotReprintMenu.jsx` — small dropdown component reused by `OrdersPage` and `BillManagementModal`.

**Modified files:**

- `server/src/models/Order.js` — add `kotPrints[]` subdoc array (after `printedAt` field).
- `server/src/models/Restaurant.js` — add `settings.kot.enabled` (after the existing `kitchen` block).
- `server/src/models/PrintJob.js` — add `'kot'` to the `type` enum.
- `server/src/services/printer.service.js` — add `bufDoubleHeight()` and `bufInverse()` helpers; export an existing `sendToPrinter` reference (already exported).
- `server/src/controllers/order.controller.js` — call `printOrderKOT` after `printOrderReceipt` at lines 688 and 896; extend `printOrderEscpos` (line 1905) and `getOrderReceiptEscpos` (line 1931) to handle `type='kot'`.
- `server/src/controllers/payment.controller.js` — call `printOrderKOT` after `printOrderReceipt` at lines 250 and 393.
- `server/src/controllers/roomService.controller.js` — call `printOrderKOT` after `printOrderReceipt` at line 136.
- `server/src/controllers/restaurant.controller.js` — replace stub `testPrint` (line 217) with real implementation that prints a sample receipt + sample KOT.
- `client/src/pages/owner/SettingsPage.jsx` — add KOT toggle + working test-print button under the printer section.
- `client/src/pages/owner/OrdersPage.jsx` — render `<KotReprintMenu order={...} />` next to existing print buttons.
- `client/src/components/owner/BillManagementModal.jsx` — render `<KotReprintMenu order={...} />` next to existing bill print button.
- `CLAUDE.md` — append a "KOT printing" entry to the patterns section.

---

## Tasks

### Task 1: Schema additions

**Files:**
- Modify: `server/src/models/Order.js` (add `kotPrints[]` after `printedAt` field around line 156)
- Modify: `server/src/models/Restaurant.js` (add `kot` block under `settings` after `kitchen` block around line 134)
- Modify: `server/src/models/PrintJob.js` (extend `type` enum)
- Test: `server/src/services/kot.service.test.js` (create empty stub)

- [ ] **Step 1: Create the test stub so we can drive subsequent tasks TDD-style**

Create `server/src/services/kot.service.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import Order from '../models/Order.js';
import Restaurant from '../models/Restaurant.js';
import PrintJob from '../models/PrintJob.js';

let mongoServer;

test.before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
});

test.after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

test.beforeEach(async () => {
  await Promise.all([Order.deleteMany({}), Restaurant.deleteMany({}), PrintJob.deleteMany({})]);
});

test('Order schema: kotPrints[] defaults to empty array', async () => {
  const order = await Order.create({
    restaurantId: new mongoose.Types.ObjectId(),
    customerName: 'Test',
    items: [{ name: 'Tea', quantity: 1, price: 20 }],
    subtotal: 20,
    total: 20,
    status: 'received',
  });
  assert.deepEqual(order.kotPrints, []);
});

test('Order schema: kotPrints[] accepts an entry with full snapshot', async () => {
  const order = await Order.create({
    restaurantId: new mongoose.Types.ObjectId(),
    customerName: 'Test',
    items: [{ name: 'Tea', quantity: 1, price: 20 }],
    subtotal: 20,
    total: 20,
    status: 'received',
  });
  order.kotPrints.push({
    sequence: 1,
    isReprint: false,
    triggeredBy: 'auto-punch',
    itemSnapshot: [{ name: 'Tea', quantity: 1 }],
  });
  await order.save();
  const reloaded = await Order.findById(order._id).lean();
  assert.equal(reloaded.kotPrints.length, 1);
  assert.equal(reloaded.kotPrints[0].sequence, 1);
  assert.equal(reloaded.kotPrints[0].triggeredBy, 'auto-punch');
});

test('Restaurant schema: settings.kot.enabled defaults to true', async () => {
  const r = await Restaurant.create({
    name: 'Test',
    slug: 'test-' + Date.now(),
    plan: { tier: 'starter', isActive: true },
  });
  assert.equal(r.settings?.kot?.enabled, true);
});

test('PrintJob schema: accepts type="kot"', async () => {
  const job = await PrintJob.create({
    restaurantId: new mongoose.Types.ObjectId(),
    type: 'kot',
    payload: 'ZHVtbXk=',
    label: 'KOT for ORD-0001',
  });
  assert.equal(job.type, 'kot');
});
```

- [ ] **Step 2: Run the test to verify it fails (no `kotPrints` on Order, no `settings.kot.enabled` on Restaurant, no `'kot'` in PrintJob enum)**

Run from `server/`:

```bash
node --test src/services/kot.service.test.js
```

Expected: tests fail (Mongoose validation rejects `'kot'` type, `kotPrints` is undefined, `settings.kot.enabled` is undefined).

- [ ] **Step 3: Add `kotPrints[]` to `Order.js`**

In `server/src/models/Order.js`, immediately after the existing `printedAt: { type: Date }` field (around line 156), insert:

```js
    /**
     * Audit trail of KOT slips printed for this order.
     * - sequence: 1 = initial auto-print, 2..N = subsequent reprints
     * - itemSnapshot: items as they appeared on the slip (frozen at print time
     *   so menu renames don't rewrite history)
     */
    kotPrints: {
      type: [{
        sequence: { type: Number, required: true },
        isReprint: { type: Boolean, default: false },
        triggeredBy: { type: String, enum: ['auto-punch', 'manual-reprint'] },
        itemSnapshot: [{
          name: String,
          quantity: Number,
          variantLabel: String,
          modifiers: [String],
          specialInstructions: String,
          stationName: String,
        }],
        printedAt: { type: Date, default: Date.now },
      }],
      default: [],
    },
```

- [ ] **Step 4: Add `kot.enabled` to `Restaurant.js` settings**

In `server/src/models/Restaurant.js`, immediately after the `kitchen` block closes (around line 134, after the `}` of `kitchen: { ... }`), insert inside the `settings` block:

```js
      kot: {
        enabled: { type: Boolean, default: true },
      },
```

- [ ] **Step 5: Add `'kot'` to `PrintJob` type enum**

Open `server/src/models/PrintJob.js`. Locate the `type` field on `PrintJobSchema` and add `'kot'` to its enum. Example: if it currently reads `type: { type: String, enum: ['receipt', 'invoice'], default: 'receipt' }`, change to `type: { type: String, enum: ['receipt', 'invoice', 'kot'], default: 'receipt' }`.

- [ ] **Step 6: Run the test, verify it passes**

```bash
cd server && node --test src/services/kot.service.test.js
```

Expected: all 4 tests pass.

- [ ] **Step 7: Commit**

```bash
git add server/src/models/Order.js server/src/models/Restaurant.js server/src/models/PrintJob.js server/src/services/kot.service.test.js
git commit -m "feat(kot): add kotPrints audit array, settings.kot.enabled, PrintJob type='kot'"
```

---

### Task 2: ESC/POS double-height + inverse helpers

**Files:**
- Modify: `server/src/services/printer.service.js` (add two helper fns near existing `bufBold`)
- Modify: `server/src/services/printer.service.test.js` (create — tests for the new helpers)

- [ ] **Step 1: Write failing tests for the helpers**

Create `server/src/services/printer.service.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bufDoubleHeight, bufInverse } from './printer.service.js';

test('bufDoubleHeight(true) emits ESC ! 0x10', () => {
  assert.deepEqual([...bufDoubleHeight(true)], [0x1B, 0x21, 0x10]);
});

test('bufDoubleHeight(false) emits ESC ! 0x00', () => {
  assert.deepEqual([...bufDoubleHeight(false)], [0x1B, 0x21, 0x00]);
});

test('bufInverse(true) emits GS B 0x01', () => {
  assert.deepEqual([...bufInverse(true)], [0x1D, 0x42, 0x01]);
});

test('bufInverse(false) emits GS B 0x00', () => {
  assert.deepEqual([...bufInverse(false)], [0x1D, 0x42, 0x00]);
});
```

- [ ] **Step 2: Run, verify FAIL with "bufDoubleHeight is not exported"**

```bash
cd server && node --test src/services/printer.service.test.js
```

- [ ] **Step 3: Add the helpers to `printer.service.js`**

Open `server/src/services/printer.service.js`. After the existing `bufBold` function (around line 33), add:

```js
/** ESC ! n — bit 0x10 enables double-height mode. */
export function bufDoubleHeight(on) {
  return Buffer.from([0x1B, 0x21, on ? 0x10 : 0x00]);
}

/** GS B n — n=1 enables white-on-black (inverse) text. */
export function bufInverse(on) {
  return Buffer.from([0x1D, 0x42, on ? 0x01 : 0x00]);
}
```

Note: keep the existing un-exported `bufBold`, `bufAlign`, etc. as-is. The new helpers are **exported** so `kot.service.js` can use them directly.

- [ ] **Step 4: Run, verify PASS**

```bash
cd server && node --test src/services/printer.service.test.js
```

- [ ] **Step 5: Commit**

```bash
git add server/src/services/printer.service.js server/src/services/printer.service.test.js
git commit -m "feat(printer): export bufDoubleHeight and bufInverse ESC/POS helpers"
```

---

### Task 3: KOT builder — `buildEscPosKOT`

**Files:**
- Create: `server/src/services/kot.service.js`
- Modify: `server/src/services/kot.service.test.js` (append builder tests to existing file)

- [ ] **Step 1: Append builder test cases**

Append to `server/src/services/kot.service.test.js` (after the schema tests):

```js
import { buildEscPosKOT } from './kot.service.js';

function bufContains(buf, needle) {
  return buf.indexOf(Buffer.from(needle, 'utf8')) !== -1;
}

const sampleRestaurant = {
  _id: new mongoose.Types.ObjectId(),
  name: 'Test Cafe',
  settings: {},
};

const baseOrder = {
  orderNumber: 'ORD-0142',
  createdAt: new Date('2026-05-01T09:02:00Z'),
  tableNumber: 7,
  tokenNumber: 42,
  items: [
    {
      name: 'Paneer Tikka',
      quantity: 2,
      variantLabel: 'Half',
      selectedModifiers: [{ label: 'Extra Cheese' }],
      specialInstructions: 'no onions',
      stationName: 'Tandoor',
    },
    { name: 'Butter Naan', quantity: 1, stationName: 'Tandoor' },
    { name: 'Masala Chai', quantity: 3, stationName: 'Bar' },
  ],
};

test('buildEscPosKOT: dine-in order renders **KOT** header + channel + order #', () => {
  const buf = buildEscPosKOT(baseOrder, sampleRestaurant, { sequence: 1, isReprint: false });
  assert.ok(bufContains(buf, '** KOT **'));
  assert.ok(bufContains(buf, 'ORD-0142'));
  assert.ok(bufContains(buf, 'DINE-IN'));
  assert.ok(bufContains(buf, 'Table 7'));
  assert.ok(bufContains(buf, 'Token #42'));
});

test('buildEscPosKOT: counter order renders COUNTER channel', () => {
  const buf = buildEscPosKOT({ ...baseOrder, orderType: 'counter' }, sampleRestaurant, { sequence: 1 });
  assert.ok(bufContains(buf, 'COUNTER'));
});

test('buildEscPosKOT: delivery order renders DELIVERY channel', () => {
  const buf = buildEscPosKOT({ ...baseOrder, orderType: 'delivery' }, sampleRestaurant, { sequence: 1 });
  assert.ok(bufContains(buf, 'DELIVERY'));
});

test('buildEscPosKOT: swiggy source overrides orderType', () => {
  const buf = buildEscPosKOT({ ...baseOrder, source: 'swiggy', orderType: 'delivery' }, sampleRestaurant, { sequence: 1 });
  assert.ok(bufContains(buf, 'SWIGGY'));
});

test('buildEscPosKOT: room service via tableType=room', () => {
  const buf = buildEscPosKOT({ ...baseOrder, tableType: 'room' }, sampleRestaurant, { sequence: 1 });
  assert.ok(bufContains(buf, 'ROOM SERVICE'));
});

test('buildEscPosKOT: special instructions appear uppercased and wrapped', () => {
  const buf = buildEscPosKOT(baseOrder, sampleRestaurant, { sequence: 1 });
  assert.ok(bufContains(buf, '>> NO ONIONS <<'));
});

test('buildEscPosKOT: station tag appears next to item', () => {
  const buf = buildEscPosKOT(baseOrder, sampleRestaurant, { sequence: 1 });
  assert.ok(bufContains(buf, '[TANDOOR]'));
  assert.ok(bufContains(buf, '[BAR]'));
});

test('buildEscPosKOT: REPRINT header on isReprint=true', () => {
  const buf = buildEscPosKOT(baseOrder, sampleRestaurant, { sequence: 2, isReprint: true });
  assert.ok(bufContains(buf, 'REPRINT'));
});

test('buildEscPosKOT: NO prices, totals, or GST appear in output', () => {
  const buf = buildEscPosKOT(baseOrder, sampleRestaurant, { sequence: 1 });
  assert.ok(!bufContains(buf, 'TOTAL'));
  assert.ok(!bufContains(buf, 'GST'));
  assert.ok(!bufContains(buf, 'Subtotal'));
});

test('buildEscPosKOT: explicit items override (used by reprint)', () => {
  const snapshot = [{ name: 'Coffee', quantity: 1 }];
  const buf = buildEscPosKOT(baseOrder, sampleRestaurant, { sequence: 1, items: snapshot });
  assert.ok(bufContains(buf, 'Coffee'));
  assert.ok(!bufContains(buf, 'Paneer Tikka'));
});

test('buildEscPosKOT: total items count printed', () => {
  const buf = buildEscPosKOT(baseOrder, sampleRestaurant, { sequence: 1 });
  // 2 + 1 + 3 = 6 total items
  assert.ok(bufContains(buf, 'Total items: 6'));
});
```

- [ ] **Step 2: Run, verify FAIL with "Cannot find module './kot.service.js'"**

```bash
cd server && node --test src/services/kot.service.test.js
```

- [ ] **Step 3: Create `kot.service.js` with the builder**

Create `server/src/services/kot.service.js`:

```js
import { bufDoubleHeight, bufInverse } from './printer.service.js';

const ESC = '\x1B';
const GS = '\x1D';

function bufInit() { return Buffer.from(`${ESC}@`, 'binary'); }
function bufAlign(n) { return Buffer.from(`${ESC}a${String.fromCharCode(n)}`, 'binary'); }
function bufBold(on) { return Buffer.from(`${ESC}E${on ? '\x01' : '\x00'}`, 'binary'); }
function bufLine(text) {
  const s = String(text ?? '').replace(/[^\x20-\x7E\n\r₹]/g, '?');
  return Buffer.from(`${s}\n`, 'utf8');
}
function bufCut() { return Buffer.from(`${GS}V\x00`, 'binary'); }

function channelLabel(order) {
  if (order.source === 'swiggy') return 'SWIGGY';
  if (order.source === 'zomato') return 'ZOMATO';
  if (order.tableType === 'room') return 'ROOM SERVICE';
  if (order.orderType === 'delivery') return 'DELIVERY';
  if (order.orderType === 'counter') return 'COUNTER';
  return 'DINE-IN';
}

function snapshotFromOrderItems(orderItems) {
  return (orderItems || []).map((it) => ({
    name: it.name,
    quantity: it.quantity,
    variantLabel: it.variantLabel,
    modifiers: (it.selectedModifiers || []).map((m) => m.label).filter(Boolean),
    specialInstructions: it.specialInstructions,
    stationName: it.stationName,
  }));
}

/**
 * @param {object} order Mongoose doc or plain object (orderNumber, items[], tableNumber, tokenNumber, etc.)
 * @param {object} restaurant lean or doc with name, settings
 * @param {object} opts { sequence: number, isReprint?: boolean, items?: ItemSnapshot[] }
 *                      If `items` is provided (reprint), use that snapshot.
 *                      Otherwise, snapshot from order.items.
 * @returns {Buffer} ESC/POS bytes ready for sendToPrinter()
 */
export function buildEscPosKOT(order, restaurant, opts = {}) {
  const o = order?.toObject?.() ?? order;
  const items = opts.items?.length ? opts.items : snapshotFromOrderItems(o.items);
  const restaurantName = restaurant?.name || 'Restaurant';

  const parts = [];
  parts.push(bufInit());

  // Header
  parts.push(bufAlign(1));
  parts.push(bufBold(true));
  parts.push(bufLine('** KOT **'));
  if (opts.isReprint) {
    parts.push(bufLine(`REPRINT #${opts.sequence}`));
  }
  parts.push(bufBold(false));
  parts.push(bufLine(restaurantName));
  parts.push(bufAlign(0));
  parts.push(bufLine('================================'));

  // Order metadata
  const created = new Date(o.createdAt || Date.now());
  const hh = String(created.getHours()).padStart(2, '0');
  const mm = String(created.getMinutes()).padStart(2, '0');
  parts.push(bufLine(`${o.orderNumber || ''}          ${hh}:${mm}`));
  const meta = [];
  if (o.tableNumber != null) meta.push(`Table ${o.tableNumber}`);
  if (o.tokenNumber != null) meta.push(`Token #${o.tokenNumber}`);
  if (meta.length) parts.push(bufLine(meta.join('    ')));

  parts.push(bufLine(channelLabel(o)));

  if (o.staffName) parts.push(bufLine(`Server: ${o.staffName}`));

  parts.push(bufLine('--------------------------------'));

  // Items
  let totalCount = 0;
  for (const it of items) {
    totalCount += Number(it.quantity || 0);
    parts.push(bufDoubleHeight(true));
    const line = `${it.quantity}x ${String(it.name || '').slice(0, 28)}`;
    const tag = it.stationName ? `  [${it.stationName.toUpperCase()}]` : '';
    parts.push(bufLine(line + tag));
    parts.push(bufDoubleHeight(false));

    if (it.variantLabel) {
      parts.push(bufLine(`    ${it.variantLabel}`));
    }
    if (Array.isArray(it.modifiers) && it.modifiers.length) {
      parts.push(bufLine(`    + ${it.modifiers.join(', ').slice(0, 44)}`));
    }
    if (it.specialInstructions) {
      const note = String(it.specialInstructions).trim().toUpperCase();
      parts.push(bufInverse(true));
      parts.push(bufLine(`    >> ${note} <<`));
      parts.push(bufInverse(false));
    }
    parts.push(bufLine(''));
  }

  parts.push(bufLine('--------------------------------'));
  parts.push(bufLine(`Total items: ${totalCount}`));
  parts.push(bufLine('================================'));
  parts.push(bufLine(''));
  parts.push(bufCut());

  return Buffer.concat(parts);
}
```

- [ ] **Step 4: Run, verify all 11 builder tests PASS**

```bash
cd server && node --test src/services/kot.service.test.js
```

- [ ] **Step 5: Commit**

```bash
git add server/src/services/kot.service.js server/src/services/kot.service.test.js
git commit -m "feat(kot): add buildEscPosKOT — kitchen-formatted ESC/POS template"
```

---

### Task 4: Sample-KOT builder

**Files:**
- Modify: `server/src/services/kot.service.js` (export new fn)
- Modify: `server/src/services/kot.service.test.js` (append test)

- [ ] **Step 1: Append test**

Add to the bottom of `kot.service.test.js`:

```js
import { buildEscPosKOTSample } from './kot.service.js';

test('buildEscPosKOTSample: returns a non-empty Buffer with two demo items', () => {
  const buf = buildEscPosKOTSample({ name: 'Sample Cafe', settings: {} });
  assert.ok(Buffer.isBuffer(buf));
  assert.ok(buf.length > 50);
  assert.ok(bufContains(buf, '** KOT **'));
  assert.ok(bufContains(buf, 'Sample Cafe'));
  assert.ok(bufContains(buf, 'Total items:'));
});
```

- [ ] **Step 2: Run, verify FAIL**

```bash
cd server && node --test src/services/kot.service.test.js
```

- [ ] **Step 3: Add `buildEscPosKOTSample` to `kot.service.js`**

Append to `server/src/services/kot.service.js`:

```js
/** Demo KOT used by the "Test print" button in Settings. */
export function buildEscPosKOTSample(restaurant) {
  const fakeOrder = {
    orderNumber: 'TEST-0001',
    createdAt: new Date(),
    tableNumber: 1,
    tokenNumber: 99,
    orderType: 'dine_in',
    items: [
      { name: 'Test Item One', quantity: 2, stationName: 'Tandoor', specialInstructions: 'less spicy' },
      { name: 'Test Item Two', quantity: 1, stationName: 'Bar' },
    ],
  };
  return buildEscPosKOT(fakeOrder, restaurant, { sequence: 1, isReprint: false });
}
```

- [ ] **Step 4: Run, verify PASS**

```bash
cd server && node --test src/services/kot.service.test.js
```

- [ ] **Step 5: Commit**

```bash
git add server/src/services/kot.service.js server/src/services/kot.service.test.js
git commit -m "feat(kot): add buildEscPosKOTSample for the Settings test-print button"
```

---

### Task 5: `printOrderKOT` — auto-fire path

**Files:**
- Modify: `server/src/services/kot.service.js` (add `printOrderKOT`)
- Modify: `server/src/services/kot.service.test.js` (append print-lifecycle tests)

- [ ] **Step 1: Append failing tests**

Append to `kot.service.test.js`:

```js
import { printOrderKOT } from './kot.service.js';

async function makeRestaurant(overrides = {}) {
  return await Restaurant.create({
    name: 'Test Cafe',
    slug: 'test-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
    plan: { tier: 'starter', isActive: true },
    settings: {
      printerType: 'lan',
      lanPrinterIp: '10.0.0.99',
      lanPrinterPort: 9100,
      ...overrides,
    },
  });
}

async function makeOrder(restaurantId, items = [{ name: 'Tea', quantity: 1, price: 20 }]) {
  return await Order.create({
    restaurantId,
    customerName: 'Test',
    items,
    subtotal: 20, total: 20, status: 'received',
  });
}

test('printOrderKOT: appends kotPrints[] entry on success (relay mode)', async () => {
  // PRINT_MODE=relay so the function takes the queue path and never opens TCP.
  process.env.PRINT_MODE = 'relay';
  const r = await makeRestaurant();
  const o = await makeOrder(r._id);
  const result = await printOrderKOT(o, r, { triggeredBy: 'auto-punch' });
  assert.equal(result.printed, true);
  assert.equal(result.sequence, 1);
  const reloaded = await Order.findById(o._id).lean();
  assert.equal(reloaded.kotPrints.length, 1);
  assert.equal(reloaded.kotPrints[0].sequence, 1);
  assert.equal(reloaded.kotPrints[0].triggeredBy, 'auto-punch');
  assert.equal(reloaded.kotPrints[0].isReprint, false);
  assert.ok(reloaded.kotPrints[0].itemSnapshot.length === 1);
  // Job queued
  const jobs = await PrintJob.find({ restaurantId: r._id, type: 'kot' });
  assert.equal(jobs.length, 1);
});

test('printOrderKOT: skips silently when settings.kot.enabled === false', async () => {
  process.env.PRINT_MODE = 'relay';
  const r = await makeRestaurant({ kot: { enabled: false } });
  const o = await makeOrder(r._id);
  const result = await printOrderKOT(o, r, { triggeredBy: 'auto-punch' });
  assert.equal(result.printed, false);
  assert.equal(result.reason, 'disabled');
  const reloaded = await Order.findById(o._id).lean();
  assert.equal(reloaded.kotPrints.length, 0);
});

test('printOrderKOT: skips silently when printerType !== "lan"', async () => {
  process.env.PRINT_MODE = 'relay';
  const r = await makeRestaurant({ printerType: 'browser' });
  const o = await makeOrder(r._id);
  const result = await printOrderKOT(o, r, { triggeredBy: 'auto-punch' });
  assert.equal(result.printed, false);
  assert.equal(result.reason, 'no_lan_printer');
  const reloaded = await Order.findById(o._id).lean();
  assert.equal(reloaded.kotPrints.length, 0);
});

test('printOrderKOT: skips silently when no printer configured', async () => {
  process.env.PRINT_MODE = 'relay';
  const r = await makeRestaurant({ printerType: 'none', lanPrinterIp: undefined });
  const o = await makeOrder(r._id);
  const result = await printOrderKOT(o, r, { triggeredBy: 'auto-punch' });
  assert.equal(result.printed, false);
});
```

- [ ] **Step 2: Run, verify FAIL ("printOrderKOT is not exported")**

```bash
cd server && node --test src/services/kot.service.test.js
```

- [ ] **Step 3: Implement `printOrderKOT` in `kot.service.js`**

Append to `server/src/services/kot.service.js`:

```js
import Order from '../models/Order.js';
import { sendToPrinter } from './printer.service.js';

/**
 * Auto-fire (or manual reprint) a KOT for an order.
 *
 * @param {object} order Mongoose doc or lean object — must have ._id
 * @param {object} restaurant lean or doc with name, settings, _id
 * @param {object} opts
 *   - triggeredBy: 'auto-punch' | 'manual-reprint'
 *   - items?: ItemSnapshot[]   — provided on reprint to replay a frozen slip
 *   - sequence?: number        — explicit sequence (reprint of a specific past slip)
 *   - isReprint?: boolean      — defaults to (triggeredBy === 'manual-reprint')
 *
 * Returns { printed, sequence?, itemCount?, reason? }
 *
 * Side effects on success: pushes a new entry to Order.kotPrints[] and saves the order.
 * On failure: logs, no schema mutation, no throw — caller's flow is never blocked.
 */
export async function printOrderKOT(order, restaurant, opts = {}) {
  const settings = restaurant?.settings || {};

  // Skip rules — silent no-op, never throw.
  if (settings.kot?.enabled === false) {
    return { printed: false, reason: 'disabled' };
  }
  if (!settings.printerType || settings.printerType === 'none') {
    return { printed: false, reason: 'no_printer' };
  }
  if (settings.printerType !== 'lan' || !settings.lanPrinterIp) {
    // Bluetooth / network / browser prints are manual click-to-print.
    return { printed: false, reason: 'no_lan_printer' };
  }

  const isReprint = opts.isReprint ?? (opts.triggeredBy === 'manual-reprint');
  const existing = Array.isArray(order.kotPrints) ? order.kotPrints : [];
  const sequence = opts.sequence ?? (existing.length + 1);

  const buildOpts = { sequence, isReprint, items: opts.items };
  let buffer;
  try {
    buffer = buildEscPosKOT(order, restaurant, buildOpts);
  } catch (err) {
    console.error('[kot] build failed:', err.message);
    return { printed: false, reason: 'build_failed' };
  }

  const restaurantId = restaurant._id || restaurant.id;
  const label = `KOT for ${order.orderNumber || order._id}${isReprint ? ' (reprint)' : ''}`;

  try {
    await sendToPrinter(restaurantId, settings.lanPrinterIp, settings.lanPrinterPort, buffer, label, { type: 'kot' });
  } catch (err) {
    console.error('[kot] print failed:', err.message);
    return { printed: false, reason: 'print_failed' };
  }

  // Stamp audit. For reprints we still append (audit trail), but the snapshot
  // is whatever was sent — either the explicit replay or a fresh items dump.
  const itemSnapshot = opts.items?.length ? opts.items : snapshotFromOrderItems(order.items);
  try {
    await Order.findByIdAndUpdate(order._id, {
      $push: {
        kotPrints: {
          sequence,
          isReprint,
          triggeredBy: opts.triggeredBy || (isReprint ? 'manual-reprint' : 'auto-punch'),
          itemSnapshot,
          printedAt: new Date(),
        },
      },
    });
  } catch (err) {
    console.error('[kot] audit-write failed:', err.message);
    // Don't fail the call — the slip already printed.
  }

  console.log(`[kot] ${isReprint ? 'Reprinted' : 'Printed'} ${label}`);
  return { printed: true, sequence, itemCount: itemSnapshot.length };
}
```

- [ ] **Step 4: Run, verify all 4 print-lifecycle tests PASS**

```bash
cd server && node --test src/services/kot.service.test.js
```

- [ ] **Step 5: Commit**

```bash
git add server/src/services/kot.service.js server/src/services/kot.service.test.js
git commit -m "feat(kot): printOrderKOT — auto-fire on punch, skip if disabled or non-LAN"
```

---

### Task 6: Manual reprint logic

**Files:**
- Modify: `server/src/services/kot.service.test.js` (append reprint tests)

- [ ] **Step 1: Append failing tests**

```js
test('printOrderKOT (reprint): replays from explicit items snapshot, appends new entry', async () => {
  process.env.PRINT_MODE = 'relay';
  const r = await makeRestaurant();
  let o = await makeOrder(r._id, [{ name: 'Original', quantity: 1, price: 50 }]);
  // First auto-print
  await printOrderKOT(o, r, { triggeredBy: 'auto-punch' });
  o = await Order.findById(o._id);
  const originalSnapshot = o.kotPrints[0].itemSnapshot.map((s) => ({ name: s.name, quantity: s.quantity }));

  // Reprint using the original snapshot
  const result = await printOrderKOT(o, r, {
    triggeredBy: 'manual-reprint',
    items: originalSnapshot,
    sequence: 1,
    isReprint: true,
  });
  assert.equal(result.printed, true);
  o = await Order.findById(o._id);
  assert.equal(o.kotPrints.length, 2);
  assert.equal(o.kotPrints[1].triggeredBy, 'manual-reprint');
  assert.equal(o.kotPrints[1].isReprint, true);
  assert.equal(o.kotPrints[1].sequence, 1);
});

test('printOrderKOT (reprint): without explicit sequence, increments to next', async () => {
  process.env.PRINT_MODE = 'relay';
  const r = await makeRestaurant();
  let o = await makeOrder(r._id);
  await printOrderKOT(o, r, { triggeredBy: 'auto-punch' });
  o = await Order.findById(o._id);

  const result = await printOrderKOT(o, r, { triggeredBy: 'manual-reprint', isReprint: true });
  assert.equal(result.sequence, 2);
});

test('printOrderKOT: still works regardless of settings.kot.enabled when manually reprinted', async () => {
  process.env.PRINT_MODE = 'relay';
  const r = await makeRestaurant({ kot: { enabled: false } });
  const o = await makeOrder(r._id);
  // Manual reprint must bypass the disabled-toggle (explicit user action).
  const result = await printOrderKOT(o, r, { triggeredBy: 'manual-reprint', forceEnabled: true });
  assert.equal(result.printed, true);
});
```

- [ ] **Step 2: Run, verify the third test fails (forceEnabled not honoured yet)**

```bash
cd server && node --test src/services/kot.service.test.js
```

The first two tests should already pass given the Task 5 implementation. The third needs us to honour `opts.forceEnabled`.

- [ ] **Step 3: Modify `printOrderKOT` to honour `forceEnabled`**

In `kot.service.js`, change the disabled check from:

```js
if (settings.kot?.enabled === false) {
  return { printed: false, reason: 'disabled' };
}
```

to:

```js
if (settings.kot?.enabled === false && !opts.forceEnabled) {
  return { printed: false, reason: 'disabled' };
}
```

- [ ] **Step 4: Run, verify all reprint tests PASS**

```bash
cd server && node --test src/services/kot.service.test.js
```

- [ ] **Step 5: Commit**

```bash
git add server/src/services/kot.service.js server/src/services/kot.service.test.js
git commit -m "feat(kot): manual reprint replays snapshot, bypasses kot.enabled with forceEnabled"
```

---

### Task 7: Failure path

**Files:**
- Modify: `server/src/services/kot.service.test.js` (append failure test)

- [ ] **Step 1: Append failing test**

```js
test('printOrderKOT: when sendToPrinter throws, kotPrints stays empty, returns reason="print_failed"', async () => {
  process.env.PRINT_MODE = 'relay';
  const r = await makeRestaurant();
  const o = await makeOrder(r._id);

  // Monkey-patch sendToPrinter via importing it once and replacing temporarily.
  // We do this by stubbing PrintJob.create to throw — sendToPrinter calls queuePrintJob -> PrintJob.create.
  const origCreate = PrintJob.create.bind(PrintJob);
  PrintJob.create = async () => { throw new Error('fake printer offline'); };
  try {
    const result = await printOrderKOT(o, r, { triggeredBy: 'auto-punch' });
    assert.equal(result.printed, false);
    assert.equal(result.reason, 'print_failed');
    const reloaded = await Order.findById(o._id).lean();
    assert.equal(reloaded.kotPrints.length, 0);
  } finally {
    PrintJob.create = origCreate;
  }
});
```

- [ ] **Step 2: Run, verify PASS (the existing implementation already returns `reason: 'print_failed'` on `sendToPrinter` throws)**

```bash
cd server && node --test src/services/kot.service.test.js
```

This test should pass without any further code changes — Task 5's try/catch already covers it.

- [ ] **Step 3: Commit**

```bash
git add server/src/services/kot.service.test.js
git commit -m "test(kot): cover printer-failure path — no audit write when print fails"
```

---

### Task 8: Wire into `order.controller.js` (createOrder + createManualOrder)

**Files:**
- Modify: `server/src/controllers/order.controller.js` (lines 688 and 896 area)

- [ ] **Step 1: Add the import**

In `server/src/controllers/order.controller.js`, find the existing import block that includes `printOrderReceipt`:

```js
import {
  printOrderReceipt,
  ...
} from '../services/printer.service.js';
```

Immediately below it, add:

```js
import { printOrderKOT } from '../services/kot.service.js';
```

- [ ] **Step 2: Insert KOT call after `printOrderReceipt` in `createOrder` (line ~688)**

Find:

```js
      sendPushForNewOrder(restaurantId, order).catch(...);
      await printOrderReceipt(order, restaurant);
    }
```

Change to:

```js
      sendPushForNewOrder(restaurantId, order).catch(...);
      await printOrderReceipt(order, restaurant);
      await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });
    }
```

- [ ] **Step 3: Insert KOT call after `printOrderReceipt` in `createManualOrder` (line ~896)**

Find the `await printOrderReceipt(order, restaurant);` line (only other occurrence in this file) and add the KOT call immediately after:

```js
    await printOrderReceipt(order, restaurant);
    await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });
```

- [ ] **Step 4: Smoke-test by running existing order tests (should not regress)**

```bash
cd server && node --test src/controllers/aggregator.webhook.controller.test.js src/controllers/todayReport.controller.test.js src/controllers/unifiedInventory.controller.test.js
```

Expected: existing tests still pass (the KOT call is a silent no-op when no LAN printer is configured on the test restaurants, which they aren't).

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/order.controller.js
git commit -m "feat(kot): print KOT alongside receipt in createOrder and createManualOrder"
```

---

### Task 9: Wire into `payment.controller.js` and `roomService.controller.js`

**Files:**
- Modify: `server/src/controllers/payment.controller.js` (lines 250 and 393 area)
- Modify: `server/src/controllers/roomService.controller.js` (line 136 area)

- [ ] **Step 1: Add imports**

In `server/src/controllers/payment.controller.js`, after the existing `import { printOrderReceipt } from '../services/printer.service.js';`, add:

```js
import { printOrderKOT } from '../services/kot.service.js';
```

In `server/src/controllers/roomService.controller.js`, do the same: add the import below the existing `printOrderReceipt` import.

- [ ] **Step 2: Insert KOT calls in `payment.controller.js` (lines 250 and 393)**

In each location, find the `await printOrderReceipt(order, restaurant);` line and add immediately below:

```js
        await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });
```

(Match the existing indentation of `printOrderReceipt`.)

- [ ] **Step 3: Insert KOT call in `roomService.controller.js` (line 136)**

Find the `await printOrderReceipt(order, restaurant);` line and add immediately below:

```js
    await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });
```

- [ ] **Step 4: Sanity-check the file compiles (no test required — pattern is identical to Task 8)**

```bash
cd server && node --check src/controllers/payment.controller.js src/controllers/roomService.controller.js
```

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/payment.controller.js server/src/controllers/roomService.controller.js
git commit -m "feat(kot): print KOT alongside receipt in payment and room-service flows"
```

---

### Task 10: Extend manual reprint endpoint (`printOrderEscpos`) for `type='kot'`

**Files:**
- Modify: `server/src/controllers/order.controller.js` (around line 1905 — the `printOrderEscpos` function)

- [ ] **Step 1: Update the validation + branch**

Open `server/src/controllers/order.controller.js`. Locate `printOrderEscpos` (around line 1905). Replace the entire function body with the version below:

```js
export async function printOrderEscpos(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { type, orderId, kotSequence } = req.body || {};
    if (!orderId || !['order', 'bill', 'kot'].includes(type)) {
      return res.status(400).json({ error: 'orderId and type (order|bill|kot) required' });
    }
    const order = await Order.findOne({ _id: orderId, restaurantId }).lean();
    if (!order) return res.status(404).json({ error: 'Order not found' });
    const restaurant = await Restaurant.findById(restaurantId).select('name settings').lean();
    const settings = restaurant?.settings || {};
    if (settings.printerType !== 'lan' || !settings.lanPrinterIp) {
      return res.status(400).json({ error: 'LAN thermal printer not configured (Settings → Printer → LAN)' });
    }

    if (type === 'kot') {
      // Reprint logic: pick a snapshot from order.kotPrints[] if available.
      let items, sequence;
      const kotPrints = order.kotPrints || [];
      if (typeof kotSequence === 'number') {
        const entry = kotPrints.find((k) => k.sequence === kotSequence);
        if (!entry) return res.status(404).json({ error: `KOT #${kotSequence} not found` });
        items = entry.itemSnapshot;
        sequence = entry.sequence;
      } else if (kotPrints.length > 0) {
        const last = kotPrints[kotPrints.length - 1];
        items = last.itemSnapshot;
        sequence = last.sequence;
      }
      // If no prior KOT exists (e.g. user hits reprint before any auto-fire),
      // fall through to a fresh print of the current items.
      const result = await printOrderKOT(order, restaurant, {
        triggeredBy: 'manual-reprint',
        isReprint: kotPrints.length > 0,
        items,
        sequence,
        forceEnabled: true,
      });
      if (!result.printed) {
        return res.status(500).json({ error: `KOT print failed: ${result.reason}` });
      }
      return res.json({ ok: true, sequence: result.sequence });
    }

    const buf =
      type === 'bill'
        ? buildEscPosBillReceipt(order, restaurant)
        : buildEscPosOrderReceipt(order, restaurant);
    await sendToPrinter(restaurantId, settings.lanPrinterIp, settings.lanPrinterPort, buf, `${type === 'bill' ? 'Bill' : 'Receipt'} #${order.orderNumber || orderId}`);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 2: Add `printOrderKOT` to this controller's imports**

At the top of `order.controller.js`, the import added in Task 8 (`import { printOrderKOT } from '../services/kot.service.js';`) is already in place — no change needed. Verify by grepping:

```bash
grep -n "printOrderKOT" server/src/controllers/order.controller.js
```

Expected: 3 hits (the import + 2 call sites from Task 8 + 1 from this task = 4 total — the import at top counts as one).

- [ ] **Step 3: Quick syntax check**

```bash
cd server && node --check src/controllers/order.controller.js
```

- [ ] **Step 4: Commit**

```bash
git add server/src/controllers/order.controller.js
git commit -m "feat(kot): POST /orders/print accepts type=kot with optional kotSequence"
```

---

### Task 11: Extend Bluetooth raw-bytes endpoint (`getOrderReceiptEscpos`) for `type=kot`

**Files:**
- Modify: `server/src/controllers/order.controller.js` (around line 1931)

- [ ] **Step 1: Update the function**

Replace the body of `getOrderReceiptEscpos` (around line 1931) with:

```js
export async function getOrderReceiptEscpos(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { orderId } = req.params;
    const rawType = req.query?.type;
    const type = ['bill', 'kot'].includes(rawType) ? rawType : 'order';
    const order = await Order.findOne({ _id: orderId, restaurantId }).lean();
    if (!order) return res.status(404).json({ error: 'Order not found' });
    const restaurant = await Restaurant.findById(restaurantId).select('name settings').lean();

    let buf;
    if (type === 'bill') {
      buf = buildEscPosBillReceipt(order, restaurant);
    } else if (type === 'kot') {
      const kotPrints = order.kotPrints || [];
      const last = kotPrints[kotPrints.length - 1];
      buf = buildEscPosKOT(order, restaurant, {
        sequence: last ? last.sequence : 1,
        isReprint: !!last,
        items: last?.itemSnapshot,
      });
    } else {
      buf = buildEscPosOrderReceipt(order, restaurant);
    }

    res.set('Content-Type', 'application/octet-stream');
    res.set('Content-Disposition', `inline; filename="${type}-${order.orderNumber || orderId}.bin"`);
    res.send(Buffer.from(buf));
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 2: Add `buildEscPosKOT` to this controller's imports**

At the top of `order.controller.js`, find the existing line:

```js
import { printOrderKOT } from '../services/kot.service.js';
```

Replace with:

```js
import { printOrderKOT, buildEscPosKOT } from '../services/kot.service.js';
```

- [ ] **Step 3: Syntax check**

```bash
cd server && node --check src/controllers/order.controller.js
```

- [ ] **Step 4: Commit**

```bash
git add server/src/controllers/order.controller.js
git commit -m "feat(kot): GET /orders/:id/receipt-escpos?type=kot returns KOT bytes for Bluetooth"
```

---

### Task 12: Convert `testPrint` controller into a real test print

**Files:**
- Modify: `server/src/controllers/restaurant.controller.js` (around line 217)

- [ ] **Step 1: Replace the stub**

Open `server/src/controllers/restaurant.controller.js`. Replace the entire `testPrint` function (around line 217) with:

```js
import { buildEscPosOrderReceipt, sendToPrinter } from '../services/printer.service.js';
import { buildEscPosKOTSample } from '../services/kot.service.js';

export async function testPrint(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) {
      return res.status(404).json({ error: 'Restaurant not found' });
    }
    const restaurant = await Restaurant.findById(restaurantId).select('name settings').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    const settings = restaurant.settings || {};
    if (settings.printerType !== 'lan' || !settings.lanPrinterIp) {
      return res.status(400).json({ error: 'LAN thermal printer not configured (Settings → Printer → LAN)' });
    }

    const variant = req.query?.type === 'kot' ? 'kot' : 'receipt';
    const buf = variant === 'kot'
      ? buildEscPosKOTSample(restaurant)
      : buildEscPosOrderReceipt(
          { orderNumber: 'TEST-0001', items: [{ name: 'Test Item', quantity: 1, price: 100 }], total: 100, createdAt: new Date() },
          restaurant
        );

    const label = variant === 'kot' ? 'Test KOT' : 'Test receipt';
    await sendToPrinter(restaurantId, settings.lanPrinterIp, settings.lanPrinterPort, buf, label);
    console.log(`[test-print] Restaurant ${restaurantId} test ${variant} sent`);
    res.json({ success: true, message: `${label} sent` });
  } catch (err) {
    next(err);
  }
}
```

(Note: this requires the imports at the top of the file. If `buildEscPosOrderReceipt` and `sendToPrinter` are not already imported in this file, add them. The `Restaurant` model should already be imported.)

- [ ] **Step 2: Verify imports are correct**

```bash
grep -n "buildEscPosOrderReceipt\|sendToPrinter\|buildEscPosKOTSample\|^import.*Restaurant" server/src/controllers/restaurant.controller.js | head -10
```

Add any missing imports at the top of the file.

- [ ] **Step 3: Syntax check**

```bash
cd server && node --check src/controllers/restaurant.controller.js
```

- [ ] **Step 4: Commit**

```bash
git add server/src/controllers/restaurant.controller.js
git commit -m "feat(kot): test-print endpoint actually prints — supports ?type=kot"
```

---

### Task 13: Settings UI — KOT toggle + test-print button

**Files:**
- Modify: `client/src/pages/owner/SettingsPage.jsx` (locate the printer settings block; add KOT subsection)

- [ ] **Step 1: Find the printer settings section**

```bash
grep -n "printerType\|lanPrinterIp\|Printer" client/src/pages/owner/SettingsPage.jsx | head -10
```

Note the line range where printer settings are rendered.

- [ ] **Step 2: Add the KOT toggle UI**

Inside the printer settings JSX, after the existing `lanPrinterIp` / `printerType` controls, append:

```jsx
{/* KOT — Kitchen Order Tickets */}
<div className="mt-6 border-t pt-4">
  <div className="flex items-center justify-between">
    <div>
      <h4 className="font-semibold text-gray-900">Kitchen Order Tickets (KOT)</h4>
      <p className="text-sm text-gray-600">
        Print a kitchen-formatted slip alongside the bill on every order.
      </p>
    </div>
    <label className="inline-flex items-center cursor-pointer">
      <input
        type="checkbox"
        checked={settings.kot?.enabled !== false}
        onChange={(e) => updateSettings({ kot: { ...(settings.kot || {}), enabled: e.target.checked } })}
        className="sr-only peer"
      />
      <div className="w-11 h-6 bg-gray-200 peer-checked:bg-orange-500 rounded-full peer peer-checked:after:translate-x-full after:absolute after:left-[2px] after:top-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all relative" />
    </label>
  </div>
  <button
    type="button"
    onClick={() => testPrintKOT()}
    className="mt-3 px-3 py-1.5 text-sm bg-gray-100 hover:bg-gray-200 rounded border border-gray-300"
  >
    Test print KOT
  </button>
</div>
```

- [ ] **Step 3: Add the `testPrintKOT` handler**

In the same component, near other handlers, add:

```jsx
async function testPrintKOT() {
  try {
    const res = await api.post('/restaurants/me/settings/test-print?type=kot');
    toast.success(res.data.message || 'Test KOT sent');
  } catch (err) {
    toast.error(err.response?.data?.error || 'Test print failed');
  }
}
```

(Adapt to whatever `api` instance and `toast` library this file already uses — match the existing imports/patterns at the top of the file.)

- [ ] **Step 4: Verify `updateSettings` already PATCHes `settings.kot`**

The existing `updateSettings` handler should already PATCH the `settings` object. If it whitelists fields, add `kot` to the whitelist. Grep for the PATCH route handler in `server/src/controllers/restaurant.controller.js` and ensure `settings.kot` is permitted (most projects accept the entire `settings` blob; check during implementation).

- [ ] **Step 5: Visually verify in the dashboard**

Run the dashboard and confirm the toggle appears, flips, and the "Test print KOT" button shows a toast on click.

```bash
cd client && npm run dev
```

Visit `http://localhost:5173/settings`, navigate to the printer block, confirm the KOT toggle and button render correctly.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/SettingsPage.jsx
git commit -m "feat(kot): Settings → Printer adds KOT toggle and test-print button"
```

---

### Task 14: Reusable `KotReprintMenu` component

**Files:**
- Create: `client/src/components/owner/KotReprintMenu.jsx`

- [ ] **Step 1: Create the component**

```jsx
import { useState } from 'react';
import api from '../../api/api'; // adapt path to existing axios instance — confirm path during impl
import toast from 'react-hot-toast';   // or whatever the rest of the project uses

/**
 * Dropdown for reprinting KOTs. Shows latest by default; expanded shows full history.
 * Order doc must include kotPrints[].
 */
export default function KotReprintMenu({ order }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const prints = Array.isArray(order?.kotPrints) ? order.kotPrints : [];

  async function reprint(sequence) {
    setBusy(true);
    try {
      const body = { orderId: order._id, type: 'kot' };
      if (typeof sequence === 'number') body.kotSequence = sequence;
      await api.post(`/restaurants/${order.restaurantId}/orders/print`, body);
      toast.success('KOT reprint queued');
    } catch (err) {
      toast.error(err.response?.data?.error || 'KOT reprint failed');
    } finally {
      setBusy(false);
      setOpen(false);
    }
  }

  return (
    <div className="relative inline-block">
      <button
        type="button"
        disabled={busy}
        onClick={() => setOpen(!open)}
        className="px-3 py-1.5 text-sm bg-white hover:bg-gray-50 rounded border border-gray-300"
      >
        {busy ? 'Printing…' : 'Print KOT ▾'}
      </button>
      {open && (
        <div className="absolute right-0 mt-1 z-10 w-48 bg-white border border-gray-200 rounded shadow-lg">
          <button
            type="button"
            onClick={() => reprint()}
            className="w-full text-left px-3 py-2 text-sm hover:bg-gray-100"
          >
            Reprint latest
          </button>
          {prints.length > 0 && <div className="border-t border-gray-100" />}
          {prints.map((p) => (
            <button
              key={p.sequence + (p.printedAt || '')}
              type="button"
              onClick={() => reprint(p.sequence)}
              className="w-full text-left px-3 py-2 text-sm hover:bg-gray-100"
            >
              KOT #{p.sequence}{p.isReprint ? ' (reprint)' : p.sequence === 1 ? ' (initial)' : ''}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
```

(Confirm the actual `api` and `toast` import paths against what `OrdersPage.jsx` uses — if it imports differently, match that style.)

- [ ] **Step 2: Smoke-test the component renders**

Render it manually somewhere temporary (or hold off until Task 15 wires it in for live testing).

- [ ] **Step 3: Commit**

```bash
git add client/src/components/owner/KotReprintMenu.jsx
git commit -m "feat(kot): add KotReprintMenu — reusable reprint dropdown"
```

---

### Task 15: Wire `KotReprintMenu` into `OrdersPage` and `BillManagementModal`

**Files:**
- Modify: `client/src/pages/owner/OrdersPage.jsx`
- Modify: `client/src/components/owner/BillManagementModal.jsx`

- [ ] **Step 1: Find the existing print buttons in `OrdersPage.jsx`**

```bash
grep -n "Print\|escpos\|bill\|print" client/src/pages/owner/OrdersPage.jsx | head -20
```

Identify the row/button group where the existing "Print bill" or print button is rendered for each order.

- [ ] **Step 2: Add `KotReprintMenu` next to that button**

Add the import at the top:

```jsx
import KotReprintMenu from '../../components/owner/KotReprintMenu';
```

In the JSX, alongside the existing print button:

```jsx
<KotReprintMenu order={order} />
```

- [ ] **Step 3: Repeat for `BillManagementModal.jsx`**

```bash
grep -n "Print\|escpos\|print" client/src/components/owner/BillManagementModal.jsx | head -10
```

Add the same import and render `<KotReprintMenu order={order} />` next to the existing bill print button.

- [ ] **Step 4: Visual smoke-test**

```bash
cd client && npm run dev
```

In `/orders` and the bill-management modal, confirm the "Print KOT ▾" button appears next to existing print buttons and shows a dropdown.

- [ ] **Step 5: Live test reprint flow**

Open a real order in the dashboard. Click "Print KOT ▾ → Reprint latest". Verify a toast appears. (If a LAN printer is configured locally, paper should come out. Otherwise, confirm in `server.log` that a PrintJob was queued with `type: 'kot'`.)

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/OrdersPage.jsx client/src/components/owner/BillManagementModal.jsx
git commit -m "feat(kot): wire KotReprintMenu into OrdersPage and BillManagementModal"
```

---

### Task 16: Update CLAUDE.md

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: Add a "KOT printing" entry to the Key Patterns or Architecture section**

Add to the appropriate section in `CLAUDE.md`:

```markdown
- **KOT (Kitchen Order Tickets):** Every `printOrderReceipt` call site also calls `printOrderKOT(order, restaurant, { triggeredBy })` from `server/src/services/kot.service.js`. KOTs auto-print only when `settings.printerType === 'lan'` (mirrors today's bill behaviour); Bluetooth/relay prints are click-driven via the `KotReprintMenu` component. Slips have no prices, double-height item names, station tags via `[STATIONNAME]`, and special instructions in inverse text. The `Order.kotPrints[]` array is the audit trail and the source for manual reprints. Toggle: `Restaurant.settings.kot.enabled` (default `true`). Manual reprint endpoint: `POST /orders/print { orderId, type: 'kot', kotSequence? }`. Bluetooth raw-bytes endpoint: `GET /orders/:id/receipt-escpos?type=kot`.
```

- [ ] **Step 2: Commit**

```bash
git add CLAUDE.md
git commit -m "docs(claude): document KOT printing wiring + endpoints"
```

---

## Self-review summary

**Spec coverage check:**

| Spec section | Implementing task |
|---|---|
| §4 Architecture (kot.service + sendToPrinter reuse) | Task 5 |
| §5 Data model (`kotPrints`, `kot.enabled`, `PrintJob` enum) | Task 1 |
| §6 Print triggers (5 punch sites — minus aggregator per plan-time discovery) | Tasks 8 + 9 |
| §7 Manual reprint (POST `/orders/print` accepts `type: 'kot'`) | Task 10 |
| §7 Bluetooth raw-bytes (`GET ?type=kot`) | Task 11 |
| §8 ESC/POS layout + helpers | Tasks 2 + 3 |
| §9 Builder + service API (`buildEscPosKOT`, `printOrderKOT`) | Tasks 3 + 5 + 6 |
| §10 Settings UI (toggle + test-print) | Tasks 12 + 13 |
| §10 Reprint UI (dropdown on Orders + Bill modal) | Tasks 14 + 15 |
| §11 Edge cases | Tasks 5–7 (skip rules, failure path) |
| §12 Tests | Tasks 1, 2, 3, 4, 5, 6, 7 (covers builder, lifecycle, reprint, settings, failure) |
| §13 Rollout (no migration — Mongoose default) | Implicit; no task needed |
| §14 Phase-2 work | Out of scope (parked) |

**Plan-time deviations (already noted in the deviations section):**

- Per-item `kotPrintedAt` / `kotSequence` dropped (no item-add path exists).
- "ADD-ON #N" header replaced with "REPRINT" header.
- Aggregator orders get no auto-KOT in Phase 1 (they don't auto-print today).
- Tests live next to source as `*.test.js`, not in `server/test/`.

**Placeholder scan:** No "TBD" or "TODO" markers in any task. All code blocks are complete and runnable. The only "adapt to existing imports" notes (Tasks 13, 14) are realistic — they tell the implementer to match the existing axios/toast imports already in the project, which is normal for a UI integration in a known codebase.

**Type consistency:** `printOrderKOT` signature is consistent across Tasks 5, 6, 8, 9, 10, 11. `buildEscPosKOT` signature is consistent across Tasks 3, 4, 11. `Order.kotPrints[]` shape is consistent between Task 1 (schema), Task 5 (write), Task 10 (read for reprint), Task 14 (read for UI).
