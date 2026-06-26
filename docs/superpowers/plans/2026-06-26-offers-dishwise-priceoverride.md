# Offers — Dish-wise + Price-Override + Time-Window + POS Surface Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Add dish-scoped discounts, an automatic price-override (happy-hour) offer type, a recurring time-of-day window (the "dead-hours" timing), and a prominent POS offers row above the categories — reusing the existing offers engine where possible.

**Architecture:** A shared `isOfferLiveNow` timing helper governs *when* any offer is live (date range + IST daily window + days), used by the discount engine, the price-override resolver, and the active-list filter (server) and mirrored in the client preview. Price-override is an automatic price layer (`getActivePriceOverrides`) surfaced as a computed `offerPrice` on menu responses — orthogonal to the one-per-order discount engine. Dish-wise reuses `Offer.itemIds`.

**Tech Stack:** Node ESM + Express + Mongoose; React + Vite + Tailwind + Vitest. Server tests `node --test` (`MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod`); client `npx vitest run` (node 22 x64).

**Spec:** `docs/superpowers/specs/2026-06-26-offers-dishwise-priceoverride-design.md`.

## Global Constraints
- **`resolveAppliedOffer` stays the single DISCOUNT authority; price-override is a separate automatic PRICE layer (`getActivePriceOverrides`) — never a selected offer.** Client `evaluateOffers` mirror stays in lock-step (preview = charge). One *discount* per order preserved.
- Timezone for daily windows = **Asia/Kolkata (IST)**. ES modules. NO emoji (inline SVG). Orange design + shared `ui/`. Public menu endpoint stays unauthenticated/rate-limited. Offers CRUD ungated.
- Backward-compatible: no `dailyWindow`/`days`/`price_override`/`itemIds`/override → every path behaves as today. Client tasks end with `npm run build`. Don't commit `sdd/`.

---

### Task 1: Part C — `isOfferLiveNow` timing helper + model + wire-in

**Files:** Create `server/src/services/offerTiming.js`; Modify `server/src/models/Offer.js`, `server/src/services/offer.service.js`, `server/src/controllers/offer.controller.js` (`listOffers ?activeOnly`), `client/src/pages/owner/spotmap/offerEligibility.js`; Test `server/src/services/offerTiming.test.js`
**Interfaces — Produces:** `isOfferLiveNow(offer, now=new Date()) → boolean` (date range + IST dailyWindow w/ wrap + days). `Offer.dailyWindow {start,end}`, `Offer.days [Number]`.

- [ ] **Step 1: Read** `offer.service.js:17-18` (the `{ isActive, startAt:$lte, endAt:$gte }` query) + `offerEligibility.js:27-50` (the client active-window check + `toMs`) + `Offer.js`.
- [ ] **Step 2: Write the failing test** (`offerTiming.test.js`, node:test): an offer with `dailyWindow:{start:960,end:1080}` (16:00–18:00 IST) is live at 17:00 IST, not at 19:00; an overnight window `{start:1320,end:120}` (22:00–02:00) is live at 23:00 + 01:00, not 12:00; `days:[1,2,3,4,5]` excludes Sun; no dailyWindow/days → live whenever in [startAt,endAt]; outside [startAt,endAt] → never live. (Compute "now" by passing explicit Date values in IST; do the IST conversion inside the helper so the test passes fixed instants.)
- [ ] **Step 3: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/services/offerTiming.test.js` — FAIL.
- [ ] **Step 4: Implement.**
  - `offerTiming.js`: `isOfferLiveNow(offer, now)` — `if (!(offer.startAt<=now && now<=offer.endAt)) return false;` then if `dailyWindow` set, compute IST minutes-of-day (`now` → IST via `Intl.DateTimeFormat('en-US',{timeZone:'Asia/Kolkata',hour12:false,hour:'2-digit',minute:'2-digit'})` or offset math), `inWindow = start<=end ? (m>=start&&m<end) : (m>=start||m<end)` → if not, false; if `days?.length`, compute IST weekday → if not in `days`, false; else true. Export it.
  - `Offer.js`: add `dailyWindow: { start: Number, end: Number }` (default undefined) + `days: { type: [Number], default: undefined }`.
  - `offer.service.js`: keep the date-range query, then **filter the result(s) by `isOfferLiveNow`** before applying the offer (a date-window match that fails the daily window → throw the existing 'Invalid or expired offer code' 400). Import the helper.
  - `offer.controller.js listOffers`: when `?activeOnly=true`, filter the returned list by `isOfferLiveNow` (in addition to the date query).
  - `offerEligibility.js`: add the SAME daily-window + days check to the client `active` computation (a small inline `isLiveNow(offer, now)` mirroring the helper, IST) so the POS preview matches.
- [ ] **Step 5: Run the test** + a quick client test for evaluateOffers respecting dailyWindow — pass.
- [ ] **Step 6: Commit** — `feat(offers): time-of-day window (isOfferLiveNow) for offers`

---

### Task 2: Part A — dish-scoped discounts in the offer form

**Files:** Modify `client/src/pages/owner/OffersPage.jsx`; Test `client/src/pages/owner/__tests__/offersPage*.test.jsx`
**Interfaces:** sets `itemIds` on `percentage`/`fixed` offers (engine already scopes via `itemIds`).

- [ ] **Step 1: Read** the OffersPage offer modal form (the type select + the combo item builder, to reuse its menu-item picker) + how the form POSTs the offer.
- [ ] **Step 2: Write the failing test** — for a `percentage`/`fixed` offer, the form shows an "Applies to" control (All items / specific dishes); selecting dishes posts `itemIds: [ids]`; the offer card shows the scoped dish chips.
- [ ] **Step 3: Run** — FAIL.
- [ ] **Step 4: Implement** (ui-ux-pro-max): an "Applies to" multi-select (reuse the combo item-picker pattern) shown for %/fixed types → `itemIds` in the payload; render scoped dishes on the card. Default = all items (no itemIds).
- [ ] **Step 5: Test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(offers): dish-scoped % / fixed discounts (itemIds in the form)`

---

### Task 3: B1+B2 — price_override type + getActivePriceOverrides

**Files:** Modify `server/src/models/Offer.js`; Create `server/src/services/offerPrice.service.js`; Modify `server/src/controllers/offer.controller.js` (create/update validation); Test `server/src/services/offerPrice.test.js`
**Interfaces — Consumes:** `isOfferLiveNow` (Task 1). **Produces:** `getActivePriceOverrides(restaurantId) → Map<itemIdStr, number>`.

- [ ] **Step 1: Read** `Offer.js` (type enum + the combo validation in `offer.controller`) + `isOfferLiveNow`.
- [ ] **Step 2: Write the failing test** (MongoMemoryServer): with a live `price_override` offer `{ type:'price_override', priceOverrides:[{itemId:A, newPrice:150}], startAt..endAt now }`, `getActivePriceOverrides(rid)` returns `Map{ A→150 }`; an inactive/out-of-window override is excluded; two live overrides on the same item → the LOWER price wins; create with `type:'price_override'` + non-empty `priceOverrides` persists, empty `priceOverrides` → 400.
- [ ] **Step 3: Run** `… node --test src/services/offerPrice.test.js` — FAIL.
- [ ] **Step 4: Implement.**
  - `Offer.js`: add `'price_override'` to the `type` enum; add `priceOverrides: [{ itemId: {type:ObjectId, ref:'MenuItem'}, newPrice: Number }]` (default undefined); make `value` not required for `price_override` (extend the existing `required` fn).
  - `offer.controller.js`: validate `price_override` → `priceOverrides` non-empty, each `newPrice` finite >= 0 (else 400); skip the value/combo checks for it.
  - `offerPrice.service.js`: `getActivePriceOverrides(restaurantId)` → query `price_override` offers in date range, filter by `isOfferLiveNow`, build a `Map<itemIdStr, newPrice>` keeping the min on collision. A small TTL cache (60s) keyed by restaurantId.
- [ ] **Step 5: Run the test** + `node --check` — pass.
- [ ] **Step 6: Commit** — `feat(offers): price_override offer type + getActivePriceOverrides resolver`

---

### Task 4: B4 — order validation accepts the override price (money-safety)

**Files:** Modify `server/src/controllers/order.controller.js` (the `validPrices` builds ~314 + ~746 + the public createOrder path); Test `server/src/controllers/orderOverridePrice.test.js`
**Interfaces — Consumes:** `getActivePriceOverrides` (Task 3).

- [ ] **Step 1: Read** the `validPrices = [menuItem.price, ...priceVariants.price]; if (validPrices.includes(sentPrice))` blocks in `createManualOrder` (~311-318) + the public `createOrder` (~743-748).
- [ ] **Step 2: Write the failing test** (MongoMemoryServer): with a live override of item A → 150, placing a counter order with item A at price 150 SUCCEEDS (line recorded at 150); placing item A at a random 137 still 400s; with no override, behaviour unchanged.
- [ ] **Step 3: Run** `… node --test src/controllers/orderOverridePrice.test.js` — FAIL.
- [ ] **Step 4: Implement** — at order start, fetch `const overrides = await getActivePriceOverrides(restaurantId)` once; when building `validPrices` for each item, if `overrides.has(String(menuItem._id))` push that override price into `validPrices`. So the happy-hour price is accepted. Don't change rejection of genuinely-wrong prices. Apply to both create paths.
- [ ] **Step 5: Run the test** + `node --check order.controller.js` — pass.
- [ ] **Step 6: Commit** — `feat(offers): accept active price-override prices in order validation`

---

### Task 5: B3 — attach `offerPrice` to menu responses

**Files:** Modify `server/src/controllers/menu.controller.js` (the POS `getMenuItems`, `res.json(items)`), `server/src/controllers/public.controller.js` (`getPublicMenu`); Test `server/src/controllers/menuOfferPrice.test.js`
**Interfaces — Consumes:** `getActivePriceOverrides`. **Produces:** each menu item carries `offerPrice` (number) when an active override exists.

- [ ] **Step 1: Read** `menu.controller.getMenuItems` (the items query + `res.json(items)` ~line 69) + `public.controller.getPublicMenu` (the menu shape it returns + its cache).
- [ ] **Step 2: Write the failing test** — `GET /menu/items` (or the controller) returns item A with `offerPrice: 150` when a live override exists, and no `offerPrice` on items without one; same for the public menu.
- [ ] **Step 3: Run** — FAIL.
- [ ] **Step 4: Implement** — in both menu responses, fetch `getActivePriceOverrides(restaurantId)` and set `item.offerPrice = override` for matching items (lean on `.lean()` items + map). Mind the public menu's response cache — either include overrides in the cached payload with a short TTL OR compute `offerPrice` after the cache read (so a new override shows within the resolver's 60s, not the menu cache's longer TTL). Document the choice.
- [ ] **Step 5: Run the test** — pass.
- [ ] **Step 6: Commit** — `feat(offers): surface offerPrice (active override) on POS + public menu`

---

### Task 6: B3 display — dish-card override price (POS + PWA)

**Files:** Modify `client/src/pages/owner/spotmap/OrderScreen.jsx` (item card + cart price); the customer-PWA menu item card; Test the relevant client tests
**Interfaces — Consumes:** menu item `offerPrice` (Task 5).

- [ ] **Step 1: Read** the OrderScreen item-card render (where price shows) + how an item is added to the cart with its price (the effectivePrice logic) + the PWA menu item card + its price/add logic.
- [ ] **Step 2: Write the failing test** — an item with `offerPrice` (< base) renders the base price struck-through + the `offerPrice`; adding it to the cart uses `offerPrice` as the line price (POS). A PWA item with `offerPrice` shows the same.
- [ ] **Step 3: Run** — FAIL.
- [ ] **Step 4: Implement** (ui-ux-pro-max): POS — when `item.offerPrice != null && item.offerPrice < base`, show base strikethrough + offerPrice (small "offer" tag); the cart `effectivePrice`/add uses `offerPrice` (so the punch sends 150 — accepted by Task 4). PWA menu — same strikethrough + use offerPrice in the cart. No emoji.
- [ ] **Step 5: Test + `npm run build`** (client) + `cd customer-pwa && npm run build` — pass + clean.
- [ ] **Step 6: Commit** — `feat(offers): dish-card happy-hour price (strikethrough) on POS + PWA`

---

### Task 7: B5 + C3 — price-change builder + Active-hours in the offer form

**Files:** Modify `client/src/pages/owner/OffersPage.jsx`; Test `client/src/pages/owner/__tests__/offersPage*.test.jsx`
**Interfaces:** posts `type:'price_override'` + `priceOverrides:[{itemId,newPrice}]`, and `dailyWindow`/`days` for any type.

- [ ] **Step 1: Read** the OffersPage form (type select + the combo/item builder + the date pickers).
- [ ] **Step 2: Write the failing test** — selecting type "Price change (happy hour)" reveals a {dish, new price}-rows builder + hides value/code; submitting posts `type:'price_override'` + `priceOverrides`. An "Active hours" section (from/to time + day toggles) posts `dailyWindow:{start,end}` (minutes) + `days`. The card shows "Daily 4–6 PM" + the override rows.
- [ ] **Step 3: Run** — FAIL.
- [ ] **Step 4: Implement** (ui-ux-pro-max): the price-change type + builder; the optional "Active hours" section (time inputs → minutes-of-day; day-of-week toggles, default every day) applied to all types; card rendering for the override rows + the window; the status badge uses live-now vs scheduled. No emoji.
- [ ] **Step 5: Test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(offers): price-change builder + active-hours window in the offer form`

---

### Task 8: Part D — prominent offers row above the POS categories

**Files:** Modify `client/src/pages/owner/spotmap/OrderScreen.jsx`; Test the OrderScreen/spotmap tests
**Interfaces:** none new.

- [ ] **Step 1: Read** the OrderScreen offers strip (`{offers && offers.length > 0 && (... "Offers:" ... offers.map ...)}` ~line 520) + the `categories` array (the `'offers'` chip at ~190) + the offer-card render (~582).
- [ ] **Step 2: Write the failing test** — with live offers, a prominent **offers row renders directly above the category row**, one pill per offer showing its label + state ("Saves ₹X" eligible / "Add ₹Y more" / "Tap to build"); tapping a pill selects/applies it; the redundant `'offers'` category chip is GONE from the category row.
- [ ] **Step 3: Run** — FAIL.
- [ ] **Step 4: Implement** (ui-ux-pro-max): replace the faint strip with a compact, horizontally-scrollable offers row directly above the categories — each live offer a tappable pill (label + savings/eligibility from `evaluateOffers`, orange accent), tap applies/clears (combo taps add items); remove `'offers'` from the `categories` array + its card-grid branch (the SettleSheet offer block + cart hint stay). Only render when live offers exist. No emoji.
- [ ] **Step 5: Test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(fast-pos): prominent offers row above the categories`

---

### Task 9: Verification & no-regression
- [ ] **Step 1:** Server: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/services/offerTiming.test.js src/services/offerPrice.test.js src/controllers/orderOverridePrice.test.js src/controllers/menuOfferPrice.test.js` + existing `src/services/offerRedemption.test.js src/controllers/markBillDoneOffer.test.js src/controllers/publicOfferValidate.test.js src/controllers/settleCounterOrder.test.js` (no-regression) — all pass.
- [ ] **Step 2:** Client: `cd client && npx vitest run src/pages/owner/spotmap/ src/pages/owner/__tests__/ && npm run build`; `cd customer-pwa && npm run build` — pass + clean.
- [ ] **Step 3:** Confirm `resolveAppliedOffer` is still the only DISCOUNT math; price-override never enters it; one-discount-per-order intact; offers with no window/override behave as before.
- [ ] **Step 4: Commit** — `test(offers): verify dish-wise/price-override/timing/POS slice + no-regression`

---

## Self-Review notes (author)
- **Spec coverage:** C engine (T1) · A dish-scope (T2) · B1+B2 type/resolver (T3) · B4 order-validation money-safety (T4) · B3 menu offerPrice (T5) · B3 display (T6) · B5+C3 form (T7) · D POS surface (T8) · verify (T9). Every spec part mapped.
- **Money-safety isolated** (T4) with its own test (override price accepted, wrong price still rejected).
- **Timing is foundational (T1)** — both discounts (resolveAppliedOffer) and overrides (getActivePriceOverrides) call `isOfferLiveNow`; client mirror kept in lock-step.
- **Type consistency:** `isOfferLiveNow(offer, now)`, `getActivePriceOverrides → Map<itemIdStr, number>`, `offerPrice` on menu items, `dailyWindow {start,end}` minutes IST + `days [0-6]`, `priceOverrides [{itemId,newPrice}]` — consistent across tasks.
- **Risk:** IST time-of-day math (T1 wrap + DST-free IST) and the public-menu cache vs override freshness (T5) — both flagged in the task steps.
