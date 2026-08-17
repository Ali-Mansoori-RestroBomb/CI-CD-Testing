# Kiosk Cart Upsell — Design Spec

**Date:** 2026-07-25
**Status:** Draft (approved in conversation)
**Depends on:** kiosk cart (`CartScreen`, `useKioskCart`), `KioskApp`, the public upsell endpoints (`getUpsellCheckoutSuggestions`, `trackUpsell`).

## Problem

The kiosk cart goes straight from item list → checkout with no cross-sell. The platform already
has a whole-cart upsell engine (`/upsell/checkout`) used by the standard PWA cart, but it isn't
surfaced in the kiosk. Sub-project ③ of the mobile-kiosk roadmap: a **"You might also like"**
strip in the kiosk cart.

## Approved decisions

1. **Whole-cart suggestions** via `getUpsellCheckoutSuggestions(restaurantId, cartItemIds)` (not
   per-item pairings) — the right fit for a cart upsell.
2. **Both kiosk modes** (wall + phone) — upsell is ambient, not personal.
3. **No new backend or config flag** — the endpoint is public and self-gates on `settings.upsell`,
   returning `[]` when there's nothing to suggest (strip simply hides).
4. **Kiosk-styled strip** — a new small component, not the PWA `UpsellCard` (which uses emoji +
   PWA styling; project rule = no emoji).

## What already exists (reused)

- `getUpsellCheckoutSuggestions(restaurantId, cartItemIds)` (`customer-pwa/src/api.js`) → GET
  `/public/restaurants/:id/upsell/checkout?cartItemIds=` → **array** of
  `{ menuItemId, name, price, imageUrl }` (server `public.controller.js getUpsellCheckout`,
  settings-driven). Returns `[]` when disabled/empty.
- `trackUpsell(restaurantId, { suggestedItemId, source })` (fire-and-forget analytics; valid
  sources include `'checkout_upsell'`).
- Kiosk: `CartScreen` (`customer-pwa/src/kiosk/screens/CartScreen.jsx`), `useKioskCart`,
  `KioskApp.menuItemsById` (id → full menu item), `setOpenItem`/`ItemSheet`, `cart.add`.

## Components

### 1. `UpsellStrip` (`customer-pwa/src/kiosk/screens/UpsellStrip.jsx`, new)
`UpsellStrip({ suggestions, onAdd })` — presentational. Renders nothing when `suggestions` is
empty. Otherwise a "You might also like" heading + a horizontally-scrollable row of up to **3**
cards (image · name · ₹price · **Add**); tapping a card → `onAdd(menuItemId)`. Stone/primary
kiosk styling, inline SVG only.

### 2. `CartScreen` renders the strip
`CartScreen` accepts new optional props `upsellSuggestions` (array) + `onAddUpsell(menuItemId)`.
It renders `<UpsellStrip suggestions={upsellSuggestions} onAdd={onAddUpsell} />` **directly above
the sticky footer** (between the scroll area and the totals/checkout block), so it's visible near
checkout without scrolling. When suggestions is empty, `UpsellStrip` renders nothing (no layout
shift).

### 3. `KioskApp` — fetch + add
- **Fetch:** when the stage is `cart` (and whenever the cart's item-id set changes), call
  `getUpsellCheckoutSuggestions(restaurantId, cartItemIds)` → store in `upsellSuggestions` state.
  `cartItemIds` = distinct `line.itemId` from `cart.items`. Fail-soft → `[]`.
- **Add:** `onAddUpsell(menuItemId)` → `const item = menuItemsById[menuItemId]`; `cart.add(item, { qty: 1 })`
  (base variant — the cart stage doesn't render `ItemSheet`; a customize-from-cart-upsell is a
  later polish), then `trackUpsell(restaurantId, { suggestedItemId: menuItemId, source: 'checkout_upsell' })`.
- Suggestions that resolve to no known/available menu item are still shown (the server already
  filters to available items); a missing local map entry is a no-op add.

## Data flow

```
Stage → cart
  getUpsellCheckoutSuggestions(rid, distinct cart itemIds) → [{menuItemId,name,price,imageUrl}]
  CartScreen → UpsellStrip (top 3)
  tap Add(menuItemId) → menuItemsById[id] → ItemSheet (if customizable) | cart.add
                      → trackUpsell(source:'checkout_upsell')
  cart changes → refetch (suggestions adapt)
```

## Error handling

- Fetch fails → `[]` (strip hidden); never blocks the cart/checkout.
- Empty cart / no cart item ids → skip the fetch (client already returns `[]` for empty ids).
- `trackUpsell` is fire-and-forget (its own `.catch`).
- A suggestion id not in `menuItemsById` → add is a no-op (no crash).

## Testing

- **customer-pwa (vitest, node 22):**
  - `UpsellStrip` renders the suggestions (name + ₹price) and fires `onAdd(menuItemId)`; renders
    nothing when `suggestions` is empty.
  - `CartScreen` renders the strip when `upsellSuggestions` is non-empty and omits it when empty.
  - Pure helper `cartItemIds(cartItems)` → distinct `itemId`s (tested); used for the fetch.
  - `KioskApp` fetch/add wiring verified by parse-check + the existing kiosk suite staying green.

## Out of scope (future)

- Per-item "goes well with" pairings on add (this is the cart/checkout upsell only).
- Size-up nudges (`size_nudge`).
- Upsell on the standard PWA (already has its own `UpsellCard`).
- Owner tuning UI for upsell (exists elsewhere; unchanged).
