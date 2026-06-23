# Cafe/QSR Fast POS Rework — Design Spec

**Date:** 2026-06-21 · **Slice 1** of the repairtree backlog (`docs/superpowers/repairtree-backlog.md`).
**Scope:** **cafe + qsr segments only.** `restro` is never touched. All changes stay flag-gated behind `Restaurant.flags.spotMapOrdering` (already default-on for cafe/qsr), so they are additive — the legacy `QsrPosPage` remains for un-flagged stores.

This rework **redesigns the already-shipped spot-map Phases 1–3** into a single, faster Fast POS. No emoji anywhere — inline SVG icons only (`spotIcons.jsx`).

---

## 1. Goal

Make the **Fast POS (`/qsr-pos`) the single order-taking screen** for cafe/qsr: spot grid + add-spot + full-screen order entry + running-order + settle, all in one place. Remove the separate "Spot map" page. Drop the token concept (use sequential order numbers). Add the operational features a real counter needs (customer capture, category colours, fast keys, hold/park, discounts, UPI QR, split payment, receipt design, robust cancel) and fix the two live bugs (pickup-board serve lifecycle, dead Bill button).

## 2. The order-mode setting (`fastOrderMode`)

New field `Restaurant.settings.fastOrderMode: 'both' | 'dine_in' | 'takeaway'` (default `both`). Validated in `patchMe` (`restaurant.controller.js`). Replaces `tableType: 'counter'` as the behavior switch and drives **both** the owner POS and (later, Slice 2) the customer PWA.

- **`both`** — spot grid is the home; the order screen shows the **Dine-in / Takeaway** toggle (Dine-in default).
- **`dine_in`** — spot grid home; order screen is Dine-in only (no toggle).
- **`takeaway`** — **no spot grid**; the home is a single **New order** button → straight to the order screen, every order is takeaway.

Order semantics: dine-in → a `TableSession` (running tab); takeaway → standalone order, **sequential order number** (`Order.orderNumber`, already `ORD-XXXX`), **no `tokenNumber`**. KOT prints on punch for both (existing `printOrderKOT`).

## 3. Architecture & file plan

**Single screen.** `/qsr-pos` keeps rendering `SpotMapPage` (via `SpotMapRouteGate`), restructured so it owns: home (spot grid OR takeaway button), the full-screen order view, the running-order view, and the settle sheet.

- **Remove the separate Spot-map page for cafe/qsr** — drop the `/table-map` nav item for cafe (`OwnerLayout.jsx:35`, currently `cafeLabel:'Spot map'`); `TableMapPage` stays for restro only. Spots are managed via the existing **Tables/Spots** settings page + the **Add spot** button on the Fast POS.
- **Reuse the server order path unchanged:** punch → `POST /restaurants/:rid/orders/manual` → `createManualOrder` (order.controller.js:651) — already handles items, customer name/phone, charges (preset + ad-hoc), counter vs table, KOT, `deductRecipeStock`. The new UI changes how the payload is built, not the endpoint.
- Client files (under `client/src/pages/owner/spotmap/`): restructure `SpotMapPage.jsx`; rework `SpotGrid.jsx` (remove takeaway lane + Spot/Counter toggle, add **Add spot** + **Parked (N)**); replace the popup with a full-screen `OrderScreen.jsx` (item grid + cart + dine-in/takeaway + customer capture + fast keys + offers strip + Hold); enrich `RunningOrderSheet.jsx` (item names + total + Cancel); new `SettleSheet.jsx` (discount/misc apply + split + UPI QR + settle&print). Keep `useSpotMapData.js` (drop the counter-lane fetch). `spotIcons.jsx` for all icons.

## 4. Screen-by-screen design

### 4.1 Home — spot selector
Colour-coded spot grid (`useSpotMapData` status map: free=green, received/preparing=amber "Making", ready=blue, pending_bill=grey). Always-visible key. **Add spot** button → modal calling `POST /restaurants/:rid/tables { tableNumber, label?, capacity? }` (table.controller.js:231, reused). **Parked (N)** button opens the hold tray. Remove the Spot/Counter toggle and the TAKEAWAY/TOKENS lane. In `takeaway` mode the grid is replaced by a single **New order** button.

### 4.2 Order screen (full-screen, replaces the popup)
Tap a free spot (or New order) → this screen. **Punch → back to the grid.**
- **Top bar:** back, spot label, **search items** (`/` focuses it).
- **Customer capture row:** name + mobile inputs (gated by existing `settings.fastPos.captureCustomer`, default true). Captured name/phone flow to the order payload → `Order.customerName/customerPhone` (+ `Customer` upsert by normalized phone, existing model).
- **Offers strip:** horizontally-scrolling chips of active offers (`Offer` model, in-window by `startAt..endAt`).
- **Category bar:** single **horizontal-scroll** row (never wraps), each chip in its owner-set **colour**.
- **Item grid:** photo cards (`MenuItem.imageUrl`, fallback coloured tile), category colour stripe, veg dot (`isVeg`), `OFFER` badge + struck price on combo/offer items, qty badge when in cart. **Fast-key keycap** (1–9, or owner-pinned key) top-left of each card on non-touch.
- **Cart (sidebar wide / bottom sheet narrow):** line items + qty steppers, Dine-in/Takeaway toggle (per `fastOrderMode`), total, **Hold** + **Punch** buttons.
- **Shortcut hint bar** (non-touch): `1–9` add · `/` search · `T` takeaway · `H` hold · `Enter` punch · `B` bill · `Esc` back.

### 4.3 Running order (tap an occupied spot)
Card shows **each item name + qty + line total, then the grand total** (fixes the total-only popup), status badge, customer name. Buttons: **+ Add items** (re-opens the order screen for the spot), **Bill** (opens the settle sheet — fixes the dead button), and a **Cancel order** action (§4.5). Optional **Mark ready/done** for KOT-only shops (§6).

### 4.4 Settle sheet (Bill)
Compact sheet for the spot's session bill (assembled via `getTableBill`/`computeSessionBill`, which already returns charges/discount/roundOff — see the Phase-3 integration fix).
- **Customer name + mobile** (editable here too).
- **Apply Discount / Apply Misc charge** chips → pick from presets (§5.3) → discount line / charge line appears; `computeBill` already supports `manualDiscount` + `charges` + `roundOff`.
- **Void item** (password per §4.5).
- **Payment:** Cash / UPI / Card / **Split**. Split reuses the existing session split (`paymentSplits[{method,amount}]` on `markBillDone`, stored on `TableSession.payment.split`, printed on the thermal bill). UPI shows the **scan-to-pay QR** (§5.4).
- **Settle & print bill** — calls `markBillDone` (auto-serves + closes session, existing) **and then auto-prints the bill** (new: invoke the print path after settle). One action, no separate Print tap.

### 4.5 Cancel order (Orders page + Fast POS running-order)
Cancel any order (dine-in/takeaway). **Password rule keyed on settlement, not cooking state:**
- Bill **not settled** → cancel with **no password** (confirm only), any status.
- Bill **already settled** (paid/closed) → **manager/owner password + reason** required; settled rows show a lock icon.
- **Inventory recalculation:** on cancel, **restore consumed stock** by reversing the recipe deduction **through `stockMutator.updateIngredientStock`** (writes a `StockLog` reversal, re-runs `recomputeAvailability`). Never `$inc` `currentStock` directly. Only restore for orders that actually deducted. Mirror for **Void item** (restore that item's stock).
- Cancelled orders keep status `cancelled` in history (audit) — never deleted; free the spot if it was the spot's only order.

## 5. New capabilities

### 5.1 Customer capture
Name + mobile on the order screen and the settle sheet. Upsert `Customer` by normalized phone (existing model + hook). Phone→name autofill is a nice-to-have (defer if it adds risk).

### 5.2 Category colours (D3)
Categories are plain strings (`MenuItem.category`; no Category model). Add **`Restaurant.settings.categoryColors: { <categoryName>: <hex> }`** (a map), validated in `patchMe` against a fixed palette (8 colours). UI: **Menu → Categories** row gets a one-tap palette swatch (no hex typing). Fast POS reads the map for chip + card-stripe colour; default neutral grey if unset.

### 5.3 Discount + misc-charge presets (A16)
- **Misc-charge presets** already exist (`settings.charges`, Phase 3) — reuse; surface a one-tap **Apply Misc charge** on the settle sheet (in addition to the order-screen add-charge).
- **Discount presets are new:** add `Restaurant.settings.discounts: [{ name, type: 'flat'|'percent', value, maxAmount? , enabled }]`, validated in `patchMe`. Settle sheet **Apply Discount** picks one → sets the session `manualDiscount` (existing `computeSessionBill` path). Consider a manager-gate for discounts above a threshold (configurable; optional for v1).

### 5.4 UPI QR (A8)
New `Restaurant.paymentConfig.upiId: String` (+ optional uploaded `upiQrImageUrl`). Render a QR from the UPI ID client-side (or use the uploaded image). Shows on the settle sheet when UPI/Split is chosen ("scan to pay ₹X") and optionally **printed on the receipt** (toggle in the receipt designer). Store plainly (a UPI handle is not a secret); encrypt only if we later store keys.

### 5.5 Receipt designer (A9)
Extends `billLayout` with **business name, address line, and "print UPI QR"** in addition to the existing logo/GSTIN/customer/charges/round-off/footer toggles. Owner UI: options + **live thermal preview**. Applies to both the ESC/POS thermal bill (`printer.service.js`) and the PDF invoice (`invoice.service.js`).

### 5.6 Fast keys (A13)
Reuse/extend the legacy shortcut scheme. `1–9` add the visible items; `/` search, `T` takeaway, `H` hold, `Enter` punch, `B` bill, `Esc` back. Owner can **pin a fixed key to an item** for limited menus (`MenuItem.posKey` or a `settings.fastKeys` map). Auto-disabled on touchscreens + while an input is focused.

### 5.7 Hold / Park (A15)
Press `H`/Hold → the current cart (with captured name/phone, order type) is **parked** without occupying a spot. Home shows **Parked (N)**; a tray lists held carts → **Resume** reopens on the order screen. Store parked carts **client-side (localStorage per device)** for v1 (no server model) — simplest, and a parked cart is pre-punch so it has no server state yet. (If cross-device parking is needed later, add a `ParkedCart` collection.)

### 5.8 Combos / offers surfacing (A17)
Reuse the existing `Offer` model (time-windowed) + fixed combos (`MenuItem.isCombo`/`comboItems`). Surface: the **offers strip** on the order screen, an **OFFER badge + struck price** on combo/offer cards, and **auto-apply** an offer when its items are in the cart (existing order-creation offer logic sets `Order.appliedOffer`). Scheduled offers (e.g. happy hour) only show in-window.

### 5.9 Split payment for counter orders
Sessions already support split. **Counter/takeaway orders have no session** → add `Order.payment.split: [{ method, amount }]` and let the takeaway settle accept splits the same way. Reuse `normalizeBillPaymentSplits`.

## 6. KDS-independent lifecycle + kitchen mode

The lifecycle must work for shops that only use **KOT printing** and never watch a screen.
- **Settle drives the lifecycle** (already): `markBillDone` auto-serves + closes when `spotMapOrdering` is on. KOT prints on punch independently.
- Add an **optional one-tap "Mark ready" / "Mark done"** on the running-order view + Orders screen so a cashier can advance status without the KDS (calls existing `updateOrderStatus` / `markItemsServed`).
- New **`Restaurant.settings.kitchen.mode: 'kds' | 'kot_only'`** (default infer from current `cafeMode`/printer): in `kot_only`, hide the pickup-board prompt and lean on punch-KOT + settle. The spot grid + Orders screen are the control surface.

## 7. Bug fixes folded in

- **B1 — Pickup board serve lifecycle** (`CafeView.jsx` + `useKitchenOrders.js`): marking "done" must land in the **Ready** lane (not served); serving the last item must **remove the card** (the fetch filter excludes `served` + a socket-merge race leaves stale cards). Reproduce-then-fix with a test. Only relevant in `kds` mode.
- **B2 — Dead Bill button** (`RunningOrderSheet`): wired to the new settle sheet (§4.4).
- **F4 — Counter/takeaway visibility:** takeaway orders (by order number) must appear in **KDS** and the **Orders** screen.

## 8. Data-model changes (summary)

| Model | Change |
|---|---|
| `Restaurant.settings.fastOrderMode` | new enum `both\|dine_in\|takeaway` (default `both`) |
| `Restaurant.settings.categoryColors` | new map `{category: hex}` |
| `Restaurant.settings.discounts[]` | new preset list `{name,type,value,maxAmount?,enabled}` |
| `Restaurant.settings.kitchen.mode` | new enum `kds\|kot_only` |
| `Restaurant.settings.billLayout` | add `businessName`, `addressLine`, `showUpiQr` |
| `Restaurant.settings.fastKeys` (or `MenuItem.posKey`) | new item→key map |
| `Restaurant.paymentConfig.upiId` / `upiQrImageUrl` | new |
| `Order.payment.split[]` | new (counter split) |
| (no new `Category`/`ParkedCart` models in v1) | parked carts = localStorage |

All new `settings.*` validated/whitelisted in `patchMe`.

## 9. Responsive (A10)

Works on **tablet / laptop / PC**: wide → cart sidebar + 3-col item grid; narrow → cart collapses to a sticky footer + slide-up sheet, grid → 2-col, category bar scrolls. Settle/running sheets are bottom sheets on narrow. Verify at each breakpoint. Fast keys + keycaps only on non-touch.

## 10. Testing

- **Server (node --test + mongodb-memory-server, `MONGOMS_SYSTEM_BINARY` prefix):** `fastOrderMode` + new settings validation in `patchMe`; takeaway order number (no token); cancel restores inventory via `stockMutator` (+ StockLog reversal) with the settled-password rule; per-order split; settle auto-print trigger; discount-preset apply through `computeSessionBill`; B1 pickup-board lane/removal regression; category-colours validation.
- **Client (vitest):** order screen punch payload; horizontal-scroll categories; fast-key add/punch; hold/park resume; settle sheet discount/charge/split; cancel password gating by settlement; responsive cart. NO emoji.
- Build passes; no-regression on existing billing/invoice/gstReport/spot-map suites.

## 11. Rollout

Flag-gated (`spotMapOrdering`, already on for cafe/qsr). Implementation will be **phased** in the plan (foundation setting → home/order screen → settle/discount/UPI → cancel/inventory → category colours/fast-keys/hold → receipt designer → B1 fix), each phase independently testable.

## 12. Open decisions (resolve during planning)

- Discount manager-gate threshold (or none for v1).
- `fastKeys` storage: `MenuItem.posKey` vs `settings.fastKeys` map (lean `settings.fastKeys`).
- `kitchen.mode` default derivation for existing restaurants.
- Phone→name autofill in v1 or defer.
