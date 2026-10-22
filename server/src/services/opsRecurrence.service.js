/**
 * Does a task with this recurrence appear on this date?
 *
 * Pure: no database, no models, no clock. The date is always a 'YYYY-MM-DD'
 * business date in IST, matching how the rest of the product handles days.
 *
 * Recurrence answers WHICH DAYS. The task's `category` (the process's own
 * section — Opening/During/Closing by default, but owner-defined) answers
 * when in the day. Keeping them separate is what makes "deep clean every
 * Sunday at closing" two ordinary fields rather than a special case.
 */

export const RECURRENCE_KINDS = ['daily', 'weekly', 'monthly', 'interval'];

/** Parsed as UTC midnight so day arithmetic is whole days regardless of the
 *  process timezone. IST has no DST, so there is no hour to lose. */
function parseYmd(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  if (!m) return null;
  const [y, mo, da] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(y, mo - 1, da));
  // Date.UTC rolls impossible dates forward (Feb 30 -> Mar 2) rather than
  // failing, so shape-checking alone lets an impossible date silently return
  // another day's answer. Round-tripping is what actually rejects it.
  if (d.getUTCFullYear() !== y || d.getUTCMonth() !== mo - 1 || d.getUTCDate() !== da) return null;
  return d;
}

/**
 * True for a real calendar date in 'YYYY-MM-DD' form.
 *
 * Exposed so callers outside this file (the ops-today endpoint, for one) can
 * refuse an impossible date up front — '2026-02-30' round-trips through
 * `Date.UTC` as March 2nd, so a shape-only regex accepts it and would go on
 * to materialise and store a run for a date that never happened. Reuses
 * `parseYmd` rather than duplicating its round-trip check.
 */
export function isValidYmd(ymd) {
  return parseYmd(ymd) !== null;
}

export function appliesOn(recurrence, ymd) {
  const d = parseYmd(ymd);
  if (!d || !recurrence || !RECURRENCE_KINDS.includes(recurrence.kind)) return false;

  // A startDate holds the task back on every kind, not just interval.
  if (recurrence.startDate) {
    const start = parseYmd(recurrence.startDate);
    if (!start || d < start) return false;
  }

  if (recurrence.kind === 'daily') return true;

  if (recurrence.kind === 'weekly') {
    const days = Array.isArray(recurrence.daysOfWeek) ? recurrence.daysOfWeek : [];
    // Empty means NONE. Failing open would put the task on all seven days,
    // which is the opposite of what an empty selection means.
    return days.includes(d.getUTCDay());
  }

  if (recurrence.kind === 'monthly') {
    const days = Array.isArray(recurrence.daysOfMonth) ? recurrence.daysOfMonth : [];
    // Not clamped to the last day of the month: a task placed on the 31st
    // simply does not occur in September. Clamping would silently move a date
    // the owner chose. The builder warns instead.
    return days.includes(d.getUTCDate());
  }

  // interval
  const n = Number(recurrence.everyNDays);
  if (!Number.isInteger(n) || n < 1) return false;
  const start = parseYmd(recurrence.startDate);
  if (!start) return false;
  const diff = Math.round((d - start) / 86400000);
  return diff >= 0 && diff % n === 0;
}

/**
 * Today's business date, 'YYYY-MM-DD', in the outlet's own timezone.
 *
 * NOT `new Date().toISOString().slice(0, 10)` — that is the UTC date, and IST
 * runs 5h30 ahead of it. Between midnight and 05:30 IST the two disagree, so a
 * UTC default shows staff YESTERDAY's work and materialises recurring
 * instances against the wrong day. `OpsRun.date` has always been the IST
 * business date; this keeps tasks on the same clock.
 *
 * @param {string} [timeZone] IANA zone; defaults to the product's IST business day.
 * @param {Date} [now] injectable clock — the ONLY reason this parameter exists
 *   is so the boundary case can be asserted deterministically. A test that
 *   compares two live timezones passes or fails depending on the hour it runs
 *   at, which is worse than no test.
 */
export function todayYmd(timeZone = 'Asia/Kolkata', now = new Date()) {
  return now.toLocaleDateString('en-CA', { timeZone });
}

/**
 * The UTC instant (ms) of a LOCAL (IST) date + 'HH:mm'. With no time, the end of
 * that day, 23:59:59.999 IST. Callers treat a submission as late iff it is
 * strictly AFTER this instant.
 * Null when the date or time is unusable.
 */
export function dueInstantMs(ymd, time) {
  if (!isValidYmd(ymd)) return null;
  const [y, mo, d] = String(ymd).split('-').map(Number);
  const dayStart = Date.UTC(y, mo - 1, d) - 5.5 * 60 * 60 * 1000;
  if (time == null || time === '') return dayStart + 24 * 60 * 60 * 1000 - 1;
  const [h, m] = String(time).split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return dayStart + (h * 60 + m) * 60 * 1000;
}
