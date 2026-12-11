# Fast POS Redesign — Left Rail · Offers-on-Top · Counter Upsell

**Date:** 2026-06-27 · `[client]` Fast POS (spot-map `OrderScreen`) redesign. Three approved changes (visual-companion mockups):
1. **Categories move to a fixed left vertical rail** (from the top horizontal-scroll chips) → a clean three-column layout: **Rail · Items · Cart**.
2. **Offers become the top entry of the rail** (above Faves/All/categories); selecting it fills the middle with **deal cards**. The old slim top offers strip is removed.
3. **Counter upsell surfaces in the order panel** — "suggest to customer" lives just above the total, driven by the existing upsell engine.

**File:** `client/src/pages/owner/spotmap/OrderScreen.jsx` (the cart, variant picker, SettleSheet, and offer eligibility are reused). The upsell uses the existing `getUpsellPairings` endpoint — **no server change**.

---

## Current vs proposed
**Today:** Spot header + search → customer name/mobile row → offers strip (horizontal) → category chips (horizontal scroll) → item grid + cart.

**Proposed:** Spot header + search **+ compact customer name/mobile** → **three columns: left rail (Offers + categories) · work area (items OR deal cards) · cart (with upsell)**.

---

## 1. Left rail
- A fixed **~196–200px** left column, its own vertical scroll, on **md+ (tablet/desktop)** — the primary Fast POS form factor.
- **Order, top to bottom:** **Offers** (§2) → divider → `★ Faves` + `All` (pinned pill pair, Faves dark) → **"Categories"** label → one **row per category**.
- **Category row:** a small **colour square** (`categoryColors`/the existing hash fallback) + the **name** (ellipsis-truncated) + a right-aligned **item count**.
- **Active row:** light-blue background + a blue **inset left bar** + bold; its count turns blue.
- Tapping a category selects it (same `setCat`/filter behaviour as today's chips). **Item counts** derive from the existing `menu` prop (count per `category`; `Faves` = favorites, `All` = total).

## 2. Offers — pinned at the top of the rail
- The **first entry** of the rail is an orange **"🏷 Offers"** button with a **count badge** (number of live offers). Replaces today's horizontal offers strip.
- Selecting it makes the **work area show deal cards** instead of the item grid. Each card: the offer **label**, the **included items** as chips, the **price + saving** (e.g. ₹149 · save ₹46), and a one-tap **+ Add** — combos add their items and select the offer (reuse the existing combo/`evaluateOffers` + selection logic). The 4-Pizza build-your-combo card shows **Build →** (opens the pizza picker).
- **Single-item price-drop offers** (price_override, e.g. "₹49") are **not** cards here — they already render as the dropped price on the item card in each category (strikethrough + "offer"), so no duplication.
- It's a "view" toggle like a category: selecting Offers shows deals; selecting a category shows items; search still overrides to results.

## 3. Compact customer capture in the header
- Move `Customer name` + `Mobile number` **up into the top bar** (right of search) as two compact inputs on md+, reclaiming the row. Gated by `restaurant.settings.fastPos.captureCustomer` exactly as today.

## 4. Item grid
- The middle column's item grid gains room → **4 columns on md+** (was 3), responsive down. Item cards (offer-price strikethrough, veg dot, qty badge, variant/add-on picker trigger) unchanged.

## 5. Cart + counter upsell
- The right cart panel (`Order · Spot`, line items, Add charge, Dine-in/Takeaway, Total, Hold/Punch, SettleSheet) is unchanged **except** for a new upsell strip.
- **Counter upsell strip** — a slim **"Suggest to customer"** block sitting **just above the Dine-in/Takeaway + total**, inside the order panel:
  - **Up to 2** suggestions, each: a thumb + item name + **`+ ₹price`** + a tiny "why" (attach-rate `% add this` or "goes well") + a **`+`** that adds it to the order.
  - Driven by the existing **upsell pairings engine** (`GET /restaurants/:rid/upsell/pairings`) seeded with the current cart, respecting the owner's **Upsell config** (best-sellers / push-these / by-category). Gated by the `upsell` plan feature.
  - **Keeps refreshing** as the order grows (re-query/recompute when cart items change); suggestions already in the cart are excluded. Hidden when there's nothing to suggest or the cart is empty.
  - Logs impressions + adds via the existing `POST /upsell/track` for attach-rate analytics. No emoji (inline SVG).

## 6. Responsive
- **md+ :** the three-column layout (rail with Offers+categories · work area · cart-with-upsell).
- **< md (narrow/phone):** **fall back to today's layout** — horizontal categories + offers on top + collapsed-cart sticky-footer/slide-up sheet — to avoid regressing the mobile POS. The upsell strip still renders in the cart sheet. The rail is a wide-screen enhancement.

---

## Reuse / constraints
- One client file (`OrderScreen.jsx`) + a small upsell API helper. Reuses: `setCat`/category filter, search, `evaluateOffers` + the combo/offer selection + the variant picker + the cart + keyboard shortcuts (1–9 / `/` / Enter / Esc / F1) + SettleSheet. The upsell reuses the **existing** `getUpsellPairings` + `trackUpsell` endpoints — **no server change**.
- Orange/slate design system, Tailwind, NO emoji (inline SVG). Accessibility: rail rows + upsell rows are buttons with labels; touch targets ≥ 40px.

## Testing
- **Rail:** renders one row per category (colour + count); Offers is the top entry with a live-offer badge; Faves/All pinned; tapping a category filters items; tapping Offers shows deal cards; active states correct.
- **Offers view:** deal cards show items + saving + price; **+ Add** adds a combo (selects the offer); the old top strip is gone; single-item price-drops still show on item cards (not duplicated).
- **Upsell:** with items in the cart, up to 2 suggestions render above the total from the pairings engine; tapping **+** adds the item; suggestions refresh as the cart changes and exclude items already added; hidden when empty / no suggestions / plan feature off; tracks via `upsell/track`.
- **Responsive:** md+ shows the rail + offers-on-top; < md falls back to the horizontal layout. Customer inputs in the header (md+), gated by `captureCustomer`.
- **No-regression:** search, offer apply, variant picker, qty +/- , Dine-in/Takeaway, Hold, Punch, keyboard shortcuts, cart total all behave as before. `npm run build` clean.

## Build slices
1. **Left rail + compact customer + responsive fallback** — categories to the rail (colour + count, Faves/All pinned), header customer inputs, < md fallback, 4-up grid.
2. **Offers-on-top** — Offers as the rail's top entry + badge; the work area shows deal cards on select; remove the old top strip; reuse the combo/offer add logic.
3. **Counter upsell in the cart** — the "suggest to customer" strip (≤2, refreshing) wired to `getUpsellPairings` + `trackUpsell`, gated by the `upsell` feature.
4. **Verify** — the three slices + no-regression.

## Open decisions (leans)
- **Rail width:** ~196–200px (lean — as mocked).
- **Upsell "why" text:** show attach-rate `% add this` when available, else "goes well" (lean — as mocked).
- **Narrow breakpoint:** reuse the existing `md` breakpoint the screen already uses for the cart collapse, so rail-on and cart-collapse flip together.
