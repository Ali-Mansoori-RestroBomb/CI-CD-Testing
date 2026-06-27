# Fast POS — Left Category Rail Layout Design Spec

**Date:** 2026-06-27 · `[client]` Fast POS layout redesign. Moves the menu categories from the **top horizontal-scroll chip row** to a **fixed left vertical rail**, turning the spot-map order screen into a clean three-column layout: **Categories · Items · Cart**. Pure layout/UX change — no change to ordering, pricing, offers, the variant picker, or the cart logic. Approved via a visual-companion mockup.

**File:** `client/src/pages/owner/spotmap/OrderScreen.jsx` (the only file; the cart/picker/offers components are reused unchanged).

---

## Current vs proposed
**Today (top-to-bottom):** Spot header + search → customer name/mobile row → offers strip (horizontal) → category chips (horizontal scroll) → item grid (left) + cart (right).

**Proposed:** Spot header + search **+ compact customer name/mobile** → offers strip (slim, full-width) → **three columns: left category rail · item grid · cart**.

---

## 1. Left category rail (the core change)
- A fixed **~196px** left column, its own vertical scroll, on **md+ (tablet/desktop)** — the primary Fast POS form factor.
- **Pinned at top:** `★ Faves` (dark pill) + `All` (outline pill), side by side — always one tap away.
- **"Categories" label**, then one **row per category**: a small **colour square** (the category's colour, from `categoryColors`/the existing hash fallback) + the **category name** (truncate with ellipsis) + a right-aligned **item count**.
- **Active category:** light-blue background + a blue **inset left bar** + bold; its count turns blue.
- Tapping a row selects that category (same `setCat` behaviour as the chips today). Selection state, search-override, and the offers-category removal already in place are preserved.
- **Item counts** are computed per category from `menu` (count of items whose `category` matches); `Faves` = favorites count, `All` = total.

## 2. Compact customer capture in the header
- Move the `Customer name` + `Mobile number` inputs **up into the top bar** (right of the search), as two compact inputs, on md+ — reclaiming the full row they occupy today so more items show without scrolling.
- Gated exactly as today by `restaurant.settings.fastPos.captureCustomer` (hidden when off). Same state/handlers.

## 3. Offers strip — unchanged, stays slim on top
- The existing prominent offers row stays a **slim full-width strip directly under the top bar** (above the three columns). It is contextual/tappable (combos "Tap to build", eligible "Saves ₹X"), not a category, so it does not belong in the rail. No change to its content or behaviour.

## 4. Item grid
- The middle column holds the item grid; with the category row gone from the top it gains horizontal room → **4 columns on md+** (was 3), responsive down on narrower widths. Item cards, the offer-price strikethrough, veg dot, qty badge, and the variant/add-on picker trigger are all unchanged.

## 5. Cart — unchanged
- The right cart panel (`Order · Spot`, items, Add charge, Dine-in/Takeaway, Total, Hold/Punch, the SettleSheet) is untouched.

## 6. Responsive
- **md+ :** the three-column layout with the left rail (this spec's design).
- **< md (narrow / phone):** **fall back to today's layout** — the horizontal category scroll on top + the existing collapsed-cart sticky-footer + slide-up sheet. The left rail is a wide-screen enhancement; the narrow path is unchanged to avoid regressing the mobile POS.

---

## Reuse / constraints
- One file (`OrderScreen.jsx`); the category list, `setCat`, search, offers, picker, cart, and keyboard shortcuts (1–9 / `/` / Enter / Esc / F1) all keep working. NO emoji (inline SVG icons). Orange/slate design system, Tailwind. No server change. No new data — item counts derive from the existing `menu` prop.
- Accessibility: rail rows are buttons with `aria-pressed`/labels; touch targets ≥ 40px.

## Testing
- The rail renders one row per menu category with the right colour + count; Faves/All pinned; tapping a row sets the active category and filters the grid; the active row shows the selected state.
- On md+ the categories are NOT in a top horizontal row; on narrow (< md) they ARE (fallback). Customer inputs render in the header (md+) and are gated by `captureCustomer`.
- No-regression: search, offers strip + selection, the variant picker, qty +/- , Dine-in/Takeaway, Hold, Punch, keyboard shortcuts, and the cart total all behave exactly as before. `npm run build` clean.

## Open decisions (leans)
- **Offers placement:** slim top strip (lean — as mocked) vs folded into the rail as an "Offers (N)" entry. Lean: keep on top.
- **Rail width / counts:** 196px with colour-dot + count (lean — as mocked) vs minimal names-only. Lean: colour + count (faster scanning at a busy counter).
- **Narrow breakpoint:** reuse the existing `md` breakpoint the screen already uses for the cart collapse, so rail-on and cart-collapse flip together.
