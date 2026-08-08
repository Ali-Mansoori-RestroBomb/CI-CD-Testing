/**
 * Money arithmetic that does not leak binary floating point into a bill.
 *
 * A rupee amount is decimal; a JS number is binary. Values that are exact on a
 * receipt — 63.02, 142.85 — are not exact in binary, so ADDING them accumulates
 * error. Eight rounds of one Benne Podi bill summed to
 * ₹1209.9999999999998 on screen: every stored round total was a clean 2dp
 * value, and only the running sum was wrong.
 *
 * Round at every step where an amount is produced, not just where it is
 * displayed — a formatter hides the drift but still carries it into whatever
 * reads the value next.
 */

/** One rupee amount, to paise. The epsilon guards the .005 boundary. */
export function money(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

/**
 * Sum amounts and round ONCE at the end.
 *
 * @param {Array} rows
 * @param {(row: any) => number} [pick] read the amount off each row
 */
export function sumMoney(rows, pick) {
  const total = (rows || []).reduce((s, row) => {
    const v = Number(pick ? pick(row) : row);
    return s + (Number.isFinite(v) ? v : 0);
  }, 0);
  return money(total);
}
