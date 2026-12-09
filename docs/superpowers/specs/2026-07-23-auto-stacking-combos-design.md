# Auto-Stacking Combos — Design

**Date:** 2026-07-23
**Status:** Approved (design), pending implementation plan
**Branch:** `feat/stacking-combos`

## Problem

An order can only carry **one** `appliedOffer`. When a cart contains several combos, only one combo's discount is applied; every other combo's items are charged at full price, silently inflating the bill.

**Real case — 9 Teas Virar, ORD-1030:**
- Cart: Cold Coffee + Fried Momos combo, 4-Pizza Combo (Tomato/Corn/Capsicum/Onion), Burger + Fries + Coke combo.
- `subtotal` ₹783. Only `appliedOffer = "Burger + Fries + Coke @ ₹149"` (−₹46) was stored.
- The 4-Pizza Combo (should be −₹141: 4×₹110=₹440 → ₹299) got **₹0**. The operator hand-applied a ₹140 manual discount to compensate.
- Result: bill read ~₹141 too high before the manual workaround.

### Root causes
1. **Client** — `client/src/pages/owner/spotmap/OrderScreen.jsx`: clicking a combo card adds its items then `setSelectedOfferId(row.offerId)` — a **single** value. A second combo overwrites the first. Only the last combo survives to the punch (`payload.offerId = selectedOfferId`).
2. **Server** — `Order.appliedOffer` is a single object; `resolveAppliedOffer()` resolves one offer. There is no representation for multiple simultaneous combos. `order.controller.js:806` even hard-blocks stacking (`"Only one discount can be applied"`).

## Decisions (from brainstorming)

1. **Auto-stack all eligible combos.** Every combo whose items are in the cart applies automatically; the operator just adds items (via combo card or individually). No manual offer-picking for combos.
2. **Every order source.** Counter, Fast POS, customer PWA self-order, dine-in QR, delivery.
3. **Combos auto + one manual promo on top.** Auto-combos behave like `price_override` (always-on, item-level, not "the one offer"). The operator may still apply **one** cart-level thing on top: a `%`/`fixed`/code offer, a manual discount, OR loyalty (existing XOR among those three preserved).
4. **Greedy allocation** for overlapping combos (not exhaustive-optimal).
5. **New `appliedCombos[]` field**, keeping `appliedOffer` for the single manual promo (clean auto-vs-chosen split).

## Model

Two independent discount layers:

| Layer | What | Applies | Storage |
|---|---|---|---|
| **Auto combos** (new) | Every eligible combo | Automatic, server-computed from cart, stacks | `order.appliedCombos[]` (**new**) |
| **Manual promo** (unchanged) | One `%`/`fixed`/code offer, OR manual discount, OR loyalty | Operator picks one; XOR as today | `order.appliedOffer` (existing, single) |

Combos no longer flow through `appliedOffer`. That slot is now **only** the optional cart-level promo.

`order.discountAmount` (the total used across invoice/reports/UI) = **sum(appliedCombos) + manual promo**, applied in that order (combos first, then the manual promo on the reduced amount — no double-dipping).

### New `Order.appliedCombos[]` schema
```
appliedCombos: [{
  offerId:        ObjectId ref Offer,
  label:          String,        // e.g. "4 Pizza Combo (6") @ ₹299"
  comboPrice:     Number,        // the combo's price at time of order
  sets:           Number,        // complete sets applied (≥1)
  discountAmount: Number,        // total saving for this combo across all its sets
}]
```
Additive. `appliedOffer` unchanged.

## Allocation algorithm

New pure function `resolveAutoCombos(comboOffers, items)` → `{ appliedCombos, totalDiscount }`.

Inputs: the restaurant's **currently-live** combo offers (time-window + days + maxUses already filtered), and cart items `[{ menuItemId, price, quantity }]` at their **current line price** (so `price_override` is honoured — same basis as today's `computeOfferDiscount`).

1. Build available-quantity + unit-price maps per `menuItemId` (aggregate split cart lines, as `computeOfferDiscount` already does).
2. For each combo, compute:
   - `sets` the cart can currently form = `min over comboItems of floor(availableQty / requiredQty)`.
   - per-set saving = `sum(unitPrice × qty for comboItems) − comboPrice`.
3. Build candidate list of (combo, per-set saving), **skip** any with saving ≤ 0 or `sets < 1`.
4. **Greedy:** repeatedly pick the combo with the highest per-set saving that can still form a full set from remaining quantities; allocate one set, decrement consumed quantities, accrue its saving; repeat until no combo can form a set.
5. Aggregate per-combo into `appliedCombos[]` (sum sets + discount per offerId).

**Overlap resolution:** because quantities are decremented as sets are claimed, each item unit feeds at most one combo. "4-Pizza @ ₹299" (saving ₹141) is picked before "Onion+Corn @ ₹149" when they compete for the same pizzas.

**Determinism:** ties broken by a stable key (offerId string) so output is reproducible. Greedy is near-optimal and predictable for realistic QSR carts (a handful of combos, small quantities); exhaustive optimisation is explicitly out of scope (YAGNI).

## Where it runs

Server is the single source of truth — combo pricing is recomputed server-side on every order-pricing path:
- `order.controller.js` — `createManualOrder` (punch + pay-and-punch) and `settleCounterOrder`.
- `public.controller.js` — PWA place-order + the price-preview endpoint.
- `table.controller.js` — session settle path (verify + wire).

Client gets a **pure mirror** `resolveAutoCombos` (parallel to `client/src/pages/owner/spotmap/offerEligibility.js`) used only for live preview. A parity test asserts client and server produce identical output for shared fixtures.

Combo cards in `OrderScreen.jsx` change: "Add" only adds the combo's items. It no longer calls `setSelectedOfferId`. `selectedOfferId` now carries **only** the manual `%`/`fixed`/code promo.

## Manual promo interaction

- After auto-combos are computed, the single manual promo (`%`/`fixed`/code offer, manual discount, or loyalty) applies to `rawSubtotal − comboDiscountTotal` (combos first).
- Existing XOR among {offer, manual discount, loyalty} is preserved for that one slot.
- The `order.controller.js:806` block (`"Only one discount can be applied"`) stays — it governs the **manual** slot only, which is unaffected by auto-combos.

## Recompute on void/edit

New `recomputeAutoCombos(order)` re-runs allocation over the order's **non-voided** live items (parallels `recomputeAppliedOffer`). Called wherever `recomputeAppliedOffer` is today (void, decrement, edit). Rewrites `appliedCombos[]` and the combo portion of `discountAmount`.

## Usage counting

Each applied combo increments its `Offer.usageCount` by **1 per order** (fire-and-forget, matching today's `$inc: 1` at `order.controller.js:706/1242/3178` — one bump per order per offer regardless of `sets`). An order with N distinct combos fires N independent bumps.

## Session bill

`sessionBill.service.js#computeSessionBill` currently reads only `order.appliedOffer.discountAmount`. Extend to `sum(appliedCombos[].discountAmount)` **plus** the manual `appliedOffer.discountAmount`, with fallback to `appliedOffer` alone for legacy orders (no `appliedCombos`).

## Back-compat & migration

Purely additive — **no data migration.**
- Old orders keep their single `appliedOffer` and render exactly as before (`appliedCombos` absent/empty).
- New orders populate `appliedCombos[]`; combos no longer land in `appliedOffer`.
- Display surfaces render each combo line + the manual promo:
  - `client/src/pages/owner/OrderDetailDrawer.jsx`
  - `client/src/pages/owner/OrdersPage.jsx`
  - `client/src/pages/owner/spotmap/SettleSheet.jsx`
  - `customer-pwa/src/pages/customer/CartPage.jsx`
- `gstReport.service.js` uses `order.discountAmount` (the aggregate) — verify it needs no per-offer breakdown.

## Testing

- **Pure-function unit tests** for `resolveAutoCombos` (server):
  - Overlap allocation (4-Pizza vs Onion+Corn → higher-saving wins).
  - Multi-set (2× same combo → 2 sets, doubled saving).
  - Non-beneficial skip (Cold Coffee ₹49 override + Momos → combo skipped).
  - Disjoint stacking — the exact 9 Teas ORD-1030 cart → 4-Pizza −₹141 + Burger −₹46, Coffee+Momos skipped.
  - `price_override` respected (uses current line price, not menu price).
- **Mirror parity test** — server `resolveAutoCombos` vs client mirror on shared fixtures.
- **Integration** — one punch path via mongodb-memory-server (`MONGOMS_ARCH=arm64`), asserting `appliedCombos[]` + `discountAmount` + `total`.

## Files touched

**Server:** `models/Order.js`, `services/offer.service.js`, `services/sessionBill.service.js`, `controllers/order.controller.js`, `controllers/public.controller.js`, `controllers/table.controller.js`.
**Client:** `pages/owner/spotmap/OrderScreen.jsx`, `pages/owner/spotmap/offerEligibility.js` (or a new `autoCombos.js` mirror), `pages/owner/spotmap/SettleSheet.jsx`, `pages/owner/OrderDetailDrawer.jsx`, `pages/owner/OrdersPage.jsx`.
**PWA:** `customer-pwa/src/pages/customer/CartPage.jsx`.

## Out of scope

- Exhaustive/optimal combo allocation (greedy only).
- Changing combo *creation* rules (`offer.service.js` create/validate stays).
- Multiple simultaneous **manual** promos (still one).
- Backfilling historical orders.

## Related

Distinct from prior combo fixes: `project_combo_offer_multiplier_fix` (N× the *same* combo) and the 2026-07-12 discount audit. This is **multiple different combos in one cart** — the underlying one-offer-per-order limitation.
