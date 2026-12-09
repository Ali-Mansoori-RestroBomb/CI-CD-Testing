# Give-aways & Offers Reports — Design

**Date:** 2026-07-21
**Status:** Approved (design), pending implementation plan
**Area:** `client/src/pages/owner` (Reports hub) + `server/src/controllers` + `server/src/services`

## Problem

The Daily Report and Master Register show internal / given-away punches by
**reason** and **by staff** ("who did it"), and a **by-dish** breakdown was added
in commit `5fd31d0d` (2026-07-19). But:

1. The by-dish breakdown is only reachable inside the printable Daily Report
   modal and the monthly Master Register — there is no range-flexible, prominent
   place to see *which dishes* are going out as give-aways.
2. There is **no offer-performance report** at all. Owners cannot see which
   offers are being used, what they cost in discounts, or what business they pull
   in — i.e. "which offer is going good".

## Goal

Add two focused tabs to the existing `/reports` hub:

- **Give-aways** — give-away totals broken down by dish, by staff, and by reason,
  over any date range.
- **Offers** — per-offer performance (redemptions, discount given, revenue,
  return per ₹1 of discount) over any date range, plus a list of configured
  offers that were **not** used in the period.

Both are **visibility only** — give-aways stay out of sales revenue; the offer
report is read-only analytics.

## Non-Goals

- No change to how give-aways or offers are *applied* (bogus-punch flow, offer
  eligibility engine, settle math) — reports are read-only over existing data.
- No new gating tier. These tabs sit inside the already-authenticated owner
  Reports hub, owner/manager only (matching Master Register).
- No new writes or schema changes — offer redemptions (all channels) are already
  logged in `OfferRedemption`.

## Context (existing building blocks)

- **Reports hub** already exists: `client/src/App.jsx` routes `/reports/*` to
  `ReportsLayout.jsx` with tabs Sales · GST · P&L · Day Close · Expenses ·
  Master Register. New tabs slot in here.
- **Date picker UX**: `ReportsSalesPage.jsx` uses presets (`today`, …,
  `this_month`) plus a custom `{ from, to }` range. Both new tabs reuse this
  pattern for consistency (extract a shared `<ReportDateRange>` control if the
  extraction is clean; otherwise replicate the small preset+custom UI).
- **Give-away aggregation** already exists in
  `server/src/controllers/shift.controller.js` (the `internal` block): reads
  `Order` where `internal.isInternal === true`, status ≠ `cancelled`, in a
  window, and produces `{ total:{count,cost,menu}, byReason[], byStaff[],
  byDish[] }`. The new endpoint reuses this exact logic over an arbitrary range.
- **Offer attribution** is already captured in a dedicated audit log:
  `OfferRedemption { restaurantId, offerId, orderId?, sessionId?, code, label,
  discountAmount, source: 'counter'|'session'|'customer'|'delivery', redeemedAt }`.
  Both the counter/takeaway/delivery settle paths (`order.controller.js`) **and**
  the dine-in bill-done path (`table.controller.js:1148`, `source:'session'`)
  call `recordRedemption(...)` — so every offer use, in every channel, is logged
  with its `offerId` and discount, for all history. No per-order-field scanning
  or schema change is needed.
- **Existing offer aggregation** lives at
  `server/src/utils/offerReport.js::computeOfferReport(restaurantId, { start, end })`
  (already unit-tested in `utils/__tests__/offerReport.test.js`, in production use
  by the group offers report). It groups `OfferRedemption` by `offerId` in a
  window, joins `Offer` for labels and `Order` for revenue, and returns rows of
  `{ offerId, label, type, code, redemptions, discountGiven, revenueOnOffer,
  aovWithOffer }`. The new single-store endpoint reuses this verbatim.

## Architecture

### Tab 1 — Give-aways (`/reports/giveaways`)

**Server:** `GET /restaurants/:rid/reports/giveaways` with either `?preset=<key>`
or `?from=YYYY-MM-DD&to=YYYY-MM-DD` (timezone-aware via `dateRangeInTZ`, matching
the other reports). Auth `requireOwnerOrManager`.

The give-away aggregation currently living inline in `shift.controller.js` is
extracted into a shared helper so both the shift report and this new endpoint use
one implementation:

```
server/src/services/giveawayReport.service.js
  buildGiveawayBreakdown(restaurantId, from, to)
    → { total: { count, cost, menu },
        byDish:   [{ name, qty, menu }],           // sorted by menu desc
        byStaff:  [{ staffName, count, cost, menu }],
        byReason: [{ reason, count, cost, menu }] }
```

`shift.controller.js` is refactored to call `buildGiveawayBreakdown` for its
`internal` block (behavior-preserving; existing `internalReport.test.js` must
still pass).

**Client:** `client/src/pages/owner/ReportsGiveawaysPage.jsx`
- Date-range control (shared with Sales).
- Header stat card: total given-away **menu value** + **cost** + punch count.
- Three panels: **By dish** (`name ×qty → menu`), **By staff**
  (`staffName ×count → menu (cost)`), **By reason** (`reason ×count → menu (cost)`).
- Empty state per panel ("None in this period").
- CSV export (mirrors existing report CSV helpers in `client/src/api/reports.js`).

### Tab 2 — Offers (`/reports/offers`)

**Server:** `GET /restaurants/:rid/reports/offers` with the same
`?preset` / `?from&to` contract. Auth `requireOwnerOrManager`. Implemented in
`server/src/services/offerReport.service.js`, which **reuses the existing tested
aggregation** `computeOfferReport(restaurantId, { start, end })` and adds the two
things it doesn't provide (return-per-rupee and the unused list):

```
buildOfferReport(restaurantId, start, end)
  → { rows: [{ offerId, label, code?, redemptions, discountGiven,
               revenue, returnPerRupee }],   // sorted by redemptions desc
      totals: { redemptions, discountGiven, revenue },
      unused: [{ offerId, label, code? }] }  // active offers with 0 use in range
```

Steps:
1. `const base = await computeOfferReport(restaurantId, { start, end })` — this
   already groups **all channels** (`OfferRedemption`, incl. `source:'session'`)
   by `offerId`, giving `redemptions`, `discountGiven`, and `revenueOnOffer`.
2. Map each base row to `{ offerId, label, code, redemptions, discountGiven,
   revenue: revenueOnOffer, returnPerRupee: discountGiven > 0 ?
   round2(revenueOnOffer / discountGiven) : null }`. Rows arrive sorted by the
   service; re-sort by `redemptions desc` defensively.
3. `totals` = column sums over `rows`.
4. `unused` = `Offer.find({ restaurantId, isActive: true })` minus every
   `offerId` present in `rows`, mapped to `{ offerId, label, code }`.

No new writes and no schema change — offer attribution (including dine-in) is
already logged in `OfferRedemption` by the existing `recordRedemption` calls.

Revenue note: `computeOfferReport` sums revenue from redemptions linked to an
`orderId`. Dine-in (`source:'session'`) redemptions contribute their
**redemptions and discount** accurately, but their revenue is order-linked only —
identical to how the existing group offers report already behaves, so behavior is
consistent platform-wide. Enhancing session revenue is a possible later
improvement, out of scope here.

**Client:** `client/src/pages/owner/ReportsOffersPage.jsx`
- Date-range control (shared with Sales).
- Header stat card: total offer orders + total discount given.
- Table sorted by redemptions: **Offer | Redemptions | Discount given |
  Revenue | Return/₹1**. Top row (most redemptions) visually highlighted.
- "Configured but unused this period" list below the table.
- Empty state ("No offers used in this period").
- CSV export.

### Shared / wiring

- `client/src/layouts/ReportsLayout.jsx` — add two tabs (`Give-aways`,
  `Offers`), `roles: ['owner', 'manager']`.
- `client/src/App.jsx` — add lazy routes `reports/giveaways`, `reports/offers`.
- `client/src/api/reports.js` — add `fetchGiveawayReport`,
  `downloadGiveawayReportCsv`, `fetchOfferReport`, `downloadOfferReportCsv`.
- Server routes registered alongside the existing report routes.

## Data flow

```
[Reports tab] → date preset/range
   → GET /reports/giveaways  → buildGiveawayBreakdown(rid, from, to)  → panels
   → GET /reports/offers     → buildOfferReport(rid, from, to)        → table
```

## Error handling

- Invalid/missing range → 400 `{ error }`, matching sibling report endpoints.
- Empty period → 200 with zeroed totals + empty arrays; client shows empty states
  (never an error).
- `returnPerRupee` divide-by-zero → `null` → `—`.
- Give-away/offer numbers never feed sales or drawer math — read-only.

## Testing

**Server (unit):**
- `giveawayReport.service.test.js` — dish/staff/reason grouping, range filter,
  cancelled excluded, cost/menu rounding.
- `offerReport.service.test.js` — counter grouping, dine-in session grouping,
  counter+dine-in merge by offerId and by label, cancelled excluded,
  divide-by-zero → null, `unused` list correctness.
- `shift.controller` internal block unchanged (existing `internalReport.test.js`
  green after the helper extraction).

**Client (render):**
- `ReportsGiveawaysPage` — data → three panels populate; empty states.
- `ReportsOffersPage` — data → sorted table + return/₹1 formatting + unused list;
  empty state.

## Known limitation

Offer **revenue** is summed from redemptions linked to an `orderId`, so dine-in
(`source:'session'`) redemptions count toward redemptions and discount accurately
but not toward revenue. This matches the existing group offers report exactly, so
it is consistent platform-wide; a session-revenue enhancement is possible later.
Offer counts, discount totals, and the unused list are accurate for **all
channels and all history** (offerId has always been logged in `OfferRedemption`).

## Deploy note

The by-dish give-away breakdown (commit `5fd31d0d`) is not yet on production; it
ships together with this work. **No migration and no schema change** — the
give-away report reads existing `Order.internal` fields and the offers report
reads the existing `OfferRedemption` log.
