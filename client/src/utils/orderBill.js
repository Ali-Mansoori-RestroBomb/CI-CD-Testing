/**
 * Display-only decomposition of a single order's bill.
 *
 * The authoritative money lives on the server (`shared/billingMath.js` →
 * `sessionBill.service.js`), and `order.total` is what it decided. This helper
 * does NOT recompute that total — it explains it, deriving the taxable base and
 * the CGST/SGST split and letting `roundOff` absorb whatever is left over. The
 * headline figure therefore always matches the server, even for legacy orders
 * whose stored total predates a settings change.
 *
 * Returns null when the outlet has no GST configured, so callers can skip the
 * tax rows entirely rather than print "CGST 0.0%" lines.
 */
export function orderGstBreakdown(order, gstRatePercent) {
  const rate = Number(gstRatePercent) || 0;
  if (!order || rate <= 0) return null;

  const items = order.items || [];
  const rawSubtotal = items.reduce(
    (sum, it) => (it?.billAdjustment?.voided ? sum : sum + (Number(it.quantity) || 0) * (Number(it.price) || 0)),
    0,
  );
  const subtotal = Number(order.subtotal) || rawSubtotal;
  const discount = Number(order.discountAmount) || Number(order.appliedOffer?.discountAmount) || 0;
  const chargesTotal = (order.charges || []).reduce((sum, c) => sum + (Number(c.amount) || 0), 0);
  const deliveryCharge = Number(order.deliveryCharge) || 0;

  const taxableValue = round2(Math.max(0, subtotal - discount) + chargesTotal);
  const half = rate / 2;
  const cgstAmount = round2((taxableValue * half) / 100);
  const sgstAmount = cgstAmount;
  const totalTax = round2(cgstAmount + sgstAmount);

  const total = Number(order.total);
  // A stored total is the source of truth when present; otherwise derive one.
  const grandTotal = Number.isFinite(total) ? total : Math.round(taxableValue + totalTax + deliveryCharge);
  const roundOff = round2(grandTotal - (taxableValue + totalTax + deliveryCharge));

  return {
    taxableValue,
    cgstPercent: half,
    sgstPercent: half,
    cgstAmount,
    sgstAmount,
    totalTax,
    roundOff,
    grandTotal,
  };
}

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}
