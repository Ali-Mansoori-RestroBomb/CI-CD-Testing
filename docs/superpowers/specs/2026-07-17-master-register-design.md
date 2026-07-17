# Master Register — monthly drawer audit ledger

**Date:** 2026-07-17
**Status:** Approved design (v2 — detailed money-in/money-out revision)
**Owner ask:** "One master page similar to cash register reports, same format but monthly, easy to use — if anything is missing it can catch the theft of money. We need a detailed master register — everything in and out."

## What it is

A monthly, owner/manager-facing audit ledger of the register: one row per
business day showing **all money in** (cash / UPI / card / online sales,
deposits) and **all money out** (cash and digital expenses, personal use,
give-aways), what cash was expected vs physically counted, the variance — and
the days where the audit trail is **absent** (drawer auto-closed uncounted, or
never opened at all). It also runs the one check no daily view can:
**float continuity** between consecutive days. Clicking a day opens the
existing Daily Report unchanged.

Closed-day cash expectations render from the `ShiftReport` snapshot written at
day close (the audit record). Everything else (sales split, expenses split,
discounts, internal punches, cancelled) is recomputed from Orders/Expenses with
month-grouped aggregations, so the ledger is complete even where snapshots are
thin or missing.

## Placement, access, gating

- New tab in the Reports hub: `Sales · GST · P&L · Day Close · Expenses · Master Register`, route `/reports/master`, page `client/src/pages/owner/MasterRegisterPage.jsx`.
- **Roles: owner and manager only.** Tab hidden for accountant/cashier in `ReportsLayout.jsx` (layout becomes role-aware for this one tab). Server route uses `requireOwnerOrManager`.
- Plan gate: `requireActivePlan` + `requirePlanFeature('shiftReports')` (same as Day Close). Client shows the same upgrade-alert pattern as `ShiftReportsPage` when the feature is absent.

## UI

### Header
- Month stepper `◀ July 2026 ▶`, defaulting to the current month (business-day
  aware via restaurant timezone + `businessDayOffsetMinutes`). Months only in v1.
- **Month statement strip** in the daily-report idiom:
  - **MONEY IN:** Sales total (split Cash / UPI / Card / Online), Deposits in.
  - **MONEY OUT:** Expenses (split Cash / Digital), Personal use, Bank deposits out.
  - **GIVE-AWAYS (info):** Discounts, Internal punches (menu value), Cancelled amount.
  - **CASH AUDIT:** Σ expected, Σ counted, **Month variance** (red when
    negative), chips for "N days not counted", "N days register bypassed",
    "N float breaks".

### Ledger table — one row per business day, oldest first
Columns:
`Date · Sales · Cash · UPI · Card/Online · Counted · Variance · Exp (cash) · Exp (digital) · Personal · Discounts · Internal · Cancelled · Closed by`

(Desktop: full table with horizontal scroll if needed; mobile: condensed row —
Date, Sales, Variance, flags — expanding to the full detail.)

Row status (icon + row tint):
- **✓ clean** — closed by a person, variance 0, float continuous.
- **⚠ short / over** — variance ≠ 0; amount red (short) / amber (over).
- **⚠ float break** — this day's `openingFloat` ≠ previous day's counted cash
  minus that day's recorded bank-deposit/withdrawal after close. Shows the gap
  amount ("float −2,000 vs yesterday's count"). Cash disappearing *between*
  days is the classic hole every daily view misses.
- **⛔ not counted** — `ShiftReport.autoClosed === true`. The cron mirrored
  expected into actual, so variance is fake-zero: Counted and Variance render
  as "not counted", never as ✓ 0.
- **⛔ never opened** — no ShiftReport for that business day **and** orders
  exist in it (register bypassed). Sales columns filled from the orders
  aggregation; cash-audit cells show "no register".
- **off day** — no report and no orders: gray dash row.
- Future days of the current month: omitted.

### Below the ledger — monthly leak panels (the "who" layer)
Compact three-column section, computed for the whole month:
- **Discounts by staff/bill:** total discount given per settling staff member
  (falls back to bill-level list when staff attribution is absent), sorted desc.
- **Internal punches by staff and by reason** (menu value + count) — reuses the
  same shape `getDailyReport` builds per day, aggregated for the month.
- **Credit / unpaid POs:** purchase orders received on credit in the month with
  supplier + amount (money owed that never touched the drawer), plus total.

### Interactions
- Click any day with a ShiftReport → the existing `DailyReport` component
  (`client/src/pages/owner/cash-register/DailyReport.jsx`) with that `shiftId`.
  "Never opened" days are not clickable in v1.
- **Export CSV** — client-side CSV of ledger + month statement + leak panels
  (same `downloadCsv` util the Expenses tab uses).

## Server

New endpoint `GET /restaurants/:restaurantId/reports/master?month=YYYY-MM`
- Route file: `server/src/routes/masterRegister.routes.js`, mounted in `app.js`
  alongside the other report routers. Middleware: `requireOwnerOrManager`,
  `requireActivePlan`, `requirePlanFeature('shiftReports')`.
- Controller/service: `masterRegister.controller.js` (thin) +
  `masterRegister.service.js`.

### Computation — a fixed set of month-wide aggregations (no per-day queries)
1. Resolve the month's `[from, to)` in the restaurant timezone with the
   business-day offset (same helpers as the other reports); build the
   business-day key for grouping (`$dateToString` with tz, shifted by offset).
2. **ShiftReports** with `shiftDate` in range (one query): expected / counted /
   variance / openingFloat / closedBy / autoClosed / cash movements. A day with
   multiple closes (re-open) shows one row per report ordered by `closedAt`;
   day totals sum them.
3. **Orders aggregation** grouped by business day (excluding `cancelled`,
   `isPlaceholder`, `isDummy`, `internal.isInternal`): revenue + split by
   `paymentMethod` (`manual` folds into cash, per platform convention). Fills
   Sales/UPI/Card/Online per day and detects **never-opened** days.
4. **Cancelled orders aggregation** by day: count + amount.
5. **Internal orders aggregation** by day AND month-by-staff/reason (menu value
   from `internal.menuValue`, cost from `internal.costValue`).
6. **Expenses aggregation** by day × `{type, cash|digital}` (approved,
   non-voided — same filters as `expensesSummary`): cash expenses, digital
   expenses, personal use (withdrawals), deposits in, bank-deposit withdrawals.
7. **Discounts:** TableSessions paid in the window with `discountAmount > 0`,
   grouped by day and month-by-staff (settling user where recorded; bill-level
   fallback otherwise).
8. **Credit POs:** purchase orders received in the month with unpaid/credit
   status → list + total.
9. **Float continuity pass** (in JS over the assembled rows): for consecutive
   days with reports, expect
   `openingFloat(today) ≈ counted(yesterday) − bankDeposits/withdrawals recorded after yesterday's close`;
   mismatch beyond ₹1 → `floatBreak` flag with the gap amount. Skipped across
   not-counted/never-opened gaps (can't assert continuity without a count).
10. Response:
    `{ month, timezone, statement: { in, out, giveaways, cashAudit }, days: [ { date, status, flags: { autoClosed, neverOpened, floatBreak? }, shiftId?, sales, byMethod: { cash, upi, card, online }, cashExpected, cashCounted, variance, expCash, expDigital, personalUse, depositsIn, discounts, internalMenu, cancelledAmount, openingFloat, closedByName } ], leaks: { discountsByStaff, internalByStaff, internalByReason, creditPOs } }`

### Explicit non-goals in v1
- PDF export, custom date ranges, drill-in for "never opened" days.
- Bank/gateway settlement reconciliation (verifying digital money actually
  reached the bank) — separate future feature; the in-page footnote states
  digital figures are "charged as", not "settled".
- Petty-cash fund monthly movement panel (fund is all-time by design; the
  daily report already shows it).

## Theft signals this surfaces
1. **Cash short** on a specific, clickable day.
2. **Days nobody counted** (autoClosed) — shortages can hide there; the page
   refuses to render them as clean.
3. **Register bypassed** — sales happened with no drawer session.
4. **Float breaks** — cash vanishing *between* days (yesterday's count never
   fully returned as today's float and no bank deposit explains it).
5. **Discount abuse** — who gave how much away this month.
6. **Internal-punch abuse** — free food by staff and reason, month totals.
7. **Digital-side leaks** — expenses paid by UPI/bank are in the ledger, not
   hidden behind the cash-only drawer view.
8. Credit purchases owed, so "no cash left the drawer" can't hide a liability.

Known honesty limits (in-page footnote): expected cash is bookkeeping — real
only if every transaction was recorded; the physical count is ground truth; a
"counted" value typed to match expected is undetectable; digital totals are
what staff *marked*, not bank-settled money.

## Testing
- Service test (mongodb-memory-server, `MONGOMS_ARCH=arm64` on this Mac):
  a month containing a clean day, a variance day, an autoClosed day, a
  never-opened day (orders only), an off day, a float-break pair, digital +
  cash expenses, a discounted bill, an internal punch, and a credit PO →
  statuses, per-day columns, statement totals, leak panels, and fake-zero
  handling asserted.
- Client tests: `MasterRegisterPage` renders rows per status + flags,
  statement strip, leak panels; `ReportsLayout` shows the tab to owner/manager
  and hides it from accountant.

## Files touched
- client: `App.jsx` (route), `layouts/ReportsLayout.jsx` (role-aware tab),
  `pages/owner/MasterRegisterPage.jsx` (new), `api/reports.js` (fetch fn).
- server: `routes/masterRegister.routes.js` (new), `controllers/` +
  `services/masterRegister.*.js` (new), `app.js` (mount).
