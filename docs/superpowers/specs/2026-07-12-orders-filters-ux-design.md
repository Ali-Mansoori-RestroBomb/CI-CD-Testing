# Orders Page — Filters + UX Redesign

**Date:** 2026-07-12
**Status:** Design (approved)

## Problem

The Orders page filtering is scattered (channel tabs + a status dropdown + date preset +
search, in separate rows) and offers no way to filter by **what needs doing** or by
**payment / discount / source**. An operator can't quickly see "orders needing approval",
"ready to hand out", or "still to settle", and there's no active-filter feedback.

## Goal & Non-Goals

**Goal:** comprehensive, discoverable Orders filtering — action-oriented buckets +
payment/discount/source dimensions — in one clean, mobile-friendly filter bar with clear
active-filter feedback.

**Non-goals:** no change to the orders list/merge logic; no new pages. Backend touched
only where the server can't already express a filter (the `discounted` case).

## Backend (server already supports most of this)

`listOrders` already accepts `status` (comma → `$in`), `scope`/`orderType`, `source`
(comma → `$in`), `paymentStatus` ('paid'|'unpaid'), `search`, date. Additions:

1. **`listOrders`** — new `discounted=true` query → `filter.discountAmount = { $gt: 0 }`.
2. **`ordersSummary`** — add a `countsByAction` aggregation over the date window (internal
   punches excluded, no live-status filter so it sees every status):
   - `needs_approval` = `status: pending_approval`
   - `in_kitchen` = `status ∈ {received, preparing}`
   - `ready` = `status: ready`
   - `out_for_delivery` = `status: out_for_delivery`
   - `to_settle` = `status ∈ {served, delivered}` AND `payment.status ≠ paid` (matches the
     `paymentStatus=unpaid` list filter)
   - `cancelled` = `status ∈ {cancelled, rejected}`
   Counts are raw-order counts (action items act on orders, not merged bills).

## Client (`OrdersPage.jsx` + small sub-components)

### Filter state
Existing: `typeTab` (channel), `statusFilter`, `datePreset`, `search`. Add: `paymentFilter`
('' | 'paid' | 'unpaid'), `discountedOnly` (bool), `sourceFilter` ('' | 'direct' | 'swiggy'
| 'zomato'). All feed the list query (`paymentStatus`, `discounted`, `source`). `statusFilter`
may hold a comma-separated value (for action presets); the server already splits it.

### Action bar (headline)
A row of tappable **count chips** under the title, from `summary.countsByAction`:
`Needs approval` · `In kitchen` · `Ready` · `Out for delivery` · `To settle` ·
`Cancelled`. Each is a **preset** that sets the underlying filters (e.g. Needs approval →
`statusFilter=pending_approval`; To settle → `paymentFilter=unpaid` +
`statusFilter=served,delivered`). A chip renders "active" when the current filters match
its preset; tapping an active chip clears it. `Needs approval` styled attention-red when > 0.

### Filter bar
One responsive bar: channel tabs (with `countsByTab` badges) · date preset · **Payment**
(All/Paid/Unpaid) · **Discounted** toggle · **Source** (All/Direct/Swiggy/Zomato — rendered
only when `restaurant.integrations?.dyno` / aggregator is enabled) · full **Status**
dropdown (precise picks) · search (moves here from the header on desktop, stays reachable).

### Active-filter chips + Clear all
Below the bar, a row of removable chips for every non-default filter (status, payment,
discounted, source, channel≠all, date≠today) + a **Clear all** that resets everything.
Shows exactly what's applied.

### Empty state
Filter-aware copy: "No {activeFilterLabel} orders for this range." instead of a generic
blank.

### Sub-components (keep OrdersPage readable — it's already large)
- `OrdersActionBar.jsx` — the action count chips (props: counts, active preset, onSelect).
- `OrdersFilterChips.jsx` — active-filter chips + Clear all (props: filters, onClear/onClearAll).
Filter controls (selects/toggle) stay inline in OrdersPage's bar.

## Testing
- Server: `ordersSummary` returns `countsByAction` with the right per-bucket counts from a
  seeded mix (pending_approval / preparing / ready / served-unpaid / cancelled); `listOrders`
  `discounted=true` returns only orders with `discountAmount > 0`.
- Client: `OrdersActionBar` renders counts + fires the right preset on tap and shows the
  active chip; `OrdersFilterChips` lists applied filters and Clear all fires. A pure
  `presetForFilters(state)` / `filtersForPreset(preset)` mapping helper is unit-tested so
  chip↔filter round-trips are correct.

## Rollout
Additive. One small `listOrders` param + one `ordersSummary` facet; the rest is client.
No env/migration change. Real inline-SVG icons only (no emoji).
