import mongoose from 'mongoose';
import StockLog from '../../models/v2/StockLog.js';

/**
 * The one definition of "how much of this do we use". Count cadence seeding
 * (Slice 4) and reorder suggestions (Slice 6) both read it, so they agree by
 * construction (Part B spec §4.2), not by two copies of the same aggregation.
 *
 * Only `consumption` rows count. Consumption rows are signed: a sale is
 * negative and an Edit-panel give-back is positive. The SIGNED sum is the net
 * usage, and the magnitude is taken last. A window holding only give-backs
 * floors at 0; it never goes negative.
 */
export const USAGE_WINDOW_DAYS = 30;

export async function consumedOverWindow(restaurantId, { now = new Date(), days = USAGE_WINDOW_DAYS } = {}) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const since = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const rows = await StockLog.aggregate([
    { $match: { restaurantId: rid, type: 'consumption', createdAt: { $gte: since, $lte: now } } },
    { $group: { _id: '$ingredientId', units: { $sum: '$quantity' } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), Math.max(0, -r.units)]));
}

export async function averageDailyConsumption(restaurantId, { now = new Date(), days = USAGE_WINDOW_DAYS } = {}) {
  const total = await consumedOverWindow(restaurantId, { now, days });
  const out = new Map();
  for (const [id, units] of total) out.set(id, units / days);
  return out;
}
