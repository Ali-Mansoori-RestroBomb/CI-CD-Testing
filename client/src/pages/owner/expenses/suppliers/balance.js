/**
 * A supplier balance for display. Positive = we owe them; negative = we paid
 * ahead, so "₹-30" reads as "₹30 advance".
 */
export function balanceLabel(n, prefix = '₹') {
  const v = Math.round(Number(n) || 0);
  return v < 0 ? `${prefix}${Math.abs(v).toLocaleString('en-IN')} advance` : `${prefix}${v.toLocaleString('en-IN')}`;
}
