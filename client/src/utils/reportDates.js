/**
 * Pure date helpers for the dashboard report date picker.
 * All inputs/outputs are 'YYYY-MM-DD' strings — calendar math only, no timezone.
 * "today" is always supplied by the caller (server-resolved in restaurant TZ).
 */

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

export function addDaysStr(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + n);
  return dt.toISOString().slice(0, 10);
}
export function startOfWeekStr(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const back = (dt.getUTCDay() + 6) % 7; // days since Monday (Mon=0 … Sun=6)
  dt.setUTCDate(dt.getUTCDate() - back);
  return dt.toISOString().slice(0, 10);
}
export function startOfMonthStr(ymd) {
  return `${ymd.slice(0, 8)}01`;
}
export function endOfMonthStr(ymd) {
  const [y, m] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
export function diffDaysInclusive(fromYmd, toYmd) {
  const a = Date.parse(`${fromYmd}T00:00:00Z`);
  const b = Date.parse(`${toYmd}T00:00:00Z`);
  return Math.round((b - a) / 86400000) + 1;
}

export function labelForRange(from, to) {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  if (from === to) return `${fd} ${MONTHS[fm - 1]} ${fy}`;
  if (fd === 1 && to === endOfMonthStr(from) && fy === ty && fm === tm) return `${MONTHS[fm - 1]} ${fy}`;
  if (fy === ty && fm === tm) return `${fd}–${td} ${MONTHS[fm - 1]} ${fy}`;
  if (fy === ty) return `${fd} ${MONTHS[fm - 1]} – ${td} ${MONTHS[tm - 1]} ${fy}`;
  return `${fd} ${MONTHS[fm - 1]} ${fy} – ${td} ${MONTHS[tm - 1]} ${ty}`;
}

const PRESET_META = {
  today:      { unit: 'day',       label: 'Today' },
  yesterday:  { unit: 'day',       label: 'Yesterday' },
  this_week:  { unit: 'week',      label: 'This week' },
  this_month: { unit: 'month',     label: 'This month' },
  last_7:     { unit: 'rolling7',  label: 'Last 7 days' },
  last_30:    { unit: 'rolling30', label: 'Last 30 days' },
};
export const PRESETS = Object.keys(PRESET_META);

export function presetToSelection(preset) {
  const m = PRESET_META[preset];
  return { kind: 'preset', preset, unit: m.unit, label: m.label };
}
export const DEFAULT_SELECTION = presetToSelection('today');

/**
 * Step the current selection by one unit. Anchored on the server-resolved window
 * (`resolved.from`/`resolved.to`). Never returns a window past `today` (clamps `to`,
 * or returns null for a pure-future single-day step).
 */
export function stepSelection(sel, resolved, today, dir) {
  const unit = sel?.unit || 'day';
  const { from, to } = resolved;
  let nf, nt;

  switch (unit) {
    case 'week': {
      nf = startOfWeekStr(addDaysStr(from, 7 * dir));
      nt = addDaysStr(nf, 6);
      break;
    }
    case 'month': {
      const pivot = dir < 0 ? addDaysStr(startOfMonthStr(from), -1) : addDaysStr(endOfMonthStr(from), 1);
      nf = startOfMonthStr(pivot);
      nt = endOfMonthStr(pivot);
      break;
    }
    case 'rolling7':  { nf = addDaysStr(from, 7 * dir);  nt = addDaysStr(to, 7 * dir);  break; }
    case 'rolling30': { nf = addDaysStr(from, 30 * dir); nt = addDaysStr(to, 30 * dir); break; }
    case 'custom': {
      const span = diffDaysInclusive(from, to);
      nf = addDaysStr(from, span * dir);
      nt = addDaysStr(to, span * dir);
      break;
    }
    case 'day':
    default: {
      nf = addDaysStr(from, dir);
      nt = nf;
      break;
    }
  }

  if (nf > today) return null;          // whole window is in the future
  if (nt > today) nt = today;           // clamp the tail to today
  if (nf === nt) return { kind: 'day', date: nf, unit, label: labelForRange(nf, nf) };
  return { kind: 'range', from: nf, to: nt, unit, label: labelForRange(nf, nt) };
}
