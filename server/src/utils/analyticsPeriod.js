const DAY_MS = 24 * 60 * 60 * 1000;

/** True when from/to are the same calendar day (YYYY-MM-DD prefix match). */
export function isSingleDay(from, to) {
  if (!from || !to) return false;
  return String(from).slice(0, 10) === String(to).slice(0, 10);
}

/**
 * Prior comparison range. Single day → same weekday last week (shift both -7d).
 * Multi-day → the same-length range immediately before `from`.
 */
export function comparisonRange(from, to) {
  const f = new Date(from);
  const t = new Date(to);
  if (isSingleDay(from, to)) {
    return {
      from: new Date(f.getTime() - 7 * DAY_MS).toISOString(),
      to: new Date(t.getTime() - 7 * DAY_MS).toISOString(),
    };
  }
  const span = t.getTime() - f.getTime();
  const cmpTo = new Date(f.getTime() - 1);
  const cmpFrom = new Date(cmpTo.getTime() - span);
  return { from: cmpFrom.toISOString(), to: cmpTo.toISOString() };
}
