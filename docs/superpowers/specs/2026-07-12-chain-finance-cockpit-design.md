# Chain Finance Cockpit — P&L · GST · Cash · Approvals

**Date:** 2026-07-12
**Status:** Design approved, ready for implementation plan
**Builds on:** the chain feature on `feat/chain-group` — `forEachBranch`, `resolveBranchWindow`, group-token auth, the `ui.jsx` "Ledger" design kit, `computePaymentMixReport`, `computeExpenseSummary`, and the existing per-branch finance services (`buildPnlReport`, `buildGstReportData`, expense approval).
**Scope:** A dedicated **Finance** section in the group console — a money command-centre for the chain owner with four views: **P&L**, **GST**, **Cash**, and **Approvals**. Later slices: chain expenses detail, shift/day-close roll-up, budgets/targets.

## Problem

The Reports console covers sales-side analytics. The chain owner also needs the **money view**: consolidated profit & loss, GST liability per branch, the chain's cash movement, and one place to approve the expenses their branch managers log. Today these live only inside each branch's own dashboard — the group owner has no chain-level financial cockpit.

## Goals

- **P&L** consolidated across branches (revenue, COGS, food-cost %, gross & net margin) + per-branch comparison to spot the thin-margin branch.
- **GST** per branch (by GSTIN — each files its own) + an informational combined total.
- **Cash** — the chain's cash movement (in/out/net) per branch + combined.
- **Approvals** — pending expenses across all branches in one queue, approve/reject from the master (full-access branches only).
- All in the **Ledger** design, with drill-to-branch and CSV/PDF export where it applies (P&L, GST).

## Non-goals (this spec)

- Chain **expenses detail** by category (the Reports Expenses tab already gives a summary; deepening it is a later slice).
- **Shift / day-close** roll-up, **budgets/targets**, live cash-drawer reconciliation.
- Editing P&L adjustments at group level (done inside a branch).
- Merging GST into a single return (legally per-GSTIN; we present per-branch).

---

## A. Server — endpoints (all `authenticate, requireGroupContext`, in `server/src/controllers/groupFinance.controller.js`, routes in `group.routes.js`)

All fan out via `forEachBranch(group, fn)` (reads degrade per branch → `live:false`; view-only branches **appear** in reads). Window resolved per branch via `resolveBranchWindow`.

### A1. P&L — `GET /group/finance/pnl?from&to`

For each branch call `buildPnlReport(restaurantId, from, to)` (existing service → `{ revenue, cogs, labour, operating, other, grossProfit, netProfit, ...margins }`, expenses grouped by `pnlGroup` + `PnlAdjustment` folded). Merge:
- **combined**: sum `revenue, cogs, labour, operating, other, grossProfit, netProfit`; recompute `grossMarginPct = grossProfit/revenue*100`, `netMarginPct = netProfit/revenue*100`, `foodCostPct = cogs/revenue*100`.
- **branches**: `[{ restaurantId, name, access, live, revenue, cogs, grossProfit, netProfit, netMarginPct, foodCostPct }]`.
Response `{ range, combined, branches }`. A throwing branch → zeros + `live:false`.

### A2. GST — `GET /group/finance/gst?from&to`

For each branch call `buildGstReportData(restaurantId, from, to)` (existing → `{ directSales:{ b2c, b2b, total:{ bills, taxable, cgst, sgst, totalTax, grandTotal } }, byRate }`). Also read `Restaurant.gstin`. Merge:
- **combined** (informational): sum `taxable, cgst, sgst, totalTax, grandTotal` across branches.
- **branches**: `[{ restaurantId, name, access, gstin, live, taxable, cgst, sgst, totalTax, grandTotal }]`.
Response `{ range, combined, branches }`. Copy note in the UI that each branch files its own return.

### A3. Cash — `GET /group/finance/cash?from&to`

Helper `computeCashFlow(restaurantId, {start,end})` in `server/src/utils/cashFlow.js`, composed from the existing helpers:
- `cashSales` = `computePaymentMixReport(...).byMethod.cash.revenue`.
- `cashExpenses` = `computeExpenseSummary(...).byPaymentMode.cash` (expenses of type `expense`)... note `computeExpenseSummary` returns `byPaymentMode` totals across all types; for cash flow we want cash-mode **expense + withdrawal** out and **deposit** in. Extend `computeCashFlow` to aggregate `Expense` directly by `{type, paymentMode:'cash'}` in the window: `cashOutExpense` (type expense, cash), `cashOutWithdrawal` (type withdrawal, cash), `cashInDeposit` (type deposit, cash).
- Returns `{ cashSales, cashOutExpense, cashOutWithdrawal, cashInDeposit, netCash }` where `netCash = cashSales + cashInDeposit - cashOutExpense - cashOutWithdrawal`.

`GET /group/finance/cash` fans out + merges `combined` (sum each field, recompute netCash) + `branches`. Response `{ range, combined, branches }`.

### A4. Approvals — `GET /group/finance/approvals`

Fan out: for each branch, `Expense.find({ restaurantId, 'approval.status':'pending', 'voided.isVoided':{ $ne:true } })` → `[{ id, amount, type, subCategory, categoryName, paidTo, occurredAt, loggedByName }]` (join `ExpenseCategory` for category name). Response `{ branches: [{ restaurantId, name, access, live, pending: [...] }], totalPending }`. `pending` is returned for **all** branches (read), but the UI disables approve on `view` branches.

### A5. Approve / reject — `POST /group/finance/approvals/:rid/:expenseId` body `{ action: 'approve' | 'reject', note? }`

- Verify `:rid ∈ group.branches` AND its `access === 'full'` (else `403 { error: 'This branch is view-only for your group account.' }`; non-member → `403 not a member`).
- Load the `Expense` (must be that restaurant's + `approval.status === 'pending'` + not voided; else `404`).
- Set `approval.status = action === 'approve' ? 'approved' : 'rejected'`, `approval.by = req.user.id`, `approval.byName = <group>`, `approval.at = now`, `approval.note = note`. Save.
- Return `{ ok: true, id, status }`.
This is the one write in this spec; it is explicitly gated to full-access member branches (independent of the global `enforceViewOnly`, which only guards branch-scoped tokens).

### A6. Export — extend `GET /group/reports/export/:report`

Add `report ∈ { pnl, gst }` to the existing export controller: build the same data via the P&L / GST builders, produce a per-branch CSV (+ combined row) and a PDF (chain header + combined + per-branch table). Reuse the export CSV/PDF pattern from `groupReportExport.js`.

---

## B. Client — Finance cockpit

- **`GroupLayout.jsx`** — add a **Finance** nav item (`/group/finance`) with a wallet/ledger SVG icon, between Reports and Offers.
- **Route** in `App.jsx`: `/group/finance` → `GroupFinance` (lazy), inside `GroupLayout`.
- **`client/src/pages/group/GroupFinance.jsx`** — a cockpit with a shared date-range control (reuse the `GroupReports` preset logic) and four sub-tabs: **P&L · GST · Cash · Approvals**. Same Ledger header/tab-strip pattern as Reports.
- Sub-tab components under `client/src/components/group/finance/`:
  - **`PnlTab.jsx`** — `StatBand` (Revenue hero + Net margin %, Gross margin %, Food cost %); a combined P&L line-item `LedgerTable` (Revenue, COGS, Gross profit, Labour, Operating, Net profit); `CompareBars` by net profit per branch; a per-branch `LedgerTable` (branch, revenue, net profit, net margin %, food cost %) with drill.
  - **`GstTab.jsx`** — combined `StatBand` (Tax payable total) + a per-branch `LedgerTable` (branch, GSTIN, taxable, CGST, SGST, tax payable) with drill; a one-line note that each branch files separately.
  - **`CashTab.jsx`** — `StatBand` (Net cash hero + cash in / cash out); `CompareBars` by net cash per branch; per-branch `LedgerTable` (branch, cash sales, expenses, withdrawals, deposits, net) with drill.
  - **`ApprovalsTab.jsx`** — a queue: per branch a panel listing pending expenses (amount, category, paid-to, date, logged-by) each with **Approve** / **Reject** buttons; `view`-access branches show a read-only "view only" note instead of buttons; a header count of total pending; optimistic remove on action + refresh.
- API helpers in `client/src/api/group.js`: `getGroupPnl(from,to)`, `getGroupGst(from,to)`, `getGroupCash(from,to)`, `getGroupApprovals()`, `actGroupApproval(rid, expenseId, action, note?)`, and extend `groupReportExportUrl` usage for `pnl`/`gst`.
- Real inline SVG icons, no emoji. Money via the kit's `inr`.

---

## C. Testing

**Server**
- P&L fan-out: 2-branch fixture merges revenue/cogs/net + recomputes margins; throwing branch degrades.
- GST fan-out: per-branch taxable/cgst/sgst + combined total; gstin surfaced.
- `computeCashFlow` + cash endpoint: cash sales − cash expenses − withdrawals + deposits = netCash; combined sums.
- Approvals list: pending expenses fanned out per branch; count.
- Approve/reject: full branch → status flips + approval fields set; **view branch → 403, expense unchanged**; non-member → 403; already-approved → 404.
- Export: `pnl` + `gst` CSV shape (header + per-branch rows).

**Client**
- Each sub-tab renders combined + per-branch from mocked payloads.
- Approvals: Approve click calls `actGroupApproval` with `approve` and removes the row; a `view` branch shows no Approve button.
- Cockpit: sidebar Finance link routes; sub-tab switch refetches.

Server tests: `MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test <file>`. Client: vitest under node 22.

## D. Auth & safety

- All `/group/finance/*` routes: `authenticate, requireGroupContext`.
- Reads degrade per branch (`live:false`); view-only branches appear in reads.
- The single write (approve/reject) is gated in-controller to `access === 'full'` member branches — a view-only or non-member branch can never be written.
- No emoji. ES modules. Error shape `{ error }`. No new dependency (PDFKit present).

## E. Rollout

- Additive; continues on `feat/chain-group`. Deploy: server pull + client rebuild.
