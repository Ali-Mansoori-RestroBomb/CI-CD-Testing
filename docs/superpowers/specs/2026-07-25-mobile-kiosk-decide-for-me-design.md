# Mobile-Kiosk "Decide for me" — Design Spec

**Date:** 2026-07-25
**Status:** Draft (approved in conversation)
**Depends on:** phone-kiosk mode (`KioskApp mode="phone"`), the kiosk menu (`MenuScreen`, `useKioskMenu`, `useKioskCart`), the mood engine (`getMoodSuggestions`), the repeat-customer lookup (`identifyCustomer`), and device customer identity (`orderStorage.loadCustomerForRestaurant`).

## Problem

The mobile-kiosk drops a customer straight onto the menu grid. Two "help me decide" paths
already exist elsewhere in the platform but aren't offered in the kiosk UI:

- **Mood** (`getMoodSuggestions`, Growth+): pick a mood or type a craving → the store's own
  dishes with a reason.
- **Your usual** (`repeatCustomer` feature): look a customer up by phone → their last order to
  re-add.

Sub-project ② of the mobile-kiosk roadmap: surface both as **top-of-menu chips**.

## Approved decisions

1. **Placement:** a slim chip row at the top of the kiosk `MenuScreen` — **✨ Suggest me** +
   **↺ Your usual**.
2. **Bifurcation:** **✨ Suggest me (mood) shows on BOTH wall-tablet and phone** (it's not
   personal — just "help me choose"), gated by the store's **mood** feature. **↺ Your usual is
   phone-kiosk ONLY** (needs device identity), gated by the **repeatCustomer** feature.
3. **Your usual identity:** **auto from device, else prompt** — read the saved phone from
   `localStorage`; if a last order exists, show the chip silently. No local identity → tapping
   the chip opens a quick phone prompt → look up.
4. **Mood flow:** **preset moods + "type a craving"** — the store's mood presets as chips PLUS a
   free-text box; either path → suggestions.
5. **Reuse existing endpoints** — no new Brain/repeat backend; only expose two feature flags +
   the mood-preset list to the kiosk config.

## What already exists (reused)

- `getMoodSuggestions(restaurantId, { mood, customMood })` (`customer-pwa/src/api.js`) → POST
  `/public/restaurants/:id/mood-suggestions` → `{ suggestions: [{ menuItemId, name, price, imageUrl, reason }] }`.
  Server: `public.controller.js getMoodSuggestions`, Growth+ (`hasPlanFeature('mood')`),
  `PRD_MOODS` + `MOOD_LABELS` from `server/src/services/moodPresets.service.js`.
- `identifyCustomer(restaurantId, { phone, name })` → POST `/public/restaurants/:id/customers/identify`
  → `{ brain: { last_order_items: [...] } }` (repeatCustomer-gated server-side).
- `orderStorage.loadCustomerForRestaurant(restaurantId)` / `saveCustomerForRestaurant` — device
  identity (`tableos_customer_<rid>`).
- Kiosk: `useKioskConfig` (config the phone-kiosk gate + `KioskApp` already read), `useKioskCart`
  (`add(item, { variantKey, variantLabel, addOns, qty })`), `KioskApp.menuItemsById` (id → full
  menu item), the existing `openItem`/quick-add flow, `ItemSheet`.

## Components

### 1. Kiosk config exposes the flags + mood presets (server)
`getKioskConfig` (`public.controller.js`) adds to **both** return branches:
```js
moodEnabled: hasPlanFeature(restaurant, 'mood'),
repeatCustomerEnabled: hasPlanFeature(restaurant, 'repeatCustomer'),
moodPresets: PRD_MOODS.map((m) => ({ mood: m, label: MOOD_LABELS[m] || m })),
```
(Import `PRD_MOODS`, `MOOD_LABELS` from `moodPresets.service.js`. `hasPlanFeature` already imported.)

### 2. Chip row (`MenuScreen`)
`MenuScreen` accepts new optional props: `showSuggestMe`, `showYourUsual`, `onSuggestMe`,
`onYourUsual`. When either is true, render a slim chip row above the grid:
- **✨ Suggest me** → `onSuggestMe()` (visible when `showSuggestMe`).
- **↺ Your usual** → `onYourUsual()` (visible when `showYourUsual`).
Icons inline SVG. No chips shown → row omitted (no layout shift). `KioskApp` owns the flows.

### 3. Mood flow — `MoodSheet` + `KioskApp`
- `MoodSheet({ presets, suggestions, loading, onPick(mood), onCraving(text), onAddItem(id), onClose })`
  (`customer-pwa/src/kiosk/screens/MoodSheet.jsx`, new): top-anchored 80vh sheet (matches
  `ItemSheet`); renders preset chips (`presets[].label`) + a craving text box; on pick/submit
  calls `onPick`/`onCraving`; shows `suggestions` (name · ₹price · *reason* · image) each tappable
  → `onAddItem(id)`; a loading state while fetching.
- `KioskApp`: `onSuggestMe` opens the sheet; `onPick`/`onCraving` call
  `getMoodSuggestions(restaurantId, { mood } | { customMood })` → store in state; `onAddItem(id)`
  resolves `menuItemsById[id]` → if it has variants/modifiers open `ItemSheet` (existing
  `setOpenItem`), else `cart.add(item, { qty: 1 })`; close sheet after add or keep open for
  multiple (keep open; a cart pill shows progress).

### 4. Your usual flow — `KioskApp` (phone only)
- On the menu stage (phone mode), read `loadCustomerForRestaurant(restaurantId)`. If it has a
  phone, call `identifyCustomer(restaurantId, { phone, name })`; if `brain.last_order_items` is
  non-empty, set `usual` state → `showYourUsual = true`.
- `onYourUsual`: if `usual` present → open a small **UsualSheet** listing the last-order items +
  **"Add all"** (adds each available item via `cart.add`; skips unavailable). If no `usual`
  (no device phone) → open a **phone prompt** (reuse `DetailsScreen`-style numeric input or a
  minimal inline field) → on submit, `identifyCustomer` → show the sheet (and
  `saveCustomerForRestaurant` so it's remembered next time).
- Reorder items map by menu-item id via `menuItemsById`; unavailable items are omitted with a
  small "some items unavailable" note.

## Data flow

```
Phone-kiosk menu stage
  config.moodEnabled ......... show ✨ Suggest me  (also on wall tablet)
  loadCustomerForRestaurant → identifyCustomer → last_order_items? → show ↺ Your usual (phone only)

✨ Suggest me → MoodSheet
  pick preset  → getMoodSuggestions({mood})       ┐
  type craving → getMoodSuggestions({customMood}) ┴→ suggestions → tap → cart.add / ItemSheet

↺ Your usual → UsualSheet (last_order_items) → Add all → cart.add each available
  (no device phone → prompt phone → identifyCustomer → UsualSheet)
```

## Error handling

- Mood fetch fails / empty → sheet shows "Couldn't get suggestions — browse the menu"; never blank.
- `identifyCustomer` fails / no last order → the "Your usual" chip simply doesn't show (or the
  prompt reports "No past orders found"). Never blocks ordering.
- Reorder item no longer on the menu / unavailable → skip it, note "some items unavailable".
- Mood feature off → no ✨ chip. Repeat feature off → no ↺ chip. (Server flags drive this.)
- All fetches fail-soft; the plain menu always works underneath.

## Testing

- **Server (vitest + supertest):** `getKioskConfig` exposes `moodEnabled`, `repeatCustomerEnabled`,
  and `moodPresets` (array of `{mood,label}`) in both branches; flags reflect `hasPlanFeature`.
- **Customer-pwa (vitest, node 22):**
  - `MoodSheet` renders the preset chips + craving box; picking a preset calls `onPick(mood)`;
    typing + submit calls `onCraving(text)`; suggestions render with reason and call `onAddItem(id)`.
  - `MenuScreen` renders the chip row only when `showSuggestMe`/`showYourUsual`; omitted otherwise.
  - Pure helper `resolveUsual(identifyResult)` → `last_order_items | null` (null when empty/missing).
  - `KioskApp` contract: chip-visibility derives from `config.moodEnabled` / a recognized usual
    (verified via the pure helpers + parse-check; KioskApp itself is hook-heavy).

## Out of scope (future)

- "Suggest me" on the **standard PWA** counter flow (it already has its own returning-customer
  view; this sub-project targets the kiosk-style UI).
- Loyalty points display / WhatsApp opt-in (sub-project ④).
- Upsell in cart (sub-project ③).
- Editing a reordered item before adding (Add-all only for v1; per-item add is a later polish).
- Persisting/curating custom store mood presets (uses the platform `PRD_MOODS` set).
