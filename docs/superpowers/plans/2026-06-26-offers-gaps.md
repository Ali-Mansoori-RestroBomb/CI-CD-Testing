# Offers — Close the Gaps Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Make offers work end-to-end — reach the Fast POS, track every redemption, settle natively on dine-in, accept a customer promo code, and let the brain notify staff — reusing the existing `Offer`/`resolveAppliedOffer`/`evaluateOffers` engine.

**Architecture:** Thin additions on the existing offers engine: a Fast POS fetch (#1), dead-UI removal (#2), an `OfferRedemption` log + `recordRedemption` helper at the existing apply points (#5a), native `offerId` on `markBillDone` (#3), a public validate endpoint + PWA promo input (#4), and un-stripping the brain teaser + a `wa.me` share (#5b). Engine logic (`offer.service.resolveAppliedOffer`) is unchanged — it stays the single source of truth so client preview = server charge.

**Tech Stack:** Node ESM + Express + Mongoose; React + Vite + Tailwind + Vitest; Python FastAPI (brain). Server tests: `node --test` (`MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod`). Client tests: `npx vitest run` (node 22 x64).

**Spec:** `docs/superpowers/specs/2026-06-26-offers-gaps-design.md`.

## Global Constraints
- **`resolveAppliedOffer` (`server/src/services/offer.service.js`) is the ONLY eligibility/discount authority** — do not duplicate its math; the client `evaluateOffers` mirror stays in lock-step. One offer per order; mutually exclusive with `manualDiscount` + loyalty — preserve everywhere.
- ES modules. NO emoji (inline SVG). Orange design + shared `client/src/components/ui/`. Public PWA endpoint unauthenticated + rate-limited like other `/public/*` routes. Offers CRUD stays ungated; brain suggestions stay `deadHourOffers`-gated.
- Backward-compatible: every change is additive / a no-op when no offer is involved. Don't touch the legacy inventory page. Client tasks end with `npm run build`. Don't commit `sdd/` files.

---

## File Structure
- Client (#1,#2): `client/src/pages/owner/spotmap/useSpotMapData.js`, `SpotMapPage.jsx`, `OrderScreen.jsx`, `SettleSheet.jsx`, `client/src/api/spotmap.js` (or wherever spotmap calls live).
- Server (#5a): Create `server/src/models/OfferRedemption.js`, `server/src/services/offerRedemption.service.js`; Modify `server/src/controllers/order.controller.js` (3 apply sites).
- Server (#3): `server/src/controllers/table.controller.js` (`markBillDone`).
- Server+PWA (#4): `server/src/controllers/public.controller.js` + `server/src/routes/public.routes.js`; `customer-pwa/src/api.js` + the checkout/cart component.
- Brain+Server+Client (#5b): `sling-agentic-module/src/orchestrator/offer_engine.py`, `server/src/controllers/brain.controller.js`, `client/src/components/owner/AIOffersCard.jsx`.

---

### Task 1: #1 — Fast POS fetches active offers

**Files:** Modify `client/src/pages/owner/spotmap/useSpotMapData.js`, `SpotMapPage.jsx`; Test `…/spotmap/__tests__/useSpotMapData.test.js` (or an OrderScreen test)
**Interfaces — Produces:** `useSpotMapData` returns `offers` (array of active `Offer`s); `SpotMapPage` passes it to `OrderScreen` + `SettleSheet`.

- [ ] **Step 1: Read** `useSpotMapData.js` (the `Promise.allSettled([...])` at ~line 25-28) + `SpotMapPage.jsx` (where `offers` is read from `restaurant?.offers` ~line 87 and passed to OrderScreen/SettleSheet) + `client/src/api/spotmap.js`.
- [ ] **Step 2: Write the failing test** — mock axios; assert `useSpotMapData` calls `GET /restaurants/:rid/offers?activeOnly=true` and exposes the returned offers as `offers`; SpotMapPage passes `offers` (not `restaurant.offers`) to OrderScreen.
- [ ] **Step 3: Run** the test — FAIL.
- [ ] **Step 4: Implement** — add `axios.get(\`/restaurants/${restaurantId}/offers?activeOnly=true\`)` to the `Promise.allSettled` array; set an `offers` state from it (fulfilled → `.data` array, else `[]`); return `offers` + include it in `refresh`. In `SpotMapPage.jsx`, source `offers` from the hook (replace the `restaurant?.offers` read) and keep passing it to `OrderScreen` + `SettleSheet` unchanged.
- [ ] **Step 5: Run the test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `fix(fast-pos): fetch active offers so the POS offer surfaces receive data`

---

### Task 2: #2 — kill the dead `offerPrice` UI

**Files:** Modify `client/src/pages/owner/spotmap/OrderScreen.jsx`; Test the existing OrderScreen test
**Interfaces:** none.

- [ ] **Step 1: Read** `OrderScreen.jsx` around the item-card render (~line 672) for the `m.offerPrice` / `hasOffer` badge + strikethrough markup.
- [ ] **Step 2: Write/adjust a test** — assert an item card with no `offerPrice` renders a single plain price (no strikethrough/badge); (the markup being removed shouldn't break existing card tests).
- [ ] **Step 3: Run** — confirm current behavior.
- [ ] **Step 4: Implement** — remove the orphaned `offerPrice`/`hasOffer` badge + strikethrough JSX from the item card (and any now-unused local). Leave the Offers chip + SettleSheet offer surfaces intact.
- [ ] **Step 5: Test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `chore(fast-pos): remove dead offerPrice item-card UI`

---

### Task 3: #5a — OfferRedemption log + recordRedemption at apply paths

**Files:** Create `server/src/models/OfferRedemption.js`, `server/src/services/offerRedemption.service.js`; Modify `server/src/controllers/order.controller.js` (lines 581, 899, 2593); Test `server/src/services/offerRedemption.test.js`
**Interfaces — Produces:** `recordRedemption({ restaurantId, offer, orderId, source, customerPhone })` writes one `OfferRedemption` (best-effort, non-fatal).

- [ ] **Step 1: Read** the 3 `Offer.updateOne(... $inc usageCount ...)` sites in `order.controller.js` (581 createOrder, 899 createManualOrder, 2593 settleCounterOrder) + the `appliedOffer` shape there.
- [ ] **Step 2: Write the failing test** (MongoMemoryServer): `recordRedemption({restaurantId, offer:{offerId,code,label,discountAmount}, orderId, source:'counter'})` writes one `OfferRedemption` with those fields + `redeemedAt`; a bad/missing offer → no throw, no write.
- [ ] **Step 3: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/services/offerRedemption.test.js` — FAIL.
- [ ] **Step 4: Implement.**
  - `OfferRedemption.js`: `{ restaurantId(ObjectId,req,index), offerId(ObjectId,req), orderId(ObjectId), code:String, label:String, discountAmount:Number, source: enum['counter','session','customer','delivery'], customerPhone:String, redeemedAt:Date default now }` + index `{restaurantId, offerId}` + `{restaurantId, redeemedAt}`.
  - `offerRedemption.service.js`: `export async function recordRedemption({ restaurantId, offer, orderId, source, customerPhone }) { try { if (!offer?.offerId) return; await OfferRedemption.create({ restaurantId, offerId: offer.offerId, orderId, code: offer.code, label: offer.label, discountAmount: offer.discountAmount, source, customerPhone }); } catch (e) { /* non-fatal */ } }`
  - At each of the 3 sites, **right after** the `usageCount` `$inc`, call `recordRedemption({ restaurantId, offer: <theAppliedOffer>, orderId: order._id, source: '<delivery|counter|...>' , customerPhone: <order.customerPhone if available> })` — source = `'customer'` for createOrder public (or `'delivery'` for delivery orders), `'counter'` for createManualOrder, `'counter'`/`'session'` for settleCounterOrder (use `'counter'`). Non-fatal.
- [ ] **Step 5: Run the test** + `node --check server/src/controllers/order.controller.js` — pass.
- [ ] **Step 6: Commit** — `feat(offers): OfferRedemption log written at all apply paths`

---

### Task 4: #3 — native offer on dine-in session settle

**Files:** Modify `server/src/controllers/table.controller.js` (`markBillDone` ~line 849), `client/src/pages/owner/spotmap/SettleSheet.jsx`; Test `server/src/controllers/markBillDoneOffer.test.js`
**Interfaces — Consumes:** `resolveAppliedOffer` (offer.service), `recordRedemption` (Task 3).

- [ ] **Step 1: Read** `markBillDone` fully (how it reads orders/session, `manualDiscount`, `replaceOffer`, `computeSessionBill`) + `offer.service.resolveAppliedOffer` signature + `SettleSheet.jsx` session-mode confirm (~line 393-421, the `/manual-discount { replaceOffer:true }` path).
- [ ] **Step 2: Write the failing test** (MongoMemoryServer): a session with orders + a valid `Offer`; `markBillDone` with `{ offerId }` resolves the offer over the session's combined items/subtotal, records it as the session-level applied offer so `computeSessionBill` subtracts it ONCE (not per-order × N), bumps `usageCount`, writes an `OfferRedemption` (source `'session'`); sending both `offerId` and `manualDiscount` → 400 (mutual exclusivity); no offer → unchanged.
- [ ] **Step 3: Run** `… node --test src/controllers/markBillDoneOffer.test.js` — FAIL.
- [ ] **Step 4: Implement.**
  - `markBillDone`: accept optional `offerId`/`offerCode` from the body; enforce mutual-exclusivity with `manualDiscount`/loyalty (mirror the counter guard → 400 `'Only one discount can be applied'`). When present: gather the session's combined items + subtotal, `resolveAppliedOffer({restaurantId, offerId, offerCode, items, subtotal})`; store the resolved offer at the **session level** (the field `computeSessionBill` already reads to subtract — confirm: if `computeSessionBill` only sums per-order `appliedOffer`, set the session's manual-discount-equivalent OR set `appliedOffer` on the first order ONCE and ensure no double count; per the spec's open-decision lean, apply it once session-wide). Bump `usageCount` + `recordRedemption({source:'session'})`. Keep the `manualDiscount`/`replaceOffer` path for genuine manual discounts.
  - `SettleSheet.jsx` session mode: when an offer is selected, send `{ offerId: selectedOfferId | offerCode: promoCode }` to `markBillDone` instead of the `/manual-discount { type:'fixed', replaceOffer:true }` workaround. (Counter/cart mode already sends offerId via `onConfirm` — unchanged.)
- [ ] **Step 5: Run the test** + `node --check table.controller.js` + `cd client && npm run build` — pass + clean.
- [ ] **Step 6: Commit** — `feat(offers): apply offers natively on dine-in session settle`

---

### Task 5: #4 — public offer-validate + customer-PWA promo code

**Files:** Modify `server/src/controllers/public.controller.js`, `server/src/routes/public.routes.js`; `customer-pwa/src/api.js` + the PWA checkout/cart component; Test `server/src/controllers/publicOfferValidate.test.js` + a PWA test
**Interfaces — Produces:** `POST /public/restaurants/:rid/offers/validate { code, items, subtotal }` → `{ ok, label, discountAmount }` or 400 with the precise error.

- [ ] **Step 1: Read** `public.routes.js` (the unauth + rate-limit pattern on `/public/*`), `public.controller.js` (an existing public handler for the style + how `createOrder` already accepts `offerCode`), and the customer-PWA cart/checkout + `api.js` place-order call (find where the order is submitted; search `customer-pwa/src` for the place-order axios call + cart total).
- [ ] **Step 2: Write the failing test** (server, MongoMemoryServer + supertest or controller call): validate with a good code over qualifying items → `{ ok:true, discountAmount>0, label }`; a wrong/expired code → 400 `'Invalid or expired offer code'`; below `minOrderAmount` → 400 with the amount. (Reuses `resolveAppliedOffer`.)
- [ ] **Step 3: Run** `… node --test src/controllers/publicOfferValidate.test.js` — FAIL.
- [ ] **Step 4: Implement.**
  - Server: a `validateOffer` public controller that calls `resolveAppliedOffer({ restaurantId: req.params.rid, offerCode: req.body.code, items: req.body.items, subtotal: req.body.subtotal })` and returns `{ ok:true, label, discountAmount }`, mapping its thrown 400s to the response; route it under `/public/...` with the same rate-limit/unauth middleware as siblings.
  - PWA: in the cart/checkout, add a **"Have a promo code?"** input + Apply → calls the validate endpoint with the cart items + subtotal; on success show the discount line + label + a clear (×); carry `offerCode` into the existing place-order submit (the public `createOrder` already accepts it + re-validates server-side). One discount only. Orange/PWA styling, no emoji.
- [ ] **Step 5: Run the server test** + the PWA test + `cd customer-pwa && npm run build` — pass + clean.
- [ ] **Step 6: Commit** — `feat(offers): customer-PWA promo code (public validate + checkout input)`

---

### Task 6: #5b — brain teaser + AI-card WhatsApp share

**Files:** Modify `sling-agentic-module/src/orchestrator/offer_engine.py`, `server/src/controllers/brain.controller.js` (`activateOfferSuggestion` ~line 159-217), `client/src/components/owner/AIOffersCard.jsx`; Test a client test for the card
**Interfaces — Consumes:** the activate response now includes `whatsapp_teaser` + `code`.

- [ ] **Step 1: Read** `offer_engine.py` (the `whatsapp_teaser` generation + where it's stripped, ~line 383), `brain.controller.js activateOfferSuggestion` (returns `{ offer_id, code }` at ~217), and `AIOffersCard.jsx` (the suggestion render + activate handler).
- [ ] **Step 2: Write the failing test** (client, vitest): after activating a suggestion (mock activate → `{ offer_id, code, whatsapp_teaser:'...' }`), the AI card shows the teaser text + a "Share on WhatsApp" link whose href is `https://wa.me/?text=<encoded teaser + code>`.
- [ ] **Step 3: Run** the client test — FAIL.
- [ ] **Step 4: Implement.**
  - `offer_engine.py`: stop stripping `whatsapp_teaser` from the suggestion payload (keep it in the returned dict).
  - `brain.controller.js`: include `whatsapp_teaser` (from the request/suggestion) in the `activateOfferSuggestion` response alongside `offer_id`/`code`.
  - `AIOffersCard.jsx`: show the teaser on the suggestion + after activate, with a **"Share on WhatsApp"** anchor → `https://wa.me/?text=${encodeURIComponent(teaser + ' Code: ' + code)}` (target `_blank`, `rel="noopener noreferrer"`). Orange, inline SVG WhatsApp glyph, no emoji. No auto-send.
- [ ] **Step 5: Test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(offers): surface brain offer WhatsApp teaser with one-tap wa.me share`

---

### Task 7: Verification & no-regression
- [ ] **Step 1:** Server offer tests: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/services/offerRedemption.test.js src/controllers/markBillDoneOffer.test.js src/controllers/publicOfferValidate.test.js` + the existing `src/controllers/*offer*`/settle tests (no-regression) — all pass.
- [ ] **Step 2:** Client: `cd client && npx vitest run src/pages/owner/spotmap/ && npm run build`; `cd customer-pwa && npm run build` — pass + clean.
- [ ] **Step 3:** Confirm `resolveAppliedOffer` is the only discount math (no new duplicated eligibility logic); the counter punch/settle offer flow + loyalty/manual-discount exclusivity are unchanged.
- [ ] **Step 4: Commit** — `test(offers): verify gaps slice + no-regression`

---

## Self-Review notes (author)
- **Spec coverage:** #1 (T1) · #2 (T2) · #5a (T3) · #3 (T4) · #4 (T5) · #5b (T6) · verify (T7). All six chosen gaps mapped; #5c intentionally excluded.
- **Engine untouched:** T4/T5 call `resolveAppliedOffer`; no new eligibility math; redemption is a side-log.
- **Open decisions carried as task notes:** T4 session-level single-apply (confirm against `computeSessionBill`); T5 dedicated validate endpoint; T3 `recordRedemption` helper at each $inc site.
- **Type consistency:** `recordRedemption({restaurantId, offer, orderId, source, customerPhone})` + `OfferRedemption` fields consistent across T3/T4/T5; `whatsapp_teaser`/`code` consistent T6.
- **Risk:** T4 is the subtle one — the session-bill must subtract the offer exactly once; the test asserts single-subtraction. Everything else is additive.
