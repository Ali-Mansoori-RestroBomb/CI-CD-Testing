# Offers Report — count every discount, not just engine offers — Design

**Date:** 2026-07-29
**Status:** Approved (design)
**Scope:** Owner reporting — `Reports → Offers` (`/reports/offers`), single store. The chain/group offer report is explicitly out of scope.

## Problem

`Reports → Offers` reads only `OfferRedemption` rows, which are written solely when the
**offer engine** applies an offer (`offerRedemption.service.js`, called from order create and
settle). Every other way a restaurant gives money away is invisible:

- **Manual / preset discounts** at settle (`manualDiscount` on the session or the order)
- **Combo offers** (`Order.appliedCombos[]`)
- **Free bills** — the 90th-Customer promotion, which writes a 100% `manualDiscount`

Measured on production (July 2026), the report is materially wrong for every store, and
two stores see an empty report while actively discounting:

| Store | Report shows | Actually discounted |
|---|---|---|
| 9 Teas Cafe | ₹7,745 (120) | ₹12,419 (150 bills) |
| Sip & Kush | ₹1,506 (15) | ₹24,204 (51) |
| 9 Teas Virar | ₹1,964 (31) | ₹4,681 (57) |
| 9 Teas Vasai | ₹687 (12) | ₹1,903 (51) |
| KEBABJI | — | ₹1,326 (28) |
| K-Town | — | ₹320 (3) |

The owner's question is "where did my discounts go", and the page answering it omits
roughly half of them.

## Design

Rebase the report from `OfferRedemption` onto **Orders** — the same source the Master
Register's Discounts panel already uses (`computeDiscountReport`, `Order.discountAmount`
over `LIVE_STATUSES`). `Order.discountAmount` is documented as the total discount applied
to that order, with the session-level discount already distributed across a dine-in
session's orders, so it is the one field that reconciles to money actually forgone.

### Bucket split

For each live order in the window, its `discountAmount` splits into three parts:

| Bucket | Amount | Grouped by | Label |
|---|---|---|---|
| Offer | `appliedOffer.discountAmount` | `appliedOffer.offerId` | Offer label + code |
| Combo | Σ `appliedCombos[].discountAmount` | `appliedCombos[].offerId` | `Combo: <label>` |
| Manual | `discountAmount − offer − combo` (clamp ≥ 0) | `manualDiscount.name` | that name |

Free bills need no special case: the 90th-Customer promotion writes a 100% `manualDiscount`
named `90th Customer — FREE`, so it lands in the manual bucket already labelled.

Verified against production for 9 Teas Cafe, July 2026:
`₹10,406 total = ₹5,188 offer + ₹993 combo + ₹4,225 manual` across 221 orders.

### Accepted consequences

- **Offer figures change.** Today's ₹7,745 is redemption-time and includes cancelled bills;
  the new basis reports ₹5,188 — what was actually given away on live orders. In exchange
  the report's total now ties exactly to the Master Register's Discounts figure. They
  disagree today.
- **Revenue can count in two rows.** A bill carrying both an offer and a manual discount
  contributes its `total` to both rows. Discount amounts never double-count (the buckets
  partition `discountAmount`); only revenue is shared. The page carries a footnote saying so.

### Surfaces

- **New** `server/src/utils/discountBreakdown.js` → `computeDiscountBreakdown(restaurantId, { start, end })`
  returning `[{ key, kind: 'offer'|'combo'|'manual', offerId, label, code, redemptions, discountGiven, revenue }]`.
- `offerReport.service.js` `buildOfferReport` consumes it, keeping its existing shape:
  `returnPerRupee`, `totals`, and `unused` (configured-but-unused active offers, matched on
  offer-kind rows only).
- `ReportsOffersPage.jsx` gains a small kind tag per row (Offer / Combo / Manual) and the
  shared-revenue footnote. Column set is unchanged.
- `computeOfferReport` (OfferRedemption-based) is **left alone** — the chain/group report
  (`group.controller.js:328`) still uses it. Bringing chain onto the same basis is a
  follow-up, noted so the two are known to differ.

## Testing

- **Bucket split:** an order with only an offer, only a combo, only a manual discount, and
  one carrying all three → three rows with the right amounts, and Σ row discounts equals
  Σ `order.discountAmount`.
- **Free bill:** a 100% `manualDiscount` named `90th Customer — FREE` produces a manual row
  under that name with revenue ₹0.
- **Status filter:** cancelled/rejected orders contribute nothing.
- **Reconciliation:** total `discountGiven` equals `computeDiscountReport().discountTotal`
  over the same window — the property that makes the page trustworthy.
- **Unused:** an active offer with no rows still appears in `unused`; a manual-only period
  does not mark every offer used.
- Existing `offerReport.controller.test.js` / `offerReport.service.test.js` updated to the
  new basis; `utils/__tests__/offerReport.test.js` (chain basis) untouched.

## Non-goals

- No change to how discounts are recorded, or to `OfferRedemption` (still written; still the
  chain report's source).
- No per-bill drill-down — considered and deferred; this spec is about totals being right.

## Relationships

Shares its source of truth with the Master Register discounts panel ([[project-master-register]])
and reports on the promotion renamed in [[2026-07-29-register-report-polish-design]].
