import Order from '../../models/Order.js';
import mongoose from 'mongoose';

export async function buildFirstPulse(restaurantId) {
  // Aggregation pipelines don't auto-cast strings → ObjectId; coerce once here.
  restaurantId = mongoose.Types.ObjectId.isValid(restaurantId) ? new mongoose.Types.ObjectId(restaurantId) : restaurantId;
  const [totals, topItem, busiestDay, busiestHour] = await Promise.all([
    aggregateTotals(restaurantId),
    findTopItem(restaurantId),
    findBusiestDay(restaurantId),
    findBusiestHour(restaurantId),
  ]);
  let forecast = null;
  try {
    const url = `${process.env.BRAIN_URL || 'http://127.0.0.1:8080'}/brain/forecast/${restaurantId}?horizon=7d`;
    const res = await fetch(url, { headers: { 'X-Brain-Internal-Key': process.env.BRAIN_INTERNAL_KEY || '' } });
    forecast = res.ok ? await res.json() : null;
  } catch { /* tolerate brain down */ }
  return { ...totals, topItem, busiestDay, busiestHour, forecast };
}

// Use the real business timestamp when available (imported orders have placedAt),
// falling back to createdAt for native orders that don't carry placedAt.
// Do NOT filter by dataOrigin — blending native + imported is correct; re-imports
// are deduplicated by the ingest upsert key so there is no double-counting.
const effectiveTs = { $ifNull: ['$placedAt', '$createdAt'] };

async function aggregateTotals(rid) {
  const [r] = await Order.aggregate([
    { $match: { restaurantId: rid } },
    { $group: { _id: null, revenue: { $sum: '$total' }, orders: { $sum: 1 }, minDate: { $min: effectiveTs }, maxDate: { $max: effectiveTs } } },
  ]);
  if (!r) return { revenueTotal: 0, orderCount: 0, daysCovered: 0 };
  const days = Math.max(1, Math.ceil((r.maxDate - r.minDate) / (1000 * 60 * 60 * 24)));
  return { revenueTotal: r.revenue, orderCount: r.orders, daysCovered: days };
}

async function findTopItem(rid) {
  const [r] = await Order.aggregate([
    { $match: { restaurantId: rid } },
    { $unwind: '$items' },
    { $group: { _id: '$items.name', count: { $sum: '$items.quantity' } } },
    { $sort: { count: -1 } }, { $limit: 1 },
  ]);
  return r ? { name: r._id, count: r.count } : null;
}

async function findBusiestDay(rid) {
  const r = await Order.aggregate([
    { $match: { restaurantId: rid } },
    { $group: { _id: { $dayOfWeek: effectiveTs }, count: { $sum: 1 } } },
    { $sort: { count: -1 } }, { $limit: 1 },
  ]);
  if (!r.length) return null;
  return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][r[0]._id - 1];
}

async function findBusiestHour(rid) {
  const r = await Order.aggregate([
    { $match: { restaurantId: rid } },
    { $group: { _id: { $hour: effectiveTs }, count: { $sum: 1 } } },
    { $sort: { count: -1 } }, { $limit: 1 },
  ]);
  return r.length ? r[0]._id : null;
}
