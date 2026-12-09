# Settlement-Based Revenue Recognition

**Status:** approved, not built
**Date:** 2026-08-30
**Pilot:** Jalaram Kathiyawadi

## 1. Why this spec

Today, every revenue surface (Dashboard's Today's Report, Reports → Sales,
Analytics, the Orders page summary) counts an order toward "sales" the
moment it is punched, regardless of whether the table has ever been paid.
A running table shows up in today's sales the instant the first item is
ordered, and a table punched at 11:50 PM that is still open at 12:30 AM
counts entirely on the day it was opened — even if the bill isn't settled
for hours.

Jalaram wants revenue recognized at **settlement**, not at punch: a running
table contributes nothing to any total until its bill is marked paid, and
once paid, the whole bill is dated by *when it was settled*, not when it
was opened. A table punched at 11:50 PM and settled at 12:30 AM the next
day counts entirely as the new day's business.

## 2. The mechanism

`Order.payment.status === 'paid'` is already the one field that means
"settled," consistently, for every order type:

- Dine-in: `markBillDone` (`table.controller.js`) bulk-stamps
  `payment.status: 'paid'` and `payment.paidAt` onto every Order in the
  session, atomically, in one update.
- Dine-in online prepay: `verifyPayment` / the gateway webhook
  (`payment.controller.js`) stamp the same two fields, on the same
  per-order or per-session basis.
- Counter / takeaway / delivery: `settleCounterOrder`
  (`order.controller.js`) stamps the same two fields on the order.

`order.controller.js` already carries this exact definition in a comment
above the cancel-password gate: *"An order is 'settled' if
`order.payment.status === 'paid'`..."* — this spec reuses that existing
concept, it does not invent a new one.

Because `payment.paidAt` is stamped identically across every round of a
bill in one atomic update, it needs none of the "candidate bill-keys, then
re-verify across the whole bill" complexity that `resolveBillKeysInWindow`
(`orderRollup.js`) needed for creation-time attribution — a plain match on
`payment.paidAt` falling in the window is correct by construction. Rounds
still need collapsing into bills via the existing `BILL_KEY_EXPR` /
`billKeyAddFields` (session-based), which is an orthogonal concern
(one table, several rounds, one bill) that stays exactly as it is today.

**New shared match, used everywhere a surface below currently uses
`resolveBillKeysInWindow`'s output or a plain `status ∈ LIVE_STATUSES` +
`createdAt` window:**

```js
{
  ...matchNoDate,           // restaurantId, isPlaceholder/isDummy/internal exclusions
  status: { $in: LIVE_STATUSES },  // keep as a belt-and-suspenders exclusion of cancelled/rejected
  'payment.status': 'paid',
  'payment.paidAt': { $gte: start, $lt: end },
}
```

## 3. Scope — every order type

Applies uniformly to dine-in, counter, takeaway, and delivery. A counter
order paid at punch time (Fast POS "pay now") already gets
`payment.paidAt ≈ createdAt`, so this changes nothing observable for that
flow — it only changes behavior for orders that stay open before being
paid.

## 4. What changes, surface by surface

### 4.1 Dashboard — Today's Report
`todaySummary.js`: `totals`, `byChannel`, `byPayment`, `topItems` facets
switch their base match to the new settled+paidAt-window match (replacing
`resolveBillKeysInWindow`'s bill-key pre-resolution for these facets).

`todayReport.controller.js`: `hourly` and `byTimeSlot` switch from
bucketing by `createdAt` hour to bucketing by `payment.paidAt` hour, with
the same settled gate — "sales by hour" now means "money collected in that
hour," consistent with the headline number. `byZone` gets the same gate.

**Unchanged:** `deliveryStats` stays keyed on `delivery.deliveredAt`
(an operational fulfillment metric, not revenue). `coversEstimate`
(session `startedAt`) and `serviceSpeed` (session `endedAt`, turnaround)
are operational, not sales — untouched.

### 4.2 Reports → Sales
`salesReport.service.js`: `baseMatch`/`liveMatch` — used by all 8 report
functions (summary, trend, hourly, items, category, payments, channels,
zones) — replaced with the new settled+paidAt-window match. `salesTrend`
and `salesHourly` bucket by `payment.paidAt`, not `createdAt`.

### 4.3 Analytics
`analytics.controller.js`: every handler (`getOverview`, `getRevenue`,
`getDishes`, `getCustomerSegments`, `getSizeBreakdown`, `getUpsellStats`,
`getDishProfitability`, `getMenuMatrix`, `getPurchaseSuggestions`) currently
matches `status ∈ ['served','delivered']` against `createdAt`, with no
bill-key collapsing — a pre-existing gap, unrelated to this request, found
during investigation: a 3-round table counts as 3 orders here, unlike the
other 3 surfaces. Bundled into this pass per approval:
- Add the settled gate (`payment.status: 'paid'`), window on
  `payment.paidAt` instead of `createdAt`.
- Adopt `BILL_KEY_EXPR`/`billKeyAddFields` (`orderRollup.js`) so a
  multi-round table collapses to one bill here too, matching Dashboard /
  Sales / Orders page.
- Leave the `status` set as `['served','delivered']` (narrower than
  `LIVE_STATUSES`) — that's Analytics' existing, deliberate definition of
  "a completed order" for behavioral analysis, unrelated to settlement.

### 4.4 Orders page summary
`ordersSummary` (`order.controller.js`): `totals`/`byKind` facets switch to
the new settled+paidAt-window match.

**Unchanged, deliberately:** the order **list** itself, `actionAgg` (the
`to_settle`/`to_serve`/etc. action-needed buckets), and every KDS/kitchen
view. Staff keep full operational visibility into running orders — only
the summary money figures at the top stop counting an order until it's
paid.

### 4.5 `closeSession` — mislabeled button, fixed in this pass
`TablesPage.jsx`'s "Close session" button is labeled **"Close session
(mark bill paid)"**, but `closeSession` (`table.controller.js`) only sets
`TableSession.endedAt` — it never stamps `payment.status`. Harmless today
(revenue counts at punch time regardless of settle path); becomes a real
under-counting bug once revenue counts on settlement, since a table closed
this way would silently vanish from every report forever despite staff
believing they'd marked it paid. Fixed per approval: `closeSession` now
also stamps `TableSession.payment.status: 'paid'` (+ `paidAt`) and bulk-
stamps the same onto every Order in the session, mirroring `markBillDone`'s
existing pattern minus the split-tender UI (this button takes no payment
breakdown, so it stamps a single `manual`-method payment for the session
total — same fallback `markBillDone` itself uses when no split is given).

**Not touched:** the idle-timeout auto-close and full-cancel auto-close
paths (`cron.service.js`, `order.controller.js`) — both only ever fire on
sessions with zero billable orders, so there is nothing to mark paid.
Table-merge close (`closedBy: 'merge'`) is not a payment event either — the
orders move to the target session, which is settled independently.

## 5. Non-goals

- No schema changes to `Order.status` or `TableSession.endedAt` semantics.
- No change to cancelled/rejected order handling — already excluded via
  `LIVE_STATUSES` / the narrower Analytics status set, orthogonal to this.
- No change to the idle-timeout or full-cancel auto-close paths (§4.5).
- No retroactive backfill of historical data — this changes how future
  queries are computed, not stored data. A restaurant's historical reports
  for already-settled bills are unaffected (their `payment.paidAt` already
  reflects when they were actually settled).

## 6. Testing

Every touched aggregation gets a test pinning: a running (unpaid) table
contributes zero to totals; the same table contributes its full amount
once settled, dated by `payment.paidAt`'s business day, not `createdAt`'s.
Specifically:
- A table punched at 11:50 PM (day N) and settled at 12:30 AM (day N+1)
  appears entirely in day N+1's totals, not day N's, on all 4 surfaces.
- A table punched and settled same-day is unaffected (existing behavior).
- Fast POS "pay now" counter orders are unaffected (paidAt ≈ createdAt).
- `closeSession` now stamps `payment.status: 'paid'` and the closed
  session's orders show up in sales; a regression test confirms the old
  behavior (silently uncounted forever) is gone.
- Analytics: a 3-round table now counts as 1 bill, not 3, matching the
  other 3 surfaces; unsettled orders excluded the same as elsewhere.
