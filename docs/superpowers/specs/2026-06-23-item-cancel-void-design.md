# Item-Level Cancel (Void) — Design Spec

**Date:** 2026-06-23 · Fast POS / Orders follow-up.

Let an owner/manager **cancel (void) a single line item** within an order — not just the whole order. The data model and bill logic already exist (`Order.items[].billAdjustment.voided` + `isItemVoided` exclusion in `computeSessionBill` + per-item `restoreRecipeStock([item])`); what's missing is the **endpoint + UI** to set it. This mirrors the existing whole-order cancel (`cancelOrder`).

**Decisions (locked):** void the **whole line** (not partial quantity); control appears on **both** the Orders-page order detail **and** the Fast POS running-order sheet; **no automatic KOT action** in v1 (staff tell the kitchen).

---

## A. Server — void-item endpoint

New `voidOrderItem(req, res, next)` in `server/src/controllers/order.controller.js` + route:

`POST /restaurants/:restaurantId/orders/:orderId/items/:itemId/cancel` — auth `requireOwnerOrManager` + `requireActivePlan` (same as `cancelOrder`). Body: `{ reason?, reasonNote?, password? }`.

Behavior (mirror `cancelOrder` where noted):
- Load the order by `_id` + `restaurantId` (404 if missing). Find the line item by its subdoc `_id` (404 if missing).
- **409** if the item is already voided (`item.billAdjustment?.voided === true`) or the order's `status === 'cancelled'`.
- **Password gate (same rule as `cancelOrder`):** if the order/bill is **settled** (`order.payment?.status === 'paid'` OR the table session's `payment.status === 'paid'`) → require a non-empty `password`; else 403. Unsettled ⇒ no password.
- Set the item's `billAdjustment`:
  ```js
  item.billAdjustment = {
    voided: true,
    reason: ['cancelled','wrong_qty','wrong_price','customer_complaint','other'].includes(reason) ? reason : 'cancelled',
    reasonNote: reasonNote ? String(reasonNote).trim().slice(0, 200) : undefined,
    originalQty: item.quantity,
    originalPrice: item.price,
    adjustedBy: req.user.id,
    adjustedAt: new Date(),
  };
  ```
- **Restore that item's recipe stock:** `await restoreRecipeStock([item], restaurantId, { orderId: order._id, performedBy: req.user.id })` (best-effort, same as `cancelOrder`).
- **Recompute + persist the order total:** reuse `computeSessionBill({ manualDiscount: order.manualDiscount }, [order], gstRate)` (it already excludes voided lines) → set `order.subtotal` = non-voided raw subtotal, `order.total` = `grandTotal`. (`gstRate = restaurant.settings?.gstRatePercent`.) `markModified('items')` + save.
- Emit `order:updated` (the existing socket the order flow uses) so KDS/Orders/Fast-POS refresh.
- Return the updated order.

**Notes:**
- Voiding the **last** active line just leaves the order at total 0 — **no auto-cancel** of the order.
- Voiding a line on an **already-paid** order is allowed (with password) and recomputes the total, but there is **no automatic refund** — staff handle that off-system.

---

## B. Client — per-item Cancel control

A small **Cancel** (×) control on each non-voided line item, in:
1. **Orders-page order detail** (`OrderDetailDrawer.jsx` — where whole-order cancel lives; if the drawer doesn't currently list items, add a compact items list with the control).
2. **Fast POS running-order sheet** (`RunningOrderSheet.jsx` — currently a read-only `<li>` item list; add the control per row).

Flow on click:
- A small confirm with a **reason** dropdown (`Cancelled · Wrong item · Wrong qty · Customer complaint · Other`, mapping to the enum) + an optional note.
- If the order/bill is settled, also prompt for the **password** (same UX as the whole-order cancel password prompt).
- Call `POST /orders/:orderId/items/:itemId/cancel` with `{ reason, reasonNote?, password? }`, then refresh the order/list.
- **Voided lines render struck-through** with a "Voided" tag (kept visible for the record) and excluded from the displayed total.

Reuse the existing cancel-order api helper pattern + the password-prompt UX already used for whole-order cancel. NO emoji — inline SVG.

---

## C. Bill / totals / reporting

- The **session/dine-in bill** already excludes voided items (`isItemVoided` in `computeSessionBill`) — no change.
- The **order's own `total`/`subtotal`** are recomputed + persisted on void (§A), so the Orders page, settle sheet, and reports reflect the voided line.
- No KOT print on void (v1).

---

## Testing

- **Server (`node --test` + mongodb-memory-server):**
  - Void an item on an unsettled order → item `billAdjustment.voided===true` + reason + `adjustedBy/At`; order `total` recomputed (drops the voided line); `restoreRecipeStock` called for `[item]` (assert via a Recipe + ingredient stock delta, or stub).
  - Settled order (paid) → void without password → 403; with password → succeeds.
  - Already-voided item → 409; cancelled order → 409; unknown order/item → 404.
  - Voiding one of two items leaves the other; total = remaining line (+ GST/charges) — assert the recompute matches `computeSessionBill`.
- **Client (vitest):** the order detail + running-order sheet show a Cancel control on a non-voided line; clicking it (with a reason) calls `POST /orders/:id/items/:itemId/cancel`; a voided line renders struck-through with no Cancel control.
- Build passes; no-regression on order/settle suites (whole-order `cancelOrder` untouched).

## Global constraints
- Mirror `cancelOrder`: password only when settled; restore stock; record who/why. Reuse `computeSessionBill` for the recompute (don't duplicate GST/discount math).
- Whole-line void only (no partial quantity in v1). No automatic KOT or refund.
- NO emoji. Server ES modules. Owner/manager only.

## Open decisions (resolve in planning)
- Whether the order line items carry a stable subdoc `_id` to address them (Mongoose default — confirm; else address by index). Prefer `_id`.
- The exact reason-capture UX (inline dropdown vs a tiny modal) — pick what fits each surface; the running-order sheet is space-constrained.
