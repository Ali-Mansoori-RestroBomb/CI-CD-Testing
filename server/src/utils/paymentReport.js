import mongoose from 'mongoose';
import Order from '../models/Order.js';
import { LIVE_STATUSES } from './orderRollup.js';
import { tenderProjectStages } from './paymentTender.js';

const METHOD_KEYS = ['cash', 'upi', 'card', 'online', 'unpaid'];
const SOURCE_KEYS = ['direct', 'swiggy', 'zomato', 'other'];

function emptyByMethod() {
  return {
    cash: { orders: 0, revenue: 0 },
    upi: { orders: 0, revenue: 0 },
    card: { orders: 0, revenue: 0 },
    online: { orders: 0, revenue: 0 },
    unpaid: { orders: 0, revenue: 0 },
  };
}

function emptyBySource() {
  return { direct: 0, swiggy: 0, zomato: 0, other: 0 };
}

const r2 = (n) => Math.round((n || 0) * 100) / 100;

export async function computePaymentMixReport(restaurantId, { start, end }) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const base = {
    restaurantId: rid,
    createdAt: { $gte: start, $lt: end },
    status: { $in: LIVE_STATUSES },
  };
  const [agg] = await Order.aggregate([
    { $match: base },
    {
      $facet: {
        byMethod: [
          ...tenderProjectStages(),
          {
            $group: {
              _id: '$__tenders.method',
              orders: { $sum: 1 },
              revenue: { $sum: '$__tenders.amount' },
            },
          },
        ],
        bySource: [
          {
            $group: {
              _id: { $ifNull: ['$source', 'direct'] },
              revenue: { $sum: { $ifNull: ['$total', 0] } },
            },
          },
        ],
        unsettled: [
          { $match: { paymentMethod: null } },
          { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: { $ifNull: ['$total', 0] } } } },
        ],
      },
    },
  ]);

  const byMethod = emptyByMethod();
  for (const row of agg?.byMethod || []) {
    const key = row._id === 'manual' ? 'cash' : row._id;
    if (!METHOD_KEYS.includes(key)) continue;
    byMethod[key].orders += row.orders || 0;
    byMethod[key].revenue += row.revenue || 0;
  }
  for (const key of METHOD_KEYS) byMethod[key].revenue = r2(byMethod[key].revenue);

  const bySource = emptyBySource();
  for (const row of agg?.bySource || []) {
    const key = SOURCE_KEYS.includes(row._id) ? row._id : 'other';
    bySource[key] += row.revenue || 0;
  }
  for (const key of SOURCE_KEYS) bySource[key] = r2(bySource[key]);

  const total = r2(METHOD_KEYS.reduce((s, k) => s + byMethod[k].revenue, 0));
  const aggregatorRevenue = bySource.swiggy + bySource.zomato;
  const aggregatorSharePct = total > 0 ? r2((aggregatorRevenue / total) * 100) : 0;

  const u = agg?.unsettled?.[0] || {};

  return {
    byMethod,
    bySource,
    aggregatorSharePct,
    unsettledCount: u.count || 0,
    unsettledAmount: r2(u.amount),
    total,
  };
}
