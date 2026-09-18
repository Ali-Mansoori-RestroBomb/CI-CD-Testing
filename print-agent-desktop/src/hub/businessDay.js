// print-agent-desktop/src/hub/businessDay.js

/**
 * The outlet's current business day, as "YYYY-MM-DD".
 *
 * A THIRD copy of a rule that already exists twice: server/src/utils/operatingHours.js
 * and client/src/utils/businessDay.js (`businessToday`). Copied rather than shared for
 * the same reason `orderCategories` is copied into api.js — the agent cannot import
 * across the server/client/agent package boundary (no new dependency, nothing `pkg`
 * would bundle from a sibling package). Change one copy, change all three.
 *
 * It matters here because the hub's per-device reference counter resets per BUSINESS
 * day, not per calendar day: a bar whose day starts at 17:00 must not renumber its
 * tills at midnight, in the middle of its busiest hour, and hand two different orders
 * the same slip reference.
 *
 * Deliberately no "derive the start from operating hours" fallback — the client copy's
 * own comment records the bug that caused (an explicit "00:00" read as falsy, so the
 * two sides disagreed about "today" all night). Explicit `settings.businessDayStart`,
 * else midnight.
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

/** Minutes past midnight at which this outlet's business day starts. */
export function businessDayOffsetMinutes(restaurant) {
  const explicit = parseTimeToMinutes(restaurant?.settings?.businessDayStart);
  return explicit != null ? explicit : 0;
}

/** YYYY-MM-DD of the current business day for the outlet (timezone + offset aware). */
export function businessToday(restaurant, now = new Date()) {
  const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const offset = businessDayOffsetMinutes(restaurant);
  const shifted = new Date(now.getTime() - offset * 60000);
  try {
    return shifted.toLocaleDateString('en-CA', { timeZone: tz }); // 'YYYY-MM-DD'
  } catch {
    // A snapshot carrying a timezone this Node build's ICU does not know must not
    // throw out of a punch — the agent process also does every store's printing and
    // has no uncaughtException handler. Fall back to the machine's own local date:
    // the counter PC sits in the shop, so it is the same day in practice.
    return shifted.toLocaleDateString('en-CA');
  }
}
