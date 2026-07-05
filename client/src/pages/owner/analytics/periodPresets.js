const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Resolve a preset to a { from, to, granularity } window.
 * granularity 'day' = single day (Today/Yesterday); 'range' = multi-day (week/month).
 * `now` is injectable for testing.
 */
export function resolvePreset(preset, now = new Date()) {
  const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
  if (preset === 'today') { const t = iso(new Date(y, m, d)); return { from: t, to: t, granularity: 'day' }; }
  if (preset === 'yesterday') { const t = iso(new Date(y, m, d - 1)); return { from: t, to: t, granularity: 'day' }; }
  if (preset === 'week') {
    const dow = now.getDay(); const off = dow === 0 ? -6 : 1 - dow; // Monday start
    return { from: iso(new Date(y, m, d + off)), to: iso(new Date(y, m, d)), granularity: 'range' };
  }
  return { from: iso(new Date(y, m, 1)), to: iso(new Date(y, m, d)), granularity: 'range' };
}

/** Weekday name for a YYYY-MM-DD date (used in "vs last Sat"). */
export function weekdayName(ymd) {
  try { return new Date(`${String(ymd).slice(0, 10)}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'short' }); }
  catch { return ''; }
}
