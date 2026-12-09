# Profit & Loss (P&L) Report — Design

**Date:** 2026-06-18
**Status:** Approved design, pending implementation plan
**Worktree/branch:** `repairtree`
**Modeled on:** Petpooja's restaurant P&L + standard restaurant income-statement structure (food cost %, prime cost, gross/net margin).

## 1. Goal & Scope

Give restaurant owners an owner-grade Profit & Loss statement for any date range, built from data the platform already captures (orders + the Expense ledger), plus a small amount of new config and a parallel ledger for off-POS costs.

**In scope (this project):**
- P&L report (flexible date range + prior-period comparison) across **all segments** (restro, cafe, qsr, cloud_kitchen, bar).
- Hybrid COGS: purchase-based headline + recipe-based theoretical food-cost insight where inventory exists.
- Manual P&L adjustment lines for off-POS / non-cash costs.
- A new predefined **`accountant`** role.
- Plan gating: Growth+ via a new `pnl` plan-feature key; role gate = owner + accountant.

**Explicitly out of scope (separate future project):**
- **Custom role-builder / RBAC.** The owner-defined roles + permission/feature catalog is its own brainstorm → spec → plan. This spec only adds a single predefined `accountant` role and writes the P&L gate in one swappable place so the future RBAC `pnl` *permission* can replace it cleanly.
- Stamping cost-at-consumption onto `StockLog` (would make recipe-based COGS historically exact). Noted as a future enhancement.

## 2. The P&L Statement

```
NET SALES (net of GST)                              ₹ ──────
  Dine-in · Counter · Delivery · Aggregators (Swiggy/Zomato)
─ COGS / Food Cost (purchase-based)                 ₹ ──────
  = GROSS PROFIT                                    ₹ ──────   (gross margin %)
─ Labour (Salary / Wages)                           ₹ ──────
  ▸ PRIME COST = COGS + Labour                      ₹ ──────   (prime cost %)
─ Operating Expenses                                ₹ ──────
    Rent · Utilities · Marketing · Packaging ·
    Delivery commission · Repairs · POS/Software · Misc
─ Manual adjustments (Depreciation, Owner salary, Interest…)
  = NET PROFIT / (LOSS)                             ₹ ──────   (net margin %)

Ratio strip:  Food cost %  ·  Labour %  ·  Prime cost %  ·  Gross %  ·  Net %
```

- **Net Sales** is net-of-GST, taken per-bill from the same `computeSessionBill` logic the GST report uses (`taxableValue`), split by channel (`Order.orderType` / `tableType` / `source`). Aggregator orders appear as a distinct revenue line at their gross value (vendor commission re-enters as the Delivery-commission expense line — not netted twice).
- **Ratios** carry industry target bands as subtle hints (e.g. prime cost target <60%, food cost 25–35%, gross 65–70%). Targets are display hints only, not enforced.
- Segment-aware *labels* (e.g. a bar showing "Beverage cost") are a cosmetic future polish; the engine and bottom line are identical for all segments.

## 3. COGS — Hybrid Model

- **Purchase-based (headline, universal).** COGS = sum of approved, non-voided expenses whose category maps to `pnlGroup = cogs` (default: "Raw Material / Purchase") within the period, in restaurant timezone. This drives Gross Profit and Net Profit for **every** restaurant, with or without inventory.
- **Recipe-based (insight panel, conditional).** When the restaurant has recipes + inventory, additionally compute *theoretical* food cost = Σ(`StockLog` consumption qty × `Ingredient.costPerUnit`) over the period, and render a **variance** line: "Theoretical ₹X vs Purchases ₹Y → ±₹Z". This is a side insight, **not** the bottom-line driver — prevents double counting and keeps the statement universal.
  - **Disclosed caveat:** `StockLog` stores no historical cost, so recipe-based COGS uses *current* `Ingredient.costPerUnit`. Shown via a UI tooltip. Exactness is a future enhancement (cost-at-consumption stamping).

## 4. Data Model

### 4.1 `ExpenseCategory.pnlGroup` (new field)
- Enum: `cogs | labour | operating | excluded`. Default `operating`.
- Seed/migration sets defaults on the 11 globals:
  - `cogs`: Raw Material / Purchase
  - `labour`: Salary / Wages
  - `operating`: Rent, Utilities, Delivery Commission, Repairs & Maintenance, Marketing, Packaging, Petty Cash / Miscellaneous
  - `excluded`: Owner Withdrawal / Drawings, Bank Deposit
- Owner-created custom categories default to `operating`; remappable in the category-management UI.

### 4.2 `PnlAdjustment` (new model)
- Fields: `{ restaurantId, occurredAt: Date, label: String, amount: Number, pnlGroup: 'cogs'|'labour'|'operating'|'other', note: String, recordedBy: {userId,name,role}, createdAt }`.
- A dated parallel ledger for off-POS / non-cash items (depreciation, owner salary, loan interest, accountant adjustments).
- Included in a P&L by `occurredAt` falling in the range — same semantics as expenses, so it works with flexible ranges.
- **Kept out of the Expense ledger** so it never affects cash reconciliation (`ShiftReport`) or the expense summary.

## 5. Backend

- **`pnl.service.js`** → `buildPnlReport({ restaurantId, fromYmd, toYmd, compare })`:
  - Revenue net-of-GST by channel (reuse `computeSessionBill`).
  - Expenses grouped by `category.pnlGroup` (approved + non-voided only), in restaurant TZ.
  - COGS purchase-based + optional recipe-based + variance.
  - Manual adjustments grouped by `pnlGroup`.
  - Subtotals (gross profit, prime cost, net profit) + ratios (guard divide-by-zero).
  - If `compare = true`: build current + prior equal-length period and attach absolute + % deltas.
  - Uses `dateRangeInTZ` from `server/src/utils/dateRange.js` (added by the GST port) with `restaurant.settings.timezone`.
  - **Fixes** the expense-summary TZ bug: expense aggregation currently uses hardcoded UTC (`${from}T00:00:00.000Z` in `expenses.controller.js`); the P&L path resolves windows in restaurant TZ so revenue and expenses align.
- **`pnlReport.controller.js`**: `getPnlReport` + adjustments CRUD.
- **`pnlReport.routes.js`** mounted under `/api/v1/restaurants` (sibling of `gstReport.routes.js`):
  - `GET  /:rid/reports/pnl?from=&to=&compare=`
  - `GET  /:rid/reports/pnl/adjustments?from=&to=`
  - `POST /:rid/reports/pnl/adjustments`
  - `DELETE /:rid/reports/pnl/adjustments/:id`
  - All behind `requireActivePlan` + `requirePlanFeature('pnl')` + role gate (owner + accountant).

## 6. Access, Gating, Roles

- **Plan feature `pnl`** added to `server/src/config/plans.js` + `server/src/middleware/planFeatures.js` (Growth+ tier).
- **`accountant` role**: added to the staff role enum (`server/src/models/Staff.js`) and the client role config/labels.
  - Access surface (MVP): P&L, GST report, Expenses, Today's report — **read-oriented finance surface**. No operational screens (KDS, order mutation, menu, inventory writes).
  - Landing page after login: `/reports/pnl`.
- **P&L role gate** = owner + accountant, implemented in **one** middleware (e.g. `requireOwnerOrAccountant`) so the future RBAC project can swap it for a `pnl` permission check in a single place.
- **Segment**: no segment gating. Available to all segments.

## 7. Frontend

**Overriding UX constraint:** the default view must be usable by a low-literacy owner after being shown **once** — numbers and pictures over words, no accounting jargon, one consistent layout, large touch targets. The detailed accountant statement lives behind a toggle.

### 7.1 Dual view (same data, two skins)
- **Simple view** — default for the **owner**. Big rupee numbers, icons, color, plain language.
- **Detailed view** — full Petpooja-style statement; toggle is **default-ON for the accountant** role, available to owner via a "Detailed" switch. The choice is remembered per user (localStorage).

> **Icon rule:** all icons are **real vector icons (inline `<svg>`, the client's existing pattern) — never emoji characters.** The icon names below are descriptive, not literal glyphs.

### 7.2 Simple view (low-literacy default)
- **Headline, three big tiles, top to bottom:**
  - **Money in** (down-arrow-into-wallet icon, green accent) — total sales for the period (one big ₹ number).
  - **Money out** (up-arrow-out-of-wallet icon, red accent) — total of all costs (one big ₹ number).
  - **You kept ₹X** in green if profit, or **Short by ₹X** in red if loss — the largest element on screen, with a clear up/down icon. No word "profit/loss" required to understand it.
- **Where the money went** — a short list of icon-led rows, each = a P&L group in plain language with its ₹ amount and a proportional colored bar:
  - **Stock / raw material** (cart/box icon) — COGS
  - **Staff pay** (people icon) — Labour
  - **Rent & bills** (storefront icon) — Operating (rent/utilities/etc. rolled up)
  - **Other costs** (tag icon) — marketing, packaging, delivery commission, repairs, misc, manual adjustments
- **Compared to last period:** each tile/row shows a simple up (green) / down (red) **arrow icon** + "more than last month" / "less than last month" — **no percentages, no math**.
- **No jargon** in this view: no "COGS", "prime cost", "margin", or ratio strip. Tooltips/labels keep the technical term secondary (small, greyed) only where helpful.
- Tapping any row drills into that group's underlying entries (e.g. the expense lines), reusing existing list components.
- Numbers are the universal layer; regional-language labels are a noted future polish (§9), not required for MVP.

### 7.3 Detailed view (accountant / power user)
- The full statement from §2: grouped lines with **current vs prior** columns + ↑↓ **% deltas**.
- **Ratio strip** (Food cost % · Labour % · Prime % · Gross % · Net %) with target-band hints.
- **Recipe-vs-purchase COGS variance** panel (only when inventory exists).

### 7.4 Shared
- Both views share the GST-page **date-range picker** (presets: This Month / Last Month / This FY / Last FY / custom) — the one control the user learns once.
- **Manual Adjustments** management (add/edit/delete off-POS lines: label, amount, P&L group, date) lives in the Detailed view; the Simple view only *reflects* them inside "Other costs".
- **CSV + PDF export**, reusing the GST report export plumbing.
- New **`/reports/pnl`** tab in `client/src/layouts/ReportsLayout.jsx`, gated to owner/accountant + `pnl`.
- **`client/src/pages/owner/ReportsPnlPage.jsx`** hosts the view toggle and both skins; API helpers added to `client/src/api/reports.js`.
- `accountant` added to the `OwnerLayout` nav allowlist for Reports + Expenses.

## 8. Testing

- **Service unit:** net-of-GST revenue by channel; expense grouping by `pnlGroup`; purchase-based COGS; recipe-based COGS + variance; ratios; prior-period deltas; manual adjustments included by date; TZ correctness.
- **Controller integration:** gating — owner ✓, accountant ✓, manager/cashier ✗; plan-feature gate (Growth+ required); segment-agnostic (cafe and restro both return a report); adjustments CRUD.
- **Frontend render:** Simple view renders three tiles + plain-language cost rows; profit shows green/"You kept", loss shows red/"Short by"; compare arrows say more/less (no %); Detailed view renders full statement + ratio strip + compare %; view toggle switches skins and persists; default view = Simple for owner, Detailed for accountant; empty-period state; adjustment add/remove (Detailed).
- **Edge cases:** zero-sales period (no divide-by-zero in ratios); negative net profit shown as loss; expenses-only period; aggregator-only revenue; recipe-based path absent when no inventory.

## 9. Follow-on Projects (noted, not built here)

1. **Custom role-builder / RBAC** — owner-defined roles + permission/feature catalog; replaces hardcoded role gates (including the P&L gate) with permission checks.
2. **Cost-at-consumption** — stamp `Ingredient.costPerUnit` onto `StockLog` consumption rows so recipe-based COGS is historically exact.
3. **Regional-language labels** — translate the Simple view's plain-language labels (and optionally audio cues) into regional languages; numbers/icons already carry the meaning, so this is additive polish.
