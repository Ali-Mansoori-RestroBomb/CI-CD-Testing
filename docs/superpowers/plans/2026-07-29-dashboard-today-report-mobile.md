# Dashboard / Today's Report Mobile — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Apply **ui-ux-pro-max** premium tokens. Steps use checkbox (`- [ ]`).

**Goal:** Premium + fix number-overflow on the owner **Dashboard / Today's Report** on mobile — big ₹ tiles that never overflow, tabular numerals, soft premium cards, touch-friendly date picker — **mobile only; desktop/tablet (md+) byte-for-byte unchanged.** This is a polish + overflow-fix pass, NOT a restructure of the dashboard flow.

**Architecture:** The dashboard (`Dashboard.jsx`) is already a single-column `max-w-4xl` card stack — no horizontal-scroll problem. The mobile pain is (a) money tiles at `text-2xl` in 3-col / 2-col grids overflow on ~360px phones (`NetTodayCard`, `KpiStrip`), and (b) the report's cards use the old `shadow-card` look instead of the premium soft shadow + tabular numerals used across the rest of the mobile redesign. Fix by scoping premium tokens to `max-md:` on the tiles + breakdown cards, adding a responsive value size, and bumping the `ReportDatePicker` touch targets.

**Tech Stack:** React + Tailwind. Tests: local `./node_modules/.bin/vitest`. Compile: esbuild from `client/`. Live-verify on Sip & Kush dashboard (read-only).

## Global Constraints

- **Desktop (`md`+) unchanged.** Every change is `max-md:` (or a mobile-only element). Existing desktop grids, fonts, and the date-picker layout stay exactly as today.
- **Premium tokens (mobile):** white soft-shadow cards (`shadow-[0_1px_2px_rgba(12,10,9,.05),0_12px_26px_-16px_rgba(12,10,9,.3)]`), `rounded-2xl`, **tabular tight numerals** (`tabular-nums tracking-tight`), responsive value size so big ₹ fit (`max-md:text-[19px]`), ≥40px touch targets, SVG icons only.
- **Faithful:** same data, same date-picker behaviour (presets/day/range, `‹ ›` stepping, live poll), same plan-gating. No new metrics, no reordering.
- No origin push / merge without explicit OK.

---

## File Structure

- Modify: `client/src/components/owner/NetTodayCard.jsx` — Tile value overflow fix + premium (max-md).
- Modify: `client/src/components/owner/todayReport/KpiStrip.jsx` — Tile value overflow fix + premium (max-md).
- Modify: `client/src/pages/owner/Dashboard.jsx` — live-pipeline tiles premium + tabular (max-md).
- Modify: `client/src/components/owner/todayReport/ServiceSpeed.jsx` — Stat premium + tabular (max-md).
- Modify: `client/src/components/owner/todayReport/ChannelBreakdown.jsx` — card premium (max-md).
- Modify: `client/src/components/owner/todayReport/PaymentBreakdown.jsx` — card premium (max-md).
- Modify: `client/src/components/owner/todayReport/TopItemsList.jsx` — card premium (max-md).
- Modify: `client/src/components/owner/TodayReportCard.jsx` — header stack + breakdown grid gap (max-md).
- Modify: `client/src/components/owner/todayReport/ReportDatePicker.jsx` — ≥40px `‹ ▾ ›` targets (max-md).

---

## Task 1: Number tiles that never overflow (NetTodayCard, KpiStrip, pipeline)

**Files:** `NetTodayCard.jsx`, `KpiStrip.jsx`, `Dashboard.jsx`

- [ ] **Step 1: NetTodayCard Tile.** The value `<p className="mt-1 text-2xl font-bold ${valueClass}">` → add `tabular-nums tracking-tight max-md:text-[19px] break-words`. Tile surface `rounded-2xl border border-gray-100 bg-white p-4 shadow-card` → add `max-md:shadow-[0_1px_2px_rgba(12,10,9,0.05),0_12px_26px_-16px_rgba(12,10,9,0.3)] max-md:border-0`. The label `text-xs uppercase` → add `max-md:text-[10px]` so "Expenses today" fits one line on narrow tiles. Keep the `mb-6 grid grid-cols-3 gap-3` (3-up stays; the smaller font is what fixes overflow).
- [ ] **Step 2: KpiStrip Tile.** Same treatment: value `mt-1 text-2xl font-bold` → `+ tabular-nums tracking-tight max-md:text-[19px] break-words`; surface `rounded-2xl border ... p-4 shadow-card` → `+ max-md:shadow-[...] max-md:border-0` (keep the danger tone border on mobile — only add the shadow when default). Label `text-xs uppercase` → `+ max-md:text-[10px]`. Grid `grid-cols-2 ... gap-3` unchanged.
- [ ] **Step 3: Dashboard live-pipeline tiles.** The 3 pipeline tiles (`rounded-xl border border-amber-200 bg-amber-50 p-4 text-center` etc.) — the `text-3xl font-bold` counts → add `tabular-nums` (small ints, no size change needed). Add `max-md:rounded-2xl` for consistency. Keep the coloured tint borders (they're semantic status tiles).
- [ ] **Step 4: esbuild + live verify.** From `client/`, esbuild the three files. Mobile: NetToday/KPI ₹ values fit their tiles with no overflow/wrap (test a large value visually if data present); soft premium shadow; tabular alignment. Desktop: identical sizing/shadows.
- [ ] **Step 5: Commit** — `feat(dashboard): mobile number tiles never overflow — tabular tight, responsive value size, premium shadow`.

---

## Task 2: Premium report breakdown cards (Channel, Payment, ServiceSpeed, TopItems)

**Files:** `ChannelBreakdown.jsx`, `PaymentBreakdown.jsx`, `ServiceSpeed.jsx`, `TopItemsList.jsx`

- [ ] **Step 1: Card surfaces.** Each card wrapper `rounded-xl border border-gray-100 bg-white p-4 shadow-card` → add `max-md:rounded-2xl max-md:border-0 max-md:shadow-[0_1px_2px_rgba(12,10,9,0.05),0_12px_26px_-16px_rgba(12,10,9,0.3)]`. (Empty-state variants that use `bg-gray-50` keep their look — only premium the populated white cards.)
- [ ] **Step 2: Tabular numerals.** Ensure the ₹ / % / count spans use `tabular-nums` — Channel legend revenue span, Payment revenue span (already `tabular-nums`), TopItems qty/revenue (already `tabular-nums`), ServiceSpeed `Stat` values → add `tabular-nums` to the value `<p>`.
- [ ] **Step 3: ServiceSpeed Stat premium.** The inner `Stat` uses `rounded-lg border border-gray-100 bg-gray-50 p-3` (nested tiles) — leave the nested gray tiles as-is (they read fine); only the outer card gets the premium shadow from Step 1. Value `text-xl font-bold` → add `tabular-nums tracking-tight`.
- [ ] **Step 4: esbuild + live verify.** Mobile: the four report cards share the soft premium shadow; numbers tabular-aligned. Desktop unchanged.
- [ ] **Step 5: Commit** — `feat(dashboard): premium mobile report breakdown cards — soft shadow + tabular`.

---

## Task 3: Report header + touch-friendly date picker (mobile)

**Files:** `TodayReportCard.jsx`, `ReportDatePicker.jsx`

- [ ] **Step 1: Header stack.** `TodayReportCard` header `<header className="mb-3 flex flex-wrap items-center justify-between gap-2">` → keep; the right cluster `<div className="flex flex-wrap items-center gap-3">` → add `max-md:w-full max-md:justify-between` so on mobile the live-status + picker sit on their own row spread edge-to-edge under the title. Apply the same `max-md:w-full max-md:justify-between` to the loading/error header clusters for consistency (those only render the picker — wrap it so it right-aligns).
- [ ] **Step 2: Breakdown grid gap.** The populated grid `mt-4 grid gap-4 md:grid-cols-2` → add `max-md:gap-3` (tighter on phones). No structural change.
- [ ] **Step 3: Date-picker touch targets.** In `ReportDatePicker`, the `‹` / `›` step buttons (`px-2 py-1`) → add `max-md:min-h-[40px] max-md:min-w-[40px] max-md:px-3`; the label toggle button (`px-3 py-1`) → add `max-md:min-h-[40px]`. Keep desktop `py-1` compact. Popover `w-72 max-w-[calc(100vw-2rem)]` already mobile-safe — no change.
- [ ] **Step 4: esbuild + live verify.** Mobile: report header = title on row 1, live-dot + `‹ Today ▾ ›` spread on row 2 with ≥40px tap targets; popover opens within viewport. Desktop: header inline as today, compact picker unchanged.
- [ ] **Step 5: Commit** — `feat(dashboard): mobile report header stack + ≥40px date-picker targets`.

---

## Final verification

- [ ] esbuild clean on all touched files; `TodayReportCard.test.jsx` still green (`./node_modules/.bin/vitest run src/components/owner/__tests__/TodayReportCard.test.jsx`).
- [ ] **Desktop parity** at ≥768px: NetToday/KPI tiles, pipeline, report header, date picker, breakdown cards — all identical to before (same `text-2xl`, `shadow-card`, `py-1` picker).
- [ ] Live mobile smoke on Sip & Kush dashboard (read-only): NetToday/KPI ₹ fit their tiles, premium soft cards, tabular numbers, report header stacks cleanly, date picker taps are thumb-sized and the popover fits.
- [ ] superpowers:finishing-a-development-branch (branch `feat/mobile-first-admin-shell`, base `main`) — no origin push / merge without explicit OK.
