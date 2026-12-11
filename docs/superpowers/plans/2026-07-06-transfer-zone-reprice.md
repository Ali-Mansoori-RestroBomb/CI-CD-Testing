# Transfer Zone Re-pricing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a running dine-in order is transferred between spots of different zones (AC ↔ non-AC), re-price zone-priced items to the destination zone (server-authoritative), recompute totals, audit the change, and show the operator a confirm-first preview of the total delta.

**Architecture:** A pure `zoneReprice.service.js` computes re-priced lines for a target zone, mirroring the pricing logic in `order.controller.js` `createManualOrder`. Both a read-only **preview** endpoint and the **transfer-session commit** call it, so preview and commit never diverge. The client previews on target selection and shows a delta banner.

**Tech Stack:** Node/Express (ESM), Mongoose, `node --test` + `mongodb-memory-server` (set `MONGOMS_ARCH=arm64` on this Mac). Client: React/Vite.

## Global Constraints

- **Server-authoritative pricing.** The client never supplies prices; all re-pricing is computed on the server from the menu. (spec §Locked decisions 3)
- **Only dine-in spot→spot transfers re-price.** Counter/takeaway/delivery have no zone. (spec §Non-goals)
- **Re-pricing runs only when `sourceTable.isAc !== targetTable.isAc`.** Same-zone transfer is byte-for-byte unchanged from today.
- **Preserve modifier adjustments.** A stored `order.item.price` = zone/variant base price **+** sum of `selectedModifiers[].priceAdjust`. Re-pricing replaces the base and re-adds the existing modifier total.
- **Legacy zone item** = `menuItem.zonePricingMode == null` AND `priceVariants` contains a `key` of `'ac'` or `'non_ac'`. Only re-price a legacy line whose current `variantKey ∈ {'ac','non_ac'}` (skips size-only and combined size+zone — documented v1 limitation).
- **Modern zone item** = `menuItem.zonePricingMode != null`; use `resolveZonePrice(variantRow || menuItem, { zone, mode, globalZoneCfg })`.
- **Flat item** (no zone data) = unchanged.
- **Best-effort audit + emit** — a failure there never blocks or reverses the transfer.
- Transfer permission gate is the existing `requireTableMapOrBilling` + `requireActivePlan` (route `.../transfer-session`). The preview endpoint uses the **same** gate.
- Order totals recompute via `computeSessionBill(sessionProxy, [order.toObject()], gstRate)` where `sessionProxy = order.manualDiscount ? { manualDiscount: order.manualDiscount } : {}` and `gstRate = restaurant.settings.gstRatePercent` — identical to `voidOrderItem`.

---

### Task 1: `zoneReprice.service.js` — pure re-pricing function

**Files:**
- Create: `server/src/services/zoneReprice.service.js`
- Test: `server/src/services/zoneReprice.service.test.js`

**Interfaces:**
- Consumes: `resolveZonePrice` from `../utils/zonePrice.js`; `isItemVoided` from `./sessionBill.service.js`.
- Produces: `repriceOrderLinesForZone(order, targetZone, menuMap, restaurant) -> { changed: boolean, changedLines: Array<{ name: string, from: number, to: number }> }`. Mutates `order.items[].price` (and `variantKey`/`variantLabel` for legacy). `targetZone` is `'ac'` or `null`. `menuMap` is `Map<menuItemIdString, MenuItemLean>`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/zoneReprice.service.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { repriceOrderLinesForZone } from './zoneReprice.service.js';

const restaurant = { settings: { zonePricing: { ac: { type: 'percent', value: 20 } } } };

// Legacy zone item: priceVariants keyed ac/non_ac, no zonePricingMode.
const legacy = { _id: 'm1', name: 'Americano', zonePricingMode: null,
  priceVariants: [{ key: 'non_ac', label: 'Non-AC', price: 120 }, { key: 'ac', label: 'AC', price: 140 }] };
// Modern markup item (inherit): base price 100, +20% in AC via global zonePricing.
const modern = { _id: 'm2', name: 'Latte', price: 100, zonePricingMode: 'inherit', priceVariants: [] };
// Flat item: no zone data.
const flat = { _id: 'm3', name: 'Water', price: 20, zonePricingMode: null, priceVariants: [] };
const menuMap = new Map([['m1', legacy], ['m2', modern], ['m3', flat]]);

describe('repriceOrderLinesForZone', () => {
  test('legacy non_ac → ac switches variant + price', () => {
    const order = { items: [{ menuItemId: 'm1', name: 'Americano', price: 120, quantity: 1, variantKey: 'non_ac', variantLabel: 'Non-AC' }] };
    const r = repriceOrderLinesForZone(order, 'ac', menuMap, restaurant);
    assert.equal(r.changed, true);
    assert.equal(order.items[0].price, 140);
    assert.equal(order.items[0].variantKey, 'ac');
    assert.equal(order.items[0].variantLabel, 'AC');
    assert.deepEqual(r.changedLines, [{ name: 'Americano', from: 120, to: 140 }]);
  });

  test('legacy ac → non_ac reverses', () => {
    const order = { items: [{ menuItemId: 'm1', name: 'Americano', price: 140, quantity: 1, variantKey: 'ac', variantLabel: 'AC' }] };
    const r = repriceOrderLinesForZone(order, null, menuMap, restaurant);
    assert.equal(order.items[0].price, 120);
    assert.equal(order.items[0].variantKey, 'non_ac');
    assert.equal(r.changed, true);
  });

  test('legacy preserves modifier total on top of the zone base', () => {
    // price 130 = non_ac base 120 + 10 modifier; AC base 140 + 10 = 150
    const order = { items: [{ menuItemId: 'm1', name: 'Americano', price: 130, quantity: 1, variantKey: 'non_ac',
      selectedModifiers: [{ priceAdjust: 10 }] }] };
    repriceOrderLinesForZone(order, 'ac', menuMap, restaurant);
    assert.equal(order.items[0].price, 150);
  });

  test('modern markup recomputes for AC', () => {
    const order = { items: [{ menuItemId: 'm2', name: 'Latte', price: 100, quantity: 1 }] };
    const r = repriceOrderLinesForZone(order, 'ac', menuMap, restaurant);
    assert.equal(order.items[0].price, 120); // 100 * 1.20
    assert.equal(r.changed, true);
  });

  test('modern AC → base removes markup', () => {
    const order = { items: [{ menuItemId: 'm2', name: 'Latte', price: 120, quantity: 1 }] };
    repriceOrderLinesForZone(order, null, menuMap, restaurant);
    assert.equal(order.items[0].price, 100);
  });

  test('flat item unchanged', () => {
    const order = { items: [{ menuItemId: 'm3', name: 'Water', price: 20, quantity: 1 }] };
    const r = repriceOrderLinesForZone(order, 'ac', menuMap, restaurant);
    assert.equal(r.changed, false);
    assert.equal(order.items[0].price, 20);
    assert.deepEqual(r.changedLines, []);
  });

  test('voided line is skipped', () => {
    const order = { items: [{ menuItemId: 'm1', name: 'Americano', price: 120, quantity: 1, variantKey: 'non_ac',
      billAdjustment: { voided: true } }] };
    const r = repriceOrderLinesForZone(order, 'ac', menuMap, restaurant);
    assert.equal(r.changed, false);
    assert.equal(order.items[0].price, 120);
  });

  test('unresolvable menuItem left unchanged (no crash)', () => {
    const order = { items: [{ menuItemId: 'gone', name: 'Ghost', price: 99, quantity: 1, variantKey: 'non_ac' }] };
    const r = repriceOrderLinesForZone(order, 'ac', menuMap, restaurant);
    assert.equal(r.changed, false);
    assert.equal(order.items[0].price, 99);
  });

  test('legacy line without a zone variantKey is skipped (size-only / combined)', () => {
    const order = { items: [{ menuItemId: 'm1', name: 'Americano', price: 120, quantity: 1, variantKey: 'large' }] };
    const r = repriceOrderLinesForZone(order, 'ac', menuMap, restaurant);
    assert.equal(r.changed, false);
    assert.equal(order.items[0].price, 120);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/zoneReprice.service.test.js`
Expected: FAIL — `Cannot find module './zoneReprice.service.js'`.

- [ ] **Step 3: Write the implementation**

```js
// server/src/services/zoneReprice.service.js
import { resolveZonePrice } from '../utils/zonePrice.js';
import { isItemVoided } from './sessionBill.service.js';

/**
 * Re-price an order's lines for a target dine-in zone. Mutates line prices in place.
 * Mirrors the pricing paths in order.controller.js createManualOrder so transfer
 * pricing == creation pricing.
 *
 * @param {object} order  order doc/clone with `.items`
 * @param {'ac'|null} targetZone  destination zone (from targetTable.isAc)
 * @param {Map<string,object>} menuMap  menuItemId string -> MenuItem lean doc
 * @param {object} restaurant  needs settings.zonePricing for modern markup
 * @returns {{ changed: boolean, changedLines: Array<{name:string,from:number,to:number}> }}
 */
export function repriceOrderLinesForZone(order, targetZone, menuMap, restaurant) {
  const globalZoneCfg = restaurant?.settings?.zonePricing;
  const changedLines = [];

  for (const line of order.items || []) {
    if (isItemVoided(line)) continue;
    const menuItem = menuMap.get(line.menuItemId?.toString());
    if (!menuItem) continue; // unresolvable — leave unchanged

    const modifierTotal = (line.selectedModifiers || []).reduce((s, m) => s + (Number(m.priceAdjust) || 0), 0);
    const oldPrice = Number(line.price) || 0;

    const isLegacyZoneItem = menuItem.zonePricingMode == null
      && (menuItem.priceVariants || []).some((v) => v.key === 'ac' || v.key === 'non_ac');

    let newBase = null;
    if (isLegacyZoneItem) {
      // Only re-price a line currently sitting on a zone variant (skip size-only / combined).
      if (line.variantKey === 'ac' || line.variantKey === 'non_ac') {
        const targetKey = targetZone === 'ac' ? 'ac' : 'non_ac';
        const targetVariant = (menuItem.priceVariants || []).find((v) => v.key === targetKey);
        if (targetVariant) {
          newBase = Number(targetVariant.price) || 0;
          line.variantKey = targetVariant.key;
          if (targetVariant.label != null) line.variantLabel = String(targetVariant.label);
        }
      }
    } else if (menuItem.zonePricingMode != null) {
      const variantRow = line.variantKey
        ? (menuItem.priceVariants || []).find((v) => v.key === String(line.variantKey))
        : null;
      newBase = resolveZonePrice(variantRow || menuItem, {
        zone: targetZone,
        mode: menuItem.zonePricingMode,
        globalZoneCfg,
      });
    }
    // Flat item (newBase stays null) → unchanged.
    if (newBase == null) continue;

    const newPrice = Number(newBase) + modifierTotal;
    if (newPrice !== oldPrice) {
      line.price = newPrice;
      changedLines.push({ name: line.name || 'Item', from: oldPrice, to: newPrice });
    }
  }

  return { changed: changedLines.length > 0, changedLines };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/zoneReprice.service.test.js`
Expected: PASS (10 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/zoneReprice.service.js server/src/services/zoneReprice.service.test.js
git commit -m "feat(transfer): zoneReprice service — re-price order lines for a target zone"
```

---

### Task 2: `OrderAudit` enum + `transferSession` re-price on commit

**Files:**
- Modify: `server/src/models/OrderAudit.js:11` (add `'transfer'` to the action enum)
- Modify: `server/src/controllers/table.controller.js` (`transferSession`, insert re-price block after the `Order.updateMany` move and before the socket emit)
- Test: `server/src/controllers/transferReprice.test.js`

**Interfaces:**
- Consumes: `repriceOrderLinesForZone` (Task 1); `computeSessionBill` from `../services/sessionBill.service.js`; `recordOrderAudit` from `../services/orderAudit.service.js`; models `Order`, `MenuItem`, `Restaurant`.
- Produces: `transferSession` response gains `repriced: <number>` (count of orders whose price changed). Writes one `OrderAudit(action:'transfer')` per re-priced order.

**Note on imports:** Check the top of `table.controller.js` for existing imports of `Order`, `MenuItem`, `Restaurant`, `computeSessionBill`, `recordOrderAudit`. Add only the ones not already imported. (`Order` and `Restaurant` are almost certainly already imported; `MenuItem`, `computeSessionBill`, `recordOrderAudit`, and `repriceOrderLinesForZone` likely need adding.)

- [ ] **Step 1: Add `'transfer'` to the OrderAudit enum**

In `server/src/models/OrderAudit.js`, change:
```js
    enum: ['reconcile', 'settle', 'void_item', 'cancel', 'assign_rider', 'status_change'],
```
to:
```js
    enum: ['reconcile', 'settle', 'void_item', 'cancel', 'assign_rider', 'status_change', 'transfer'],
```

- [ ] **Step 2: Write the failing test**

```js
// server/src/controllers/transferReprice.test.js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// Minimal mock res that captures status + json.
function mockRes() {
  return { statusCode: 200, body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; } };
}

describe('transferSession zone re-pricing', () => {
  let mongod, Restaurant, MenuItem, Order, Table, TableSession, OrderAudit, ctrl;
  let restaurant, americano, acTable, nonAcTable, session;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    OrderAudit = (await import('../models/OrderAudit.js')).default;
    ctrl = await import('./table.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant, MenuItem, Order, Table, TableSession, OrderAudit].map((M) => M.deleteMany({})));
    restaurant = await Restaurant.create({
      name: 'Zone Cafe', slug: 'zone-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true }, settings: { gstRatePercent: 0 },
    });
    americano = await MenuItem.create({ restaurantId: restaurant._id, name: 'Americano', price: 120, category: 'Bev',
      isAvailable: true, priceVariants: [{ key: 'non_ac', label: 'Non-AC', price: 120 }, { key: 'ac', label: 'AC', price: 140 }] });
    nonAcTable = await Table.create({ restaurantId: restaurant._id, tableNumber: 1, isAc: false, isActive: true, qrToken: 't1-' + Date.now() });
    acTable = await Table.create({ restaurantId: restaurant._id, tableNumber: 2, isAc: true, isActive: true, qrToken: 't2-' + Date.now() });
    session = await TableSession.create({ restaurantId: restaurant._id, tableId: nonAcTable._id, endedAt: null });
    await Order.create({ restaurantId: restaurant._id, sessionId: session._id, tableId: nonAcTable._id, tableNumber: 1,
      orderNumber: 'ORD-0001', status: 'received', subtotal: 120, total: 120,
      items: [{ menuItemId: americano._id, name: 'Americano', price: 120, quantity: 1, variantKey: 'non_ac', variantLabel: 'Non-AC' }] });
  });

  function req(sourceId, targetId) {
    return { params: { restaurantId: String(restaurant._id), tableId: String(sourceId) },
      body: { targetTableId: String(targetId) },
      user: { id: new mongoose.Types.ObjectId(), email: 'o@x.c', role: 'owner', restaurantId: String(restaurant._id) },
      app: { get: () => null } };
  }

  test('non-AC → AC re-prices the moved order and writes a transfer audit', async () => {
    const res = mockRes();
    await ctrl.transferSession(req(nonAcTable._id, acTable._id), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.repriced, 1);
    const order = await Order.findOne({ sessionId: session._id });
    assert.equal(order.items[0].price, 140);
    assert.equal(order.items[0].variantKey, 'ac');
    assert.equal(order.total, 140);
    const audits = await OrderAudit.find({ orderId: order._id, action: 'transfer' });
    assert.equal(audits.length, 1);
    assert.equal(audits[0].changes.find((c) => c.field === 'total').to, 140);
  });

  test('same-zone transfer leaves prices and writes no transfer audit', async () => {
    const otherNonAc = await Table.create({ restaurantId: restaurant._id, tableNumber: 3, isAc: false, isActive: true, qrToken: 't3-' + Date.now() });
    const res = mockRes();
    await ctrl.transferSession(req(nonAcTable._id, otherNonAc._id), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.repriced || 0, 0);
    const order = await Order.findOne({ sessionId: session._id });
    assert.equal(order.items[0].price, 120);
    assert.equal(await OrderAudit.countDocuments({ action: 'transfer' }), 0);
  });

  test('occupied target still returns 409 (regression)', async () => {
    await TableSession.create({ restaurantId: restaurant._id, tableId: acTable._id, endedAt: null });
    const res = mockRes();
    await ctrl.transferSession(req(nonAcTable._id, acTable._id), res, (e) => { throw e; });
    assert.equal(res.statusCode, 409);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/transferReprice.test.js`
Expected: FAIL — `res.body.repriced` is `undefined` (re-price block not yet added).

- [ ] **Step 4: Add the re-price block to `transferSession`**

In `server/src/controllers/table.controller.js`, add any missing imports at the top:
```js
import MenuItem from '../models/MenuItem.js';
import { computeSessionBill } from '../services/sessionBill.service.js';
import { recordOrderAudit } from '../services/orderAudit.service.js';
import { repriceOrderLinesForZone } from '../services/zoneReprice.service.js';
```
(Skip any that already exist — check the existing import block first.)

Then, in `transferSession`, immediately **after** the existing `Order.updateMany(...)` that moves orders and **before** `const io = req.app?.get?.('io');`, insert:

```js
    // Zone re-pricing: only when destination zone differs from source.
    let repriced = 0;
    if (sourceTable.isAc !== targetTable.isAc) {
      const targetZone = targetTable.isAc === true ? 'ac' : null;
      const movedOrders = await Order.find({ restaurantId, sessionId: session._id, status: { $ne: 'cancelled' } });
      const menuItemIds = [...new Set(
        movedOrders.flatMap((o) => (o.items || []).map((i) => i.menuItemId?.toString()).filter(Boolean)),
      )];
      const menuItems = await MenuItem.find({ _id: { $in: menuItemIds }, restaurantId }).lean();
      const menuMap = new Map(menuItems.map((m) => [m._id.toString(), m]));
      const restaurantDoc = await Restaurant.findById(restaurantId).select('settings').lean();
      const gstRate = restaurantDoc?.settings?.gstRatePercent;

      for (const order of movedOrders) {
        const oldTotal = order.total;
        const { changed } = repriceOrderLinesForZone(order, targetZone, menuMap, restaurantDoc);
        if (!changed) continue;
        const proxy = order.manualDiscount ? { manualDiscount: order.manualDiscount } : {};
        const bill = computeSessionBill(proxy, [order.toObject()], gstRate);
        order.subtotal = bill.rawSubtotal;
        order.total = bill.grandTotal;
        order.markModified('items');
        await order.save();
        repriced += 1;
        await recordOrderAudit({
          req, order, action: 'transfer',
          changes: [
            { field: 'zone', from: sourceTable.isAc ? 'AC' : 'Non-AC', to: targetTable.isAc ? 'AC' : 'Non-AC' },
            { field: 'total', from: oldTotal, to: order.total },
          ],
          note: `Transfer ${sourceTable.tableNumber} → ${targetTable.tableNumber}`,
        });
      }
    }
```

And change the final response to include the count:
```js
    return res.json({
      ok: true,
      session: { ...session, tableId: targetTable._id },
      movedOrders: updateResult.modifiedCount,
      repriced,
    });
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/transferReprice.test.js`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add server/src/models/OrderAudit.js server/src/controllers/table.controller.js server/src/controllers/transferReprice.test.js
git commit -m "feat(transfer): re-price moved orders on cross-zone transfer + transfer audit"
```

---

### Task 3: Transfer preview endpoint (read-only)

**Files:**
- Modify: `server/src/controllers/table.controller.js` (add `transferPreview` export)
- Modify: `server/src/routes/table.routes.js` (add the preview route, same gate as transfer-session)
- Test: `server/src/controllers/transferPreview.test.js`

**Interfaces:**
- Consumes: same helpers as Task 2 + `Table`, `TableSession`.
- Produces: `POST /restaurants/:restaurantId/tables/:tableId/transfer-preview` → `{ zoneChanged: boolean, targetZone: 'AC'|'Non-AC', oldTotal: number, newTotal: number, changedLines: Array<{name,from,to}> }`. Persists nothing.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/transferPreview.test.js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

function mockRes() {
  return { statusCode: 200, body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; } };
}

describe('transferPreview', () => {
  let mongod, Restaurant, MenuItem, Order, Table, TableSession, ctrl;
  let restaurant, americano, nonAcTable, acTable, session;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    ctrl = await import('./table.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant, MenuItem, Order, Table, TableSession].map((M) => M.deleteMany({})));
    restaurant = await Restaurant.create({
      name: 'Prev Cafe', slug: 'prev-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true }, settings: { gstRatePercent: 0 },
    });
    americano = await MenuItem.create({ restaurantId: restaurant._id, name: 'Americano', price: 120, category: 'Bev',
      isAvailable: true, priceVariants: [{ key: 'non_ac', label: 'Non-AC', price: 120 }, { key: 'ac', label: 'AC', price: 140 }] });
    nonAcTable = await Table.create({ restaurantId: restaurant._id, tableNumber: 1, isAc: false, isActive: true, qrToken: 'p1-' + Date.now() });
    acTable = await Table.create({ restaurantId: restaurant._id, tableNumber: 2, isAc: true, isActive: true, qrToken: 'p2-' + Date.now() });
    session = await TableSession.create({ restaurantId: restaurant._id, tableId: nonAcTable._id, endedAt: null });
    await Order.create({ restaurantId: restaurant._id, sessionId: session._id, tableId: nonAcTable._id, tableNumber: 1,
      orderNumber: 'ORD-0001', status: 'received', subtotal: 120, total: 120,
      items: [{ menuItemId: americano._id, name: 'Americano', price: 120, quantity: 1, variantKey: 'non_ac', variantLabel: 'Non-AC' }] });
  });

  function req(sourceId, targetId) {
    return { params: { restaurantId: String(restaurant._id), tableId: String(sourceId) },
      body: { targetTableId: String(targetId) },
      user: { id: new mongoose.Types.ObjectId(), email: 'o@x.c', role: 'owner', restaurantId: String(restaurant._id) } };
  }

  test('non-AC → AC preview reports the delta and does NOT persist', async () => {
    const res = mockRes();
    await ctrl.transferPreview(req(nonAcTable._id, acTable._id), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.zoneChanged, true);
    assert.equal(res.body.targetZone, 'AC');
    assert.equal(res.body.oldTotal, 120);
    assert.equal(res.body.newTotal, 140);
    assert.deepEqual(res.body.changedLines, [{ name: 'Americano', from: 120, to: 140 }]);
    // not persisted:
    const order = await Order.findOne({ sessionId: session._id });
    assert.equal(order.items[0].price, 120);
    assert.equal(order.total, 120);
  });

  test('same-zone preview reports zoneChanged:false', async () => {
    const otherNonAc = await Table.create({ restaurantId: restaurant._id, tableNumber: 3, isAc: false, isActive: true, qrToken: 'p3-' + Date.now() });
    const res = mockRes();
    await ctrl.transferPreview(req(nonAcTable._id, otherNonAc._id), res, (e) => { throw e; });
    assert.equal(res.body.zoneChanged, false);
    assert.equal(res.body.oldTotal, res.body.newTotal);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/transferPreview.test.js`
Expected: FAIL — `ctrl.transferPreview is not a function`.

- [ ] **Step 3: Add `transferPreview` to `table.controller.js`**

Add this export (near `transferSession`):

```js
export async function transferPreview(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { tableId } = req.params;
    const { targetTableId } = req.body || {};
    if (!targetTableId || !mongoose.Types.ObjectId.isValid(targetTableId)) {
      return res.status(400).json({ error: 'targetTableId is required' });
    }
    const [sourceTable, targetTable] = await Promise.all([
      Table.findOne({ _id: tableId, restaurantId }).lean(),
      Table.findOne({ _id: targetTableId, restaurantId }).lean(),
    ]);
    if (!sourceTable) return res.status(404).json({ error: 'Source table not found' });
    if (!targetTable) return res.status(404).json({ error: 'Target table not found' });
    const session = await TableSession.findOne({ restaurantId, tableId: sourceTable._id, endedAt: null }).lean();
    if (!session) return res.status(400).json({ error: 'No open order on this table' });

    const orders = await Order.find({ restaurantId, sessionId: session._id, status: { $ne: 'cancelled' } }).lean();
    const restaurantDoc = await Restaurant.findById(restaurantId).select('settings').lean();
    const gstRate = restaurantDoc?.settings?.gstRatePercent;
    const totalOf = (o) => computeSessionBill(o.manualDiscount ? { manualDiscount: o.manualDiscount } : {}, [o], gstRate).grandTotal;
    const oldTotal = orders.reduce((s, o) => s + totalOf(o), 0);

    if (sourceTable.isAc === targetTable.isAc) {
      return res.json({ zoneChanged: false, targetZone: targetTable.isAc ? 'AC' : 'Non-AC', oldTotal, newTotal: oldTotal, changedLines: [] });
    }

    const targetZone = targetTable.isAc === true ? 'ac' : null;
    const menuItemIds = [...new Set(orders.flatMap((o) => (o.items || []).map((i) => i.menuItemId?.toString()).filter(Boolean)))];
    const menuItems = await MenuItem.find({ _id: { $in: menuItemIds }, restaurantId }).lean();
    const menuMap = new Map(menuItems.map((m) => [m._id.toString(), m]));

    const changedLines = [];
    let newTotal = 0;
    for (const o of orders) {
      const clone = JSON.parse(JSON.stringify(o));
      const r = repriceOrderLinesForZone(clone, targetZone, menuMap, restaurantDoc);
      changedLines.push(...r.changedLines);
      newTotal += totalOf(clone);
    }
    return res.json({ zoneChanged: true, targetZone: targetTable.isAc ? 'AC' : 'Non-AC', oldTotal, newTotal, changedLines });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 4: Register the route**

In `server/src/routes/table.routes.js`, directly after the `transfer-session` route block, add:
```js
router.post(
  '/:restaurantId/tables/:tableId/transfer-preview',
  requireTableMapOrBilling,
  requireActivePlan,
  tableController.transferPreview
);
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/transferPreview.test.js`
Expected: PASS (2 tests). Also run `node --check src/routes/table.routes.js`.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/table.controller.js server/src/routes/table.routes.js server/src/controllers/transferPreview.test.js
git commit -m "feat(transfer): read-only transfer-preview endpoint (zone delta, no persist)"
```

---

### Task 4: Client — preview API + delta banner in the transfer picker

**Files:**
- Modify: `client/src/api/spotmap.js` (add `previewTableTransfer`)
- Modify: `client/src/pages/owner/spotmap/RunningOrderSheet.jsx` (fetch preview on target select; show delta banner)

**Interfaces:**
- Consumes: `POST .../transfer-preview` (Task 3).
- Produces: on target selection, a banner "Moving to {AC|Non-AC} — total ₹{oldTotal} → ₹{newTotal}" when `zoneChanged`. The existing confirm still calls `transferTableSession` (unchanged).

- [ ] **Step 1: Add the preview API helper**

In `client/src/api/spotmap.js`, add:
```js
/**
 * Preview a transfer's zone re-pricing without committing.
 * POST /restaurants/:restaurantId/tables/:tableId/transfer-preview
 * @returns {Promise<{ zoneChanged:boolean, targetZone:string, oldTotal:number, newTotal:number, changedLines:Array }>}
 */
export async function previewTableTransfer(restaurantId, sourceTableId, targetTableId) {
  const res = await axiosInstance.post(
    `/restaurants/${restaurantId}/tables/${sourceTableId}/transfer-preview`,
    { targetTableId }
  );
  return res.data;
}
```

- [ ] **Step 2: Wire the preview into `RunningOrderSheet.jsx`**

Add the import alongside the existing transfer import:
```js
import { transferTableSession, previewTableTransfer } from '../../../api/spotmap.js';
```
Add state near the other transfer state (around line 314-317):
```js
  const [transferPreview, setTransferPreview] = useState(null); // { zoneChanged, targetZone, oldTotal, newTotal }
```
Replace the target-select handler `onClick={() => setTransferTarget(t.tableId)}` (around line 586) with a version that also fetches the preview:
```js
                    onClick={async () => {
                      setTransferTarget(t.tableId);
                      setTransferPreview(null);
                      try {
                        const p = await previewTableTransfer(restaurantId, table.tableId, t.tableId);
                        setTransferPreview(p);
                      } catch { /* preview is best-effort; confirm still works */ }
                    }}
```
Directly above the transfer confirm button (around line 600, near `{transferError && ...}`), add the banner:
```jsx
              {transferPreview?.zoneChanged && (
                <p className="mt-2 text-xs font-semibold text-amber-700" role="status">
                  Moving to {transferPreview.targetZone} — total ₹{transferPreview.oldTotal} → ₹{transferPreview.newTotal}
                </p>
              )}
```
Also reset it when the picker toggles: in the existing `onClick={() => { setShowTransfer((v) => !v); setTransferError(''); setTransferTarget(''); }}` (around line 558) add `setTransferPreview(null);`.

- [ ] **Step 3: Verify the client file parses**

Run (from repo root):
```bash
node -e "const {transformSync}=require('esbuild');const fs=require('fs');for(const f of ['client/src/api/spotmap.js','client/src/pages/owner/spotmap/RunningOrderSheet.jsx']){transformSync(fs.readFileSync(f,'utf8'),{loader:'jsx'});console.log('ok',f);}"
```
Expected: `ok client/src/api/spotmap.js` and `ok client/src/pages/owner/spotmap/RunningOrderSheet.jsx` (no parse errors). *(This Mac cannot `vite build` due to a rollup arch issue — esbuild parse is the verification.)*

- [ ] **Step 4: Commit**

```bash
git add client/src/api/spotmap.js client/src/pages/owner/spotmap/RunningOrderSheet.jsx
git commit -m "feat(transfer): confirm-first zone re-price preview banner in transfer picker"
```

---

## Final verification

After all tasks:
```bash
cd server && MONGOMS_ARCH=arm64 node --test \
  src/services/zoneReprice.service.test.js \
  src/controllers/transferReprice.test.js \
  src/controllers/transferPreview.test.js
```
Expected: all pass.

Manual (dev): transfer a running order with a legacy zone item from a non-AC spot to an AC spot → the picker shows "Moving to AC — total ₹X → ₹Y"; confirm → the committed order re-prices and an `OrderAudit(action:'transfer')` row exists. Transfer a flat-item order → no banner, no price change.
