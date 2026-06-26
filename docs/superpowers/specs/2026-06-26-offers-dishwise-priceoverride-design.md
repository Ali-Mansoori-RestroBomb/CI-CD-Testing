# Offers — Dish-wise Discounts & Price-Override (Happy-Hour) Design Spec

**Date:** 2026-06-26 · `[global]` owner + customer feature. Adds two offer capabilities on top of the existing engine: **dish-scoped discounts** (a %/fixed offer that only applies to chosen dishes — uses the existing `Offer.itemIds`, just exposed in the UI) and a new **price-override** offer type (an *automatic* happy-hour price: "Cappuccino ₹180 → ₹150" for everyone during the window).

**Key decisions:** price-override is **automatic** (applies to all orders in the window, no code/selection) and shows a strikethrough/new price on the POS + customer menu. Build **both** parts.

---

## Part A — Dish-wise discount offers (small; engine already supports)
- `Offer.itemIds` already scopes a `percentage`/`fixed` discount to specific items, and `resolveAppliedOffer` already computes `applicableSubtotal` from only the matching items. **No engine change.**
- **Gap:** the OffersPage offer form doesn't let you pick `itemIds` for non-combo offers.
- **Fix:** add a **dish multi-select** to the %/fixed offer form → sets `itemIds`. Label it clearly ("Applies to: all items / these dishes"). The offer stays selectable/coded like today (it's a discount, mutually exclusive per order). Offer cards on the redesigned page show the scoped dishes as chips.

---

## Part B — Price-override offers (automatic happy-hour) — the new type

### B1. Model
- `Offer.type` enum gains **`'price_override'`**. For this type, `value` is not used.
- New field `priceOverrides: [{ itemId: ObjectId(ref MenuItem), newPrice: Number }]` — the dishes + their happy-hour prices. (Validation: each `newPrice >= 0`; at least one entry; `newPrice` typically below the dish's base price but not enforced.)
- Reuses `startAt`/`endAt`/`isActive` for the window. **Not** a `code`/selectable offer — automatic.

### B2. Resolver (one source of truth)
- New `server/src/services/offerPrice.service.js`: `getActivePriceOverrides(restaurantId)` → `Map<itemIdStr, newPrice>` from `price_override` offers where `isActive && startAt<=now<=endAt`. If a dish appears in multiple active overrides, the **lowest** price wins (deterministic). Short in-memory cache (e.g. 60s) keyed by restaurant, since menu + order-validation both call it.

### B3. Menu surfacing (POS + customer menu show ₹180 → ₹150)
- The menu responses attach a computed **`offerPrice`** per item when an active override exists (≠ stored; computed at response time):
  - **Customer PWA** — `public.controller.getPublicMenu`: each item gets `offerPrice = override` when active.
  - **POS** — the menu endpoint consumed by `useSpotMapData` (`menu.controller`, `res.json(items)`): same `offerPrice`.
- **Display:** the dish card shows the **base price struck through + the `offerPrice`** (this re-introduces the `offerPrice` item-card UI that was removed as dead in the prior slice — now backed by a real override). The PWA menu shows the same. The cart/line uses `offerPrice` as the price.

### B4. Order price-validation must accept the override price
- `createManualOrder` + `createOrder` build `validPrices = [menuItem.price, ...priceVariants.price]` and reject a submitted price not in the list (order.controller ~314, ~746, public path). **Add the active override price** to `validPrices` for that item (via `getActivePriceOverrides`) so an order at the happy-hour price is accepted. The order records the override price as the line price (it *is* the price — no discount line).
- Because price-override is a *price*, it is **orthogonal** to the selectable discount offers: an order can have a happy-hour-priced dish AND a separate %/combo offer (resolveAppliedOffer still enforces one *discount* per order). They compose: override sets the effective price; a discount applies on the resulting subtotal.

### B5. OffersPage form
- The offer-type select gains **"Price change (happy hour)"** → reveals a builder: rows of **{ dish picker, new price }** (+ add row), and the start/end window. No value/code field for this type. The redesigned offer card shows it as "Cappuccino ₹180 → ₹150 · Latte ₹220 → ₹180" with the window + an Active/Scheduled/Expired badge.

---

## Reuse / constraints
- **Discounts** (%/fixed/combo/dish-wise) keep flowing through `resolveAppliedOffer` (single authority, one-per-order). **Price-override** is a separate, automatic price layer via `getActivePriceOverrides` — it does NOT touch `resolveAppliedOffer` and is never a "selected offer".
- ES modules; NO emoji (inline SVG); orange design + shared `ui/`. Public menu endpoint stays unauthenticated/rate-limited. Offers CRUD stays ungated. Backward-compatible: no price_override / no itemIds → every path behaves as today.
- One-write-path rule N/A (no `currentStock`). The override is computed, never stored on the MenuItem.

## Testing
- **Server:** `getActivePriceOverrides` returns the active map (lowest price wins on overlap, excludes out-of-window/inactive); the menu endpoints attach `offerPrice` for an overridden item and omit it otherwise; `createManualOrder`/`createOrder` ACCEPT an order at the override price (and still reject a random wrong price); a price_override offer validates (model) with `priceOverrides`; dish-wise: a %/fixed offer with `itemIds` still discounts only those items (existing behavior, guard test).
- **Client:** the offer form has the dish multi-select (dish-wise) + the price-change builder; an item card shows base-strikethrough + offerPrice when the menu item has `offerPrice` (POS + PWA); the cart uses `offerPrice`.
- **No-regression:** existing %/fixed/combo offers, the POS offer surfaces, and order placement unchanged when no override/itemIds present.

## Build slices
1. **Part A** — dish multi-select on the %/fixed offer form (itemIds) + show scoped dishes on the card.
2. **B1+B2** — Offer `price_override` type + `priceOverrides` + `getActivePriceOverrides` resolver (server, tested).
3. **B4** — accept the override price in order validation (the money-safety bit).
4. **B3** — attach `offerPrice` in the POS + public menu responses.
5. **B3 display** — re-introduce the dish-card strikethrough/offer-price (POS OrderScreen + PWA menu), cart uses offerPrice.
6. **B5** — the price-change builder in the OffersPage form + card rendering.

## Open decisions (leans)
- **Overlap (a dish in 2 active overrides):** lowest price wins (deterministic) — lean. Alternative: most-recently-created.
- **Override vs dish-wise discount on the same dish:** they compose (override = price, discount on subtotal). Lean: allow it; document. (No special-casing.)
- **Cache TTL** for `getActivePriceOverrides`: 60s lean (menu + validation both call it; offers change rarely).
- **Where the POS reads the override:** rely on the menu endpoint's `offerPrice` (server-computed) rather than a separate client fetch — keeps preview = charge and one resolver. Lean: yes.
