// server/src/services/pnl.service.js
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import TableSession from '../models/TableSession.js';
import { computeSessionBill } from './sessionBill.service.js';
import Expense from '../models/Expense.js';
import PnlAdjustment from '../models/PnlAdjustment.js';
import StockLog from '../models/StockLog.js';
import Ingredient from '../models/Ingredient.js';
import Restaurant from '../models/Restaurant.js';
import { dateRangeInTZ } from '../utils/dateRange.js';

function isAggregatorOrder(o) {
  return o.source === 'swiggy' || o.source === 'zomato' || o.externalVendor === 'swiggy' || o.externalVendor === 'zomato';
}

// Map an order to a P&L revenue channel.
function channelOf(o) {
  if (isAggregatorOrder(o)) return 'aggregator';
  if (o.tableType === 'counter' || o.orderType === 'counter') return 'counter';
  if (o.orderType === 'delivery') return 'delivery';
  return 'dine_in';
}

export async function computePnlRevenue(restaurantId, start, end, tz, gstRate) {
  const orders = await Order.find({ restaurantId, createdAt: { $gte: start, $lt: end } }).lean();
  const byChannel = { dine_in: 0, counter: 0, delivery: 0, aggregator: 0 };

  const dineinBySession = new Map();
  for (const o of orders) {
    if (o.status === 'cancelled') continue;
    if (isAggregatorOrder(o)) { byChannel.aggregator += Number(o.total) || 0; continue; }
    if (o.sessionId) {
      const k = String(o.sessionId);
      if (!dineinBySession.has(k)) dineinBySession.set(k, []);
      dineinBySession.get(k).push(o);
      continue;
    }
    // counter / direct delivery — one bill per order
    const bill = computeSessionBill({ manualDiscount: undefined }, [o], gstRate);
    byChannel[channelOf(o)] += bill.taxableValue;
  }

  // dine-in: one bill per session
  const sessionIds = [...dineinBySession.keys()].map((id) => new mongoose.Types.ObjectId(id));
  const sessions = sessionIds.length ? await TableSession.find({ _id: { $in: sessionIds } }).lean() : [];
  const byId = new Map(sessions.map((s) => [String(s._id), s]));
  for (const [sid, sessOrders] of dineinBySession) {
    const session = byId.get(sid) || { manualDiscount: undefined };
    const bill = computeSessionBill(session, sessOrders, gstRate);
    byChannel.dine_in += bill.taxableValue;
  }

  const netSales = byChannel.dine_in + byChannel.counter + byChannel.delivery + byChannel.aggregator;
  return { netSales, byChannel };
}

export async function computePnlCosts(restaurantId, start, end) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  // Expenses grouped by their category's pnlGroup.
  const expenseRows = await Expense.aggregate([
    { $match: { restaurantId: rid, 'voided.isVoided': { $ne: true }, 'approval.status': 'approved', occurredAt: { $gte: start, $lt: end } } },
    { $lookup: { from: 'expensecategories', localField: 'category', foreignField: '_id', as: 'c' } },
    { $addFields: { pnlGroup: { $ifNull: [{ $arrayElemAt: ['$c.pnlGroup', 0] }, 'operating'] } } },
    { $group: { _id: '$pnlGroup', total: { $sum: '$amount' } } },
  ]);
  const adjRows = await PnlAdjustment.aggregate([
    { $match: { restaurantId: rid, occurredAt: { $gte: start, $lt: end } } },
    { $group: { _id: '$pnlGroup', total: { $sum: '$amount' } } },
  ]);

  const totals = { cogs: 0, labour: 0, operating: 0 };
  for (const row of expenseRows) {
    if (row._id === 'cogs') totals.cogs += row.total;
    else if (row._id === 'labour') totals.labour += row.total;
    else if (row._id === 'operating') totals.operating += row.total;
    // 'excluded' is dropped on purpose.
  }
  for (const row of adjRows) {
    if (row._id === 'cogs') totals.cogs += row.total;
    else if (row._id === 'labour') totals.labour += row.total;
    else totals.operating += row.total; // 'operating' and 'other' both land here
  }
  return totals;
}

export async function computeRecipeCogs(restaurantId, start, end) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const rows = await StockLog.aggregate([
    { $match: { restaurantId: rid, type: 'consumption', createdAt: { $gte: start, $lt: end } } },
    { $group: { _id: '$ingredientId', qty: { $sum: '$quantity' } } },
    { $lookup: { from: 'ingredients', localField: '_id', foreignField: '_id', as: 'ing' } },
    { $addFields: { costPerUnit: { $ifNull: [{ $arrayElemAt: ['$ing.costPerUnit', 0] }, 0] } } },
  ]);
  if (!rows.length) return null;
  const theoretical = rows.reduce((sum, r) => sum + Math.abs(r.qty) * (r.costPerUnit || 0), 0);
  return { theoretical };
}

function pct(numerator, denominator) {
  if (!denominator) return null;
  return Math.round((numerator / denominator) * 1000) / 10; // 1 decimal place
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function ymd(date) {
  return date.toISOString().slice(0, 10);
}

export async function buildPnlPeriod(restaurantId, fromYmd, toYmd) {
  const restaurant = await Restaurant.findById(restaurantId).lean();
  if (!restaurant) throw new Error('Restaurant not found');
  const tz = restaurant.settings?.timezone || 'Asia/Kolkata';
  const gstRate = Number(restaurant.settings?.gstRatePercent) || 0;
  const { start } = dateRangeInTZ(fromYmd, tz);
  const { end } = dateRangeInTZ(toYmd, tz);

  const revenue = await computePnlRevenue(restaurantId, start, end, tz, gstRate);
  const costs = await computePnlCosts(restaurantId, start, end);
  const recipe = await computeRecipeCogs(restaurantId, start, end);

  const netSales = revenue.netSales;
  const cogs = costs.cogs;
  const grossProfit = netSales - cogs;
  const labour = costs.labour;
  const primeCost = cogs + labour;
  const operating = costs.operating;
  const netProfit = grossProfit - labour - operating;

  return {
    from: fromYmd,
    to: toYmd,
    netSales,
    revenueByChannel: revenue.byChannel,
    cogs,
    grossProfit,
    labour,
    primeCost,
    operating,
    netProfit,
    ratios: {
      foodCostPct: pct(cogs, netSales),
      labourPct: pct(labour, netSales),
      primeCostPct: pct(primeCost, netSales),
      grossPct: pct(grossProfit, netSales),
      netPct: pct(netProfit, netSales),
    },
    recipeCogs: recipe ? { theoretical: recipe.theoretical, variance: recipe.theoretical - cogs } : null,
  };
}

export async function buildPnlReport(restaurantId, fromYmd, toYmd, { compare = false } = {}) {
  const current = await buildPnlPeriod(restaurantId, fromYmd, toYmd);
  if (!compare) return { current, previous: null, deltas: null };

  // Equal-length window ending the day before `from`.
  const fromMs = Date.parse(`${fromYmd}T00:00:00Z`);
  const toMs = Date.parse(`${toYmd}T00:00:00Z`);
  const lenDays = Math.round((toMs - fromMs) / MS_PER_DAY); // inclusive-day span
  const prevTo = new Date(fromMs - MS_PER_DAY);
  const prevFrom = new Date(prevTo.getTime() - lenDays * MS_PER_DAY);
  const previous = await buildPnlPeriod(restaurantId, ymd(prevFrom), ymd(prevTo));

  const deltas = {
    netSales: current.netSales - previous.netSales,
    cogs: current.cogs - previous.cogs,
    grossProfit: current.grossProfit - previous.grossProfit,
    labour: current.labour - previous.labour,
    operating: current.operating - previous.operating,
    netProfit: current.netProfit - previous.netProfit,
  };
  return { current, previous, deltas };
}
