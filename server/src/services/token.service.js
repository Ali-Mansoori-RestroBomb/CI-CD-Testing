import DailyCounter from '../models/DailyCounter.js';

/**
 * Get the next token number for a restaurant.
 * Uses atomic findOneAndUpdate with $inc for race-safe counter generation.
 * Token resets daily based on the restaurant's timezone.
 */
export async function getNextToken(restaurantId, timezone = 'Asia/Kolkata') {
  const now = new Date();
  const todayStr = now.toLocaleDateString('en-CA', { timeZone: timezone });

  const doc = await DailyCounter.findOneAndUpdate(
    { restaurantId, date: todayStr },
    { $inc: { counter: 1 } },
    { upsert: true, returnDocument: 'after' }
  );

  return doc.counter;
}
