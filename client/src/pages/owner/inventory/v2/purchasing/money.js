/** Rupees for the supplier ledger screens: ₹1,250 / ₹12.5 / -₹300. */
export const money = (n) => {
  const v = Number(n || 0);
  return `${v < 0 ? '-' : ''}₹${Math.abs(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
};
