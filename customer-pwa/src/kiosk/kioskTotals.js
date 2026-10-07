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
export function kioskBillTotals({ subtotal = 0, redeemAmount = 0, tip = 0, gstRatePercent = 0, charges = [] } = {}) {
  const rate = Number(gstRatePercent) || 0;
  // Preset charges ("Packaging 10%") are taxed with the items, added AFTER the
  // loyalty redeem comes off — same order as computeBill's taxableAmount.
  const chargesTotal = round2((charges || []).reduce((sum, c) => sum + (Number(c.amount) || 0), 0));
  const taxable = Math.max(0, (Number(subtotal) || 0) - (Number(redeemAmount) || 0)) + chargesTotal;
  const cgst = rate > 0 ? round2((taxable * (rate / 2)) / 100) : 0;
  const totalTax = round2(cgst * 2);
  const rounded = Math.round(taxable + totalTax);
  return {
    rate,
    taxable,
    chargesTotal,
    cgstAmount: cgst,
    sgstAmount: cgst,
    totalTax,
    // Exposed so the cart can show the rupee rounding as its own line instead of
    // leaving the customer to wonder why the parts do not sum to the total.
    roundOff: round2(rounded - (taxable + totalTax)),
    grandTotal: rounded + (Number(tip) || 0),
  };
}

/**
 * Preset charges the server adds to a kiosk order by itself. Same rule as
 * server/src/utils/presetCharges.js — change the two together: takeaway gets
 * 'takeaway' + 'all' presets, eat-here gets 'dine_in' + 'all'; a percent is taken
 * of the item subtotal and rounded to paise.
 *
 * @param {{name,type,value,autoApplyTo}[]} autoCharges  menu payload's autoCharges
 * @param {boolean} isTakeaway
 * @param {number} subtotal
 */
export function kioskPresetCharges(autoCharges, isTakeaway, subtotal) {
  const kind = isTakeaway ? 'takeaway' : 'dine_in';
  return (autoCharges || [])
    .filter((c) => c && (c.autoApplyTo === 'all' || c.autoApplyTo === kind))
    .map((c) => ({
      name: c.name,
      amount: c.type === 'percent' ? Math.round((Number(subtotal) || 0) * (Number(c.value) || 0)) / 100 : (Number(c.value) || 0),
    }));
}

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}
