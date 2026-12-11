# Cafe/QSR Spot-Map — Phase 3 (Extra Charges + Customizable Bill) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add owner-configurable extra charges (preset + ad-hoc, auto-applied to takeaway/counter) and round-off to cafe/QSR orders and bills, persisted on the order, flowing through the bill math and onto the printed/PDF bill — with a customizable bill layout (toggle which lines print).

**Architecture:** `computeBill` gains `charges` + round-off; `computeSessionBill` threads them from `Order.charges`. Preset charge types live on `Restaurant.settings.charges[]`; the printed-bill toggles on `Restaurant.settings.billLayout`. `createManualOrder` applies auto/passed charges + round-off and persists `Order.charges`/`roundOff`. The PDF and ESC/POS bills render the charge + round-off lines, gated by `billLayout`. The spot-map punch cart gets an "Add charge" affordance; an owner settings page manages charge types + bill toggles.

**Tech Stack:** Node ESM + Express + Mongoose (`node --test` + mongodb-memory-server); React + Vite + Vitest.

## Global Constraints

- **ES modules** throughout server. **Server DB tests** prefix `MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod`.
- **Client tests:** Vitest from `client/`, node 22 x64.
- **No emoji in UI — real inline `<svg>` icons only.**
- **Charge model (embedded, no new collection):** preset types on `Restaurant.settings.charges[]` = `{ name, type: 'flat'|'percent', value, autoApplyTo: 'none'|'takeaway'|'delivery'|'all', enabled }`. Per-order applied charges on `Order.charges[]` = `{ name, amount, source: 'preset'|'adhoc', chargeId? }`.
- **Charge math:** charges are added to the taxable base (so GST "follows the food rate" per spec §9): `taxable = max(0, subtotal − offerDiscount − manualDiscount) + chargesTotal`; GST on `taxable`; `grandTotal = round(taxable + gst)`; `roundOff = round(...) − (taxable+gst)`. A `percent` preset is computed on the post-discount item subtotal.
- **Round-off:** nearest ₹1 (`Math.round`).
- **Auto-apply:** presets with `autoApplyTo` matching the order's type (`takeaway`/`counter` → 'takeaway'; 'all' → always) are applied automatically at creation; still removable/overridable via the passed `charges`.
- **Customizable bill:** `Restaurant.settings.billLayout` = `{ showLogo, showGSTIN, showCustomerInfo, showCharges, showRoundOff, customFooter }` (booleans default true, footer string). PDF + ESC/POS respect them.
- **Additive + flag-aligned:** charges/bill features are part of the spot-map experience; the charges engine + schema are additive (default empty/zero → no behaviour change when unused). The spot-map "Add charge" UI lives in `ItemGridCart` (already flag-gated by `spotMapOrdering`).
- **Backward-compat:** `charges` defaults `[]`, `roundOff` defaults `0`; existing orders/bills are unaffected (chargesTotal 0, roundOff 0 → identical totals).

---

## File Structure

**Server — modify:**
- `server/src/shared/billingMath.js` — `computeBill` gains charges + round-off
- `server/src/services/sessionBill.service.js` — thread charges/roundOff from orders
- `server/src/models/Order.js` — `charges[]` + `roundOff`
- `server/src/models/Restaurant.js` — `settings.charges[]` + `settings.billLayout`
- `server/src/controllers/restaurant.controller.js` — `patchMe` validates charges + billLayout
- `server/src/controllers/order.controller.js` — `createManualOrder` applies charges + round-off
- `server/src/services/invoice.service.js` — render charges + round-off (billLayout-gated)
- `server/src/services/printer.service.js` — ESC/POS charges + round-off (billLayout-gated)
- Tests alongside each.

**Client — modify:**
- `client/src/pages/owner/spotmap/ItemGridCart.jsx` — Add-charge affordance + totals + punch payload
- `client/src/api/orders.js` — (charges ride in the existing punch payload; no new endpoint)
- A settings page/component for charge types + bill toggles (under `client/src/pages/owner/`)

---

## Task 1: `computeBill` — charges + round-off

**Files:**
- Modify: `server/src/shared/billingMath.js`
- Modify: `server/src/shared/billingMath.test.js`

**Interfaces:**
- Produces: `computeBill({ items, gstRatePercent, manualDiscount, offerDiscounts, charges })` where `charges` = `[{ name, amount }]`. Return shape gains `chargesTotal` (sum of charge amounts, ≥0), and `grandTotal` is rounded to nearest ₹1 with `roundOff` = rounded − exact. `taxableAmount` includes `chargesTotal`.

- [ ] **Step 1: Write the failing tests** (append to `billingMath.test.js`)

```javascript
test('computeBill — flat charge added to taxable, taxed, rounded', () => {
  const r = computeBill({ items: [{ name: 'Tea', qty: 1, unitPrice: 100 }], gstRatePercent: 5, charges: [{ name: 'Container', amount: 10 }] });
  assert.equal(r.subtotal, 100);
  assert.equal(r.chargesTotal, 10);
  assert.equal(r.taxableAmount, 110);          // 100 + 10 charge
  assert.equal(r.gstAmount, 5.5);              // 5% of 110
  assert.equal(r.grandTotal, 116);             // round(115.5)
  assert.equal(r.roundOff, 0.5);               // 116 - 115.5
});

test('computeBill — no charges leaves totals unchanged (round to nearest rupee)', () => {
  const r = computeBill({ items: [{ name: 'X', qty: 1, unitPrice: 100 }], gstRatePercent: 5 });
  assert.equal(r.chargesTotal, 0);
  assert.equal(r.grandTotal, 105);
  assert.equal(r.roundOff, 0);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && node --test src/shared/billingMath.test.js`
Expected: FAIL — `chargesTotal`/`roundOff` undefined; `grandTotal` not rounded.

- [ ] **Step 3: Implement charges + round-off in `computeBill`**

In `server/src/shared/billingMath.js`, add `charges = []` to the destructured params, then compute `chargesTotal` and fold it into the taxable base and round the grand total. Replace the taxable/gst/grandTotal computation + return so it reads:
```javascript
export function computeBill({
  items = [],
  gstRatePercent = 0,
  manualDiscount = null,
  offerDiscounts = [],
  charges = [],
} = {}) {
  const subtotal = items.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.unitPrice) || 0), 0);
  const offerDiscountAmount = (offerDiscounts || []).reduce((s, o) => s + (Number(o.amount) || 0), 0);
  const afterOffers = Math.max(0, subtotal - offerDiscountAmount);
  let manualDiscountAmount = 0;
  if (manualDiscount) {
    if (manualDiscount.type === 'percent') manualDiscountAmount = Math.round(afterOffers * (Number(manualDiscount.value) || 0)) / 100;
    else manualDiscountAmount = Number(manualDiscount.value) || 0;
    manualDiscountAmount = Math.min(manualDiscountAmount, afterOffers);
  }
  const chargesTotal = (charges || []).reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const taxableAmount = Math.max(0, afterOffers - manualDiscountAmount) + chargesTotal;
  const gstAmount = Math.round(taxableAmount * (Number(gstRatePercent) || 0)) / 100;
  const exactGrand = taxableAmount + gstAmount;
  const grandTotal = Math.round(exactGrand);
  const roundOff = Math.round((grandTotal - exactGrand) * 100) / 100;
  return { subtotal, offerDiscountAmount, manualDiscountAmount, chargesTotal, taxableAmount, gstAmount, roundOff, grandTotal };
}
```
> Keep the existing exported function name + the existing return keys (`subtotal`, `offerDiscountAmount`, `manualDiscountAmount`, `taxableAmount`, `gstAmount`, `grandTotal`); this adds `chargesTotal` + `roundOff`. If the current body computes manual discount differently, preserve that exact behaviour and only add the charges + rounding — re-run the pre-existing tests to confirm no drift (Step 4).

- [ ] **Step 4: Run tests to verify they pass (incl. pre-existing)**

Run: `cd server && node --test src/shared/billingMath.test.js`
Expected: PASS — all pre-existing discount tests + the 2 new charge tests. (If a pre-existing test now fails because it expected an un-rounded grand total, update that test's expectation to the nearest-rupee value and note it in the report — round-off is the intended new behaviour per spec §9.)

- [ ] **Step 5: Commit**

```bash
git add server/src/shared/billingMath.js server/src/shared/billingMath.test.js
git commit -m "feat(charges): computeBill supports charges + nearest-rupee round-off"
```

---

## Task 2: `computeSessionBill` — thread charges + round-off

**Files:**
- Modify: `server/src/services/sessionBill.service.js`
- Modify: `server/src/services/sessionBill.service.test.js`

**Interfaces:**
- Consumes: `computeBill` (Task 1).
- Produces: `computeSessionBill(session, orders, gstRatePercent)` return shape gains `charges` (flat list `[{ name, amount }]` collected from every non-cancelled order's `order.charges`), `chargesTotal`, and `roundOff`; `grandTotal` is the rounded total. Existing keys unchanged.

- [ ] **Step 1: Write the failing test** (append to `sessionBill.service.test.js`)

```javascript
test('computeSessionBill includes order charges + round-off', () => {
  const session = { manualDiscount: undefined };
  const orders = [{ items: [{ quantity: 1, price: 100 }], charges: [{ name: 'Packaging', amount: 10 }] }];
  const bill = computeSessionBill(session, orders, 5);
  assert.equal(bill.chargesTotal, 10);
  assert.deepEqual(bill.charges, [{ name: 'Packaging', amount: 10 }]);
  assert.equal(bill.grandTotal, 116); // round(110 + 5.5)
  assert.equal(bill.roundOff, 0.5);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/sessionBill.service.test.js`
Expected: FAIL — `chargesTotal`/`charges`/`roundOff` absent; grandTotal not rounded.

- [ ] **Step 3: Thread charges through `computeSessionBill`**

In `server/src/services/sessionBill.service.js`, collect charges from the orders and pass them into `computeBill`, then surface them in the return. Where it builds the `items` and calls `computeBill(...)`, add:
```javascript
  const charges = [];
  for (const o of orders || []) {
    if (o?.status === 'cancelled') continue;
    for (const c of o.charges || []) charges.push({ name: c.name, amount: Number(c.amount) || 0 });
  }
```
Pass `charges` into the `computeBill({ ... })` call, and add `charges`, `chargesTotal: bill.chargesTotal`, `roundOff: bill.roundOff` to the returned object. The existing CGST/SGST split should be computed on `bill.taxableAmount` (which now includes charges) — keep the existing split formula but ensure it uses the taxable value that includes charges, and set `grandTotal` to `bill.grandTotal` (rounded).

> If `computeSessionBill` currently computes its own `grandTotal`/`taxableValue` rather than taking them from `computeBill`, update those to include `chargesTotal` and use the rounded `bill.grandTotal`, and keep `cgstAmount + sgstAmount === totalTax`. Re-run the file's existing tests (Step 4) to confirm no regression beyond the intended round-off.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && node --test src/services/sessionBill.service.test.js`
Expected: PASS — new test + existing (adjust any existing expectation that changes only due to nearest-rupee rounding; note in report).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/sessionBill.service.js server/src/services/sessionBill.service.test.js
git commit -m "feat(charges): computeSessionBill threads order charges + round-off"
```

---

## Task 3: Order schema — `charges[]` + `roundOff`

**Files:**
- Modify: `server/src/models/Order.js`
- Test: `server/src/controllers/orderCharges.test.js`

**Interfaces:**
- Produces: `Order.charges` = `[{ name, amount, source: 'preset'|'adhoc', chargeId? }]` (default `[]`); `Order.roundOff` (Number, default 0).

- [ ] **Step 1: Write the failing test**

```javascript
// server/src/controllers/orderCharges.test.js
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('Order charges schema', () => {
  let mongoServer, Order;
  before(async () => { mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mongoServer.getUri()); Order = (await import('../models/Order.js')).default; });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('charges default [] and roundOff default 0', async () => {
    const o = await Order.create({ restaurantId: new mongoose.Types.ObjectId(), orderType: 'counter', orderNumber: 'O1', items: [{ name: 'T', quantity: 1, price: 100 }], subtotal: 100, total: 100 });
    assert.deepEqual(o.charges, []);
    assert.equal(o.roundOff, 0);
  });
  test('persists a charge entry', async () => {
    const o = await Order.create({ restaurantId: new mongoose.Types.ObjectId(), orderType: 'counter', orderNumber: 'O2', items: [{ name: 'T', quantity: 1, price: 100 }], subtotal: 100, total: 110, charges: [{ name: 'Container', amount: 10, source: 'preset' }], roundOff: 0 });
    assert.equal(o.charges[0].name, 'Container');
    assert.equal(o.charges[0].source, 'preset');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/orderCharges.test.js`
Expected: FAIL — `charges` is undefined (field absent).

- [ ] **Step 3: Add the fields**

In `server/src/models/Order.js`, after `deliveryCharge: { type: Number, default: 0 },`:
```javascript
    charges: {
      type: [{
        _id: false,
        name: { type: String, required: true },
        amount: { type: Number, required: true },
        source: { type: String, enum: ['preset', 'adhoc'], default: 'adhoc' },
        chargeId: { type: Schema.Types.ObjectId },
      }],
      default: [],
    },
    roundOff: { type: Number, default: 0 },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/orderCharges.test.js`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Order.js server/src/controllers/orderCharges.test.js
git commit -m "feat(charges): Order.charges[] + roundOff fields"
```

---

## Task 4: Restaurant settings — `charges[]` + `billLayout` + validated `patchMe`

**Files:**
- Modify: `server/src/models/Restaurant.js` (`settings`)
- Modify: `server/src/controllers/restaurant.controller.js` (`patchMe`)
- Test: `server/src/controllers/settingsCharges.test.js`

**Interfaces:**
- Produces: `Restaurant.settings.charges[]` = `[{ name, type: 'flat'|'percent', value, autoApplyTo: 'none'|'takeaway'|'delivery'|'all', enabled }]` and `Restaurant.settings.billLayout` = `{ showLogo, showGSTIN, showCustomerInfo, showCharges, showRoundOff, customFooter }`. `patchMe` accepts + validates these in the settings merge.

- [ ] **Step 1: Write the failing test**

```javascript
// server/src/controllers/settingsCharges.test.js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('patchMe charges + billLayout', () => {
  let mongoServer, Restaurant, patchMe;
  before(async () => { mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mongoServer.getUri()); Restaurant = (await import('../models/Restaurant.js')).default; ({ patchMe } = await import('./restaurant.controller.js')); });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Restaurant.deleteMany({}); });
  function res() { return { code: 200, body: null, status(c){this.code=c;return this;}, json(b){this.body=b;return this;} }; }

  test('saves a valid preset charge + billLayout toggle', async () => {
    const r = await Restaurant.create({ name: 'R', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe' });
    const req = { user: { restaurantId: r._id.toString() }, body: { settings: { charges: [{ name: 'Container', type: 'flat', value: 10, autoApplyTo: 'takeaway' }], billLayout: { showCharges: false } } } };
    await patchMe(req, res(), (e) => { if (e) throw e; });
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(fresh.settings.charges[0].name, 'Container');
    assert.equal(fresh.settings.charges[0].type, 'flat');
    assert.equal(fresh.settings.billLayout.showCharges, false);
  });
  test('drops an invalid charge type', async () => {
    const r = await Restaurant.create({ name: 'R2', owner: { name: 'O', email: 'o2@x.c', phone: '2', passwordHash: 'h' }, segment: 'cafe' });
    const req = { user: { restaurantId: r._id.toString() }, body: { settings: { charges: [{ name: 'Bad', type: 'bogus', value: 5 }] } } };
    await patchMe(req, res(), (e) => { if (e) throw e; });
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal((fresh.settings.charges || []).length, 0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/settingsCharges.test.js`
Expected: FAIL — fields absent / no validation (invalid type would persist or schema rejects).

- [ ] **Step 3: Add the schema**

In `server/src/models/Restaurant.js` `settings`, after the `expenses` block, add:
```javascript
      charges: {
        type: [{
          _id: false,
          name: { type: String, required: true },
          type: { type: String, enum: ['flat', 'percent'], default: 'flat' },
          value: { type: Number, required: true },
          autoApplyTo: { type: String, enum: ['none', 'takeaway', 'delivery', 'all'], default: 'none' },
          enabled: { type: Boolean, default: true },
        }],
        default: [],
      },
      billLayout: {
        showLogo: { type: Boolean, default: true },
        showGSTIN: { type: Boolean, default: true },
        showCustomerInfo: { type: Boolean, default: true },
        showCharges: { type: Boolean, default: true },
        showRoundOff: { type: Boolean, default: true },
        customFooter: { type: String, default: '' },
      },
```

- [ ] **Step 4: Validate in `patchMe`**

In `server/src/controllers/restaurant.controller.js` `patchMe`, where it merges `req.body.settings`, sanitize `charges` and `billLayout` before the merge:
```javascript
    if (req.body.settings && typeof req.body.settings === 'object') {
      const incoming = { ...req.body.settings };
      if (Array.isArray(incoming.charges)) {
        incoming.charges = incoming.charges
          .filter((c) => c && typeof c.name === 'string' && c.name.trim()
            && ['flat', 'percent'].includes(c.type) && Number.isFinite(Number(c.value)))
          .map((c) => ({
            name: c.name.trim(), type: c.type, value: Number(c.value),
            autoApplyTo: ['none', 'takeaway', 'delivery', 'all'].includes(c.autoApplyTo) ? c.autoApplyTo : 'none',
            enabled: c.enabled !== false,
          }));
      }
      if (incoming.billLayout && typeof incoming.billLayout === 'object') {
        const bl = incoming.billLayout; const out = {};
        for (const k of ['showLogo', 'showGSTIN', 'showCustomerInfo', 'showCharges', 'showRoundOff']) {
          if (typeof bl[k] === 'boolean') out[k] = bl[k];
        }
        if (typeof bl.customFooter === 'string') out.customFooter = bl.customFooter.slice(0, 200);
        incoming.billLayout = { ...(current?.settings?.billLayout || {}), ...out };
      }
      updates.settings = { ...(current?.settings || {}), ...incoming };
    }
```
(Match the function's existing `current`/`updates` variable names — adapt if they differ. The point: charges array is filtered to valid entries, billLayout to known boolean keys + footer.)

- [ ] **Step 5: Run test to verify it passes**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/settingsCharges.test.js`
Expected: PASS (2 tests). Confirm `node --check src/controllers/restaurant.controller.js`.

- [ ] **Step 6: Commit**

```bash
git add server/src/models/Restaurant.js server/src/controllers/restaurant.controller.js server/src/controllers/settingsCharges.test.js
git commit -m "feat(charges): settings.charges[] + billLayout with validated patchMe"
```

---

## Task 5: `createManualOrder` — apply charges + round-off + persist

**Files:**
- Modify: `server/src/controllers/order.controller.js` (`createManualOrder`)
- Test: `server/src/controllers/createManualOrder.charges.test.js`

**Interfaces:**
- Consumes: `Restaurant.settings.charges`, the order's type.
- Produces: `createManualOrder` builds `order.charges` from (a) presets whose `autoApplyTo` matches the order (counter/takeaway → 'takeaway'; 'all' → always) and (b) any `req.body.charges` ad-hoc entries `[{ name, amount }]`; computes `chargesTotal` (percent presets on the item subtotal), sets `order.charges`, `order.roundOff`, and `order.total = round(subtotal + chargesTotal + ... )` using the same nearest-rupee rule. (GST-inclusive total handling stays as the controller already does it; charges add to `total`.)

- [ ] **Step 1: Write the failing test**

```javascript
// server/src/controllers/createManualOrder.charges.test.js — DB-backed, calls createManualOrder with a seeded Restaurant + Table.
// (mirror the existing createManualOrder.billing.test.js setup: seed Restaurant with settings.charges, a Table, a MenuItem; call createManualOrder with orderType counter.)
// Assertions:
//  - a takeaway/counter order auto-applies a preset charge (autoApplyTo 'takeaway') → order.charges has it, total includes it
//  - an ad-hoc charge passed in req.body.charges is persisted
//  - order.roundOff is set so total is an integer
```
> Implementer: model this test on `server/src/controllers/createManualOrder.billing.test.js` (same seeding + req shape). Seed `Restaurant.settings.charges = [{ name: 'Container', type: 'flat', value: 10, autoApplyTo: 'takeaway', enabled: true }]`. Assert: after `createManualOrder` for a counter order, the created order's `charges` contains `Container` (source 'preset'), `total` includes the 10, and `roundOff` makes `total` an integer. Add a second assertion for a passed ad-hoc charge `req.body.charges=[{name:'Tip',amount:7}]` persisting with source 'adhoc'.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/createManualOrder.charges.test.js`
Expected: FAIL — no charges applied; `order.charges` empty.

- [ ] **Step 3: Apply charges in `createManualOrder`**

In `createManualOrder`, just before building `orderData` (where `subtotal` is known and near the existing `billing` handling), add:
```javascript
    // Phase 3: assemble extra charges (auto-applied presets + ad-hoc), compute round-off.
    const orderTypeForCharge = isCounter ? 'takeaway' : 'dine_in';
    const presetCharges = (restaurant.settings?.charges || [])
      .filter((c) => c.enabled !== false && (c.autoApplyTo === 'all' || c.autoApplyTo === orderTypeForCharge))
      .map((c) => ({
        name: c.name,
        amount: c.type === 'percent' ? Math.round(subtotal * (Number(c.value) || 0)) / 100 : (Number(c.value) || 0),
        source: 'preset',
      }));
    const adhocCharges = Array.isArray(req.body?.charges)
      ? req.body.charges
          .filter((c) => c && typeof c.name === 'string' && c.name.trim() && Number(c.amount) > 0)
          .map((c) => ({ name: c.name.trim(), amount: Number(c.amount), source: 'adhoc' }))
      : [];
    const orderCharges = [...presetCharges, ...adhocCharges];
    const chargesTotal = orderCharges.reduce((s, c) => s + c.amount, 0);
    const exactTotal = subtotal + chargesTotal;
    const roundedTotal = Math.round(exactTotal);
    const roundOff = Math.round((roundedTotal - exactTotal) * 100) / 100;
```
Then in the `orderData` object change `total: subtotal,` to:
```javascript
      total: roundedTotal,
      charges: orderCharges,
      roundOff,
```
(`subtotal`, `isCounter`, `restaurant`, `req` are already in scope. Note: this matches the controller's existing GST-exclusive `total = subtotal` convention — charges add on top; GST display is handled at bill time by computeSessionBill.)

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/createManualOrder.charges.test.js`
Expected: PASS. Also run `src/controllers/createManualOrder.billing.test.js` → still green (no-regression).

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/order.controller.js server/src/controllers/createManualOrder.charges.test.js
git commit -m "feat(charges): createManualOrder applies preset + ad-hoc charges + round-off"
```

---

## Task 6: Invoice PDF — charges + round-off, billLayout-gated

**Files:**
- Modify: `server/src/services/invoice.service.js`
- Test: `server/src/services/invoice.charges.test.js`

**Interfaces:**
- Consumes: `billSummary` now carries `charges`/`chargesTotal`/`roundOff` (from `computeSessionBill`); `restaurant.settings.billLayout`.
- Produces: `generateInvoicePdf` renders a line per charge + a Round-off line, between the discounts and the GST block, **only when** `restaurant.settings.billLayout?.showCharges !== false` (charges) / `showRoundOff !== false` (round-off). Footer uses `billLayout.customFooter` when set.

- [ ] **Step 1: Write the failing test**

```javascript
// server/src/services/invoice.charges.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { generateInvoicePdf } from './invoice.service.js';
import { pdfContainsText } from './_pdfTestUtil.js';

describe('invoice charges rendering', () => {
  const base = {
    restaurant: { name: 'Cafe', state: 'MH', settings: { billLayout: { showCharges: true, showRoundOff: true } } },
    table: { tableNumber: 1 }, orders: [{ orderNumber: 'O1', items: [{ name: 'Tea', quantity: 1, price: 100 }] }],
    gstBreakdown: { taxableValue: 110, cgstPercent: 2.5, sgstPercent: 2.5, cgstAmount: 2.75, sgstAmount: 2.75, totalTax: 5.5, grandTotal: 116 },
    invoiceNumber: '000001',
    billSummary: { rawSubtotal: 100, offerDiscountTotal: 0, manualDiscountAmount: 0, charges: [{ name: 'Container', amount: 10 }], chargesTotal: 10, roundOff: 0.5 },
  };

  test('renders the charge line + round-off when billLayout allows', async () => {
    const buf = await generateInvoicePdf(base);
    assert.ok(await pdfContainsText(buf, 'Container'));
    assert.ok(await pdfContainsText(buf, 'Round'));
  });
  test('hides charges when showCharges false', async () => {
    const hidden = { ...base, restaurant: { ...base.restaurant, settings: { billLayout: { showCharges: false } } } };
    const buf = await generateInvoicePdf(hidden);
    assert.equal(await pdfContainsText(buf, 'Container'), false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/invoice.charges.test.js`
Expected: FAIL — no "Container"/"Round" rendered.

- [ ] **Step 3: Render charges + round-off (billLayout-gated)**

In `server/src/services/invoice.service.js` `generateInvoicePdf`, after the discount lines and **before** the `Taxable`/GST block, add (using the same `doc.text(label, col3, y)` / `doc.text(amount, col4, y)` pattern already in the file):
```javascript
  const layout = restaurant.settings?.billLayout || {};
  if (billSummary && layout.showCharges !== false && Array.isArray(billSummary.charges) && billSummary.charges.length) {
    for (const ch of billSummary.charges) {
      doc.moveDown(0.3); y = doc.y;
      doc.text(`${ch.name}:`, col3, y);
      doc.text('₹' + Number(ch.amount).toFixed(2), col4, y);
    }
  }
```
And after the grand total (or alongside it), when `layout.showRoundOff !== false && billSummary?.roundOff` is non-zero, render a `Round off: ₹X.XX` line. If `layout.customFooter` is a non-empty string, print it in the footer area where the existing footer text is emitted.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/invoice.charges.test.js`
Expected: PASS (2 tests). Run `src/services/invoice.b2b.test.js` → still green.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/invoice.service.js server/src/services/invoice.charges.test.js
git commit -m "feat(charges): invoice PDF renders charges + round-off (billLayout-gated)"
```

---

## Task 7: ESC/POS bill — charges + round-off, billLayout-gated

**Files:**
- Modify: `server/src/services/printer.service.js` (`buildEscPosSessionInvoice`)
- Test: `server/src/services/escposCharges.test.js`

**Interfaces:**
- Consumes: same `billSummary` (charges/roundOff) + `restaurant.settings.billLayout`.
- Produces: `buildEscPosSessionInvoice` emits a `<name>: ₹X` line per charge + `Round off: ₹X` before `GRAND TOTAL`, gated by `billLayout.showCharges`/`showRoundOff`.

- [ ] **Step 1: Write the failing test**

```javascript
// server/src/services/escposCharges.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildEscPosSessionInvoice } from './printer.service.js';

describe('escpos charges', () => {
  const args = {
    restaurant: { name: 'Cafe', settings: { currency: '₹', billLayout: { showCharges: true, showRoundOff: true } } },
    table: { tableNumber: 1 }, orders: [{ orderNumber: 'O1', items: [{ name: 'Tea', quantity: 1, price: 100 }] }],
    gstBreakdown: { taxableValue: 110, cgstPercent: 2.5, sgstPercent: 2.5, cgstAmount: 2.75, sgstAmount: 2.75, totalTax: 5.5, grandTotal: 116 },
    billSummary: { rawSubtotal: 100, charges: [{ name: 'Container', amount: 10 }], chargesTotal: 10, roundOff: 0.5 },
    invoiceNumber: '000001',
  };
  test('includes the charge line', () => {
    const buf = buildEscPosSessionInvoice(args);
    assert.ok(buf.toString('utf8').includes('Container'));
  });
  test('omits charge when showCharges false', () => {
    const buf = buildEscPosSessionInvoice({ ...args, restaurant: { ...args.restaurant, settings: { currency: '₹', billLayout: { showCharges: false } } } });
    assert.equal(buf.toString('utf8').includes('Container'), false);
  });
});
```
> Implementer: confirm `buildEscPosSessionInvoice`'s exact argument signature (it may take a single options object or positional args) from the existing code and adapt the test's call to match; keep the two assertions.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/escposCharges.test.js`
Expected: FAIL — "Container" not in output.

- [ ] **Step 3: Emit charges + round-off lines**

In `buildEscPosSessionInvoice`, between the discount lines and the `Taxable` line, add:
```javascript
  const layout = restaurant.settings?.billLayout || {};
  if (billSummary && layout.showCharges !== false && Array.isArray(billSummary.charges)) {
    for (const ch of billSummary.charges) {
      parts.push(bufLine(`${ch.name}: ${sym}${Number(ch.amount).toFixed(2)}`));
    }
  }
```
and before `GRAND TOTAL`, when `layout.showRoundOff !== false && billSummary?.roundOff`, push `bufLine('Round off: ' + sym + Number(billSummary.roundOff).toFixed(2))`. (Use the file's existing `sym`, `parts`, `bufLine` locals.)

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/escposCharges.test.js`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/printer.service.js server/src/services/escposCharges.test.js
git commit -m "feat(charges): ESC/POS bill renders charges + round-off (billLayout-gated)"
```

---

## Task 8: Spot-map cart — "Add charge" + totals + punch payload

**Files:**
- Modify: `client/src/pages/owner/spotmap/ItemGridCart.jsx`
- Test: `client/src/pages/owner/spotmap/__tests__/ItemGridChargeUI.test.jsx`

**Interfaces:**
- Consumes: `restaurant.settings.charges` (preset list — pass as a `presetCharges` prop, default `[]`); the existing punch POST.
- Produces: ItemGridCart shows an "Add charge" control — pick a preset (adds `{ name, amount }`) or enter an ad-hoc `{ name, amount }`; added charges list under the total with a remove (×); the displayed total includes charges; the punch payload includes `charges: [{ name, amount }]` (ad-hoc + chosen). Auto-apply of presets is server-side (Task 5), so the cart only sends user-added charges.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/spotmap/__tests__/ItemGridChargeUI.test.jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
vi.mock('../../../../api/axiosInstance.js', () => ({ default: { post: vi.fn(() => Promise.resolve({ data: { tokenNumber: 1 } })) } }));
import axios from '../../../../api/axiosInstance.js';
import ItemGridCart from '../ItemGridCart.jsx';

const menu = [{ _id: 'm1', name: 'Tea', price: 100, category: 'Drinks' }];
const presets = [{ name: 'Container', type: 'flat', value: 10, enabled: true }];

describe('ItemGridCart charges', () => {
  it('adds a preset charge into the punch payload', async () => {
    render(<ItemGridCart restaurantId="r1" menu={menu} favorites={menu} presetCharges={presets} target={{ tableId: 't1' }} onPunched={() => {}} />);
    fireEvent.click(screen.getByText('Tea'));
    fireEvent.click(screen.getByRole('button', { name: /add charge/i }));
    fireEvent.click(screen.getByRole('button', { name: /Container/ }));
    fireEvent.click(screen.getByRole('button', { name: /punch/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/orders/manual', expect.objectContaining({ charges: [{ name: 'Container', amount: 10 }] })));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/ItemGridChargeUI.test.jsx`
Expected: FAIL — no Add-charge control / payload lacks `charges`.

- [ ] **Step 3: Add the charges UI + payload**

In `client/src/pages/owner/spotmap/ItemGridCart.jsx`: accept `presetCharges = []` in props; add `const [charges, setCharges] = useState([])`; a small "Add charge" button that opens a list of `presetCharges` (each → `setCharges(c => [...c, { name: p.name, amount: p.type === 'percent' ? Math.round(itemsTotal * p.value)/100 : p.value }])`) plus an ad-hoc name+amount mini-form; render the added charges under the Total with a remove ×; include them in the displayed total (`total + sum(charges.amount)`); and in `punch()` add `if (charges.length) payload.charges = charges.map(c => ({ name: c.name, amount: c.amount }))`. Use inline-SVG icons from `./spotIcons.jsx` (PlusIcon, etc.) — no emoji. Wire `presetCharges` from `SpotMapPage` (read `useSpotMapData`/restaurant settings — pass through; default `[]`).

- [ ] **Step 4: Run test to verify it passes + build**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/ItemGridChargeUI.test.jsx` → PASS. Also re-run `src/pages/owner/spotmap/__tests__/ItemGridCart.test.jsx` → still green.
Run: `cd client && npm run build` → success.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/spotmap/ItemGridCart.jsx client/src/pages/owner/spotmap/__tests__/ItemGridChargeUI.test.jsx
git commit -m "feat(charges): spot-map cart Add-charge (preset + ad-hoc) in punch payload"
```

---

## Task 9: Owner settings UI — charge types + bill toggles

**Files:**
- Create: `client/src/components/owner/ChargesSettings.jsx`
- Modify: the owner Settings page (`client/src/pages/owner/SettingsPage.jsx`) to mount it
- Test: `client/src/components/owner/__tests__/ChargesSettings.test.jsx`

**Interfaces:**
- Consumes: `restaurant.settings.charges` + `restaurant.settings.billLayout`; PATCH `/restaurants/me` with `{ settings: { charges, billLayout } }`.
- Produces: `ChargesSettings` — list/add/remove preset charges (name, flat/percent, value, autoApplyTo) + a billLayout toggle group (showLogo/GSTIN/customer/charges/roundOff + footer text). Saves via the existing settings PATCH and reflects current values.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/components/owner/__tests__/ChargesSettings.test.jsx
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import ChargesSettings from '../ChargesSettings.jsx';

describe('ChargesSettings', () => {
  it('renders existing charges + bill toggles', () => {
    render(<ChargesSettings settings={{ charges: [{ name: 'Container', type: 'flat', value: 10, autoApplyTo: 'takeaway' }], billLayout: { showCharges: true } }} onSave={() => {}} />);
    expect(screen.getByDisplayValue('Container')).toBeInTheDocument();
    expect(screen.getByLabelText(/show charges/i)).toBeChecked();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/components/owner/__tests__/ChargesSettings.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Build `ChargesSettings`**

Create `client/src/components/owner/ChargesSettings.jsx` — a controlled component taking `{ settings, onSave }`. Render: a charges table (each row: name input, type select flat/percent, value input, autoApplyTo select none/takeaway/delivery/all, remove ×) + "Add charge" button; a bill-layout fieldset with labeled checkboxes (`aria-label` "Show charges" etc., bound to `billLayout.show*`) + a footer text input; a Save button calling `onSave({ charges, billLayout })`. Inline-SVG icons only, no emoji. Then mount `<ChargesSettings settings={restaurant.settings} onSave={(s) => patch settings via the page's existing save handler} />` in `SettingsPage.jsx` (use the page's existing PATCH `/restaurants/me` mechanism + refetch).

- [ ] **Step 4: Run test to verify it passes + build**

Run: `cd client && npx vitest run src/components/owner/__tests__/ChargesSettings.test.jsx` → PASS.
Run: `cd client && npm run build` → success.

- [ ] **Step 5: Commit**

```bash
git add client/src/components/owner/ChargesSettings.jsx client/src/pages/owner/SettingsPage.jsx client/src/components/owner/__tests__/ChargesSettings.test.jsx
git commit -m "feat(charges): owner settings UI for charge types + bill layout"
```

---

## Task 10: Phase 3 verification

**Files:** none (verification only).

- [ ] **Step 1: Server bill-math + charges + rendering suites** — `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/shared/billingMath.test.js src/services/sessionBill.service.test.js src/controllers/orderCharges.test.js src/controllers/settingsCharges.test.js src/controllers/createManualOrder.charges.test.js src/services/invoice.charges.test.js src/services/escposCharges.test.js` → all pass.
- [ ] **Step 2: No-regression on billing/invoice** — `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/createManualOrder.billing.test.js src/controllers/markBillDone.billing.test.js src/services/invoice.b2b.test.js src/services/gstReport.service.test.js` → all pass (round-off may shift a grand total by <₹1; update any expectation that changed only for that reason and note it).
- [ ] **Step 3: Client charges suites + build** — `cd client && npx vitest run src/pages/owner/spotmap src/components/owner/__tests__/ChargesSettings.test.jsx` → pass; `npm run build` → success.
- [ ] **Step 4: Manual smoke (deploy note):** owner adds a "Container ₹10, auto-apply takeaway" charge in settings; a takeaway/counter punch auto-shows it; the bill prints the charge + round-off; toggling `showCharges` off hides it on the bill.
- [ ] **Step 5: Commit fixups** — `git add -A && git commit -m "test(charges): Phase 3 green" || echo "nothing to commit"`.

---

## Deploy Notes (Phase 3)

- Additive: `Order.charges`/`roundOff` default `[]`/`0`; `settings.charges` default `[]`; `billLayout` booleans default true. Existing orders/bills unchanged (chargesTotal 0 → identical totals; round-off only nudges new orders to the nearest rupee).
- Round-off is now applied to new orders' grand totals (nearest ₹1) — a deliberate spec §9 behaviour.
- **Deferred (explicitly out of this plan — flag to the human):**
  - **Spot-map compact Settle sheet (spec §8).** The RunningOrderSheet "Bill" action is still a stub. Settling a *dine-in spot* can reuse the existing `markBillDone` (session-based, now charge/round-off/auto-serve aware); settling a *counter/token* order has no session and needs its own mark-paid path — a distinct design slice. This plan delivers charges + customizable-bill *rendering*; the spot-map pay UI is a follow-up plan.
  - Adding/editing charges on an in-progress dine-in session via `BillManagementModal` (the spot-map flow adds charges at punch; the bill renders them).
- With the above two follow-ups noted, this plan completes the **charges + customizable-bill** scope of Phase 3; the cafe/QSR spot-map design (Phases 1–3) is then functionally complete bar the compact settle-sheet UI.
