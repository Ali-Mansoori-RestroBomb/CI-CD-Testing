const DAY_MS = 24 * 60 * 60 * 1000;

/** True when from/to are the same calendar day (YYYY-MM-DD prefix match). */
export function isSingleDay(from, to) {
  if (!from || !to) return false;
  return String(from).slice(0, 10) === String(to).slice(0, 10);
}

/**
 * Prior comparison window as YMD strings (fed to dateRangeInTZ so it's business-day + TZ aware).
 * Single day → same weekday last week; multi-day → the preceding same-length range.
 */
export function comparisonYmdRange(fromYmd, toYmd) {
  const f = new Date(`${String(fromYmd).slice(0, 10)}T00:00:00Z`);
  if (isSingleDay(fromYmd, toYmd)) {
    const p = new Date(f.getTime() - 7 * DAY_MS).toISOString().slice(0, 10);
    return { from: p, to: p };
  }
  const t = new Date(`${String(toYmd).slice(0, 10)}T00:00:00Z`);
  const spanDays = Math.round((t - f) / DAY_MS);
  const cmpTo = new Date(f.getTime() - DAY_MS);
  const cmpFrom = new Date(cmpTo.getTime() - spanDays * DAY_MS);
  return { from: cmpFrom.toISOString().slice(0, 10), to: cmpTo.toISOString().slice(0, 10) };
}

/**
 * The outlet's BUSINESS DAY (YYYY-MM-DD) that an order falls in — respects the outlet's
 * timezone and its business-day-start offset (so e.g. a 1 AM order counts to the prior
 * evening's business day when businessDayStart is 06:00).
 */
export function businessDayKey(date, timeZone, offsetMinutes = 0) {
  const shifted = new Date(new Date(date).getTime() - (Number(offsetMinutes) || 0) * 60000);
  return dayFormatter(timeZone).format(shifted);
}

/** Wall-clock hour (0–23) of an instant in the given timezone. */
export function localHour(date, timeZone) {
  const parts = hourFormatter(timeZone).formatToParts(new Date(date));
  return Number(parts.find((p) => p.type === 'hour').value) % 24;
}

// Building an Intl.DateTimeFormat is the expensive part; formatting with one is
// cheap. These run per session / per order in loops — getSmartAvgDining called
// localHour ~2,600 times on every /orders/active-by-table poll, which was 35% of
// the API's CPU in a lunch-time profile (2026-09-19). One formatter per timezone.
const dayFormatters = new Map();
const hourFormatters = new Map();

function dayFormatter(timeZone) {
  const key = timeZone || '';
  let f = dayFormatters.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    dayFormatters.set(key, f);
  }
  return f;
}

function hourFormatter(timeZone) {
  const key = timeZone || '';
  let f = hourFormatters.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', hourCycle: 'h23' });
    hourFormatters.set(key, f);
  }
  return f;
}
