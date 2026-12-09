// server/src/utils/operatingHours.js
import { parseTimeToMinutes } from './serviceSlots.js';

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function tzNow(now, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return { dow: DOW.indexOf(get('weekday')), minutes: parseInt(get('hour'), 10) * 60 + parseInt(get('minute'), 10) };
}

function entryFor(hours, dow) {
  return hours.find((h) => Number(h.dayOfWeek) === dow) || null;
}

export function isRestaurantOpen(restaurant, now = new Date()) {
  const hours = restaurant?.settings?.operatingHours;
  if (!Array.isArray(hours) || hours.length === 0) return true; // no hours = always open
  const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const { dow, minutes } = tzNow(now, tz);

  const today = entryFor(hours, dow);
  if (today && !today.closed) {
    const o = parseTimeToMinutes(today.opens);
    const c = parseTimeToMinutes(today.closes);
    if (o != null && c != null) {
      const open = o <= c ? (minutes >= o && minutes < c) : (minutes >= o); // overnight tail is tomorrow
      if (open) return true;
    }
  }
  // yesterday's overnight tail (e.g. yesterday 17:00-02:00, now 01:00)
  const y = entryFor(hours, (dow + 6) % 7);
  if (y && !y.closed) {
    const o = parseTimeToMinutes(y.opens);
    const c = parseTimeToMinutes(y.closes);
    if (o != null && c != null && o > c && minutes < c) return true;
  }
  return false;
}

export function nextOpenTime(restaurant, now = new Date()) {
  const hours = restaurant?.settings?.operatingHours;
  if (!Array.isArray(hours) || hours.length === 0) return null;
  const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const { dow, minutes } = tzNow(now, tz);
  for (let i = 0; i < 8; i++) {
    const e = entryFor(hours, (dow + i) % 7);
    if (!e || e.closed) continue;
    const o = parseTimeToMinutes(e.opens);
    if (o == null) continue;
    if (i === 0 && minutes >= o) continue; // today's open already passed
    return e.opens;
  }
  return null;
}

/**
 * Earliest opening time (minutes past midnight) across all non-closed operating-hours
 * days — a stable single boundary for "the business day". Returns null when no usable
 * hours are configured. Overnight venues (opens 17:00, closes 02:00) yield 17:00, so
 * their late-night orders roll into the same day they opened.
 */
export function deriveBusinessDayOffsetFromHours(restaurant) {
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
 * Minutes-past-midnight at which the outlet's "business day" starts, used to bucket
 * orders/sales into the right day (Orders, Dashboard, Reports, analytics, tokens…).
 *
 * SINGLE deterministic source: the explicit `settings.businessDayStart` — whatever
 * the owner sets (any start time; the business day runs from there to the same time
 * next day, so overnight venues like 17:00→17:00 work too). Defaults to 00:00
 * (calendar day) when unset.
 *
 * There is intentionally NO implicit "derive from operating hours" fallback here: that
 * ambiguity meant two code versions could compute different day-keys for the same
 * instant, which split the daily Order # into parallel counters. `businessDayStart`
 * is now the one knob — the same logic applies to every store regardless of its value.
 * (`deriveBusinessDayOffsetFromHours` remains only to seed businessDayStart for legacy
 * stores in the one-time freeze migration.)
 */
export function businessDayOffsetMinutes(restaurant) {
  const explicit = parseTimeToMinutes(restaurant?.settings?.businessDayStart);
  return explicit != null ? explicit : 0;
}
