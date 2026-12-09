# Order Reconciliation + Audit Log

**Date:** 2026-07-06
**Status:** Design approved, spec under review
**Area:** `server/src/controllers/order.controller.js`, new `OrderAudit` model + `orderAudit.service.js`, new `orderReconcile.service.js`, client Orders page / `OrderDetailDrawer.jsx`

## Problem

Owners/managers can't correct an order after it's placed. Today there's `voidOrderItem` (cancel one line, restore stock) and `cancelOrder`, but no way to **add** items, **change quantities**, or **adjust** the discount/charges — i.e. reconcile the bill to what actually happened. There's also **no audit trail** of who changed an order or how. The existing `AuditLog` model is superadmin-only (refs `Admin`, platform-only category/target enums, 365-day TTL) and is the wrong shape for restaurant staff editing orders.

## Goal

On the Orders page, let **owner/manager only** reconcile an order — add items, remove/void items, change quantities, and add/change a discount or extra charge — with totals recomputing automatically. **Every** order change (reconcile + settle, void, cancel, rider assign, status change) is recorded in a durable, restaurant-scoped **audit log**, viewable as a per-order **History** timeline.

## Non-goals (v1)

- Per-item **price overrides** (prices come from the menu/variant only).
- Editing **payment method/split** or **customer** name/phone via reconcile.
- **Un-cancelling** — cancelled orders are locked (not editable).
- Recording the payment collection/refund **inside** the system when a paid order's total changes — the delta is **flagged only**; the owner settles it outside the system (their explicit choice).
- Editing the **delivery fee** (`deliveryCharge` is preserved as-is through reconcile).

## Locked decisions

1. **Editable:** items (add / remove / change qty) + adjustments (manual discount, extra charges). No price override, no payment/customer edit.
2. **Which orders:** any order that is **not cancelled**, including already-**paid** ones. Cancelled orders are locked.
3. **Paid-order delta:** when reconcile changes the total of a paid order, **flag** the delta ("Customer owes ₹X" / "Refund ₹X") in the response + audit; do **not** mutate `payment.status` (money handled outside the system).
4. **KOT on add:** default **off**; a `sendKot` flag prints a KOT for the added items when set.
5. **Audit scope:** **all** order changes, shown in a **History** tab on the order detail drawer.
6. **RBAC:** reconcile is **owner/manager only** (`requireOwnerOrManager`).

## Architecture

A single **reconcile** endpoint takes the desired order state, diffs it against the stored order, applies the changes through the existing stock path, recomputes totals, flags any paid-order delta, optionally prints a KOT, and writes **one** audit entry. A small **audit service** records entries for reconcile and is also called from the existing mutations. The client adds an owner/manager-only **Edit / Reconcile** panel and a **History** tab to the order detail drawer.

### New model — `server/src/models/OrderAudit.js`

```
{
  restaurantId: ObjectId (indexed, required),
  orderId:      ObjectId (required),
  orderNumber:  String,
  action:       String enum: ['reconcile','settle','void_item','cancel','assign_rider','status_change'],
  performedBy:  { id: ObjectId|null, name: String, role: String },
  changes:      [{ field: String, from: Mixed, to: Mixed }],   // human-readable diff
  note:         String default '',
  createdAt:    Date default now,
}
// index { orderId: 1, createdAt: -1 } ; index { restaurantId: 1, createdAt: -1 }
```

No TTL (order history is durable). New collection — no migration.

### Audit service — `server/src/services/orderAudit.service.js`

```
recordOrderAudit({ req, order, action, changes = [], note = '' }) -> Promise<void>
```
- Reads `performedBy` from `req.user` (`{ id, name, role }`).
- Writes one `OrderAudit` doc. **Best-effort**: wrapped so a failure logs and never throws (must never block the underlying mutation).
- Exposes a small helper `diff(before, after, fields)` returning `[{field, from, to}]` for the changed fields only.

### Reconcile service — `server/src/services/orderReconcile.service.js`

`reconcileOrder(order, restaurant, payload)` — pure-ish domain logic (no res), returns `{ order, delta, addedItems }`:
1. If `order.status === 'cancelled'` → throw 409 "Cancelled orders can't be edited".
2. **Item diff.** `payload.items` is the desired line set. Existing lines carry their subdoc `_id`; new lines have none.
   - Match by `_id`: same id → quantity change (Δqty); missing id → **removed**; no id → **added** (resolve menu price/variant/modifiers server-side, never trust client price).
3. **Stock.** For added qty → `deductRecipeStock`; for removed/reduced qty → `restoreRecipeStock` (same functions `voidOrderItem` uses). Manual-mode dishes handled by the mutator as usual.
4. **Recompute.** `subtotal = Σ line (price+modifiers)×qty`; apply `payload.manualDiscount` and `payload.charges` (preset+adhoc rules mirror `createManualOrder`); recompute `roundOff` and `total`. `deliveryCharge` preserved.
5. **Paid delta.** If `order.payment?.status === 'paid'`: `delta = newTotal − (order.payment.amount ?? oldTotal)`. Return it; do **not** change `payment.status`.
6. Persist item edits, discount, charges, totals.
7. Returns `addedItems` (for optional KOT) and `delta`.

### Reconcile controller + route

`POST /restaurants/:restaurantId/orders/:orderId/reconcile` — `requireOwnerOrManager` + `requireActivePlan` (route in `order.routes.js`). Controller `reconcileOrderController`:
- Load order (404 if missing); call `reconcileOrder`.
- If `payload.sendKot` and `addedItems.length` → `printOrderKOT` for the added items (best-effort, mirrors existing KOT calls).
- `recordOrderAudit({ req, order, action: 'reconcile', changes, note: payload.note })` where `changes` summarizes item add/remove/qty + discount/charge/total deltas.
- Emit `order:updated` to `restaurant:${rid}` + `/customer` room.
- Respond `{ order, delta }` (delta drives the "owes/refund" banner).

### Audit read endpoint

`GET /restaurants/:restaurantId/orders/:orderId/audit` — `requireOwnerOrManager`. Returns `OrderAudit` docs for the order, `createdAt` desc.

### Instrument existing mutations (complete the timeline)

Add a `recordOrderAudit(...)` call to each, with a concise `changes`/`note`:
- `settleCounterOrder` (counter/delivery) → `action:'settle'`, note = method + amount.
- table settle (`table.controller.js` settle path) → `action:'settle'`.
- `voidOrderItem` → `action:'void_item'`, changes = the removed line.
- `cancelOrder` → `action:'cancel'`, note = reason if any.
- `assignRider` → `action:'assign_rider'`, changes = rider from→to.
- `updateOrderStatus` → `action:'status_change'`, changes = status from→to.

These calls are best-effort and additive; they don't change existing behavior.

### Client

`client/src/pages/owner/OrderDetailDrawer.jsx` (+ `OrdersPage.jsx` action, `client/src/api/orders*`):
- **Role gate:** show the **Edit / Reconcile** button only when `authStore.user.role ∈ {owner, manager}` and order not cancelled.
- **Reconcile panel:** item rows with qty steppers + remove; add-item search (reuse the menu/order-items source the POS uses); manual-discount + extra-charge fields; a **"Send added items to kitchen"** checkbox (`sendKot`); a **note** field; **Save**. On save → `POST …/reconcile`. If `delta !== 0` and order was paid, show a banner: `delta > 0 → "Customer owes ₹{delta}"`, `< 0 → "Refund ₹{-delta}"`.
- **History tab:** timeline from `GET …/audit` — each row: action label, who (`performedBy.name` + role), time, and the `changes` (from → to). Read-only.

## Data flow

```
Owner taps Edit → edits items/discount/charge (+sendKot, note) → Save
  → POST /orders/:id/reconcile
  → reconcileOrder: diff → stock deduct/restore → recompute totals → paid delta
  → optional KOT for added items
  → recordOrderAudit(action:'reconcile', changes)
  → emit order:updated ; respond {order, delta}
  → UI updates order + shows owes/refund banner ; History tab shows the new entry
Other mutations (settle/void/cancel/assign/status) → recordOrderAudit(...) inline
```

## Error handling

- Cancelled order → 409; order not found → 404; non-owner/manager → 403 (middleware).
- Stock restore/deduct failures are non-fatal for the void path today; reconcile treats a **deduct** failure on an added item as a hard error (400, roll back that add) so we never bill an item we couldn't stock-account; **restore** failures are logged non-fatal (mirrors `voidOrderItem`).
- Audit write failure never blocks the mutation (logged).

## Testing

Server (`node --test`, `MONGOMS_ARCH=arm64`):
- Reconcile **add** item → subtotal/total up, stock deducted, `OrderAudit(action:'reconcile')` written with the diff.
- Reconcile **remove**/**reduce qty** → total down, stock restored.
- Reconcile **discount/charge** → total recomputes.
- **Paid order** reconcile that raises total → response `delta > 0`, `payment.status` stays `'paid'`.
- **Cancelled order** → 409.
- **RBAC:** cashier → 403; owner/manager → 200 (middleware-level test).
- `GET …/audit` returns entries newest-first.
- Instrumentation: `settleCounterOrder` / `voidOrderItem` / `cancelOrder` / `assignRider` / `updateOrderStatus` each write an `OrderAudit` row.

Client: esbuild-parse verify; manual browser check of the reconcile panel (add/remove/qty/discount, sendKot, owes/refund banner) and the History tab; confirm the Edit button is hidden for a cashier login.

## Rollout

New `OrderAudit` collection (no migration). No new env vars. Reconcile + audit read are **role-gated** (owner/manager), no plan gate (operational). Additive audit calls in existing controllers are behavior-preserving.
