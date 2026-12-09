/**
 * Sales reports — rangeable aggregations over Orders (+ TableSession for covers).
 * Reuses the todayReport $facet shapes but parameterized by an arbitrary [start,end).
 * Timezone-correct (all hour/day bucketing uses the restaurant timezone).
 *
 * Money rules (match todayReport / GST):
 *   - revenue/net counts LIVE (non-cancelled) orders; cancelled is broken out separately
 *   - internal/bogus punches and placeholder/dummy orders are excluded
 *   - itemSales = Σ subtotal, discounts = Σ discountAmount (the canonical
 *     money-forgone field — see utils/discountBreakdown.js),
 *     charges = Σ charges[].amount, netSales = Σ total
 */
import mongoose from 'mongoose';
import Table from '../models/Table.js';
import { splitByZone } from '../utils/zoneSplit.js';
import Order from '../models/Order.js';
import TableSession from '../models/TableSession.js';
import MenuItem from '../models/MenuItem.js';
import { tenderProjectStages } from '../utils/paymentTender.js';
import Restaurant from '../models/Restaurant.js';
import { sumGstCollected, GST_ORDER_FIELDS } from './gstCollected.service.js';
import { billKeyAddFields, resolveBillKeysInWindow, settledMatch } from '../utils/orderRollup.js';

const noDateMatch = (rid) => ({
  restaurantId: rid,
  isPlaceholder: { $ne: true },
  isDummy: { $ne: true },
  'internal.isInternal': { $ne: true },
});

/**
 * Day-boundary-safe PUNCH-time match — what was punched and, separately, what of
 * that got cancelled. Used only by salesSummary's `cancelled` breakout below: a
 * cancelled order is never "settled", so it can't be reached through revenueMatch
 * — but it's still meaningful to know how much of what was PUNCHED on a given day
 * was later voided, independent of whether the rest of that day's business has
 * been paid yet.
 *
 * A dine-in bill's rounds can straddle [start, end) — a table seated at 23:51 that
 * adds a round at 00:12 is still ONE bill, opened the day before. The naive
 * `createdAt: {$gte,$lt}` this used to be tore that round off into its own bill on
 * the new day while the rest of the bill (and its true day) stayed on the old one.
 *
 * See resolveBillKeysInWindow (orderRollup.js) for the candidate-then-verify
 * approach — same one listOrders/ordersSummary/todaySummary use for their own
 * punch-time-scoped facets (pipeline chip counts, cancelledTotals).
 */
const punchBaseMatch = async (rid, start, end) => {
  const noDate = noDateMatch(rid);
  const dateRange = { $gte: start, $lt: end };
  const billKeys = await resolveBillKeysInWindow(Order, noDate, dateRange);
  return billKeys.length
    ? { ...noDate, $or: [{ sessionId: { $in: billKeys } }, { _id: { $in: billKeys } }] }
    : { ...noDate, _id: { $in: [] } };
};

/**
 * Every money figure in this file — the whole point of Reports → Sales — counts
 * only what's been PAID, dated by WHEN it was paid (payment.paidAt), not punched.
 * A running table contributes nothing until its bill is settled; a table punched
 * before midnight and settled after it counts entirely on the new day. See
 * settledMatch (orderRollup.js) for why this needs none of punchBaseMatch's
 * candidate-then-verify complexity: paidAt is stamped identically across every
 * round of a bill in one atomic update, so a plain match is correct by
 * construction.
 */
const revenueMatch = (rid, start, end) => settledMatch(noDateMatch(rid), { $gte: start, $lt: end });

const CHARGES_SUM = { $reduce: { input: { $ifNull: ['$charges', []] }, initialValue: 0, in: { $add: ['$$value', { $ifNull: ['$$this.amount', 0] }] } } };
/**
 * Money forgone, read from the one field that reconciles to it.
 *
 * This used to add `manualDiscount.amount` and `offer.discountAmount` — the second
 * of which Order does not have (the field is `appliedOffer`), so every offer and
 * combo discount was missing from the figure, while a stale manualDiscount could
 * count more than was actually given.
 *
 * `discountAmount` is the canonical source used by the Master Register's Discounts
 * panel and computeDiscountBreakdown: settle writes it, and for dine-in the
 * session-level discount is already distributed across the session's orders, so it
 * tallies without double-counting rounds.
 */
const DISCOUNT_SUM = { $ifNull: ['$discountAmount', 0] };
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;


/** Sales Summary / Day-End (Z). */
export async function salesSummary(rid, start, end, timezone) {
  const rMatch = revenueMatch(rid, start, end);
  // An outlet with no GST rate charges no tax, so none of what it took is tax.
  // Independent of the two aggregations below — fetch it in the same round trip
  // rather than blocking on it first.
  const [restaurantDoc, [revAgg], [opAgg]] = await Promise.all([
    Restaurant.findById(rid).select('settings.gstRatePercent').lean(),
    Order.aggregate([
      { $match: rMatch },
      billKeyAddFields,
      {
        $facet: {
          totals: [
            { $group: {
              _id: null,
              itemSales: { $sum: { $ifNull: ['$subtotal', 0] } },
              discounts: { $sum: DISCOUNT_SUM },
              charges: { $sum: CHARGES_SUM },
              roundOff: { $sum: { $ifNull: ['$roundOff', 0] } },
              netSales: { $sum: { $ifNull: ['$total', 0] } },
            } },
          ],
          // Bill count, separate from the money sums above: a multi-round dine-in bill
          // must count as ONE order, matching the Dashboard and Orders page — summing
          // money is grouping-invariant (every round counted exactly once either way),
          // but counting "orders" is not.
          billCount: [
            { $group: { _id: '$_billKey' } },
            { $count: 'n' },
          ],
          byPayment: [
            ...tenderProjectStages(),
            {
              $group: {
                _id: { method: '$__tenders.method', bill: '$_billKey' },
                revenue: { $sum: '$__tenders.amount' },
              },
            },
            { $group: { _id: '$_id.method', orders: { $sum: 1 }, revenue: { $sum: '$revenue' } } },
          ],
          byChannel: [
            {
              $group: {
                _id: { ch: { $cond: [{ $eq: ['$tableType', 'room'] }, 'room', { $ifNull: ['$orderType', 'dine_in'] }] }, bill: '$_billKey' },
                revenue: { $sum: { $ifNull: ['$total', 0] } },
              },
            },
            { $group: { _id: '$_id.ch', orders: { $sum: 1 }, revenue: { $sum: '$revenue' } } },
          ],
        },
      },
    ]),
    Order.aggregate([
      { $match: await punchBaseMatch(rid, start, end) },
      {
        $facet: {
          cancelled: [
            { $match: { status: 'cancelled' } },
            { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: { $ifNull: ['$total', 0] } } } },
          ],
        },
      },
    ]),
  ]);
  const gstRatePercent = restaurantDoc?.settings?.gstRatePercent;
  const t = revAgg?.totals?.[0] || {};
  const orders = revAgg?.billCount?.[0]?.n || 0;
  const c = opAgg?.cancelled?.[0] || {};
  const covers = (await TableSession.find({ restaurantId: rid, startedAt: { $gte: start, $lt: end } }).select('partySize').lean())
    .reduce((s, x) => s + (Number.isFinite(x.partySize) ? x.partySize : 0), 0);
  // Billed, not inferred: dine-in rounds share one session bill, so the tax has to
  // be computed over the whole bill. Same grouping /reports/gst uses.
  const gstCollected = Number(gstRatePercent) > 0
    ? await sumGstCollected(
        await Order.find(rMatch).select(GST_ORDER_FIELDS).lean(),
        gstRatePercent,
      )
    : 0;
  const payments = { cash: 0, upi: 0, card: 0, online: 0, unpaid: 0 };
  for (const r of revAgg?.byPayment || []) { const k = r._id === 'manual' ? 'cash' : (r._id || 'unpaid'); payments[k] = (payments[k] || 0) + round2(r.revenue); }
  const channels = {};
  for (const r of revAgg?.byChannel || []) channels[r._id || 'dine_in'] = { orders: r.orders, revenue: round2(r.revenue) };
  const netSales = round2(t.netSales);
  return {
    orders,
    itemSales: round2(t.itemSales),
    discounts: round2(t.discounts),
    charges: round2(t.charges),
    roundOff: round2(t.roundOff),
    gstCollected,
    netSales,
    aov: orders ? round2(netSales / orders) : 0,
    covers,
    cancelled: c.count || 0,
    cancelledAmount: round2(c.amount),
    byPayment: payments,
    byChannel: channels,
    note: 'Net = total collected, GST included. The GST report breaks it down per bill.',
  };
}

/** Trend series — bucket by day | week | month (restaurant timezone), by settlement date. */
export async function salesTrend(rid, start, end, timezone, granularity = 'day') {
  const fmt = granularity === 'month' ? '%Y-%m' : granularity === 'week' ? '%G-W%V' : '%Y-%m-%d';
  const rows = await Order.aggregate([
    { $match: revenueMatch(rid, start, end) },
    { $group: {
      _id: { $dateToString: { format: fmt, date: '$payment.paidAt', timezone } },
      orders: { $sum: 1 },
      netSales: { $sum: { $ifNull: ['$total', 0] } },
    } },
    { $sort: { _id: 1 } },
  ]);
  return { granularity, series: rows.map((r) => ({ bucket: r._id, orders: r.orders, netSales: round2(r.netSales) })) };
}

/** Hourly (hour-of-day) + day-part slots, by settlement hour. */
export async function salesHourly(rid, start, end, timezone) {
  const [agg] = await Order.aggregate([
    { $match: revenueMatch(rid, start, end) },
    { $facet: {
      hourly: [
        { $group: { _id: { $hour: { date: '$payment.paidAt', timezone } }, orders: { $sum: 1 }, netSales: { $sum: { $ifNull: ['$total', 0] } } } },
      ],
      slots: [
        { $project: { total: { $ifNull: ['$total', 0] }, hour: { $hour: { date: '$payment.paidAt', timezone } } } },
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

// A post-settle void keeps the line (and its quantity) — only billAdjustment.voided
// flags it. Every per-item pipeline must drop those lines right after $unwind.
const LIVE_ITEM = { 'items.billAdjustment.voided': { $ne: true } };

const QTY = { $sum: { $ifNull: ['$items.quantity', 0] } };
const ITEM_REVENUE = { $sum: { $multiply: [{ $ifNull: ['$items.quantity', 0] }, { $ifNull: ['$items.price', 0] }] } };
const MOD_REVENUE = { $sum: { $multiply: [{ $ifNull: ['$items.quantity', 0] }, { $ifNull: ['$items.selectedModifiers.priceAdjust', 0] }] } };

/** Assemble {name → item} with nested variants + add-ons from the two grouped row sets.
 *  Rows are keyed by _id.{name, variant} and _id.{name, label}. Variants are only kept
 *  when a real (non-Standard) variant exists — so plain items aren't needlessly expandable. */
function assembleItems(variantRows, modRows) {
  const map = new Map();
  for (const r of variantRows) {
    const name = r._id.name || 'Unknown';
    const it = map.get(name) || { name, qty: 0, revenue: 0, variants: [], addons: [] };
    it.qty += r.qty; it.revenue += r.revenue;
    it.variants.push({ variant: r._id.variant || 'Standard', qty: r.qty, revenue: r.revenue });
    map.set(name, it);
  }
  for (const r of modRows) {
    const it = map.get(r._id.name || 'Unknown');
    if (it && r._id.label) it.addons.push({ label: r._id.label, qty: r.qty, revenue: r.revenue });
  }
  return [...map.values()].map((it) => {
    const hasRealVariant = it.variants.some((v) => v.variant !== 'Standard');
    return {
      name: it.name,
      qty: it.qty,
      revenue: round2(it.revenue),
      variants: hasRealVariant ? it.variants.map((v) => ({ ...v, revenue: round2(v.revenue) })).sort((a, b) => b.revenue - a.revenue) : [],
      addons: it.addons.map((a) => ({ ...a, revenue: round2(a.revenue) })).sort((a, b) => b.revenue - a.revenue),
    };
  }).sort((a, b) => b.revenue - a.revenue);
}

/** Item-wise register / Product Mix — each item carries its variants + add-ons (expandable). */
export async function salesItems(rid, start, end) {
  const [agg] = await Order.aggregate([
    { $match: revenueMatch(rid, start, end) },
    { $facet: {
      byVariant: [
        { $unwind: '$items' },
        { $match: LIVE_ITEM },
        { $group: { _id: { name: '$items.name', variant: { $ifNull: ['$items.variantLabel', null] } }, qty: QTY, revenue: ITEM_REVENUE } },
      ],
      modifiers: [
        { $unwind: '$items' },
        { $match: LIVE_ITEM },
        { $unwind: { path: '$items.selectedModifiers', preserveNullAndEmptyArrays: false } },
        { $group: { _id: { name: '$items.name', label: '$items.selectedModifiers.label' }, qty: QTY, revenue: MOD_REVENUE } },
      ],
    } },
  ]);
  const items = assembleItems(agg?.byVariant || [], agg?.modifiers || []);
  const soldOut = await MenuItem.find({ restaurantId: rid, isAvailable: false }).select('name category').lean();
  return { items, eightySix: soldOut.map((m) => ({ name: m.name, category: m.category || null })) };
}

const CAT = { $ifNull: [{ $arrayElemAt: ['$mi.category', 0] }, 'Uncategorized'] };

/** Sales by category → items → (variants + add-ons). Each category expands to its items,
 *  and each item expands to its variants + add-ons (same shape as the Items report). */
export async function salesByCategory(rid, start, end) {
  const [agg] = await Order.aggregate([
    { $match: revenueMatch(rid, start, end) },
    { $facet: {
      byVariant: [
        { $unwind: '$items' },
        { $match: LIVE_ITEM },
        { $lookup: { from: 'menuitems', localField: 'items.menuItemId', foreignField: '_id', as: 'mi' } },
        { $group: { _id: { category: CAT, name: '$items.name', variant: { $ifNull: ['$items.variantLabel', null] } }, qty: QTY, revenue: ITEM_REVENUE } },
      ],
      modifiers: [
        { $unwind: '$items' },
        { $match: LIVE_ITEM },
        { $lookup: { from: 'menuitems', localField: 'items.menuItemId', foreignField: '_id', as: 'mi' } },
        { $unwind: { path: '$items.selectedModifiers', preserveNullAndEmptyArrays: false } },
        { $group: { _id: { category: CAT, name: '$items.name', label: '$items.selectedModifiers.label' }, qty: QTY, revenue: MOD_REVENUE } },
      ],
    } },
  ]);
  // Partition rows by category, then assemble items (with variants+addons) per category.
  const byCatV = new Map(); const byCatM = new Map();
  for (const r of agg?.byVariant || []) { const c = r._id.category; (byCatV.get(c) || byCatV.set(c, []).get(c)).push(r); }
  for (const r of agg?.modifiers || []) { const c = r._id.category; (byCatM.get(c) || byCatM.set(c, []).get(c)).push(r); }
  const categories = [];
  for (const [category, vRows] of byCatV) {
    const items = assembleItems(vRows, byCatM.get(category) || []);
    categories.push({
      category,
      qty: items.reduce((s, i) => s + i.qty, 0),
      revenue: round2(items.reduce((s, i) => s + i.revenue, 0)),
      items,
    });
  }
  categories.sort((a, b) => b.revenue - a.revenue);
  return { categories };
}

/** Payment-type breakdown. */
export async function salesPayments(rid, start, end) {
  const rows = await Order.aggregate([
    { $match: revenueMatch(rid, start, end) },
    ...tenderProjectStages(),
    { $group: { _id: '$__tenders.method', orders: { $sum: 1 }, revenue: { $sum: '$__tenders.amount' } } },
    { $sort: { revenue: -1 } },
  ]);
  const out = {};
  for (const r of rows) { const k = r._id === 'manual' ? 'cash' : (r._id || 'unpaid'); if (!out[k]) out[k] = { orders: 0, revenue: 0 }; out[k].orders += r.orders; out[k].revenue = round2(out[k].revenue + r.revenue); }
  return { payments: Object.entries(out).map(([method, v]) => ({ method, ...v })) };
}

/** Channel / source breakdown + aggregator reconciliation. */
export async function salesChannels(rid, start, end) {
  const rows = await Order.aggregate([
    { $match: revenueMatch(rid, start, end) },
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

/**
 * Sales split by seating zone — AC vs Non-AC (#1, Bestie Toastie).
 *
 * Zone comes from Table.isAc via Order.tableId. Orders with no table (counter,
 * takeaway, delivery, aggregator) are reported as `unzoned` rather than folded
 * into Non-AC, which would inflate it and defeat the comparison the owner wants.
 *
 * Tables are few, so classify against a fetched id set instead of a $lookup per
 * order. `covers` uses TableSession.partySize, which is NOT currently captured
 * anywhere — it will read 0 until guest counts are recorded at the POS.
 */
export async function salesZones(rid, start, end) {
  const tables = await Table.find({ restaurantId: rid }).select('_id isAc').lean();
  const acIds = new Set(tables.filter((t) => t.isAc).map((t) => String(t._id)));
  const allIds = new Set(tables.map((t) => String(t._id)));

  const orders = await Order.find(revenueMatch(rid, start, end))
    .select('tableId total sessionId checkNumber').lean();

  const sessionIds = [...new Set(orders.map((o) => o.sessionId).filter(Boolean).map(String))];
  const sessions = sessionIds.length
    ? await TableSession.find({ _id: { $in: sessionIds } }).select('_id partySize').lean()
    : [];
  const covers = new Map(sessions.map((x) => [String(x._id), x.partySize]));

  const split = splitByZone(
    orders.map((o) => ({ ...o, _billKey: o.checkNumber || o.sessionId || o._id })),
    acIds, allIds, covers
  );

  const LABEL = { ac: 'AC', non_ac: 'Non-AC', unzoned: 'No table (counter / delivery)' };
  const totalRevenue = Object.values(split).reduce((n, v) => n + v.revenue, 0);

  return {
    byZone: Object.entries(split).map(([zone, v]) => ({
      zone,
      label: LABEL[zone] || zone,
      ...v,
      avgBill: v.orders ? round2(v.revenue / v.orders) : 0,
      sharePct: totalRevenue ? round2((v.revenue / totalRevenue) * 100) : 0,
    })),
    hasAcZone: acIds.size > 0,
    coversTracked: [...covers.values()].some((n) => Number(n) > 0),
  };
}

export const REPORT_TYPES = ['summary', 'trend', 'hourly', 'items', 'category', 'payments', 'channels', 'zones'];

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
    case 'zones': return salesZones(oid, start, end);
    default: { const e = new Error(`Unknown report type: ${type}`); e.status = 400; throw e; }
  }
}
