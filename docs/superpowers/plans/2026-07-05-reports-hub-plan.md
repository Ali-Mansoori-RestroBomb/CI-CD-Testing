# Reports Hub — Plan (framing)

**Date:** 2026-07-05
**Goal:** Turn Reports into a single, complete place for **every** kind of report — sales (many cuts), cash‑register/daily reconciliation, financial, operations, inventory — each date‑rangeable, filterable, and exportable (CSV/PDF).
**Basis:** industry taxonomy (Petpooja/Toast/Square/Rezku/Quantic) + a full audit of what already exists in the codebase.

---

## 1. The big realization: most of this already exists — it's a *surfacing* job

You already have:
- **A Reports hub** — `ReportsLayout.jsx` with 4 tabs: **GST · P&L · Day Close · Expenses** (`/reports/*`).
- **Rich analytics** (separate `/analytics`): overview, dishes+movers, profitability, menu‑matrix, customer segments, upsell.
- **Cash register** (`/cash-register`): `ShiftReport` model (per drawer) + live drawer math + a "Daily Report" (9‑Teas day sheet) — but **only for the current/last drawer**.
- **The `todayReport` `$facet`** already computes byChannel / byPayment / byTimeSlot / hourly / topItems / serviceSpeed — but only as a **dashboard card for "today"**, not a rangeable report.
- **All the raw data**: `Order` (total/subtotal/charges/tax/paymentMethod/source/orderType/items+variant/offer/discount/timestamps/internal), `TableSession` (covers/turnaround/discount), `Expense` (type/category→pnlGroup/mode/spentBy), `StockLog`/`WasteLog`/`Recipe.cost`, `OfferRedemption`, `Customer`.
- **The plumbing**: timezone‑correct `dateRangeInTZ` / `businessWindow`, the `$facet` aggregation pattern, and server‑side CSV+PDF export (GST/P&L) + client CSV/PDF (expenses/analytics/inventory).

**So the work is: (a) restructure the hub, (b) add a shared "report shell" (range + filters + export), (c) expose the aggregations we already compute as standalone reports, (d) extend cash‑register to a date range.** Little of this is net‑new data pipeline.

---

## 2. The report catalog (grouped) — what to offer

Legend: **[have]** already a report · **[cheap]** data + aggregation exist, just expose/export · **[new]** needs a new aggregation.

### A. Sales
| Report | Status | Source |
|---|---|---|
| **Sales Summary (Z / day‑end)** — gross, net, tax, discounts, charges, payment split, channel split, orders, covers, AOV | **[cheap]** | `todayReport` `$facet` made rangeable |
| **Sales by day / week / month (trend)** | **[cheap]** | analytics daily series / `$facet` by day |
| **Hourly / day‑part sales** | **[cheap]** | `todayReport.byTimeSlot`/`hourly` rangeable |
| **Item‑wise sales register** (qty, revenue, tax, by variant) + export | **[new]** | `Order.items[]` group by menuItem/variant |
| **Category‑wise sales** | **[new]** | items → category rollup |
| **Product Mix / PMIX** (top items/groups/modifiers, "86" sold‑out) | **[cheap]** | analytics dishes + availability |
| **Payment‑mode settlement** (cash/UPI/card/online across range) | **[cheap]** | `byPayment` rangeable |
| **Channel / aggregator** (dine‑in vs delivery vs Swiggy/Zomato) + reconciliation | **[cheap→new]** | `source`/`externalVendor`, `byChannel` |

### B. Cash & shifts (the "Cash Register" reports you asked for)
| Report | Status |
|---|---|
| **Day‑end cash reconciliation** (cash received vs sales, in/out, deposits, withdrawals, expected vs counted, **variance**) | **[have]** for current drawer → **[new]** over a date range |
| **Shift‑wise report** (per drawer session: open/close, cashier, sales, variance, denominations) | **[cheap]** `ShiftReport` history exists |
| **Cash variance trend** (variance by day/cashier over range — leak detection) | **[new]** |
| **Cashier / biller attribution** (who opened/closed, over/short) | **[new]** |

### C. Financial / tax
| Report | Status |
|---|---|
| **GST summary + per‑invoice register + rate‑wise** (B2C/B2B, CGST/SGST, aggregator gross) | **[have]** |
| **Item‑wise / HSN‑wise tax** | **[new]** drill‑down on GST data |
| **P&L** (net sales, COGS, gross profit, prime cost, ratios + adjustments) | **[have]** |
| **Expenses & withdrawals summary** (by type/mode/category/staff) | **[have]** |

### D. Operations
| Report | Status |
|---|---|
| **Discounts & offers** (give‑away total, by reason/offer, redemption, revenue impact) | **[new]** `offer`/`discount`/`OfferRedemption` |
| **Voids / cancellations** (count, amount, **reason, staff**) | **[new]** `status='cancelled'` + reason |
| **Internal / complimentary (bogus punch)** as a rangeable report | **[cheap]** logic exists inside daily report |
| **Staff / cashier performance** (bills punched, tables served, sales, discounts, voids per person) | **[new]** order attribution + `spentBy` |
| **Covers / footfall / table‑turnaround trend** | **[cheap]** `TableSession.partySize/startedAt/endedAt` |
| **Service speed** (prep, turnaround, settle) over range | **[cheap]** `serviceSpeed` rangeable |

### E. Inventory
| Report | Status |
|---|---|
| **Stock movement** (opening/purchase/consume/waste/adjust/closing/variance) | **[have]** `InventoryReports.jsx` |
| **Consumption & wastage** (standalone, range) | **[cheap]** `StockLog`/`WasteLog` |
| **COGS variance** (theoretical vs actual) | **[cheap]** already inside P&L |
| **Purchase summary** (by supplier) | **[new]** `PurchaseOrder`/`Expense.supplierId` |

### F. Customer (optional/Growth)
Repeat‑customer / spend summary, top customers — **[cheap]** (analytics customer‑segments exists).

---

## 3. Reorganize the hub — one surface, grouped

Today: Reports hub (4 tabs) + Analytics + Today card + Cash Register + Expenses ledger all live **separately**. Consolidate into **one Reports hub** with a grouped left‑nav (or tab groups):

```
Reports
├── Sales        → Summary · Trend · Hourly · Items · Categories · Product Mix · Payments · Channels
├── Cash & Shifts→ Day‑end reconciliation · Shift‑wise · Variance trend · Cashier
├── Financial    → GST · Tax (item/HSN) · P&L · Expenses
├── Operations   → Discounts · Voids/Cancellations · Complimentary · Staff · Covers · Service speed
├── Inventory    → Stock movement · Consumption/Waste · COGS variance · Purchases
└── Analytics    → (fold in the existing rich analytics as a "deep‑dive" group)
```

Every report shares one **report shell**: a date‑range picker (Today / Yesterday / 7d / 30d / MTD / custom, business‑day + timezone aware), optional filters (channel, payment, staff, category), a table/summary, and **Export CSV / PDF**. This is the single most leveraged piece — build it once, reuse everywhere.

---

## 4. The one genuinely new backend theme: a rangeable report engine

Most reports collapse to: *"run an `$facet`/group over `Order` (or `Expense`/`ShiftReport`/`StockLog`) between `dateRangeInTZ(from,to)` with optional filters, return summary + rows."* So:

- **`reports.service.js`** — a small library of range aggregations (sales‑summary, items, categories, payments, channels, discounts, voids, staff, covers) reusing the `todayReport` `$facet` shapes but parameterized by range + filters.
- **`cashReport.service.js`** — extend `getDailyReport` from "current drawer" to **range** over `ShiftReport` history (per‑day reconciliation, variance trend, cashier rollup).
- **`GET /reports/:type?from&to&filters&format=json|csv|pdf`** — one endpoint family; CSV/PDF reuse the existing GST/P&L export utilities.
- Timezone/business‑day correctness via the existing `dateRangeInTZ` + `businessWindow` (non‑negotiable — every number must match the drawer/GST math).

---

## 5. Build order (phased, each shippable)

- **Phase 1 — Hub + shell + Sales Summary.** Restructure `ReportsLayout` into grouped nav; build the shared report shell (range + export); expose the `todayReport` `$facet` as a **rangeable Sales Summary** report. (Highest value, mostly reuse.)
- **Phase 2 — Itemised sales.** Item‑wise, category‑wise, product‑mix, payment‑mode, channel/aggregator reports (all `Order` group‑bys) with CSV/PDF.
- **Phase 3 — Cash Register reports.** Range‑ify the drawer: day‑end reconciliation over time, shift‑wise, variance trend, cashier attribution. (Directly answers "cash register we note daily should have reports.")
- **Phase 4 — Operations.** Discounts, voids/cancellations, complimentary, staff performance, covers/turnaround.
- **Phase 5 — Polish.** Item/HSN tax drill‑down, purchase summary, consumption/waste standalone, and **scheduled/emailed reports** (daily day‑end to owner — reuse the digest/WhatsApp rails).

---

## 6. Cross‑cutting notes

- **Plan gating:** analytics/pnl/shiftReports/inventory are already gated (`plans.js`). Operational sales reports (summary/items/payments) should be broadly available (owner ops need them); deep analytics stays Growth+.
- **Roles:** the **accountant** role is locked to `/reports/*` + `/expenses` — the hub is their whole world, so completeness matters.
- **Segments:** cafe/qsr emphasize item/category/payment/day‑part + cash; restro adds covers/turnaround/table; cloud‑kitchen adds channel/aggregator. The shell is shared; default report set can vary by segment.
- **Consistency guarantee:** all reports must reconcile with each other and with GST/drawer — same timezone helpers, same net‑of‑cancelled/internal rules (`internal.isInternal` excluded, as the existing tests enforce).

---

## 7. Decisions (locked 2026-07-05)

1. **Structure — enrich, keep separate.** Add the new reports **into the existing `ReportsLayout` hub** (alongside GST · P&L · Day Close · Expenses). **Analytics** and the **live Cash Register** stay as their own top‑level pages. → Cash‑register *reports* land under the hub's **Day Close** group (range‑ified); the live drawer stays on `/cash-register`.
2. **Priority — Sales first.** Phase 1–2 (Sales Summary + itemised sales) ship before cash‑register range reports.
3. **Scheduled — yes.** A **nightly day‑end report to the owner** (sales + cash) via WhatsApp/email, reusing the digest/WhatsApp rails. Deferred to the polish phase (after the in‑app reports exist).
4. **Export — CSV everywhere + PDF for official.** Every report exports CSV; polished PDF for GST · P&L · day‑end.

### Revised hub (enrich existing tabs)
```
Reports  (existing ReportsLayout — add groups, don't replace)
├── Sales      ← NEW (Phase 1–2): Summary(Z) · Trend · Hourly · Items · Categories · Product Mix · Payments · Channels
├── GST                     (have)
├── P&L                     (have)
├── Day Close  ← extend (Phase 3): + range cash reconciliation · shift-wise · variance trend · cashier
├── Expenses                (have)
└── Operations ← NEW (Phase 4): Discounts · Voids/Cancellations · Complimentary · Staff · Covers/Turnaround
```
Analytics (`/analytics`) and live Cash Register (`/cash-register`) unchanged and separate.
