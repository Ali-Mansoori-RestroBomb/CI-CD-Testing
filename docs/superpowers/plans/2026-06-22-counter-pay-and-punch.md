# Counter/Takeaway Pay-&-Punch + KOT Control Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Punch prints KOT only (bill at settle); counter/takeaway orders can be paid at punch (discount + cash/UPI/card/split + UPI QR → bill) or punched pay-later and settled from Orders; plus a setting + per-order toggle to skip the KOT for takeaway/counter.

**Architecture:** Server: `createManualOrder` stops printing a receipt on punch, gains a KOT-skip rule + optional payment capture (records `order.payment` paid + prints the bill, reusing `computeSessionBill`); a new `POST /orders/:id/settle` settles a pay-later counter order the same way (mirrors `markBillDone`). Client: the existing `SettleSheet` is parametrized to settle a *cart* (pay-&-punch) or an *order* (pay-later) in addition to a session; the Fast POS order screen gets Pay-&-punch / Punch / Skip-KOT controls; the Orders page gets a Settle/Pay action for unpaid counter orders; a Fast-POS settings checkbox toggles `kot.printForTakeaway`.

**Tech Stack:** Node ESM + Mongoose + `node --test` (+ mongodb-memory-server) on the server; React + Vite + Tailwind + Vitest (node 22 x64) on client.

## Global Constraints

- **Default-preserving for KOT:** `settings.kot.printForTakeaway` defaults `true` (counter KOT keeps printing). The bill-on-punch removal is an intended behavior change (bill now only at settle), for dine-in + counter.
- **Pay-&-punch + per-order skip = Fast POS (staff) only.** The skip *setting* is server-side (covers customer-PWA counter orders).
- **KOT print rule (single source of truth):** `kot.enabled !== false && ( !isCounter || (settings.kot.printForTakeaway !== false && !skipKot) )`.
- Record payment on the order via its existing `payment` subdoc (`status:'paid'`, `method`, `paidAt`, `amount`, `split`) + top-level `paymentMethod` — mirror `markBillDone`.
- Reuse `computeSessionBill(sessionLike, orders, gstRatePercent)` for a single counter order: `computeSessionBill({ manualDiscount }, [order], gstRate)`. Do NOT duplicate GST/discount/round-off math.
- NO emoji. Server DB tests prefixed `MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod`. Client tests node 22 x64; client tasks end with `npm run build`. Do NOT commit `sdd/` files.

---

## File Structure

- `server/src/models/Restaurant.js` — `settings.kot.printForTakeaway` (Task 1).
- `server/src/controllers/order.controller.js` — `createManualOrder` print rule + pay-&-punch (Task 2); new `settleCounterOrder` (Task 3).
- `server/src/routes/*.js` — route for `POST /restaurants/:rid/orders/:orderId/settle` (Task 3).
- `client/src/pages/owner/spotmap/SettleSheet.jsx` — parametrize bill source + confirm handler + primary label (Task 4).
- `client/src/pages/owner/spotmap/OrderScreen.jsx` — Pay-&-punch / Punch / Skip-KOT (Task 5).
- `client/src/pages/owner/OrdersPage.jsx` (+ order detail) — Settle/Pay for unpaid counter (Task 6).
- The Fast-POS / KOT settings component — `printForTakeaway` checkbox (Task 7).

---

### Task 1: Schema — `settings.kot.printForTakeaway`

**Files:**
- Modify: `server/src/models/Restaurant.js` (the `settings.kot` sub-schema, ~line 146)
- Test: `server/src/models/restaurant.kotTakeaway.test.js`

**Interfaces:** Produces `restaurant.settings.kot.printForTakeaway` (Boolean, default `true`).

- [ ] **Step 1: Write the failing test** — create+save a Restaurant; assert `settings.kot.printForTakeaway === true` by default; create one with it `false` and assert it round-trips. (Read `Restaurant.js` for the real required top-level fields to build a valid doc — mirror `restaurant.operatingHours.test.js` if present.)
- [ ] **Step 2: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/models/restaurant.kotTakeaway.test.js` — FAIL.
- [ ] **Step 3: Implement** — change the `kot` sub-schema to:
```javascript
kot: {
  enabled: { type: Boolean, default: true },
  printForTakeaway: { type: Boolean, default: true },
},
```
- [ ] **Step 4: Run — pass.**
- [ ] **Step 5: Commit** — `feat(kot): settings.kot.printForTakeaway (default true)`

---

### Task 2: `createManualOrder` — KOT-only punch + pay-&-punch

**Files:**
- Modify: `server/src/controllers/order.controller.js` (`createManualOrder`, the tail ~lines 855–905)
- Test: `server/src/controllers/createManualOrder.payPrint.test.js`

**Interfaces:**
- Consumes: `computeSessionBill` (`../services/sessionBill.service.js`), `printOrderReceipt`/`printOrderKOT`.
- Produces: `createManualOrder` accepts on the body — `skipKot?: boolean`, `paymentMethod?: 'cash'|'upi'|'card'`, `paymentSplits?: [{method, amount}]`, `manualDiscount?: { name, type, value, maxAmount? }`. On punch it prints KOT per the rule and **does not** print a receipt unless a payment is supplied; with a payment it records `order.payment` paid + prints the bill.

- [ ] **Step 1: Read** `createManualOrder` end (the `printOrderReceipt`/`printOrderKOT` calls + `orderData` build) and `markBillDone` in `table.controller.js` (the payment-record + split-parse + `computeSessionBill` + auto-print pattern to mirror). Confirm the `Order.payment` subdoc fields (`status`, `method`, `paidAt`, `amount`, `split`).

- [ ] **Step 2: Write the failing test** — mock the printer service so you can assert which print fns fire. Seed a restaurant + a menu item (read an existing createManualOrder/order test for the harness). Cases:
  - **plain counter punch** (no payment, no skipKot): `printOrderKOT` called, `printOrderReceipt` **NOT** called, order `payment.status !== 'paid'`.
  - **pay-&-punch**: body has `paymentMethod: 'cash'`; assert order `payment.status === 'paid'`, `payment.method === 'cash'`, and `printOrderReceipt` **called** (bill at settle moment). With `paymentSplits` → `payment.split` recorded.
  - **skipKot true** (counter): `printOrderKOT` **NOT** called.
  - **dine-in punch** (tableId, no payment): `printOrderKOT` called, `printOrderReceipt` NOT called.

```javascript
// shape of the key assertions (fill in the seeding per the existing harness)
import { vi } from 'vitest'; // if vitest harness; else use node:test + a manual printer stub
// stub printer.service: printOrderReceipt + kot.service: printOrderKOT
// call createManualOrder(req, res, next) with the bodies above, assert stub calls + saved order.
```
(If the order tests use `node --test`, stub the print modules via a module mock or by injecting; read the existing test to match the harness.)

- [ ] **Step 3: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/createManualOrder.payPrint.test.js` — FAIL.

- [ ] **Step 4: Implement** in `createManualOrder`:
  - Parse `const skipKot = Boolean(req.body?.skipKot);` and the payment inputs.
  - **Replace** the unconditional `await printOrderReceipt(order, restaurant); await printOrderKOT(...)` tail with:
    1. **Payment capture (pay-&-punch):** if `paymentMethod` or a non-empty `paymentSplits` was supplied, compute splits (mirror `markBillDone`'s split parse), apply `manualDiscount` if present by setting `order.manualDiscount` and recomputing the total via `computeSessionBill({ manualDiscount: order.manualDiscount }, [order], gstRate)` → `grandTotal`; set `order.payment.status='paid'`, `order.payment.method=<primary>`, `order.payment.paidAt=new Date()`, `order.payment.amount=grandTotal`, `order.payment.split=splits`, `order.paymentMethod=<primary>`; `await order.save()`. (`gstRate` = `restaurant.settings?.gstRatePercent` per existing usage.)
    2. **KOT:** `const printKot = restaurant.settings?.kot?.enabled !== false && (!isCounter || (restaurant.settings?.kot?.printForTakeaway !== false && !skipKot)); if (printKot) await printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch' });`
    3. **Bill:** `if (paid) await printOrderReceipt(order, restaurant);` — only when a payment was captured. (No receipt on plain punch.)
  - Keep `deductItemStock`/`deductRecipeStock`/socket emit/push unchanged.

- [ ] **Step 5: Run the test — pass.** Re-run an existing createManualOrder/order test for no-regression (find + run one).
- [ ] **Step 6: Commit** — `feat(fast-pos): punch prints KOT only; pay-&-punch records payment + prints bill; skip-KOT rule`

---

### Task 3: `POST /orders/:orderId/settle` — settle a pay-later counter order

**Files:**
- Modify: `server/src/controllers/order.controller.js` (new `settleCounterOrder`)
- Modify: the route file that mounts `/restaurants/:rid/orders/*` (find it — likely `order.routes.js` or `restaurant.routes.js`)
- Test: `server/src/controllers/settleCounterOrder.test.js`

**Interfaces:**
- Produces: `POST /restaurants/:restaurantId/orders/:orderId/settle` body `{ paymentMethod }` | `{ paymentSplits }` (+ optional `manualDiscount`). Records payment on the order + prints the bill; 409 if not a counter order or already paid.

- [ ] **Step 1: Read** `markBillDone` (payment-record + split parse + `computeSessionBill` + print) and how counter orders are identified (`orderType === 'counter'`). Find the route file + auth middleware used by sibling order routes (e.g. `requireOwnerOrManager`/`requireBilling`).

- [ ] **Step 2: Write the failing test** — seed a restaurant + an unpaid counter order (orderType `counter`, `payment.status` not paid). Call `settleCounterOrder` with `{ paymentMethod: 'upi' }`; assert order becomes `payment.status === 'paid'`, `payment.method === 'upi'`, bill printed (stub `printOrderReceipt`). Then: a non-counter (dine_in) order → 409; an already-paid counter order → 409. With `paymentSplits` → `payment.split` recorded.

- [ ] **Step 3: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/settleCounterOrder.test.js` — FAIL.

- [ ] **Step 4: Implement** `settleCounterOrder(req, res, next)`:
  - `assertRestaurantMatch(req)`; load the order by `_id` + `restaurantId`; 404 if missing.
  - `if (order.orderType !== 'counter') return res.status(409).json({ error: 'Only counter/takeaway orders use per-order settle' });`
  - `if (order.payment?.status === 'paid') return res.status(409).json({ error: 'Order already settled' });`
  - Parse splits + apply `manualDiscount` (mirror Task 2 / `markBillDone`); `const { grandTotal } = computeSessionBill({ manualDiscount: order.manualDiscount }, [order], gstRate);` set `order.payment.{status,method,paidAt,amount,split}` + `order.paymentMethod`; `await order.save()`.
  - `await printOrderReceipt(order, restaurant);` then `res.json(order)`.
  - Add the route with the same auth as sibling owner order routes.

- [ ] **Step 5: Run the test — pass.**
- [ ] **Step 6: Commit** — `feat(orders): settle a pay-later counter order (records payment + prints bill)`

---

### Task 4: Parametrize `SettleSheet` (session | cart | order)

**Files:**
- Modify: `client/src/pages/owner/spotmap/SettleSheet.jsx`
- Test: `client/src/pages/owner/spotmap/__tests__/SettleSheet.test.jsx` (extend)

**Interfaces:**
- Produces: `SettleSheet` accepts a `mode` (`'session' | 'cart' | 'order'`), a bill source, a `primaryLabel` (default "Settle & print bill"), and an `onConfirm({ paymentMethod | paymentSplits, manualDiscount })` callback. `'session'` keeps today's behavior (self-fetch the table bill + call bill-done); `'cart'`/`'order'` render from a passed total + line items and call `onConfirm` instead of the session bill-done endpoint.

- [ ] **Step 1: Read** the current `SettleSheet` (it self-fetches the session bill via `/tables/:id/bill` and posts to `/bill-done`). Identify the parts to keep (discount picker, payment chips cash/UPI/card/split, UPI QR, total render, settle button) and the session-specific parts (mount fetch + bill-done POST) to gate behind `mode === 'session'`.

- [ ] **Step 2: Write the failing test** — render `SettleSheet` with `mode="cart"`, a `lineItems` + `total` prop, `discounts`, `upiId`, and an `onConfirm` spy + `primaryLabel="Pay & punch"`. Assert: the total renders, the payment chips render, the primary button reads "Pay & punch", and clicking it (cash selected) calls `onConfirm` with `{ paymentMethod: 'cash' }` (and with split selected + balanced rows → `{ paymentSplits: [...] }`). Assert `mode="cart"` does NOT call axios `/bill` or `/bill-done`. Keep the existing session-mode tests passing.

- [ ] **Step 3: Run** `cd client && npx vitest run src/pages/owner/spotmap/__tests__/SettleSheet.test.jsx` — FAIL.

- [ ] **Step 4: Implement** — add a `mode` prop (default `'session'`). For `'session'`, keep the existing self-fetch + bill-done POST untouched. For `'cart'`/`'order'`: render the bill from `lineItems`/`total` props (no fetch); the primary button calls `props.onConfirm({ paymentMethod }|{ paymentSplits }, manualDiscount)` and `props.primaryLabel`. Keep discount/split/UPI-QR UI shared across modes. NO emoji.

- [ ] **Step 5: Run the test + `npm run build`** — pass + clean (existing SettleSheet session tests still green).
- [ ] **Step 6: Commit** — `refactor(fast-pos): SettleSheet works on session, cart, or order`

---

### Task 5: OrderScreen — Pay-&-punch / Punch / Skip-KOT

**Files:**
- Modify: `client/src/pages/owner/spotmap/OrderScreen.jsx`
- Test: `client/src/pages/owner/spotmap/__tests__/OrderScreen.test.jsx` (extend) or a new test

**Interfaces:**
- Consumes: the parametrized `SettleSheet` (Task 4). For a counter/takeaway target, the punch payload sends `skipKot` always, and `paymentMethod`/`paymentSplits` + `manualDiscount` when paid.

- [ ] **Step 1: Read** `OrderScreen.jsx` — the counter/takeaway footer (the `punch()`/Punch button + the `discounts`/`upiId`/`presetCharges` already threaded from SpotMapPage). Confirm how the cart + total are held.

- [ ] **Step 2: Write the failing test** — render `OrderScreen` with a counter target (no `tableId`), a non-empty cart, `discounts`, `upiId`. Assert the footer shows **"Pay & punch"** + **"Punch (pay later)"** + a **"Skip KOT"** toggle. Clicking "Pay & punch" opens the settle sheet (cart mode); confirming with cash calls the punch (`axios.post('/orders/manual', …)`) with `paymentMethod: 'cash'`. Clicking "Punch (pay later)" posts with NO `paymentMethod`. Toggling "Skip KOT" then punching sends `skipKot: true`. (Mock axios; read the existing OrderScreen test harness.)

- [ ] **Step 3: Run** `cd client && npx vitest run <test path>` — FAIL.

- [ ] **Step 4: Implement** (invoke **ui-ux-pro-max** for the footer layout) — for a counter/takeaway target, replace the single "Punch" with **"Pay & punch"** (primary, opens `<SettleSheet mode="cart" lineItems={cart} total={total} discounts={discounts} upiId={upiId} primaryLabel="Pay & punch" onConfirm={payAndPunch} />`) + **"Punch (pay later)"** (secondary → existing punch with no payment) + a **"Skip KOT"** toggle (state). `payAndPunch(payment)` calls the punch endpoint with the payment + `manualDiscount` + `skipKot`; plain punch sends `skipKot` only. Dine-in target keeps its current single Punch (no change). NO emoji.

- [ ] **Step 5: Run the test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(fast-pos): counter Pay-&-punch + Punch(pay later) + Skip-KOT toggle`

---

### Task 6: Orders page — Settle/Pay for unpaid counter orders

**Files:**
- Modify: `client/src/pages/owner/OrdersPage.jsx` (and/or the order detail drawer)
- Test: `client/src/pages/owner/__tests__/ordersCounterSettle.test.jsx` (or extend an OrdersPage test)

**Interfaces:**
- Consumes: `POST /orders/:id/settle` (Task 3) + the parametrized `SettleSheet` (`mode="order"`, Task 4).

- [ ] **Step 1: Read** `OrdersPage.jsx` — how an order row/action renders, how it detects counter orders + payment status (`order.payment?.status`), and the axios api pattern.

- [ ] **Step 2: Write the failing test** — render the orders list with an **unpaid counter** order (`orderType:'counter'`, `payment.status` not paid). Assert a **"Settle / Pay"** action shows; clicking it opens the settle sheet (`mode="order"`); confirming calls `POST /restaurants/:rid/orders/:id/settle` with the chosen payment. A **paid** counter order shows a "Paid" indicator and no Settle action. (Mock axios; read an OrdersPage test for the harness.)

- [ ] **Step 3: Run** `cd client && npx vitest run <test path>` — FAIL.

- [ ] **Step 4: Implement** — for an unpaid counter order, add a "Settle / Pay" action → open `<SettleSheet mode="order" lineItems={order.items} total={order.total} discounts={discounts} upiId={upiId} primaryLabel="Pay & print bill" onConfirm={(p) => settleOrder(order._id, p)} />`; `settleOrder` calls the settle endpoint then refreshes. Paid counter orders show a "Paid" badge. NO emoji.

- [ ] **Step 5: Run the test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(orders): Settle/Pay action for unpaid counter orders`

---

### Task 7: Settings — "Print KOT for takeaway/counter" toggle

**Files:**
- Modify: the Fast-POS / KOT settings component (find where `settings.kot.enabled` or Fast-POS settings are edited — `SettingsPage.jsx` or a KOT/FastPOS settings component)
- Test: the matching settings test (extend) or a new one

**Interfaces:** Produces a checkbox bound to `settings.kot.printForTakeaway` saved via the existing settings PATCH.

- [ ] **Step 1: Read** where `settings.kot.enabled` (or Fast-POS settings) is edited + saved (the PATCH `/settings` flow). Mirror that.
- [ ] **Step 2: Write the failing test** — render that settings section; assert a **"Print KOT for takeaway/counter"** checkbox (default checked = true); unchecking + saving calls the save with `kot: { ..., printForTakeaway: false }`.
- [ ] **Step 3: Run** the test — FAIL.
- [ ] **Step 4: Implement** — add the checkbox bound to `settings.kot.printForTakeaway` (default true) in the KOT/Fast-POS settings section; include it in the saved payload. NO emoji.
- [ ] **Step 5: Run the test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(settings): toggle KOT printing for takeaway/counter`

---

### Task 8: Verification

- [ ] Server: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=120000 src/models/restaurant.kotTakeaway.test.js src/controllers/createManualOrder.payPrint.test.js src/controllers/settleCounterOrder.test.js` — all pass; plus re-run an existing order/settle test for no-regression (dine-in settle still prints bill).
- [ ] Client: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/SettleSheet.test.jsx src/pages/owner/spotmap/__tests__/OrderScreen.test.jsx <orders + settings tests> && npm run build` — pass + clean.
- [ ] Manual smoke (dev, Sip & Kush): punch a takeaway order → only KOT prints (no bill); "Pay & punch" with cash/UPI → bill prints + order shows paid; "Punch (pay later)" → KOT only → Orders page "Settle / Pay" → bill prints + paid; Settings → uncheck "Print KOT for takeaway/counter" → takeaway punch prints no KOT; per-order "Skip KOT" suppresses one ticket; dine-in punch prints no bill, dine-in settle still prints the bill.
- [ ] Commit any fixes: `test(fast-pos): pay-&-punch verification`.

---

## Self-Review notes (author)

- **Spec coverage:** §A no-bill-on-punch + bill-at-settle (Task 2 removes receipt-on-punch; Tasks 2/3 print bill on pay); §B pay-&-punch (Task 2 server + Task 5 client + Task 4 sheet); §C skip-KOT (Task 1 setting + Task 2 rule + Task 5 per-order toggle + Task 7 UI); §D pay-later settle (Task 3 endpoint + Task 6 UI); settle-sheet reuse (Task 4). All covered.
- **Type consistency:** payment payload `{ paymentMethod } | { paymentSplits } (+ manualDiscount)` + `skipKot` used identically in Tasks 2/3/5/6; `SettleSheet` `mode`/`onConfirm`/`primaryLabel`/`lineItems`/`total` consistent across Tasks 4/5/6; KOT rule string identical to Global Constraints.
- **Risk:** Task 2 edits the hot `createManualOrder` path — the print-rule + payment must not break the plain dine-in/counter punch (covered by the no-payment cases). Task 4 must keep the existing session-mode SettleSheet behavior byte-for-byte (gate new behavior behind `mode !== 'session'`).
- **Decision:** pay-&-punch goes through `createManualOrder` with payment in the punch payload (one round-trip), not create-then-settle.
