# QSR "The Stage" UX Redesign

**Date:** 2026-03-29
**Status:** Approved
**Scope:** `customer-pwa` — counter/QSR ordering flow

## Problem

The current QSR flow stacks too many navigation layers on screen: water nudge banner, guided decision tree, "Full menu" escape button, bottom tab bar (Menu/Orders/Cart/More), category emoji grid, and category pill tabs. The result feels broken and cluttered. There's no cohesive design language — it's dine-in components shoehorned into a counter context.

## Design Philosophy

**"The Stage"** — one screen, zero modes. Discovery (craving cards) and browsing (item list) are states of the same screen, not separate pages or modes. No bottom tab bar. No guided tree as a separate experience. Everything the customer needs lives on a single, continuous surface.

Design principles:
- **Speed over exploration** — QSR customers are standing at a counter
- **One mental model** — no mode switches, no "where am I?" moments
- **Physical transitions** — things move because they have somewhere to go
- **Scales from 5 to 500 items** — works for chai stalls and multi-cuisine QSR alike

## Screen States

The QSR screen has 3 states managed by a single component (`QsrStage`), not by route changes:

### State 1: Landing (Craving Selection)

```
┌─────────────────────────────┐
│  Restaurant Name    🔔 [1]  │  ← Slim top bar (32px)
├─────────────────────────────┤
│  🔍 Search or ask AI...     │  ← Search bar (44px, tap to expand)
├─────────────────────────────┤
│                             │
│   ┌───────┐ ┌───────┐      │
│   │ Quick │ │ Full  │      │
│   │ Bite  │ │ Meal  │      │  ← Craving cards (2-col grid)
│   └───────┘ └───────┘      │
│   ┌───────┐ ┌───────┐      │
│   │ Just  │ │ Combo │      │
│   │Drinks │ │ Deals │      │
│   └───────┘ └───────┘      │
│                             │
│        [ Full Menu ]        │  ← Text button escape hatch
│                             │
│    ┌─────────────────┐      │
│    │ 2 items · ₹440 →│     │  ← Cart pill (only if cart > 0)
│    └─────────────────┘      │
└─────────────────────────────┘
```

### State 2: Craving Items (after tapping a card)

Cards fade out, filtered items fade in. Top bar shows back arrow + craving label.

```
┌─────────────────────────────┐
│  ← Quick Bite       🔔 [1] │
├─────────────────────────────┤
│  🔍 Search or ask AI...     │
├─────────────────────────────┤
│                             │
│  ┌──────┬──────────────┐   │
│  │ IMG  │ 🟢 Veg Sandw │   │
│  │ 64px │ ₹120   [ADD] │   │  ← Compact horizontal cards
│  └──────┴──────────────┘   │
│  ┌──────┬──────────────┐   │
│  │ IMG  │ 🟢 Samosa    │   │
│  │ 64px │ ₹60    [ADD] │   │
│  └──────┴──────────────┘   │
│                             │
│    ┌─────────────────┐      │
│    │ 2 items · ₹440 →│     │
│    └─────────────────┘      │
└─────────────────────────────┘
```

### State 3: Full Menu (after tapping "Full Menu")

Cards fade out, category rail + full item list fades in. Reuses existing `MenuTab` internals (category sorting, item grouping, intersection observer for active category) but renders inside `QsrStage` — no `MenuHeader`/`MenuHeaderCompact`, the QsrStage top bar ("← Menu" + bell) stays. The sticky category rail (`MenuCategoryTabs`) renders below the search bar.

```
┌─────────────────────────────┐
│  ← Menu             🔔 [1] │
├─────────────────────────────┤
│ Starters │ Mains │ Drinks… │  ← Sticky category rail
├─────────────────────────────┤
│                             │
│  All items grouped by       │
│  category, vertical scroll  │
│                             │
│    ┌─────────────────┐      │
│    │ 2 items · ₹440 →│     │
│    └─────────────────┘      │
└─────────────────────────────┘
```

## The Spotlight — Craving Cards

### Data source

1. **If ordering-flow tree exists** (`/public/restaurants/:id/ordering-flow` returns `enabled: true`): root-level nodes become craving cards. Their labels, icons, and child items are used directly.
2. **If no tree configured**: auto-generate cards from menu data:

| Card | Source |
|------|--------|
| Quick Bite | Items with `courseOrder: 1` (starters/snacks) |
| Full Meal | Items with `courseOrder: 2-4` (mains, rice, bread) |
| Just Drinks | Items with `courseOrder: 5` (beverages) |
| Combo Deals | Combo templates (hidden if none exist) |

### Card visual

- **Layout:** 2-column grid, each card ~48% width, ~120px tall
- **Content:** Large emoji or custom icon, bold label, subtle item count
- **Style:** Soft gradient/tint background per card (warm orange for meals, cool blue for drinks, green for healthy). Soft shadow + 1px border for depth.
- **Max 6 cards** (3 rows of 2). Extra categories live in Full Menu only.
- **Tap feedback:** Scale 0.95 (60ms), then crossfade transition.

### Returning customer — "Your Usual" card

If `usualHistory` exists, a **full-width card renders above the craving grid**:

```
┌─────────────────────────────┐
│  👋 Welcome back, Raj       │
│  Chicken Roll + Coke        │
│  ₹200                       │
│  [ Reorder ]    [ Change ]  │
└─────────────────────────────┘
```

- "Reorder" = one-tap add all items to cart (uses existing `handleOrderUsual`)
- "Change" = dismisses the card, shows normal craving grid
- No usual history → card not rendered

### Small menu edge case

If restaurant has < 10 items: skip craving cards, go straight to item list with a back-less top bar. Discovery adds no value with 8 items.

## QSR Item Card (`QsrItemCard`)

Compact horizontal layout optimized for speed:

```
┌──────┬──────────────────────┐
│      │ 🟢 Veg Sandwich      │
│ IMG  │ Grilled veggies, ch… │
│ 64px │                      │
│      │ ₹120   ★4.2   [ADD] │
└──────┴──────────────────────┘
```

- **Image:** 64x64px rounded square, left-aligned. No image → veg/non-veg dot as visual anchor.
- **Veg/Non-veg:** Small green/red dot before name (not a separate badge).
- **Name:** Single line, bold, truncate with ellipsis.
- **Description:** Single line, gray, truncate. Only if exists.
- **Price:** Left-aligned, bold. Variants show "from ₹120", tap opens detail sheet.
- **Rating:** Compact "★4.2" only if `avgRating` exists. No background pill.
- **ADD button:** Right-aligned, primary-600 outline pill. Tap → becomes `– 1 +` stepper inline. Stepper same width as ADD — no layout shift.
- **Bestseller:** Small "🔥" before name, no banner/ribbon.
- **Unavailable:** Grayed out, "ADD" → "Unavailable" muted text, pushed to bottom.
- **Detail:** Tapping card body (not ADD/stepper) opens existing `ItemDetailSheet`.

## Cart Pill (`CartPill`)

Floating bottom-center, 16px above safe area. Only visible when `cart.length > 0`.

```
        ┌───────────────────────┐
        │  🛒 2 items · ₹440  →│
        └───────────────────────┘
```

- **Style:** Rounded-full, `bg-primary-600`, white text, `shadow-lg`
- **Entry animation:** Slides up from below on first item add (300ms, spring ease)
- **Update animation:** Bumps scale 1.05 → 1.0 (200ms) on each add. Item count does a number roll.
- **Tap:** Opens `CartSheet` (slide-up bottom sheet, ~85% screen height)
- **Cart sheet:** Wraps existing `CartPage` logic. Drag handle at top, swipe down to dismiss. Place order happens inside the sheet.

## Order Status (`OrderStatusPanel`)

The 🔔 bell icon in the top bar gets a badge after an order is placed. Tapping opens a **slide-down panel**:

- Token number (large)
- Status progress: Received → Preparing → Ready
- Estimated time
- Items summary
- Real-time updates via existing `orderSocket` subscriptions

Replaces the separate `OrdersPage` route for QSR. Customer can keep browsing/adding while their order is being prepared.

## Water Nudge

Instead of a top banner (`WaterNudgeBanner`), integrate as a subtle pill below the craving grid on the landing state: "💧 Add water?" with Cold / Room temp options. Same logic, different placement.

## Transitions & Micro-interactions

Every state change is a crossfade — not a slide. Slides imply page hierarchy; these are states of the same screen.

### Landing → Craving items
1. Tapped card scales to 0.95 (60ms)
2. All cards fade out (150ms, ease-out)
3. Top bar crossfades: restaurant name → "← [Craving Label]" (150ms)
4. Item list fades in from below (200ms, ease-out, 8px translate-y)
5. Total perceived: ~250ms

Back arrow reverses the transition.

### Landing → Full Menu
Same pattern. Cards fade out, category rail + items fade in. Top bar → "← Menu".

### First item added
1. ADD → stepper morph (150ms)
2. Cart pill slides up (300ms, spring)
3. Haptic feedback if supported

### Cart pill → Cart sheet
1. Pill expands upward into sheet (300ms, spring) — pill becomes the sheet header
2. Background dims 50%
3. Swipe down dismisses back to pill

### Place order → Token view
1. Brief loading spinner on button
2. Sheet slides down
3. Full screen crossfades to token/status
4. Token number scales 0.8 → 1.0 (300ms)
5. 🔔 bell gets badge (pop animation)

### Back to menu after ordering
Tap "Order more" → crossfades back to landing. Token accessible via 🔔 bell.

### What we're NOT doing
- No parallax or scroll-linked animations (jank on low-end phones)
- No skeleton loading for items (data already fetched)
- No confetti on order placed (QSR customers are in a hurry)
- No page transitions via React Router for state changes

## Codebase Plan

### Reuse as-is
- `ItemDetailSheet.jsx` — modifier/variant selection
- `TokenScreen.jsx` — order status (rendered inside a sheet/panel instead of a page)
- `orderSocket.js` — real-time updates
- `api.js` — all API calls unchanged
- `orderStorage.js` — localStorage for usual/session/cart
- `ComboBuilder.jsx` — triggered from "Combo Deals" craving card
- `SmartBar.jsx` — rendered when search bar tapped

### Reuse with modifications
- `CustomerSessionLayout.jsx` — for QSR counter routes: stop rendering `BottomNav` and guided tree conditional. Render `QsrStage` as the `<Outlet />`.
- `CartPage.jsx` — extract cart logic into `CartSheet` (same internals, bottom sheet wrapper).
- `MenuTab.jsx` — rendered inline (not routed) when "Full Menu" tapped, with a back handler.
- `GuidedFlowView` data — `/ordering-flow` API powers craving cards. Tree UI not rendered.
- `WaterNudgeBanner` — repositioned as a pill inside craving grid landing.

### Build new

| Component | Purpose |
|-----------|---------|
| `QsrStage.jsx` | Main QSR screen. State machine: `landing` / `craving-items` / `full-menu` |
| `CravingGrid.jsx` | 2-column card grid. Reads ordering-flow tree or auto-generates from menu categories |
| `CravingItemList.jsx` | Filtered item list after tapping a card. Compact horizontal layout. |
| `QsrItemCard.jsx` | Compact image-left card with inline stepper |
| `CartPill.jsx` | Floating pill: item count + total, opens CartSheet |
| `CartSheet.jsx` | Slide-up bottom sheet wrapping existing cart logic |
| `OrderStatusPanel.jsx` | Slide-down panel from bell icon: token + status |
| `UsualCard.jsx` | Full-width returning-customer card with reorder |

### Remove for QSR counter routes (components stay in codebase for dine-in)
- `BottomNav` rendering
- `CategoryIconGrid` rendering
- `MenuCategoryTabs` at top level (only inside Full Menu state)
- `GuidedFlowView` rendering
- `counterQsrPhase` state
- `WaterNudgeBanner` at layout level
- `UpsellPrompt` modal (replaced by contextual suggestions in `CravingItemList`)

### Route changes
None. `/r/:restaurantId/counter/:tableToken/menu` still loads. `SessionRoutesCounter` renders `QsrStage` instead of `MenuTab` as default. `/cart` and `/orders` routes remain for deep-link compatibility but are unused in the primary flow — cart is a sheet, orders is a panel.
