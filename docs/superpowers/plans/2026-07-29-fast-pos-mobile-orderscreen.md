# Fast POS Mobile Order Screen — Implementation Plan (Phase 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Apply **ui-ux-pro-max** premium tokens (below). Steps use checkbox (`- [ ]`).

**Goal:** Premium, touch-first mobile OrderScreen (menu → add-on sheet → cart sheet → AI-waiter → Punch), matching the spot-map language — **mobile only; desktop keeps its 3-pane keyboard-driven layout unchanged.**

**Architecture:** `OrderScreen.jsx` is already responsive: desktop = category rail (`hidden md:flex w-[200px]`, ~:995) + item grid + cart panel (`hidden md:flex w-[340px]`, ~:1481); mobile = narrow chips (`md:hidden`, ~:1132) + shared item grid + sticky cart bar (`md:hidden`, ~:1857) + cart sheet (`md:hidden fixed`, ~:1877). The shared **item grid/cards** (~:1313–1428) are premium-styled via **`max-md:`** so desktop is unaffected. Restyle only the `md:hidden` mobile branches + shared cards (max-md); the picker (`ItemPickerSheet.jsx`) restyle is scoped `max-sm:` (it's a bottom-sheet). Zero functional change — same handlers, adds, punch/hold, upsell (`getUpsellPairings`), picker logic.

**Tech Stack:** React + Tailwind. Tests: local `./node_modules/.bin/vitest`. Compile: esbuild. Live-verify on Sip & Kush (dev server; view/close, no punch on prod — Sip & Kush is the only store cleared for order actions, but avoid actually punching — just open/close).

## Global Constraints

- **Desktop (`md`+) unchanged.** Premium changes to shared elements use `max-md:`; mobile-only branches (`md:hidden`) can change freely. Desktop rail/grid/cart panel + keyboard shortcuts untouched.
- **Premium tokens (mobile):** warm canvas `#f6f6f4`, **white soft-shadow cards** (`shadow-[0_1px_2px_rgba(12,10,9,.05),0_12px_26px_-16px_rgba(12,10,9,.3)]`), `rounded-2xl`, tabular tight ₹ (`tabular-nums tracking-tight`), **blue accent (`#2563eb`) — no black**, spot-map filter-chip style for categories, blue gradient primary, ≥44px, SVG only, ≤200ms motion, safe-area aware.
- **Touch-first:** hide keyboard-only chrome on mobile — the **1–9 fast-key badges** on cards and the **"1–9 add / search / T / H / Enter" shortcut bar**.
- **Faithful:** search, customer capture, categories, add/stepper, variant/add-on picker, Add charge, AI-waiter upsell strip, Dine-in/Takeaway/Delivery, Hold/Punch/Bogus/Pay&punch — all exactly as today.
- No origin push / merge without explicit OK.

---

## File Structure

- Modify: `client/src/pages/owner/spotmap/OrderScreen.jsx` — mobile top bar, category chips, item cards (max-md), hide keyboard chrome (mobile), sticky cart bar, cart sheet, upsell strip (mobile).
- Modify: `client/src/pages/owner/spotmap/ItemPickerSheet.jsx` — premium add-on sheet (max-sm).

---

## Task 1: Mobile chrome — top bar, chips, hide keyboard bits, warm canvas

**Files:** `OrderScreen.jsx`

- [ ] **Step 1: Warm canvas** — the OrderScreen root uses `bg-slate-50`; give the mobile item-pane a warm canvas via `max-md:bg-[#f6f6f4]` (leave desktop slate).
- [ ] **Step 2: Collapse customer capture on mobile** — hide the `md:hidden` customer-name/mobile row (~:977) behind a **person-icon button** in the top bar (mobile): tapping toggles the fields (a small expandable panel). Person icon shows a filled-badge dot when name/phone set. Desktop header inputs (`hidden md:block`, ~:962) unchanged.
- [ ] **Step 3: Premium mobile category chips** — restyle the `md:hidden` chip row (~:1132) to spot-map chips: white pills `rounded-2xl` soft-shadow, active = `bg-[#eff4ff] text-[#1d4ed8] ring-[#bcd3ff]`, a small category-colour dot. Desktop rail unchanged.
- [ ] **Step 4: Hide keyboard chrome on mobile** — add `hidden md:flex` (or `max-md:hidden`) to the **shortcut hint bar** (~:1466) and `max-md:hidden` to the **fast-key keycap badge** on cards (~:1347). Keep both on desktop.
- [ ] **Step 5: esbuild + live verify** — mobile: warm canvas, premium chips, no shortcut bar, no fast-key badges, customer collapses to an icon; desktop identical.
- [ ] **Step 6: Commit** — `feat(pos): premium mobile OrderScreen chrome — chips, customer collapse, hide keyboard bits`.

---

## Task 2: Premium item cards (mobile, max-md)

**Files:** `OrderScreen.jsx` (item card ~:1327–1428)

- [ ] **Step 1: Card surface (max-md)** — white `max-md:rounded-2xl`, soft layered shadow (`max-md:shadow-[…]`), remove the border on mobile; keep desktop card exactly.
- [ ] **Step 2: Price + add row (max-md)** — show a clean bottom row: tabular ₹ left, and a blue **＋** button (un-added) / **− n +** stepper (in-cart, already built) right — mobile only. The whole card still opens the picker for items that need it. Tabular numerals on price.
- [ ] **Step 3: Photo** — mobile `aspect-[4/3]`, name `line-clamp-1`; grid scrolls, rows content-sized so nothing clips (`max-md` tweaks only).
- [ ] **Step 4: esbuild + live verify** — cards show photo → name → ₹ + add, no clipping; picker still opens on tap for option items; desktop cards unchanged.
- [ ] **Step 5: Commit** — `feat(pos): premium mobile item cards (max-md) — soft cards, blue add/stepper`.

---

## Task 3: Premium mobile cart bar + cart sheet (incl. AI-waiter strip)

**Files:** `OrderScreen.jsx` (sticky bar ~:1857, cart sheet ~:1877, upsell strip `upsell-strip-mobile` ~:1977)

- [ ] **Step 1: Floating blue cart bar** — restyle the `md:hidden` sticky bar to the premium blue gradient floating bar: count pill · tabular ₹ total · white "View cart" pill. Safe-area aware.
- [ ] **Step 2: Cart sheet container** — grab handle, `rounded-t-[28px]`, safe-area; premium item rows (− n +, + Note), tabular ₹.
- [ ] **Step 3: Add charge + AI-waiter upsell** — premium `+ Add charge` (blue-tint) and the **"Suggest to customer" sparkle strip** (amber card, thumbnail · +₹ · amber add) — this IS the AI waiter; keep `getUpsellPairings` behaviour and impression tracking.
- [ ] **Step 4: Footer** — Dine-in/Takeaway/Delivery toggle premium; big tabular Total; **Hold · gradient Punch · Bogus** (counter keeps Pay&punch / Punch-later per today).
- [ ] **Step 5: esbuild + live verify** — open View cart on mobile: items, add charge, AI-waiter suggestions, mode toggle, total, punch/hold intact; desktop cart panel unchanged.
- [ ] **Step 6: Commit** — `feat(pos): premium mobile cart bar + sheet + AI-waiter strip`.

---

## Task 4: Premium add-on / variant picker (ItemPickerSheet, max-sm)

**Files:** `ItemPickerSheet.jsx`

- [ ] **Step 1: Sheet container** — grab handle, `max-sm:rounded-t-[28px]`, safe-area; header = thumbnail + name + base price + close.
- [ ] **Step 2: Option rows** — variant (Size, Required badge) as radio rows; add-ons (Optional) as checkbox rows — premium white soft-shadow rows, selected = blue tint + blue ring; tabular +₹.
- [ ] **Step 3: In-picker "goes well with" upsell** — amber card (thumbnail · +₹ · add), keep existing upsellItems behaviour.
- [ ] **Step 4: Footer** — qty stepper + gradient **"Add · ₹X"** (tabular), safe-area; Required-unsatisfied disables Add exactly as today.
- [ ] **Step 5: esbuild + live verify** — tap an item with size/add-ons → premium picker; select → Add; desktop/`sm+` picker unchanged.
- [ ] **Step 6: Commit** — `feat(pos): premium mobile add-on/variant picker (max-sm)`.

---

## Final verification

- [ ] esbuild clean on both files; spotmap unit suite unchanged.
- [ ] **Desktop parity** at ≥768px: 3-pane keyboard layout (rail · grid · cart) + shortcuts + fast-keys all identical.
- [ ] Live mobile smoke on Sip & Kush: menu (premium cards, chips, no keyboard chrome, customer collapse) → add-on sheet → View cart (items, AI-waiter, add charge, mode, total) → Punch/Hold. Do not settle/punch real orders — open/close to inspect.
- [ ] superpowers:finishing-a-development-branch (branch `feat/mobile-first-admin-shell`, base `main`) — no origin push / merge without explicit OK.
