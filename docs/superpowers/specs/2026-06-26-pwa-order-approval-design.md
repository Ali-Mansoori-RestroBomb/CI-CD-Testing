# PWA Order Approval (Accept / Reject) — Design Spec

**Date:** 2026-06-26 · `[global]` owner feature. When enabled, **dine-in customer-PWA (scan-to-order) orders wait for staff Accept/Reject** instead of flowing straight to the kitchen. Controlled by a toggle in **general settings**. **Generalizes the existing room-service approval flow** — most plumbing already exists.

**What already exists (reused, not rebuilt):** `Order.status` `pending_approval`/`rejected`; a working approve/reject flow for room service (`roomService.controller.js`); `createOrder` already branches to `pending_approval` (room) + emits a pending socket event; and the **customer PWA already fully handles** "Awaiting approval", "Order declined" (+ reason), and "Order again" — **no PWA change needed.**

**Scope (chosen):** dine-in PWA orders only (delivery flows as today; room service keeps its own existing approval). Accept/Reject available to **owner / manager / cashier / kitchen**.

---

## 1. Setting (general settings)
- `Restaurant.settings.pwaOrderApproval: Boolean` (default `false`). `patchMe` already merges unknown `settings.*` through — only the model field + the client toggle are needed.
- **Client:** a toggle on `client/src/pages/owner/SettingsPage.jsx` — "Require approval for customer orders" with a one-line description ("Dine-in QR orders wait for you to Accept/Reject before they reach the kitchen"). Saves via `PATCH /restaurants/me { settings: { pwaOrderApproval } }`.

## 2. `createOrder` honors the setting (dine-in PWA → pending_approval)
- In `order.controller.js createOrder`, the `initialStatus` chain (the `isRoomOrder` / `needsPrePay` / `useRail` branch ~lines 519-528): add — when `restaurant.settings.pwaOrderApproval === true` **and** the order is a **dine-in** PWA order (a table order, **not** room, **not** delivery, **not** `payment_pending`/pre-pay) → `initialStatus = 'pending_approval'`.
- **On save of a pending order:** mirror the room-pending branch — **do NOT** emit `order:new` to the kitchen or print KOT/receipt yet; **do** still notify staff: fire `sendPushForNewOrder` (owner push → deep-links to the order, reusing the #8 work) and emit a staff-facing pending event (`order:new`-style to the dashboard room, or reuse `room:order_pending` generalized) so the Orders page surfaces it. Stock is still deducted at create (reserves it — see §5).

## 3. General Accept / Reject endpoints
Generalize the room-only flow to any `pending_approval` order:
- `PATCH /restaurants/:restaurantId/orders/:orderId/approve` and `.../reject` — auth gate = owner/manager/cashier/kitchen (a role set broader than `requireCaptain`; e.g. `requireRestaurantRole('owner','manager','cashier','kitchen','supervisor')`).
- **Approve:** atomic `findOneAndUpdate({ _id, restaurantId, status:'pending_approval' }, { status:'received', ...actedBy/At })`; then do what was deferred at create — emit `order:new` to the kitchen, send the customer `order:updated`, **print receipt + KOT** (reuse the createOrder post-save block / the room approve logic). Returns the order.
- **Reject:** atomic to `status:'rejected'` with a required `captainNote`/reason; emit `order:updated` to the customer; **restore stock** (§5). Returns the order.
- These work for **any** pending_approval order (dine-in or room). The existing room-service queue/captain endpoints stay; the captain flow is unaffected. (Optional: point both at a shared `approveOrder`/`rejectOrder` helper to avoid divergence.)

## 4. Dashboard Accept / Reject UI (owner/manager/cashier/kitchen)
- **OrderDetailDrawer** (`client/src/pages/owner/OrderDetailDrawer.jsx`): for a `pending_approval` order, show prominent **Accept** + **Reject** buttons (Reject opens a small required-reason prompt). Call the new endpoints; on success refresh. The drawer already badges `pending_approval` (warning) + shows the rejection reason for `rejected` — reuse.
- **OrdersPage** (`client/src/pages/owner/OrdersPage.jsx`): surface pending orders prominently — a **"Pending approval (N)"** indicator/section (the page already has the `pending_approval` label/colour + the room tab); inline Accept/Reject on the row (or open the drawer). A new pending order arriving (the §2 event) refreshes the list; the existing new-order **push notification deep-links** to it (the #8 work).
- **KDS:** a `pending_approval` order should **not** appear in the active kitchen queue until approved — if the KDS currently includes `pending_approval` in its active statuses, exclude it (or show it read-only as "awaiting approval"). Confirm/adjust in the build.

## 5. Stock on reject (fix the latent bug)
- `createOrder` deducts stock immediately (recipe + packaging) regardless of status — so a pending order's stock is **reserved**. **Approve** keeps it deducted (correct). **Reject** must **restore** it: call `restoreRecipeStock` + `restorePackaging` (mirroring `cancelOrder`) in the reject handler.
- **Also fixes the existing room-service reject**, which currently drops the deducted stock — route both rejects through the same restore.

## 6. Customer PWA — no change
The PWA already shows "Awaiting Captain Approval" / amber pending banner / "Order Declined" + reason + "Order again", and polls `getOrderStatus` + listens for `order:updated`. The reject emits `order:updated` → the customer sees it. (Copy nit: the PWA says "Captain" — optionally generalize the label to "staff/restaurant", but out of scope unless trivial.)

---

## Reuse / constraints
- Reuse the room-service approve/reject logic, the PWA pending/rejected UI, the `pending_approval`/`rejected` statuses, the #8 new-order push + deep-link. ES modules; NO emoji; orange design + shared `ui/`. Backward-compatible: setting off → orders flow exactly as today (no order is held).
- Atomic `findOneAndUpdate({ status:'pending_approval' })` so two staff can't double-approve. Stock restore on reject is non-fatal but must run.

## Testing
- **Server:** with `pwaOrderApproval:true`, a dine-in PWA `createOrder` → `pending_approval` (no KOT/kitchen emit; push fires); with it off → `received` as today; delivery/room unaffected. Approve → `received` + KOT/kitchen emit; reject → `rejected` + reason + **stock restored** (assert the deducted ingredients come back); reject without reason → 400; approve/reject of a non-pending order → 409/400; the role gate (a non-allowed role → 403); double-approve race → one wins.
- **Client:** OrderDetailDrawer shows Accept/Reject for pending orders + calls the endpoints; OrdersPage surfaces the pending count + the new order refreshes; the settings toggle saves `pwaOrderApproval`.
- **No-regression:** room-service approval still works; non-pending order flows unchanged; setting off = today's behaviour.

## Build slices
1. **Setting** — `Restaurant.settings.pwaOrderApproval` + the SettingsPage toggle.
2. **createOrder branch** — dine-in PWA + setting → `pending_approval` (hold KOT/kitchen, still push + dashboard event).
3. **Approve/Reject endpoints** — general handlers + role gate + **stock restore on reject** (shared helper; fixes room reject too).
4. **Dashboard UI** — Accept/Reject on OrderDetailDrawer + the pending surfacing on OrdersPage; KDS excludes pending.
5. **Verify** — server + client + no-regression.

## Open decisions (leans)
- **Pending socket event:** reuse `room:order_pending` (generalized) vs a new `order:pending_approval`. Lean: a clearly-named general event the OrdersPage listens to, plus the existing push for the owner.
- **OrdersPage surfacing:** a dedicated "Pending approval" section/tab vs inline highlight. Lean: a top "Pending approval (N)" banner/section with inline Accept/Reject (fastest for a busy counter).
- **PWA "Captain" copy:** leave as-is vs generalize to "restaurant". Lean: leave (out of scope) unless a trivial label swap.
