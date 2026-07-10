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

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function tzNow(now, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return { dow: DOW.indexOf(get('weekday')), minutes: parseInt(get('hour'), 10) * 60 + parseInt(get('minute'), 10) };
}
const entryFor = (hours, dow) => hours.find((h) => Number(h.dayOfWeek) === dow) || null;

/**
 * Is the outlet open right now per its operating hours? Mirrors the server
 * (utils/operatingHours.isRestaurantOpen), including overnight windows (opens
 * 17:00, closes 02:00) via the previous day's tail. No hours configured = always open.
 */
export function isRestaurantOpen(restaurant, now = new Date()) {
  const hours = restaurant?.settings?.operatingHours;
  if (!Array.isArray(hours) || hours.length === 0) return true;
  const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const { dow, minutes } = tzNow(now, tz);
  const today = entryFor(hours, dow);
  if (today && !today.closed) {
    const o = parseTimeToMinutes(today.opens);
    const c = parseTimeToMinutes(today.closes);
    if (o != null && c != null) {
      const open = o <= c ? (minutes >= o && minutes < c) : (minutes >= o);
      if (open) return true;
    }
  }
  const y = entryFor(hours, (dow + 6) % 7); // yesterday's overnight tail
  if (y && !y.closed) {
    const o = parseTimeToMinutes(y.opens);
    const c = parseTimeToMinutes(y.closes);
    if (o != null && c != null && o > c && minutes < c) return true;
  }
  return false;
}

/** YYYY-MM-DD of the current business day for the outlet (tz + offset aware). */
export function businessToday(restaurant, now = new Date()) {
  const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const offset = businessDayOffsetMinutes(restaurant);
  const shifted = new Date(now.getTime() - offset * 60000);
  return shifted.toLocaleDateString('en-CA', { timeZone: tz }); // 'YYYY-MM-DD'
}
