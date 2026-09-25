/**
 * Date-range presets for the Reports screen.
 *
 * All arithmetic is on local calendar dates (no time-of-day, no timezone
 * conversion) — the server does the outlet-timezone/business-day work
 * (spec D9); this file only turns a preset key into the YYYY-MM-DD pair the
 * report endpoints take as `from`/`to`.
 */
export const PRESETS = ['today', 'yesterday', 'this_week', 'this_month', 'last_month'];
export const PRESET_LABEL = { today: 'Today', yesterday: 'Yesterday', this_week: 'This week', this_month: 'This month', last_month: 'Last month' };

const pad = (n) => String(n).padStart(2, '0');
export const ymdLocal = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function presetRange(key, today = new Date()) {
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const day = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  switch (key) {
    case 'yesterday': { const y = day(t, -1); return { from: ymdLocal(y), to: ymdLocal(y) }; }
    case 'this_week': { const back = (t.getDay() + 6) % 7; return { from: ymdLocal(day(t, -back)), to: ymdLocal(t) }; }
    case 'this_month': return { from: ymdLocal(new Date(t.getFullYear(), t.getMonth(), 1)), to: ymdLocal(t) };
    case 'last_month': return {
      from: ymdLocal(new Date(t.getFullYear(), t.getMonth() - 1, 1)),
      to: ymdLocal(new Date(t.getFullYear(), t.getMonth(), 0)),
    };
    default: return { from: ymdLocal(t), to: ymdLocal(t) };
  }
}
