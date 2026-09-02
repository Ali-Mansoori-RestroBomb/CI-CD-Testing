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
  const exemptSubtotal = items.reduce(
    (sum, it) => (it?.billAdjustment?.voided || !it?.taxExempt ? sum : sum + (Number(it.quantity) || 0) * (Number(it.price) || 0)),
    0,
  );
  const subtotal = Number(order.subtotal) || rawSubtotal;
  const discount = Number(order.discountAmount) || Number(order.appliedOffer?.discountAmount) || 0;
  const chargesTotal = (order.charges || []).reduce((sum, c) => sum + (Number(c.amount) || 0), 0);

  return gstOnBase({
    subtotal,
    exemptSubtotal,
    discount,
    chargesTotal,
    deliveryCharge: Number(order.deliveryCharge) || 0,
    storedTotal: order.total,
    gstRatePercent: rate,
  });
}

/**
 * The same split for a surface that holds loose numbers rather than an order doc —
 * a running spot bill, or a cart that has not been punched yet.
 *
 * `storedTotal` is the server's figure when one exists. Pass it and the returned
 * grandTotal matches the server exactly, with any drift landing in roundOff; omit
 * it (an unpunched cart) and the total is derived with the server's nearest-rupee
 * round. Returns null when the outlet has no GST configured.
 *
 * `exemptSubtotal` is the slice of `subtotal` (mineral water, an open item) that
 * carries no GST at all — mirrors shared/billingMath.js's computeBill(). It comes
 * OUT of the taxable base before the rate is applied, then gets added back to
 * grandTotal untaxed and undiscounted; leaving it out of the taxable base but
 * NOT adding it back would silently drop that item's price from the total
 * instead of just dropping its tax (see computeBill's own history — that was a
 * real bug caught building this).
 */
export function gstOnBase({
  subtotal = 0,
  exemptSubtotal = 0,
  discount = 0,
  chargesTotal = 0,
  deliveryCharge = 0,
  storedTotal,
  gstRatePercent,
} = {}) {
  const rate = Number(gstRatePercent) || 0;
  if (rate <= 0) return null;

  const exempt = Math.min(Number(exemptSubtotal) || 0, Number(subtotal) || 0);
  const taxableSubtotal = Math.max(0, (Number(subtotal) || 0) - exempt);
  const taxableValue = round2(Math.max(0, taxableSubtotal - (Number(discount) || 0)) + (Number(chargesTotal) || 0));
  const half = rate / 2;
  const cgstAmount = round2((taxableValue * half) / 100);
  const sgstAmount = cgstAmount;
  const totalTax = round2(cgstAmount + sgstAmount);

  const stored = Number(storedTotal);
  const delivery = Number(deliveryCharge) || 0;
  const grandTotal = Number.isFinite(stored) ? stored : Math.round(taxableValue + totalTax) + delivery + exempt;
  const roundOff = round2(grandTotal - (taxableValue + totalTax + delivery + exempt));

  return { taxableValue, exemptSubtotal: exempt, cgstPercent: half, sgstPercent: half, cgstAmount, sgstAmount, totalTax, roundOff, grandTotal };
}

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}
