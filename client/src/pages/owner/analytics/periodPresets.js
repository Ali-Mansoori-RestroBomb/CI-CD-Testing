const iso = (d) => d.toISOString().slice(0, 10);

/**
 * Resolve a preset to a { from, to, granularity } window, anchored on `todayYmd`
 * (YYYY-MM-DD) — the outlet's BUSINESS day (see utils/businessDay.businessToday),
 * NOT the calendar date, so late-night hours resolve to the right day. Math is on
 * the ymd string in UTC so it never drifts with the browser timezone.
 * granularity 'day' = single day (Today/Yesterday); 'range' = multi-day (week/month).
 */
export function resolvePreset(preset, todayYmd) {
  const ymd = /^\d{4}-\d{2}-\d{2}/.test(String(todayYmd || ''))
    ? String(todayYmd).slice(0, 10)
    : new Date().toISOString().slice(0, 10);
  const [Y, M, D] = ymd.split('-').map(Number);
  const base = new Date(Date.UTC(Y, M - 1, D));
  if (preset === 'today') { return { from: ymd, to: ymd, granularity: 'day' }; }
  if (preset === 'yesterday') { const t = iso(new Date(Date.UTC(Y, M - 1, D - 1))); return { from: t, to: t, granularity: 'day' }; }
  if (preset === 'week') {
    const dow = base.getUTCDay(); const off = dow === 0 ? -6 : 1 - dow; // Monday start
    return { from: iso(new Date(Date.UTC(Y, M - 1, D + off))), to: ymd, granularity: 'range' };
  }
  return { from: iso(new Date(Date.UTC(Y, M - 1, 1))), to: ymd, granularity: 'range' };
}

/** Weekday name for a YYYY-MM-DD date (used in "vs last Sat"). */
export function weekdayName(ymd) {
  try { return new Date(`${String(ymd).slice(0, 10)}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'short' }); }
  catch { return ''; }
}
