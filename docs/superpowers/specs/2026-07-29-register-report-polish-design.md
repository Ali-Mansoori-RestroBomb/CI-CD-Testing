# Register Report Polish — CASH labels + merged give-away ledger — Design

**Date:** 2026-07-29
**Status:** Approved (design)
**Scope:** Owner finance reporting — the Daily Report CASH block and the give-away breakdown on both surfaces that render it.

## Problem

Two readability defects the owner hit while reading a real day's report:

1. **"Total cash in hand" now means two different numbers.** Two-pool cash accounting
   ([[2026-07-28-two-pool-cash-source-design]], implemented `49e6a778` / `d8d12e42`) introduced a
   *cumulative* "Total cash in hand" on the Master Register — every day's cash, ever. The Daily
   Report's CASH block has used the same words since long before that for a *single day's expected
   drawer*. Same label, different magnitude, on adjacent screens.

2. **Give-aways are shown as three disconnected tables.** "Internal / given away" (by reason),
   "Given away — by dish", and "By staff" are three independent aggregations over the same internal
   orders. Each answers one axis and none answers the question the owner actually asks: *who gave
   what away, and why.* A report showing `Anita Patel ₹379` and `Pasta in Pink Sauce ₹279` never
   states that Anita is the one who gave away the pasta.

## Design

### 1. CASH block relabel (`DailyReport.jsx`)

Label-only. No math, no server change, no new field.

| Now | After |
|---|---|
| `Total cash in hand` (bold, computed) | `Total` |
| `Cash in drawer (counted)` | `Cash in hand` |

`Short cash` / `Excess cash` and the extended 9 Teas rows (`Drawer (float kept for tomorrow)`,
`Cash to bank`, gated on `flags.dailyReportBankOut`) are untouched.

"Total" is the computed expected line; "Cash in hand" is the physical count. The word "total" no
longer collides with the cumulative pool, and the counted row now names what the owner is holding.

Other surfaces already read unambiguously (`Expected` / `Counted` on Master Register,
`Counted` in `CloseDrawerSheet`) and are left alone.

### 2. Merged give-away ledger

One table, grouped by give-away **ticket** — the unit the punch actually happened in — replacing the
three tables on both surfaces.

```
INTERNAL / GIVEN AWAY (NOT SALES)
Anita Patel · Staff meal                     ₹379
    Pasta in Pink Sauce ×1                   ₹279
    Omelette ×1                              ₹100
Unknown · Staff meal                         ₹280
    Omelette ×1                              ₹100
    Cappuccino ×1                            ₹180
─────────────────────────────────────────────────
Total given away  (cost ₹0)                  ₹659
```

**Server** (`giveawayReport.service.js`) — one additive field on `buildGiveawayBreakdown`:

```js
lines: [{ orderId, at, staffName, reason, cost, menu, items: [{ name, qty, menu }] }]
```

sorted by `menu` desc. `byReason` / `byStaff` / `byDish` and `total` stay exactly as they are —
they are covered by existing tests and consumed by code this change does not touch.

Cost stays **per ticket** (`internal.costValue` is recorded per order and is not allocatable across
dish lines), so it is rendered on the ticket header and the Total row only, never per dish. Menu
value per dish line is `price × qty`, already computed today for `byDish`.

**Client A — `DailyReport.jsx`:** the three tables become one, rendered from `lines`. Ticket header
row is `Staff · Reason` with the ticket's menu value; dish rows are indented beneath it. Block
still hides entirely when `total.count === 0`.

**Client B — `ReportsGiveawaysPage.jsx`:** the three-panel grid becomes the same ledger. This page
is range-based (default this month), so each ticket header additionally carries its date/time. The
dark total strip stays. CSV export changes from three stacked sections to flat lines:
`Date, Staff, Reason, Dish, Qty, Menu value`.

## Testing

- **Server:** extend `giveawayReport.service.test.js` — `lines` groups by order with correct
  `staffName` / `reason` / `cost` / `menu` and per-dish `qty`+`menu`; excluded orders (cancelled,
  non-internal, out-of-window) produce no lines; empty window returns `lines: []`. Existing
  `byDish`/`byStaff`/`byReason` assertions must still pass unchanged.
- **Client:** `DailyReport.test.jsx` — CASH block renders `Total` and `Cash in hand` and no longer
  renders `Total cash in hand` / `Cash in drawer`; a two-ticket `internal.lines` fixture renders one
  table with both ticket headers and their dish rows, and the by-dish/by-staff table headings are
  gone. `ReportsGiveawaysPage.test.jsx` — ledger renders from `lines`; existing total-strip
  assertions still pass.

## Non-goals

- No change to how give-aways are recorded, costed, or to the internal-punch flow.
- No change to the CASH block's arithmetic, the drawer variance, or the two-pool aggregation.
- No pagination on the give-away ledger — give-aways are low-volume and the report is bounded by
  its date range.

## Relationships

Follows [[2026-07-28-two-pool-cash-source-design]] (whose vocabulary forced the relabel) and shares
surfaces with the Master Register give-away leak panels.
