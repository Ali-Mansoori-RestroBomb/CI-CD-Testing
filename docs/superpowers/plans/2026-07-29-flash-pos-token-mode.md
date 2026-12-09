# Flash POS (token mode) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship **Flash POS** — a counter/token mode of Fast POS for stores with no seating, where every order is a token that is either paid immediately ("Pay now") or kept open as a running tab ("Continue order") that can take more rounds and settles once.

**Architecture:** Flash POS is not a new surface — it is `SpotMapPage` rendering a **token home** instead of a spot grid, chosen by the existing `settings.fastOrderMode` field. **One token = one Order = one bill:** a "continue" round *appends items to the same order*, so `settleCounterOrder` is untouched. The append reuses the punch pricing path via a new `buildOrderItems()` service extracted from `createManualOrder`.

**Tech Stack:** Node 20 + Express + Mongoose (ESM, `"type": "module"`) · React 18 + Vite + Tailwind + Zustand.
- Server tests: `cd server && MONGOMS_ARCH=arm64 node --test src/path/to/file.test.js`
- Client tests: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && ./node_modules/.bin/vitest run <path>` (local binary, **not** `npx`)
- JSX compile check: `cd client && ./node_modules/.bin/esbuild <file>.jsx --bundle --format=esm --outfile=/dev/null --packages=external --loader:.jsx=jsx`

**Spec:** `docs/superpowers/specs/2026-07-29-token-mode-pos-design.md`
**Branch:** `feat/token-mode-pos` (already created, spec committed)

## Global Constraints

- **`settleCounterOrder` must not change.** If a task seems to need it modified, the design is being violated — stop and flag.
- **Stock-mutator rule:** any change to `Ingredient.currentStock` goes through `stockMutator.service.js` (here: via `deductRecipeStock`). Never `$set`/`$inc` `currentStock` directly.
- **ESM everywhere on the server** — `import`/`export`, never `require`.
- **No emoji in UI.** Icons are inline `<svg>`; the client has no icon library.
- **Dine-in / table mode must not change.** Every behaviour change is gated on `fastOrderMode === 'takeaway'` or on `orderType === 'counter'`.
- **Mobile design tokens** (match the approved `2026-07-29-fast-pos-mobile-premium-design.md` so Flash and Fast look like one product): warm canvas `#f6f6f4`, pure-white cards with `shadow-[0_1px_2px_rgba(12,10,9,0.05),0_10px_22px_-16px_rgba(12,10,9,0.35)]`, `rounded-2xl`, `tabular-nums tracking-tight` numerals, ≥44px targets, `active:scale-[0.98] transition` ≤200ms, `motion-reduce` safe. Status palette: Making `#d97706`, Ready `#2563eb`, overdue `#dc2626`.
- **Test baseline:** ~17 spotmap test failures pre-exist from the kiosk merge. Before claiming any client suite green, run it on a clean stash first and compare counts.
- **Never punch test orders on a live store.** Manual verification is **Sip & Kush only**.
- Commit after every task. Do not push to `origin/main`; pushing `feat/token-mode-pos` to its own remote is fine.

---

## File Structure

**Server — create:**
- `server/src/services/orderItems.service.js` — `buildOrderItems()`: raw cart lines → priced `orderItems` (variants, zone/AC markup, happy-hour overrides, modifiers, build-your-combo, slot availability). Extracted verbatim from `createManualOrder`; the single pricing path for both punch and round.
- `server/src/services/orderRound.service.js` — `addRoundToOrder()`: guards, stock deduct, append, recompute, status reset. Pure of HTTP.
- `server/src/services/orderItems.service.test.js`, `server/src/services/orderRound.service.test.js`
- `server/src/controllers/addOrderRound.test.js`, `server/src/controllers/updateOrderCustomer.test.js`
- `server/src/services/tokenSlip.test.js`

**Server — modify:**
- `server/src/controllers/order.controller.js` — `createManualOrder` calls `buildOrderItems`; new `addOrderRound` + `updateOrderCustomer` controllers; token slip on unpaid counter punch.
- `server/src/routes/restaurant.routes.js` — two new routes beside the existing void/decrement pair.
- `server/src/services/printer.service.js` — `buildEscPosTokenSlip()` + `printTokenSlip()`.
- `server/src/services/drawerClose.service.js` — open-tab count/total in the close report.

**Client — create:**
- `client/src/pages/owner/spotmap/flashLanes.js` — pure lane-splitting helper.
- `client/src/pages/owner/spotmap/FlashHome.jsx` — two-lane token home.
- `client/src/pages/owner/spotmap/TokenTabSheet.jsx` — open-token sheet (add items / void / bill & pay).
- `client/src/pages/owner/spotmap/__tests__/flashLanes.test.js`, `.../FlashHome.test.jsx`, `.../TokenTabSheet.test.jsx`
- `client/src/pages/owner/settings/sections/__tests__/posMode.test.jsx`

**Client — modify:**
- `client/src/pages/owner/spotmap/SpotMapPage.jsx` — render `FlashHome` in the `takeaway` branch; token-sheet state; `flowActive`.
- `client/src/pages/owner/spotmap/OrderScreen.jsx` — add-round mode + relabelled counter footer (**two** render sites: desktop `~:1775`, mobile cart sheet `~:2085`).
- `client/src/pages/owner/settings/sections/FastPosTogglesSection.jsx` — "POS mode" radio.
- `client/src/pages/owner/spotmap/FullScreenPos.jsx` — Pickup board tab always available in Flash mode.

**Dependency order:** Task 1 → 2 → 3 unlock the server. Tasks 7–11 (client) depend on Task 3's endpoint only for Task 10.

---

## Task 1: Extract `buildOrderItems()` (pure move, no behaviour change)

The riskiest change in the plan: `createManualOrder` is the most critical controller in the app. This is a **move**, not a rewrite — copy the logic, change only how errors leave it (`throw` instead of `res.status().json()`).

**Files:**
- Create: `server/src/services/orderItems.service.js`
- Create: `server/src/services/orderItems.service.test.js`
- Modify: `server/src/controllers/order.controller.js:923-1065` (inside `createManualOrder`)

**Interfaces:**
- Produces: `buildOrderItems({ restaurant, restaurantId, items, menuItems, zone, allowUnavailable }) → Promise<{ orderItems, subtotal, prepTimes }>`
  - `restaurant` — lean doc including `settings`, `plan` (already fetched by the caller as `restaurantForSlot`)
  - `items` — raw request lines
  - `menuItems` — **optional** pre-fetched menu array; when omitted the service fetches. The caller passes its `Promise.all` result so the existing parallel fetch (and punch latency) is preserved.
  - `zone` — `'ac'` or `null`
  - `allowUnavailable` — `true` for bogus/internal punches
  - Throws `Object.assign(new Error(msg), { status })` with `status` 400 or 403.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/orderItems.service.test.js
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('buildOrderItems', () => {
  let mongoServer, Restaurant, MenuItem, buildOrderItems, rid;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    ({ buildOrderItems } = await import('./orderItems.service.js'));
    rid = new mongoose.Types.ObjectId();
  });

  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('prices a plain line and sums the subtotal', async () => {
    const r = await Restaurant.create({ name: 'T1', slug: `t1-${Date.now()}`, owner: { email: 'a@b.c', passwordHash: 'x' } });
    const mi = await MenuItem.create({ restaurantId: r._id, name: 'Chai', price: 20, isAvailable: true });
    const out = await buildOrderItems({
      restaurant: r.toObject(), restaurantId: r._id,
      items: [{ menuItemId: mi._id, quantity: 2 }], zone: null,
    });
    assert.equal(out.orderItems.length, 1);
    assert.equal(out.orderItems[0].price, 20);
    assert.equal(out.subtotal, 40);
  });

  test('adds modifier priceAdjust into the line price', async () => {
    const r = await Restaurant.create({ name: 'T2', slug: `t2-${Date.now()}`, owner: { email: 'a@b.c', passwordHash: 'x' } });
    const mi = await MenuItem.create({
      restaurantId: r._id, name: 'Toastie', price: 100, isAvailable: true,
      modifierGroups: [{ id: 'g1', name: 'Add', options: [{ id: 'o1', label: 'Cheese', priceAdjust: 30 }] }],
    });
    const out = await buildOrderItems({
      restaurant: r.toObject(), restaurantId: r._id,
      items: [{ menuItemId: mi._id, quantity: 1, selectedModifiers: [{ modifierGroupId: 'g1', optionId: 'o1' }] }],
      zone: null,
    });
    assert.equal(out.orderItems[0].price, 130);
    assert.equal(out.subtotal, 130);
  });

  test('throws 400 naming the item when every requested line is unavailable', async () => {
    const r = await Restaurant.create({ name: 'T3', slug: `t3-${Date.now()}`, owner: { email: 'a@b.c', passwordHash: 'x' } });
    const mi = await MenuItem.create({ restaurantId: r._id, name: 'Samosa', price: 30, isAvailable: false });
    await assert.rejects(
      () => buildOrderItems({ restaurant: r.toObject(), restaurantId: r._id, items: [{ menuItemId: mi._id, quantity: 1 }], zone: null }),
      (e) => e.status === 400 && /Samosa/.test(e.message),
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/orderItems.service.test.js`
Expected: FAIL — `Cannot find module './orderItems.service.js'`

- [ ] **Step 3: Create the service by moving the logic**

Copy `order.controller.js` lines **923–1065** (from `const menuItemIds = ...` through the `No valid items` guard) into the new file. Mechanical changes only:
- Every `return res.status(N).json({ error: msg })` becomes `throw Object.assign(new Error(msg), { status: N })`.
- `restaurantForSlot` → the `restaurant` param; `isInternalPunch` → `allowUnavailable`; `manualOrderZone` → the `zone` param; `manualGlobalZoneCfg` → `restaurant?.settings?.zonePricing`.
- The build-your-combo plan gate uses the passed `restaurant` (it already carries `plan`) instead of re-querying: `if (!hasPlanFeature(restaurant, 'buildYourCombo')) throw Object.assign(new Error('Build-your-combo is not included in your plan'), { status: 403 });`
- Fetch the menu only when `menuItems` was not supplied.

```js
// server/src/services/orderItems.service.js
import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';
import { resolveZonePrice, resolveModifierPriceAdjust } from '../utils/zonePrice.js';
import { getCurrentSlotIds, isItemAvailableInSlot } from '../utils/serviceSlots.js';
import { getActivePriceOverrides } from '../services/offer.service.js';
import { isBuildYourComboRequestLine, validateBuildYourComboLine } from '../utils/buildYourCombo.js';
import { hasPlanFeature } from '../utils/plan.js';

const err = (status, message) => Object.assign(new Error(message), { status });

export async function buildOrderItems({ restaurant, restaurantId, items, menuItems, zone = null, allowUnavailable = false }) {
  // ... moved body ...
  return { orderItems, subtotal, prepTimes };
}
```

**Import paths are illustrative** — copy the exact import specifiers the controller already uses for these symbols (check `order.controller.js`'s import block) rather than guessing module locations.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/orderItems.service.test.js`
Expected: PASS (3 tests)

- [ ] **Step 5: Call it from `createManualOrder`**

Replace the moved block with a call that keeps the existing `Promise.all` (perf: the parallel menu+restaurant fetch must survive):

```js
let orderItems, subtotal, prepTimes;
try {
  ({ orderItems, subtotal, prepTimes } = await buildOrderItems({
    restaurant: restaurantForSlot,
    restaurantId,
    items,
    menuItems,               // the Promise.all result — no extra round-trip
    zone: manualOrderZone,
    allowUnavailable: isInternalPunch,
  }));
} catch (e) {
  if (e.status) return res.status(e.status).json({ error: e.message });
  throw e;
}
```

- [ ] **Step 6: Run the punch regression suite**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/createManualOrder.noToken.test.js src/controllers/billCharges.integration.test.js src/controllers/applyDiscount.test.js`
Expected: PASS — identical to before the change. **These existing tests are the whole safety net for this task.** If any fails, the move was not faithful.

- [ ] **Step 7: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync
git add server/src/services/orderItems.service.js server/src/services/orderItems.service.test.js server/src/controllers/order.controller.js
git commit -m "refactor(orders): extract buildOrderItems from createManualOrder

Pure move so a token round can price items exactly like a punch —
variants, zone/AC markup, happy-hour overrides, modifier priceAdjust,
build-your-combo and slot availability. Errors now throw {status} in
the service and are translated at the controller edge. The caller still
passes its pre-fetched menu so punch latency is unchanged."
```

---

## Task 2: `addRoundToOrder()` — append a round to an open token

**Files:**
- Create: `server/src/services/orderRound.service.js`
- Create: `server/src/services/orderRound.service.test.js`

**Interfaces:**
- Consumes: `buildOrderItems()` from Task 1.
- Produces: `addRoundToOrder(order, restaurant, { items }) → Promise<{ order, addedItems, roundSeq }>` — mutates and **saves** the order; `addedItems` are the new subdocs (the caller uses them for the KOT snapshot).

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/orderRound.service.test.js
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('addRoundToOrder', () => {
  let mongoServer, Restaurant, MenuItem, Order, addRoundToOrder, r, mi;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    ({ addRoundToOrder } = await import('./orderRound.service.js'));
    await Order.init();
    r = await Restaurant.create({ name: 'Flash', slug: `flash-${Date.now()}`, owner: { email: 'a@b.c', passwordHash: 'x' } });
    mi = await MenuItem.create({ restaurantId: r._id, name: 'Chai', price: 20, isAvailable: true });
  });

  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  const openToken = () => Order.create({
    restaurantId: r._id, orderType: 'counter', tableType: 'counter', isTakeaway: true,
    items: [{ menuItemId: mi._id, name: 'Chai', price: 20, quantity: 1 }],
    subtotal: 20, total: 20, status: 'received',
  });

  test('appends the round, stamps roundSeq and grows the bill', async () => {
    const o = await openToken();
    const { order, addedItems, roundSeq } = await addRoundToOrder(o, r.toObject(), {
      items: [{ menuItemId: mi._id, quantity: 2 }],
    });
    assert.equal(roundSeq, 2);
    assert.equal(addedItems.length, 1);
    assert.equal(order.items.length, 2);
    assert.equal(order.items[1].roundSeq, 2);
    assert.equal(order.subtotal, 60);
    assert.equal(order.total, 60);
    assert.equal(order.tokenNumber, o.tokenNumber, 'token number never changes');
  });

  test('resets a ready order back to received so the kitchen sees the round', async () => {
    const o = await openToken();
    o.status = 'ready'; o.readyAt = new Date(); await o.save();
    const { order } = await addRoundToOrder(o, r.toObject(), { items: [{ menuItemId: mi._id, quantity: 1 }] });
    assert.equal(order.status, 'received');
    assert.equal(order.readyAt, undefined);
  });

  test('refuses a paid order with 409', async () => {
    const o = await openToken();
    o.payment = { status: 'paid' }; await o.save();
    await assert.rejects(
      () => addRoundToOrder(o, r.toObject(), { items: [{ menuItemId: mi._id, quantity: 1 }] }),
      (e) => e.status === 409,
    );
  });

  test('refuses a dine-in order with 409', async () => {
    const o = await Order.create({
      restaurantId: r._id, orderType: 'dine_in', items: [{ menuItemId: mi._id, name: 'Chai', price: 20, quantity: 1 }],
      subtotal: 20, total: 20, status: 'received',
    });
    await assert.rejects(
      () => addRoundToOrder(o, r.toObject(), { items: [{ menuItemId: mi._id, quantity: 1 }] }),
      (e) => e.status === 409,
    );
  });

  test('refuses a cancelled order with 409', async () => {
    const o = await openToken();
    o.status = 'cancelled'; await o.save();
    await assert.rejects(
      () => addRoundToOrder(o, r.toObject(), { items: [{ menuItemId: mi._id, quantity: 1 }] }),
      (e) => e.status === 409,
    );
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/orderRound.service.test.js`
Expected: FAIL — `Cannot find module './orderRound.service.js'`

- [ ] **Step 3: Implement the service**

```js
// server/src/services/orderRound.service.js
import { buildOrderItems } from './orderItems.service.js';
import { deductRecipeStock } from './inventory.service.js';
import { computeSessionBill } from './sessionBill.service.js';
import { resolveOrderCombos } from './offer.service.js';
import { buildWaveProgress } from '../utils/waveProgress.js';

const err = (status, message) => Object.assign(new Error(message), { status });

/**
 * Append a round of items to an OPEN counter token.
 * One token = one Order = one bill: the token number, order and bill are the
 * same object for its whole life, so settleCounterOrder stays untouched.
 */
export async function addRoundToOrder(order, restaurant, { items }) {
  if (order.orderType !== 'counter') throw err(409, 'Only counter/token orders take rounds');
  if (order.payment?.status === 'paid') throw err(409, 'This token is already settled');
  if (order.status === 'cancelled' || order.status === 'rejected') throw err(409, 'This token is closed');
  if (!Array.isArray(items) || items.length === 0) throw err(400, 'No items to add');

  const restaurantId = order.restaurantId;
  const roundSeq = (Number(order.roundSeq) || 1) + 1;

  // 1. Price the new lines through the SAME path a punch uses.
  const { orderItems: newLines } = await buildOrderItems({
    restaurant, restaurantId, items, zone: null,
  });

  // 2. Stock first — a failure here must abort before the items are on the bill.
  await deductRecipeStock(
    newLines.map((i) => ({ menuItemId: i.menuItemId, quantity: i.quantity })),
    restaurantId,
    { orderId: order._id, referenceType: 'order' },
  );

  // 3. Append, stamped with the round they arrived in.
  const addedItems = [];
  for (const line of newLines) {
    order.items.push({ ...line, roundSeq });
    addedItems.push(order.items[order.items.length - 1]);
  }
  order.roundSeq = roundSeq;
  order.markModified('items');

  // 4. Recompute over the FULL item list — preset charges are percentages of the
  //    new subtotal, and combos can now span rounds.
  const liveSubtotal = order.items
    .filter((i) => !i.billAdjustment?.voided)
    .reduce((s, i) => s + (Number(i.price) || 0) * (Number(i.quantity) || 0), 0);
  const adhoc = (order.charges || []).filter((c) => c.source === 'adhoc');
  const presets = (restaurant?.settings?.charges || [])
    .filter((c) => c.enabled !== false && (c.autoApplyTo === 'all' || c.autoApplyTo === 'takeaway'))
    .map((c) => ({
      name: c.name,
      amount: c.type === 'percent' ? Math.round(liveSubtotal * (Number(c.value) || 0)) / 100 : (Number(c.value) || 0),
      source: 'preset',
    }));
  order.charges = [...presets, ...adhoc];

  const { appliedCombos } = await resolveOrderCombos(
    restaurantId,
    order.items.filter((i) => !i.billAdjustment?.voided)
      .map((i) => ({ menuItemId: i.menuItemId, price: i.price, quantity: i.quantity })),
    order.appliedOffer?.offerId || null,
  );
  order.appliedCombos = appliedCombos?.length ? appliedCombos : undefined;

  const bill = computeSessionBill({}, [order.toObject()], restaurant?.settings?.gstRatePercent);
  order.subtotal = bill.rawSubtotal;
  order.total = bill.grandTotal;

  // 5. A token that was already plated must go back in the queue, or the kitchen
  //    never sees the new round.
  const railMode = restaurant?.settings?.kitchen?.railModeEnabled === true;
  if (order.status === 'ready' || order.status === 'served') {
    order.status = railMode ? 'preparing' : 'received';
    order.readyAt = undefined;
  }
  if (railMode) {
    const waves = buildWaveProgress(order.items, restaurant.settings.kitchen);
    if (waves?.length) order.waveProgress = waves;
  }

  await order.save();
  return { order, addedItems, roundSeq };
}
```

Before running: confirm the real export names/paths for `resolveOrderCombos`, `deductRecipeStock` and `buildWaveProgress` from `order.controller.js`'s import block and correct them if they differ.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/orderRound.service.test.js`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
git add server/src/services/orderRound.service.js server/src/services/orderRound.service.test.js
git commit -m "feat(flash-pos): addRoundToOrder appends a round to an open token

One token = one Order = one bill. Guards non-counter/paid/closed orders,
deducts stock through the mutator before the items land on the bill,
recomputes charges/combos/total over the full item list, and puts a
ready token back in the kitchen queue."
```

---

## Task 3: `POST /orders/:orderId/round` endpoint

**Files:**
- Modify: `server/src/controllers/order.controller.js` (new `addOrderRound` export)
- Modify: `server/src/routes/restaurant.routes.js:75` (add beside the void/decrement pair)
- Create: `server/src/controllers/addOrderRound.test.js`

**Interfaces:**
- Consumes: `addRoundToOrder()` from Task 2.
- Produces: `POST /restaurants/:restaurantId/orders/:orderId/round` with body `{ items: [{ menuItemId, quantity, variantKey?, selectedModifiers?, instructions? }] }` → `200 { order }`. Errors: 404 unknown order, 409 guard violations, 400 bad items.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/addOrderRound.test.js
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('POST /orders/:orderId/round', () => {
  let mongoServer, app, server, Restaurant, MenuItem, Order, r, mi;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    const { addOrderRound } = await import('./order.controller.js');
    await Order.init();
    app = express();
    app.use(express.json());
    app.post('/test/:restaurantId/orders/:orderId/round',
      (req, _res, next) => { req.user = { id: 'u1', role: 'owner', restaurantId: req.params.restaurantId }; req.app.set('io', null); next(); },
      addOrderRound);
    r = await Restaurant.create({ name: 'Flash', slug: `flash-${Date.now()}`, owner: { email: 'a@b.c', passwordHash: 'x' } });
    mi = await MenuItem.create({ restaurantId: r._id, name: 'Chai', price: 20, isAvailable: true });
  });

  after(async () => { server.close(); await mongoose.disconnect(); await mongoServer.stop(); });

  const post = async (orderId, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/test/${r._id}/orders/${orderId}/round`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };

  test('adds a round and returns the grown order', async () => {
    const o = await Order.create({
      restaurantId: r._id, orderType: 'counter', tableType: 'counter', isTakeaway: true,
      items: [{ menuItemId: mi._id, name: 'Chai', price: 20, quantity: 1 }],
      subtotal: 20, total: 20, status: 'received',
    });
    const { status, body } = await post(o._id, { items: [{ menuItemId: mi._id, quantity: 1 }] });
    assert.equal(status, 200);
    assert.equal(body.order.items.length, 2);
    assert.equal(body.order.total, 40);
  });

  test('409s on a settled token', async () => {
    const o = await Order.create({
      restaurantId: r._id, orderType: 'counter', tableType: 'counter',
      items: [{ menuItemId: mi._id, name: 'Chai', price: 20, quantity: 1 }],
      subtotal: 20, total: 20, status: 'received', payment: { status: 'paid' },
    });
    const { status } = await post(o._id, { items: [{ menuItemId: mi._id, quantity: 1 }] });
    assert.equal(status, 409);
  });

  test('404s on an unknown order', async () => {
    const { status } = await post(new mongoose.Types.ObjectId(), { items: [{ menuItemId: mi._id, quantity: 1 }] });
    assert.equal(status, 404);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/addOrderRound.test.js`
Expected: FAIL — `addOrderRound is not a function`

- [ ] **Step 3: Implement the controller**

Add to `order.controller.js` (near `settleCounterOrder`), importing `addRoundToOrder` at the top:

```js
/**
 * POST /restaurants/:restaurantId/orders/:orderId/round
 * Append a round of items to an open counter token (Flash POS "continue" tab).
 * Body: { items: [{ menuItemId, quantity, variantKey?, selectedModifiers?, instructions? }] }
 */
export async function addOrderRound(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const order = await Order.findOne({ _id: req.params.orderId, restaurantId });
    if (!order) return res.status(404).json({ error: 'Order not found' });

    const restaurant = await Restaurant.findById(restaurantId).lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    let result;
    try {
      result = await addRoundToOrder(order, restaurant, { items: req.body?.items });
    } catch (e) {
      if (e.status) return res.status(e.status).json({ error: e.message });
      throw e;
    }

    res.json({ order: result.order.toObject() });

    // Off the critical path — the counter gets its response first.
    setImmediate(async () => {
      try {
        await printOrderKOT(result.order, restaurant, {
          triggeredBy: 'auto-punch',
          items: result.addedItems.map((i) => ({
            name: i.name, quantity: i.quantity, variantLabel: i.variantLabel,
            modifiers: (i.selectedModifiers || []).map((m) => m.label),
            instructions: i.instructions,
          })),
        });
      } catch (e) { console.error('[round] KOT failed:', e.message); }
      try { await printTokenSlip(result.order, restaurant, { items: result.addedItems }); }
      catch (e) { console.error('[round] token slip failed:', e.message); }
      try {
        const io = req.app.get('io');
        io?.to(`restaurant:${restaurantId}`).emit('order:updated', result.order.toObject());
      } catch (e) { console.error('[round] socket emit failed:', e.message); }
    });
  } catch (e) { next(e); }
}
```

`printTokenSlip` arrives in Task 5 — until then, import it and let the `catch` swallow the missing-export error, **or** implement Task 5 first. Prefer: do Task 5 before this step if working strictly in order is inconvenient.

- [ ] **Step 4: Add the route**

In `server/src/routes/restaurant.routes.js`, beside line 75, adding `addOrderRound` to the existing import from the order controller:

```js
router.post('/:restaurantId/orders/:orderId/round', requireTableMapOrBilling, requireActivePlan, addOrderRound);
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/addOrderRound.test.js`
Expected: PASS (3 tests)

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/order.controller.js server/src/routes/restaurant.routes.js server/src/controllers/addOrderRound.test.js
git commit -m "feat(flash-pos): POST /orders/:id/round endpoint

Same gate as the existing void/decrement pair. KOT (new round only),
token slip and the socket emit run off the critical path so the counter
gets its response immediately."
```

---

## Task 4: `PATCH /orders/:orderId/customer` — name a token

Nothing today can name an order between punch and settle, so an open tab has no label.

**Files:**
- Modify: `server/src/controllers/order.controller.js` (new `updateOrderCustomer` export)
- Modify: `server/src/routes/restaurant.routes.js`
- Create: `server/src/controllers/updateOrderCustomer.test.js`

**Interfaces:**
- Produces: `PATCH /restaurants/:restaurantId/orders/:orderId/customer`, body `{ customerName?, customerPhone? }` → `200 { order }`. `409` if the order is already paid.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/updateOrderCustomer.test.js
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('PATCH /orders/:orderId/customer', () => {
  let mongoServer, app, server, Restaurant, MenuItem, Order, r, mi;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    const { updateOrderCustomer } = await import('./order.controller.js');
    await Order.init();
    app = express();
    app.use(express.json());
    app.patch('/test/:restaurantId/orders/:orderId/customer',
      (req, _res, next) => { req.user = { id: 'u1', role: 'owner', restaurantId: req.params.restaurantId }; next(); },
      updateOrderCustomer);
    r = await Restaurant.create({ name: 'Flash', slug: `flash-${Date.now()}`, owner: { email: 'a@b.c', passwordHash: 'x' } });
    mi = await MenuItem.create({ restaurantId: r._id, name: 'Chai', price: 20, isAvailable: true });
    server = app.listen(0);
  });

  after(async () => { server.close(); await mongoose.disconnect(); await mongoServer.stop(); });

  const patch = async (orderId, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/test/${r._id}/orders/${orderId}/customer`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };

  test('sets the label on an unpaid token', async () => {
    const o = await Order.create({
      restaurantId: r._id, orderType: 'counter', items: [{ menuItemId: mi._id, name: 'Chai', price: 20, quantity: 1 }],
      subtotal: 20, total: 20, status: 'received',
    });
    const { status, body } = await patch(o._id, { customerName: 'Blue shirt' });
    assert.equal(status, 200);
    assert.equal(body.order.customerName, 'Blue shirt');
  });

  test('409s once the token is settled', async () => {
    const o = await Order.create({
      restaurantId: r._id, orderType: 'counter', items: [{ menuItemId: mi._id, name: 'Chai', price: 20, quantity: 1 }],
      subtotal: 20, total: 20, status: 'received', payment: { status: 'paid' },
    });
    const { status } = await patch(o._id, { customerName: 'Too late' });
    assert.equal(status, 409);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/updateOrderCustomer.test.js`
Expected: FAIL — `updateOrderCustomer is not a function`

- [ ] **Step 3: Implement**

```js
/**
 * PATCH /restaurants/:restaurantId/orders/:orderId/customer
 * Label an OPEN token ("blue shirt", a name) before it is settled.
 */
export async function updateOrderCustomer(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const order = await Order.findOne({ _id: req.params.orderId, restaurantId });
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (order.payment?.status === 'paid') return res.status(409).json({ error: 'This order is already settled' });

    if (req.body?.customerName !== undefined) {
      order.customerName = String(req.body.customerName || '').trim().slice(0, 100) || undefined;
    }
    if (req.body?.customerPhone !== undefined) {
      order.customerPhone = String(req.body.customerPhone || '').trim().slice(0, 20) || undefined;
    }
    await order.save();
    res.json({ order: order.toObject() });
  } catch (e) { next(e); }
}
```

Route (beside Task 3's):

```js
router.patch('/:restaurantId/orders/:orderId/customer', requireTableMapOrBilling, requireActivePlan, updateOrderCustomer);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/updateOrderCustomer.test.js`
Expected: PASS (2 tests)

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/order.controller.js server/src/routes/restaurant.routes.js server/src/controllers/updateOrderCustomer.test.js
git commit -m "feat(flash-pos): PATCH /orders/:id/customer to label an open token"
```

---

## Task 5: Token slip printing

**Files:**
- Modify: `server/src/services/printer.service.js`
- Modify: `server/src/controllers/order.controller.js` (unpaid counter punch fires a slip)
- Create: `server/src/services/tokenSlip.test.js`

**Interfaces:**
- Produces: `buildEscPosTokenSlip(order, restaurant, { items }) → Buffer` and `printTokenSlip(order, restaurant, opts) → Promise<{ printed, reason? }>` (queued with `printerKey: 'bill'`, silent no-op when `settings.printerType === 'none'` — mirroring `printOrderKOT`'s skip rules).

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/tokenSlip.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildEscPosTokenSlip } from './printer.service.js';

describe('buildEscPosTokenSlip', () => {
  const restaurant = { name: 'Nine Teas', settings: {} };
  const order = {
    tokenNumber: 7, orderNumber: 'ORD-0107', createdAt: new Date('2026-07-29T10:00:00Z'),
    items: [{ name: 'Veg Roll', quantity: 1, price: 90 }, { name: 'Chai', quantity: 2, price: 20 }],
    total: 130,
  };

  test('carries the token number, the items and PAY AT COUNTER', () => {
    const text = buildEscPosTokenSlip(order, restaurant).toString('latin1');
    assert.match(text, /7/);
    assert.match(text, /Veg Roll/);
    assert.match(text, /Chai/);
    assert.match(text, /PAY AT COUNTER/);
  });

  test('prints only the supplied round when items are passed', () => {
    const text = buildEscPosTokenSlip(order, restaurant, { items: [{ name: 'Samosa', quantity: 2 }] }).toString('latin1');
    assert.match(text, /Samosa/);
    assert.doesNotMatch(text, /Veg Roll/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/tokenSlip.test.js`
Expected: FAIL — `buildEscPosTokenSlip is not a function`

- [ ] **Step 3: Implement in `printer.service.js`**

Use the existing byte helpers in that file (`bufInit`, `bufAlign`, `bufBold`, `bufDoubleHeight`, `bufLine`, `bufCut` — check the exact names present) and follow `buildEscPosKOT`'s structure:

```js
/** Customer-facing token slip for an unpaid ("continue") counter order. */
export function buildEscPosTokenSlip(order, restaurant, opts = {}) {
  const o = order?.toObject?.() ?? order;
  const lines = opts.items?.length ? opts.items : (o.items || []).filter((i) => !i.billAdjustment?.voided);
  const parts = [];
  parts.push(bufInit());
  parts.push(bufAlign(1));
  parts.push(bufBold(true));
  parts.push(bufDoubleHeight(true));
  parts.push(bufLine(`TOKEN #${o.tokenNumber ?? o.orderNumber ?? ''}`));
  parts.push(bufDoubleHeight(false));
  parts.push(bufLine(restaurant?.name || 'Restaurant'));
  parts.push(bufBold(false));
  parts.push(bufAlign(0));
  parts.push(bufLine('================================'));
  for (const it of lines) {
    parts.push(bufLine(`${it.quantity} x ${it.name}${it.variantLabel ? ` (${it.variantLabel})` : ''}`));
  }
  parts.push(bufLine('================================'));
  parts.push(bufLine(`Running total: ${Math.round(Number(o.total) || 0)}`));
  parts.push(bufAlign(1));
  parts.push(bufBold(true));
  parts.push(bufLine('PAY AT COUNTER'));
  parts.push(bufBold(false));
  return Buffer.concat(parts);
}

export async function printTokenSlip(order, restaurant, opts = {}) {
  const settings = restaurant?.settings || {};
  if (!settings.printerType || settings.printerType === 'none') return { printed: false, reason: 'no_printer' };
  let buffer;
  try { buffer = buildEscPosTokenSlip(order, restaurant, opts); }
  catch (e) { console.error('[token-slip] build failed:', e.message); return { printed: false, reason: 'build_failed' }; }
  try {
    await queuePrintJob(restaurant._id || restaurant.id, buffer, {
      type: 'bill', printerKey: 'bill', label: `Token slip #${order.tokenNumber ?? order.orderNumber}`,
    });
    return { printed: true };
  } catch (e) { console.error('[token-slip] print failed:', e.message); return { printed: false, reason: 'print_failed' }; }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/tokenSlip.test.js`
Expected: PASS (2 tests)

- [ ] **Step 5: Fire the slip on an unpaid counter punch**

In `createManualOrder`'s post-save side effects, where the counter punch already prints, add — **only** for unpaid counter orders (a direct-pay punch keeps printing its full bill, unchanged):

```js
if (order.orderType === 'counter' && order.payment?.status !== 'paid') {
  printTokenSlip(order, restaurant).catch((e) => console.error('[punch] token slip failed:', e.message));
}
```

- [ ] **Step 6: Run the punch regression suite again**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/createManualOrder.noToken.test.js`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add server/src/services/printer.service.js server/src/services/tokenSlip.test.js server/src/controllers/order.controller.js
git commit -m "feat(flash-pos): customer token slip on continue punches

Large token number, that round's items, running total, PAY AT COUNTER.
Direct-pay punches keep printing the full bill they print today; both
paths keep sending KOT."
```

---

## Task 6: Day-end open-tab warning

**Files:**
- Modify: `server/src/services/drawerClose.service.js` (`buildCloseReportFields`)
- Create: `server/src/services/drawerCloseOpenTabs.test.js`

**Interfaces:**
- Produces: `buildCloseReportFields()`'s return gains `openTokenTabs: { count, total }` — unpaid counter orders in the shift window. **Warning only**: nothing auto-settles, nothing blocks the close.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/drawerCloseOpenTabs.test.js
test('close report counts unpaid counter tabs in the window', async () => {
  await Order.create({ restaurantId: r._id, orderType: 'counter', status: 'ready',
    items: [{ name: 'Chai', price: 20, quantity: 1 }], subtotal: 20, total: 20, createdAt: new Date() });
  await Order.create({ restaurantId: r._id, orderType: 'counter', status: 'served', payment: { status: 'paid' },
    items: [{ name: 'Chai', price: 20, quantity: 1 }], subtotal: 20, total: 20, createdAt: new Date() });
  const fields = await buildCloseReportFields(r._id, {
    shiftStart: new Date(Date.now() - 3600_000), shiftEnd: new Date(Date.now() + 3600_000),
    openingFloat: 0, actualCash: 0,
  });
  assert.equal(fields.openTokenTabs.count, 1);
  assert.equal(fields.openTokenTabs.total, 20);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/drawerCloseOpenTabs.test.js`
Expected: FAIL — `openTokenTabs` undefined

- [ ] **Step 3: Implement**

Inside `buildCloseReportFields`, alongside the existing aggregations:

```js
const openTabs = await Order.find({
  restaurantId,
  orderType: 'counter',
  status: { $nin: ['cancelled', 'rejected'] },
  'payment.status': { $ne: 'paid' },
  createdAt: { $gte: shiftStart, $lte: shiftEnd },
}).select('total').lean();
const openTokenTabs = {
  count: openTabs.length,
  total: Math.round(openTabs.reduce((s, o) => s + (Number(o.total) || 0), 0)),
};
```

and include `openTokenTabs` in the returned object.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/drawerCloseOpenTabs.test.js`
Expected: PASS

- [ ] **Step 5: Surface it on the close screen**

In `client/src/pages/owner/cash-register/CloseDrawerSheet.jsx`, render a warning row when the close report's `openTokenTabs?.count > 0` (add a case to `CloseDrawerSheet.test.jsx` asserting the row appears at count 1 and is absent at count 0):

> `3 open tokens · ₹640 unpaid` — amber card, informational, never blocking the close button.

- [ ] **Step 6: Commit**

```bash
git add server/src/services/drawerClose.service.js server/src/services/drawerCloseOpenTabs.test.js client/src/pages/owner/cash-register/CloseDrawerSheet.jsx client/src/pages/owner/cash-register/CloseDrawerSheet.test.jsx
git commit -m "feat(flash-pos): warn about open token tabs at day close

Count + unpaid total on the close report so forgotten tabs surface
instead of silently rolling over. Warning only — never blocks a close."
```

---

## Task 7: "POS mode" setting (Fast POS / Flash POS / Both)

The switch that has never existed: `settings.fastOrderMode` is in the model and passes PATCH validation, but no UI writes it.

**Files:**
- Modify: `client/src/pages/owner/settings/sections/FastPosTogglesSection.jsx`
- Create: `client/src/pages/owner/settings/sections/__tests__/posMode.test.jsx`

**Interfaces:**
- Produces: a radio group writing `save({ settings: { fastOrderMode: 'dine_in' | 'takeaway' | 'both' } })`.

**Critical detail:** that section's `persist()` always writes the **whole** `settings.fastPos` object. `fastOrderMode` is a **sibling** of `fastPos`, not a child — so this radio must call `save()` on its own with only `{ settings: { fastOrderMode } }`. Merging it into the `fastPos` payload would write it to the wrong place and silently do nothing.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/settings/sections/__tests__/posMode.test.jsx
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import FastPosTogglesSection from '../FastPosTogglesSection.jsx';

const restaurant = { settings: { fastPos: {}, fastOrderMode: 'both' } };

describe('POS mode radio', () => {
  it('offers Fast POS, Flash POS and Both', () => {
    render(<FastPosTogglesSection restaurant={restaurant} save={vi.fn()} refetch={vi.fn()} />);
    expect(screen.getByLabelText(/Fast POS/i)).toBeTruthy();
    expect(screen.getByLabelText(/Flash POS/i)).toBeTruthy();
    expect(screen.getByLabelText(/Both/i)).toBeTruthy();
  });

  it('writes fastOrderMode as its own patch, not inside fastPos', async () => {
    const save = vi.fn().mockResolvedValue({});
    render(<FastPosTogglesSection restaurant={restaurant} save={save} refetch={vi.fn()} />);
    fireEvent.click(screen.getByLabelText(/Flash POS/i));
    expect(save).toHaveBeenCalledWith({ settings: { fastOrderMode: 'takeaway' } });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && ./node_modules/.bin/vitest run src/pages/owner/settings/sections/__tests__/posMode.test.jsx`
Expected: FAIL — no such labels

- [ ] **Step 3: Implement**

Add above the existing toggles in `FastPosTogglesSection`:

```jsx
const POS_MODES = [
  { value: 'dine_in',  label: 'Fast POS (tables)',   hint: 'Spot grid home. Running tab per table.' },
  { value: 'takeaway', label: 'Flash POS (tokens)',  hint: 'No tables. Every order is a token — pay now or keep an open tab.' },
  { value: 'both',     label: 'Both',                hint: 'Spot grid plus a takeaway lane.' },
];

const [posMode, setPosMode] = useState(restaurant?.settings?.fastOrderMode || 'both');
useEffect(() => { setPosMode(restaurant?.settings?.fastOrderMode || 'both'); }, [restaurant?.settings?.fastOrderMode]);

const savePosMode = async (value) => {
  setPosMode(value);
  setSaving(true);
  // fastOrderMode is a SIBLING of settings.fastPos — it needs its own patch.
  try { if (save) await save({ settings: { fastOrderMode: value } }); }
  finally { refetch?.(); setSaving(false); }
};
```

```jsx
<fieldset className="space-y-2">
  <legend className="text-sm font-medium text-slate-800">POS mode</legend>
  {POS_MODES.map((m) => (
    <label key={m.value} className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 transition hover:bg-slate-100">
      <input
        type="radio" name="posMode" value={m.value} checked={posMode === m.value} disabled={saving}
        onChange={() => savePosMode(m.value)} aria-label={m.label}
        className="mt-0.5 h-4 w-4 border-slate-300 text-orange-600"
      />
      <span>
        <span className="block text-sm font-medium text-slate-800">{m.label}</span>
        <span className="mt-0.5 block text-xs text-slate-500">{m.hint}</span>
      </span>
    </label>
  ))}
</fieldset>
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && ./node_modules/.bin/vitest run src/pages/owner/settings/sections/__tests__/posMode.test.jsx`
Expected: PASS (2 tests)

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/settings/sections/FastPosTogglesSection.jsx client/src/pages/owner/settings/sections/__tests__/posMode.test.jsx
git commit -m "feat(flash-pos): owner POS mode setting (Fast / Flash / Both)

settings.fastOrderMode has shipped in the model for months with no UI
writing it. Patched on its own because it is a sibling of settings.fastPos,
not a child of it."
```

---

## Task 8: Lane splitting helper (pure, TDD)

**Files:**
- Create: `client/src/pages/owner/spotmap/flashLanes.js`
- Create: `client/src/pages/owner/spotmap/__tests__/flashLanes.test.js`

**Interfaces:**
- Produces: `splitFlashLanes(orders) → { openTabs, paidWaiting }`
  - `openTabs` — `payment.status !== 'paid'`, **any** live status including `served` (a standing customer whose food arrived but who has not paid must stay visible).
  - `paidWaiting` — paid **and not** `served` (marking collected sets `served`, which drops it off the lane).

- [ ] **Step 1: Write the failing test**

```js
// client/src/pages/owner/spotmap/__tests__/flashLanes.test.js
import { describe, it, expect } from 'vitest';
import { splitFlashLanes } from '../flashLanes.js';

const o = (over) => ({ _id: Math.random().toString(), status: 'received', payment: {}, total: 10, ...over });

describe('splitFlashLanes', () => {
  it('puts unpaid orders on the open-tabs lane', () => {
    const { openTabs, paidWaiting } = splitFlashLanes([o({ status: 'preparing' })]);
    expect(openTabs).toHaveLength(1);
    expect(paidWaiting).toHaveLength(0);
  });

  it('keeps an unpaid SERVED order on open tabs — they ate, they still owe', () => {
    const { openTabs } = splitFlashLanes([o({ status: 'served' })]);
    expect(openTabs).toHaveLength(1);
  });

  it('puts paid, uncollected orders on the paid-waiting lane', () => {
    const { paidWaiting } = splitFlashLanes([o({ status: 'ready', payment: { status: 'paid' } })]);
    expect(paidWaiting).toHaveLength(1);
  });

  it('drops a paid order once it is marked collected (served)', () => {
    const { openTabs, paidWaiting } = splitFlashLanes([o({ status: 'served', payment: { status: 'paid' } })]);
    expect(openTabs).toHaveLength(0);
    expect(paidWaiting).toHaveLength(0);
  });

  it('is null-safe', () => {
    expect(splitFlashLanes(undefined)).toEqual({ openTabs: [], paidWaiting: [] });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && ./node_modules/.bin/vitest run src/pages/owner/spotmap/__tests__/flashLanes.test.js`
Expected: FAIL — cannot resolve `../flashLanes.js`

- [ ] **Step 3: Implement**

```js
// client/src/pages/owner/spotmap/flashLanes.js
/**
 * Split live counter orders into the two Flash POS lanes.
 * One fetch feeds both — scope=counter&status=received,preparing,ready,served.
 */
export function splitFlashLanes(orders) {
  const openTabs = [];
  const paidWaiting = [];
  for (const o of orders || []) {
    const paid = o?.payment?.status === 'paid';
    if (!paid) { openTabs.push(o); continue; }
    // Paid + served = collected. It leaves the counter's screen.
    if (o?.status !== 'served') paidWaiting.push(o);
  }
  return { openTabs, paidWaiting };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && ./node_modules/.bin/vitest run src/pages/owner/spotmap/__tests__/flashLanes.test.js`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/spotmap/flashLanes.js client/src/pages/owner/spotmap/__tests__/flashLanes.test.js
git commit -m "feat(flash-pos): pure lane-splitting helper for the token home"
```

---

## Task 9: `FlashHome` — the two-lane token home

**Files:**
- Create: `client/src/pages/owner/spotmap/FlashHome.jsx`
- Create: `client/src/pages/owner/spotmap/__tests__/FlashHome.test.jsx`
- Modify: `client/src/pages/owner/spotmap/SpotMapPage.jsx:540-569` (the `fastOrderMode === 'takeaway'` branch) and `:190-197` (drop `paymentStatus: 'unpaid'` from the fetch so both lanes come from one poll)

**Interfaces:**
- Consumes: `splitFlashLanes()` (Task 8).
- Produces: `<FlashHome orders={[]} deliveryTiles={<node>} now={Date.now()} tableLimitMin prepBufferMin onNew onOpenTab onOpenPaid />` — presentational; all data and handlers come from `SpotMapPage`.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/spotmap/__tests__/FlashHome.test.jsx
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import FlashHome from '../FlashHome.jsx';

const orders = [
  { _id: 'a', tokenNumber: 7, total: 240, status: 'preparing', payment: {}, createdAt: new Date().toISOString(), customerName: 'Blue shirt' },
  { _id: 'b', tokenNumber: 8, total: 80, status: 'ready', payment: { status: 'paid' }, createdAt: new Date().toISOString() },
];

describe('FlashHome', () => {
  it('renders both lanes with counts', () => {
    render(<FlashHome orders={orders} now={Date.now()} onNew={vi.fn()} onOpenTab={vi.fn()} onOpenPaid={vi.fn()} />);
    expect(screen.getByText(/OPEN TABS · 1/i)).toBeTruthy();
    expect(screen.getByText(/PAID · WAITING · 1/i)).toBeTruthy();
  });

  it('shows the token number and label on an open tab', () => {
    render(<FlashHome orders={orders} now={Date.now()} onNew={vi.fn()} onOpenTab={vi.fn()} onOpenPaid={vi.fn()} />);
    expect(screen.getByText('#7')).toBeTruthy();
    expect(screen.getByText('Blue shirt')).toBeTruthy();
  });

  it('calls onOpenTab with the order when an open tab is tapped', () => {
    const onOpenTab = vi.fn();
    render(<FlashHome orders={orders} now={Date.now()} onNew={vi.fn()} onOpenTab={onOpenTab} onOpenPaid={vi.fn()} />);
    fireEvent.click(screen.getByLabelText(/token 7/i));
    expect(onOpenTab).toHaveBeenCalledWith(orders[0]);
  });

  it('shows the empty state and a New order CTA when there is nothing live', () => {
    const onNew = vi.fn();
    render(<FlashHome orders={[]} now={Date.now()} onNew={onNew} onOpenTab={vi.fn()} onOpenPaid={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /new order/i }));
    expect(onNew).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && ./node_modules/.bin/vitest run src/pages/owner/spotmap/__tests__/FlashHome.test.jsx`
Expected: FAIL — cannot resolve `../FlashHome.jsx`

- [ ] **Step 3: Implement `FlashHome.jsx`**

Structure, responsive from the start per the Global Constraints tokens:

- Root: `flex min-h-0 flex-1 flex-col` on the `#f6f6f4` canvas.
- **Pinned CTA** (`shrink-0 p-3`): full-width `min-h-[52px] rounded-2xl` gradient button, "+ New order" → `onNew`. Pinned at the **top**, not floating at the bottom — the `/pos` floating tab bar already owns the bottom edge on this screen.
- **Scroll area** (`min-h-0 flex-1 overflow-y-auto p-3`) containing, in order:
  - `OPEN TABS · N` — sticky lane header (`sticky top-0 z-10`, `text-xs font-bold uppercase tracking-wide text-slate-500`), then a `grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4` of tab tiles.
  - `PAID · WAITING · N` — same header treatment, tiles carrying the status accent.
  - The delivery lane (`deliveryTiles` prop) when supplied.
- **Open-tab tile** — white card, soft shadow, `rounded-2xl`, `p-3`, `min-h-[92px]`, `active:scale-[0.98] transition motion-reduce:transition-none`, `aria-label={`Open token ${o.tokenNumber} — tap to add items or settle`}`:
  - `#7` in `text-2xl font-black tabular-nums tracking-tight` — the dominant element, readable at arm's length.
  - label/`customerName` or `Walk-in` in `truncate text-xs text-slate-600`.
  - `₹240` in `text-sm font-bold tabular-nums`.
  - elapsed pill bottom-right via the existing `elapsedLabel(startedAt, now)`; when `isOverdue(...)` use `#dc2626` and the existing `snake-border` class.
  - a `R2` round badge when `(o.roundSeq || 1) > 1`.
- **Paid tile** — same shell; status dot **plus** a text label (`MAKING` `#d97706` / `READY` `#2563eb`) so colour is never the only signal; `aria-label={`Paid token ${o.tokenNumber} — ${label}`}`; tap → `onOpenPaid(o)`.
- **Empty state** — when both lanes are empty, the centred "Flash POS · Each order gets a token" block with the same "+ New order" button (reuse today's `TakeawayHome` copy pattern).

Use `splitFlashLanes(orders)` for the split and import `elapsedLabel` / `isOverdue` / `intakeChannel` from `./useSpotMapData.js`. Icons inline `<svg>` only.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && ./node_modules/.bin/vitest run src/pages/owner/spotmap/__tests__/FlashHome.test.jsx`
Expected: PASS (4 tests)

- [ ] **Step 5: Wire it into `SpotMapPage`**

1. In `fetchTakeaway` (`:190-197`) drop `paymentStatus: 'unpaid'` so one poll feeds both lanes; keep `status: 'received,preparing,ready,served'`.
2. Replace the body of the `if (fastOrderMode === 'takeaway')` branch's non-`ordering` return with `<FlashHome … />`, passing `orders={takeawayOrders}`, `deliveryTiles={deliveryTilesGrid}`, `now`, `tableLimitMin`, `prepBufferMin`, and handlers: `onNew={() => setOrdering(takeawayTarget)}`, `onOpenTab={setTokenTab}` (Task 10 state), `onOpenPaid={setPaidTab}`.
3. **Regression check:** `takeawayOrders` also feeds the takeaway tray shown in `both`/`dine_in` mode (`:636-640`). That tray must keep showing **unpaid only** — filter it with `splitFlashLanes(takeawayOrders).openTabs` so dropping the server-side `paymentStatus` filter does not leak paid orders into table mode.

- [ ] **Step 6: Compile-check and run the spotmap suite**

Run: `cd client && ./node_modules/.bin/esbuild src/pages/owner/spotmap/FlashHome.jsx --bundle --format=esm --outfile=/dev/null --packages=external --loader:.jsx=jsx`
Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && ./node_modules/.bin/vitest run src/pages/owner/spotmap/__tests__/`
Expected: FlashHome + flashLanes pass; the pre-existing ~17 kiosk-merge failures are unchanged in count (compare against a `git stash` baseline before claiming green).

- [ ] **Step 7: Commit**

```bash
git add client/src/pages/owner/spotmap/FlashHome.jsx client/src/pages/owner/spotmap/__tests__/FlashHome.test.jsx client/src/pages/owner/spotmap/SpotMapPage.jsx
git commit -m "feat(flash-pos): two-lane token home replaces the flat takeaway tray

Open tabs (unpaid, incl. served) and Paid-waiting (paid, uncollected)
from one poll. Table mode's takeaway tray keeps its unpaid-only filter
client-side now that the server query no longer filters on payment."
```

---

## Task 10: `TokenTabSheet` + add-round mode in `OrderScreen`

**Files:**
- Create: `client/src/pages/owner/spotmap/TokenTabSheet.jsx`
- Create: `client/src/pages/owner/spotmap/__tests__/TokenTabSheet.test.jsx`
- Modify: `client/src/pages/owner/spotmap/SpotMapPage.jsx` (sheet state, `flowActive`, settle hand-off)
- Modify: `client/src/pages/owner/spotmap/OrderScreen.jsx` (add-round mode; counter footer labels at **both** render sites)

**Interfaces:**
- Consumes: `POST /orders/:id/round` (Task 3), `PATCH /orders/:id/customer` (Task 4), the existing `POST /orders/:id/items/:itemId/cancel`.
- Produces: `<TokenTabSheet order onAddItems onSettle onClose onRefresh />`.
- `OrderScreen` gains `target = { continueOrderId, tokenNumber, label }` → footer becomes a single "Add to token #N" that POSTs `/round`.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/spotmap/__tests__/TokenTabSheet.test.jsx
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import TokenTabSheet from '../TokenTabSheet.jsx';

const order = {
  _id: 'o1', tokenNumber: 7, total: 240, roundSeq: 2, customerName: 'Blue shirt',
  items: [
    { _id: 'i1', name: 'Veg Roll', quantity: 1, price: 90, roundSeq: 1 },
    { _id: 'i2', name: 'Samosa', quantity: 2, price: 75, roundSeq: 2 },
  ],
};

describe('TokenTabSheet', () => {
  it('shows the token, the label and the running total', () => {
    render(<TokenTabSheet order={order} onAddItems={vi.fn()} onSettle={vi.fn()} onClose={vi.fn()} onRefresh={vi.fn()} />);
    expect(screen.getByText(/#7/)).toBeTruthy();
    expect(screen.getByDisplayValue('Blue shirt')).toBeTruthy();
    expect(screen.getByText(/240/)).toBeTruthy();
  });

  it('groups items by round', () => {
    render(<TokenTabSheet order={order} onAddItems={vi.fn()} onSettle={vi.fn()} onClose={vi.fn()} onRefresh={vi.fn()} />);
    expect(screen.getByText(/Round 1/i)).toBeTruthy();
    expect(screen.getByText(/Round 2/i)).toBeTruthy();
  });

  it('hands off to add-items and to settle', () => {
    const onAddItems = vi.fn(); const onSettle = vi.fn();
    render(<TokenTabSheet order={order} onAddItems={onAddItems} onSettle={onSettle} onClose={vi.fn()} onRefresh={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /add items/i }));
    expect(onAddItems).toHaveBeenCalledWith(order);
    fireEvent.click(screen.getByRole('button', { name: /bill & pay/i }));
    expect(onSettle).toHaveBeenCalledWith(order);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && ./node_modules/.bin/vitest run src/pages/owner/spotmap/__tests__/TokenTabSheet.test.jsx`
Expected: FAIL — cannot resolve `../TokenTabSheet.jsx`

- [ ] **Step 3: Implement `TokenTabSheet.jsx`**

Deliberately small — **not** a fork of `RunningOrderSheet` (that is ~35KB of table/session/transfer/merge machinery that does not apply to a token).

- **Shell:** `fixed inset-0 z-50 flex flex-col justify-end` with a `bg-black/50` backdrop; panel `max-h-[90vh] rounded-t-3xl bg-white` on mobile, `sm:m-auto sm:max-w-md sm:rounded-3xl` centred on `sm`+. Drag-handle bar at the top.
- **Header:** `#7` in `text-2xl font-black tabular-nums`, a status pill, a close ✕ (`aria-label="Close"`).
- **Label field:** text input seeded from `order.customerName`, placeholder `Name or note (e.g. blue shirt)`, committing on blur via `PATCH /restaurants/${rid}/orders/${order._id}/customer` then `onRefresh()`.
- **Items grouped by round:** `Round 1`, `Round 2` … sub-headers from `item.roundSeq ?? 1`; each row is name · `×qty` · `₹`; voided lines render struck-through and greyed. A `✕` per non-voided row (≥44px target, **never** a swipe) → the existing void flow `POST /restaurants/${rid}/orders/${order._id}/items/${item._id}/cancel` → `onRefresh()`.
- **Bottom action bar:** `sticky bottom-0` with `pb-[calc(0.75rem+env(safe-area-inset-bottom))]` (matching `OrderScreen`'s mobile footer idiom at `:1878`), holding **+ Add items** (secondary) and **Bill & pay** (primary gradient), both `min-h-[48px]`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && ./node_modules/.bin/vitest run src/pages/owner/spotmap/__tests__/TokenTabSheet.test.jsx`
Expected: PASS (3 tests)

- [ ] **Step 5: Wire the sheet into `SpotMapPage`**

```jsx
const [tokenTab, setTokenTab] = useState(null);      // open token — TokenTabSheet
// …
const flowActive = Boolean(ordering || sheet || settling || settlingOrder || parkedOpen || tokenTab);
```

```jsx
{tokenTab && (
  <TokenTabSheet
    order={tokenTab}
    onAddItems={(o) => { setTokenTab(null); setOrdering({ continueOrderId: o._id, tokenNumber: o.tokenNumber, label: `Token #${o.tokenNumber}` }); }}
    onSettle={(o) => { setTokenTab(null); setSettlingOrder(o); }}
    onRefresh={fetchTakeaway}
    onClose={() => setTokenTab(null)}
  />
)}
```

Including `tokenTab` in `flowActive` is what hides the `/pos` floating tab bar while the sheet is open — without it the bar floats over the sheet's action bar.

- [ ] **Step 6: Add add-round mode to `OrderScreen`**

In `punchWithPayload`, branch at the top on the target:

```js
if (target.continueOrderId) {
  const { data } = await axios.post(
    `/restaurants/${restaurantId}/orders/${target.continueOrderId}/round`,
    { items: cartToLines(cart) },   // the same line mapping the manual punch already builds
  );
  setCart([]);
  onPunched?.(data);
  return;
}
```

Then the footer. **Both** counter footer render sites change — desktop (`~:1775`) and the mobile cart sheet (`~:2085`):

- When `target.continueOrderId` — one primary button, `Add to token #${target.tokenNumber}`, calling `punch()`. No pay button: money is only ever taken from the tab.
- Otherwise, relabel the existing pair: `Pay & punch` → **"Pay now"** (primary), `Punch (pay later)` → **"Continue order"** (secondary). Behaviour and handlers unchanged — labels only.

- [ ] **Step 7: Verify the OrderScreen footer tests still pass**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && ./node_modules/.bin/vitest run src/pages/owner/spotmap/__tests__/OrderScreen.test.jsx src/pages/owner/spotmap/__tests__/OrderScreenKeys.test.jsx`
Expected: PASS — update any assertion that matches the old button copy, and only that.

- [ ] **Step 8: Commit**

```bash
git add client/src/pages/owner/spotmap/TokenTabSheet.jsx client/src/pages/owner/spotmap/__tests__/TokenTabSheet.test.jsx client/src/pages/owner/spotmap/SpotMapPage.jsx client/src/pages/owner/spotmap/OrderScreen.jsx
git commit -m "feat(flash-pos): token tab sheet + add-round mode in OrderScreen

Open a token to see its rounds, label it, void a line, add items or
settle. Add-round mode POSTs /round instead of /orders/manual and drops
the pay button — money is only ever taken from the tab. Counter punch
buttons read Pay now / Continue order."
```

---

## Task 11: Pickup board always available in Flash POS

**Files:**
- Modify: `client/src/pages/owner/spotmap/FullScreenPos.jsx:99,158`
- Modify: `client/src/pages/owner/spotmap/__tests__/FullScreenPosTabs.test.jsx`

**Interfaces:**
- Produces: the board tab renders when `flags.pickupBoard` **or** `settings.fastOrderMode === 'takeaway'`.

- [ ] **Step 1: Write the failing test**

```jsx
it('offers the Pickup board in Flash mode even without the flag', () => {
  restaurantRef.current = {
    _id: 'r1', name: 'Flash Cafe', plan: { isActive: true },
    flags: { pickupBoard: false },
    settings: { fastOrderMode: 'takeaway' },
  };
  render(<FullScreenPos />);
  expect(screen.getByRole('button', { name: /pickup board/i })).toBeTruthy();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && ./node_modules/.bin/vitest run src/pages/owner/spotmap/__tests__/FullScreenPosTabs.test.jsx`
Expected: FAIL — no Pickup board button

- [ ] **Step 3: Implement**

```js
// The board IS the point of a token system — Flash mode always gets it;
// the flag stays as the opt-in for table-mode stores.
const flashMode = restaurant?.settings?.fastOrderMode === 'takeaway';
const pickupBoardEnabled = Boolean(restaurant?.flags?.pickupBoard) || flashMode;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && ./node_modules/.bin/vitest run src/pages/owner/spotmap/__tests__/FullScreenPosTabs.test.jsx`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/spotmap/FullScreenPos.jsx client/src/pages/owner/spotmap/__tests__/FullScreenPosTabs.test.jsx
git commit -m "feat(flash-pos): pickup board tab always available in Flash mode"
```

---

## Task 12: Manual verification on Sip & Kush

No code — the end-to-end check that the unit tests cannot make.

**Setup:** run the dev server against the prod DB (`cd server && npm run dev:prod-db`) and the client (`cd client && npm run dev`). Set Sip & Kush to Flash mode via **Settings → Fast POS → POS mode → Flash POS (tokens)**.

**Never punch on any other store** — every other prod store is live.

- [ ] **Step 1: Desktop pass**

1. `/pos` shows the two-lane Flash home, no spot grid.
2. "+ New order" → punch a Chai → **Continue order** → tile appears under OPEN TABS with `#N`, ₹, elapsed.
3. Tap the tile → sheet shows Round 1 → **+ Add items** → punch a second item → **Add to token #N** → sheet/lane show the grown total, still one token.
4. **Bill & pay** → settle by cash → the tile leaves OPEN TABS.
5. New order → **Pay now** → settles at punch → tile appears under PAID · WAITING → tap → mark collected → it leaves.
6. Void a line from an open tab; confirm the total drops and the void shows struck-through.
7. Label a token ("blue shirt"); confirm it survives a refresh.

- [ ] **Step 2: Mobile pass** (device or a 390×844 emulation)

Repeat 1–5 on a phone viewport and confirm: token numbers legible at arm's length, the "+ New order" CTA reachable without covering the tab bar, the sheet's action bar clear of the home indicator (`safe-area-inset-bottom`), no horizontal scroll, ≥44px targets, and the `/pos` tab bar hidden while the sheet is open.

- [ ] **Step 3: Kitchen pass**

With a printer paired: confirm the round KOT lists **only** the new round's items, the token slip carries the token number and `PAY AT COUNTER`, and a token that had reached READY returns to the KDS after a round is added.

- [ ] **Step 4: Regression pass**

Flip Sip & Kush back to **Both**, confirm the spot grid returns unchanged and the takeaway tray still lists unpaid orders only. Leave the store in whatever mode the user asks for.

- [ ] **Step 5: Full suite + push**

```bash
cd server && MONGOMS_ARCH=arm64 node --test src/**/*.test.js
cd ../client && source ~/.nvm/nvm.sh && nvm use 22 && ./node_modules/.bin/vitest run
git push origin feat/token-mode-pos
```

Compare the client failure count against the pre-work baseline — the ~17 kiosk-merge failures must be unchanged, and no new ones added. **Do not merge to main** without explicit approval.
