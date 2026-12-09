# Bogus Punch (Internal / Complimentary Orders) — Design Spec

**Date:** 2026-07-04
**Status:** Approved (brainstorming) — pending implementation plan
**Scope:** A "Bogus punch" on Fast POS for food that goes out but isn't a sale — staff meals, complimentary dishes, tastings, owner/personal, remakes. It hits the kitchen and deducts inventory like a real order, but is kept entirely out of sales/revenue and instead tracked as internal data (count + cost + menu value), attributed to a staff member.

---

## 1. Concept

A **bogus punch** is a **whole-order internal punch**: every item on it is free, `total` is ₹0, and it never counts as a sale. It behaves like a real order for the **kitchen (KOT) and inventory (stock deduction / COGS)**, because the food was actually made — but it is excluded everywhere sales/revenue are counted, and surfaced only in a separate **Internal / Given-away** report.

Granularity is **whole-order only** (decided): a complimentary dish is its own separate bogus punch, never a free line mixed into a paid bill. (Per-item comp on a paid bill is explicitly out of scope.)

---

## 2. Data model

Add an `internal` sub-document to `Order` (`server/src/models/Order.js`):

```js
internal: {
  isInternal: { type: Boolean, default: false },
  reason: { type: String, enum: ['staff_meal', 'complimentary', 'tasting', 'owner', 'remake'] },
  staffId: { type: Schema.Types.ObjectId, ref: 'Staff', default: null }, // who it's for / who authorized
  staffName: { type: String, default: '' },                              // denormalized for reports
  costValue: { type: Number, default: 0 },   // Σ recipe COGS of the items (snapshot at punch)
  menuValue: { type: Number, default: 0 },   // Σ menu prices — retail value given away
}
```

A bogus order is created with:
- `internal.isInternal = true` + reason + staffId/staffName + costValue + menuValue.
- **`total: 0`**, `subtotal: 0`, `paymentMethod: null`, `payment.status: 'paid'` (nothing owed → never shows unpaid).
- Everything else (items, KOT, `status` flow, `orderType`) is a normal order.

**Reasons** (5, fixed enum): Staff meal · Complimentary · Tasting/Testing · Owner/Personal · Remake/Wastage.

**Value snapshots** are computed at punch time:
- `menuValue` = Σ (line price × qty) of the items (retail value given away).
- `costValue` = Σ recipe COGS per item (reuse the existing recipe-cost helper, e.g. `computeRecipeCost`); items with no recipe contribute 0.

---

## 3. Punch flow (Fast POS)

The Fast POS / take-order screen gains a **"Bogus punch"** button. Flow:
1. Staff builds the order (adds items) as normal.
2. Taps **Bogus punch** → a small sheet opens: **pick a reason** (chips: Staff meal / Complimentary / Tasting / Owner / Remake) + **pick the staff member** (searchable list from the Team/Staff records; required).
3. Taps **Punch** → order created with `internal.isInternal = true`, reason, staff, `total: 0`, costValue/menuValue snapshotted.
4. The order **prints a KOT** and **deducts inventory** exactly like a real order (existing `deductRecipeStock` runs — no change needed there).
5. **No settle/payment step** — it's free and already `paid`. In Kitchen/Orders views the order is tagged **"INTERNAL — \<reason\> · \<staff\>"** so nobody mistakes it for a paid order.

Who can bogus-punch: same roles that use Fast POS / take-order (owner / manager / supervisor / cashier). Reason + staff are both required to punch.

---

## 4. Excluded from sales (the critical requirement)

Everywhere sales/revenue is computed, add the filter **`internal.isInternal !== true`** (or equivalently, don't count `total: 0` internal orders). Affected surfaces:
- **Today's Report** (`todayReport.controller.js`) — revenue, order count, AOV, by-channel, by-payment, by-time-slot, top items.
- **Cash Register** (`shift.controller.js` — `getCurrentShift`, `closeShift`, `getDailyReport`) — cash sales, digital totals, the entries feed, in-all total.
- **Analytics / weekly digest** — any revenue/order aggregation.

Because a bogus order has `total: 0`, its ₹ never pollutes revenue sums even if missed — but the **count/AOV** would, so the explicit filter is required. Kitchen/KDS is intentionally **not** filtered (they still need to cook it).

---

## 5. Internal report (the new data)

A new **"Internal / Given away"** breakdown, over the same window as the report it sits in:
- **By reason:** count · cost (COGS) · menu value — e.g. *Staff meals: 8 dishes · ₹640 cost · ₹1,200 menu*.
- **By staff:** count · cost · menu value — e.g. *Ramesh: 5 · ₹400 · ₹750*.
- **Grand total given away today:** total cost + total menu value.

Placement: a block in the **Cash Register Daily Report** (`getDailyReport` + the `DailyReport` view), and a compact summary on the **dashboard Today's report**. Data source: aggregate `Order` where `internal.isInternal = true` in the window, grouped by `internal.reason` and `internal.staffId`, summing `internal.costValue` / `internal.menuValue` and counting dishes.

---

## 6. Edge cases & guardrails

- **Reason + staff required** — server rejects a bogus punch missing either.
- **Inventory always deducts** — a bogus punch is real consumption; no special-casing of `deductRecipeStock`.
- **No aggregator/PWA path** — bogus punches are staff-initiated on Fast POS only (not customer PWA, not Swiggy/Zomato).
- **Cancellation** — a cancelled bogus punch restores stock like any cancel and drops out of the internal report (cancelled excluded).
- **Void/refund** — N/A (₹0, nothing to refund).
- **Backwards compatible** — existing orders have `internal.isInternal` falsy → unaffected.

---

## 7. Testing

- **Server:** a bogus punch creates an order with `total: 0`, `internal.isInternal true`, reason/staff/cost/menu set; it deducts inventory; it is **excluded** from today-summary revenue/count and from cash-register sales; the internal report aggregates count/cost/menu by reason and by staff; missing reason/staff → 400.
- **Client:** the Bogus-punch button opens the reason+staff sheet; punch posts the internal payload; the order shows the INTERNAL tag; sales figures don't move; the internal report renders reason/staff rows.

---

## 8. Out of scope (future)

Per-item complimentary on a paid bill; customer-PWA-initiated comps; per-staff monthly limits/alerts on staff-meal spend; approval workflow for high-value comps.
