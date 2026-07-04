export function expectedCash({ openingFloat = 0, sales = 0, deposits = 0, expenses = 0, withdrawals = 0 }) {
  return Math.round((Number(openingFloat) + Number(sales) + Number(deposits) - Number(expenses) - Number(withdrawals)) * 100) / 100;
}

export function sumDenominations(rows = []) {
  return rows.reduce((s, r) => s + (Number(r.note) || 0) * Math.max(0, Math.floor(Number(r.count) || 0)), 0);
}

// tone drives color + always pairs with a text label (never color alone).
export function varianceState(variance, tolerance = 50) {
  const v = Number(variance) || 0;
  if (Math.abs(v) <= tolerance) {
    if (v === 0) return { tone: 'positive', label: 'Tallies' };
    return { tone: 'warning', label: `${v < 0 ? 'Short' : 'Over'} ₹${Math.abs(v).toLocaleString('en-IN')} (within tolerance)` };
  }
  if (v < 0) return { tone: 'negative', label: `Short ₹${Math.abs(v).toLocaleString('en-IN')}` };
  return { tone: 'positive', label: `Over ₹${v.toLocaleString('en-IN')}` };
}
