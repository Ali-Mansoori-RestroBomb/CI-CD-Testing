# Expenses & Withdrawal — Restaurant Expense + Cash Management

**Date:** 2026-06-08
**Status:** Design (approved in brainstorming, pending written-spec review)
**Branch:** `enhancement-v2`

## Problem

RestroBomb has no way for an owner to record money **leaving** the business (rent,
salary, raw-material purchases, utilities, petty cash) or cash taken **out** of the till
(owner drawings, bank deposits). Today the dashboard only knows sales (money in). Owners
manage expenses in notebooks/Excel, so the day-end cash drawer never reconciles and there
is no expense-vs-sales / net picture. Competitors (Petpooja et al.) treat this as a core
module: a categorised expense ledger + a day-end cash reconciliation, surfaced in one
financial view.

## Research basis (Petpooja + peers)

- Petpooja frames expense management as **"track, categorise, approve, control every
  rupee that leaves the business"**; cycle = incur → record with receipt → assign category
  → route for approval → release payment → reconcile monthly.
- Categories (their framing): Rent, Labour/Salary, Raw material, Delivery commissions,
  Utilities & maintenance, **Petty cash & miscellaneous**. They warn that vague
  "miscellaneous" ledger lines are a tax-deduction risk → categorise properly.
- Day-end: total sales by payment mode, cash collected, **compare cash-in-drawer to system
  count**; expenses entered alongside sales so P&L stays current.
- Field-level cash model (representative cash-drawer pattern): **opening float → pay-in
  (amount + reason) → pay-out (amount + reason + staff who received it) → denomination
  count → expected = float + cash sales + pay-in − pay-out → over/under**.

## Decisions (locked in brainstorming)

| Decision | Choice |
|----------|--------|
| Surface | A dedicated owner sidebar tab **"Expenses & Withdrawal"** |
| Plan gating | **Un-gated** — all plans (operational, no plan-feature key) |
| Who can record | **Owner + Manager + Cashier** (reuse `requireBilling`) |
| Approvals | Owner-entered auto-approved; **manager/cashier entries ≥ a configurable ₹ threshold need owner approval** |
| Cash drawer | **Extend the existing `ShiftReport`** for day-end reconciliation (not per-cashier sessions); "by who" comes from each entry's `spentBy`/`recordedBy` |
| Money-in/out types | `expense` (P&L cost) · `withdrawal` (cash out, not P&L) · `deposit` (cash in / float top-up) |
| Ledger durability | **Append-only** (mirror `StockLog`/`WasteLog`); corrections via soft-void + re-entry, no hard edits |

## Goals

- Record expenses, withdrawals, and deposits with category (incl. **Miscellaneous**),
  payment mode, paid-to, **spent-by attribution**, notes, and a receipt image.
- Filterable ledger + totals by category / payment-mode / spent-by / type for any date window.
- Threshold-based owner approval for non-owner entries.
- Day-end **cash reconciliation**: opening float + cash sales + pay-ins − cash
  expenses/withdrawals = expected, vs counted cash → over/under.
- Recurring expenses (rent/salary), Supplier/AP linkage, and expense-vs-sales analytics.

## Non-Goals

- Full double-entry accounting / GST filing / Tally export (out of scope; AP linkage only).
- OCR receipt scanning (manual entry + image attach only).
- Bank-statement auto-reconciliation / payment gateways for paying vendors.
- Per-terminal / per-cashier drawer *sessions* (we extend day-level `ShiftReport`).

---

## Architecture Overview

```
Owner tab "Expenses & Withdrawal"  (client/src/pages/owner/expenses/*)
   Record · Ledger · Approvals(owner) · Cash drawer/Day-end · Reports
        │  axios → client/src/api/expenses.js
        ▼
  /api/v1/restaurants/:rid/expenses/*   (un-gated; requireBilling / requireOwner)
        │  expenses.controller.js  (+ extends shift.controller.js)
        ▼
  Expense (append-only ledger) · ExpenseCategory · ShiftReport (extended)
        │
        └─ cash entries net against the ShiftReport day-end drawer math
```

Three new/changed data units, one new route tree, one new owner page tree. The cash
math reuses the existing `ShiftReport` + `shift.controller.js`. The summary endpoint
reuses the timezone-window helper (`dateRangeInTZ`) already in `todayReport.controller.js`.

---

## Data Model

### `Expense` (new — append-only, mirrors `StockLog`/`WasteLog`)

`server/src/models/Expense.js`

| Field | Type | Notes |
|-------|------|-------|
| `restaurantId` | ObjectId ref Restaurant | indexed |
| `type` | enum `expense` \| `withdrawal` \| `deposit` | drives P&L vs cash-only |
| `amount` | Number (> 0) | rupees |
| `occurredAt` | Date | when it happened (defaults now); used for windows/reports |
| `category` | ObjectId ref ExpenseCategory | required for `expense`/`withdrawal` |
| `subCategory` | String | optional free text |
| `paymentMode` | enum `cash` \| `upi` \| `card` \| `bank` \| `credit` | `cash` rows hit drawer math |
| `paidTo` | String | free-text party |
| `supplierId` | ObjectId ref Supplier | optional link (AP, M3) |
| `spentBy` | `{ staffId: ObjectId ref Staff, name: String }` | "by who" incurred it |
| `recordedBy` | `{ userId: ObjectId, name: String, role: String }` | who entered it |
| `approval` | `{ status: enum approved\|pending\|rejected, by: ObjectId, byName: String, at: Date, note: String }` | default `approved` (M1); threshold-driven (M2) |
| `notes` | String | remarks |
| `receiptUrl` | String | DO Spaces URL (optional) |
| `recurring` | `{ isRecurring: Bool, frequency: enum monthly\|weekly, nextRunAt: Date, sourceId: ObjectId }` | M3 |
| `voided` | `{ isVoided: Bool, by: ObjectId, byName: String, at: Date, reason: String }` | soft-void (no hard edits) |
| timestamps | | |

Indexes: `{ restaurantId, occurredAt: -1 }`, `{ restaurantId, 'approval.status' }`,
`{ restaurantId, type, paymentMode }`. Non-voided + approved rows are the financial truth.

### `ExpenseCategory` (new)

`server/src/models/ExpenseCategory.js` — `restaurantId` (null = global seed), `name`,
`kind` (`expense` \| `withdrawal`), `isDefault` (Bool), `archived` (Bool), timestamps.
Unique on `{ restaurantId, name }`.

**Seeded defaults** (global, `restaurantId: null`, via idempotent seed script
`server/src/scripts/seed-expense-categories.js`):
- *expense kind:* Rent, Salary / Wages, Raw Material / Purchase, Utilities (electricity/gas/water),
  Delivery Commission, Repairs & Maintenance, Marketing, Packaging, **Petty Cash / Miscellaneous**.
- *withdrawal kind:* Owner Withdrawal / Drawings, Bank Deposit.

The category list a restaurant sees = global defaults (non-archived) ∪ its own custom
categories. Owners/managers can add custom categories and archive any (custom or, per-restaurant,
hide a default via an archived override row).

### `ShiftReport` (extend — `server/src/models/ShiftReport.js`)

Add to the schema:
- `openingFloat` (Number, default 0)
- `cash.payIns` (Number), `cash.expenses` (Number), `cash.withdrawals` (Number) within `paymentSummary.cash`
- `denominations` (`[{ note: Number, count: Number }]`) for the counted-cash breakdown
- `openedBy` / `openedByName` (for the new open-shift step)

**Reconciliation math (extended `shift.controller.js`):**
```
expectedCash = openingFloat
             + cashSales            (orders, paymentMethod='cash', in window)
             + sum(deposit, cash)   (Expense type=deposit, mode=cash, approved, in window)
             − sum(expense, cash)   (Expense type=expense, mode=cash, approved, in window)
             − sum(withdrawal, cash)(Expense type=withdrawal, mode=cash, approved, in window)
variance     = actualCash − expectedCash      (Over if +, Under if −)
```
(Today it is only `cashSales`; everything else is the new contribution.)

---

## API

Mounted at `/api/v1/restaurants/:restaurantId/expenses` (+ shift additions on the existing
shift routes). **Un-gated** — no `requirePlanFeature`. Auth per endpoint:

| Method & path | Auth | Purpose |
|---------------|------|---------|
| `POST /expenses` | `requireBilling` (owner/manager/cashier) | create an entry (sets `recordedBy` from token; `approval` per threshold) |
| `GET /expenses` | `requireBilling` | list w/ filters: `from,to,type,category,paymentMode,spentBy,approvalStatus,page,limit` |
| `GET /expenses/:id` | `requireBilling` | one entry |
| `POST /expenses/:id/void` | `requireOwnerOrManager` | soft-void with reason |
| `POST /expenses/:id/approve` · `/reject` | `requireOwner` | approval decision (M2) |
| `GET /expenses/pending` | `requireOwner` | approval queue (M2) |
| `GET /expenses/summary` | `requireBilling` | totals + breakdown by category/mode/spentBy/type for a window (reuse `dateRangeInTZ`) |
| `GET /expenses/categories` · `POST /expenses/categories` · `POST /expenses/categories/:id/archive` | `requireOwnerOrManager` | manage categories |
| `POST /expenses/receipt` (multipart) | `requireBilling` | upload a receipt image → returns `{ url }` (via `storage.service.js`, multer like `connect.routes.js`) |
| `POST /shifts/open` | `requireBilling` | start a shift with `openingFloat` (M2) |
| `POST /shifts/close` (extend) | `requireBilling` | now nets cash expenses/withdrawals/deposits + `denominations` |

Controller: `server/src/controllers/expenses.controller.js`; routes:
`server/src/routes/expenses.routes.js` (mounted in `app.js` under the authenticated
restaurant routes). Error shape `{ error }` per house style.

**Approval threshold:** stored at `Restaurant.settings.expenses.approvalThreshold`
(default ₹2000, configurable). On create: owner role → `approved`; manager/cashier →
`pending` if `amount ≥ threshold`, else `approved`. (M1 ships with everything
auto-`approved`; the threshold gate activates in M2.)

---

## Frontend — "Expenses & Withdrawal" tab

- **Nav:** add to `client/src/layouts/OwnerLayout.jsx` nav config, Business section near
  "Shift Reports": `{ to: '/expenses', label: 'Expenses & Withdrawal', roles: ['owner','manager','cashier'] }`
  (no `feature` → un-gated). Route in `App.jsx` under `OwnerLayout`.
- **Page tree** `client/src/pages/owner/expenses/`:
  - `ExpensesPage.jsx` — sub-tab shell.
  - **Record** — add-entry form: type toggle (Expense/Withdrawal/Deposit), amount, date,
    category (+ custom), payment mode, paid-to (+ optional supplier), **spent-by** (staff
    picker, defaults to current user), notes, receipt upload.
  - **Ledger** — filterable table (date/type/category/mode/spent-by/status) + running
    totals; void action; reuses the date-window UX from the dashboard date picker where useful.
  - **Approvals** (owner only) — pending queue with approve/reject (M2).
  - **Cash drawer / Day-end** — open float, reconciliation view (expected vs counted,
    denomination entry, over/under) (M2).
  - **Reports** — totals by category / payment-mode / spent-by; expense-vs-sales + net (M3).
- **API client:** `client/src/api/expenses.js`.
- **Fast POS** quick petty-cash entry (`QsrPosPage.jsx`) for cashiers (M2).

---

## Milestones (one spec, built in sequence)

**M1 — Ledger (the core).** `Expense` + `ExpenseCategory` models + seed script; CRUD +
categories + receipt upload + `summary` API; the tab with Record + Ledger + category
management; spent-by attribution; expense/withdrawal/deposit types; soft-void. All entries
auto-`approved` (approval fields present but inert). **This delivers everything literally
named: expenses, miscellaneous, withdrawals, cash-by-who.**

**M2 — Approvals + Cash drawer.** Threshold approval flow + queue + approve/reject UI;
extend `ShiftReport` (opening float, pay-in/out, denomination count, over/under) +
`/shifts/open` + Day-end reconciliation view; Fast-POS petty-cash quick entry.

**M3 — Recurring + AP + analytics.** Recurring auto-post (cron, mirror
`cron.service.js`), Supplier/AP linkage on entries, expense-vs-sales analytics + a small
dashboard card.

Each milestone is a separable implementation plan; M1 is independently shippable.

---

## Testing

TDD throughout, reusing the harnesses proven on the date picker:
- **Server unit** (`node:test`, mocked Mongoose): ledger create/validation, approval
  threshold logic, summary aggregation, cash reconciliation math.
- **Server integration** (vitest + supertest + MongoMemoryServer): expenses CRUD + filters
  + role gating (owner/manager/cashier vs requireOwner approvals) + shift reconciliation.
- **Client** (vitest + RTL + happy-dom): Record form (validation, spent-by default,
  receipt), Ledger filters/totals, Approvals queue, Day-end reconciliation math display.

---

## Files Touched

**Create**
- `server/src/models/Expense.js`, `server/src/models/ExpenseCategory.js`
- `server/src/controllers/expenses.controller.js`
- `server/src/routes/expenses.routes.js`
- `server/src/scripts/seed-expense-categories.js`
- `client/src/api/expenses.js`
- `client/src/pages/owner/expenses/*` (page + sub-views + components) and tests

**Modify**
- `server/src/models/ShiftReport.js` + `server/src/controllers/shift.controller.js` (cash math, open-shift) — M2
- `server/src/app.js` (mount expenses routes)
- `server/src/models/Restaurant.js` (`settings.expenses.approvalThreshold`) — M2
- `client/src/layouts/OwnerLayout.jsx` (nav tab), `client/src/App.jsx` (route)
- `client/src/pages/owner/QsrPosPage.jsx` (petty-cash quick entry) — M2

**Reuse (do not rebuild)**
- Append-only pattern: `StockLog.js` / `WasteLog.js`
- Cash/shift: `ShiftReport.js` / `shift.controller.js`
- Vendor link: `Supplier.js`
- Roles: `requireBilling`, `requireOwnerOrManager`, `requireOwner` (`auth.middleware.js`)
- Receipt upload: `storage.service.js` + multer (pattern in `connect.routes.js`)
- Date windows: `dateRangeInTZ` (`todayReport.controller.js`)

## Risks / Mitigations

- **Un-gated endpoint cost** → summary uses bounded date windows + indexed queries; ledger
  list is paginated.
- **Append-only correctness** → no hard edits; corrections = soft-void + re-entry; only
  non-voided + approved rows count toward totals and drawer math.
- **Cash math drift** → single source of truth in `shift.controller.js`; reconciliation
  formula unit-tested; cash rows must be `approved` + non-voided to affect the drawer.
- **Category integrity** → defaults are global seeds; per-restaurant custom + archive overrides;
  unique `{restaurantId,name}` prevents dupes.
- **Role leakage** → record = `requireBilling`; approvals/threshold config = `requireOwner`;
  category mgmt = `requireOwnerOrManager`.
