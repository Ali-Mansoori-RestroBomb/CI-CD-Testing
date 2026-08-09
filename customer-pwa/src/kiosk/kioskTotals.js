/**
 * Kiosk bill total, mirroring the server's `computeBill`.
 *
 * The kiosk quotes a price to an unattended customer and then the server creates
 * the order at its own figure, so the two must agree exactly. Rules copied from
 * `server/src/shared/billingMath.js`:
 *   - GST is charged on the base AFTER a loyalty redemption
 *   - the grand total is rounded to the nearest rupee
 *   - a tip is not a supply, so it sits outside the taxable base
 */
export function kioskBillTotals({ subtotal = 0, redeemAmount = 0, tip = 0, gstRatePercent = 0 } = {}) {
  const rate = Number(gstRatePercent) || 0;
  const taxable = Math.max(0, (Number(subtotal) || 0) - (Number(redeemAmount) || 0));
  const cgst = rate > 0 ? round2((taxable * (rate / 2)) / 100) : 0;
  const totalTax = round2(cgst * 2);
  return {
    rate,
    taxable,
    cgstAmount: cgst,
    sgstAmount: cgst,
    totalTax,
    grandTotal: Math.round(taxable + totalTax) + (Number(tip) || 0),
  };
}

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}
