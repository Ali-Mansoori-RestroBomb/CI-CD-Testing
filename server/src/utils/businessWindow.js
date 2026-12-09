import { dateRangeInTZ } from './dateRange.js';
import { businessDayOffsetMinutes } from './operatingHours.js';

/**
 * Resolve a [start, end) UTC window for `from`..`to` (YYYY-MM-DD) interpreted in the
 * OUTLET'S business day — its `settings.timezone` and `settings.businessDayStart`.
 * Use this whenever filtering/grouping orders by day so "per day" follows set hours.
 * Returns { tz, offset, start, end }; start/end are null when either date is missing.
 */
export function businessWindow(restaurant, from, to) {
  const tz = restaurant?.settings?.timezone || 'Asia/Kolkata';
  const offset = businessDayOffsetMinutes(restaurant);
  let start = null;
  let end = null;
  if (from && to) {
    start = dateRangeInTZ(String(from).slice(0, 10), tz, undefined, offset).start;
    end = dateRangeInTZ(String(to).slice(0, 10), tz, undefined, offset).end;
  }
  return { tz, offset, start, end };
}
