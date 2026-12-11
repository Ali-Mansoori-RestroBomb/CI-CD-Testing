# Two-Pool Cash Accounting (Cash-in-Hand vs Cash-in-Bank) — Design

**Date:** 2026-07-28
**Status:** Approved (design), pending implementation plan
**Scope:** Owner finance — Cash Register expense flow + Master Reports. Builds on the existing daily drawer and the per-day digital (UPI) reconciliation.

## Problem

Owners think of their money as **two pools**, but the app only models one and only per-day:

- **Cash in hand** — physical cash (cash sales + float), which accumulates across days. The current Cash Register is a *daily* drawer that resets each open/close; there is no running cash-in-hand balance.
- **Cash in bank** — UPI/card/online sales, which settle into the owner's bank account (next day, via the payment provider). Today this exists only as a per-day report line (`digital.netToBank` in `getDailyReport`/`getCurrentShift`), not a running balance.

Two concrete gaps the owner reported:
1. They can't see **how much cash they hold in total** (across all days) vs **today**, nor the running bank balance.
2. When a **cash expense is larger than what's in today's drawer** (e.g. ₹500 in the till, ₹3,000 expense), there's no way to record it against the accumulated reserve — recording it as a normal cash expense would drive today's drawer negative and break the daily tally.

## Confirmed model

- **Two running (cumulative) pools**, both accumulate across all days:
  - **Total cash in hand** = Σ_all-time( cash sales + cash deposits − all cash expenses − cash withdrawals ). Computed as a pure aggregation over Orders + Expenses — **independent of the drawer's float chain**, so it never double-counts and the daily register math is untouched.
  - **Total cash in bank** = Σ_all-time( UPI + card + online sales − bank-mode expenses/withdrawals ). Cumulative version of the existing daily `netToBank`.
  - Each also has a **"today"** figure (same formula, limited to today's business day).
- **Float is fixed and separate** — a one-time configured change-money amount, shown as its own line, NOT part of either running total.
- **Cash Register page is visually unchanged.** Only (a) the daily-drawer expense calculation and (b) a new prompt change.

### Bank pool = all non-cash sales
"Cash in bank" is fed by **UPI + card + online** sales (all settle to the bank), and drawn down by expenses/withdrawals with `paymentMode ∈ {upi, card, bank}`. `credit` (udhaar) is excluded from both pools, as today.

## Goals

- Owner sees, in Master Reports: **Total cash in hand**, **today's cash in hand**, **Float**, **Total cash in bank**, **today's to bank**.
- A cash expense larger than today's drawer can be paid from the **overall cash-in-hand reserve** without breaking the daily drawer tally.
- Zero visual/behavioral change to the daily Cash Register other than the short-expense prompt.

## Non-goals

- No change to the daily drawer's open/close/variance flow or its opening-float mechanism.
- The short-fallback prompt offers **only** "overall cash in hand" (not a hand-vs-bank choice) — confirmed.
- Only **cash** expenses that exceed today's drawer prompt; digital expenses never prompt.
- No new "move cash to bank" transfer entry, no bank-statement reconciliation (future).

## Design

### 1. Data model

- **`Expense.cashSource: 'drawer' | 'reserve'`** — new field, default `'drawer'`. Only meaningful when `paymentMode === 'cash'`. Set to `'reserve'` when the short-expense prompt is confirmed. (`server/src/models/Expense.js`.)
- **`Restaurant.settings.cashRegister.fixedFloat: Number`** — the fixed change-money float, owner-set once, default `0`. Displayed separately in the Cash position panel; does **not** alter the daily drawer's own opening-float flow.

Void of a reserve-paid expense reverses its effect on the cumulative total naturally (voided expenses are already excluded from all sums).

### 2. Calculations

**a. Cumulative pools (new).** A cash-position aggregation, computed all-time up to "now" (and a "today" slice):
- `cashInHand.total` = Σ_all-time( cash-tender order revenue + cash deposits − cash expenses − cash withdrawals ), voided/rejected excluded, split-tender-aware (cash slice only, via `orderTenderBuckets`). **Includes** reserve-paid cash expenses (physical cash left the business regardless of bucket).
- `cashInHand.today` = same formula limited to today's business day. (Note: this can differ from the Cash Register's "today's drawer" net by exactly the reserve-paid amount — different surfaces, both correct; label clearly.)
- `cashInBank.total` / `cashInBank.today` = Σ( upi + card + online order revenue − {upi,card,bank}-mode expenses/withdrawals ), all-time / today.
- `float` = `settings.cashRegister.fixedFloat`.

**b. Daily drawer (the one calculation change).** The daily drawer's cash-expense sum must **exclude `cashSource === 'reserve'`** so a reserve-paid expense does not reduce the drawer's expected cash or variance. Applies in all three places the drawer expected-cash is computed:
- `shift.controller.js` `getCurrentShift` — the cash `expenseTotal` accumulation (~L319-323).
- `shift.controller.js` `getDailyReport` — `cashExpenseTotal` for the `cash` block (~L478-514).
- `drawerClose.service.js` `buildCloseReportFields` — the `$group` over cash expenses (~L75-96).

Reserve-paid cash expenses still appear in the expenses list/report (tagged "from reserve"); they simply don't hit the drawer's expected/variance.

### 3. Expense flow + prompt (client)

On the cash-expense entry forms (`RecordExpenseForm.jsx` and the Cash Register `QuickAdd.jsx`):
- Only when `paymentMode === 'cash'`: compare the entered amount to **today's drawer available cash** = the open drawer's current **expected cash** (`getCurrentShift().cash.expected`).
- If `amount ≤ expected` → save as today (default `cashSource: 'drawer'`), no prompt.
- If `amount > expected` → prompt: **"Today's drawer has ₹{expected}. Take ₹{amount} from overall cash in hand? (reserve: ₹{cashInHand.total})"**. On confirm → save with `cashSource: 'reserve'`.
- If **no drawer is open** → behave exactly as today (no prompt; normal cash expense).

The whole expense entirely comes from the reserve (not split drawer+reserve) — confirmed.

### 4. Master Reports — "Cash position" panel

Add a **Cash position panel at the top of the Master Register page** (`MasterRegisterPage.jsx`), fed by the cash-position aggregation:
- Total cash in hand · Today's cash in hand · Float (fixed) · Total cash in bank · Today's to bank.
- Note line: physical cash held now = Float + Total cash in hand.

The existing per-day Master Register table already shows the daily movements; this panel adds the running totals on top. Gated by the same `shiftReports` plan feature as Master Register.

### 5. Server surface

- Extend `masterRegister` (or add `GET /restaurants/:rid/reports/cash-position`) to return `{ cashInHand:{total,today}, cashInBank:{total,today}, float }`. Prefer extending the master-register controller/service (`masterRegister.service.js`) so it shares the timezone/business-day helpers and the plan gate.
- Centralize the cash-vs-digital expense classification (currently inline in `shift.controller.js`) into a small shared helper so the daily drawer, digital reconciliation, and the new aggregation agree.
- `createExpense` (`expenses.controller.js`) accepts + validates `cashSource` (ignore unless `paymentMode==='cash'`).

## Edge cases

- **Void** of a reserve-paid expense: reverses cleanly (excluded from all sums).
- **Split-tender orders:** only the cash slice feeds cash-in-hand; UPI/card slices feed cash-in-bank (reuse `orderTenderBuckets`).
- **No open drawer:** cash expense saves as today with no prompt (`cashSource: 'drawer'`); it still counts in the cumulative total.
- **Closed/auto-closed days:** cumulative aggregation is date-based, independent of drawer open/close.
- **Performance:** the all-time aggregation can be heavy; index-friendly (`Expense{restaurantId,type,paymentMode}`, orders by business day) and cacheable if needed.

## Testing

- **cashSource on Expense:** reserve-tagged cash expense is excluded from `getCurrentShift`/`getDailyReport`/`buildCloseReportFields` drawer expected + variance, but included in the cumulative `cashInHand.total`.
- **Prompt logic (client):** amount ≤ expected → no prompt, `cashSource:'drawer'`; amount > expected → prompt, confirm sets `cashSource:'reserve'`; no open drawer → no prompt.
- **Cash-position aggregation:** two-day fixture (cash + UPI sales, a drawer-paid expense, a reserve-paid expense, a bank expense) → assert `cashInHand.total/today`, `cashInBank.total/today`, and that the daily drawer still tallies.
- **Digital pool parity:** cumulative `cashInBank.total` equals the sum of daily `netToBank` over the range.
- No regression in existing `dailyReport`/master-register tests.

## Relationships

Builds directly on the daily digital reconciliation ([[project-digital-upi-reconciliation]], merged `02b18a4e`) — `cashInBank` is its cumulative form. Shares surfaces with the Master Register ([[project-master-register]]) and the split-payment tender helper ([[project-split-payment-reporting]]).

## Open questions

None blocking. Deferred: a formal "move cash to bank" transfer entry, physical-cash bank deposits crediting the bank pool, and owner-editable opening balances per pool.
