# Mobile-First Admin Redesign — Design

**Date:** 2026-07-28
**Status:** Approved (design), pending implementation plan
**Scope:** Owner/staff dashboard (`client/`). Customer PWA, kiosk, and fleet apps are out of scope.

## Problem

The owner/staff admin dashboard is desktop-first and feels "too hectic" on a phone. A code audit of the layout shell and the high-traffic pages found three root causes:

1. **Navigation overload.** On mobile the only navigation is a left hamburger drawer that renders the *entire* desktop sidebar — ~40 links across 7 accordion sections (`AppLayout.jsx:515-522`, `mobileSidebarContent`). There is no bottom tab bar and no persistent app bar; the notification bell and actions are buried inside the drawer, and the "Menu" trigger sits inside the content flow (`AppLayout.jsx:533-543`). Every navigation is: open drawer → scroll → hunt → tap.

2. **Data tables that don't adapt.** Data-heavy pages were built desktop-first and wrapped in `overflow-x-auto`, producing side-scrolling spreadsheets on a phone:
   - `OrdersPage.jsx` defaults to a 7-column table (`viewMode='table'`, lines 307, 855-875) — the most-used page.
   - `MasterRegisterPage.jsx:124-163` — a 15-column table.
   - `UnifiedInventoryPage.jsx:122-136` — a 12-tab horizontal-scroll strip, plus 7-column tables (`InventoryPage.jsx:474-526`).
   - `StaffPage.jsx:191-218` — a 5-column table wrapped in `overflow-hidden` (can't even scroll) with sub-24px action targets.
   - `ExpenseLedger.jsx:102-128` — 8-column table.
   - `AnalyticsPage.jsx` / `KpiRow.jsx:17` — `grid-cols-3` KPI tiles with no mobile base.

3. **Density and touch.** Pervasive micro-typography (`text-[9px]/[10px]/[11px]`) and sub-44px touch targets across Orders, the spot map, and OrderScreen; detail hidden behind hover-only `title=` tooltips that never fire on touch (`ChannelBreakdown.jsx:51,64`, `PaymentBreakdown.jsx:54`). Even technically-responsive screens feel cramped.

**Already good (leverage, don't rebuild):** the hardest surfaces — Fast POS (`QsrPosPage.jsx`), the spot-map OrderScreen, SettleSheet, and CashRegister/QuickAdd — already use mobile bottom-sheets and mobile cart drawers. **Settings** (`SettingsLayout.jsx`, `SettingsRail.jsx`) already implements the correct mobile list→detail pattern with 44px targets. These are the templates.

## Goals

- One-thumb navigation to the screens each role actually uses, on any phone.
- No page requires horizontal scrolling to read its primary data on a phone.
- A consistent density/touch floor so nothing feels cramped or mis-taps.
- **Desktop is unchanged** — every new pattern is `md:hidden` / mobile-only or degrades to today's desktop layout at `md` and up.
- Applies to **both** audiences (owner/manager reviewing, and floor staff operating).

## Non-goals

- No changes to the customer PWA, kiosk, or fleet apps.
- No owner-customizable tab ordering in v1 (future add).
- No native app / new build toolchain.
- No backend/API changes (this is a client-only redesign).

## Design

Four pillars. Pillar 1 (shell) is the foundation; pillars 2–3 are shared systems; pillar 4 is the rollout.

### Pillar 1 — Mobile app shell

Replace the "dump all links in a drawer" model with a **top app bar + bottom tab bar**, mobile-only (`md:hidden`). The desktop sidebar (`AppLayout` `aside` + `desktopSidebarContent`) is untouched.

**Top app bar (mobile, sticky):** brand mark + current page title + notification bell + Ask entry. The current page title is derived from the active route via the existing `ICON_MAP`/nav-label lookup. Removes the in-content "Menu" button (`AppLayout.jsx:533-543`).

**Bottom tab bar (mobile, fixed, safe-area aware):** up to 4 role-primary destinations + a **More** tab. Tabs are thumb-reachable, ≥44px, icon + short label, with an active indicator. The bar respects `env(safe-area-inset-bottom)`; page content gets bottom padding so nothing hides under it.

**More** opens the full navigation as a **bottom sheet** (reusing the existing grouped `sidebarGroups` data), so every destination stays reachable.

**Role → primary tabs** (segment- and plan-aware; "Fast POS" = `/qsr-pos`, falling back to `/take-order` only where the outlet lacks the `fastPos` feature; "Tables" respects the existing `hideForCafe`/`hideForQsr`/`hideForCounterToken` rules):

| Role | Tab 1 | Tab 2 | Tab 3 | Tab 4 | Tab 5 |
|---|---|---|---|---|---|
| owner / manager | Home (Dashboard) | Orders | Fast POS | Cash Register | More |
| supervisor | Fast POS | Orders | Kitchen | Tables / Spot map | More |
| cashier | Tables | Orders | Cash Register | Expenses | More |
| accountant | Reports | P&L | Expenses | GST | More |
| kitchen | *(single-screen role — no bottom bar; full-screen KDS)* | | | | |
| captain | *(single-screen role — no bottom bar; full-screen queue)* | | | | |

**Mechanism (one source of truth):** tag up to 4 links per role as `mobilePrimary` **in the existing nav config** (`NAV_GROUPS` in `OwnerLayout.jsx`). The bottom bar is derived from `buildSidebarGroups(restaurant, role)` filtered to `mobilePrimary` for the current role, so it automatically honors the same role/segment/plan/feature gating already applied to the sidebar. This avoids a second, drifting nav definition. Kitchen/captain resolve to zero primary tabs → no bottom bar (their pages already render full-screen).

**Rules-of-hooks note:** the mobile shell components must call all hooks before any conditional return (the supervisor-login crash, fixed in `OwnerLayout.jsx` on 2026-07-28, was exactly this class of bug — see commit `f5600f4c`).

### Pillar 2 — Responsive data pattern

Introduce one shared **`DataView`** component: renders a **table at `md` and up, stacked cards below `md`**. This is the single fix for every horizontal-scroll table.

**API sketch:**
```
<DataView
  rows={[...]}
  columns={[
    { key, header, cell(row), priority: 'primary' | 'secondary' | 'meta', mobileHidden?: bool, align? }
  ]}
  onRowClick?(row)          // opens detail; whole card is the touch target on mobile
  rowActions?(row)          // overflow actions → bottom sheet on mobile
  emptyState?
/>
```
- **Desktop (`md+`):** a normal table, same look as today.
- **Mobile (`<md`):** each row becomes a card — `primary` columns form the title line, `secondary` columns stack as label/value rows, `meta` renders small/muted, `mobileHidden` columns drop. `onRowClick` makes the whole card a ≥44px target; `rowActions` collapse into a bottom-sheet menu.

Where a page already has a natural detail view, use the **Settings list→detail pattern** instead of a card that only expands.

**Adopters (Phase 1):** Orders (defaults to card mode on mobile), Master Register, Inventory tables, Staff, Expense Ledger. **Analytics** KPI grid gets a mobile base (`grid-cols-2` at base, not `grid-cols-3`). **Inventory's 12-tab strip** becomes a scrollable segmented control with the active tab auto-scrolled into view (and/or a `select` on the narrowest screens).

### Pillar 3 — Density & touch system

Shared tokens/utilities + a lint-style audit, applied consistently rather than per-page guesswork:
- **Interactive text floor: 12px** — no `text-[9px]/[10px]/[11px]` on anything tappable or on primary data labels.
- **Touch targets ≥ 44px** — `min-h-[44px]` on interactive rows, nav items, and icon buttons; enlarge the 24px spot-tile delete and similar (`SpotGrid.jsx:153`).
- **Overflow actions → bottom sheet** — replace dense inline action rows and hover menus.
- **Hover → tap** — replace `title=`-only tooltips (channel/payment breakdowns) with tap-to-reveal.
- **Mobile page padding `px-4`** — replace `px-8`/`p-6` desktop gutters on mobile (`AppLayout.jsx:532`, `OrdersPage.jsx:578`).
- **Headers wrap** — `flex-wrap` + full-width search on mobile (`OrdersPage.jsx:580,593`).

### Pillar 4 — Phased rollout

- **Phase 0 — Foundation.** Mobile shell (`MobileAppBar`, `MobileBottomNav`, `MoreSheet`) wired into `AppLayout` under `md:hidden`; `mobilePrimary` tags added to nav config; `DataView` + a shared `MobileSheet` primitive + density tokens; `AppLayout` mobile padding fix. Desktop untouched.
- **Phase 1 — Blockers.** Orders (DataView, card default on mobile, header/padding), Inventory (tab strip → segmented/select, tables → DataView), Master Register (DataView / summary cards), Staff (DataView + remove `overflow-hidden` + touch), Expense Ledger (DataView), Analytics (KPI mobile grid).
- **Phase 2 — Operational polish.** SpotGrid (`grid-cols-2` base + ≥44px delete), QSR table picker (larger targets), density sweep on OrderScreen/Orders micro-typography, hover→tap conversions.
- **Phase 3 — Consistency sweep.** Remaining pages, centered modals → bottom sheets on mobile, final touch-target audit.

## New components / files (indicative)

- `client/src/components/mobile/MobileAppBar.jsx`
- `client/src/components/mobile/MobileBottomNav.jsx`
- `client/src/components/mobile/MoreSheet.jsx`
- `client/src/components/mobile/MobileSheet.jsx` (shared bottom-sheet primitive)
- `client/src/components/ui/DataView.jsx` (+ `DataCard` internals)
- Density tokens/util (Tailwind layer or a small `mobile.css` / shared classNames)
- Nav config change: `mobilePrimary` flags in `OwnerLayout.jsx` `NAV_GROUPS`; a `buildBottomTabs(restaurant, role)` helper alongside `buildSidebarGroups`.

## Testing

- **Bottom nav per role:** render matrix (owner/manager/supervisor/cashier/accountant/kitchen/captain) × segment (cafe/qsr/restro), asserting the correct primary tabs and that kitchen/captain get none. Reuses the `OwnerLayout.roleLanding.test.jsx` harness.
- **DataView:** renders a table at `md+` and cards below `md`; `primary`/`secondary`/`meta` map to the right slots; `rowActions` open a sheet; `onRowClick` fires.
- **Touch-target/density guard:** a test (or grep-based check) asserting no `text-[9px]/[10px]/[11px]` on interactive elements in changed files; ≥44px on nav/action controls.
- **No desktop regression:** existing page tests stay green; new patterns are gated `md:hidden` / `md:` breakpoints.

## Risks & edge cases

- **Bottom bar + existing mobile bottom-sheets** (Fast POS cart bar, SettleSheet, QuickAdd) must not overlap — pages that own the full bottom area on mobile (POS/kitchen operating screens) may hide the global bottom bar while active, or the bottom bar sits above them with correct z-index/padding. Resolve per-page in Phase 2.
- **Safe-area insets** (notch / home indicator) on the fixed bars.
- **Segment fallback** for the Fast POS tab (outlets without `fastPos` → Take-order); Tables tab hidden where the sidebar already hides it.
- **Single-screen roles** (kitchen/captain) intentionally get no bottom bar.
- **Rules-of-hooks** discipline in all new shell components (see Pillar 1 note).

## Open questions

None blocking. Owner-customizable tab order and converting every centered modal to a sheet are explicitly deferred (Phase 3 / future).
