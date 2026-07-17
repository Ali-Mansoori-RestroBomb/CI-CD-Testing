# Master Register — monthly drawer audit ledger

**Date:** 2026-07-17
**Status:** Approved design
**Owner ask:** "One master page similar to cash register reports, same format but monthly, easy to use — if anything is missing it can catch the theft of money."

## What it is

A monthly, owner/manager-facing audit ledger of the cash register: one row per
business day showing what was sold, what cash was expected vs physically
counted, the variance, and — critically — the days where the audit trail is
**absent** (drawer auto-closed uncounted, or never opened at all). Clicking a
day opens the existing Daily Report unchanged.

The page does not invent new numbers. Closed days render from the `ShiftReport`
snapshot written at day close (the audit record); the page's job is to line a
month of them up so shortages and blind spots are visible at a glance.

## Placement, access, gating

- New tab in the Reports hub: `Sales · GST · P&L · Day Close · Expenses · Master Register`, route `/reports/master`, page `client/src/pages/owner/MasterRegisterPage.jsx`.
- **Roles: owner and manager only.** Tab hidden for accountant/cashier in `ReportsLayout.jsx` (first conditional tab in that layout — it reads `useRestaurant()`/auth role). Server route uses `requireOwnerOrManager`.
- Plan gate: `requireActivePlan` + `requirePlanFeature('shiftReports')` (same as Day Close). Client shows the same upgrade alert pattern as `ShiftReportsPage` when the feature is absent.

## UI

### Header
- Month stepper `◀ July 2026 ▶`, defaulting to the current month (business-day aware via the restaurant timezone + `businessDayOffsetMinutes`). No custom ranges in v1 — months only.
- Totals strip (sums of the ledger rows): **Sales**, **Cash collected**, **Online collected** (upi+card+online), **Expenses**, **Personal use**, **Deposits**, **Month variance** (Σ daily variance; red when negative), and a **"N days not counted"** chip when any day lacks a real count.

### Ledger table — one row per business day, oldest first
Columns: `Date · Sales · Cash · Counted · Variance · Online · Expenses · Closed by`

Row status (drives icon + row tint):
- **✓ clean** — closed by a person, variance 0.
- **⚠ short / over** — variance ≠ 0; amount red (short) / amber (over).
- **⛔ not counted** — `ShiftReport.autoClosed === true`. The cron mirrored
  expected into actual, so variance is fake-zero: render Counted and Variance
  as "not counted", never as ✓ 0.
- **⛔ never opened** — no ShiftReport for that business day **and** orders
  exist in it (register bypassed). Sales cell filled from the orders
  aggregation; cash columns show "no register".
- **off day** — no report and no orders: gray dash row.
- Future days of the current month: omitted.

### Interactions
- Click any day with a ShiftReport → the existing `DailyReport` component
  (`client/src/pages/owner/cash-register/DailyReport.jsx`) with that `shiftId`,
  same as the Day Close tab. "Never opened" days are not clickable in v1.
- **Export CSV** button — client-side CSV of the ledger + totals (same
  `downloadCsv` util the Expenses tab uses).

## Server

New endpoint `GET /restaurants/:restaurantId/reports/master?month=YYYY-MM`
- Route file: `server/src/routes/masterRegister.routes.js`, mounted in `app.js`
  alongside the other report routers. Middleware: `requireOwnerOrManager`,
  `requireActivePlan`, `requirePlanFeature('shiftReports')`.
- Controller/service: `masterRegister.controller.js` (thin) +
  `masterRegister.service.js`.

### Computation
1. Resolve the month's `[from, to)` in the restaurant timezone with the
   business-day offset (`dateRangeInTZ` / same helpers the other reports use).
2. Fetch all `ShiftReport`s with `shiftDate` in range (one query). A day with
   multiple closes (rare re-open) shows one row per report, ordered by
   `closedAt`; day totals sum them.
3. One `Order` aggregation grouped by business day over the same window
   (excluding `cancelled`, `isPlaceholder`, `isDummy`, `internal.isInternal`)
   returning per-day order count + revenue. Used to (a) detect **never opened**
   days (orders exist, no report) and (b) fill their Sales figure.
4. Per-day expenses/personal-use/deposits come from the ShiftReport
   `paymentSummary.cash` fields (cash movements — matches what the drawer
   showed that day). Digital expense totals are NOT in the snapshot and are
   out of scope for v1 (noted below).
5. Response: `{ month, timezone, totals: {...}, days: [{ date, status:
   'clean'|'variance'|'not_counted'|'never_opened'|'off', shiftId?, sales,
   cashExpected, cashCounted, variance, online, expenses, personalUse,
   deposits, closedByName, autoClosed }] }`.

### Explicit non-goals in v1 (v2 candidates)
- Per-staff leak leaderboards (discounts by staff, bogus-punch counts) —
  needs per-day recompute over orders; belongs to a future "Leaks" section.
- Digital (UPI/card/bank) expense per-day column — not stored in the
  ShiftReport snapshot; would need per-day Expense queries.
- PDF export, custom date ranges, per-day drill-in for "never opened" days.
- Backfilling `windowFrom` semantics for very old shifts — consumers already
  fall back to `openedAt`.

## Theft signals this surfaces
1. **Cash short** on a specific, clickable day (variance red).
2. **Days nobody counted** (autoClosed) — a shortage can hide there; the page
   refuses to show them as clean.
3. **Register bypassed** — sales happened with no drawer session at all.
4. Expense-heavy days stand out in the ledger next to their sales.
5. Month-level variance total that a daily view can never show.

Known honesty limits (documented in-page footnote): expected cash is
bookkeeping — it is only as real as the recorded transactions; the physical
count at close is the ground truth, and "counted" values typed to match
expected are undetectable.

## Testing
- Service test (mongodb-memory-server, `MONGOMS_ARCH=arm64` on this Mac):
  month with a clean day, a variance day, an autoClosed day, a never-opened
  day (orders only), and an off day → statuses, totals, and fake-zero
  handling asserted.
- Client test for `MasterRegisterPage`: renders rows per status, totals strip,
  role-gated tab in `ReportsLayout` (owner/manager see it, accountant doesn't).

## Files touched
- client: `App.jsx` (route), `layouts/ReportsLayout.jsx` (role-aware tab),
  `pages/owner/MasterRegisterPage.jsx` (new), `api/reports.js` (fetch fn).
- server: `routes/masterRegister.routes.js` (new), `controllers/` +
  `services/masterRegister.*.js` (new), `app.js` (mount).
