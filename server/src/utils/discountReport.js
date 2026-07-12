import mongoose from 'mongoose';
import Order from '../models/Order.js';
import { LIVE_STATUSES } from './orderRollup.js';

export async function computeDiscountReport(restaurantId, { start, end }) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const base = { restaurantId: rid, createdAt: { $gte: start, $lt: end } };
  const [agg] = await Order.aggregate([
    { $match: base },
    {
      $facet: {
        disc: [
          { $match: { status: { $in: LIVE_STATUSES } } },
          {
            $group: {
              _id: null,
              discountTotal: { $sum: { $ifNull: ['$discountAmount', 0] } },
              discountedOrders: { $sum: { $cond: [{ $gt: [{ $ifNull: ['$discountAmount', 0] }, 0] }, 1, 0] } },
            },
          },
        ],
        cancelled: [
          { $match: { status: 'cancelled' } },
          { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: { $ifNull: ['$total', 0] } } } },
        ],
        refunded: [
          { $match: { 'payment.status': 'refunded' } },
          { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: { $ifNull: ['$total', 0] } } } },
        ],
      },
    },
  ]);
  const d = agg?.disc?.[0] || {};
  const c = agg?.cancelled?.[0] || {};
  const r = agg?.refunded?.[0] || {};
  const r2 = (n) => Math.round((n || 0) * 100) / 100;
  return {
    discountTotal: r2(d.discountTotal),
    discountedOrders: d.discountedOrders || 0,
    cancelledCount: c.count || 0,
    cancelledAmount: r2(c.amount),
    refundedCount: r.count || 0,
    refundedAmount: r2(r.amount),
  };
}
