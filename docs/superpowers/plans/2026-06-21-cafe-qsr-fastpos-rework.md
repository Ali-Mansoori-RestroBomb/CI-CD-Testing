# Cafe/QSR Fast POS Rework Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rework the cafe/QSR Fast POS into a single order-taking screen (spot grid + order entry + running-order + settle) with customer capture, category colours, fast-keys, hold/park, discount/misc presets, UPI QR, split payment, a receipt designer, robust cancel-with-inventory-restore, and the two live bug fixes — all flag-gated and additive.

**Architecture:** Backend-first. Phase A adds the new `Restaurant.settings.*`/`paymentConfig.*` fields with `patchMe` validation. Phase B adds order behaviours (takeaway order-number, cancel + inventory restore, per-order split, settle auto-print, discount-preset apply). Phase C extends receipt rendering. Phase D fixes the pickup-board bug + KDS-independent status. Phase E restructures the client Fast POS UI. Everything is gated by the existing `Restaurant.flags.spotMapOrdering` (default-on for cafe/qsr); the legacy `QsrPosPage` stays for un-flagged stores.

**Tech Stack:** Node ESM + Express + Mongoose; React + Vite + Tailwind + Zustand; tests = `node --test` + `mongodb-memory-server` (server) and Vitest + Testing Library (client).

**Spec:** `docs/superpowers/specs/2026-06-21-cafe-qsr-fastpos-rework-design.md`.

## Global Constraints

- **cafe + qsr ONLY.** Never change `restro` behaviour. Gate UI/behaviour on `Restaurant.flags.spotMapOrdering`.
- **NO emoji** anywhere. Real inline SVG icons only (`client/src/pages/owner/spotmap/spotIcons.jsx`).
- **ES modules** server-side (`import`/`export`).
- **Stock writes go through `stockMutator.service.js` only** — never `$inc`/`$set` on `Ingredient.currentStock`. Every stock change writes a `StockLog` and runs `recomputeAvailability`.
- **Server DB tests MUST be prefixed** `MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod` (local mongod-spawn fails otherwise).
- **All new `settings.*` / `paymentConfig.*` fields MUST be whitelisted/validated in `patchMe`** (`server/src/controllers/restaurant.controller.js`) — drop unknown keys, clamp/validate values. Mirror the Phase-3 `charges`/`billLayout` validation style.
- **`fastOrderMode` values:** `'both' | 'dine_in' | 'takeaway'` (default `'both'`).
- **Category colour palette (fixed 8):** `#ef4444 #3b82f6 #22c55e #f59e0b #8b5cf6 #ec4899 #14b8a6 #94a3b8`.
- Reuse the existing order endpoint `POST /restaurants/:rid/orders/manual` (`createManualOrder`) — change payloads, not the route.

---

## File Structure

**Server (modify):**
- `server/src/models/Restaurant.js` — new settings fields.
- `server/src/models/Order.js` — `payment.split[]`.
- `server/src/controllers/restaurant.controller.js` — `patchMe` validation for new fields.
- `server/src/controllers/order.controller.js` — takeaway order-number; `cancelOrder` + inventory restore; void-item restore; mark-ready/done; listOrders takeaway visibility.
- `server/src/controllers/table.controller.js` — discount-preset apply; per-order split at settle; auto-print on settle.
- `server/src/services/inventory.service.js` — `restoreRecipeStock` (mirror of `deductRecipeStock`).
- `server/src/services/printer.service.js` + `server/src/services/invoice.service.js` — receipt designer fields (businessName/addressLine/UPI QR).
- `client/src/pages/kitchen/CafeView.jsx` + `client/src/pages/kitchen/hooks/useKitchenOrders.js` — B1 pickup-board fix.
- `client/src/layouts/OwnerLayout.jsx` — remove `/table-map` nav for cafe.

**Client (create):**
- `client/src/pages/owner/spotmap/OrderScreen.jsx` — full-screen order entry.
- `client/src/pages/owner/spotmap/SettleSheet.jsx` — bill/settle.
- `client/src/pages/owner/spotmap/AddSpotModal.jsx`, `ParkedTray.jsx`, `useParkedCarts.js` (localStorage).
- `client/src/components/owner/CategoryColorsSettings.jsx`, `DiscountPresetsSettings.jsx`, `UpiQrSettings.jsx`, `ReceiptDesigner.jsx`, `FastKeysSettings.jsx`.

**Client (modify):** `spotmap/SpotMapPage.jsx`, `SpotGrid.jsx`, `RunningOrderSheet.jsx`, `ItemGridCart.jsx`, `useSpotMapData.js`.

---

# PHASE A — Settings foundation (backend)

### Task A1: `fastOrderMode` + `kitchen.mode` settings

**Files:**
- Modify: `server/src/models/Restaurant.js` (settings block, near the existing `kitchen` subdoc ~line 122 and `expenses`)
- Modify: `server/src/controllers/restaurant.controller.js` (`patchMe`)
- Test: `server/src/controllers/fastOrderMode.settings.test.js`

**Interfaces:**
- Produces: `Restaurant.settings.fastOrderMode ∈ {'both','dine_in','takeaway'}` default `'both'`; `Restaurant.settings.kitchen.mode ∈ {'kds','kot_only'}` default `'kds'`.

- [ ] **Step 1: Write the failing test**

```javascript
// server/src/controllers/fastOrderMode.settings.test.js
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

function mockReqRes(restaurantId, body) {
  const req = { user: { restaurantId, id: restaurantId }, body };
  let payload, status = 200;
  const res = { status(c){ status = c; return this; }, json(p){ payload = p; return this; } };
  return { req, res, get: () => ({ status, payload }) };
}

test('fastOrderMode saves a valid value and rejects junk', async () => {
  const r = await Restaurant.create({ name: 'Cafe', segment: 'cafe' });
  const { req, res, get } = mockReqRes(r._id.toString(), { settings: { fastOrderMode: 'takeaway' } });
  await patchMe(req, res, (e) => { if (e) throw e; });
  const after1 = await Restaurant.findById(r._id);
  assert.equal(after1.settings.fastOrderMode, 'takeaway');

  const { req: r2, res: s2 } = mockReqRes(r._id.toString(), { settings: { fastOrderMode: 'nonsense' } });
  await patchMe(r2, s2, (e) => { if (e) throw e; });
  const after2 = await Restaurant.findById(r._id);
  assert.equal(after2.settings.fastOrderMode, 'takeaway'); // unchanged — junk dropped
});

test('kitchen.mode saves kot_only', async () => {
  const r = await Restaurant.create({ name: 'Cafe', segment: 'cafe' });
  const { req, res } = mockReqRes(r._id.toString(), { settings: { kitchen: { mode: 'kot_only' } } });
  await patchMe(req, res, (e) => { if (e) throw e; });
  const after1 = await Restaurant.findById(r._id);
  assert.equal(after1.settings.kitchen.mode, 'kot_only');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/fastOrderMode.settings.test.js`
Expected: FAIL (fastOrderMode not in schema / dropped by strict mode).

- [ ] **Step 3: Add schema fields**

In `server/src/models/Restaurant.js`, inside the `settings` schema add `fastOrderMode: { type: String, enum: ['both','dine_in','takeaway'], default: 'both' }`, and add `mode: { type: String, enum: ['kds','kot_only'], default: 'kds' }` to the existing `settings.kitchen` subdoc.

- [ ] **Step 4: Validate in patchMe**

In `restaurant.controller.js` `patchMe`, where `req.body.settings` is merged (the Phase-3 `incoming` block), add: if `incoming.fastOrderMode` is not one of the three values, delete it; if `incoming.kitchen?.mode` is not `kds|kot_only`, delete that key (preserve other `kitchen` keys by merging onto `current.settings.kitchen`).

- [ ] **Step 5: Run test to verify it passes** — Expected: 2 pass.
- [ ] **Step 6: Commit** — `feat(fastpos): fastOrderMode + kitchen.mode settings`

---

### Task A2: Payments settings — discount presets + UPI

**Files:**
- Modify: `server/src/models/Restaurant.js`
- Modify: `server/src/controllers/restaurant.controller.js` (`patchMe`)
- Test: `server/src/controllers/paymentsSettings.test.js`

**Interfaces:**
- Produces: `Restaurant.settings.discounts: [{ name, type:'flat'|'percent', value, maxAmount?, enabled }]` default `[]`; `Restaurant.paymentConfig.upiId: String` + `Restaurant.paymentConfig.upiQrImageUrl: String`.

- [ ] **Step 1: Write the failing test**

```javascript
// server/src/controllers/paymentsSettings.test.js  (same harness imports as A1)
test('discount presets: valid saved, invalid dropped', async () => {
  const r = await Restaurant.create({ name: 'Cafe', segment: 'cafe' });
  const body = { settings: { discounts: [
    { name: '10% off', type: 'percent', value: 10, maxAmount: 100, enabled: true },
    { name: '', type: 'percent', value: 5 },          // dropped: empty name
    { name: 'Bad', type: 'banana', value: 5 },        // dropped: bad type
    { name: 'NaN', type: 'flat', value: 'x' },        // dropped: non-numeric
  ] } };
  const { req, res } = mockReqRes(r._id.toString(), body);
  await patchMe(req, res, (e) => { if (e) throw e; });
  const after1 = await Restaurant.findById(r._id);
  assert.equal(after1.settings.discounts.length, 1);
  assert.equal(after1.settings.discounts[0].name, '10% off');
});

test('upiId saved on paymentConfig', async () => {
  const r = await Restaurant.create({ name: 'Cafe', segment: 'cafe' });
  const { req, res } = mockReqRes(r._id.toString(), { paymentConfig: { upiId: 'cafe@okhdfc' } });
  await patchMe(req, res, (e) => { if (e) throw e; });
  const after1 = await Restaurant.findById(r._id);
  assert.equal(after1.paymentConfig.upiId, 'cafe@okhdfc');
});
```

- [ ] **Step 2: Run** (MONGOMS prefix) — Expected: FAIL.
- [ ] **Step 3: Add schema** — `settings.discounts` array subdoc (`_id:false`, `name`/`value` required, `type` enum `['flat','percent']` default `flat`, `maxAmount` Number, `enabled` Boolean default true); `paymentConfig.upiId: { type: String, default: '' }` + `paymentConfig.upiQrImageUrl: { type: String, default: '' }`.
- [ ] **Step 4: Validate in patchMe** — filter `incoming.discounts` to entries with non-empty `name`, `type ∈ {flat,percent}`, `Number.isFinite(Number(value))` (mirror the Phase-3 charges filter); accept `req.body.paymentConfig.upiId`/`upiQrImageUrl` as trimmed strings (merge onto existing `paymentConfig`). Confirm patchMe already handles a `paymentConfig` branch; if not, add a guarded merge.
- [ ] **Step 5: Run — Expected: 2 pass.**
- [ ] **Step 6: Commit** — `feat(fastpos): discount presets + UPI id settings`

---

### Task A3: Presentation settings — categoryColors, billLayout extras, fastKeys

**Files:**
- Modify: `server/src/models/Restaurant.js`
- Modify: `server/src/controllers/restaurant.controller.js` (`patchMe`)
- Test: `server/src/controllers/presentationSettings.test.js`

**Interfaces:**
- Produces: `settings.categoryColors: Map/Object {categoryName: hex}`; `settings.billLayout.businessName/addressLine: String`, `settings.billLayout.showUpiQr: Boolean default true`; `settings.fastKeys: Object {menuItemId: key}`.

- [ ] **Step 1: Write the failing test**

```javascript
// server/src/controllers/presentationSettings.test.js  (same harness)
const PALETTE = ['#ef4444','#3b82f6','#22c55e','#f59e0b','#8b5cf6','#ec4899','#14b8a6','#94a3b8'];

test('categoryColors keeps only palette colours', async () => {
  const r = await Restaurant.create({ name: 'Cafe', segment: 'cafe' });
  const body = { settings: { categoryColors: { 'Hot Drinks': '#ef4444', 'Cold Drinks': '#123456' } } };
  const { req, res } = mockReqRes(r._id.toString(), body);
  await patchMe(req, res, (e) => { if (e) throw e; });
  const after1 = await Restaurant.findById(r._id);
  const cc = after1.settings.categoryColors instanceof Map ? Object.fromEntries(after1.settings.categoryColors) : after1.settings.categoryColors;
  assert.equal(cc['Hot Drinks'], '#ef4444');
  assert.ok(!('Cold Drinks' in cc)); // off-palette dropped
});

test('billLayout gains businessName + showUpiQr', async () => {
  const r = await Restaurant.create({ name: 'Cafe', segment: 'cafe' });
  const { req, res } = mockReqRes(r._id.toString(), { settings: { billLayout: { businessName: 'KEBABJI', showUpiQr: false } } });
  await patchMe(req, res, (e) => { if (e) throw e; });
  const after1 = await Restaurant.findById(r._id);
  assert.equal(after1.settings.billLayout.businessName, 'KEBABJI');
  assert.equal(after1.settings.billLayout.showUpiQr, false);
});
```

- [ ] **Step 2: Run** (MONGOMS prefix) — Expected: FAIL.
- [ ] **Step 3: Add schema** — `settings.categoryColors: { type: Map, of: String, default: undefined }`; extend `settings.billLayout` with `businessName: { type:String, default:'' }`, `addressLine: { type:String, default:'' }`, `showUpiQr: { type:Boolean, default:true }`; `settings.fastKeys: { type: Map, of: String, default: undefined }`.
- [ ] **Step 4: Validate in patchMe** — for `incoming.categoryColors`, keep only entries whose value ∈ PALETTE (define the palette const at top of controller); for `billLayout`, extend the existing Phase-3 whitelist to include `businessName`/`addressLine` (string, ≤120) + `showUpiQr` (boolean); for `fastKeys`, keep only single-character-or-digit string values keyed by a 24-hex id.
- [ ] **Step 5: Run — Expected: 2 pass.**
- [ ] **Step 6: Commit** — `feat(fastpos): category colours + billLayout extras + fast-keys settings`

---

# PHASE B — Order behaviours (backend)

### Task B1: Takeaway uses order number, no token

**Files:**
- Modify: `server/src/controllers/order.controller.js` (`createManualOrder`, the counter `tokenNumber` assignment)
- Test: `server/src/controllers/createManualOrder.noToken.test.js`

**Interfaces:**
- Consumes: `createManualOrder` (existing). Produces: a manual takeaway order has `orderNumber` set and **no** `tokenNumber` when the restaurant's `fastOrderMode` is set (flagged flow).

- [ ] **Step 1: Write the failing test** — model on the existing `createManualOrder.charges.test.js` (seed Restaurant `flags.spotMapOrdering:true`, `settings.fastOrderMode:'both'`, a Table, a MenuItem). Post a counter/takeaway order; assert `order.orderNumber` matches `/^ORD-\d{4}$/` and `order.tokenNumber` is `undefined/null`.

```javascript
// key asserts
assert.match(order.orderNumber, /^ORD-\d{4}$/);
assert.ok(order.tokenNumber == null, 'no token for takeaway in spot-map flow');
```

- [ ] **Step 2: Run** (MONGOMS prefix) — Expected: FAIL (token currently assigned).
- [ ] **Step 3: Implement** — in `createManualOrder`, guard the `tokenNumber` assignment block so it is skipped when `restaurant.flags?.spotMapOrdering` is true (the new flow relies on `orderNumber`). Leave legacy behaviour for un-flagged restaurants.
- [ ] **Step 4: Run — Expected: pass.** Also run `createManualOrder.charges.test.js` + `createManualOrder.billing.test.js` (no-regression).
- [ ] **Step 5: Commit** — `feat(fastpos): takeaway uses order number, drop token in spot-map flow`

---

### Task B2: `restoreRecipeStock` service (inventory reversal)

**Files:**
- Modify: `server/src/services/inventory.service.js` (add `restoreRecipeStock`)
- Test: `server/src/services/restoreRecipeStock.test.js`

**Interfaces:**
- Produces: `restoreRecipeStock(orderItems, restaurantId, { orderId, performedBy })` — mirror of `deductRecipeStock` but **adds** consumed quantities back via `stockMutator.updateIngredientStock`, writing a `StockLog` with `type:'adjustment'`, `referenceType:'order_cancel'`. Idempotent-safe (caller guards double-restore).

- [ ] **Step 1: Read `deductRecipeStock`** in `inventory.service.js` and `updateIngredientStock` in `stockMutator.service.js` to get the EXACT signatures + how a Recipe/BOM maps an order item to ingredient deltas. The implementation MUST mirror `deductRecipeStock` exactly but with the sign reversed.
- [ ] **Step 2: Write the failing test** — seed a Restaurant, Ingredient (`currentStock: 1000`), a MenuItem + Recipe linking 1 unit → 50g of the ingredient. Call `deductRecipeStock` for qty 2 (stock → 900), then `restoreRecipeStock` for the same items; assert `Ingredient.currentStock === 1000` again and that a `StockLog` with `type:'adjustment'`/`referenceType:'order_cancel'` exists.

```javascript
const ing = await Ingredient.findById(ingId);
assert.equal(ing.currentStock, 1000);
const log = await StockLog.findOne({ ingredientId: ingId, referenceType: 'order_cancel' });
assert.ok(log && log.quantity > 0);
```

- [ ] **Step 3: Run** (MONGOMS prefix) — Expected: FAIL (function not defined).
- [ ] **Step 4: Implement `restoreRecipeStock`** — copy `deductRecipeStock`'s ingredient-delta computation; call `updateIngredientStock` with positive deltas, `type:'adjustment'`, `referenceType:'order_cancel'`, `referenceId: orderId`, `performedBy`. Run `recomputeAvailability` via the mutator (it already does). Export it.
- [ ] **Step 5: Run — Expected: pass.**
- [ ] **Step 6: Commit** — `feat(inventory): restoreRecipeStock reverses recipe deduction via stockMutator`

---

### Task B3: `cancelOrder` — settled-password rule + inventory restore

**Files:**
- Modify: `server/src/controllers/order.controller.js` (add `cancelOrder`)
- Modify: `server/src/routes/restaurant.routes.js` (route `POST /restaurants/:rid/orders/:orderId/cancel`)
- Test: `server/src/controllers/cancelOrder.test.js`

**Interfaces:**
- Consumes: `restoreRecipeStock` (B2). Produces: `POST /orders/:orderId/cancel { reason, password? }` → sets `Order.status='cancelled'`, restores stock once, requires password only if the order/session is already settled.

- [ ] **Step 1: Write the failing test** — three cases:
  1. Unsettled order, no password → 200, status `cancelled`, stock restored.
  2. Settled order (payment.status `paid` / session settled), no password → 403.
  3. Settled order + correct password → 200, cancelled, stock restored, exactly one `order_cancel` StockLog (no double restore on re-cancel → second call 400/no-op).

```javascript
// case 2
assert.equal(get().status, 403);
// case 1
const o = await Order.findById(orderId); assert.equal(o.status, 'cancelled');
```

Password check: compare against the acting staff/owner password hash (read how `updateOrderStatus`/other manager-gated actions verify a password in this codebase; if none exists, verify against the owner `User.passwordHash` via the existing auth util — read `auth.middleware.js`/`User` model and mirror it).

- [ ] **Step 2: Run** (MONGOMS prefix) — Expected: FAIL.
- [ ] **Step 3: Implement `cancelOrder`** — load order (assert restaurant match); determine `isSettled` (order.payment?.status==='paid' OR its session settled); if settled and password missing/invalid → 403; set `status='cancelled'`, record `cancelReason`/`cancelledBy`; if not previously cancelled and stock was deducted, call `restoreRecipeStock`; emit `order:updated`; free the spot if it was the only live order. Guard against double-restore (skip if already `cancelled`).
- [ ] **Step 4: Run — Expected: 3 cases pass.**
- [ ] **Step 5: Commit** — `feat(orders): cancelOrder with settled-password gate + inventory restore`

---

### Task B4: Per-order split payment + settle auto-print

**Files:**
- Modify: `server/src/models/Order.js` (`payment.split`)
- Modify: `server/src/controllers/table.controller.js` (`markBillDone`: apply session discount preset; trigger bill print after settle)
- Test: `server/src/controllers/markBillDone.split.test.js`, `server/src/controllers/order.split.schema.test.js`

**Interfaces:**
- Produces: `Order.payment.split: [{ method, amount }]`; `markBillDone` triggers a bill print after a successful settle (queues the existing print path).

- [ ] **Step 1: Write the schema test** — `order.split.schema.test.js`: create an Order with `payment.split:[{method:'cash',amount:170},{method:'upi',amount:100}]`; reload; assert persisted (2 entries, amounts intact).
- [ ] **Step 2: Run** (MONGOMS prefix) — Expected: FAIL.
- [ ] **Step 3: Add `Order.payment.split`** — `split: { type: [{ _id:false, method: { type:String, enum:['cash','upi','card','online','manual'] }, amount: Number }], default: undefined }`.
- [ ] **Step 4: Run schema test — pass.**
- [ ] **Step 5: Write the settle test** — `markBillDone.split.test.js`: settle a session with `paymentSplits:[{method:'cash',amount:...},{method:'upi',amount:...}]` summing to grand total; assert `TableSession.payment.split` persisted (existing) AND that a print job/print call was triggered (spy/stub the print path, or assert a `PrintJob` row was created). Model on existing `markBillDone.billing.test.js`.
- [ ] **Step 6: Run** — Expected: FAIL on the print assertion.
- [ ] **Step 7: Implement auto-print** — at the end of `markBillDone` (after session closed), call the existing bill-print path used by `/tables/:id/print-invoice` (read it; reuse the same `queuePrintJob`/`buildInvoiceBuffer` flow). Guard so it never throws the settle (wrap in try/catch + log). (Split itself already works at session level — only the per-order schema + the print trigger are new here.)
- [ ] **Step 8: Run — Expected: pass + `markBillDone.billing.test.js` no-regression.**
- [ ] **Step 9: Commit** — `feat(settle): per-order split schema + auto-print bill on settle`

---

### Task B5: Apply discount preset through the session bill

**Files:**
- Modify: `server/src/controllers/table.controller.js` (endpoint to set session `manualDiscount` from a preset) OR confirm the existing manual-discount endpoint suffices
- Test: `server/src/controllers/applyDiscount.test.js`

**Interfaces:**
- Produces: applying a discount preset sets `TableSession.manualDiscount` (the existing field `computeSessionBill` already reads) so the bill reflects it.

- [ ] **Step 1: Read** how `TableSession.manualDiscount` is currently set (search `manualDiscount` in `table.controller.js`). If an endpoint exists (e.g. `POST /tables/:id/discount`), the task is to ensure it accepts a preset `{ name, type, value, maxAmount }` and validates against `settings.discounts`. If none exists, add `POST /restaurants/:rid/tables/:tableId/discount`.
- [ ] **Step 2: Write the failing test** — open session with one ₹260 order; apply discount preset `{type:'percent',value:10,maxAmount:100}`; call `getTableBill`; assert the returned bill's discount is ₹26 and grand total reflects it (computeSessionBill already supports manualDiscount).

```javascript
assert.equal(bill.manualDiscountAmount, 26);
```

- [ ] **Step 3: Run** (MONGOMS prefix) — Expected: FAIL.
- [ ] **Step 4: Implement** — set `session.manualDiscount = { discountType: type, value, ... }` (match the shape `computeSessionBill` reads — verify lines ~86-107). Validate the preset exists in `settings.discounts` or accept an ad-hoc one; clamp percent to ≤100 and apply `maxAmount`.
- [ ] **Step 5: Run — pass + `sessionBill.service.test.js` no-regression.**
- [ ] **Step 6: Commit** — `feat(settle): apply discount preset to session bill`

---

### Task B6: KDS-independent status + takeaway visibility (F4)

**Files:**
- Modify: `server/src/controllers/order.controller.js` (`listOrders` — ensure takeaway orders surface for KDS + Orders; add a POS `markReady`/`markDone` if not already covered by `updateOrderStatus`)
- Test: `server/src/controllers/listOrders.takeaway.test.js`

**Interfaces:**
- Produces: takeaway (counter) orders appear in the kitchen list + the Orders list; `updateOrderStatus` usable from POS to advance status without KDS.

- [ ] **Step 1: Write the failing test** — create a takeaway manual order (status received); call `listOrders` with `view:'kitchen'`; assert the takeaway order is included. Then call `updateOrderStatus(orderId,{status:'ready'})`; assert status `ready` (POS-driven, no KDS).
- [ ] **Step 2: Run** (MONGOMS prefix) — Expected: PASS or FAIL depending on current behaviour; if it already passes (takeaway already visible + updateOrderStatus works), keep the test as a guard and note no code change needed; otherwise fix the filter.
- [ ] **Step 3: Implement (only if needed)** — ensure `listOrders` `view:'kitchen'` does not exclude `orderType:'counter'`/takeaway; ensure `updateOrderStatus` accepts cafe/qsr POS calls.
- [ ] **Step 4: Run — pass.**
- [ ] **Step 5: Commit** — `test(orders): takeaway KDS+Orders visibility + POS status advance`

---

# PHASE C — Receipt rendering

### Task C1: Receipt designer fields in print output

**Files:**
- Modify: `server/src/services/printer.service.js` (`buildEscPosSessionInvoice`)
- Modify: `server/src/services/invoice.service.js` (`generateInvoicePdf`)
- Test: `server/src/services/receiptDesigner.test.js`

**Interfaces:**
- Consumes: `billLayout.businessName/addressLine/showUpiQr`, `paymentConfig.upiId`. Produces: thermal + PDF render the business name, address line, and a UPI QR (when `showUpiQr` + a `upiId`), gated by `billLayout`.

- [ ] **Step 1: Write the failing test** — model on `invoice.charges.test.js` (ESC/POS uses `_pdfTestUtil`/buffer string checks). Render a bill with `billLayout.businessName:'KEBABJI'`, `addressLine:'Bandra'`, `showUpiQr:true`, `paymentConfig.upiId:'cafe@okhdfc'`; assert the ESC/POS buffer contains `KEBABJI` + `Bandra`, and that a UPI string/QR marker is emitted; assert hidden when `showUpiQr:false`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** — in the ESC/POS header use `billLayout.businessName || restaurant.name` and print `addressLine` when set; before the footer, if `billLayout.showUpiQr !== false && paymentConfig.upiId`, emit a UPI line/QR (ESC/POS QR command or the UPI URI text `upi://pay?pa=<id>&am=<total>`); mirror in the PDF (`generateInvoicePdf`) using its existing layout-gated pattern.
- [ ] **Step 4: Run — pass + `invoice.b2b.test.js` + `invoice.charges.test.js` no-regression.**
- [ ] **Step 5: Commit** — `feat(receipt): business name + address + UPI QR on bill (layout-gated)`

---

# PHASE D — Pickup-board bug fix (B1)

### Task D1: Pickup board serve lifecycle fix

**Files:**
- Modify: `client/src/pages/kitchen/hooks/useKitchenOrders.js`
- Modify: `client/src/pages/kitchen/CafeView.jsx`
- Test: `client/src/pages/kitchen/__tests__/cafeServeLifecycle.test.jsx`

**Interfaces:**
- Produces: marking "done" lands in the **Ready** lane (status `ready`), not served; serving the last item **removes the card** from the board (no stale/served lingering).

- [ ] **Step 1: Write the failing test** (Vitest) — render CafeView with a mocked orders list + the `markItemsServed`/`updateOrders` handlers; (a) an order with all items `preparedQty===qty`, status `ready` appears in the Ready lane and NOT under a served state; (b) after serving the last item (status→`served`), it is filtered out of the displayed lanes. Assert via `queryByText(/ORD-/)` absence after serve.
- [ ] **Step 2: Run** `cd client && npx vitest run src/pages/kitchen/__tests__/cafeServeLifecycle.test.jsx` — Expected: FAIL.
- [ ] **Step 3: Implement** — in `CafeView.jsx`, ensure lane membership filters out `status==='served'` from all visible lanes; in `useKitchenOrders.js`, when a socket `order:updated` arrives with `status` not in the fetch filter (`received,preparing,ready,out_for_delivery`), **remove** that order from local state (fix the merge race) rather than leaving it. Keep `done`→`ready` (done sets preparedQty + flips to ready server-side; the board must show it in Ready).
- [ ] **Step 4: Run — pass + existing `CafeViewServe.test.jsx` no-regression.**
- [ ] **Step 5: Commit** — `fix(kds): pickup board done→Ready + remove served cards`

---

# PHASE E — Client Fast POS UI

> Client tests run under nvm node 22 x64 (`npx vitest run`). NO emoji — use `spotIcons.jsx`. Each task ends with `npm run build` passing.

### Task E1: Remove the separate Spot-map page for cafe/qsr

**Files:**
- Modify: `client/src/layouts/OwnerLayout.jsx` (the `/table-map` nav entry, ~line 35)
- Test: `client/src/layouts/__tests__/navNoSpotMap.test.jsx`

**Interfaces:** Produces: cafe/qsr nav has no separate "Spot map" (`/table-map`) item; "Fast POS" (`/qsr-pos`) remains. Restro keeps Table map.

- [ ] **Step 1: Write the failing test** — render the nav for a `segment:'cafe'` restaurant; assert no link to `/table-map` (no "Spot map"); assert a "Fast POS" link to `/qsr-pos` exists. Render for `segment:'restro'`; assert "Table map" still present.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** — add `hideForCafe: true` (or extend the existing segment-gating) on the `/table-map` entry so cafe hides it; keep restro. Verify the route in `App.jsx` still exists (page reachable for restro).
- [ ] **Step 4: Run — pass.** `npm run build`.
- [ ] **Step 5: Commit** — `feat(fastpos): drop separate Spot-map nav for cafe/qsr`

---

### Task E2: `useParkedCarts` hook (localStorage hold/park)

**Files:**
- Create: `client/src/pages/owner/spotmap/useParkedCarts.js`
- Test: `client/src/pages/owner/spotmap/__tests__/useParkedCarts.test.jsx`

**Interfaces:** Produces: `useParkedCarts(restaurantId)` → `{ parked, park(cart), resume(id), remove(id) }`, persisted to `localStorage` key `rb_parked_<restaurantId>`.

- [ ] **Step 1: Write the failing test** — render the hook (via a test component or `@testing-library/react` `renderHook`); `park({customerName:'Aman', items:[...]})`; assert `parked.length===1` and localStorage has the entry; `resume(id)` returns the cart and removes it.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** — `park` pushes `{ id: <timestamp-from-Date.now or crypto>, cart, at }`, writes localStorage; `resume` returns + removes; `remove` deletes; load initial from localStorage on mount.
- [ ] **Step 4: Run — pass.** `npm run build`.
- [ ] **Step 5: Commit** — `feat(fastpos): parked-carts localStorage hook`

---

### Task E3: `OrderScreen.jsx` — full-screen order entry

**Files:**
- Create: `client/src/pages/owner/spotmap/OrderScreen.jsx`
- Test: `client/src/pages/owner/spotmap/__tests__/OrderScreen.test.jsx`

**Interfaces:**
- Consumes: `presetCharges`, `categoryColors`, `fastOrderMode`, `useParkedCarts`. Produces: `<OrderScreen target menu favorites categoryColors fastOrderMode presetCharges onPunched onBack onHold />` — punch posts to `/orders/manual` with `{ items, tableId?|orderType:'counter', isTakeaway, customerName, customerPhone, charges }`.

- [ ] **Step 1: Write the failing test** — render with a 2-item menu + categories; type a customer name + phone; add an item; assert the punch POST body includes `customerName`, `customerPhone`, and `items`. Assert the category bar container has horizontal-scroll (`overflow-x` style / class) and renders a colour from `categoryColors`. Assert a search input is present.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** — port `ItemGridCart` structure; add: top bar with back + spot label + **search** input (filters items); **customer name + mobile** inputs (gated by `settings.fastPos.captureCustomer`); **offers strip** (props `offers`); **horizontal-scroll category bar** (`overflow-x-auto whitespace-nowrap`, colours from `categoryColors`, default grey); photo cards (image or coloured tile) with veg dot, OFFER badge, qty badge, **fast-key keycap** (index+1, non-touch); cart with Dine-in/Takeaway toggle (per `fastOrderMode`), **Hold** + **Punch**. Punch builds the payload + posts; on success `onPunched`. Hold calls `onHold(cart)`. Reuse charge math from `ItemGridCart`.
- [ ] **Step 4: Run — pass.** `npm run build`.
- [ ] **Step 5: Commit** — `feat(fastpos): full-screen OrderScreen (customer capture, search, colours, offers, hold)`

---

### Task E4: Fast keys on the order screen

**Files:**
- Modify: `client/src/pages/owner/spotmap/OrderScreen.jsx`
- Test: `client/src/pages/owner/spotmap/__tests__/OrderScreenKeys.test.jsx`

**Interfaces:** Produces: `1–9` add visible items, `/` focuses search, `T` toggles takeaway, `H` holds, `Enter` punches, `Esc` backs; disabled on touch + when an input is focused; owner-pinned keys from `fastKeys` map override the numeric default.

- [ ] **Step 1: Write the failing test** — fire `keydown` `'1'` → first visible item added to cart; fire `'/'` → search focused; fire `'Enter'` → punch posted; fire a key while an input is focused → no item added.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** — a `useEffect` keydown handler (skip when `document.activeElement` is an input/textarea, skip on touch via `matchMedia('(pointer: coarse)')`); map digit→visible item index, `fastKeys` map→item; actions for `/ T H Enter Esc B`.
- [ ] **Step 4: Run — pass.** `npm run build`.
- [ ] **Step 5: Commit** — `feat(fastpos): keyboard fast-keys on order screen`

---

### Task E5: `RunningOrderSheet` — item names + total + Cancel

**Files:**
- Modify: `client/src/pages/owner/spotmap/RunningOrderSheet.jsx`
- Modify: `client/src/api/orders.js` (add `cancelOrder` helper)
- Test: `client/src/pages/owner/spotmap/__tests__/RunningOrderSheet.test.jsx` (extend existing)

**Interfaces:** Consumes: `cancelOrder(restaurantId, orderId, {reason,password})`. Produces: sheet shows each item name+qty+total, a grand total, Add items, Bill (→ onBill), and Cancel (→ cancel flow with settled-password rule).

- [ ] **Step 1: Write the failing test** — render with a running order of 2 items; assert each item name + the grand total render; assert clicking "Bill" calls `onBill`; assert "Cancel order" on an unsettled order calls `cancelOrder` without prompting for a password, and on a settled order shows a password prompt.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** — render item lines + total; wire Bill→`onBill`; add Cancel: if `order.settled` → show password+reason modal then `cancelOrder`; else confirm then `cancelOrder`. Add `cancelOrder` to `client/src/api/orders.js` (POST `/restaurants/:rid/orders/:id/cancel`).
- [ ] **Step 4: Run — pass.** `npm run build`.
- [ ] **Step 5: Commit** — `feat(fastpos): running order shows items + Cancel (settled-gated)`

---

### Task E6: `SettleSheet.jsx` — discount/misc apply, split, UPI QR, settle&print

**Files:**
- Create: `client/src/pages/owner/spotmap/SettleSheet.jsx`
- Test: `client/src/pages/owner/spotmap/__tests__/SettleSheet.test.jsx`

**Interfaces:**
- Consumes: bill from `getTableBill`, `discounts` + `charges` presets, `paymentConfig.upiId`. Produces: `<SettleSheet table bill discounts charges upiId onSettled />` — apply discount/charge, choose Cash/UPI/Card/Split (with allocations), show UPI QR, **Settle & print** → `markBillDone` with `paymentSplits`.

- [ ] **Step 1: Write the failing test** — render with a bill (subtotal 260) + a `discounts` preset `[{name:'10% off',type:'percent',value:10}]`; click Discount → pick preset → assert the displayed total drops; choose **Split**, allocate 170/100, assert "₹0 left / Balanced"; click **Settle & print** → assert `markBillDone` POST body includes `paymentSplits`. Assert UPI QR shows when UPI chosen + `upiId` present (render a QR element).
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** — bill lines (items, discount line, charges, round-off, total); **Apply Discount** / **Apply Misc charge** pickers (from presets, post to the discount/charge endpoints then refetch bill); payment chips Cash/UPI/Card/Split; split allocation rows with remaining indicator; UPI QR (render from `upiId` via `qrcode.react` if available, else the existing QR lib used in `PairNewDeviceModal`); **Settle & print** posts `markBillDone` `{ paymentSplits | paymentMethod }` then `onSettled`. Buttons compact.
- [ ] **Step 4: Run — pass.** `npm run build`.
- [ ] **Step 5: Commit** — `feat(fastpos): SettleSheet — discount/misc, split, UPI QR, settle&print`

---

### Task E7: `AddSpotModal` + `SpotMapPage`/`SpotGrid` restructure

**Files:**
- Create: `client/src/pages/owner/spotmap/AddSpotModal.jsx`, `ParkedTray.jsx`
- Modify: `client/src/pages/owner/spotmap/SpotMapPage.jsx`, `SpotGrid.jsx`, `useSpotMapData.js`
- Test: `client/src/pages/owner/spotmap/__tests__/SpotMapHome.test.jsx`

**Interfaces:** Produces: home = spot grid (no Spot/Counter toggle, no takeaway lane) + **Add spot** + **Parked (N)**; tap free spot → `OrderScreen`; tap occupied → `RunningOrderSheet`; `takeaway` mode → single New-order button; Add spot posts `POST /tables`.

- [ ] **Step 1: Write the failing test** — render `SpotMapPage` (mock `useSpotMapData`); assert NO "Counter"/"Spot" toggle and NO "TAKEAWAY"/"TOKENS" lane; assert "Add spot" button present; clicking a free spot enters the order screen; clicking "Add spot" opens the modal which posts to `/tables`. For `fastOrderMode:'takeaway'`, assert no grid + a "New order" button.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** — restructure `SpotMapPage` to use `OrderScreen` + `SettleSheet` + `ParkedTray`; in `SpotGrid` remove the toggle + takeaway lane, add the Add-spot + Parked buttons; `AddSpotModal` posts `{ tableNumber, label?, capacity? }` to `POST /restaurants/:rid/tables` then `refresh()`; in `useSpotMapData` drop the counter-lane fetch. Thread `categoryColors`, `discounts`, `fastOrderMode`, `upiId` from `useRestaurant()`.
- [ ] **Step 4: Run — pass + existing `SpotMapPage.test.jsx`/`SpotGrid.test.jsx` updated.** `npm run build`.
- [ ] **Step 5: Commit** — `feat(fastpos): single-screen home — grid + Add spot + Parked, no toggle/lane`

---

### Task E8: Settings UIs — category colours, discounts, UPI, receipt designer, fast-keys

**Files:**
- Create: `client/src/components/owner/CategoryColorsSettings.jsx`, `DiscountPresetsSettings.jsx`, `UpiQrSettings.jsx`, `ReceiptDesigner.jsx`, `FastKeysSettings.jsx`
- Modify: `client/src/pages/owner/SettingsPage.jsx` (mount them) + the Menu categories page for colours
- Test: `client/src/components/owner/__tests__/fastposSettings.test.jsx`

**Interfaces:** Each is a controlled `{ settings, onSave }` component saving via the page's existing PATCH `/restaurants/me`.

- [ ] **Step 1: Write the failing test** — render each component with seed settings; assert: CategoryColors shows a palette and saving emits `categoryColors`; DiscountPresets lists + adds a preset and emits `discounts`; UpiQr shows the UPI input + emits `paymentConfig.upiId`; ReceiptDesigner toggles emit `billLayout` (+ `showUpiQr`) and render a preview; FastKeys lists items with a key. (One test file, one assertion block per component.)
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** the five components (controlled, inline SVG, no emoji, one-tap palette for colours) + mount in `SettingsPage` using its real save handler (`axios.patch('/restaurants/me', { settings|paymentConfig })` + refetch). Category colours live in Menu → Categories (read the categories list endpoint `GET /menu/categories`).
- [ ] **Step 4: Run — pass.** `npm run build`.
- [ ] **Step 5: Commit** — `feat(fastpos): settings UIs (category colours, discounts, UPI, receipt designer, fast-keys)`

---

### Task E9: Responsive pass + verification

**Files:**
- Modify: the Fast POS components (responsive classes)
- Test: `client/src/pages/owner/spotmap/__tests__/responsive.test.jsx` + manual matrix

**Interfaces:** Produces: cart = sidebar on wide, sticky footer + slide-up sheet on narrow; item grid 3→2 cols; sheets are bottom sheets on narrow.

- [ ] **Step 1: Write the failing test** — render `OrderScreen` and assert the cart container has the responsive classes (e.g. hidden-on-narrow sidebar + a narrow footer trigger); assert the grid uses a responsive column class.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** — apply Tailwind responsive utilities (`md:`/`lg:`) to cart, grid, and sheets; verify no horizontal overflow at 768/1024/1440.
- [ ] **Step 4: Run — pass.** `npm run build`.
- [ ] **Step 5: Commit** — `feat(fastpos): responsive tablet/laptop/PC`

---

### Task E10: Verification (whole-slice)

- [ ] Run all new + adjacent **server** suites with the MONGOMS prefix: the Phase-A/B/C tests + no-regression on `createManualOrder.*`, `markBillDone.*`, `sessionBill.service`, `invoice.*`, `gstReport.*`, `billingMath`.
- [ ] Run all **client** Fast POS + kitchen + settings suites (`npx vitest run` under node 22 x64) + `npm run build`.
- [ ] Manual smoke (flagged cafe): add spot → order (customer capture, search, fast-key, offer) → punch (KOT prints, back to grid) → running order (item names) → bill (discount + misc + split + UPI QR) → settle & print (auto-serves, spot frees) → cancel unsettled (no pw, stock restored) → cancel settled (pw) → takeaway (order number, no token) → KOT-only mode (no KDS, settle drives lifecycle) → pickup board (done→Ready, served removed).
- [ ] Commit any fixes: `test(fastpos): whole-slice verification`.

---

## Self-Review notes (author)

- **Spec coverage:** fastOrderMode (A1), kitchen.mode/KOT-independent (A1+B6), discounts+UPI (A2), categoryColors/billLayout/fastKeys (A3), takeaway order-number (B1), inventory restore (B2) + cancel settled-gate (B3), split+auto-print (B4), discount apply (B5), F4 (B6), receipt designer (C1), B1 pickup bug (D1), remove Spot-map page (E1), hold/park (E2), OrderScreen+customer capture+search+colours+offers (E3), fast-keys (E4), running order+cancel (E5), settle/split/UPI (E6), home restructure+add-spot (E7), settings UIs (E8), responsive (E9). A6 (KOT-on-both) is existing behaviour preserved (asserted in B1's no-regression). A7 settle-prints = B4. Combos/offers surfacing = E3 offers strip + OFFER badge (reuses existing Offer/combo data).
- **Open decisions (resolve at task time):** password verification mechanism for B3 (read the codebase auth util before writing); `fastKeys` stored as `settings.fastKeys` map (chosen); discount manager-gate threshold deferred (not in v1 tasks).
- **Risk:** B2/B3 depend on exact `deductRecipeStock`/`updateIngredientStock`/password-util signatures — each task's Step 1 is "read the real function and mirror it" before writing, with the test fixing behaviour.
