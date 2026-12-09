import DailyCounter from '../models/DailyCounter.js';
import { businessDayKey } from '../utils/analyticsPeriod.js';

/**
 * Get the next daily "Order #" token for a restaurant.
 * Atomic findOneAndUpdate with $inc → race-safe, gap-tolerant counter.
 *
 * The counter resets per BUSINESS day: the day key is computed in the outlet's
 * timezone with the `businessDayStart` offset applied (so orders placed after
 * midnight but before the business-day start stay on the same day — same rule
 * as the analytics/today-summary layer). Pass offsetMinutes = 0 for a plain
 * calendar-day reset.
 */
export async function getNextToken(restaurantId, timezone = 'Asia/Kolkata', offsetMinutes = 0) {
  const now = new Date();
  const todayStr = businessDayKey(now, timezone, offsetMinutes);

  const doc = await DailyCounter.findOneAndUpdate(
    { restaurantId, date: todayStr },
    { $inc: { counter: 1 } },
    { upsert: true, returnDocument: 'after' }
  );

  return doc.counter;
}

/**
 * Read the current day's order count for a restaurant WITHOUT incrementing —
 * used by close-day / shift reports to show "N orders today" consistent with
 * the highest Order # issued. Returns 0 when no orders have been placed yet.
 */
export async function getDailyOrderCount(restaurantId, timezone = 'Asia/Kolkata', offsetMinutes = 0) {
  const todayStr = businessDayKey(new Date(), timezone, offsetMinutes);
  const doc = await DailyCounter.findOne({ restaurantId, date: todayStr }).lean();
  return doc?.counter || 0;
}
