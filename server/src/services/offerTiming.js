/**
 * offerTiming.js
 *
 * Shared helper: is an offer live RIGHT NOW?
 *
 * Checks (in order):
 *  1. Date range: offer.startAt <= now <= offer.endAt
 *  2. If offer.dailyWindow is set: IST minutes-of-day must fall in [start, end)
 *     — supports overnight wrap (start > end)
 *  3. If offer.days is set (non-empty): IST weekday (0=Sun..6=Sat) must be in the list
 *
 * No DB calls. Pure computation. Safe to call at high frequency.
 *
 * @param {object} offer - Mongoose lean doc or plain object
 * @param {Date}   [now] - Defaults to new Date() (injectable for tests)
 * @returns {boolean}
 */
export function isOfferLiveNow(offer, now = new Date()) {
  // 1. Date-range gate
  if (!(offer.startAt <= now && now <= offer.endAt)) return false;

  // 2. Daily window gate (minutes from midnight, IST)
  if (offer.dailyWindow != null) {
    const { start, end } = offer.dailyWindow;
    if (Number.isFinite(start) && Number.isFinite(end)) {
      const mins = getISTMinutesOfDay(now);
      // Straight window (e.g. 16:00–18:00): start < end
      // Overnight window (e.g. 22:00–02:00): start > end
      const inWin =
        start <= end
          ? mins >= start && mins < end
          : mins >= start || mins < end;
      if (!inWin) return false;
    }
  }

  // 3. Days-of-week gate (IST weekday, 0=Sun..6=Sat)
  if (Array.isArray(offer.days) && offer.days.length > 0) {
    const dow = getISTWeekday(now);
    if (!offer.days.includes(dow)) return false;
  }

  return true;
}

// ---------------------------------------------------------------------------
// IST helpers (no external deps — Intl is available in Node 18+)
// ---------------------------------------------------------------------------

const IST_TZ = 'Asia/Kolkata';

/**
 * Returns the number of minutes since midnight IST for a given Date.
 * e.g. 16:45 IST → 1005
 */
function getISTMinutesOfDay(date) {
  // Intl.DateTimeFormat gives us the hour and minute in IST
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: IST_TZ,
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(date);

  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return h * 60 + m;
}

/**
 * Returns the IST weekday for a given Date: 0=Sun, 1=Mon, …, 6=Sat.
 */
function getISTWeekday(date) {
  const dayStr = new Intl.DateTimeFormat('en-US', {
    timeZone: IST_TZ,
    weekday: 'short',
  }).format(date);

  const map = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return map[dayStr] ?? 0;
}
