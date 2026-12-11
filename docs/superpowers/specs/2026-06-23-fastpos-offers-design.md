# Offers in Fast POS — Design Spec

**Date:** 2026-06-23 · Connects the existing `Offer` system to the Fast POS (spot-map) order + settle flow. Today offers are passed into `OrderScreen` but never surfaced or applied there.

**Approved decisions:**
- **Three surfaces:** (1) an **"Offers" category** chip in the order-screen category bar (browse + select directly), (2) a **cart hint** showing the selected offer, (3) **apply at settle** (the bill sheet) — the final confirm point, with a promo-code field.
- **One bill discount at a time:** an offer is **mutually exclusive** with the manual-discount presets and loyalty redemption — they share the single bill-discount slot.
- **Combo offers:** selecting a combo offer **adds its combo items** to the cart so the combo is fulfilled.
- **Final apply is at settle:** the order-screen selection is a *pre-selection* (`selectedOfferId`) carried into the punch/settle payload; nothing is charged until settle/punch commits. The server **always re-validates** the offer authoritatively at apply.

**Out of scope (Phase 2):** stacking multiple offers; per-customer offer targeting; editing offers from Fast POS (offers are still managed on the existing Offers page); auto-applying the best offer without a tap.

---

## A. Reusable offer service (server)

The offer-apply logic currently lives **inline in `createOrder`** (`order.controller.js` ~405–474): validate active / time-window / `maxUses`, compute the eligible subtotal (item-scoped via `itemIds`), enforce `minOrderAmount`, then compute the discount by `type` (combo = `comboItemTotal − comboPrice`; percentage; fixed), capped to subtotal. Extract it verbatim into a service so every order path shares identical rules.

**`server/src/services/offer.service.js`:**
- `resolveAppliedOffer({ restaurantId, offerId, offerCode, items, subtotal }) → { appliedOffer, discountAmount }`
  - `items`: `[{ menuItemId, price, quantity }]`. Throws an error with `err.status = 400` and a message on any invalid/ineligible case (mirrors the current 400 strings exactly).
  - Returns `appliedOffer = { offerId, code, label, discountAmount }` (the existing `Order.appliedOffer` shape) + `discountAmount`.
  - Does **not** mutate `usageCount` (the caller bumps it once the order is committed, as `createOrder` does today).
- `evaluateOffers({ offers, items, subtotal }) → [{ offerId, label, type, code, eligible, discountPreview, reason }]` — pure, no DB: takes the restaurant's active offers + the current cart and returns per-offer eligibility + a preview discount + a short reason when ineligible (e.g. `"Add ₹260 more"`). Used by the client surfaces for display. Same rules as `resolveAppliedOffer` so preview == applied.
- Refactor `createOrder` to call `resolveAppliedOffer` (no behaviour change — covered by existing public-order tests).

---

## B. Apply paths (server)

The chosen `offerId` (or typed `offerCode`) flows into the order/settle payload. The offer is recorded as the **order's `appliedOffer`** (existing field; `computeBill` and `computeSessionBill` already subtract it). One offer per order; mutually exclusive with `manualDiscount` (see §E).

- **`createManualOrder`** (punch + pay-&-punch): accept `offerId` / `offerCode`. After building `items`/`subtotal`, call `resolveAppliedOffer`; on success set `order.appliedOffer` and bump `Offer.usageCount`. A 400 from the service returns `{ error }` **before** the order is saved. This covers the order-screen pre-selection riding the punch (counter **and** dine-in spot).
- **`settleCounterOrder`** (counter pay-later settle): accept `offerId` / `offerCode` → `resolveAppliedOffer` over the order's items → set `order.appliedOffer` + bump `usageCount`, then settle. For the flow where the offer is chosen at the settle sheet rather than at punch.
- **Dine-in session settle (`markBillDone`):** offers selected during ordering already ride each order's `appliedOffer`, so the session bill already reflects them (no change needed for the common case). To apply/replace an offer for the **whole session** at settle, reuse the **existing `manualDiscount` + `replaceOffer`** path: the bill sheet sends the offer as a fixed manual discount (`{ name: offer.label, type: 'fixed', value: discountAmount }`) with `replaceOffer: true` (the codebase already prompts for this when a session has per-order offers — `table.controller.js:1207`). This keeps one discount on the session bill and avoids a new `TableSession.appliedOffer` field. *(Computing that `discountAmount` uses `evaluateOffers`/`resolveAppliedOffer` over the session subtotal.)*

**Mutual exclusivity (server guard):** if a request carries both an `offerId` and a `manualDiscount` (or `loyaltyRedeemPoints`), reject with 400 `{ error: 'Only one discount can be applied' }`. The client prevents this; the server enforces it.

---

## C. Surface 1 — "Offers" category (OrderScreen)

- Add an **"Offers"** chip in the category bar (after `Favorites` / `All`), amber-styled, only when `offers.length > 0`. (`offers` is already a prop.)
- Selecting it renders the offers (not menu items) as cards via `evaluateOffers(offers, cart, itemsTotal)`:
  - **%/fixed offer:** card shows label + terms + preview ("Saves ₹X"); ineligible ones are dimmed with the reason ("Add ₹X more", "3–6 PM only"). Tapping an **eligible** card sets `selectedOfferId` (one at a time — re-tapping clears). Selecting an offer **clears any manual discount + loyalty selection** (mutual exclusivity).
  - **combo offer:** card shows the combo + price; tapping **adds the combo items** to the cart (`add()` each `comboItem` to its `qty`) so the combo is fulfilled, then selects the offer.
- Eligibility/preview recompute as the cart changes.

## D. Surface 2 — cart hint (OrderScreen)

- In the cart panel (desktop sidebar + mobile sheet): when `selectedOfferId` is set, a green line **"Offer: <label> −₹<preview>"** with a clear (×). When none selected but ≥1 offer is eligible, a subtle amber nudge **"N offers available"** that opens the Offers category. Hidden when no offers exist.

## E. Surface 3 — apply at settle (SettleSheet)

- The settle sheet (cart/order/session modes) gains an **OFFERS** block above the discount presets: the eligible offers as chips (from `evaluateOffers`) + a **promo-code** input with Apply. The order-screen `selectedOfferId` pre-selects here.
- Selecting an offer **disables** the manual-discount presets + loyalty redeem (and vice-versa) — one bill discount. The bill preview shows the offer line (`−₹X`).
- On confirm, the payload includes `offerId` (or `offerCode`) instead of `manualDiscount`:
  - cart/order (counter) → `createManualOrder` / `settleCounterOrder`.
  - session (dine-in) → `markBillDone` with the offer-as-discount + `replaceOffer: true` (§B).

---

## Data flow summary

```
OrderScreen "Offers" category ──select──▶ selectedOfferId (+ combo items added)
        │                                         │
        ▼ cart hint shows preview                 ▼ carried into payload
SettleSheet OFFERS block ──confirm──▶ { offerId | offerCode }  (XOR manualDiscount / loyalty)
        │
        ▼ server: resolveAppliedOffer() re-validates + computes
counter → order.appliedOffer (+usageCount)    dine-in session → manualDiscount + replaceOffer
        │
        ▼ computeBill / computeSessionBill already subtract appliedOffer / manualDiscount
```

## Testing

- **Server (`node --test` + mongomemory):**
  - `offer.service.resolveAppliedOffer`: percentage / fixed / combo discounts; itemIds scoping; `minOrderAmount` reject (400); expired / inactive / over-`maxUses` reject; cap to subtotal. `createOrder` parity (existing tests stay green after the refactor).
  - `offer.service.evaluateOffers`: eligible vs ineligible with correct `discountPreview` + `reason`; preview == `resolveAppliedOffer` for eligible offers.
  - `createManualOrder` with `offerId`: sets `order.appliedOffer`, bumps `usageCount`, bill reflects discount; invalid offer → 400, order not created; `offerId` + `manualDiscount` together → 400.
  - `settleCounterOrder` with `offerId`: applies + settles. `markBillDone` offer-as-discount with `replaceOffer`.
- **Client (vitest):** Offers category renders eligible/dimmed cards + selecting sets the payload `offerId`; combo tap adds items; cart hint shows preview + clears; SettleSheet OFFERS block + promo sends `offerId`, and selecting an offer disables manual-discount/loyalty. No-regression on existing OrderScreen/SettleSheet suites.
- Build passes.

## Global constraints
- **Default-preserving:** restaurants/orders with no offer behave exactly as today (`appliedOffer` absent → no discount). The Offers chip is hidden when `offers.length === 0`.
- Reuse `Offer`, `Order.appliedOffer`, `computeBill`/`computeSessionBill`, the existing `replaceOffer` session path, and the `GET /offers`/`restaurant.offers` data already available — **no duplicated bill math**, no new model fields.
- Server re-validates every applied offer (never trust the client's preview amount). One discount at a time. NO emoji (inline SVG). Owner/manager/cashier as the existing order routes allow.

## Open decisions (resolve in planning)
- Whether the client reads active offers from the already-present `restaurant.offers` prop or a small `GET /offers/active` fetch (prefer the prop to avoid a round-trip; fall back to a fetch if the prop isn't populated in the spot-map data).
- Exact placement of the "Offers" chip vs. the existing category scroll on very narrow screens (keep it pinned left after All).
