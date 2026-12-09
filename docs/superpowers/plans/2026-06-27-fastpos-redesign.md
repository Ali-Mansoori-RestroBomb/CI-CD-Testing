# Fast POS Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Redesign the spot-map Fast POS into a three-column layout — a **left category rail** with **Offers pinned on top**, the **item grid** (4-up), and the **cart** with a **counter-upsell** strip — while preserving every existing behaviour.

**Architecture:** All in `client/src/pages/owner/spotmap/OrderScreen.jsx` (+ a small upsell API helper). The category chips become a left rail; the offers strip becomes the rail's top "Offers" entry whose selection shows deal cards in the work area; the cart gains an upsell strip wired to the **existing** `getUpsellPairings`/`trackUpsell` endpoints (no server change). On narrow (< md) the screen falls back to today's layout.

**Tech Stack:** React + Vite + Tailwind + Vitest (node 22 x64). Each client task ends `npm run build`.

**Spec:** `docs/superpowers/specs/2026-06-27-fastpos-left-rail-design.md`.

## Global Constraints
- One client file (`OrderScreen.jsx`) + one API helper. **No server change** (upsell reuses existing endpoints). Reuse: `setCat`/category filter, search, `evaluateOffers` + combo/offer selection, the `ItemPickerSheet`, the cart + `SettleSheet`, keyboard shortcuts (1–9 / `/` / Enter / Esc / F1).
- **md+** = the new three-column layout; **< md** = today's horizontal layout (no regression). Orange/slate Tailwind, NO emoji (inline SVG). Touch targets ≥ 40px; rail/upsell rows are buttons with labels.
- Don't commit `sdd/`.

---

### Task 1: Left category rail + compact customer + responsive

**Files:** Modify `client/src/pages/owner/spotmap/OrderScreen.jsx`; Test `client/src/pages/owner/spotmap/__tests__/leftRail.test.jsx`
**Interfaces:** none new (uses `menu`, `categories`, `setCat`, `categoryColors`, `captureCustomer`).

- [ ] **Step 1: Read** `OrderScreen.jsx` — the `categories` useMemo (~220), the current category-chip render (the horizontal row), the customer name/mobile inputs + `captureCustomer` (~134-156, ~520), the item grid container + its column classes, and the `md`-breakpoint the cart-collapse already uses.
- [ ] **Step 2: Write the failing test** — on a wide render, categories appear as a **vertical rail** (one row per `menu` category) with a colour square + an **item count**, `★ Faves` + `All` pinned at top; tapping a category row calls `setCat`/filters the grid + shows the active state; the customer `name`/`mobile` inputs render in the header (when `captureCustomer`). (Mock `matchMedia`/width for md+ as the existing spotmap tests do.)
- [ ] **Step 3: Run** `cd client && npx vitest run src/pages/owner/spotmap/__tests__/leftRail.test.jsx` — FAIL.
- [ ] **Step 4: Implement** (md+ only; keep the existing horizontal markup for < md):
  - A left rail column (~196–200px): pinned `★ Faves` (dark) + `All`, a "Categories" label, then a row per category = `{colourSquare(categoryColors[cat] || hashFallback) + name(ellipsis) + count}`. Active row = light-blue bg + blue inset bar + bold. Counts: per-category from `menu` (`Faves` = favorites length, `All` = menu length). Rows call the same handler the chips call (`setCat(cat)`).
  - Wrap the body in a 3-column grid `[rail | items | cart]` on md+; item grid → 4 columns on md+.
  - Move the customer `name`/`mobile` inputs into the top bar (md+), compact; keep gated by `captureCustomer`; same state/handlers.
  - **< md:** render today's horizontal category row + the existing layout unchanged (guard the rail/3-col with the md breakpoint).
- [ ] **Step 5: Test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(fast-pos): left category rail + compact customer header (md+)`

---

### Task 2: Offers pinned on top of the rail → deal cards

**Files:** Modify `client/src/pages/owner/spotmap/OrderScreen.jsx`; Test `client/src/pages/owner/spotmap/__tests__/offersRailTop.test.jsx`
**Interfaces — Consumes:** `offers`, `evaluateOffers`, the existing combo/offer selection + add logic.

- [ ] **Step 1: Read** the current offers strip block (the `{offers && offers.length > 0 && (...)}` row ~520), how a combo offer is applied today (the `evaluateOffers` rows + the add-combo-items + `setSelectedOfferId` logic — from the earlier offers work), and the work-area render (the item grid vs the existing `cat === 'offers'` branch if any remains).
- [ ] **Step 2: Write the failing test** — an **"Offers" entry is the top of the rail** (above Faves/All) with a **badge** = live-offer count; selecting it makes the **work area render deal cards** (one per live offer: label + included-item chips + price + saving + an Add); tapping a combo card's **+ Add** applies the offer (selects it / adds its items); the old top horizontal offers strip is **gone**. With zero live offers, the Offers entry is hidden/disabled.
- [ ] **Step 3: Run** `… npx vitest run src/pages/owner/spotmap/__tests__/offersRailTop.test.jsx` — FAIL.
- [ ] **Step 4: Implement:**
  - Add an **"Offers" button as the rail's first entry** (orange, `🏷` inline SVG, count badge from live offers via `evaluateOffers(offers, ...)`/`offers.length`). It's a selectable "view" like a category — track a `view` state (`'offers' | category`).
  - When the Offers view is active, the **work area** shows **deal cards** instead of the grid: map live offers → cards `{label, includedItems(from comboItems/offer), price/comboPrice, saving(discountPreview), Add}`. **+ Add** reuses the existing combo-apply path (add combo items + select the offer); build-your-combo offers show **Build →** (open the existing combo/picker flow if present, else label it). Single-item price_override offers are NOT cards (they already show on item cards).
  - **Remove** the old slim top offers strip.
  - Keep search overriding both views (search → results grid).
- [ ] **Step 5: Test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(fast-pos): offers pinned atop the rail → deal cards in the work area`

---

### Task 3: Counter upsell in the cart

**Files:** Modify `client/src/pages/owner/spotmap/OrderScreen.jsx`; add helper in `client/src/api/` (e.g. `upsell.js`); Test `client/src/pages/owner/spotmap/__tests__/cartUpsell.test.jsx`
**Interfaces — Consumes:** existing `GET /restaurants/:rid/upsell/pairings?itemId=…` (public) → `{ menuItemId, name, price, imageUrl }[]`, and `POST /restaurants/:rid/upsell/track`. **Produces:** `getUpsellPairings(rid, itemId)` + `trackUpsell(rid, payload)` client helpers (if not already importable from the PWA — add owner-side helpers using the authed `axios` instance hitting the `/public/...` path or the same route).

- [ ] **Step 1: Read** how the customer PWA calls `getUpsellPairings` (`customer-pwa/src/api.js:243`) + `trackUpsell`; the cart state in `OrderScreen` (the `cart` array, line shape, the cart panel render + its foot/total); how the client reads plan features (find the `upsell` gate pattern other owner components use — `restaurant.plan` / a `hasFeature` util).
- [ ] **Step 2: Write the failing test** — with ≥1 cart item and the `upsell` feature on, a **"Suggest to customer"** strip renders in the cart **above the total**, showing **up to 2** suggestions (name + `+ ₹price` + a `+`), sourced from a mocked pairings response keyed by a cart item; tapping **+** adds the suggested item to the cart; items already in the cart are **excluded**; the strip is **hidden** when the cart is empty / no suggestions / feature off. (Mock the upsell API + axios.)
- [ ] **Step 3: Run** `… npx vitest run src/pages/owner/spotmap/__tests__/cartUpsell.test.jsx` — FAIL.
- [ ] **Step 4: Implement:**
  - **API helper** (`client/src/api/upsell.js`): `getUpsellPairings(restaurantId, itemId)` → GET the pairings (authed axios, `/restaurants/:rid/upsell/pairings?itemId=…` — confirm the owner-reachable path; the route is registered publicly, callable from the dashboard) → returns the array; `trackUpsell(restaurantId, payload)` → POST.
  - **In `OrderScreen`:** when the cart is non-empty and `upsell` is enabled, fetch pairings seeded by the **most-recently-added cart item's `menuItemId`** (re-fetch on cart change — keep it cheap, debounce/skip if unchanged). Compute up to **2** suggestions, **excluding** items already in the cart. Render the strip in the cart panel just above the Dine-in/Takeaway + total: per suggestion a thumb (imageUrl or colour block) + name + `+ ₹price` + a `+` button that adds it to the cart (same add path as tapping an item, default variant/no modifiers). Fire `trackUpsell` on render (impression) + on add (conversion), best-effort (non-fatal). Hide when empty / feature off. NO emoji.
- [ ] **Step 5: Test + `npm run build`** — pass + clean.
- [ ] **Step 6: Commit** — `feat(fast-pos): counter upsell strip in the cart (existing pairings engine)`

---

### Task 4: Verification & no-regression
- [ ] **Step 1:** `cd client && npx vitest run src/pages/owner/spotmap/` — all pass (the 3 new suites + existing spotmap tests).
- [ ] **Step 2:** `npm run build` — clean.
- [ ] **Step 3:** Confirm no-regression: search, offer apply (combos), the variant/add-on picker, qty +/- , Dine-in/Takeaway, Hold, Punch, keyboard shortcuts, the cart total + netTotal/offer + SettleSheet, and the < md fallback layout all behave as before. No server change (`git diff --stat` shows client-only).
- [ ] **Step 4: Commit** — `test(fast-pos): verify left-rail + offers-on-top + upsell redesign`

---

## Self-Review notes (author)
- **Spec coverage:** §1 rail + §3 customer + §4 grid + §6 responsive (T1) · §2 offers-on-top (T2) · §5 upsell (T3) · testing (T4). All mapped.
- **No server change** — upsell reuses existing `getUpsellPairings`/`trackUpsell`; flagged in T3.
- **Responsive fallback** (< md) preserved in T1 to avoid regressing the mobile POS.
- **Risk:** the pairings endpoint is keyed by a single `itemId` (not the whole cart) — T3 seeds it with the most-recent cart item + excludes in-cart items; re-fetch kept cheap. The owner-reachable path for the public upsell route is confirmed in T3 Step 1.
- **Type consistency:** rail rows + Offers entry drive a single `view`/`cat` selection; upsell suggestions are `{menuItemId,name,price,imageUrl}`; counts derive from `menu`.
