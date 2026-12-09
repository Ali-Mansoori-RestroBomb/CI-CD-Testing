# Offers — Close the Gaps (Design Spec)

**Date:** 2026-06-26 · `[global]` owner + customer feature. Fixes/extends the existing Offers system (see the offers map) so offers actually work end-to-end, are tracked, and reach customers. **Reuses the existing engine** (`Offer` model, `offer.service.resolveAppliedOffer`, the client `evaluateOffers` mirror) — no engine rewrite.

**In scope (chosen):** #1 offers on Fast POS · #2 kill the dead `offerPrice` UI · #3 native offer on dine-in session settle · #4 customer-PWA promo code · #5a redemption log · #5b brain-activate staff notify.
**Out of scope:** #5c brain-LLM cost-tracking (deferred); BOGO/free-item offer types; customer-facing offer *browsing* (code entry only in v1).

---

## Gap #1 — Offers never reach the Fast POS (the critical one)
**Problem:** `SpotMapPage.jsx` sources offers from `restaurant?.offers` (the `useRestaurant()` / `GET /restaurants/me` object), which has **no offers field** — so all three POS surfaces (offer chip, cart hint, SettleSheet OFFERS block) always receive `[]`.

**Fix:** the Fast POS **fetches active offers** itself.
- In `useSpotMapData.js` (or `SpotMapPage.jsx`), add `GET /restaurants/:rid/offers?activeOnly=true` to the load (alongside tables/menu), expose `offers` from the hook.
- `SpotMapPage` passes that `offers` array into `OrderScreen` + `SettleSheet` (replacing the empty `restaurant?.offers`).
- Refresh on the same cadence as the rest of the spot-map data (and on focus/refresh). Active-only keeps the list small + correct (in-window).
- Result: the existing 3 surfaces light up with real offers; preview = charge (the engine is unchanged).

## Gap #2 — Kill the dead `offerPrice` UI
**Problem:** `OrderScreen.jsx` renders an item-card offer badge + strikethrough for `m.offerPrice`, but `MenuItem` has no `offerPrice` field and nothing sets it — dead code that never fires.
**Fix:** **remove** the orphaned `offerPrice`/`hasOffer` badge + strikethrough markup from the item card. Offers remain available via the Offers chip + SettleSheet. No model/feature added.

## Gap #3 — Dine-in session offers settle natively (trail + usage)
**Problem:** `markBillDone` (dine-in session settle) has no `offerId` support; the SettleSheet session path posts the offer as a `manualDiscount` with `replaceOffer:true`. So `usageCount` isn't bumped and the order isn't recorded with `appliedOffer` — no clean redemption trail for dine-in.

**Fix:** make session-settle apply the offer **natively**, like the counter paths.
- **Server `markBillDone`** (table.controller): accept optional `offerId`/`offerCode` (+ keep the mutual-exclusivity guard with manualDiscount/loyalty). When present, call `resolveAppliedOffer` against the session's combined items+subtotal, set the resolved offer onto the session's order(s) as `appliedOffer` (or a session-level `appliedOffer` consumed by `computeSessionBill`), bump `usageCount`, and write the redemption record (#5a). The `sessionBill` already caps `appliedOffer.discountAmount` per order — reuse it; ensure the session-level offer is applied once (not double-counted across orders).
- **Client `SettleSheet`** session mode: send `{ offerId | offerCode }` to `markBillDone` instead of the `manual-discount + replaceOffer` workaround (keep the manual-discount path only for genuine manual discounts).
- Backward-compatible: no offer → identical to today.

## Gap #4 — Customer-PWA promo code
**Problem:** `createOrder` (public path) already accepts `offerId`/`offerCode`, but the customer PWA has no UI to enter one.
**Fix (v1 = code entry only):**
- On the customer-PWA checkout/cart, add a **"Have a promo code?"** input + Apply. On apply, validate against a public endpoint (`POST /public/.../offers/validate { code, items, subtotal }` → reuse `resolveAppliedOffer`; returns the computed discount + label, or the precise error) so the customer sees the discount before placing the order; carry `offerCode` into the existing place-order call.
- One discount only (mirror the server's mutual-exclusivity). Show the applied discount line in the bill summary; allow clearing it.
- No offer *browsing* in v1 (code only). Gate: any active-plan restaurant (offers CRUD is ungated today; keep parity).

## Gap #5a — Redemption log
**Problem:** only `Offer.usageCount` (an in-place counter) — no per-use record, no link beyond `Order.appliedOffer.offerId`.
**Fix:** add an **`OfferRedemption`** collection: `{ restaurantId, offerId, orderId, code, label, discountAmount, source: 'counter'|'session'|'customer'|'delivery', customerPhone?, redeemedAt }` (indexed `{ restaurantId, offerId }` + `{ restaurantId, redeemedAt }`).
- Write one record at **every** apply path that bumps `usageCount` (createOrder, createManualOrder, settleCounterOrder, markBillDone) — co-located with the existing `usageCount` `$inc`, best-effort (non-fatal, like the counter bump).
- Keep `usageCount` (cheap cap check); the log is the audit/analytics source. (A small offer-redemptions summary surfacing is a later enhancement — out of scope.)

## Gap #5b — Brain "activate" notifies staff
**Problem:** `offer_engine.py` generates a `whatsapp_teaser`, but the Node activate strips it and never notifies anyone.
**Fix (no WhatsApp API — reuse the `wa.me` pattern):**
- Stop stripping the teaser: the brain suggestion + the **activate response** carry `whatsapp_teaser` (+ the offer `code`).
- In the **AI Offers card** (client), after activate (and on the suggestion), show the teaser with a **"Share on WhatsApp"** action = a `wa.me/?text=<encoded teaser + code>` link the owner taps to broadcast (consistent with the PO→supplier WhatsApp we built). Optionally also surface it as a small "offer is live" confirmation.
- No auto-send (same ToS reasoning as the PO WhatsApp). v1 = one-tap share.

---

## Reuse / constraints
- **Engine unchanged:** `resolveAppliedOffer` is the single source of truth for eligibility + discount; the client `evaluateOffers` mirror stays in lock-step (preview = charge). One offer per order; mutually exclusive with manual discount + loyalty — preserved everywhere.
- ES modules; one-write-path rule N/A (offers don't touch `currentStock`). NO emoji (inline SVG). Orange design + shared `ui/` components. Public PWA endpoint must be unauthenticated + rate-limited like the other `/public/*` routes. Plan-gating parity (offers CRUD ungated; brain suggestions stay `deadHourOffers`-gated).
- Backward-compatible: every change is additive/no-op when no offer is involved.

## Testing
- **Server:** session-settle (`markBillDone`) applies an `offerId` → order carries `appliedOffer`, `usageCount` bumps, an `OfferRedemption` is written; mutual-exclusivity still 400s; public offer-validate returns the right discount/error; a redemption row is written at each apply path; no offer → unchanged.
- **Client:** Fast POS now receives offers (the surfaces render real offers); the dead `offerPrice` UI is gone; SettleSheet session mode sends `offerId`; the customer-PWA promo input validates + applies; the AI card shows the teaser + a `wa.me` share link.
- **No-regression:** counter punch/settle offer flow unchanged; loyalty + manual-discount exclusivity intact.

## Build slices
1. **#1** — fetch active offers into the Fast POS (hook + props). *(Makes offers visibly work.)*
2. **#2** — kill the dead `offerPrice` UI.
3. **#5a** — `OfferRedemption` model + write at all apply paths.
4. **#3** — native offer on `markBillDone` + SettleSheet session mode (uses #5a).
5. **#4** — public offer-validate endpoint + customer-PWA promo input.
6. **#5b** — un-strip teaser + AI-card `wa.me` share.

## Open decisions (resolve in planning — with leans)
- **#3 session offer storage:** per-order `appliedOffer` on each session order vs one session-level `appliedOffer`. Lean: a single session-level applied offer consumed by `computeSessionBill` (avoids splitting one discount across N orders / double counting) — confirm against how `sessionBill` sums per-order discounts.
- **#4 validate endpoint shape:** a dedicated `/public/.../offers/validate` vs validating inside place-order only. Lean: a dedicated validate (so the customer sees the discount pre-submit), with place-order re-validating (never trust the client number).
- **#5a write point:** inside `offer.service` vs at each controller. Lean: a tiny `recordRedemption(...)` helper called next to each existing `usageCount` `$inc` (keeps the service pure, mirrors the existing best-effort pattern).
