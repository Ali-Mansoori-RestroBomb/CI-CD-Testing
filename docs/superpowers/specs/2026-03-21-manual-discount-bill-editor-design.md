# Manual Discount & Bill Item Editor

**Date:** 2026-03-21
**Status:** Approved

## Overview

Add the ability for owners and managers to apply ad-hoc discounts and edit bill items (void, adjust qty/price) when generating or reviewing a bill. This is separate from the existing offer/promo system — it's a manual override for situations like complaints, staff errors, or regular customer goodwill.

## Constraints
x
- Only owner and manager roles can use these features
- No discount caps — full trust in owner/manager judgment
- Discount is session-level (not per-order)
- Item edits are per-order-item with audit trail
- Customer sees the discount amount but not the internal reason
- Invoice PDF reflects adjusted values cleanly

## Data Model

### TableSession — new `manualDiscount` field

```javascript
manualDiscount: {
  type: { type: String, enum: ['percentage', 'fixed'] },
  value: Number,           // e.g., 10 (for 10%) or 100 (for ₹100)
  amount: Number,          // calculated ₹ amount actually discounted
  reason: String,          // enum: 'complaint', 'regular_customer', 'staff_error', 'festival', 'manager_discretion', 'other'
  reasonNote: String,      // freeform text (required when reason='other', optional otherwise)
  appliedBy: ObjectId,     // ref: 'User'
  appliedAt: Date,
  replacedOffer: Boolean,  // true if staff chose to replace existing offer discount
}
```

### Order items — new `billAdjustment` field on each item

```javascript
items: [{
  // ...existing fields (menuItem, name, quantity, price, priceVariant, etc.)
  billAdjustment: {
    originalQty: Number,       // snapshot before edit
    originalPrice: Number,     // snapshot before edit
    adjustedBy: ObjectId,      // ref: 'User'
    adjustedAt: Date,
    reason: String,            // enum: 'cancelled', 'wrong_qty', 'wrong_price', 'customer_complaint', 'other'
    reasonNote: String,        // freeform detail
    voided: Boolean,           // true = item fully removed from bill
  }
}]
```

No new models are created. Changes are additive to existing schemas.

## API Endpoints

### New Endpoints

**Apply/update manual discount:**
```
POST /api/v1/restaurants/:restaurantId/tables/:tableId/manual-discount
Auth: requireOwnerOrManager
Body: { type: 'percentage'|'fixed', value: Number, reason: String, reasonNote?: String, replaceOffer?: Boolean }
```
- Validates session is open
- Calculates `amount` from type/value against current session subtotal
- If offer discount exists and `replaceOffer` is not set, returns warning with offer details
- Stores snapshot with `appliedBy` and `appliedAt`

**Remove manual discount:**
```
DELETE /api/v1/restaurants/:restaurantId/tables/:tableId/manual-discount
Auth: requireOwnerOrManager
```
- Clears `manualDiscount` field from session

**Edit bill items:**
```
PATCH /api/v1/restaurants/:restaurantId/tables/:tableId/bill-items
Auth: requireOwnerOrManager
Body: { orderId: String, itemIndex: Number, action: 'void'|'editQty'|'editPrice', newQty?: Number, newPrice?: Number, reason: String, reasonNote?: String }
```
- Stores original values as snapshot in `billAdjustment`
- Updates item quantity/price or marks as voided
- Recalculates order subtotal

### Modified Endpoints

**`getTableBill()`** — updated calculation:
1. Sum order subtotals (using adjusted qty/prices, excluding voided items)
2. Subtract offer discounts (unless `replacedOffer` is true)
3. Subtract manual discount amount
4. Calculate GST on the discounted subtotal
5. Grand total = discounted subtotal + GST

**`buildInvoiceBuffer()` / `generateInvoicePdf()`** — add "Manager Discount" line before GST if manual discount exists. Voided items excluded. Adjusted items show final values only.

**`markBillDone()` / `closeSession()`** — no structural changes needed; discount is already persisted on session.

## Bill Calculation Order

```
1. Raw subtotal = sum of all order items (adjusted qty * adjusted price, skip voided)
2. Offer discount = sum of order.appliedOffer.discountAmount (skip if replacedOffer)
3. Subtotal after offers = raw subtotal - offer discount
4. Manual discount amount = calculated from type/value against subtotal-after-offers
5. Taxable value = subtotal after offers - manual discount amount
6. CGST = taxable value * (gstRatePercent / 2) / 100
7. SGST = taxable value * (gstRatePercent / 2) / 100
8. Grand total = taxable value + CGST + SGST
```

## Predefined Discount Reasons

| Key | Label |
|-----|-------|
| `complaint` | Customer Complaint |
| `regular_customer` | Regular Customer |
| `staff_error` | Staff Error |
| `festival` | Festival / Occasion |
| `manager_discretion` | Manager Discretion |
| `other` | Other (requires reasonNote) |

## Predefined Item Adjustment Reasons

| Key | Label |
|-----|-------|
| `cancelled` | Item Cancelled |
| `wrong_qty` | Wrong Quantity |
| `wrong_price` | Wrong Price |
| `customer_complaint` | Customer Complaint |
| `other` | Other (requires reasonNote) |

## UI — Dashboard (client/)

### Bill Management Modal

Triggered from TableMapPage when owner/manager clicks bill actions on an open table.

**Sections:**

1. **Bill Items** — list of all order items with:
   - Item name, qty, price, line total
   - Edit icon (pencil) per item — opens inline edit for qty/price with reason dropdown
   - Void icon (X) per item — strikes through, asks for reason
   - Voided items shown with strikethrough styling

2. **Manual Discount** — below items:
   - Type toggle: Percentage / Fixed
   - Value input
   - Reason dropdown (predefined list)
   - Note input (required for "Other", optional otherwise)
   - Warning banner if offer discount exists: "This session has an offer discount (₹X). Replace it or keep both?" with two action buttons

3. **Live Totals** — updates in real-time as edits happen:
   - Subtotal (after item adjustments)
   - Offer discount (if kept)
   - Manager discount
   - CGST / SGST
   - Grand total

4. **Actions:** Save Changes, Print Invoice, Mark Bill Done

### TableMap Indicator

Tables with a manual discount show a small discount badge/tag on the table card.

## UI — Customer PWA (customer-pwa/)

### BillView Changes

- New line if manual discount exists: "Manager Discount: -₹{amount}"
- Voided items excluded from display entirely
- Adjusted items show final qty/price only (no "was" values)
- No discount reason shown to customer

## Edge Cases

- **Discount on zero subtotal:** If all items are voided, discount is ₹0. Grand total is ₹0.
- **Percentage discount rounding:** Round to nearest rupee (Math.round).
- **Discount exceeds subtotal:** Cap discount amount at the subtotal. Grand total before GST cannot go below ₹0.
- **Session already closed:** Reject discount/edit requests on closed sessions.
- **Multiple edits to same item:** Each edit overwrites the previous `billAdjustment` (only latest snapshot kept — the original values are always preserved).
- **Offer + manual discount stacking:** When both kept, offer discount applies first, then manual discount on the remainder.

## Testing

- Unit tests for bill calculation with various discount/edit combinations
- API tests for auth (only owner/manager), validation, edge cases
- E2E: apply discount → verify bill total → print invoice → verify PDF has discount line
