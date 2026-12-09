# PWA Order Approval (Accept / Reject) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** When `settings.pwaOrderApproval` is on, dine-in customer-PWA orders wait for staff Accept/Reject before reaching the kitchen — generalizing the existing room-service approval flow.

**Architecture:** A new boolean setting gates a `createOrder` branch that holds dine-in PWA orders as `pending_approval` (no KOT/kitchen emit yet, but the owner is still notified). General approve/reject endpoints (owner/manager/cashier/kitchen) flip the order to `received` (approve → emit + print, the deferred work) or `rejected` (+ restore stock). Dashboard Accept/Reject UI. The customer PWA already handles the pending/rejected states — no PWA change.

**Tech Stack:** Node ESM + Express + Mongoose + Socket.IO; React + Vite + Tailwind + Vitest. Server tests `node --test` (`MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod`); client `npx vitest run` (node 22 x64).

**Spec:** `docs/superpowers/specs/2026-06-26-pwa-order-approval-design.md`.

## Global Constraints
- **Scope:** dine-in PWA orders only (NOT delivery, NOT room — room keeps its own flow, NOT pre-pay/`payment_pending`). Accept/Reject auth = owner/manager/cashier/kitchen/supervisor.
- **Backward-compatible:** `settings.pwaOrderApproval` off (default) → orders flow EXACTLY as today (nothing held).
- Atomic `findOneAndUpdate({ status:'pending_approval' })` so two staff can't double-approve. **Reject restores stock** (`restoreRecipeStock` + `restorePackaging`, mirroring `cancelOrder`). ES modules. NO emoji (inline SVG). Orange design + shared `ui/`. Client tasks end with `npm run build`. Don't commit `sdd/`.

---

### Task 1: Setting — `pwaOrderApproval` + the general-settings toggle

**Files:** Modify `server/src/models/Restaurant.js` (the `settings` subschema); `client/src/pages/owner/SettingsPage.jsx`; Test `client/src/pages/owner/__tests__/settingsPwaApproval.test.jsx` (or extend an existing SettingsPage test)
**Interfaces — Produces:** `Restaurant.settings.pwaOrderApproval: Boolean` (default false).

- [ ] **Step 1: Read** the `settings` subschema in `Restaurant.js` (find `roomServiceEnabled` for the pattern) + how `SettingsPage.jsx` reads `restaurant.settings.*` and saves a toggle via `PATCH /restaurants/me { settings: { ... } }`.
- [ ] **Step 2: Write the failing client test** — the SettingsPage renders a "Require approval for customer orders" toggle reflecting `restaurant.settings.pwaOrderApproval`; toggling + saving PATCHes `/restaurants/me` with `{ settings: { pwaOrderApproval: true } }`.
- [ ] **Step 3: Run** `cd client && npx vitest run src/pages/owner/__tests__/settingsPwaApproval.test.jsx` — FAIL.
- [ ] **Step 4: Implement.**
  - `Restaurant.js`: add `pwaOrderApproval: { type: Boolean, default: false }` to the `settings` subschema (near `roomServiceEnabled`). (`patchMe` already merges `settings.*` through — no controller change.)
  - `SettingsPage.jsx`: add the toggle (reuse the page's existing toggle component/pattern) with a one-line helper ("Dine-in QR orders wait for you to Accept/Reject before they reach the kitchen"); wire to local state + the existing save handler. Orange design, inline SVG, no emoji.
- [ ] **Step 5: Run the test** + `npm run build` — pass + clean.
- [ ] **Step 6: Commit** — `feat(orders): pwaOrderApproval setting + general-settings toggle`

---

### Task 2: `createOrder` holds dine-in PWA orders for approval

**Files:** Modify `server/src/controllers/order.controller.js` (`createOrder` — the `initialStatus` chain ~519-528 + the post-save emit/print block ~615-626); Test `server/src/controllers/createOrderApproval.test.js`
**Interfaces — Consumes:** `Restaurant.settings.pwaOrderApproval` (Task 1).

- [ ] **Step 1: Read** `createOrder` — the `isRoomOrder`/`needsPrePay`/`useRail` `initialStatus` chain (~519-528), the post-save branch that emits `room:order_pending` vs `order:new` + push + print (~615-626), and the stock-deduct calls (~600-602).
- [ ] **Step 2: Write the failing test** (MongoMemoryServer): with `restaurant.settings.pwaOrderApproval = true`, a **dine-in** PWA `createOrder` (a normal table, not room/delivery/pre-pay) → saved order `status === 'pending_approval'`; with the setting false → `status === 'received'` (as today); a **delivery** order with the setting true → unaffected (not pending). (Assert on the persisted order status; you can spy that `order:new`/KOT is NOT emitted for the pending one — at minimum assert the status + that the existing room/received paths are unchanged.)
- [ ] **Step 3: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/createOrderApproval.test.js` — FAIL.
- [ ] **Step 4: Implement.**
  - In the `initialStatus` chain, add a branch: when `restaurant.settings?.pwaOrderApproval === true` AND it's a dine-in order (`!isDelivery && !isRoomOrder && table` present) AND not `needsPrePay` → `initialStatus = 'pending_approval'`. (Order the branch so room/pre-pay still win their existing statuses.)
  - In the post-save block: treat a `pending_approval` dine-in order like the room-pending branch — **do NOT** emit `order:new` to the kitchen or print receipt/KOT; **do** still fire `sendPushForNewOrder` (owner) and emit a staff-facing pending event so the dashboard surfaces it (reuse/extend the existing pending emit — e.g. emit `order:pending_approval` to the restaurant/staff room, alongside whatever the room path emits). Stock is still deducted at create (unchanged — it reserves the order).
- [ ] **Step 5: Run the test** + `node --check order.controller.js` — pass.
- [ ] **Step 6: Commit** — `feat(orders): hold dine-in PWA orders as pending_approval when the setting is on`

---

### Task 3: General Accept / Reject endpoints (+ stock restore on reject)

**Files:** Create `server/src/controllers/orderApproval.controller.js` (or add to `order.controller.js`); Modify `server/src/routes/` (the authenticated orders routes) + `server/src/controllers/roomService.controller.js` (route its reject through the shared restore); Test `server/src/controllers/orderApproval.test.js`
**Interfaces — Produces:** `PATCH /restaurants/:restaurantId/orders/:orderId/approve` + `.../reject`.

- [ ] **Step 1: Read** `roomService.controller.js` `approveOrder` (~109) + `rejectOrder` (~147) (the atomic update + the emit/print they do), `order.controller.js` `cancelOrder` (~2414-2418 — the `restoreRecipeStock` + `restorePackaging` calls + their imports), and how the authenticated orders routes + role middleware are wired (find `requireRestaurantRole`/the pre-composed exports).
- [ ] **Step 2: Write the failing test** (MongoMemoryServer): seed a `pending_approval` dine-in order whose items deducted stock. `approve` → status `received`, returns the order (assert it would emit to kitchen — at least the status flip + actedBy). `reject` with a reason → status `rejected`, `captainNote` set, **the deducted ingredient stock is restored** (assert `Ingredient.currentStock` returns to its pre-order value); `reject` without a reason → 400; approve/reject of a non-pending order → 409 (or 400); a disallowed role → 403; double-approve (second call) → 409 (atomic guard).
- [ ] **Step 3: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/orderApproval.test.js` — FAIL.
- [ ] **Step 4: Implement.**
  - `approveOrder(req,res)`: atomic `Order.findOneAndUpdate({ _id, restaurantId, status:'pending_approval' }, { $set:{ status:'received', captainActedBy:req.user.id, captainActedAt:new Date() } }, { new:true })`; if null → 409 `'Order is not pending approval'`. Then do the deferred work: emit `order:new` to the kitchen + `order:updated` to the customer, and print receipt + KOT (reuse the helper the room `approveOrder` / createOrder post-save uses — import `printOrderReceipt`/`printOrderKOT` + the socket emitters). Return the order.
  - `rejectOrder(req,res)`: require `req.body.captainNote`/`reason` (else 400); atomic to `status:'rejected'` + `captainNote` + actedBy/At; if null → 409. **Restore stock:** call `restoreRecipeStock(order...)` + `restorePackaging(order, restaurantId, ...)` (same as `cancelOrder`). Emit `order:updated` to the customer. Return the order.
  - **Shared restore:** factor the reject's restore into a small helper (or just call the same two functions) and have `roomService.controller.rejectOrder` call it too (fixes the room reject dropping stock). Keep room's existing behavior otherwise.
  - **Routes:** `PATCH /restaurants/:restaurantId/orders/:orderId/approve` + `/reject`, gated by `requireRestaurantRole('owner','manager','cashier','kitchen','supervisor')` (or the matching pre-composed middleware). Mount near the other authenticated orders routes.
- [ ] **Step 5: Run the test** + `node --check` the touched controllers — pass.
- [ ] **Step 6: Commit** — `feat(orders): general Accept/Reject endpoints + restore stock on reject`

---

### Task 4: Dashboard Accept / Reject UI + pending surfacing

**Files:** Modify `client/src/pages/owner/OrderDetailDrawer.jsx`, `client/src/pages/owner/OrdersPage.jsx`; the KDS active-status list (`client/src/pages/.../CafeView.jsx` or the KDS that includes `pending_approval`); `client/src/api/` (add approve/reject calls if not present); Test the OrderDetailDrawer/OrdersPage tests
**Interfaces — Consumes:** the approve/reject endpoints (Task 3) + the pending event (Task 2).

- [ ] **Step 1: Read** `OrderDetailDrawer.jsx` (the `pending_approval` badge + the `rejected` reason render ~537-539 + the action buttons area), `OrdersPage.jsx` (the status labels/colors + the tab filters + how it lists/refreshes orders + its socket listeners), and the KDS `ACTIVE_STATUSES` that currently includes `pending_approval`. Find the orders API helper.
- [ ] **Step 2: Write the failing test** — OrderDetailDrawer: a `pending_approval` order shows **Accept** + **Reject** buttons; clicking Accept calls the approve endpoint; clicking Reject opens a required-reason prompt then calls reject. OrdersPage: a "Pending approval (N)" surface lists pending orders with inline Accept/Reject; the count reflects pending orders. Keep existing tests green.
- [ ] **Step 3: Run** `cd client && npx vitest run src/pages/owner/` — FAIL.
- [ ] **Step 4: Implement** (ui-ux-pro-max for the buttons/banner):
  - `OrderDetailDrawer`: for `status === 'pending_approval'`, render prominent **Accept** (primary) + **Reject** (secondary, opens a small required-reason input) calling the API helpers; on success close/refresh. Reuse the existing pending badge + rejected-reason display.
  - `OrdersPage`: a top **"Pending approval (N)"** section/banner listing pending orders with inline Accept/Reject (or row-open the drawer); wire the Task-2 pending socket event to refresh; the existing new-order push deep-links here.
  - **KDS:** remove `pending_approval` from the KDS active statuses (so unapproved orders don't show in the kitchen queue) — or render read-only "awaiting approval"; simplest: exclude it.
  - `api/`: add `approveOrder(rid, orderId)` + `rejectOrder(rid, orderId, reason)` helpers if missing. Orange design, inline SVG, no emoji.
- [ ] **Step 5: Run the tests** + `npm run build` — pass + clean.
- [ ] **Step 6: Commit** — `feat(orders): dashboard Accept/Reject UI + pending-approval surfacing`

---

### Task 5: Verification & no-regression
- [ ] **Step 1:** Server: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/createOrderApproval.test.js src/controllers/orderApproval.test.js` + the room-service tests if any (`grep -rl roomService src/**/*.test.js`) — all pass (room approval still works).
- [ ] **Step 2:** Client: `cd client && npx vitest run src/pages/owner/ && npm run build` — pass + clean.
- [ ] **Step 3:** Confirm backward-compat: setting OFF → `createOrder` yields `received` (no order held); delivery/room unaffected; reject restores stock (room reject too).
- [ ] **Step 4: Commit** — `test(orders): verify PWA order approval + no-regression`

---

## Self-Review notes (author)
- **Spec coverage:** §1 setting (T1) · §2 createOrder branch (T2) · §3 approve/reject endpoints + §5 stock restore (T3) · §4 dashboard UI + KDS (T4) · §6 PWA no-change (verified, not a task) · verify (T5). All mapped.
- **Stock-restore on reject** isolated in T3 with an explicit assert (currentStock returns), and routed through the same helper for room (fixes the latent bug).
- **Backward-compat** asserted in T2 (setting off → received) + T5.
- **Type consistency:** `settings.pwaOrderApproval` (boolean), endpoints `/orders/:orderId/approve|reject`, status `pending_approval`→`received`/`rejected`, `captainNote` reused for the reject reason (matches the PWA + drawer which already read it), role set owner/manager/cashier/kitchen/supervisor.
- **Risk:** the approve path must replay createOrder's deferred emit+print correctly (reuse the room `approveOrder` block, not a reimplementation) — flagged in T3.
