# Service-Area Printer Routing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An order's service area — the hall or counter it came from — selects the bill printer and the fallback KOT printer, so Kathiyawadi's seven printers each get the right slips.

**Architecture:** A pure resolver (`areaPrintersFor`) turns an order plus restaurant settings into two printer keys. The area is snapshotted onto the order at punch time, so printing needs no `Table` lookup and renaming an area cannot re-route bills already printed. Station-based routing is untouched: only the *fallback* key changes, plus the bill destination.

**Tech Stack:** Node 20 ES modules, Mongoose, `node:test` (flat `*.test.js`) on the server, Vitest (`__tests__/` dirs) on the client, `mongodb-memory-server` for integration tests.

**Spec:** `docs/superpowers/specs/2026-08-19-service-area-printer-routing-design.md` (commit `28a04e85`)

## Global Constraints

- **Flag:** `flags.areaPrinterRouting`, default `false`. With it off, behaviour must be byte-for-byte identical to today. Every task that changes routing asserts both states.
- **Never drop a ticket.** Every missing or unmatched piece of config degrades to the global `bill` / `kot` keys. No configuration gap may prevent a slip from printing.
- **ES modules** throughout the server (`"type": "module"`) — `import`/`export`, never `require`.
- **Test runner split:** flat `src/**/*.test.js` are **node:test**; client `__tests__/` dirs are **vitest**. Running one under the other gives "Vitest failed to access its internal state" — a harness error, not a real failure.
- **Do not run the full server suite.** `npm run test:node` deadlocks on `menuZonePersistence.test.js`. Run the named files in each task.
- **Printer key rules, copied from the existing sanitiser:** trimmed, max 40 chars, blank dropped rather than stored as `''`.
- **Commit after every task.** Do not push. Branch off `test`.
- **No emoji anywhere** — inline `<svg>` only for icons; the client has no icon library.

---

## File Structure

| File | Responsibility | Task |
|---|---|---|
| `server/src/utils/areaPrinters.js` | **Create.** Pure resolver: order + restaurant → `{ billKey, kotFallbackKey, areaName }` | 1 |
| `server/src/utils/areaPrinters.test.js` | **Create.** Unit tests for the resolver | 1 |
| `server/src/models/Restaurant.js` | **Modify.** Add `settings.serviceAreas[]`, `offlineDevices[].areaName`, `flags.areaPrinterRouting` | 2 |
| `server/src/controllers/restaurant.controller.js` | **Modify.** Sanitise `serviceAreas` in the settings PATCH | 2 |
| `server/src/controllers/serviceAreaSettings.test.js` | **Create.** Sanitiser tests | 2 |
| `server/src/models/Order.js` | **Modify.** Add `serviceArea` | 3 |
| `server/src/controllers/order.controller.js` | **Modify.** Stamp `serviceArea` in both punch paths | 3 |
| `server/src/controllers/serviceAreaSnapshot.test.js` | **Create.** Punch-path snapshot tests | 3 |
| `server/src/controllers/posDevices.controller.js` | **Create.** List POS devices, assign an area to one | 4 |
| `server/src/routes/restaurant.routes.js` | **Modify.** Mount the two device routes | 4 |
| `server/src/controllers/posDevices.test.js` | **Create.** Device listing and area-assignment tests | 4 |
| `server/src/utils/kotRouting.js` | **Modify.** `splitKotByPrinter` gains an optional `fallbackKey` | 5 |
| `server/src/utils/kotRouting.test.js` | **Modify.** Cover the new parameter | 5 |
| `server/src/services/kot.service.js` | **Modify.** Pass the area's fallback key | 6 |
| `server/src/services/printer.service.js` | **Modify.** Resolve the bill key from the order | 6 |
| `server/src/services/areaPrinting.integration.test.js` | **Create.** End-to-end printing tests | 6 |
| `client/src/components/owner/ServiceAreasCard.jsx` | **Create.** Settings UI, one row per area | 7 |
| `client/src/components/owner/__tests__/serviceAreasCard.test.jsx` | **Create.** UI tests | 7 |
| `client/src/pages/owner/settings/settingsCategories.jsx` | **Modify.** Register the card, gated on the flag | 7 |
| 6 POS punch callers (listed in Task 8) | **Modify.** Send top-level `deviceId` on every punch | 8 |
| `client/src/components/owner/PosDevicesCard.jsx` | **Create.** One row per device with an area picker | 9 |
| `client/src/components/owner/__tests__/posDevicesCard.test.jsx` | **Create.** UI tests | 9 |

Tasks 1–6 are server-side and strictly ordered: each consumes the previous task's
interface. Tasks 7, 8 and 9 are client-side and independent of each other, so they may be
done in any order or in parallel.

**Note on who sets a device's area:** the client never needs to know it. The device sends
only its id; the server looks up the area at punch time. So the area is assigned from the
dashboard (Tasks 4 and 9), and `ensureDeviceLabel()` in
`client/src/services/offlineDeviceLabel.js` already registers every device on load — no
change is needed there.

---

### Task 1: The resolver

**Files:**
- Create: `server/src/utils/areaPrinters.js`
- Test: `server/src/utils/areaPrinters.test.js`

**Interfaces:**
- Consumes: nothing — this is the foundation task.
- Produces: `areaPrintersFor(order, restaurant) → { billKey: string, kotFallbackKey: string, areaName: string|null }`. Tasks 5 and 6 import it. `billKey` defaults to `'bill'`, `kotFallbackKey` to `'kot'`, `areaName` to `null`.

- [ ] **Step 1: Write the failing test**

Create `server/src/utils/areaPrinters.test.js`:

```javascript
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { areaPrintersFor } from './areaPrinters.js';

/** An outlet shaped like Kathiyawadi: two halls, three counters. */
const RESTAURANT = {
  flags: { areaPrinterRouting: true },
  settings: {
    serviceAreas: [
      { name: 'AC Hall 1', billPrinterKey: 'area-ac-hall-1', kotFallbackKey: 'area-ac-hall-1' },
      { name: 'AC Hall 2', billPrinterKey: 'area-ac-hall-2', kotFallbackKey: 'area-ac-hall-2' },
      { name: 'Toy shop', billPrinterKey: 'area-toy-shop' },
      { name: 'Main counter' },
    ],
  },
};

describe('areaPrintersFor', () => {
  test('an order from a configured area uses that area\'s printers', () => {
    const out = areaPrintersFor({ serviceArea: 'AC Hall 1' }, RESTAURANT);
    assert.equal(out.billKey, 'area-ac-hall-1');
    assert.equal(out.kotFallbackKey, 'area-ac-hall-1');
    assert.equal(out.areaName, 'AC Hall 1');
  });

  test('an area with only a bill printer keeps the global kitchen fallback', () => {
    // The toy shop bills its own sales but has no kitchen behind it.
    const out = areaPrintersFor({ serviceArea: 'Toy shop' }, RESTAURANT);
    assert.equal(out.billKey, 'area-toy-shop');
    assert.equal(out.kotFallbackKey, 'kot');
  });

  test('an area configured with neither key falls back to both globals', () => {
    const out = areaPrintersFor({ serviceArea: 'Main counter' }, RESTAURANT);
    assert.equal(out.billKey, 'bill');
    assert.equal(out.kotFallbackKey, 'kot');
    assert.equal(out.areaName, 'Main counter');
  });

  test('the flag off ignores every area — today\'s behaviour exactly', () => {
    const off = { ...RESTAURANT, flags: { areaPrinterRouting: false } };
    const out = areaPrintersFor({ serviceArea: 'AC Hall 1' }, off);
    assert.equal(out.billKey, 'bill');
    assert.equal(out.kotFallbackKey, 'kot');
    assert.equal(out.areaName, null);
  });

  test('a missing flags object is treated as off', () => {
    const none = { settings: RESTAURANT.settings };
    assert.equal(areaPrintersFor({ serviceArea: 'AC Hall 1' }, none).billKey, 'bill');
  });

  test('an order with no area uses the globals', () => {
    assert.equal(areaPrintersFor({}, RESTAURANT).billKey, 'bill');
    assert.equal(areaPrintersFor({}, RESTAURANT).areaName, null);
  });

  test('an area name matching nothing configured uses the globals', () => {
    // A table whose floorOrWing was never added to serviceAreas. Print anyway.
    const out = areaPrintersFor({ serviceArea: 'Terrace' }, RESTAURANT);
    assert.equal(out.billKey, 'bill');
    assert.equal(out.kotFallbackKey, 'kot');
    assert.equal(out.areaName, null);
  });

  test('area names match exactly, not case-insensitively', () => {
    // floorOrWing is free text and the settings UI seeds from it, so the two
    // agree by construction. Loose matching would silently merge two real areas.
    assert.equal(areaPrintersFor({ serviceArea: 'ac hall 1' }, RESTAURANT).billKey, 'bill');
  });

  test('junk cannot break resolution', () => {
    assert.equal(areaPrintersFor(null, RESTAURANT).billKey, 'bill');
    assert.equal(areaPrintersFor({ serviceArea: 'AC Hall 1' }, null).billKey, 'bill');
    assert.equal(areaPrintersFor({ serviceArea: 'AC Hall 1' }, { flags: { areaPrinterRouting: true }, settings: { serviceAreas: 'nope' } }).billKey, 'bill');
  });

  test('a blank printer key is not a routing target', () => {
    const blank = {
      flags: { areaPrinterRouting: true },
      settings: { serviceAreas: [{ name: 'Bar', billPrinterKey: '', kotFallbackKey: '   ' }] },
    };
    assert.equal(areaPrintersFor({ serviceArea: 'Bar' }, blank).billKey, 'bill');
    assert.equal(areaPrintersFor({ serviceArea: 'Bar' }, blank).kotFallbackKey, 'kot');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/utils/areaPrinters.test.js`
Expected: FAIL with `Cannot find module '.../areaPrinters.js'`

- [ ] **Step 3: Write minimal implementation**

Create `server/src/utils/areaPrinters.js`:

```javascript
/**
 * Which printers an order's SERVICE AREA claims.
 *
 * Station routing (kotRouting.js) answers "what is in this order". This answers
 * "where did it come from" — the hall or counter that took it. The two compose:
 * a dish still prints at the station that cooks it, wherever it was ordered, and
 * only the leftovers plus the bill follow the area.
 *
 * Every gap degrades to the global keys rather than dropping a slip: the flag
 * off, no area on the order, an area matching nothing configured, or an area
 * configured with no printer. A kitchen that is mid-setup must still print.
 */

export const DEFAULT_BILL_PRINTER = 'bill';
export const DEFAULT_KOT_PRINTER = 'kot';

/** Blank and whitespace-only keys are not routing targets — they would address nothing. */
function usableKey(key) {
  const k = typeof key === 'string' ? key.trim() : '';
  return k || null;
}

/**
 * @param {object} order       needs `serviceArea`
 * @param {object} restaurant  needs `flags.areaPrinterRouting` and `settings.serviceAreas`
 * @returns {{ billKey: string, kotFallbackKey: string, areaName: string|null }}
 */
export function areaPrintersFor(order, restaurant) {
  const fallback = {
    billKey: DEFAULT_BILL_PRINTER,
    kotFallbackKey: DEFAULT_KOT_PRINTER,
    areaName: null,
  };

  if (restaurant?.flags?.areaPrinterRouting !== true) return fallback;

  const name = order?.serviceArea;
  if (!name) return fallback;

  const areas = restaurant?.settings?.serviceAreas;
  if (!Array.isArray(areas)) return fallback;

  // Exact match: floorOrWing is free text and the settings UI seeds the area list
  // from it, so the two agree by construction. Case-folding here would silently
  // merge two areas an owner deliberately named differently.
  const area = areas.find((a) => a?.name === name);
  if (!area) return fallback;

  return {
    billKey: usableKey(area.billPrinterKey) || DEFAULT_BILL_PRINTER,
    kotFallbackKey: usableKey(area.kotFallbackKey) || DEFAULT_KOT_PRINTER,
    areaName: area.name,
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/utils/areaPrinters.test.js`
Expected: PASS, 10 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/utils/areaPrinters.js server/src/utils/areaPrinters.test.js
git commit -m "feat(printing): resolve an order's area to its bill and fallback KOT printers"
```

---

### Task 2: Schema and settings sanitiser

**Files:**
- Modify: `server/src/models/Restaurant.js` (settings block near `kitchen`, `offlineDevices` ~line 617, `flags` block ~line 735)
- Modify: `server/src/controllers/restaurant.controller.js` (the `updates.settings.kitchen` sanitiser block, ~line 343)
- Test: `server/src/controllers/serviceAreaSettings.test.js`

**Interfaces:**
- Consumes: nothing from Task 1 — schema only.
- Produces: `settings.serviceAreas[]` of `{ name, billPrinterKey?, kotFallbackKey? }`, `offlineDevices[].areaName`, and `flags.areaPrinterRouting`. Task 1's resolver reads the first; Task 4 writes `areaName`.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/serviceAreaSettings.test.js`:

```javascript
/**
 * Service areas are typed by an owner and then used to address printers, so junk
 * here routes real food nowhere. A blank key would be stored and then matched.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { patchMe } from './restaurant.controller.js';

let mongo;
before(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Restaurant.deleteMany({}); });

const seed = () => Restaurant.create({
  name: 'Kathiyawadi',
  owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9999999999', passwordHash: 'h' },
});

async function patchAreas(r, serviceAreas) {
  const req = { user: { restaurantId: r._id.toString(), id: r._id.toString() }, body: { settings: { serviceAreas } } };
  const res = { status() { return this; }, json() { return this; } };
  await patchMe(req, res, (e) => { if (e) throw e; });
  const doc = await Restaurant.findById(r._id).lean();
  return doc.settings.serviceAreas;
}

test('stores an area with both printer keys', async () => {
  const r = await seed();
  const [a] = await patchAreas(r, [{ name: 'AC Hall 1', billPrinterKey: 'area-ac-hall-1', kotFallbackKey: 'area-ac-hall-1' }]);
  assert.equal(a.name, 'AC Hall 1');
  assert.equal(a.billPrinterKey, 'area-ac-hall-1');
  assert.equal(a.kotFallbackKey, 'area-ac-hall-1');
});

test('trims names and drops duplicates and blanks', async () => {
  const r = await seed();
  const areas = await patchAreas(r, [
    { name: '  AC Hall 1  ' }, { name: 'AC Hall 1' }, { name: '' }, { name: '   ' }, { name: 42 },
  ]);
  assert.deepEqual(areas.map((a) => a.name), ['AC Hall 1']);
});

test('a blank printer key is dropped, not stored as an empty string', async () => {
  // Stored as '' it would be a truthy-looking routing target that addresses nothing.
  const r = await seed();
  const [a] = await patchAreas(r, [{ name: 'Bar', billPrinterKey: '   ', kotFallbackKey: '' }]);
  assert.equal(a.billPrinterKey, undefined);
  assert.equal(a.kotFallbackKey, undefined);
});

test('printer keys are capped at 40 characters', async () => {
  const r = await seed();
  const [a] = await patchAreas(r, [{ name: 'Bar', billPrinterKey: 'k'.repeat(80) }]);
  assert.equal(a.billPrinterKey.length, 40);
});

test('junk in place of the list is treated as no areas', async () => {
  const r = await seed();
  const req = { user: { restaurantId: r._id.toString(), id: r._id.toString() }, body: { settings: { serviceAreas: 'nope' } } };
  const res = { status() { return this; }, json() { return this; } };
  await patchMe(req, res, (e) => { if (e) throw e; });
  const doc = await Restaurant.findById(r._id).lean();
  assert.equal(doc.settings.serviceAreas?.length ?? 0, 0);
});

test('the routing flag defaults to off', async () => {
  const r = await seed();
  const doc = await Restaurant.findById(r._id).lean();
  assert.notEqual(doc.flags?.areaPrinterRouting, true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/serviceAreaSettings.test.js`
Expected: FAIL — areas come back `undefined` because the schema has no `serviceAreas` and strict mode drops it.

- [ ] **Step 3: Write minimal implementation**

In `server/src/models/Restaurant.js`, inside the `settings` object and immediately **after** the closing brace of the `kitchen` block, add:

```javascript
      /**
       * Service areas — the halls and counters an order can come from. An area
       * selects the BILL printer and the fallback KOT printer, so it sits at
       * settings level rather than under `kitchen`: it drives the counter as
       * much as the kitchen. Station routing is unaffected.
       */
      serviceAreas: {
        type: [{
          _id: false,
          /** Matches Table.floorOrWing for dine-in, offlineDevices[].areaName for counters. */
          name: { type: String, required: true },
          /** Unset = the global `bill` printer. */
          billPrinterKey: { type: String, default: undefined },
          /** Unset = the global `kot` printer. Lines no station claimed land here. */
          kotFallbackKey: { type: String, default: undefined },
        }],
        default: undefined,
      },
```

In the same file, inside the `offlineDevices[]` subdocument (after `lastSeenAt`), add:

```javascript
        /**
         * Which service area this POS device sells from. Counter orders carry no
         * table, so the device is the only thing that can say whether a sale was
         * rung at the Main counter or the Toy shop.
         */
        areaName: { type: String },
```

In the `flags` block, add:

```javascript
      /**
       * Bills and the fallback KOT follow the area an order came from, instead of
       * the single global `bill` / `kot` pair. OFF everywhere: an outlet that has
       * not defined areas must print exactly what it prints today.
       */
      areaPrinterRouting: { type: Boolean, default: false },
```

In `server/src/controllers/restaurant.controller.js`, inside the
`if (updates.settings && ...)` block and **after** the existing
`if (updates.settings.kitchen && typeof updates.settings.kitchen === 'object') { ... }` block, add:

```javascript
      if (Array.isArray(updates.settings.serviceAreas)) {
        const areaNames = new Set();
        updates.settings.serviceAreas = updates.settings.serviceAreas.filter((a) => {
          if (!a || typeof a.name !== 'string') return false;
          const n = a.name.trim();
          if (!n || areaNames.has(n)) return false;
          areaNames.add(n);
          a.name = n;
          // A blank key stored as '' looks like a routing target and addresses
          // nothing, so it is dropped exactly as stations[].printerKey is.
          for (const k of ['billPrinterKey', 'kotFallbackKey']) {
            const v = typeof a[k] === 'string' ? a[k].trim().slice(0, 40) : '';
            if (v) a[k] = v; else delete a[k];
          }
          return true;
        });
        if (updates.settings.serviceAreas.length === 0) updates.settings.serviceAreas = undefined;
      } else if (updates.settings.serviceAreas !== undefined) {
        updates.settings.serviceAreas = undefined;
      }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/controllers/serviceAreaSettings.test.js`
Expected: PASS, 6 tests

Then confirm nothing else regressed:

Run: `cd server && node --test --test-concurrency=2 src/controllers/fastOrderMode.settings.test.js src/controllers/stationMembershipSettings.test.js src/controllers/smartFeatures.settings.test.js`
Expected: PASS, all

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Restaurant.js server/src/controllers/restaurant.controller.js server/src/controllers/serviceAreaSettings.test.js
git commit -m "feat(printing): service areas on the restaurant, sanitised like stations"
```

---

### Task 3: Snapshot the area onto the order

**Files:**
- Modify: `server/src/models/Order.js` (top-level order fields, near `tableType`)
- Modify: `server/src/controllers/order.controller.js` — `createOrder` `orderData` (~line 700) and `createManualOrder` `orderData` (~line 1169)
- Test: `server/src/controllers/serviceAreaSnapshot.test.js`

**Interfaces:**
- Consumes: `settings.serviceAreas[]` and `offlineDevices[].areaName` from Task 2.
- Produces: `Order.serviceArea` (string, optional). Task 6 reads it via Task 1's resolver.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/serviceAreaSnapshot.test.js`:

```javascript
/**
 * The area is snapshotted at punch, not looked up at print time. Renaming an area
 * next month must not re-route bills already printed — the same rule that makes
 * Order.items[].category a snapshot.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, publicApp, staffApp;
let Restaurant, Table, MenuItem, TableSession, Order;
let rid, hallTable, dish;

describe('the order records the service area it was punched in', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    process.env.JWT_SECRET = 'test-secret-long-enough-for-jwt-signing-32chars';
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Order = (await import('../models/Order.js')).default;
    await Order.init();

    const { createOrder, createManualOrder } = await import('./order.controller.js');

    publicApp = express();
    publicApp.use(express.json());
    publicApp.post('/test/orders', (req, _res, next) => { req.app.set('io', null); next(); }, createOrder);
    publicApp.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));

    staffApp = express();
    staffApp.use(express.json());
    staffApp.post('/test/:restaurantId/orders/manual', (req, _res, next) => {
      req.user = { id: 'staff-1', role: 'owner', restaurantId: req.params.restaurantId };
      req.app.set('io', null);
      next();
    }, createManualOrder);
    staffApp.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
  });

  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}), Table.deleteMany({}), MenuItem.deleteMany({}),
      TableSession.deleteMany({}), Order.deleteMany({}),
    ]);
    const r = await Restaurant.create({
      name: 'Kathiyawadi',
      slug: 'kath-' + Date.now(),
      owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9999999999', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { timezone: 'Asia/Kolkata', gstRatePercent: 0 },
      offlineDevices: [{ deviceId: 'toy-pc-1', label: 'C', areaName: 'Toy shop' }],
    });
    rid = r._id.toString();
    hallTable = await Table.create({
      restaurantId: rid, tableNumber: 7, label: 'T7', tableType: 'dine_in',
      floorOrWing: 'AC Hall 1', isActive: true, qrToken: `k-${Date.now()}`,
    });
    dish = await MenuItem.create({
      restaurantId: rid, name: 'Sev Tameta', price: 180, isAvailable: true,
      category: 'Kathiyawadi', courseOrder: 2,
    });
  });

  it('a dine-in punch takes the area from its table', async () => {
    const { default: supertest } = await import('supertest');
    const res = await supertest(publicApp).post('/test/orders').send({
      restaurantId: rid, tableId: hallTable._id.toString(), orderType: 'dine_in',
      items: [{ menuItemId: dish._id.toString(), quantity: 1 }],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const stored = await Order.findById(res.body._id).lean();
    assert.equal(stored.serviceArea, 'AC Hall 1');
  });

  it('a counter punch takes the area from the device that rang it', async () => {
    const { default: supertest } = await import('supertest');
    const res = await supertest(staffApp).post(`/test/${rid}/orders/manual`).send({
      orderType: 'counter', deviceId: 'toy-pc-1',
      items: [{ menuItemId: dish._id.toString(), quantity: 1 }],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const stored = await Order.findById(res.body._id).lean();
    assert.equal(stored.serviceArea, 'Toy shop');
  });

  it('an unknown device leaves the area unset rather than guessing', async () => {
    const { default: supertest } = await import('supertest');
    const res = await supertest(staffApp).post(`/test/${rid}/orders/manual`).send({
      orderType: 'counter', deviceId: 'never-registered',
      items: [{ menuItemId: dish._id.toString(), quantity: 1 }],
    });
    assert.equal(res.status, 201);
    const stored = await Order.findById(res.body._id).lean();
    assert.equal(stored.serviceArea, undefined);
  });

  it('a table with no floorOrWing leaves the area unset', async () => {
    const plain = await Table.create({
      restaurantId: rid, tableNumber: 8, label: 'T8', tableType: 'dine_in',
      isActive: true, qrToken: `p-${Date.now()}`,
    });
    const { default: supertest } = await import('supertest');
    const res = await supertest(publicApp).post('/test/orders').send({
      restaurantId: rid, tableId: plain._id.toString(), orderType: 'dine_in',
      items: [{ menuItemId: dish._id.toString(), quantity: 1 }],
    });
    assert.equal(res.status, 201);
    const stored = await Order.findById(res.body._id).lean();
    assert.equal(stored.serviceArea, undefined);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/serviceAreaSnapshot.test.js`
Expected: FAIL — `serviceArea` is `undefined` on both punch paths.

- [ ] **Step 3: Write minimal implementation**

In `server/src/models/Order.js`, beside the other top-level order fields (near `tableType`), add:

```javascript
    /**
     * The hall or counter this order was taken in, snapshotted at punch. It picks
     * the bill printer and the fallback KOT printer (utils/areaPrinters.js).
     *
     * A snapshot, not a lookup: renaming an area must not re-route bills already
     * printed, and printing must not need a Table read. Declared here or strict
     * mode drops it silently — the way externalItemId was lost once already.
     */
    serviceArea: { type: String },
```

In `server/src/controllers/order.controller.js`, add this helper near the other module-level helpers:

```javascript
/**
 * Which service area an order was taken in.
 *
 * Dine-in reads the table. Counter and delivery have no meaningful table — every
 * counter order is assigned the outlet's single counter-type table — so the POS
 * device that rang it is the only thing that can distinguish the Main counter
 * from the Toy shop. Unknown device or unset field returns undefined: an unset
 * area routes to the global printers, which is correct, whereas a guess is not.
 */
function resolveServiceArea({ table, deviceId, restaurant, isCounterOrDelivery }) {
  if (!isCounterOrDelivery) return table?.floorOrWing || undefined;
  if (!deviceId) return undefined;
  const devices = Array.isArray(restaurant?.offlineDevices) ? restaurant.offlineDevices : [];
  return devices.find((d) => d.deviceId === deviceId)?.areaName || undefined;
}
```

In **`createOrder`**, read the device id alongside the other body fields:

```javascript
    const punchDeviceId = req.body?.deviceId ? String(req.body.deviceId).slice(0, 100) : '';
```

and add to `orderData`, beside `tableType`:

```javascript
      serviceArea: resolveServiceArea({
        table,
        deviceId: punchDeviceId,
        restaurant: restaurantForSlot,
        isCounterOrDelivery: isCounter || isDelivery,
      }),
```

Do the same in **`createManualOrder`**: read `deviceId` from `req.body` and set the same
`serviceArea` key on its `orderData`, using whichever full restaurant document that
function already has in scope.

> **Note for the implementer:** both punch paths already load the full restaurant
> document (`restaurantForSlot` in `createOrder`). Confirm the projection includes
> `offlineDevices` — if it is a `.select(...)` that omits it, add `offlineDevices` to
> the projection rather than issuing a second query.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/controllers/serviceAreaSnapshot.test.js`
Expected: PASS, 4 tests

Then confirm the punch paths are otherwise unchanged:

Run: `cd server && node --test --test-concurrency=2 src/controllers/stationCategorySnapshot.test.js src/controllers/zonePriceOrder.test.js src/controllers/createOrder.closed.test.js`
Expected: PASS, all

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Order.js server/src/controllers/order.controller.js server/src/controllers/serviceAreaSnapshot.test.js
git commit -m "feat(printing): snapshot the service area onto the order at punch"
```

---

### Task 4: Dashboard endpoints for POS devices

**Files:**
- Create: `server/src/controllers/posDevices.controller.js`
- Modify: `server/src/routes/restaurant.routes.js` (beside the other `/me` owner routes)
- Test: `server/src/controllers/posDevices.test.js`

**Interfaces:**
- Consumes: `offlineDevices[].areaName` from Task 2.
- Produces: `GET /restaurants/me/pos-devices` → `{ devices: [{ deviceId, label, areaName, lastSeenAt }] }`
  and `PATCH /restaurants/me/pos-devices/:deviceId` with `{ areaName }` → the same shape.
  Task 9's UI consumes both.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/posDevices.test.js`:

```javascript
/**
 * A counter sale carries no table, so the device that rang it is the only thing
 * that can say which counter it was. The owner makes that mapping here.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { listPosDevices, setPosDeviceArea } from './posDevices.controller.js';

let mongo;
before(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Restaurant.deleteMany({}); });

const seed = (devices = []) => Restaurant.create({
  name: 'Kathiyawadi',
  owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9999999999', passwordHash: 'h' },
  settings: { serviceAreas: [{ name: 'Main counter' }, { name: 'Toy shop' }] },
  offlineDevices: devices,
});

function call(fn, { rid, params = {}, body = {} }) {
  const req = { user: { restaurantId: rid }, params, body };
  let payload, status = 200;
  const res = { status(c) { status = c; return this; }, json(p) { payload = p; return this; } };
  return fn(req, res, (e) => { if (e) throw e; }).then(() => ({ status, payload }));
}

test('lists every registered device', async () => {
  const r = await seed([
    { deviceId: 'pc-1', label: 'A', areaName: 'Main counter' },
    { deviceId: 'pc-2', label: 'B' },
  ]);
  const { payload } = await call(listPosDevices, { rid: r._id.toString() });
  assert.equal(payload.devices.length, 2);
  assert.equal(payload.devices[0].areaName, 'Main counter');
  assert.equal(payload.devices[1].areaName, undefined);
});

test('never leaks the device list of another outlet', async () => {
  await seed([{ deviceId: 'other-pc', label: 'A' }]);
  const mine = await seed([{ deviceId: 'pc-1', label: 'A' }]);
  const { payload } = await call(listPosDevices, { rid: mine._id.toString() });
  assert.deepEqual(payload.devices.map((d) => d.deviceId), ['pc-1']);
});

test('assigns an area to a device', async () => {
  const r = await seed([{ deviceId: 'pc-1', label: 'A' }]);
  const { payload } = await call(setPosDeviceArea, {
    rid: r._id.toString(), params: { deviceId: 'pc-1' }, body: { areaName: 'Toy shop' },
  });
  assert.equal(payload.devices[0].areaName, 'Toy shop');
  const doc = await Restaurant.findById(r._id).lean();
  assert.equal(doc.offlineDevices[0].areaName, 'Toy shop');
});

test('clearing the area sends the device back to the global printers', async () => {
  const r = await seed([{ deviceId: 'pc-1', label: 'A', areaName: 'Toy shop' }]);
  await call(setPosDeviceArea, { rid: r._id.toString(), params: { deviceId: 'pc-1' }, body: { areaName: '' } });
  const doc = await Restaurant.findById(r._id).lean();
  assert.equal(doc.offlineDevices[0].areaName, undefined);
});

test('refuses an area the outlet has not defined', async () => {
  // A typo here routes a whole counter's bills nowhere, silently.
  const r = await seed([{ deviceId: 'pc-1', label: 'A' }]);
  const { status } = await call(setPosDeviceArea, {
    rid: r._id.toString(), params: { deviceId: 'pc-1' }, body: { areaName: 'Nonexistent' },
  });
  assert.equal(status, 400);
});

test('404s for a device that was never registered', async () => {
  const r = await seed([]);
  const { status } = await call(setPosDeviceArea, {
    rid: r._id.toString(), params: { deviceId: 'ghost' }, body: { areaName: 'Toy shop' },
  });
  assert.equal(status, 404);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/posDevices.test.js`
Expected: FAIL with `Cannot find module './posDevices.controller.js'`

- [ ] **Step 3: Write minimal implementation**

Create `server/src/controllers/posDevices.controller.js`:

```javascript
import Restaurant from '../models/Restaurant.js';

/**
 * The POS devices registered against this outlet, and which service area each
 * sells from.
 *
 * A counter order carries no meaningful table — every one is assigned the
 * outlet's single counter-type table — so the device is the only thing that can
 * distinguish the Main counter from the Toy shop. That mapping is set here
 * rather than on the device: an owner configuring printers should not have to
 * walk to each till.
 *
 * The devices live in `Restaurant.offlineDevices[]`, which is an identity
 * registry rather than an offline reservation (see its own comment). The name
 * under-describes it now; renaming touches the offline-numbering work.
 */
const shape = (d) => ({
  deviceId: d.deviceId,
  label: d.label,
  areaName: d.areaName,
  lastSeenAt: d.lastSeenAt,
});

export async function listPosDevices(req, res, next) {
  try {
    const restaurant = await Restaurant.findById(req.user.restaurantId).select('offlineDevices').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    return res.json({ devices: (restaurant.offlineDevices || []).map(shape) });
  } catch (err) { next(err); }
}

export async function setPosDeviceArea(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    const { deviceId } = req.params;
    const raw = req.body?.areaName;
    const areaName = typeof raw === 'string' ? raw.trim().slice(0, 100) : '';

    const restaurant = await Restaurant.findById(restaurantId)
      .select('offlineDevices settings.serviceAreas').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    // A name that matches no configured area routes that counter's bills nowhere,
    // and does it silently. Reject rather than store it.
    if (areaName) {
      const areas = restaurant.settings?.serviceAreas || [];
      if (!areas.some((a) => a.name === areaName)) {
        return res.status(400).json({ error: 'Unknown service area' });
      }
    }

    const result = await Restaurant.updateOne(
      { _id: restaurantId, 'offlineDevices.deviceId': deviceId },
      areaName
        ? { $set: { 'offlineDevices.$.areaName': areaName } }
        : { $unset: { 'offlineDevices.$.areaName': '' } },
    );
    if (!result.matchedCount) return res.status(404).json({ error: 'Device not found' });

    const fresh = await Restaurant.findById(restaurantId).select('offlineDevices').lean();
    return res.json({ devices: (fresh?.offlineDevices || []).map(shape) });
  } catch (err) { next(err); }
}
```

In `server/src/routes/restaurant.routes.js`, beside the other owner-scoped `/me` routes,
add the import and the two routes, using whichever owner guard the neighbouring `/me`
routes already use:

```javascript
import { listPosDevices, setPosDeviceArea } from '../controllers/posDevices.controller.js';
```

```javascript
router.get('/me/pos-devices', requireOwnerOrManager, listPosDevices);
router.patch('/me/pos-devices/:deviceId', requireOwnerOrManager, setPosDeviceArea);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/controllers/posDevices.test.js`
Expected: PASS, 6 tests

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/posDevices.controller.js server/src/routes/restaurant.routes.js server/src/controllers/posDevices.test.js
git commit -m "feat(printing): assign a service area to a POS device from the dashboard"
```

---

### Task 5: `splitKotByPrinter` takes a fallback key

**Files:**
- Modify: `server/src/utils/kotRouting.js` (`splitKotByPrinter`, and `DEFAULT_KOT_PRINTER` usage inside it)
- Modify: `server/src/utils/kotRouting.test.js` (append a new `describe`)

**Interfaces:**
- Consumes: nothing new.
- Produces: `splitKotByPrinter(items, stations, fallbackKey = DEFAULT_KOT_PRINTER)`. Task 6 passes the area's key.

- [ ] **Step 1: Write the failing test**

Append to `server/src/utils/kotRouting.test.js`:

```javascript
describe('splitKotByPrinter — the fallback printer is per-area', () => {
  // Lines no station claimed print at the ordering area's own printer, so the
  // AC Hall counter gets its own leftovers instead of the main kitchen's roll.
  const STATIONS_KATH = [
    { name: 'Kitchen', courseOrders: [2, 3], printerKey: 'kot-kitchen' },
    { name: 'Farsan', courseOrders: [], categories: ['Farsan'], printerKey: 'kot-farsan' },
  ];
  const LINES = [
    { name: 'Sev Tameta', courseOrder: 2 },
    { name: 'Fafda', category: 'Farsan', courseOrder: 5 },
    { name: 'Bisleri', courseOrder: 5 },
  ];

  test('unclaimed lines go to the given fallback key', () => {
    const out = splitKotByPrinter(LINES, STATIONS_KATH, 'area-ac-hall-1');
    const byKey = Object.fromEntries(out.map((g) => [g.printerKey, g.items.map((i) => i.name)]));
    assert.deepEqual(byKey['area-ac-hall-1'], ['Bisleri']);
  });

  test('station lines are unaffected by the fallback key', () => {
    const out = splitKotByPrinter(LINES, STATIONS_KATH, 'area-ac-hall-1');
    const byKey = Object.fromEntries(out.map((g) => [g.printerKey, g.items.map((i) => i.name)]));
    assert.deepEqual(byKey['kot-kitchen'], ['Sev Tameta']);
    assert.deepEqual(byKey['kot-farsan'], ['Fafda']);
  });

  test('omitting the fallback key keeps today\'s `kot` exactly', () => {
    const out = splitKotByPrinter(LINES, STATIONS_KATH);
    assert.ok(out.some((g) => g.printerKey === DEFAULT_KOT_PRINTER));
  });

  test('a blank fallback key falls back to `kot` rather than addressing nothing', () => {
    const out = splitKotByPrinter(LINES, STATIONS_KATH, '  ');
    assert.ok(out.some((g) => g.printerKey === DEFAULT_KOT_PRINTER));
  });

  test('with no station routed at all, the single ticket uses the fallback key', () => {
    // An outlet with areas but no station printers still splits by area.
    const plain = STATIONS_KATH.map(({ printerKey, ...s }) => s);   // eslint-disable-line no-unused-vars
    const out = splitKotByPrinter(LINES, plain, 'area-ac-hall-1');
    assert.equal(out.length, 1);
    assert.equal(out[0].printerKey, 'area-ac-hall-1');
    assert.equal(out[0].items.length, 3);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/utils/kotRouting.test.js`
Expected: FAIL — the third argument is ignored, so unclaimed lines still land on `kot`.

- [ ] **Step 3: Write minimal implementation**

In `server/src/utils/kotRouting.js`, change the signature and every internal use of the
default key:

```javascript
/**
 * Group KOT items by the printer their station uses.
 *
 * @param {object[]} items      KOT item snapshots carrying stationName / category / courseOrder
 * @param {object[]} stations   settings.kitchen.stations, each optionally with printerKey
 * @param {string} [fallbackKey] where unclaimed lines go. Defaults to the main kitchen
 *   ticket; a service area passes its own printer so a hall counter receives its own
 *   leftovers instead of the kitchen's (see utils/areaPrinters.js).
 */
export function splitKotByPrinter(items, stations, fallbackKey = DEFAULT_KOT_PRINTER) {
  const list = Array.isArray(items) ? items : [];
  const stationList = Array.isArray(stations) ? stations : [];
  // A blank key would address a printer nobody owns — treat it as unset.
  const fallback = (typeof fallbackKey === 'string' && fallbackKey.trim()) || DEFAULT_KOT_PRINTER;

  const routed = stationList.filter((s) => s?.printerKey);
  if (!routed.length) {
    return list.length ? [{ printerKey: fallback, stationName: null, items: list }] : [];
  }

  const groups = new Map();
  for (const it of list) {
    const station = stationForItem(it, stationList);
    const key = station?.printerKey || fallback;
    if (!groups.has(key)) {
      groups.set(key, { stationName: key === fallback ? null : station?.name || null, items: [] });
    }
    groups.get(key).items.push(it);
  }

  // Fallback ticket first — it is usually the one holding the order together.
  const keys = [...groups.keys()].sort((a, b) => {
    if (a === fallback) return -1;
    if (b === fallback) return 1;
    return a.localeCompare(b);
  });
  return keys.map((printerKey) => ({ printerKey, ...groups.get(printerKey) }));
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/utils/kotRouting.test.js src/utils/stationFilter.test.js`
Expected: PASS — all pre-existing tests plus the 5 new ones.

- [ ] **Step 5: Commit**

```bash
git add server/src/utils/kotRouting.js server/src/utils/kotRouting.test.js
git commit -m "feat(printing): splitKotByPrinter accepts the area's fallback printer"
```

---

### Task 6: Wire bills and KOTs to the area

**Files:**
- Modify: `server/src/services/printer.service.js:767-786` (`printOrderReceipt`), `:443-468` (`printTokenSlip`)
- Modify: `server/src/services/kot.service.js:227` (the `splitKotByPrinter` call)
- Test: `server/src/services/areaPrinting.integration.test.js`

**Interfaces:**
- Consumes: `areaPrintersFor` (Task 1), `Order.serviceArea` (Task 3), the `fallbackKey` parameter (Task 5).
- Produces: nothing downstream — this is the wiring task.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/areaPrinting.integration.test.js`:

```javascript
/**
 * The end the operator sees: a bill from AC Hall 1 prints on AC Hall 1's printer,
 * its leftovers print there too, and the food still prints where it is cooked.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, PrintJob, printOrderReceipt, printOrderKOT;

const AREAS = [
  { name: 'AC Hall 1', billPrinterKey: 'area-ac-hall-1', kotFallbackKey: 'area-ac-hall-1' },
  { name: 'Main counter' },
];
const STATIONS = [
  { name: 'Kitchen', courseOrders: [2, 3], chefCount: 2, printerKey: 'kot-kitchen' },
];

describe('area printing, end to end', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    PrintJob = (await import('../models/PrintJob.js')).default;
    ({ printOrderReceipt } = await import('./printer.service.js'));
    ({ printOrderKOT } = await import('./kot.service.js'));
  });

  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Promise.all([Restaurant.deleteMany({}), PrintJob.deleteMany({})]); });

  const seed = (flagOn) => Restaurant.create({
    name: 'Kathiyawadi',
    owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9999999999', passwordHash: 'h' },
    flags: { areaPrinterRouting: flagOn, kotStationRouting: true },
    settings: { printerType: 'agent', serviceAreas: AREAS, kitchen: { stations: STATIONS } },
  });

  const order = (serviceArea) => ({
    _id: new mongoose.Types.ObjectId(),
    orderNumber: 'ORD-0001',
    serviceArea,
    orderType: 'dine_in',
    tableNumber: 7,
    total: 500,
    items: [
      { name: 'Sev Tameta', quantity: 1, price: 180, courseOrder: 2 },
      { name: 'Bisleri', quantity: 1, price: 20, courseOrder: 5 },
    ],
  });

  const keysOf = async (type) =>
    (await PrintJob.find(type ? { type } : {}).lean()).map((j) => j.printerKey).sort();

  test('the bill goes to the ordering area\'s printer', async () => {
    const r = await seed(true);
    await printOrderReceipt(order('AC Hall 1'), r.toObject());
    assert.deepEqual(await keysOf('receipt'), ['area-ac-hall-1']);
  });

  test('an area with no bill printer still bills on the global printer', async () => {
    const r = await seed(true);
    await printOrderReceipt(order('Main counter'), r.toObject());
    assert.deepEqual(await keysOf('receipt'), ['bill']);
  });

  test('with the flag off the bill goes to the global printer', async () => {
    const r = await seed(false);
    await printOrderReceipt(order('AC Hall 1'), r.toObject());
    assert.deepEqual(await keysOf('receipt'), ['bill']);
  });

  test('cooked food prints at its station, leftovers at the area', async () => {
    const r = await seed(true);
    await printOrderKOT(order('AC Hall 1'), r.toObject(), { triggeredBy: 'auto-punch' });
    assert.deepEqual(await keysOf('kot'), ['area-ac-hall-1', 'kot-kitchen']);
  });

  test('with the flag off the leftovers go to the main kitchen ticket', async () => {
    const r = await seed(false);
    await printOrderKOT(order('AC Hall 1'), r.toObject(), { triggeredBy: 'auto-punch' });
    assert.deepEqual(await keysOf('kot'), ['kot', 'kot-kitchen']);
  });

  test('an order with no area behaves exactly as today', async () => {
    const r = await seed(true);
    await printOrderReceipt(order(undefined), r.toObject());
    await printOrderKOT(order(undefined), r.toObject(), { triggeredBy: 'auto-punch' });
    assert.deepEqual(await keysOf('receipt'), ['bill']);
    assert.deepEqual(await keysOf('kot'), ['kot', 'kot-kitchen']);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/areaPrinting.integration.test.js`
Expected: FAIL — every receipt queues on `bill` and every leftover on `kot`.

- [ ] **Step 3: Write minimal implementation**

In `server/src/services/printer.service.js`, import the resolver:

```javascript
import { areaPrintersFor } from '../utils/areaPrinters.js';
```

In `printOrderReceipt`, replace the hardcoded key:

```javascript
    // The bill follows the hall or counter the order came from. Falls back to the
    // single global `bill` printer whenever the outlet has no areas configured.
    const { billKey } = areaPrintersFor(order, restaurant);
    await queuePrintJob(restaurantId, buf, { type: 'receipt', printerKey: billKey, label });
```

Do the same in `printTokenSlip` — replace `printerKey: 'bill'` with the resolved `billKey`.

In `server/src/services/kot.service.js`, import the resolver and pass the fallback:

```javascript
import { areaPrintersFor } from '../utils/areaPrinters.js';
```

```javascript
  // Lines no station claimed follow the ordering area, so a hall counter receives
  // its own leftovers rather than everything landing on the main kitchen roll.
  const { kotFallbackKey } = areaPrintersFor(order, restaurant);
  const groups = splitKotByPrinter(routedItems, stations, kotFallbackKey);
```

> **Do not touch** the three direct `queuePrintJob` calls that pass `printerKey: 'bill'`
> explicitly — `restaurant.controller.js:482` (settings test print),
> `order.controller.js:2969` (raw ESC/POS endpoint), and `table.controller.js:809`. They
> are diagnostic or manual and have no order to resolve from.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/areaPrinting.integration.test.js`
Expected: PASS, 6 tests

Then run the full printing regression:

Run: `cd server && node --test --test-concurrency=2 src/services/kot.service.test.js src/services/kot.notes.test.js src/services/kotRouting.integration.test.js src/services/printer.service.test.js src/services/printerProjection.test.js src/utils/kotRouting.test.js src/utils/areaPrinters.test.js`
Expected: PASS, all

- [ ] **Step 5: Commit**

```bash
git add server/src/services/printer.service.js server/src/services/kot.service.js server/src/services/areaPrinting.integration.test.js
git commit -m "feat(printing): bills and leftover KOTs follow the order's service area"
```

---

### Task 7: Service areas settings card

**Files:**
- Create: `client/src/components/owner/ServiceAreasCard.jsx`
- Create: `client/src/components/owner/__tests__/serviceAreasCard.test.jsx`
- Modify: `client/src/pages/owner/settings/settingsCategories.jsx` (printer section, beside the `kot-routing` entry at ~line 470)

**Interfaces:**
- Consumes: `settings.serviceAreas[]` and `flags.areaPrinterRouting` from Task 2.
- Produces: a settings card. Nothing downstream depends on it.

**Note:** printer key options come from `printerRoles(stations)` in
`client/src/utils/printerKeys.js`, which already returns `{ key, label, hint }` for `bill`,
`kot`, and every station. Area rows are seeded from the distinct `floorOrWing` values on
the outlet's tables, fetched from `GET /restaurants/:rid/orders/tables-with-status` — the
same endpoint the table map uses, which already selects `floorOrWing`.

- [ ] **Step 1: Write the failing test**

Create `client/src/components/owner/__tests__/serviceAreasCard.test.jsx`:

```jsx
// An owner should never type an area name: it must match Table.floorOrWing exactly
// or it routes nothing, so the list is seeded from the tables themselves.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const patch = vi.fn(() => Promise.resolve({ data: {} }));
const TABLES = [
  { _id: 't1', tableNumber: 1, floorOrWing: 'AC Hall 1' },
  { _id: 't2', tableNumber: 2, floorOrWing: 'AC Hall 1' },
  { _id: 't3', tableNumber: 3, floorOrWing: 'AC Hall 2' },
  { _id: 't4', tableNumber: 4 },
];
vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    patch: (...a) => patch(...a),
    get: () => Promise.resolve({ data: { tables: TABLES } }),
    post: () => Promise.resolve({ data: {} }),
  },
}));

import ServiceAreasCard from '../ServiceAreasCard.jsx';

const restaurant = (serviceAreas = []) => ({
  _id: 'r1',
  flags: { areaPrinterRouting: true },
  settings: {
    serviceAreas,
    kitchen: { stations: [{ name: 'Kitchen', courseOrders: [2], chefCount: 2 }] },
  },
});

const show = (areas) => render(
  <ServiceAreasCard restaurant={restaurant(areas)} onSaved={vi.fn()} />,
);

beforeEach(() => patch.mockClear());

describe('ServiceAreasCard', () => {
  it('lists every area the outlet\'s tables mention, without duplicates', async () => {
    show();
    expect(await screen.findByText('AC Hall 1')).toBeTruthy();
    expect(screen.getByText('AC Hall 2')).toBeTruthy();
    expect(screen.getAllByText('AC Hall 1')).toHaveLength(1);
  });

  it('offers bill and kitchen printers plus every station', async () => {
    show();
    const select = await screen.findByLabelText('Bill printer for AC Hall 1');
    const options = [...select.querySelectorAll('option')].map((o) => o.textContent);
    expect(options).toContain('Counter / bill');
    expect(options).toContain('Main kitchen KOT');
    expect(options).toContain('Kitchen');
  });

  it('saves the chosen printers for an area', async () => {
    const user = userEvent.setup();
    show();
    const select = await screen.findByLabelText('Bill printer for AC Hall 1');
    await user.selectOptions(select, 'kot-kitchen');
    await user.click(screen.getByRole('button', { name: /save service areas/i }));

    await waitFor(() => expect(patch).toHaveBeenCalled());
    const sent = patch.mock.calls.at(-1)[1].settings.serviceAreas;
    expect(sent.find((a) => a.name === 'AC Hall 1').billPrinterKey).toBe('kot-kitchen');
  });

  it('shows an area already configured with its saved printer selected', async () => {
    show([{ name: 'AC Hall 1', billPrinterKey: 'kot-kitchen' }]);
    const select = await screen.findByLabelText('Bill printer for AC Hall 1');
    expect(select.value).toBe('kot-kitchen');
  });

  it('explains itself when no table has an area yet', async () => {
    vi.resetModules();
    render(<ServiceAreasCard restaurant={{ ...restaurant(), _id: 'r-empty' }} onSaved={vi.fn()} />);
    // Tables without floorOrWing contribute nothing, so a fresh outlet sees guidance
    // rather than an empty box with a Save button.
    expect(await screen.findByText(/set a floor or wing on your tables/i)).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/components/owner/__tests__/serviceAreasCard.test.jsx`
Expected: FAIL — `Cannot find module '../ServiceAreasCard.jsx'`

- [ ] **Step 3: Write minimal implementation**

Create `client/src/components/owner/ServiceAreasCard.jsx`:

```jsx
import { useState, useEffect, useMemo } from 'react';
import axios from '../../api/axiosInstance.js';
import Card from '../ui/Card.jsx';
import Button from '../ui/Button.jsx';
import { printerRoles } from '../../utils/printerKeys.js';

/**
 * Which printer each hall or counter uses for its bills, and for the kitchen lines
 * no station claimed.
 *
 * Area names are NEVER typed here. They must match `Table.floorOrWing` exactly or
 * they route nothing, so the list is derived from the tables themselves. An area
 * still named in settings but no longer on any table is merged in, so deleting a
 * table cannot silently strand its configuration.
 */
export default function ServiceAreasCard({ restaurant, onSaved }) {
  const [tables, setTables] = useState([]);
  const [draft, setDraft] = useState({});
  const [saving, setSaving] = useState(false);

  const stations = restaurant?.settings?.kitchen?.stations || [];
  const roles = useMemo(() => printerRoles(stations), [stations]);

  useEffect(() => {
    const rid = restaurant?._id;
    if (!rid) return;
    axios.get(`/restaurants/${rid}/orders/tables-with-status`)
      .then(({ data }) => setTables(Array.isArray(data) ? data : (data?.tables || [])))
      .catch(() => setTables([]));
  }, [restaurant?._id]);

  useEffect(() => {
    const saved = restaurant?.settings?.serviceAreas || [];
    setDraft(Object.fromEntries(saved.map((a) => [a.name, {
      billPrinterKey: a.billPrinterKey || '',
      kotFallbackKey: a.kotFallbackKey || '',
    }])));
  }, [restaurant]);

  const areaNames = useMemo(() => {
    const fromTables = tables.map((t) => t.floorOrWing).filter(Boolean);
    const fromSettings = (restaurant?.settings?.serviceAreas || []).map((a) => a.name);
    return [...new Set([...fromTables, ...fromSettings])];
  }, [tables, restaurant]);

  const setKey = (area, field, value) => {
    setDraft((prev) => ({ ...prev, [area]: { ...(prev[area] || {}), [field]: value } }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const serviceAreas = areaNames.map((name) => {
        const row = draft[name] || {};
        const out = { name };
        if (row.billPrinterKey) out.billPrinterKey = row.billPrinterKey;
        if (row.kotFallbackKey) out.kotFallbackKey = row.kotFallbackKey;
        return out;
      });
      await axios.patch('/restaurants/me', { settings: { serviceAreas } });
      onSaved?.();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <h3 className="text-base font-semibold text-gray-900">Service areas</h3>
      <p className="mt-1 mb-4 text-sm text-gray-600">
        Bills print at the area the order came from. Kitchen lines no station claimed
        print there too.
      </p>

      {areaNames.length === 0 ? (
        <p className="text-sm text-gray-500">
          Set a floor or wing on your tables to define service areas.
        </p>
      ) : (
        <>
          <div className="space-y-4">
            {areaNames.map((name) => (
              <div key={name} className="rounded-lg border border-gray-200 p-3">
                <p className="mb-2 font-medium text-gray-900">{name}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {[
                    { field: 'billPrinterKey', label: `Bill printer for ${name}` },
                    { field: 'kotFallbackKey', label: `KOT printer for ${name}` },
                  ].map(({ field, label }) => (
                    <div key={field}>
                      <label
                        htmlFor={`${field}-${name}`}
                        className="mb-1 block text-sm font-medium text-gray-700"
                      >
                        {label}
                      </label>
                      <select
                        id={`${field}-${name}`}
                        className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
                        value={draft[name]?.[field] || ''}
                        onChange={(e) => setKey(name, field, e.target.value)}
                      >
                        <option value="">Use the default</option>
                        {roles.map((r) => (
                          <option key={r.key} value={r.key}>{r.label}</option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div className="mt-4 flex justify-end">
            <Button onClick={handleSave} disabled={saving}>
              {saving ? 'Saving...' : 'Save service areas'}
            </Button>
          </div>
        </>
      )}
    </Card>
  );
}
```

> **Label association matters here.** The `htmlFor` / `id` pair is what makes
> `getByLabelText` find these selects. The menu drawer's Station field had a bare
> `<label>` beside its `<select>`, so a test querying it by label passed whether the
> field existed or not.

Then register it in `client/src/pages/owner/settings/settingsCategories.jsx`, beside the
existing `kot-routing` entry:

```jsx
      {
        id: 'service-areas',
        label: 'Service areas',
        // Per-store opt-in. An outlet with one counter has nothing to route.
        gate: (r) => r?.flags?.areaPrinterRouting === true,
        render: ({ restaurant, refetch, notify }) => (
          <ServiceAreasCard
            restaurant={restaurant}
            onSaved={() => { refetch(); notify('success', 'Service areas saved'); }}
          />
        ),
      },
```

with the matching import at the top of that file.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/components/owner/__tests__/serviceAreasCard.test.jsx`
Expected: PASS, 5 tests

Then confirm the settings page still renders:

Run: `cd client && npx vitest run src/pages/owner/settings`
Expected: PASS, all

- [ ] **Step 5: Commit**

```bash
git add client/src/components/owner/ServiceAreasCard.jsx client/src/components/owner/__tests__/serviceAreasCard.test.jsx client/src/pages/owner/settings/settingsCategories.jsx
git commit -m "feat(printing): a settings card for service areas and their printers"
```

---

### Task 8: Send the device id on every punch

**Files:**
- Modify: `client/src/api/orders.js:30`
- Modify: `client/src/pages/owner/QsrPosPage.jsx:476`
- Modify: `client/src/pages/owner/TakeOrderPage.jsx:207`
- Modify: `client/src/pages/owner/spotmap/ItemGridCart.jsx:77`
- Modify: `client/src/pages/owner/spotmap/OrderScreen.jsx:940`
- Modify: `client/src/pages/owner/spotmap/SpotMapPage.jsx:522` (the add-round path)
- Test: `client/src/api/__tests__/punchCarriesDevice.test.js`

**Interfaces:**
- Consumes: the top-level `deviceId` read by both punch controllers in Task 3.
- Produces: nothing downstream.

**Nothing changes in `offlineDeviceLabel.js`.** `ensureDeviceLabel()` already registers
every device on load, and the client never needs to know its own area — the server looks
it up at punch. All this task does is make sure the id travels.

- [ ] **Step 1: Write the failing test**

Create `client/src/api/__tests__/punchCarriesDevice.test.js`:

```javascript
// A counter sale carries no table. The device id is the only thing that tells the
// server whether it was rung at the Main counter or the Toy shop, so it has to
// travel on every punch — not just the ones that were queued offline.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const post = vi.fn(() => Promise.resolve({ data: { _id: 'o1' } }));
vi.mock('../axiosInstance.js', () => ({ default: { post: (...a) => post(...a), get: vi.fn(), patch: vi.fn() } }));
vi.mock('../../services/offlineDevice.js', () => ({ getDeviceId: () => 'device-abc' }));

import { createManualOrder } from '../orders.js';

beforeEach(() => post.mockClear());

describe('a punch identifies the device that rang it', () => {
  it('sends a top-level deviceId', async () => {
    await createManualOrder('r1', { orderType: 'counter', items: [] });
    const [, body] = post.mock.calls[0];
    expect(body.deviceId).toBe('device-abc');
  });

  it('does not put it in the _offline envelope', () => {
    // `_offline` means "this was replayed". Overloading it would make it mean two
    // things, and the replay path already reads it.
    const [, body] = post.mock.calls[0] || [null, {}];
    expect(body._offline).toBeUndefined();
  });
});
```

> If `client/src/api/orders.js` does not export a function named `createManualOrder`,
> open the file and use whatever it does export for the manual punch, adjusting the
> import and call above. The assertions stay the same.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/api/__tests__/punchCarriesDevice.test.js`
Expected: FAIL — `body.deviceId` is `undefined`.

- [ ] **Step 3: Write minimal implementation**

In each of the six files above, import the device id:

```javascript
import { getDeviceId } from '../../services/offlineDevice.js';   // adjust depth per file
```

and add one line to the object being POSTed to `/orders/manual`:

```javascript
  // Which till rang this. Counter orders share one table, so the device is the
  // only thing that can tell the Main counter from the Toy shop when the bill
  // needs to print at the right one.
  deviceId: getDeviceId(),
```

Add it as a **top-level** key on the request body — not inside `_offline`, which already
means "this was replayed" and is read by the replay path.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/api/__tests__/punchCarriesDevice.test.js`
Expected: PASS, 2 tests

Then confirm no POS screen regressed:

Run: `cd client && npx vitest run src/pages/owner src/api src/services`
Expected: PASS, all

- [ ] **Step 5: Commit**

```bash
git add client/src/api client/src/pages/owner/QsrPosPage.jsx client/src/pages/owner/TakeOrderPage.jsx client/src/pages/owner/spotmap
git commit -m "feat(printing): every punch reports which till rang it"
```

---

### Task 9: POS devices settings card

**Files:**
- Create: `client/src/components/owner/PosDevicesCard.jsx`
- Create: `client/src/components/owner/__tests__/posDevicesCard.test.jsx`
- Modify: `client/src/pages/owner/settings/settingsCategories.jsx` (beside the `service-areas` entry from Task 7)

**Interfaces:**
- Consumes: `GET /restaurants/me/pos-devices` and `PATCH /restaurants/me/pos-devices/:deviceId` from Task 4, and `settings.serviceAreas[]` from Task 2.
- Produces: nothing downstream.

- [ ] **Step 1: Write the failing test**

Create `client/src/components/owner/__tests__/posDevicesCard.test.jsx`:

```jsx
// The owner maps each till to the counter it stands on. Without it, a counter
// sale has no area and bills fall back to the single global printer.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const patch = vi.fn(() => Promise.resolve({ data: { devices: [] } }));
const DEVICES = [
  { deviceId: 'pc-1', label: 'A', areaName: 'Main counter' },
  { deviceId: 'pc-2', label: 'B' },
];
vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    patch: (...a) => patch(...a),
    get: () => Promise.resolve({ data: { devices: DEVICES } }),
    post: () => Promise.resolve({ data: {} }),
  },
}));

import PosDevicesCard from '../PosDevicesCard.jsx';

const restaurant = {
  _id: 'r1',
  settings: { serviceAreas: [{ name: 'Main counter' }, { name: 'Toy shop' }] },
};

const show = () => render(<PosDevicesCard restaurant={restaurant} onSaved={vi.fn()} />);

beforeEach(() => patch.mockClear());

describe('PosDevicesCard', () => {
  it('lists every registered till by its label', async () => {
    show();
    expect(await screen.findByText(/Till A/)).toBeTruthy();
    expect(screen.getByText(/Till B/)).toBeTruthy();
  });

  it('preselects the area a till already has', async () => {
    show();
    const select = await screen.findByLabelText('Service area for Till A');
    expect(select.value).toBe('Main counter');
  });

  it('a till with no area shows as unassigned', async () => {
    show();
    const select = await screen.findByLabelText('Service area for Till B');
    expect(select.value).toBe('');
  });

  it('saves the area as soon as it is chosen', async () => {
    const user = userEvent.setup();
    show();
    const select = await screen.findByLabelText('Service area for Till B');
    await user.selectOptions(select, 'Toy shop');
    await waitFor(() => expect(patch).toHaveBeenCalled());
    const [url, body] = patch.mock.calls.at(-1);
    expect(url).toContain('/restaurants/me/pos-devices/pc-2');
    expect(body.areaName).toBe('Toy shop');
  });

  it('offers only areas the outlet has defined', async () => {
    show();
    const select = await screen.findByLabelText('Service area for Till A');
    const options = [...select.querySelectorAll('option')].map((o) => o.value);
    expect(options).toEqual(['', 'Main counter', 'Toy shop']);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/components/owner/__tests__/posDevicesCard.test.jsx`
Expected: FAIL with `Cannot find module '../PosDevicesCard.jsx'`

- [ ] **Step 3: Write minimal implementation**

Create `client/src/components/owner/PosDevicesCard.jsx`:

```jsx
import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';
import Card from '../ui/Card.jsx';

/**
 * Which counter each till stands on.
 *
 * Counter orders all share one table, so the till that rang a sale is the only
 * thing that can tell the Main counter from the Toy shop — and that decides where
 * the bill prints. Set here rather than on the device itself: an owner wiring up
 * printers should not have to walk to every till.
 */
export default function PosDevicesCard({ restaurant, onSaved }) {
  const [devices, setDevices] = useState([]);
  const [savingId, setSavingId] = useState(null);
  const areas = restaurant?.settings?.serviceAreas || [];

  useEffect(() => {
    axios.get('/restaurants/me/pos-devices')
      .then(({ data }) => setDevices(data?.devices || []))
      .catch(() => setDevices([]));
  }, []);

  const assign = async (deviceId, areaName) => {
    setSavingId(deviceId);
    setDevices((prev) => prev.map((d) => (d.deviceId === deviceId ? { ...d, areaName } : d)));
    try {
      await axios.patch(`/restaurants/me/pos-devices/${deviceId}`, { areaName });
      onSaved?.();
    } finally {
      setSavingId(null);
    }
  };

  return (
    <Card>
      <h3 className="text-base font-semibold text-gray-900">Tills</h3>
      <p className="mt-1 mb-4 text-sm text-gray-600">
        Which counter each till stands on. This is what decides where a walk-in
        sale&apos;s bill prints.
      </p>

      {devices.length === 0 ? (
        <p className="text-sm text-gray-500">
          No till has connected yet. Open the POS on each machine once and it will
          appear here.
        </p>
      ) : (
        <ul className="space-y-3">
          {devices.map((d) => (
            <li key={d.deviceId} className="flex flex-wrap items-center justify-between gap-3">
              <label
                htmlFor={`area-${d.deviceId}`}
                className="text-sm font-medium text-gray-900"
              >
                Service area for Till {d.label}
              </label>
              <select
                id={`area-${d.deviceId}`}
                className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
                value={d.areaName || ''}
                disabled={savingId === d.deviceId}
                onChange={(e) => assign(d.deviceId, e.target.value)}
              >
                <option value="">Not assigned</option>
                {areas.map((a) => (
                  <option key={a.name} value={a.name}>{a.name}</option>
                ))}
              </select>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
```

Register it in `settingsCategories.jsx` beside the `service-areas` entry, behind the same
gate:

```jsx
      {
        id: 'pos-devices',
        label: 'Tills',
        gate: (r) => r?.flags?.areaPrinterRouting === true,
        render: ({ restaurant, refetch, notify }) => (
          <PosDevicesCard
            restaurant={restaurant}
            onSaved={() => { refetch(); notify('success', 'Till updated'); }}
          />
        ),
      },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/components/owner/__tests__/posDevicesCard.test.jsx`
Expected: PASS, 5 tests

Then confirm the settings page still renders:

Run: `cd client && npx vitest run src/pages/owner/settings src/components/owner`
Expected: PASS, all

- [ ] **Step 5: Commit**

```bash
git add client/src/components/owner/PosDevicesCard.jsx client/src/components/owner/__tests__/posDevicesCard.test.jsx client/src/pages/owner/settings/settingsCategories.jsx
git commit -m "feat(printing): map each till to the counter it stands on"
```

---

## Final verification

- [ ] Full server regression across everything touched:

```bash
cd server && node --test --test-concurrency=2 \
  src/utils/areaPrinters.test.js src/utils/kotRouting.test.js src/utils/stationFilter.test.js \
  src/controllers/serviceAreaSettings.test.js src/controllers/serviceAreaSnapshot.test.js \
  src/controllers/posDevices.test.js src/controllers/stationCategorySnapshot.test.js \
  src/controllers/stationMembershipSettings.test.js src/controllers/zonePriceOrder.test.js \
  src/services/areaPrinting.integration.test.js src/services/kot.service.test.js \
  src/services/kotRouting.integration.test.js src/services/printer.service.test.js
```

- [ ] Full client regression:

```bash
cd client && npx vitest run src/components/owner src/pages/owner src/api src/services
```

- [ ] Confirm the flag is off everywhere:

```bash
cd server && node src/scripts/set-store-flag.js areaPrinterRouting
```

Do **not** turn it on for Kathiyawadi as part of this plan. Rollout is §10 of the spec and
depends on the kitchen first being defined as a station — without that, unclaimed food
prints at a hall counter and never reaches the cooks.
