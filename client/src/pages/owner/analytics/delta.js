/** Percentage change of current vs previous. pct null when previous is 0/undefined. */
export function deltaPct(current, previous) {
  const prev = Number(previous) || 0;
  if (prev === 0) return { pct: null, dir: 'flat' };
  const pct = Math.round(((Number(current) || 0) - prev) / prev * 100);
  return { pct, dir: pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat' };
}
