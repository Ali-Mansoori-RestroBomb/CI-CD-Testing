/**
 * Client mirror of the server's business-day boundary logic (see
 * server/src/utils/operatingHours.js). Report/period pickers must anchor "today"
 * on the BUSINESS day, not the calendar date — otherwise a late-night outlet
 * (e.g. one whose day starts at 17:00) asks for the wrong day after midnight and
 * gets an empty/future window.
 */

/** "HH:MM" → minutes past midnight, or null. */
function parseTimeToMinutes(s) {
  if (typeof s !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** Earliest opening time across non-closed operating-hours days, or null. */
function deriveOffsetFromHours(restaurant) {
  const hours = restaurant?.settings?.operatingHours;
  if (!Array.isArray(hours) || hours.length === 0) return null;
  let min = null;
  for (const h of hours) {
    if (h?.closed) continue;
    const o = parseTimeToMinutes(h.opens);
    if (o == null) continue;
    if (min == null || o < min) min = o;
  }
  return min;
}

/**
 * Minutes past midnight at which the outlet's business day starts.
 * Explicit non-midnight businessDayStart wins; else derive from operating hours;
 * else 00:00. Matches server businessDayOffsetMinutes.
 */
export function businessDayOffsetMinutes(restaurant) {
  const explicit = parseTimeToMinutes(restaurant?.settings?.businessDayStart);
  if (explicit != null && explicit !== 0) return explicit;
  const derived = deriveOffsetFromHours(restaurant);
  if (derived != null) return derived;
  return explicit ?? 0;
}

/** YYYY-MM-DD of the current business day for the outlet (tz + offset aware). */
export function businessToday(restaurant, now = new Date()) {
  const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const offset = businessDayOffsetMinutes(restaurant);
  const shifted = new Date(now.getTime() - offset * 60000);
  return shifted.toLocaleDateString('en-CA', { timeZone: tz }); // 'YYYY-MM-DD'
}
