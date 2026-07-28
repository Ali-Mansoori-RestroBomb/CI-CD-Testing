# Fast POS Mobile Premium Redesign — Design

**Date:** 2026-07-29
**Status:** Approved (design), pending implementation plan
**Scope:** The Fast POS spot-map flow on **mobile only** — `SpotMapPage`, `SpotGrid`, `RunningOrderSheet`, `SettleSheet`. **Desktop & tablet (`md` and up) stay byte-for-byte unchanged.**

## Problem

The Fast POS spot map is a wide, dense grid tuned for desktop (6 columns). On a phone (3 columns) it becomes a long, tall scroll dominated by ~29 identical "Free" tiles, each carrying an AC/Non-AC badge, "FREE" label and a delete-X. Running/bill work and the settle bill-break are functionally complete but visually cramped. The screen needs to be reimagined for a phone — simplest, less scroll, premium feel — **without changing any functionality or the desktop layout**.

## Approach (validated via companion mockups)

Reimagine the *existing web screen* for mobile: keep the exact tiles, colours, zones, filter chips, running sheet and settle sheet; only change **density, hierarchy and finish** for a phone. Reference mockups (local, `.superpowers/brainstorm/…`): `spotmap-web-reimagined`, `running-order-view`, `running-tap-flow`, `settle-faithful-full`, `premium-final`.

## Design

### Global — premium finish (mobile)

Applied via ui-ux-pro-max: warm off-white canvas (`#f6f6f4`), **pure-white cards with soft layered shadows** (no hard borders), **tabular tight-tracked numerals** for spot numbers and ₹ amounts, refined status accents, frosted sticky app bar, a gradient primary CTA, consistent 15–17px radii on an 8-pt rhythm, and calm 150–250ms press/scale motion. SVG icons only; ≥44px targets; `prefers-reduced-motion` respected.

Status palette (unchanged meaning, refined tone): Free `#16a34a`, Making `#d97706`, Ready `#2563eb`, Bill `#57534e`, overdue timer `#dc2626`.

### 1 — Spot map (`SpotMapPage` + `SpotGrid`, mobile branch)

- **Sticky filter chips** (existing `SPOT_FILTERS`): All / Free / Running / Bill, each with its status dot + count; stays pinned while the grid scrolls.
- **4-column uniform grid** (desktop keeps its 6-col responsive grid).
- **Free tile = simplest:** a big tabular number + a small green status dot + "Free". No AC/Non-AC per-tile badge (the zone header already says it) and **no per-tile delete-X** → one **"Edit"** affordance per zone header toggles delete mode. This halves each free tile's height, so 29 free spots stop dominating.
- **Active tile keeps everything:** number, status, ₹ total, red overdue timer, gradient tint — just compact.
- **AC / Non-AC zone headers** retained (refined divider). **Lucky-bill counter** retained (in the chip row, as already shipped).
- **Takeaway / Delivery trays** render above the grid exactly as today when present.
- Result: the floor is ~one screen + a short scroll (≈ half of today).

### 2 — Running order (`RunningOrderSheet`, mobile branch)

Tapping an active tile opens the running-order sheet as a **mobile bottom-sheet**, faithful to today: header "Spot N" + status pill + close; per-item rows with **−/＋/×**; **Total**; and the real actions **Add items · Bill · Transfer · Merge · Cancel order**. "Bill" opens the settle sheet.

### 3 — Settle (`SettleSheet`, mobile branch)

Faithful to the live web settle sheet, premium-laid-out as a bottom sheet:
- Top: **＋ Discount** and **＋ Add customer details**.
- **Bill break:** item lines → **Subtotal** → (**Discount** / **GST (CGST+SGST)** / **Round-off** lines appear when they apply) → **Total** (pre-discount price struck through when discounted).
- **Payment:** Cash / UPI / Card / **Split**. Split → allocation rows (method + amount) + **Add row** + live balance ("Balanced · ₹0 left" / "₹N left"). UPI → QR when a UPI ID is set. Discount → presets or custom **₹/%** + Apply.
- **Actions:** Print bill (no payment) · Settle · **Settle & print bill** (gradient primary) · Settle & e-bill.

## Non-goals

- No change to desktop/tablet (`md`+) rendering of any of these screens.
- No functional/behavioural change — every action, field and API call is exactly as today.
- No new fonts/libraries (system font stack; existing icon approach).

## Implementation approach

**Desktop preservation is paramount.** Each component keeps its current markup as the **`md`+ branch** (wrapped `hidden md:…` where needed, or already responsive), and gains a **new `md:hidden` mobile branch** with the premium markup. Shared data/handlers (`tapSpot`, `add`/`dec`, `SPOT_FILTERS`, settle/running props, `buildBottomTabs`, the `useUiStore` bottom-nav hide already shipped) are reused — only presentation forks. Where a component is already responsive (SettleSheet is a bottom sheet on mobile, centered on `sm+`), the mobile styles are scoped to below-`md` utilities so `md`+ is unaffected.

## Testing

- Extract any new pure logic (e.g. free-vs-active tile classification, if introduced) into unit-tested helpers.
- Verify **desktop unchanged**: existing spotmap tests stay green; visually confirm `md`+ renders identically (the mobile branch is `md:hidden`).
- Manual mobile verification on the dev server (Sip & Kush) across states: free/making/ready/bill tiles, filter chips, Edit mode, tap running → sheet → Bill → settle with discount/split.
- The pre-existing IndexedDB/happy-dom spotmap test failures are environmental, not gated on this work.

## Risks

- **Markup duplication** (mobile vs desktop branch) in large live components — mitigated by reusing all handlers/data and forking only JSX.
- **SettleSheet/RunningOrderSheet already responsive** — must scope premium mobile styles below `md` so the `sm+`/`md+` desktop modal is untouched.
- Live POS components (Sip & Kush and prod) — build behind `md:hidden`, verify desktop parity before merge; standing rule: no origin push / merge without explicit OK.
