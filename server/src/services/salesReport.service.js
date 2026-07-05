/**
 * Sales reports — rangeable aggregations over Orders (+ TableSession for covers).
 * Reuses the todayReport $facet shapes but parameterized by an arbitrary [start,end).
 * Timezone-correct (all hour/day bucketing uses the restaurant timezone).
 *
 * Money rules (match todayReport / GST):
 *   - revenue/net counts LIVE (non-cancelled) orders; cancelled is broken out separately
 *   - internal/bogus punches and placeholder/dummy orders are excluded
 *   - itemSales = Σ subtotal, discounts = Σ(manualDiscount.amount + offer.discountAmount),
 *     charges = Σ charges[].amount, netSales = Σ total
 */
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import TableSession from '../models/TableSession.js';
import MenuItem from '../models/MenuItem.js';

const LIVE_STATUSES = ['received', 'preparing', 'ready', 'served', 'out_for_delivery', 'delivered'];

const baseMatch = (rid, start, end) => ({
  restaurantId: rid,
  createdAt: { $gte: start, $lt: end },
  isPlaceholder: { $ne: true },
  isDummy: { $ne: true },
  'internal.isInternal': { $ne: true },
});
const liveMatch = (rid, start, end) => ({ ...baseMatch(rid, start, end), status: { $in: LIVE_STATUSES } });

const CHARGES_SUM = { $reduce: { input: { $ifNull: ['$charges', []] }, initialValue: 0, in: { $add: ['$$value', { $ifNull: ['$$this.amount', 0] }] } } };
const DISCOUNT_SUM = { $add: [{ $ifNull: ['$manualDiscount.amount', 0] }, { $ifNull: ['$offer.discountAmount', 0] }] };
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Sales Summary / Day-End (Z). */
export async function salesSummary(rid, start, end, timezone) {
  const [agg] = await Order.aggregate([
    { $match: baseMatch(rid, start, end) },
    {
      $facet: {
        totals: [
          { $match: { status: { $in: LIVE_STATUSES } } },
          { $group: {
            _id: null,
            orders: { $sum: 1 },
            itemSales: { $sum: { $ifNull: ['$subtotal', 0] } },
            discounts: { $sum: DISCOUNT_SUM },
            charges: { $sum: CHARGES_SUM },
            roundOff: { $sum: { $ifNull: ['$roundOff', 0] } },
            netSales: { $sum: { $ifNull: ['$total', 0] } },
          } },
        ],
        cancelled: [
          { $match: { status: 'cancelled' } },
          { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: { $ifNull: ['$total', 0] } } } },
        ],
        byPayment: [
          { $match: { status: { $in: LIVE_STATUSES } } },
          { $group: { _id: { $ifNull: ['$paymentMethod', 'unpaid'] }, orders: { $sum: 1 }, revenue: { $sum: { $ifNull: ['$total', 0] } } } },
        ],
        byChannel: [
          { $match: { status: { $in: LIVE_STATUSES } } },
          { $group: { _id: { $cond: [{ $eq: ['$tableType', 'room'] }, 'room', { $ifNull: ['$orderType', 'dine_in'] }] }, orders: { $sum: 1 }, revenue: { $sum: { $ifNull: ['$total', 0] } } } },
        ],
      },
    },
  ]);
  const t = agg?.totals?.[0] || {};
  const c = agg?.cancelled?.[0] || {};
  const covers = (await TableSession.find({ restaurantId: rid, startedAt: { $gte: start, $lt: end } }).select('partySize').lean())
    .reduce((s, x) => s + (Number.isFinite(x.partySize) ? x.partySize : 0), 0);
  const payments = { cash: 0, upi: 0, card: 0, online: 0, unpaid: 0 };
  for (const r of agg?.byPayment || []) { const k = r._id === 'manual' ? 'cash' : (r._id || 'unpaid'); payments[k] = (payments[k] || 0) + round2(r.revenue); }
  const channels = {};
  for (const r of agg?.byChannel || []) channels[r._id || 'dine_in'] = { orders: r.orders, revenue: round2(r.revenue) };
  const orders = t.orders || 0;
  const netSales = round2(t.netSales);
  return {
    orders,
    itemSales: round2(t.itemSales),
    discounts: round2(t.discounts),
    charges: round2(t.charges),
    roundOff: round2(t.roundOff),
    netSales,
    aov: orders ? round2(netSales / orders) : 0,
    covers,
    cancelled: c.count || 0,
    cancelledAmount: round2(c.amount),
    byPayment: payments,
    byChannel: channels,
    note: 'Net = total collected. Taxes are broken out in the GST report.',
  };
}

/** Trend series — bucket by day | week | month (restaurant timezone). */
export async function salesTrend(rid, start, end, timezone, granularity = 'day') {
  const fmt = granularity === 'month' ? '%Y-%m' : granularity === 'week' ? '%G-W%V' : '%Y-%m-%d';
  const rows = await Order.aggregate([
    { $match: liveMatch(rid, start, end) },
    { $group: {
      _id: { $dateToString: { format: fmt, date: '$createdAt', timezone } },
      orders: { $sum: 1 },
      netSales: { $sum: { $ifNull: ['$total', 0] } },
    } },
    { $sort: { _id: 1 } },
  ]);
  return { granularity, series: rows.map((r) => ({ bucket: r._id, orders: r.orders, netSales: round2(r.netSales) })) };
}

/** Hourly (hour-of-day) + day-part slots. */
export async function salesHourly(rid, start, end, timezone) {
  const [agg] = await Order.aggregate([
    { $match: liveMatch(rid, start, end) },
    { $facet: {
      hourly: [
        { $group: { _id: { $hour: { date: '$createdAt', timezone } }, orders: { $sum: 1 }, netSales: { $sum: { $ifNull: ['$total', 0] } } } },
      ],
      slots: [
        { $project: { total: { $ifNull: ['$total', 0] }, hour: { $hour: { date: '$createdAt', timezone } } } },
        { $project: { total: 1, slot: { $switch: { branches: [
          { case: { $and: [{ $gte: ['$hour', 6] }, { $lt: ['$hour', 11] }] }, then: 'breakfast' },
          { case: { $and: [{ $gte: ['$hour', 11] }, { $lt: ['$hour', 15] }] }, then: 'lunch' },
          { case: { $and: [{ $gte: ['$hour', 15] }, { $lt: ['$hour', 21] }] }, then: 'dinner' },
        ], default: 'late_night' } } } },
        { $group: { _id: '$slot', orders: { $sum: 1 }, netSales: { $sum: '$total' } } },
      ],
    } },
  ]);
  const hourly = Array.from({ length: 24 }, (_, h) => ({ hour: h, orders: 0, netSales: 0 }));
  for (const r of agg?.hourly || []) { const h = Number(r._id); if (h >= 0 && h < 24) hourly[h] = { hour: h, orders: r.orders, netSales: round2(r.netSales) }; }
  const byTimeSlot = { breakfast: { orders: 0, netSales: 0 }, lunch: { orders: 0, netSales: 0 }, dinner: { orders: 0, netSales: 0 }, late_night: { orders: 0, netSales: 0 } };
  for (const r of agg?.slots || []) if (byTimeSlot[r._id]) byTimeSlot[r._id] = { orders: r.orders, netSales: round2(r.netSales) };
  return { hourly, byTimeSlot };
}

/** Item-wise sales register / Product Mix — qty + revenue per item+variant, sorted by revenue. */
export async function salesItems(rid, start, end) {
  const rows = await Order.aggregate([
    { $match: liveMatch(rid, start, end) },
    { $unwind: '$items' },
    { $group: {
      _id: { menuItemId: '$items.menuItemId', name: '$items.name', variant: { $ifNull: ['$items.variantLabel', null] } },
      qty: { $sum: { $ifNull: ['$items.quantity', 0] } },
      revenue: { $sum: { $multiply: [{ $ifNull: ['$items.quantity', 0] }, { $ifNull: ['$items.price', 0] }] } },
    } },
    { $sort: { revenue: -1 } },
    { $limit: 500 },
  ]);
  const items = rows.map((r) => ({ menuItemId: r._id.menuItemId ? String(r._id.menuItemId) : null, name: r._id.name || 'Unknown', variant: r._id.variant, qty: r.qty, revenue: round2(r.revenue) }));
  // "86" — currently sold-out menu items.
  const soldOut = await MenuItem.find({ restaurantId: rid, isAvailable: false }).select('name category').lean();
  return { items, eightySix: soldOut.map((m) => ({ name: m.name, category: m.category || null })) };
}

/** Sales by category (menu item → category via lookup), with the items nested under
 *  each category so the UI can expand a category to see its items. */
export async function salesByCategory(rid, start, end) {
  const rows = await Order.aggregate([
    { $match: liveMatch(rid, start, end) },
    { $unwind: '$items' },
    { $lookup: { from: 'menuitems', localField: 'items.menuItemId', foreignField: '_id', as: 'mi' } },
    // Per item+variant within its category…
    { $group: {
      _id: {
        category: { $ifNull: [{ $arrayElemAt: ['$mi.category', 0] }, 'Uncategorized'] },
        name: '$items.name',
        variant: { $ifNull: ['$items.variantLabel', null] },
      },
      qty: { $sum: { $ifNull: ['$items.quantity', 0] } },
      revenue: { $sum: { $multiply: [{ $ifNull: ['$items.quantity', 0] }, { $ifNull: ['$items.price', 0] }] } },
    } },
    // …then roll up per category, pushing the items.
    { $group: {
      _id: '$_id.category',
      qty: { $sum: '$qty' },
      revenue: { $sum: '$revenue' },
      items: { $push: { name: '$_id.name', variant: '$_id.variant', qty: '$qty', revenue: '$revenue' } },
    } },
    { $sort: { revenue: -1 } },
  ]);
  return {
    categories: rows.map((r) => ({
      category: r._id,
      qty: r.qty,
      revenue: round2(r.revenue),
      items: (r.items || [])
        .map((i) => ({ name: i.name || 'Unknown', variant: i.variant, qty: i.qty, revenue: round2(i.revenue) }))
        .sort((a, b) => b.revenue - a.revenue),
    })),
  };
}

/** Payment-type breakdown. */
export async function salesPayments(rid, start, end) {
  const rows = await Order.aggregate([
    { $match: liveMatch(rid, start, end) },
    { $group: { _id: { $ifNull: ['$paymentMethod', 'unpaid'] }, orders: { $sum: 1 }, revenue: { $sum: { $ifNull: ['$total', 0] } } } },
    { $sort: { revenue: -1 } },
  ]);
  const out = {};
  for (const r of rows) { const k = r._id === 'manual' ? 'cash' : (r._id || 'unpaid'); if (!out[k]) out[k] = { orders: 0, revenue: 0 }; out[k].orders += r.orders; out[k].revenue = round2(out[k].revenue + r.revenue); }
  return { payments: Object.entries(out).map(([method, v]) => ({ method, ...v })) };
}

/** Channel / source breakdown + aggregator reconciliation. */
export async function salesChannels(rid, start, end) {
  const rows = await Order.aggregate([
    { $match: liveMatch(rid, start, end) },
    { $group: {
      _id: { channel: { $cond: [{ $eq: ['$tableType', 'room'] }, 'room', { $ifNull: ['$orderType', 'dine_in'] }] }, source: { $ifNull: ['$source', 'direct'] } },
      orders: { $sum: 1 },
      revenue: { $sum: { $ifNull: ['$total', 0] } },
    } },
  ]);
  const byChannel = {}; const bySource = {};
  for (const r of rows) {
    const ch = r._id.channel || 'dine_in'; const src = r._id.source || 'direct';
    byChannel[ch] = byChannel[ch] || { orders: 0, revenue: 0 };
    byChannel[ch].orders += r.orders; byChannel[ch].revenue = round2(byChannel[ch].revenue + r.revenue);
    bySource[src] = bySource[src] || { orders: 0, revenue: 0 };
    bySource[src].orders += r.orders; bySource[src].revenue = round2(bySource[src].revenue + r.revenue);
  }
  return {
    byChannel: Object.entries(byChannel).map(([channel, v]) => ({ channel, ...v })),
    bySource: Object.entries(bySource).map(([source, v]) => ({ source, ...v })),
  };
}

export const REPORT_TYPES = ['summary', 'trend', 'hourly', 'items', 'category', 'payments', 'channels'];

export async function runSalesReport(type, rid, start, end, timezone, opts = {}) {
  const oid = rid instanceof mongoose.Types.ObjectId ? rid : new mongoose.Types.ObjectId(rid);
  switch (type) {
    case 'summary': return salesSummary(oid, start, end, timezone);
    case 'trend': return salesTrend(oid, start, end, timezone, opts.granularity);
    case 'hourly': return salesHourly(oid, start, end, timezone);
    case 'items': return salesItems(oid, start, end);
    case 'category': return salesByCategory(oid, start, end);
    case 'payments': return salesPayments(oid, start, end);
    case 'channels': return salesChannels(oid, start, end);
    default: { const e = new Error(`Unknown report type: ${type}`); e.status = 400; throw e; }
  }
}
