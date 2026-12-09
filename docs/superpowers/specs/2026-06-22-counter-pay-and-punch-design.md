# Counter/Takeaway Pay-&-Punch + KOT Control — Design Spec

**Date:** 2026-06-22 · Fast POS follow-up (cafe/qsr; spot-map Fast POS).

Three connected changes to how counter/takeaway orders are punched, paid, and printed:
1. **Punch = KOT only; bill prints at settle** (today `createManualOrder` prints a receipt on *every* punch — that stops).
2. **Pay & punch** for counter/takeaway — capture payment (discount + cash/UPI/card/split + UPI QR) and print the bill at punch time, since counter orders are session-less and have no settle step today.
3. **Skip-KOT control** for takeaway/counter — a setting (default keep printing) + a per-order toggle.

Pay-&-punch and the per-order skip are **Fast POS (staff) only**. The skip-KOT *setting* is server-side (covers customer-PWA counter orders too).

---

## A. Printing rules: punch = KOT only, bill = at settle

**Current:** `createManualOrder` (`order.controller.js` ~line 899) calls `printOrderReceipt(order, restaurant)` AND `printOrderKOT(...)` on every punch — so a bill prints on every punch (dine-in and counter alike). That's wrong.

**New:**
- **On punch** (any order via `createManualOrder`): print **KOT only** (subject to §C skip rule). **Remove the `printOrderReceipt` call from the punch path.**
- **Bill prints only at settle:**
  - **Dine-in:** unchanged — `markBillDone` (the SettleSheet's "Settle & print bill") already prints the bill at settle.
  - **Counter "Pay & punch":** payment is captured at punch → the bill **does** print then (it is the settle moment) — see §B.
  - **Counter "Punch (pay later)":** KOT only at punch; bill prints when the order is settled later — see §D.
- The public customer `createOrder` path must also not print a customer bill on order (KOT only / unchanged) — verify it doesn't already print a receipt; if it does, gate it the same way (KOT only on order).

---

## B. Pay & punch (Fast POS counter/takeaway)

**Client (`OrderScreen.jsx`, counter/takeaway target):** the footer shows two actions —
- **"Pay & punch"** (primary): opens a settle sheet seeded from the **cart** (not a session). It offers: a **discount preset** (from `settings.discounts`), **payment method** cash/UPI/card/**split** (with **UPI QR** when UPI + `paymentConfig.upiId`), and the total. Confirm → one call that creates the order **already paid** + prints the bill + KOT.
- **"Punch (pay later)"** (secondary): today's behavior — create the order unpaid, no bill, KOT per the skip rule.

**Server (`createManualOrder`):** accept optional extra fields on the existing punch payload:
- `paymentMethod` (`'cash'|'upi'|'card'`) **or** `paymentSplits: [{ method, amount }]`,
- `manualDiscount` (a preset `{ name, type, value, maxAmount? }`),
- `skipKot: boolean` (§C).

Behavior:
- If a payment is provided → record it on the order (`paymentMethod` or `payment.split`, `paymentStatus: 'paid'`, `paidAt`), apply the discount, compute the order bill (items − discount + GST + round-off, reusing the existing bill-compute helper for a single order), and **print the bill receipt**. Order status follows the existing punch logic (received / preparing).
- If no payment → unpaid, **no bill** (pay-later), as today.
- KOT printed per §C in both cases.

The cart settle sheet's displayed total uses `settings.gstRatePercent` + the chosen discount; the server bill is authoritative (same inputs → same total).

---

## C. Skip-KOT control

- **Setting:** add `settings.kot.printForTakeaway` (Boolean, **default `true`** = current behavior). When `false`, takeaway/counter orders skip the KOT. Dine-in KOT is never affected.
- **Per-order toggle:** a **"Skip KOT"** toggle on the Fast POS punch screen (counter/takeaway only), sent as `skipKot` in the punch payload — a one-off for over-the-counter items needing no kitchen ticket.
- **KOT print rule** (in `createManualOrder` and any counter order-create path):
  ```
  printKot = settings.kot.enabled !== false
    && ( !isCounter || (settings.kot.printForTakeaway !== false && !skipKotPayload) )
  ```
  i.e. dine-in always prints (if KOT enabled); counter prints unless the setting is off OR the per-order skip is set.
- The setting lives in the Fast POS settings UI (a checkbox in the existing KOT/Fast-POS section). The per-order toggle lives on the order screen near the punch buttons.

---

## D. Settling a pay-later counter order

Counter orders are **session-less**, so the dine-in SettleSheet (session-based `markBillDone`) doesn't apply. Add a per-order settle:

- **Server:** `POST /restaurants/:rid/orders/:orderId/settle` — body `{ paymentMethod }` or `{ paymentSplits }` (+ optional `manualDiscount`). Guards: the order must be a counter order that isn't already paid. Records payment (`paymentMethod`/`payment.split`, `paymentStatus: 'paid'`, `paidAt`), applies the discount, computes + **prints the bill**, returns the updated order.
- **Client (`OrdersPage.jsx` / order detail):** for an **unpaid counter** order, show a **"Settle / Pay"** action → opens the same settle sheet (seeded from that order's items/total) → on confirm calls the settle endpoint. Paid counter orders show a "Paid" indicator instead.

This reuses the settle UI (discount + payment method + split + UPI QR) operating on an existing order rather than a session.

---

## Settle-sheet reuse

The settle UI (discount picker, payment chips cash/UPI/card/split, UPI QR, total, primary action) is reused in three contexts: dine-in session (existing), counter **cart** at pay-&-punch (§B), and counter **order** at pay-later (§D). Parametrize the existing `SettleSheet` (or extract a shared inner) to take a *bill source* (session bill | cart | order) + a confirm handler + a primary-button label ("Settle & print bill" / "Pay & punch"). Avoid three near-duplicate sheets.

---

## Testing

- **Server (node --test + mongomemory):**
  - `createManualOrder` punch (no payment) → KOT printed, **`printOrderReceipt` NOT called**, order unpaid.
  - `createManualOrder` with `paymentMethod`/`paymentSplits` → order `paymentStatus: 'paid'` + payment recorded + bill printed.
  - Skip-KOT: `settings.kot.printForTakeaway: false` ⇒ no KOT for a counter order; per-order `skipKot: true` ⇒ no KOT; dine-in always KOT (when enabled); default (unset) ⇒ KOT prints (current behavior preserved).
  - `POST /orders/:id/settle` → counter order becomes paid + bill printed; rejects a non-counter or already-paid order.
  - Mock the printer service (assert which print fns are/aren't called).
- **Client (vitest, node 22 x64):** OrderScreen counter footer shows "Pay & punch" + "Punch (pay later)" + a "Skip KOT" toggle; "Pay & punch" opens the settle sheet on the cart and sends payment in the punch payload; "Punch (pay later)" sends no payment. OrdersPage shows "Settle / Pay" for an unpaid counter order and calls the settle endpoint.
- Build passes; no-regression on existing order/settle/Fast-POS suites (esp. dine-in settle still prints the bill, dine-in punch no longer prints a receipt).

## Global constraints
- **Default-preserving** where it matters: `settings.kot.printForTakeaway` defaults `true` (counter KOT still prints). The bill-on-punch removal is an intended behavior change (bill now at settle) — applies to dine-in + counter.
- Pay-&-punch + per-order skip are **Fast POS only**; the skip setting is server-side (covers PWA counter orders).
- NO emoji. Server ES modules. Reuse the existing bill-compute + payment-record + print helpers (don't duplicate); reuse the SettleSheet UI.

## Open decisions (resolve in planning)
- Exact bill-compute reuse for a single counter order (a per-order variant of `computeSessionBill`, or a thin wrapper) — pick what's cleanest without duplicating GST/discount/round-off math.
- Whether "Pay & punch" goes through `createManualOrder` (payment in the punch payload) or create-then-settle — default: single `createManualOrder` call with payment, to keep one round-trip.
