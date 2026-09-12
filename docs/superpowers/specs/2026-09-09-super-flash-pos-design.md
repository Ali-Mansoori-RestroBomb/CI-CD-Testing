# Super Flash POS — single-screen punch mode for Flash POS — Design

**Date:** 2026-09-09
**Status:** Approved (design), pending implementation plan
**Naming:** **Super Flash POS** — a third punch-screen option alongside today's Fast POS (tables) and Flash POS (tokens). Same `SpotMapPage`/`OrderScreen` chain — a new setting picks which punch screen renders when the store is already in `takeaway` mode.

**Scope:** Client-only feature. A new full-menu, single-scroll item-picking screen that replaces `OrderScreen`'s category-tab browsing for stores that opt in, while reusing every other Flash POS component unchanged (`ItemPickerSheet`, `SettleSheet`). No new backend endpoints — punches still go through the existing `POST /orders/manual`.

## Problem

Flash POS (`docs/superpowers/specs/2026-07-29-token-mode-pos-design.md`) already serves no-seating counters well, but the punch screen (`OrderScreen.jsx`) is built around category tabs: staff switch categories to find an item, and reviewing the cart on mobile requires a "View cart" tap into a separate sheet (`OrderScreen.jsx:2477-2496`, `showCartSheet`). Under a rush line, every extra tap and every category switch costs time. There is no way today to see the whole menu and the running total at once without leaving the grid.

## What already exists (verified in code) — reused unchanged

| Capability | Where |
|---|---|
| Tap-routing: `handleItemTap` opens `ItemPickerSheet` when `needsPicker(item)` is true (size variants beyond a zone pick, modifier add-ons, upsells), otherwise direct-adds via `add(item)` | `OrderScreen.jsx:770-828` |
| Per-card qty display: a badge (top-right) for items that went through the picker, or an inline −/+ stepper for plain items already in the cart — **this already exists today**, not new | `OrderScreen.jsx:1910-2020` (`hasOptions`, `dec`) |
| `ItemPickerSheet` (variant + add-on picker — the only picker; there is no separate lightweight variant modal in this file, unlike `QsrPosPage.jsx`'s `variantModal`) | `client/src/pages/owner/spotmap/ItemPickerSheet.jsx`, used at `OrderScreen.jsx:2867-2874` |
| `SettleSheet` — split payment, manual offer/discount picker (XOR'd with price-override/combo auto-apply), customer capture, charges, settled-password gate | `OrderScreen.jsx:2841-2865` (props incl. `lineItems`, `offerId`, `customerName/Phone`), `payAndPunch` at `:1100-1109` |
| Price-override offers (auto price-drop on the item card) and auto-stacking combos (auto discount in cart total) | `OrderScreen.jsx:840-894` |
| "Pay & punch" as a single atomic call — `POST /orders/manual` with `paymentMethod` already settles the order, no separate settle step | `OrderScreen.jsx:1030-1065` |
| `settings.fastOrderMode: 'takeaway'` → `SpotMapPage` renders `FlashHome` (token board), swapping to `OrderScreen` when `ordering` is set (tap "+ New order") | `SpotMapPage.jsx:631-667` |
| `OrderScreen` props contract: `menu`, `favorites`, `categoryColors`, `presetCharges`, `discounts`, `offers`, `restaurant`, `fastKeys`, `initialCart`, `onPunched`, `onBack`, `onHold` — menu is fetched by `SpotMapPage`, not by `OrderScreen` itself | `OrderScreen.jsx:146-164` |
| Offline cart handoff (in-flight cart survives a drop to the offline hub) | `OrderScreen.jsx:215+`, `useCartHandoff` hook |
| "POS mode" radio (Settings → Fast POS) | `client/src/pages/owner/settings/sections/FastPosTogglesSection.jsx:14-19,86-` |

Nothing above changes. Super Flash POS only replaces what `SpotMapPage` swaps in for the `ordering` state, and only for stores that opt in.

## Core decision: a new browsing layout, not a new punch flow

The "speed" problem is entirely in *how staff find an item and see the cart* — not in payment, offers, or add-ons, all of which already work well and are already fully featured (split tender, discounts, customer capture). So Super Flash POS is scoped to exactly two new things:

1. **Full-menu, one-scroll grid** with sticky category headers (no tab-switching), replacing `OrderScreen`'s category-tab browsing.
2. **A persistent cart** — sidebar on desktop, a bottom bar showing item count + total on mobile — with no intermediate "View cart" tap. Tapping **Pay** opens the real `SettleSheet` directly, which already renders full line-item review.

Everything else — item selection tiers, offers, discounts, split payment, customer capture, charges, Skip KOT — is the existing component, reused as-is.

### Item cards: reused, not reinvented

`OrderScreen.jsx` already does what looked like a new "badge-on-tile" idea during design: a plain item already in the cart gets an inline −/+ stepper, and a picker-routed item gets a qty badge, both directly on the card (`OrderScreen.jsx:1910-2020`). Super Flash POS's grid reuses this exact behavior — same `hasOptions`/`needsPicker` logic, same card affordances — just laid out as one continuous scroll instead of behind category tabs.

### Offers — no new UI

- **Price-override** and **auto-combo** offers keep showing automatically on the item card / cart total exactly as today — no interaction, so nothing new to build.
- **Manually-selectable** offers (today's `view === 'offers'` deal-card rail in `OrderScreen.jsx`) are **not** reproduced on the grid screen. They remain reachable only inside `SettleSheet` at Pay time, via the existing fallback path (`OrderScreen.jsx:1100-1109`) that already lets `SettleSheet` pick an offer and takes precedence over the grid-screen selection. No offers rail, no badge, no hint on the grid.

### Checkout: pay-now only

Standard Flash POS offers "Pay now" vs "Continue order" (open tab). Super Flash POS is **pay-now only** — every punch settles immediately via `SettleSheet`. "Continue order" is deliberately out of scope; a store that needs running tabs stays on standard Flash POS.

## Entry point

New setting `settings.fastPos.punchScreen: 'standard' | 'super'` (default `'standard'`), independent of the existing `fastOrderMode` enum — it's a UI-paradigm choice, not an order-type choice, so it doesn't belong in the same field. Surfaced as a **third radio** in `FastPosTogglesSection.jsx`, shown only when `fastOrderMode === 'takeaway'` (i.e. Flash POS is already selected), so from the owner's chair it reads as one flat three-way choice: Fast POS (tables) / Flash POS (tokens) / Super Flash POS.

No feature flag — selecting the radio **is** the opt-in. The default (`'standard'`) means no store's behavior changes until an owner actively picks it, which satisfies "ships off by default" without a redundant hidden gate on top of an explicit setting choice.

## Client design

New component `SuperFlashHome.jsx` (or similar — final name at implementation time) mounted in `SpotMapPage.jsx`'s `fastOrderMode === 'takeaway'` branch (`SpotMapPage.jsx:631-658`), alongside `FlashHome`/`OrderScreen`, selected by `restaurant.settings.fastPos.punchScreen === 'super'`. It receives the same props `SpotMapPage` already passes to `OrderScreen` at that call site — `restaurantId`, `target`, `menu`, `favorites`, `categoryColors`, `fastKeys`, `presetCharges`, `offers`, `restaurant`, `initialCart`, `onPunched`, `onBack`, `onHold` (note: `discounts` is NOT passed at this call site today — `OrderScreen` only receives it in the dine-in branch, so manual discount entry inside `SettleSheet` on this screen has no discount presets either, same as standard Flash POS today) — and owns:

- The search box + full-menu grid (sticky per-category headers, one scroll) — same per-card qty badge/stepper as `OrderScreen.jsx:1910-2020`, same `needsPicker`/`hasOptions`/`add`/`dec` logic (`OrderScreen.jsx:770-828`), opening the real `ItemPickerSheet` for anything that needs one.
- The customer name/phone capture row (gated by `settings.fastPos.captureCustomer`, same as today) and the Skip KOT checkbox — both currently live inside `OrderScreen`'s footer; carried over here.
- The persistent cart (desktop sidebar / mobile bottom bar, replacing `showCartSheet`'s gated review step) and the **Pay** trigger, which opens the real `SettleSheet` with the same prop shape as `OrderScreen.jsx:2841-2865`.

Punching reuses `punchWithPayload`/`payAndPunch`'s `POST /orders/manual` shape from `OrderScreen.jsx:1030-1109` — same payload, same single atomic call. The offline cart-handoff behavior (`useCartHandoff`, `OrderScreen.jsx:215+`) carries over too, so an in-flight Super Flash POS cart survives a drop to the offline hub the same way a standard Flash POS cart does.

Internal/bogus (₹0) punch and split payment need no new work: both are `SettleSheet`/`OrderScreen` features already, reached the same way once Pay opens `SettleSheet`.

## Out of scope (v1)

- "Continue order" / open tabs (stays on standard Flash POS).
- Manually-selectable offers rail on the grid (stays inside `SettleSheet`).
- Table-service (Fast POS) or delivery flows — Super Flash POS only replaces the counter/token punch screen.
- Favorites/most-ordered curation — v1 shows the full menu; a favorites layer is a possible future iteration, not this one.

## Testing

Mirrors the existing coverage style for this surface (`OrderScreen.test.jsx`, `qsrPosCartHandoff.test.jsx`, `TokenTabSheet.test.jsx`): component tests for the badge-tap-to-increment behavior, the tiered item-tap routing (plain/variant/add-on), the persistent-cart-to-SettleSheet handoff, and a settings test confirming the third radio only appears under `fastOrderMode === 'takeaway'` and writes `settings.fastPos.punchScreen` without touching `fastOrderMode`.
