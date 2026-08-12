import Ingredient from '../../models/v2/Ingredient.js';
import { dateRangeInTZ } from '../../utils/dateRange.js';

/** Days after which a cadence comes due again. `daily` is handled separately. */
const INTERVAL_DAYS = { weekly: 7, monthly: 30 };
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * `now`, as the 'YYYY-MM-DD' the outlet's own calendar reads it — the shape
 * `dateRangeInTZ`'s `raw` param requires (see dateRange.js:5: 'YYYY-MM-DD' for
 * the daily case). en-CA is the same trick gstReport.service.js's
 * `fmtDateInTZ` uses to get zero-padded ISO order straight out of Intl.
 */
export function ymdInTZ(date, timeZone) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date);
}

/**
 * Is this ingredient due to be counted right now? — spec §4.2.
 *
 * Showing only what is due is the single biggest adoption lever in the spec:
 * it turns a 200-row nightly ritual into 8-15 rows. Everything else about the
 * register is secondary to staff actually finishing it.
 *
 * `daily` is a BUSINESS-day question, not a 24-hour one. A restaurant closing
 * at 1am counts "today" by its own calendar, so this compares business days in
 * the outlet's zone (via dateRangeInTZ) rather than subtracting timestamps.
 * `weekly`/`monthly` ARE genuine elapsed-time questions, so those two stay a
 * plain day-count subtraction on purpose.
 *
 * @param {{countCadence?: string, lastCountedAt?: Date|null}} ingredient
 * @param {Date} now
 * @param {string} timeZone - IANA zone, e.g. 'Asia/Kolkata'
 */
export function isDue(ingredient, now, timeZone) {
  const cadence = ingredient?.countCadence || 'weekly';
  if (cadence === 'never') return false;

  const last = ingredient?.lastCountedAt ? new Date(ingredient.lastCountedAt) : null;
  if (!last) return true;

  if (cadence === 'daily') {
    // dateRangeInTZ's `raw` is a calendar string, not a Date — pass the
    // business-day the outlet reads `now` as, in its own zone.
    const { start } = dateRangeInTZ(ymdInTZ(now, timeZone), timeZone);
    return last < start;
  }

  const days = INTERVAL_DAYS[cadence] ?? INTERVAL_DAYS.weekly;
  return now.getTime() - last.getTime() >= days * DAY_MS;
}

/**
 * Every active ingredient this outlet owes a count on, ordered by where it
 * physically sits then by name — spec §4.3, so counting is one pass per shelf.
 * Legacy sorts by category, which sends staff round the kitchen once per
 * category.
 *
 * The cadence filter runs in JS rather than in the query because `daily`
 * depends on a timezone-resolved business-day boundary; the candidate set is
 * one outlet's ingredient list, so the cost is trivial.
 *
 * @param {string|ObjectId} restaurantId
 * @param {{ now?: Date, timeZone?: string }} opts
 * @returns {Promise<Array<object>>}
 */
export async function dueIngredients(restaurantId, { now = new Date(), timeZone = 'Asia/Kolkata' } = {}) {
  const all = await Ingredient.find({ restaurantId, isActive: true })
    .select('name unit location countCadence lastCountedAt stock cost')
    .lean();

  return all
    .filter((ing) => isDue(ing, now, timeZone))
    .sort((a, b) =>
      String(a.location || 'unassigned').localeCompare(String(b.location || 'unassigned')) ||
      String(a.name).localeCompare(String(b.name)));
}
