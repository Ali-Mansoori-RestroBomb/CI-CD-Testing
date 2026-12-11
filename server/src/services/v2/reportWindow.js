import Restaurant from '../../models/Restaurant.js';
import { dateRangeInTZ } from '../../utils/dateRange.js';
import { businessDayOffsetMinutes } from '../../utils/operatingHours.js';

export const MAX_REPORT_DAYS = 366;
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const bad = (message) => Object.assign(new Error(message), { status: 400 });

// Fix round 1, minor #2: the regex above accepts the SHAPE of a date, not
// whether it exists — '2026-02-30' parses and rolls forward to March. A
// round trip through Date catches that: a real calendar date always reads
// back out the same string it went in as.
//
// Fix round 2, M2: an out-of-range month or day (13, 00, or a day > 31)
// makes Date.parse return NaN rather than rolling forward — calling
// .toISOString() on `new Date(NaN)` throws RangeError, which has no
// .status and reaches handleReportError as an uncaught 500. Check for NaN
// first so every unreal date takes the same 400 path.
const isRealDate = (x) => {
  const parsed = Date.parse(`${x}T00:00:00Z`);
  return !Number.isNaN(parsed) && new Date(parsed).toISOString().slice(0, 10) === x;
};

export function validateYmdRange(from, to) {
  if (!YMD.test(String(from || '')) || !YMD.test(String(to || ''))) throw bad('Pick a start and an end date');
  if (!isRealDate(from) || !isRealDate(to)) throw bad('Pick a start and an end date');
  if (from > to) throw bad('The start date is after the end date');
  const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;
  if (!Number.isFinite(days)) throw bad('Pick a start and an end date');
  if (days > MAX_REPORT_DAYS) throw bad('Pick a range of a year or less');
}

/** Same day boundary as P&L (D9): outlet timezone + business-day start. */
export async function reportWindow(restaurantId, from, to) {
  validateYmdRange(from, to);
  const restaurant = await Restaurant.findById(restaurantId).select('settings').lean();
  const timezone = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const offset = businessDayOffsetMinutes(restaurant);
  const { start } = dateRangeInTZ(from, timezone, undefined, offset);
  const { end } = dateRangeInTZ(to, timezone, undefined, offset);
  return { from, to, start, end, timezone };
}
