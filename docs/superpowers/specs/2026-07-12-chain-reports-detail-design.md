# Chain Reports — Detailed Suite (Sales · Offers · Leaderboard · Discounts · Payments)

**Date:** 2026-07-12
**Status:** Design approved, ready for implementation plan
**Builds on:** `2026-07-12-master-console-design.md` (the Master Console shell `GroupLayout`, `GroupReports` page with summary Sales/Expenses, the `forEachBranch` fan-out primitive, and group-token auth all exist on `feat/chain-group`).
**Scope:** Replace the group's summary-only Sales report with the **full per-branch report depth, consolidated across the chain**: Sales in all 7 views, an Offers report, a Branch leaderboard, a Discounts & cancellations report, and a Payment/settlement report — each with a **combined chain view**, a **per-branch comparison**, a **drill into one branch's full report**, and **CSV/PDF export**. Later specs cover P&L/GST, Expenses detail, Shift/Day-close, and the remaining chain reports (menu-mix, waste, aggregator, customer, reviews, inventory, staff, growth/benchmark). The chain **Brain/AI** is a separate future brainstorm.

## Problem

The Master Console's Reports page shows only a summary Sales rollup + an Expenses summary. A chain owner needs the same analytical depth their branch owners already have — the 7 sales views (`summary, trend, hourly, items, category, payments, channels`), offer performance, and cross-branch reports that only make sense for a chain (leaderboard, per-branch discount leakage, payment/aggregator mix) — all consolidated, comparable branch-by-branch, drillable, and exportable.

## Goals

- Chain **Sales** in all 7 views: combined chain figure/series + per-branch comparison.
- Chain **Offers** report: offer performance (redemptions, discount given, revenue on offer-orders, AOV-with-offer) rolled up and per branch.
- Chain **Branch leaderboard**: rank branches by sales / orders / AOV / growth, best & worst flagged.
- Chain **Discounts & cancellations**: discount total, cancelled + refunded per branch.
- Chain **Payment / settlement**: cash/upi/card/online split + aggregator (Swiggy/Zomato) share + unpaid, per branch.
- Every report: **drill into a branch's own full report** (same date range) and **export CSV/PDF**.

## Non-goals (this spec)

- P&L / GST consolidated (next spec). Expenses detail + Shift/Day-close (later). Menu-mix, waste, aggregator-ops, customer/loyalty, reviews/complaints, inventory, staff, growth/benchmark reports (later specs). Chain Brain/AI (separate brainstorm).
- A brand-new aggregation engine — everything reuses `runSalesReport` and direct model aggregations via `forEachBranch`.

---

## A. Server — fan-out over existing report services

All new routes mount under `/api/v1/group/*`, guarded `authenticate, requireGroupContext`, controllers in `server/src/controllers/group.controller.js` (or a new `groupReports.controller.js` if it grows large — split by report if the controller passes ~400 lines). All fan-out via `forEachBranch(group, fn)` (reads degrade per branch → `live:false`; view-only branches still APPEAR in reports — only writes skip them).

### A1. Sales — `GET /group/reports/sales/:type?from&to`

`type ∈ {summary, trend, hourly, items, category, payments, channels}` (validated; unknown → 400). For each branch: resolve the `[from,to]` window in the branch's own timezone (`resolveBranchWindow`), call `runSalesReport(type, restaurantId, start, end, timezone)` (existing service, signature `runSalesReport(type, rid, start, end, timezone, opts)`), and merge per type:

- **summary** → sum `{sales, orders, aov}`; per-branch rows.
- **trend** → union of date buckets; combined = sum per date; per-branch = each branch's series (for multi-line compare).
- **hourly** → 24 buckets summed; per-branch optional.
- **items** → merge by item name/id: sum qty + revenue; combined top-N; per-branch keeps each branch's list.
- **category** → merge by category: sum.
- **payments** → merge by method: sum `{orders, revenue}`.
- **channels** → merge by channel: sum.

Response shape (per type): `{ type, range:{from,to}, combined:<merged>, branches:[{restaurantId,name,city,access,live, data:<that branch's runSalesReport result>}] }`. A branch that throws → `live:false`, `data:null`, contributes nothing to `combined`.

This **supersedes** the current `getGroupSalesReport` (`GET /group/reports/sales`). Keep the old route working by routing `/group/reports/sales` (no `:type`) to `:type='summary'` for backward-compat, OR update the client to always pass a type — the plan updates the client, so the old no-type route can be removed once the client no longer calls it. (Decision: keep a `/group/reports/sales` alias → summary, to avoid a flag-day.)

### A2. Offers — `GET /group/reports/offers?from&to`

Helper `computeOfferReport(restaurantId, {start,end})` in `server/src/utils/offerReport.js`:
- Aggregate `OfferRedemption` where `restaurantId` matches and `redeemedAt ∈ [start,end)`: group by `offerId` → `{ redemptions, discountGiven: sum(discountAmount) }`.
- Join `Offer` for `{label, type, value, code}`.
- Join `Order` by `orderId` for revenue on offer-orders → `revenueOnOffer`, and `aovWithOffer = revenueOnOffer / redemptions`.
- Returns `[{ offerId, label, type, code, redemptions, discountGiven, revenueOnOffer, aovWithOffer }]`.

`GET /group/reports/offers` fans this out and merges:
- **combined**: group offers across branches by `code || label` (offers fanned out from the master share a label) → summed redemptions/discount/revenue; ranked by redemptions.
- **branches**: each branch's offer list.
Response `{ range, combined:[...], branches:[{restaurantId,name,access,live,offers:[...]}] }`.

### A3. Leaderboard — `GET /group/reports/leaderboard?metric&from&to`

`metric ∈ {sales, orders, aov, growth}` (default `sales`). For each branch compute the current-window sales summary (reuse `computeTodaySummary` over the window) and, for `growth`, the previous equal-length window; `growthPct = (cur-prev)/prev`. Return branches ranked by the metric desc, each `{ restaurantId, name, access, sales, orders, aov, growthPct, live }`, plus `{ best, worst }` = top/bottom restaurantId by the chosen metric. Ties broken by sales.

### A4. Discounts & cancellations — `GET /group/reports/discounts?from&to`

Helper `computeDiscountReport(restaurantId, {start,end})` in `server/src/utils/discountReport.js`:
- From `Order` in window: `discountTotal = sum(discountAmount)` over non-cancelled live orders; `cancelledCount`/`cancelledAmount` (status `cancelled`); `refundedCount`/`refundedAmount` (orders whose `payment.status === 'refunded'`).
- Returns `{ discountTotal, discountedOrders, cancelledCount, cancelledAmount, refundedCount, refundedAmount }`.

`GET /group/reports/discounts` fans out + merges: `{ range, totals:{discountTotal, cancelledCount, cancelledAmount, refundedCount, refundedAmount, branchCount}, branches:[{restaurantId,name,access,live, ...}] }`.

### A5. Payment / settlement — `GET /group/reports/payments?from&to`

Helper `computePaymentMixReport(restaurantId, {start,end})` in `server/src/utils/paymentReport.js`:
- `byMethod`: `{cash,upi,card,online,unpaid}` → `{orders,revenue}` (bill-level, reuse the `computeTodaySummary` byPayment shape or a dedicated aggregation).
- `byChannelSource`: split by `Order.source` → `{direct, swiggy, zomato, other}` revenue → `aggregatorShare = (swiggy+zomato)/total`.
- `unsettled`: orders with `paymentMethod == null` (unpaid) count + amount.
- Returns `{ byMethod, bySource, aggregatorSharePct, unsettledCount, unsettledAmount, total }`.

`GET /group/reports/payments` fans out + merges combined + per-branch.

### A6. Export — `GET /group/reports/:report/export?from&to&format=csv|pdf[&type=]`

`report ∈ {sales, offers, leaderboard, discounts, payments}`. Builds the same data as the matching endpoint, then:
- **csv**: a flat per-branch table (+ combined row) — reuse the `toCsv` approach from `salesReport.controller.js`; for sales, respect `type`.
- **pdf**: PDFKit document — chain name + report title + date range + combined summary + a per-branch table. Reuse `invoice.service.js`'s PDFKit setup patterns.
Sets `Content-Type` + `Content-Disposition: attachment; filename="chain_<report>_<from>_<to>.<ext>"`.

---

## B. Client — Reports section

`client/src/pages/group/GroupReports.jsx` becomes a tabbed reports hub (or split into `GroupReports.jsx` + one component per report tab under `client/src/components/group/reports/` if the page grows large — split when it passes ~300 lines):

- **Tab bar**: Sales · Offers · Leaderboard · Discounts · Payments · Expenses (Expenses already built).
- **Shared range control** (Today / This week / This month / Custom) across all tabs.
- **Sales tab**: a **7-view selector** (summary/trend/hourly/items/category/payments/channels). Each view shows the combined figure/series/table + a per-branch comparison table. Trend renders a simple combined line + per-branch rows; hourly a 24-bucket view.
- **Offers tab**: combined offer ranking table (offer, redemptions, discount, revenue, AOV) + per-branch breakdown.
- **Leaderboard tab**: a metric selector (sales/orders/aov/growth) + a ranked branch list with best/worst badges.
- **Discounts tab**: totals cards + per-branch table (discount, cancelled, refunded).
- **Payments tab**: combined method split + aggregator share + per-branch table.
- **Per report**: a **"View full report" drill** per branch → `enterBranchApi(rid)` → navigate to that branch's own report page for the same range (e.g. `/reports/sales?from&to`), and **Export CSV / Export PDF** buttons (hit the export endpoint, trigger a download).
- Real inline SVG icons, no emoji. Money via `toLocaleString('en-IN')`.

API helpers in `client/src/api/group.js`: `getGroupSalesReport(type, from, to)`, `getGroupOffersReport(from,to)`, `getGroupLeaderboard(metric,from,to)`, `getGroupDiscountsReport(from,to)`, `getGroupPaymentsReport(from,to)`, and `groupReportExportUrl(report, {from,to,format,type})` (returns the URL; download via `window.open`/anchor since auth is a cookie).

---

## C. Testing

**Server**
- Sales `:type` fan-out: for `summary` and `items`, a 2-branch fixture merges combined correctly and returns per-branch data; unknown type → 400; a throwing branch → `live:false` excluded from combined.
- `computeOfferReport` + `/group/reports/offers`: redemptions + discount + revenue aggregated per offer; combined groups by code/label across branches.
- `/group/reports/leaderboard`: ranks by each metric; growth uses previous window; best/worst correct.
- `computeDiscountReport` + `/group/reports/discounts`: discount/cancelled/refunded sums; refunded keyed on `payment.status`.
- `computePaymentMixReport` + `/group/reports/payments`: method split + aggregator share from `source` + unsettled.
- Export: `format=csv` returns text/csv with a header row + per-branch rows for at least the sales+leaderboard reports.

**Client**
- Each tab renders combined + per-branch comparison from mocked payloads.
- Sales view selector switches the fetched `type`.
- Export buttons build the correct URL; drill calls `enterBranchApi` + navigates.

Server tests: `MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test <file>`. Client: vitest under node 22.

## D. Auth & safety

- All routes `authenticate, requireGroupContext`; console runs on the group cookie. Reads degrade per branch; view-only branches appear in all reports (read-only).
- Export endpoints are reads — same guards; no writes.
- No emoji. ES modules. Error shape `{ error }`. No new dependency (PDFKit already present).

## E. Rollout

- Additive; continues on `feat/chain-group`. The summary-only `GET /group/reports/sales` stays as an alias → `type=summary` so nothing breaks mid-migration.
- Deploy: server pull + client rebuild.

## F. Build phasing (within the plan)

1. Sales `:type` fan-out (all 7) + client Sales tab with view selector + comparison.
2. Offers report + tab.
3. Leaderboard + tab.
4. Discounts + Payments reports + tabs.
5. Drill-to-branch wiring.
6. Export (CSV then PDF) — cross-cutting, last.
