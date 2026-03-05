import mongoose from 'mongoose';
import Order from '../models/Order.js';

/**
 * Get order counts per menu item for the last 7 days (served/delivered).
 * @param {string} restaurantId - Restaurant ID
 * @returns {Promise<Map<string, number>>} Map of menuItemId (string) -> order count
 */
export function getBestsellerOrderCounts(restaurantId) {
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  return Order.aggregate([
    {
      $match: {
        restaurantId: new mongoose.Types.ObjectId(restaurantId),
        status: { $in: ['served', 'delivered'] },
        createdAt: { $gte: sevenDaysAgo },
      },
    },
    { $unwind: '$items' },
    { $group: { _id: '$items.menuItemId', orderCount: { $sum: '$items.quantity' } } },
    { $sort: { orderCount: -1 } },
    { $limit: 10 },
  ]).then((rows) => {
    const byId = new Map();
    rows.forEach((r) => byId.set((r._id || r).toString(), r.orderCount || 0));
    return byId;
  });
}
