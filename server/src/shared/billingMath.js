/**
 * Pure billing math — no Mongoose, no I/O. Identical results required across
 * cloud, relay, and client. Single source of truth for tax computation.
 *
 * Input shape:
 *   items: [{ name, qty, unitPrice, taxExempt? }]
 *   gstRatePercent: number (e.g. 5)
 *   manualDiscount: null | { type: 'flat'|'percent', value: number, reason: string }
 *   offerDiscounts: [{ name, amount }]
 */
export function computeBill({
  items = [],
  gstRatePercent = 0,
  manualDiscount = null,
  offerDiscounts = [],
  charges = [],
} = {}) {
  let subtotal = 0;
  let taxableSubtotal = 0;
  let exemptSubtotal = 0;
  for (const it of items) {
    const line = Number(it.qty) * Number(it.unitPrice);
    subtotal += line;
    if (it.taxExempt) exemptSubtotal += line;
    else taxableSubtotal += line;
  }
  subtotal = round2(subtotal);
  taxableSubtotal = round2(taxableSubtotal);
  exemptSubtotal = round2(exemptSubtotal);

  const offerDiscountAmount = round2(
    offerDiscounts.reduce((sum, o) => sum + Number(o.amount || 0), 0)
  );

  const afterOffers = Math.max(0, taxableSubtotal - offerDiscountAmount);

  let manualDiscountAmount = 0;
  if (manualDiscount) {
    if (manualDiscount.type === 'flat') {
      manualDiscountAmount = Math.min(afterOffers, round2(manualDiscount.value));
    } else if (manualDiscount.type === 'percent') {
      manualDiscountAmount = round2((afterOffers * Number(manualDiscount.value)) / 100);
    }
  }

  const chargesTotal = round2(
    charges.reduce((sum, c) => sum + Number(c.amount || 0), 0)
  );

  const taxableAmount = Math.max(0, round2(afterOffers - manualDiscountAmount)) + chargesTotal;
  const gstAmount = round2((taxableAmount * Number(gstRatePercent)) / 100);
  // An exempt line (mineral water at fixed MRP, a typed open item) is billed at
  // its full price with no discount and no GST — it is not part of the taxable
  // base above, so its value has to be added back in here or it silently drops
  // out of the customer's total instead of just dropping out of the tax.
  const exactGrand = taxableAmount + gstAmount + exemptSubtotal;
  const grandTotal = Math.round(exactGrand);
  const roundOff = round2(grandTotal - exactGrand);

  return {
    subtotal,
    exemptSubtotal,
    offerDiscountAmount,
    manualDiscountAmount,
    chargesTotal,
    taxableAmount,
    gstAmount,
    roundOff,
    grandTotal,
  };
}

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}
