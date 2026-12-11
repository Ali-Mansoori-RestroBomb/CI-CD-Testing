# Item-Level Cancel (Void) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An owner/manager can void a single line item within an order (whole line) — billing + stock adjust, password only when settled — from the Orders-page order detail and the Fast POS running-order sheet.

**Architecture:** A new `voidOrderItem` controller + route mirrors `cancelOrder` (password-if-settled, `restoreRecipeStock([item])`, record who/why) and recomputes the order total via the existing `computeSessionBill` (which already excludes voided lines). The line item's `billAdjustment.voided` schema field + `isItemVoided` bill exclusion already exist. Client adds a per-line Cancel control (reason dropdown + password-when-settled) to the order detail and the running-order sheet; voided lines render struck-through.

**Tech Stack:** Node ESM + Mongoose + `node --test` (+ mongodb-memory-server) on the server; React + Vite + Tailwind + Vitest (node 22 x64) on client.

## Global Constraints

- Mirror `cancelOrder`: password ONLY when the order/bill is settled (`order.payment?.status==='paid'` OR the table session paid); else no password. Restore the voided item's stock (`restoreRecipeStock([item], ...)`). Record `billAdjustment.{voided,reason,reasonNote,originalQty,originalPrice,adjustedBy,adjustedAt}`.
- Recompute the order total by reusing `computeSessionBill({ manualDiscount: order.manualDiscount }, [order], gstRate)` — do NOT duplicate GST/discount/round-off math.
- Whole-line void only (no partial quantity). No automatic KOT print. No automatic refund.
- Reason enum: `['cancelled','wrong_qty','wrong_price','customer_complaint','other']` (default `'cancelled'`).
- NO emoji. Owner/manager only. Server DB tests prefixed `MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod`. Client tests node 22 x64; client tasks end with `npm run build`. Do NOT commit `sdd/` files.

---

## File Structure

- `server/src/controllers/order.controller.js` — new `voidOrderItem` (Task 1).
- `server/src/routes/*.js` — route `POST /restaurants/:rid/orders/:orderId/items/:itemId/cancel` (Task 1; place near `cancelOrder`'s route).
- `client/src/api/*` — a `voidOrderItem(restaurantId, orderId, itemId, body)` helper (Task 2).
- `client/src/pages/owner/OrderDetailDrawer.jsx` — per-item Cancel control (Task 2).
- `client/src/pages/owner/spotmap/RunningOrderSheet.jsx` — per-item Cancel control (Task 3).

---

### Task 1: Server — `voidOrderItem` endpoint

**Files:**
- Modify: `server/src/controllers/order.controller.js` (new `voidOrderItem`)
- Modify: the route file that mounts `cancelOrder` (`restaurant.routes.js` — `POST /:rid/orders/:oid/cancel`)
- Test: `server/src/controllers/voidOrderItem.test.js`

**Interfaces:**
- Produces: `POST /restaurants/:restaurantId/orders/:orderId/items/:itemId/cancel` body `{ reason?, reasonNote?, password? }`. Voids the line, restores its stock, recomputes `order.total`/`subtotal`, returns the order. 404 missing order/item; 409 already-voided/order-cancelled; 403 settled-without-password.

- [ ] **Step 1: Read** `cancelOrder` (`order.controller.js` ~line 2248) for: the settled-detection (`order.payment?.status==='paid'` + the table-session paid check), the password gate, the `restoreRecipeStock(order.items, ...)` call, and `req.user`. Read `computeSessionBill` (`services/sessionBill.service.js`) signature + that `isItemVoided` reads `item.billAdjustment?.voided`. Confirm `Order.items` subdocs have `_id` (Mongoose default) so `order.items.id(itemId)` works. Find the route file + auth used by `cancelOrder`.

- [ ] **Step 2: Write the failing test** — seed a restaurant (`settings.gstRatePercent`) + an order with two items (`A` qty1 ₹100, `B` qty1 ₹60), unsettled. Cases:
  - void item A → res 200; reload order: A's `billAdjustment.voided===true`, `reason==='cancelled'`, `adjustedBy`/`adjustedAt` set; `order.total` recomputed to ~B's total (+GST/charges per computeSessionBill); B untouched.
  - settled order (`order.payment.status='paid'`) → void without password → 403; with password → 200.
  - void an already-voided item → 409; order `status:'cancelled'` → 409; unknown itemId → 404; unknown orderId → 404.
  - (stock) optional: seed a Recipe for A + an ingredient; assert `restoreRecipeStock` raised the ingredient stock (or stub `restoreRecipeStock` and assert it was called with `[itemA]`). Read an existing cancelOrder/order test for the harness + how it seeds/asserts stock.

- [ ] **Step 3: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/voidOrderItem.test.js` — Expected: FAIL.

- [ ] **Step 4: Implement** `voidOrderItem(req, res, next)`:
  - `const restaurantId = assertRestaurantMatch(req);` load `Order.findOne({ _id: orderId, restaurantId })` (404 if missing); `const item = order.items.id(itemId)` (404 if missing).
  - `if (order.status === 'cancelled') return 409`; `if (item.billAdjustment?.voided) return 409 'Item already voided'`.
  - Settled detection (mirror cancelOrder): load the session if `order.sessionId` and check paid, OR `order.payment?.status === 'paid'`. `if (isSettled && !password?.trim()) return res.status(403).json({ error: 'Password required to cancel an item on a settled order' })`.
  - Set `item.billAdjustment = { voided:true, reason: <validated default 'cancelled'>, reasonNote: <trimmed?>, originalQty: item.quantity, originalPrice: item.price, adjustedBy: req.user.id, adjustedAt: new Date() }`.
  - `await restoreRecipeStock([item], restaurantId, { orderId: order._id, performedBy: req.user.id })` (best-effort try/catch like cancelOrder).
  - Recompute: `const gstRate = restaurant.settings?.gstRatePercent; const bill = computeSessionBill({ manualDiscount: order.manualDiscount }, [order], gstRate); order.subtotal = bill.rawSubtotal ?? <sum non-voided>; order.total = bill.grandTotal;` `order.markModified('items'); await order.save();`
  - `req.app.get('io')?.to('restaurant:'+restaurantId).emit('order:updated', order.toObject());` `res.json(order);`
  - Add the route next to `cancelOrder` with the same auth (`requireOwnerOrManager`, `requireActivePlan`).

- [ ] **Step 5: Run the test — pass.** Re-run an existing cancelOrder/order test for no-regression.
- [ ] **Step 6: Commit** — `feat(orders): void a single line item (restore stock + recompute total)`

---

### Task 2: Client — per-item Cancel in the Orders-page order detail

**Files:**
- Create/Modify: `client/src/api/orders.js` (or the existing orders api module) — `voidOrderItem` helper
- Modify: `client/src/pages/owner/OrderDetailDrawer.jsx`
- Test: `client/src/pages/owner/__tests__/orderDetailVoidItem.test.jsx`

**Interfaces:**
- Consumes: `POST /restaurants/:rid/orders/:orderId/items/:itemId/cancel` (Task 1).
- Produces: a per-line Cancel control + reason/password flow reusable by Task 3 (export a small helper or component if it keeps things DRY — implementer's call).

- [ ] **Step 1: Read** `OrderDetailDrawer.jsx` — does it list the order's line items? (If not, add a compact items list.) Find the existing whole-order **cancel** action + its **password prompt** UX (in OrderDetailDrawer or OrdersPage) to mirror for the settled case, and the orders api/axios pattern + how it detects settled (`order.payment?.status==='paid'`).

- [ ] **Step 2: Write the failing test** — render `OrderDetailDrawer` for an order with two non-voided items (mock axios). Assert each non-voided line has a **Cancel** control (`aria-label="Cancel item"` or similar). Click it on item A → a reason select appears (or a confirm) → confirm → `axios.post` called with `…/orders/<oid>/items/<A._id>/cancel` and a body containing `reason`. A line whose `billAdjustment.voided` is already true renders struck-through (e.g. a "Voided" label) and has NO Cancel control. (Read an existing OrderDetailDrawer/OrdersPage test for the mount + axios mock.)

- [ ] **Step 3: Run** `cd client && npx vitest run src/pages/owner/__tests__/orderDetailVoidItem.test.jsx` — Expected: FAIL.

- [ ] **Step 4: Implement** — add the `voidOrderItem` api helper; in the order-detail items list, render a Cancel control per non-voided line; on click show a reason dropdown (the 5 enum options) + optional note, and IF `order.payment?.status==='paid'` also require the password (reuse the existing whole-order cancel password prompt pattern); call the helper; on success refresh the order. Voided lines: struck-through text + "Voided" tag, no control. NO emoji.

- [ ] **Step 5: Run the test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(orders): cancel a single item from the order detail`

---

### Task 3: Client — per-item Cancel in the Fast POS running-order sheet

**Files:**
- Modify: `client/src/pages/owner/spotmap/RunningOrderSheet.jsx`
- Test: `client/src/pages/owner/spotmap/__tests__/runningOrderVoidItem.test.jsx`

**Interfaces:**
- Consumes: the `voidOrderItem` api helper (Task 2) + the Task-1 endpoint.

- [ ] **Step 1: Read** `RunningOrderSheet.jsx` — the read-only item `<li>` list (~line 150) + how the table/order + its items are passed in, and whether the order id / item ids are available on the items (the sheet's items come from the bill fetch — confirm each carries an order id + item `_id`; if the sheet only has aggregated line items without ids, note it and add what's needed, or address by the order+item the bill provides).

- [ ] **Step 2: Write the failing test** — render `RunningOrderSheet` with a table whose `items` include order id + item ids (mock axios). Assert a Cancel control per non-voided line; clicking it (+ reason) calls `axios.post('…/orders/<oid>/items/<itemId>/cancel', { reason })`; voided lines render struck-through with no control. (Read the existing RunningOrderSheet test for the harness.)

- [ ] **Step 3: Run** `cd client && npx vitest run src/pages/owner/spotmap/__tests__/runningOrderVoidItem.test.jsx` — Expected: FAIL.

- [ ] **Step 4: Implement** — add a Cancel control per non-voided line (reuse the Task-2 reason flow/helper); call `voidOrderItem`; on success refresh the sheet (the existing onClose/refresh or re-fetch the bill). Password-when-settled applies here too if the sheet can be opened on a settled spot (mirror Task 2). Voided lines struck-through. NO emoji. If the running-order items lack the order/item ids needed, thread them from the bill fetch.

- [ ] **Step 5: Run the test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(fast-pos): cancel a single item from the running-order sheet`

---

### Task 4: Verification

- [ ] Server: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/controllers/voidOrderItem.test.js` — pass; re-run an existing `cancelOrder`/order test for no-regression.
- [ ] Client: `cd client && npx vitest run src/pages/owner/__tests__/orderDetailVoidItem.test.jsx src/pages/owner/spotmap/__tests__/runningOrderVoidItem.test.jsx && npm run build` — pass + clean.
- [ ] Manual smoke (dev, Sip & Kush): open an order with 2+ items → cancel one line → it strikes through, the total drops, stock for that item restores; on a settled order the void asks for a password; whole-order Cancel still works.
- [ ] Commit any fixes: `test(orders): item-void verification`.

---

## Self-Review notes (author)

- **Spec coverage:** §A endpoint (Task 1), §B order-detail control (Task 2) + running-order control (Task 3), §C totals recompute (Task 1 via computeSessionBill), testing (Task 4). All covered.
- **Type consistency:** the void payload `{ reason, reasonNote?, password? }` + the endpoint path `…/orders/:orderId/items/:itemId/cancel` are identical across Tasks 1/2/3; `billAdjustment` field names match the existing Order schema + `isItemVoided`.
- **Risk:** Task 1 mirrors `cancelOrder` (don't change `cancelOrder`); the recompute reuses `computeSessionBill` so voided-line exclusion is consistent with settle. Task 3's main unknown is whether the running-order line items carry the order/item ids (Step 1 resolves it; thread them if missing).
