# Auto-Stacking Combos Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let one order carry multiple combo discounts at once — every eligible combo auto-applies and stacks — instead of the current single `appliedOffer` limit that silently drops all but one combo.

**Architecture:** Combos become an automatic, server-computed, stackable discount layer (like `price_override`), stored in a new `Order.appliedCombos[]`. A pure allocator greedily assigns each cart item unit to at most one combo (highest per-set saving first). The single `appliedOffer` slot keeps holding the one optional manual promo (`%`/`fixed`/code/manual-discount/loyalty). The client gets a pure mirror of the allocator for live preview.

**Tech Stack:** Node/Express (ES modules), Mongoose, `node:test` + `mongodb-memory-server` (server); React/Vite + `vitest` (client/PWA).

## Global Constraints

- **ES modules** throughout the server (`import`/`export`). No CommonJS.
- **Server tests:** `node --test`; suites using `mongodb-memory-server` require env `MONGOMS_ARCH=arm64` on this Mac and run with `--test-concurrency=1`. Pure-function suites need neither.
- **Client/PWA tests:** run vitest under **nvm node 22 (x64)**, not the default brew node 25 (arm64), or rollup/jsdom env failures occur.
- **Stock-mutator rule** and other CLAUDE.md gotchas unchanged — this feature never touches `Ingredient.currentStock`.
- **UI:** real inline SVG icons only, never emoji.
- **Money:** round every stored rupee amount to 2 decimals (`Math.round(x * 100) / 100`).
- **Branch:** `feat/stacking-combos`. Do NOT push to `origin/main`; push only the feature branch to its own remote when checkpointing.

---

## File Structure

**Server**
- `server/src/services/offer.service.js` — add pure `resolveAutoCombos()`, DB wrapper `resolveOrderCombos()`, `recomputeAutoCombos()`; hook combo-cache clear into offer CRUD.
- `server/src/services/comboCache.service.js` *(new)* — `getActiveComboOffers()` + `clearComboOfferCache()` (mirrors `offerPrice.service.js`).
- `server/src/models/Order.js` — add `appliedCombos[]` sub-schema.
- `server/src/services/sessionBill.service.js` — fold combo discount into `offerDiscountTotal`.
- `server/src/controllers/order.controller.js` — wire into `createManualOrder` (punch + pay-and-punch), `settleCounterOrder`, and the void/edit recompute sites.
- `server/src/controllers/public.controller.js` — wire into PWA place-order + preview.
- `server/src/controllers/table.controller.js` — wire into session settle.

**Client / PWA**
- `client/src/pages/owner/spotmap/autoCombos.js` *(new)* — pure mirror of `resolveAutoCombos`.
- `client/src/pages/owner/spotmap/OrderScreen.jsx` — combo "Add" stops selecting an offer; show auto-combo preview lines.
- `client/src/pages/owner/spotmap/SettleSheet.jsx`, `client/src/pages/owner/OrderDetailDrawer.jsx`, `client/src/pages/owner/OrdersPage.jsx`, `customer-pwa/src/pages/customer/CartPage.jsx` — render `appliedCombos[]`.

---

### Task 1: Pure combo allocator `resolveAutoCombos`

**Files:**
- Modify: `server/src/services/offer.service.js` (append new export)
- Test: `server/src/services/autoCombos.test.js` (new)

**Interfaces:**
- Produces: `resolveAutoCombos(comboOffers, items) → { appliedCombos: Array<{offerId:string, label:string, comboPrice:number, sets:number, discountAmount:number}>, totalDiscount:number }`
  - `comboOffers`: `[{ _id, label, comboPrice, comboItems:[{ itemId, qty }] }]` (already time-filtered live combos)
  - `items`: `[{ menuItemId, price, quantity }]` at current line price

- [ ] **Step 1: Write the failing tests**

Create `server/src/services/autoCombos.test.js`:

```js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveAutoCombos } from './offer.service.js';

// Item ids as plain strings (allocator stringifies internally)
const PIZZA = { tomato: 't', corn: 'c', caps: 'p', onion: 'o' };
const fourPizza = { _id: 'combo4pizza', label: '4 Pizza Combo (6") @ ₹299', comboPrice: 299,
  comboItems: [{ itemId: PIZZA.tomato, qty: 1 }, { itemId: PIZZA.corn, qty: 1 }, { itemId: PIZZA.caps, qty: 1 }, { itemId: PIZZA.onion, qty: 1 }] };
const onionCorn = { _id: 'comboOC', label: 'Onion + Corn Pizza @ ₹149', comboPrice: 149,
  comboItems: [{ itemId: PIZZA.onion, qty: 1 }, { itemId: PIZZA.corn, qty: 1 }] };
const burgerCombo = { _id: 'comboBFC', label: 'Burger + Fries + Coke @ ₹149', comboPrice: 149,
  comboItems: [{ itemId: 'burger', qty: 1 }, { itemId: 'fries', qty: 1 }, { itemId: 'coke', qty: 1 }] };
const coffeeMomos = { _id: 'comboCM', label: 'Cold Coffee + Fried Momos @ ₹149', comboPrice: 149,
  comboItems: [{ itemId: 'coffee', qty: 1 }, { itemId: 'momos', qty: 1 }] };

describe('resolveAutoCombos', () => {
  it('applies a single beneficial combo', () => {
    const items = [
      { menuItemId: PIZZA.tomato, price: 110, quantity: 1 },
      { menuItemId: PIZZA.corn, price: 110, quantity: 1 },
      { menuItemId: PIZZA.caps, price: 110, quantity: 1 },
      { menuItemId: PIZZA.onion, price: 110, quantity: 1 },
    ];
    const { appliedCombos, totalDiscount } = resolveAutoCombos([fourPizza], items);
    assert.equal(appliedCombos.length, 1);
    assert.equal(appliedCombos[0].discountAmount, 141); // 440 - 299
    assert.equal(appliedCombos[0].sets, 1);
    assert.equal(totalDiscount, 141);
  });

  it('resolves overlap: 4-pizza beats onion+corn for shared pizzas', () => {
    const items = [
      { menuItemId: PIZZA.tomato, price: 110, quantity: 1 },
      { menuItemId: PIZZA.corn, price: 110, quantity: 1 },
      { menuItemId: PIZZA.caps, price: 110, quantity: 1 },
      { menuItemId: PIZZA.onion, price: 110, quantity: 1 },
    ];
    const { appliedCombos, totalDiscount } = resolveAutoCombos([onionCorn, fourPizza], items);
    // Only 4-pizza can form (uses all 4); onion+corn has nothing left.
    assert.equal(appliedCombos.length, 1);
    assert.equal(appliedCombos[0].offerId, 'combo4pizza');
    assert.equal(totalDiscount, 141);
  });

  it('stacks disjoint combos (the 9 Teas ORD-1030 cart)', () => {
    const items = [
      { menuItemId: 'coffee', price: 49, quantity: 1 },  // price-override already ₹49
      { menuItemId: 'momos', price: 99, quantity: 1 },
      { menuItemId: PIZZA.tomato, price: 110, quantity: 1 },
      { menuItemId: PIZZA.corn, price: 110, quantity: 1 },
      { menuItemId: PIZZA.caps, price: 110, quantity: 1 },
      { menuItemId: PIZZA.onion, price: 110, quantity: 1 },
      { menuItemId: 'burger', price: 70, quantity: 1 },
      { menuItemId: 'fries', price: 90, quantity: 1 },
      { menuItemId: 'coke', price: 35, quantity: 1 },
    ];
    const { appliedCombos, totalDiscount } = resolveAutoCombos(
      [coffeeMomos, fourPizza, burgerCombo], items);
    const byId = Object.fromEntries(appliedCombos.map((c) => [c.offerId, c]));
    assert.equal(byId.combo4pizza.discountAmount, 141);       // 440 - 299
    assert.equal(byId.comboBFC.discountAmount, 46);           // 195 - 149
    assert.equal(byId.comboCM, undefined);                    // 148 - 149 < 0 → skipped
    assert.equal(totalDiscount, 187);
  });

  it('skips non-beneficial combos (saving <= 0)', () => {
    const items = [
      { menuItemId: 'coffee', price: 49, quantity: 1 },
      { menuItemId: 'momos', price: 99, quantity: 1 },
    ];
    const { appliedCombos, totalDiscount } = resolveAutoCombos([coffeeMomos], items);
    assert.equal(appliedCombos.length, 0);
    assert.equal(totalDiscount, 0);
  });

  it('applies multiple sets of the same combo', () => {
    const items = [
      { menuItemId: 'burger', price: 70, quantity: 2 },
      { menuItemId: 'fries', price: 90, quantity: 2 },
      { menuItemId: 'coke', price: 35, quantity: 2 },
    ];
    const { appliedCombos, totalDiscount } = resolveAutoCombos([burgerCombo], items);
    assert.equal(appliedCombos[0].sets, 2);
    assert.equal(appliedCombos[0].discountAmount, 92); // 46 × 2
    assert.equal(totalDiscount, 92);
  });

  it('aggregates split cart lines for the same item', () => {
    const items = [
      { menuItemId: 'burger', price: 70, quantity: 1 },
      { menuItemId: 'burger', price: 70, quantity: 1 },
      { menuItemId: 'fries', price: 90, quantity: 2 },
      { menuItemId: 'coke', price: 35, quantity: 2 },
    ];
    const { appliedCombos } = resolveAutoCombos([burgerCombo], items);
    assert.equal(appliedCombos[0].sets, 2);
  });

  it('returns empty for empty inputs', () => {
    assert.deepEqual(resolveAutoCombos([], []), { appliedCombos: [], totalDiscount: 0 });
    assert.deepEqual(resolveAutoCombos(null, null), { appliedCombos: [], totalDiscount: 0 });
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd server && node --test src/services/autoCombos.test.js`
Expected: FAIL — `resolveAutoCombos` is not exported.

- [ ] **Step 3: Implement `resolveAutoCombos`**

Append to `server/src/services/offer.service.js`:

```js
/**
 * Auto-detect and stack all beneficial combos over a cart. Each item unit is
 * allocated to at most one combo set (greedy: highest per-set saving first),
 * so overlapping combos (e.g. "4 Pizza" vs "Onion+Corn") never double-count an
 * item. Non-beneficial combos (saving <= 0, e.g. a price-override already beats
 * the combo price) are skipped. Prices used are the CART line prices, so
 * price_override is honoured — same basis as computeOfferDiscount.
 *
 * Pure: no DB, no time-window checks (caller passes already-live combos).
 *
 * @param {Array<{_id, label, comboPrice, comboItems:Array<{itemId, qty}>}>} comboOffers
 * @param {Array<{menuItemId, price, quantity}>} items
 * @returns {{ appliedCombos: Array<{offerId, label, comboPrice, sets, discountAmount}>, totalDiscount: number }}
 */
export function resolveAutoCombos(comboOffers, items) {
  const availQty = new Map();   // itemIdStr -> remaining quantity
  const unitPrice = new Map();  // itemIdStr -> unit line price
  for (const it of items || []) {
    const key = it?.menuItemId != null ? String(it.menuItemId) : null;
    if (!key) continue;
    availQty.set(key, (availQty.get(key) || 0) + (Number(it.quantity) || 0));
    if (!unitPrice.has(key)) unitPrice.set(key, Number(it.price) || 0);
  }

  const candidates = [];
  for (const offer of comboOffers || []) {
    if (!Array.isArray(offer?.comboItems) || offer.comboItems.length === 0) continue;
    const req = new Map(); // itemIdStr -> requiredQty per set
    let ok = true;
    for (const ci of offer.comboItems) {
      const idStr = ci?.itemId != null ? String(ci.itemId) : null;
      if (!idStr) { ok = false; break; }
      req.set(idStr, (req.get(idStr) || 0) + (ci.qty || 1));
    }
    if (!ok) continue;
    let setPrice = 0;
    for (const [idStr, q] of req) setPrice += (unitPrice.get(idStr) || 0) * q;
    const perSetSaving = setPrice - (Number(offer.comboPrice) || 0);
    if (perSetSaving <= 0) continue;
    candidates.push({
      offerId: String(offer._id),
      label: offer.label || 'Combo',
      comboPrice: Number(offer.comboPrice) || 0,
      req,
      perSetSaving,
    });
  }

  const canForm = (req) => {
    for (const [idStr, q] of req) if ((availQty.get(idStr) || 0) < q) return false;
    return true;
  };
  // Deterministic: saving desc, then offerId asc.
  const rank = () => candidates
    .filter((c) => canForm(c.req))
    .sort((a, b) => (b.perSetSaving - a.perSetSaving) || (a.offerId < b.offerId ? -1 : 1));

  const claimed = new Map();
  let next = rank();
  while (next.length > 0) {
    const c = next[0];
    for (const [idStr, q] of c.req) availQty.set(idStr, availQty.get(idStr) - q);
    const cur = claimed.get(c.offerId)
      || { offerId: c.offerId, label: c.label, comboPrice: c.comboPrice, sets: 0, discountAmount: 0 };
    cur.sets += 1;
    cur.discountAmount += c.perSetSaving;
    claimed.set(c.offerId, cur);
    next = rank();
  }

  const appliedCombos = [...claimed.values()].map((c) => ({
    offerId: c.offerId,
    label: c.label,
    comboPrice: c.comboPrice,
    sets: c.sets,
    discountAmount: Math.round(c.discountAmount * 100) / 100,
  }));
  const totalDiscount = Math.round(
    appliedCombos.reduce((s, c) => s + c.discountAmount, 0) * 100) / 100;
  return { appliedCombos, totalDiscount };
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd server && node --test src/services/autoCombos.test.js`
Expected: PASS (8 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/offer.service.js server/src/services/autoCombos.test.js
git commit -m "feat(offers): pure resolveAutoCombos allocator (greedy, disjoint)"
```

---

### Task 2: `Order.appliedCombos[]` schema + live-combo cache + DB wrapper

**Files:**
- Modify: `server/src/models/Order.js:197-202` (after `appliedOffer`)
- Create: `server/src/services/comboCache.service.js`
- Modify: `server/src/services/offer.service.js` (add `resolveOrderCombos`; clear combo cache on CRUD)
- Test: `server/src/services/comboCache.test.js` (new, mongodb-memory-server)

**Interfaces:**
- Consumes: `resolveAutoCombos` (Task 1)
- Produces:
  - `getActiveComboOffers(restaurantId) → Promise<Array<comboOffer>>` (from `comboCache.service.js`)
  - `clearComboOfferCache() → void`
  - `resolveOrderCombos(restaurantId, items) → Promise<{ appliedCombos, totalDiscount }>` (from `offer.service.js`)

- [ ] **Step 1: Add the `appliedCombos` sub-schema**

In `server/src/models/Order.js`, immediately after the `appliedOffer` block (line 202), add:

```js
    appliedCombos: {
      type: [{
        offerId: { type: Schema.Types.ObjectId, ref: 'Offer' },
        label: { type: String },
        comboPrice: { type: Number },
        sets: { type: Number, default: 1 },
        discountAmount: { type: Number, default: 0 },
      }],
      default: undefined,
    },
```

- [ ] **Step 2: Write the failing test for the cache + wrapper**

Create `server/src/services/comboCache.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Offer, getActiveComboOffers, clearComboOfferCache, resolveOrderCombos;
const rid = new mongoose.Types.ObjectId();
const A = new mongoose.Types.ObjectId(); const B = new mongoose.Types.ObjectId();

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Offer } = await import('../models/Offer.js'));
  ({ getActiveComboOffers, clearComboOfferCache } = await import('./comboCache.service.js'));
  ({ resolveOrderCombos } = await import('./offer.service.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => {
  for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({});
  clearComboOfferCache();
});

async function seedCombo() {
  const now = Date.now();
  await Offer.create({
    restaurantId: rid, label: 'A+B Combo @ ₹149', type: 'combo', comboPrice: 149,
    comboItems: [{ itemId: A, name: 'A', qty: 1 }, { itemId: B, name: 'B', qty: 1 }],
    isActive: true, startAt: new Date(now - 1000), endAt: new Date(now + 3600_000),
  });
}

describe('comboCache + resolveOrderCombos', () => {
  it('returns only live combo offers', async () => {
    await seedCombo();
    const offers = await getActiveComboOffers(rid);
    assert.equal(offers.length, 1);
    assert.equal(offers[0].comboPrice, 149);
  });

  it('resolveOrderCombos allocates against live combos', async () => {
    await seedCombo();
    clearComboOfferCache();
    const items = [
      { menuItemId: A, price: 100, quantity: 1 },
      { menuItemId: B, price: 100, quantity: 1 },
    ];
    const { appliedCombos, totalDiscount } = await resolveOrderCombos(rid, items);
    assert.equal(appliedCombos.length, 1);
    assert.equal(totalDiscount, 51); // 200 - 149
  });
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test --test-concurrency=1 src/services/comboCache.test.js`
Expected: FAIL — `comboCache.service.js` not found.

- [ ] **Step 4: Implement the cache service**

Create `server/src/services/comboCache.service.js`:

```js
/**
 * comboCache.service.js
 *
 * getActiveComboOffers(restaurantId) → Array of currently-live combo offers.
 * Mirrors offerPrice.service.js: queries type:'combo' offers in date range +
 * isActive, filters each through isOfferLiveNow (dailyWindow/days), and caches
 * per restaurant for 60s. Combos are an automatic layer (see resolveAutoCombos).
 */
import Offer from '../models/Offer.js';
import { isOfferLiveNow } from './offerTiming.js';

const CACHE_TTL_MS = 60_000;
const _cache = new Map(); // restaurantIdStr -> { value: Array, expires: number }

export function clearComboOfferCache() { _cache.clear(); }

export async function getActiveComboOffers(restaurantId) {
  const key = String(restaurantId);
  const now = new Date();
  const cached = _cache.get(key);
  if (cached && cached.expires > now.getTime()) return cached.value;

  const offers = await Offer.find({
    restaurantId,
    type: 'combo',
    isActive: true,
    startAt: { $lte: now },
    endAt: { $gte: now },
  }).lean();

  const live = offers.filter((o) => isOfferLiveNow(o, now));
  _cache.set(key, { value: live, expires: now.getTime() + CACHE_TTL_MS });
  return live;
}
```

- [ ] **Step 5: Implement `resolveOrderCombos` + cache invalidation in offer.service.js**

In `server/src/services/offer.service.js`, add the import near the top (after existing imports):

```js
import { getActiveComboOffers, clearComboOfferCache } from './comboCache.service.js';
```

Append the wrapper (below `resolveAutoCombos`):

```js
/** DB-backed combo resolution: fetch live combos for the restaurant, then allocate. */
export async function resolveOrderCombos(restaurantId, items) {
  const comboOffers = await getActiveComboOffers(restaurantId);
  return resolveAutoCombos(comboOffers, items);
}
```

Find every existing `clearPriceOverrideCache()` call in this file (offer create/update/delete) and add `clearComboOfferCache()` beside it. At minimum line 109 (`if (offer.type === 'price_override') clearPriceOverrideCache();`) — replace with:

```js
    if (offer.type === 'price_override') clearPriceOverrideCache();
    if (offer.type === 'combo') clearComboOfferCache();
```

Also add `clearComboOfferCache()` to the offer UPDATE and DELETE paths in this file wherever `clearPriceOverrideCache()` is (or should be) called for combo edits. Grep first:

```bash
grep -n "clearPriceOverrideCache\|type === 'combo'\|updateOffer\|deleteOffer" server/src/services/offer.service.js
```

- [ ] **Step 6: Run to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test --test-concurrency=1 src/services/comboCache.test.js`
Expected: PASS (2 tests).

- [ ] **Step 7: Commit**

```bash
git add server/src/models/Order.js server/src/services/comboCache.service.js server/src/services/offer.service.js server/src/services/comboCache.test.js
git commit -m "feat(offers): Order.appliedCombos schema + live-combo cache + resolveOrderCombos"
```

---

### Task 3: `recomputeAutoCombos` for void/edit re-pricing

**Files:**
- Modify: `server/src/services/offer.service.js` (add `recomputeAutoCombos`)
- Test: `server/src/services/recomputeAutoCombos.test.js` (new, mongodb-memory-server)

**Interfaces:**
- Consumes: `resolveOrderCombos` (Task 2)
- Produces: `recomputeAutoCombos(order) → Promise<void>` — mutates `order.appliedCombos` in place from non-voided items.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/recomputeAutoCombos.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Offer, recomputeAutoCombos, clearComboOfferCache;
const rid = new mongoose.Types.ObjectId();
const A = new mongoose.Types.ObjectId(); const B = new mongoose.Types.ObjectId();

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Offer } = await import('../models/Offer.js'));
  ({ recomputeAutoCombos } = await import('./offer.service.js'));
  ({ clearComboOfferCache } = await import('./comboCache.service.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => {
  for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({});
  clearComboOfferCache();
  const now = Date.now();
  await Offer.create({
    restaurantId: rid, label: 'A+B @ ₹149', type: 'combo', comboPrice: 149,
    comboItems: [{ itemId: A, name: 'A', qty: 1 }, { itemId: B, name: 'B', qty: 1 }],
    isActive: true, startAt: new Date(now - 1000), endAt: new Date(now + 3600_000),
  });
});

describe('recomputeAutoCombos', () => {
  it('drops the combo when a component is voided', async () => {
    const order = {
      restaurantId: rid,
      items: [
        { menuItemId: A, price: 100, quantity: 1, billAdjustment: { voided: false } },
        { menuItemId: B, price: 100, quantity: 1, billAdjustment: { voided: true } },
      ],
      appliedCombos: [{ offerId: new mongoose.Types.ObjectId(), label: 'A+B @ ₹149', comboPrice: 149, sets: 1, discountAmount: 51 }],
      markModified() {},
    };
    await recomputeAutoCombos(order);
    assert.deepEqual(order.appliedCombos, []);
  });

  it('keeps the combo when both components remain', async () => {
    const order = {
      restaurantId: rid,
      items: [
        { menuItemId: A, price: 100, quantity: 1, billAdjustment: { voided: false } },
        { menuItemId: B, price: 100, quantity: 1, billAdjustment: { voided: false } },
      ],
      appliedCombos: [],
      markModified() {},
    };
    await recomputeAutoCombos(order);
    assert.equal(order.appliedCombos.length, 1);
    assert.equal(order.appliedCombos[0].discountAmount, 51);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test --test-concurrency=1 src/services/recomputeAutoCombos.test.js`
Expected: FAIL — `recomputeAutoCombos` not exported.

- [ ] **Step 3: Implement `recomputeAutoCombos`**

Append to `server/src/services/offer.service.js`:

```js
/**
 * Re-price an order's appliedCombos against its remaining LIVE (non-voided)
 * items — called after void/decrement/edit so a combo can't outlive the items
 * that earned it. Parallels recomputeAppliedOffer for the manual offer slot.
 */
export async function recomputeAutoCombos(order) {
  if (!order) return;
  const liveItems = (order.items || [])
    .filter((it) => it?.billAdjustment?.voided !== true)
    .map((it) => ({ menuItemId: it.menuItemId, price: it.price, quantity: it.quantity }));
  const { appliedCombos } = await resolveOrderCombos(order.restaurantId, liveItems);
  order.appliedCombos = appliedCombos;
  if (typeof order.markModified === 'function') order.markModified('appliedCombos');
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test --test-concurrency=1 src/services/recomputeAutoCombos.test.js`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/offer.service.js server/src/services/recomputeAutoCombos.test.js
git commit -m "feat(offers): recomputeAutoCombos re-prices combos on void/edit"
```

---

### Task 4: Session bill folds in combo discounts

**Files:**
- Modify: `server/src/services/sessionBill.service.js:115-139`
- Test: `server/src/services/sessionBill.service.test.js` (add cases)

**Interfaces:**
- Consumes: order docs now carrying `appliedCombos[]`
- Produces: `cappedComboDiscountForOrder(order) → number`; `computeSessionBill` includes combo discount in `offerDiscountTotal`.

- [ ] **Step 1: Write the failing test**

Add to `server/src/services/sessionBill.service.test.js` (follow the file's existing import/setup style):

```js
import { computeSessionBill, cappedComboDiscountForOrder } from './sessionBill.service.js';
// ...
it('includes appliedCombos discount in the session total', () => {
  const order = {
    status: 'served',
    items: [
      { quantity: 1, price: 110 }, { quantity: 1, price: 110 },
      { quantity: 1, price: 110 }, { quantity: 1, price: 110 },
    ],
    appliedCombos: [{ offerId: 'x', label: '4 Pizza', comboPrice: 299, sets: 1, discountAmount: 141 }],
    charges: [],
  };
  assert.equal(cappedComboDiscountForOrder(order), 141);
  const bill = computeSessionBill(null, [order], 0);
  // 440 subtotal - 141 combo = 299 grand total (no GST)
  assert.equal(bill.grandTotal, 299);
});

it('stacks a manual appliedOffer on top of combos', () => {
  const order = {
    status: 'served',
    items: [{ quantity: 1, price: 110 }, { quantity: 1, price: 110 }, { quantity: 1, price: 110 }, { quantity: 1, price: 110 }],
    appliedCombos: [{ offerId: 'x', label: '4 Pizza', comboPrice: 299, sets: 1, discountAmount: 141 }],
    appliedOffer: { offerId: 'y', label: '10% off', discountAmount: 30 },
    charges: [],
  };
  const bill = computeSessionBill(null, [order], 0);
  assert.equal(bill.grandTotal, 269); // 440 - 141 - 30
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd server && node --test src/services/sessionBill.service.test.js`
Expected: FAIL — `cappedComboDiscountForOrder` not exported / grandTotal mismatch.

- [ ] **Step 3: Implement**

In `server/src/services/sessionBill.service.js`, after `cappedOfferDiscountForOrder` (line 120) add:

```js
/** Combo discount for one order, capped to that order's raw subtotal. */
export function cappedComboDiscountForOrder(order) {
  const raw = orderRawSubtotal(order);
  const amt = Array.isArray(order?.appliedCombos)
    ? order.appliedCombos.reduce((s, c) => s + (Number(c?.discountAmount) || 0), 0)
    : 0;
  return Math.min(Math.max(0, amt), raw);
}
```

Then in `computeSessionBill`, in the loop at lines 134-139, add combos. Combos are always-on (not subject to the `replaced` manual-discount rule), so add them unconditionally:

```js
  let offerDiscountTotal = 0;
  for (const o of orders || []) {
    if (o?.status === 'cancelled') continue;
    if (!replaced) offerDiscountTotal += cappedOfferDiscountForOrder(o);
    offerDiscountTotal += cappedComboDiscountForOrder(o);
  }
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd server && node --test src/services/sessionBill.service.test.js`
Expected: PASS (existing + 2 new).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/sessionBill.service.js server/src/services/sessionBill.service.test.js
git commit -m "feat(offers): fold appliedCombos into session bill total"
```

---

### Task 5: Wire combos into `createManualOrder` (counter + Fast POS)

**Files:**
- Modify: `server/src/controllers/order.controller.js` — punch block ~495-520 and pay-and-punch block ~1097-1140; usageCount bumps ~706/1242
- Test: `server/src/controllers/createManualOrder.combos.test.js` (new, mongodb-memory-server)

**Interfaces:**
- Consumes: `resolveOrderCombos` (Task 2)
- Produces: orders created via this controller carry `appliedCombos[]`; `subtotalAfterDiscount` and `discountAmount` reflect combos + manual offer.

- [ ] **Step 1: Write the failing integration test**

Create `server/src/controllers/createManualOrder.combos.test.js`. Model it on an existing controller test in that folder (same DB bootstrap). Core assertion after punching a cart of 4 pizzas + a live 4-Pizza combo:

```js
// (setup: create Restaurant with fastPos plan feature, 4 pizza MenuItems @110,
//  a live combo Offer comboPrice 299, an open counter TableSession)
const { code, body } = await invokeController(createManualOrder, req, restaurantId, {
  items: [ /* 4 pizzas, qty 1 each */ ],
  paymentMethod: 'cash',
});
assert.equal(code, 201);
assert.equal(body.appliedCombos.length, 1);
assert.equal(body.appliedCombos[0].discountAmount, 141);
assert.equal(body.total, 299); // 440 - 141 (no GST)
```

Reuse the `invokeController` helper pattern from `offline.controller.js` if a shared test harness exists; otherwise call the controller with mocked `req`/`res` as the existing controller tests do.

- [ ] **Step 2: Run to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test --test-concurrency=1 src/controllers/createManualOrder.combos.test.js`
Expected: FAIL — `appliedCombos` undefined / total 440.

- [ ] **Step 3: Implement in the punch block**

In `createManualOrder`, right after the `appliedOffer`/`discountAmount` resolution block ends (line ~518, before `const subtotalAfterDiscount`), insert:

```js
    // Auto-combos: automatic, stackable, computed from the cart (independent of
    // the single manual appliedOffer slot above).
    const { appliedCombos, totalDiscount: comboDiscount } =
      await resolveOrderCombos(restaurantId, orderItems);
    discountAmount += comboDiscount;
```

Add `resolveOrderCombos` to the existing import from `../services/offer.service.js` (line 34):

```js
import { resolveAppliedOffer, recomputeAppliedOffer, resolveOrderCombos, recomputeAutoCombos } from '../services/offer.service.js';
```

Persist on the order object where `appliedOffer` is set (line ~627):

```js
      ...(appliedOffer && { appliedOffer }),
      ...(appliedCombos && appliedCombos.length > 0 && { appliedCombos }),
```

Bump usageCount for each combo, beside the existing offer bump (line ~706):

```js
        if (appliedOffer?.offerId) {
          Offer.updateOne({ _id: appliedOffer.offerId }, { $inc: { usageCount: 1 } }).catch(() => {});
        }
        for (const c of appliedCombos || []) {
          Offer.updateOne({ _id: c.offerId }, { $inc: { usageCount: 1 } }).catch(() => {});
        }
```

- [ ] **Step 4: Repeat for the pay-and-punch block (~1097-1140)**

Apply the same three edits (compute `manualAppliedCombos`, add to `discountAmount`/order, bump usage) in the second creation path. Use a distinct local name `manualAppliedCombos` to avoid clashes:

```js
    const { appliedCombos: manualAppliedCombos, totalDiscount: comboDiscount2 } =
      await resolveOrderCombos(restaurantId, orderItems);
    offerDiscountAmount = (offerDiscountAmount || 0) + comboDiscount2;
```

Persist (line ~1136): `...(manualAppliedCombos.length > 0 && { appliedCombos: manualAppliedCombos }),`
Bump (line ~1242): loop `manualAppliedCombos` as above.

Verify the exact local variable names for subtotal/discount in that block by reading `server/src/controllers/order.controller.js:1097-1140` before editing; adjust the accumulation line to match how that block feeds `computeSessionBill` / `order.discountAmount`.

- [ ] **Step 5: Run to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test --test-concurrency=1 src/controllers/createManualOrder.combos.test.js`
Expected: PASS.

- [ ] **Step 6: Run the full manual-order suite for regressions**

Run: `cd server && MONGOMS_ARCH=arm64 node --test --test-concurrency=1 src/controllers/*manual*.test.js src/controllers/*order*.test.js`
Expected: all PASS.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/order.controller.js server/src/controllers/createManualOrder.combos.test.js
git commit -m "feat(offers): auto-apply stacked combos on counter + Fast POS punch"
```

---

### Task 6: Wire combos into settle, void/edit, PWA, and dine-in paths

**Files:**
- Modify: `server/src/controllers/order.controller.js` — `settleCounterOrder` (~3160-3180) + void/edit sites that call `recomputeAppliedOffer`
- Modify: `server/src/controllers/public.controller.js` — place-order (~2609/2883) + preview
- Modify: `server/src/controllers/table.controller.js` — session settle
- Test: extend Task 5's suite + a public-order combo test

**Interfaces:**
- Consumes: `resolveOrderCombos`, `recomputeAutoCombos`

- [ ] **Step 1: Find every recompute + offer-apply site**

Run:
```bash
grep -n "recomputeAppliedOffer\|resolveAppliedOffer\|settleAppliedOffer\|appliedOffer" server/src/controllers/order.controller.js server/src/controllers/public.controller.js server/src/controllers/table.controller.js
```
List each call site — each is a place combos must be resolved/recomputed too.

- [ ] **Step 2: Write failing tests**

Add a public-order combo test (PWA path) asserting `appliedCombos` is stored and `total` reflects the stacked discount, mirroring Task 5's assertions. Add a void test: punch a 4-pizza combo, void one pizza, assert `appliedCombos` becomes `[]` and `total` rises back to the 3-pizza sum.

- [ ] **Step 3: Implement — settle path**

In `settleCounterOrder`, beside `settleAppliedOffer` resolution, call `resolveOrderCombos(restaurantId, liveItems)`, add to the discount, persist `appliedCombos`, and bump usage (mirror Task 5, line ~3178).

- [ ] **Step 4: Implement — void/edit recompute**

Everywhere `recomputeAppliedOffer(order)` is awaited (void, decrement, edit-order), add `await recomputeAutoCombos(order)` immediately after, then re-run the order's total via the same `computeSessionBill` path already used there.

- [ ] **Step 5: Implement — PWA + dine-in**

In `public.controller.js` place-order, after `resolveAppliedOffer` (line ~2883), add `resolveOrderCombos(restaurantId, itemsOut)`, fold into the discount, persist `appliedCombos`, bump usage. In the price-preview endpoint, return `appliedCombos` + combo total so the PWA can show it. Apply the same to `table.controller.js` settle.

- [ ] **Step 6: Run all affected suites**

Run: `cd server && MONGOMS_ARCH=arm64 node --test --test-concurrency=1 src/controllers/*order*.test.js src/controllers/public*.test.js src/controllers/table*.test.js src/services/*.test.js`
Expected: all PASS.

- [ ] **Step 7: Commit**

```bash
git add -A server/src
git commit -m "feat(offers): auto-combos on settle, void/edit, PWA + dine-in paths"
```

---

### Task 7: Client pure mirror `autoCombos.js` + parity test

**Files:**
- Create: `client/src/pages/owner/spotmap/autoCombos.js`
- Test: `client/src/pages/owner/spotmap/__tests__/autoCombos.test.js`

**Interfaces:**
- Produces: `resolveAutoCombos(comboOffers, items)` — byte-identical logic to the server export, no imports.

- [ ] **Step 1: Write the failing parity test**

Create `client/src/pages/owner/spotmap/__tests__/autoCombos.test.js` with the same fixtures + assertions as Task 1's server test (copy the `describe` body; import from `../autoCombos.js`). This guarantees mirror parity by shared expectations.

- [ ] **Step 2: Run to verify it fails**

Run (nvm node 22 x64): `cd client && npx vitest run src/pages/owner/spotmap/__tests__/autoCombos.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the mirror**

Create `client/src/pages/owner/spotmap/autoCombos.js` — copy the exact body of the server `resolveAutoCombos` (Task 1, Step 3) as a standalone `export function resolveAutoCombos(...) { ... }`. Add a header comment: `// Pure client mirror of server/src/services/offer.service.js#resolveAutoCombos — keep in sync.`

- [ ] **Step 4: Run to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/autoCombos.test.js`
Expected: PASS (8 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/spotmap/autoCombos.js client/src/pages/owner/spotmap/__tests__/autoCombos.test.js
git commit -m "feat(offers): client mirror resolveAutoCombos + parity tests"
```

---

### Task 8: `OrderScreen` — combos auto-apply, stop overwriting the offer slot

**Files:**
- Modify: `client/src/pages/owner/spotmap/OrderScreen.jsx` (combo-add handler ~1251-1274; cart preview ~1508/1882; punch payload — no change needed)
- Test: extend `client/src/pages/owner/spotmap/__tests__/orderScreenOffers.test.jsx`

**Interfaces:**
- Consumes: `resolveAutoCombos` from `./autoCombos.js`

- [ ] **Step 1: Write the failing test**

In `orderScreenOffers.test.jsx`, add a test: render OrderScreen with two combo offers whose items are added, assert the cart shows **both** combo discount lines and `selectedOfferId` is not set to a combo. (Follow the file's existing render + query helpers.)

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/orderScreenOffers.test.jsx`
Expected: FAIL.

- [ ] **Step 3: Implement**

1. In the combo-add `onClick` (line ~1251), **remove** `setSelectedOfferId(row.offerId);` for the combo branch — combos no longer occupy the manual offer slot. Keep the item-adding loop and the "items no longer on menu" alerts. For non-combo offers (`%`/`fixed`/code) keep `setSelectedOfferId(row.offerId)`.
2. Add a memo computing auto-combos from the live cart:
```js
import { resolveAutoCombos } from './autoCombos.js';
// ...
const comboOffers = useMemo(
  () => (offers || []).filter((o) => o.type === 'combo'),
  [offers]);
const autoCombo = useMemo(
  () => resolveAutoCombos(comboOffers, cart.map((c) => ({ menuItemId: c.menuItemId, price: c.price, quantity: c.quantity }))),
  [comboOffers, cart]);
```
(Match the actual cart line shape/field names in this file.)
3. In the cart summary (near the existing `selectedOfferRow` render, ~1508 and ~1882), render one line per `autoCombo.appliedCombos` (label + `−₹discountAmount`) above the manual-offer line, and subtract `autoCombo.totalDiscount` in the displayed total.

- [ ] **Step 4: Run to verify it passes**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/orderScreenOffers.test.jsx src/pages/owner/spotmap/__tests__/*.test.jsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/spotmap/OrderScreen.jsx client/src/pages/owner/spotmap/__tests__/orderScreenOffers.test.jsx
git commit -m "feat(offers): OrderScreen auto-applies stacked combos in preview"
```

---

### Task 9: Render `appliedCombos[]` on all display surfaces

**Files:**
- Modify: `client/src/pages/owner/spotmap/SettleSheet.jsx`, `client/src/pages/owner/OrderDetailDrawer.jsx`, `client/src/pages/owner/OrdersPage.jsx`, `customer-pwa/src/pages/customer/CartPage.jsx`
- Test: extend the nearest existing test for each (at minimum SettleSheet + OrderDetailDrawer)

**Interfaces:**
- Consumes: `order.appliedCombos[]` from the API

- [ ] **Step 1: Write failing tests**

For SettleSheet and OrderDetailDrawer, add a test rendering an order with `appliedCombos: [{ label:'4 Pizza', discountAmount:141 }]` and assert the label + `−₹141` appear.

- [ ] **Step 2: Run to verify they fail**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/*ettle* src/pages/owner/__tests__/*OrderDetail*`
Expected: FAIL.

- [ ] **Step 3: Implement**

In each of the four files, wherever `appliedOffer` (label + discount) is already rendered, add a sibling block that maps `order.appliedCombos || []` to one line each (`{c.label}` … `−₹{c.discountAmount}`). Keep the existing `appliedOffer` render for the manual promo. Use the file's existing rupee formatter and inline SVG icon conventions — no emoji.

- [ ] **Step 4: Run to verify they pass**

Run: `cd client && npx vitest run` (owner + spotmap suites) and `cd customer-pwa && npx vitest run` (cart suite).
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src customer-pwa/src
git commit -m "feat(offers): render stacked combo lines on settle/order/cart surfaces"
```

---

## Verification (whole feature)

- [ ] Server: `cd server && MONGOMS_ARCH=arm64 node --test --test-concurrency=1 src/services/*.test.js src/controllers/*order*.test.js src/controllers/public*.test.js` → all PASS.
- [ ] Client: `cd client && npx vitest run` (node 22 x64) → all PASS.
- [ ] PWA: `cd customer-pwa && npx vitest run` → all PASS.
- [ ] Manual smoke on Sip & Kush only (the sole non-live store): punch the 9 Teas-style cart (4 pizzas + burger combo + coffee+momos), confirm bill = subtotal − 141 − 46, combos shown as separate lines, and voiding one pizza restores that combo's price.
- [ ] Confirm no `origin/main` push; feature branch pushed to its own remote at checkpoint.

## Self-Review Notes

- **Spec coverage:** allocator (T1) · schema + cache + wrapper (T2) · recompute (T3) · session bill (T4) · counter/Fast POS (T5) · settle/void/PWA/dine-in every-source (T6) · client mirror + parity (T7) · POS preview (T8) · display surfaces (T9). Manual-promo XOR unchanged (T5/T6 leave `appliedOffer` path intact). No migration (additive schema).
- **Greedy allocation** matches the spec's documented rule; determinism via saving-desc-then-offerId ordering.
- **Money rounding** to 2 dp in the allocator and cap-at-subtotal in session bill.
