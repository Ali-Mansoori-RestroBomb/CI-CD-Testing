// print-agent-desktop/src/hub/offerTiming.js

/**
 * Is this offer live right now?
 *
 * Copied verbatim from server/src/services/offerTiming.js — the same duplication, for
 * the same reason, as `orderCategories` in api.js and `businessToday` in businessDay.js:
 * the agent cannot import across the package boundary (no new dependency, nothing `pkg`
 * would bundle from a sibling package). Change one copy, change both.
 *
 * It cannot be resolved when the snapshot is BUILT and shipped as a flag. A snapshot
 * synced at 9am cannot know whether a 16:00–18:00 happy hour is live at 17:30, and
 * during an outage there is nothing to re-sync from — so the window has to be evaluated
 * here, at request time, exactly as the cloud's `listOffers` evaluates it per request.
 *
 * Times are IST, matching the cloud's own implementation (`dailyWindow` is stored as
 * minutes from midnight IST and `days` as IST weekdays, regardless of where the shop is).
 */
export function isOfferLiveNow(offer, now = new Date()) {
  // 1. Date-range gate. The snapshot carries these as ISO strings, not Dates, so they
  // are coerced here — the server copy compares real Dates straight out of Mongo.
  const startAt = offer.startAt ? new Date(offer.startAt) : null;
  const endAt = offer.endAt ? new Date(offer.endAt) : null;
  if (!startAt || !endAt) return false;
  if (!(startAt <= now && now <= endAt)) return false;

  // 2. Daily window gate (minutes from midnight, IST)
  if (offer.dailyWindow != null) {
    const { start, end } = offer.dailyWindow;
    if (Number.isFinite(start) && Number.isFinite(end)) {
      const mins = getISTMinutesOfDay(now);
      // Straight window (e.g. 16:00–18:00): start < end
      // Overnight window (e.g. 22:00–02:00): start > end
      const inWin = start <= end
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

const IST_TZ = 'Asia/Kolkata';

function getISTMinutesOfDay(date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: IST_TZ, hour12: false, hour: '2-digit', minute: '2-digit',
  }).formatToParts(date);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return h * 60 + m;
}

function getISTWeekday(date) {
  const dayStr = new Intl.DateTimeFormat('en-US', { timeZone: IST_TZ, weekday: 'short' }).format(date);
  const map = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return map[dayStr] ?? 0;
}
