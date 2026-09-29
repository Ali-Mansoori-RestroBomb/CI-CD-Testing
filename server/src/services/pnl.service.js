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
import StockLogV2 from '../models/v2/StockLog.js';
import { isInventoryV2 } from './v2/inventoryFlag.js';
import { loadCostBook, toUsableCost, costsAt, priceWithMixFallback } from './v2/ingredientCost.js';
import { dateRangeInTZ } from '../utils/dateRange.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';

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

// Consumption that an order caused — sales, cancels giving it back, and order
// edits. Prep inputs are NOT here: the mix they made is costed when an order
// consumes it, so counting both would charge the food twice.
const V2_COGS_MATCH = [
  // A migrated consumption row's real referenceType (order, preparation, ...)
  // lives on legacyReferenceType, not referenceType (which is always
  // 'migration' — see the clause below). Without excluding 'preparation' here,
  // a migrated prep input double-counts: once here, and again when the mix it
  // made is consumed by an order (the "not COGS" comment above). A row with no
  // legacyReferenceType (non-migrated, or migrated before that field existed)
  // is untouched — Mongo's $ne matches a missing field.
  { type: 'consumption', referenceType: { $in: ['order', 'reconcile', 'migration'] }, legacyReferenceType: { $ne: 'preparation' } },
  { type: 'adjustment', referenceType: { $in: ['order_cancel', 'reconcile'] } },
  // A migrated cancel give-back: top-level referenceType is always 'migration'
  // (migrateLedger's idempotency key), with the legacy row's real referenceType
  // carried on legacyReferenceType (Fix round 1, I1). Without this clause a
  // pre-cutover cancel is invisible to COGS rather than netting Sold down.
  { type: 'adjustment', referenceType: 'migration', legacyReferenceType: 'order_cancel' },
];

async function computeRecipeCogsV2(restaurantId, start, end) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const rows = await StockLogV2.find({ restaurantId: rid, createdAt: { $gte: start, $lt: end }, $or: V2_COGS_MATCH })
    .select('ingredientId quantity unitCost').lean();
  if (!rows.length) return null;
  const book = await loadCostBook(rid);
  const unstampedIds = [...new Set(rows.filter((r) => typeof r.unitCost !== 'number').map((r) => String(r.ingredientId)))];
  const atEnd = unstampedIds.length ? await costsAt(rid, unstampedIds, end) : new Map();
  let theoretical = 0;
  for (const r of rows) {
    const id = String(r.ingredientId);
    let perUsable;
    if (typeof r.unitCost !== 'number') {
      // M1: no stamp (migrated, or pre-Slice-7) → the price in force at the
      // period end, same instant the stock report uses.
      perUsable = toUsableCost(priceWithMixFallback(book, id, atEnd.get(id)), book.yieldOf(id));
    } else if (r.unitCost > 0) {
      perUsable = toUsableCost(r.unitCost, book.yieldOf(id));
    } else {
      // Stamped 0: a mix written before Slice 8a S2, or a bought item whose
      // cost was unset when it moved. Both reprice from today's cost book —
      // treating 0 as "free" would zero COGS for every unpriced ingredient.
      perUsable = book.usableCost(id);
    }
    theoretical += -(Number(r.quantity) || 0) * perUsable;
  }
  return { theoretical: Math.round(theoretical * 100) / 100 };
}

async function computeRecipeCogsLegacy(restaurantId, start, end) {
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

export async function computeRecipeCogs(restaurantId, start, end) {
  if (await isInventoryV2(restaurantId)) return computeRecipeCogsV2(restaurantId, start, end);
  return computeRecipeCogsLegacy(restaurantId, start, end);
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
  const restaurant = await Restaurant.findById(restaurantId).select('settings').lean();
  if (!restaurant) throw new Error('Restaurant not found');
  const tz = restaurant.settings?.timezone || 'Asia/Kolkata';
  const gstRate = Number(restaurant.settings?.gstRatePercent) || 0;
  const offset = businessDayOffsetMinutes(restaurant);
  const { start } = dateRangeInTZ(fromYmd, tz, undefined, offset);
  const { end } = dateRangeInTZ(toYmd, tz, undefined, offset);

  // All three are independent reads over the same window — no ordering dependency.
  const [revenue, costs, recipe] = await Promise.all([
    computePnlRevenue(restaurantId, start, end, tz, gstRate),
    computePnlCosts(restaurantId, start, end),
    computeRecipeCogs(restaurantId, start, end),
  ]);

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
  if (!compare) {
    const current = await buildPnlPeriod(restaurantId, fromYmd, toYmd);
    return { current, previous: null, deltas: null };
  }

  // Equal-length window ending the day before `from`.
  const fromMs = Date.parse(`${fromYmd}T00:00:00Z`);
  const toMs = Date.parse(`${toYmd}T00:00:00Z`);
  const lenDays = Math.round((toMs - fromMs) / MS_PER_DAY); // diff in calendar days (Apr1->Apr30 = 29); used as offset so the previous window is equal length
  const prevTo = new Date(fromMs - MS_PER_DAY);
  const prevFrom = new Date(prevTo.getTime() - lenDays * MS_PER_DAY);

  // current/previous are independent periods — no ordering dependency.
  const [current, previous] = await Promise.all([
    buildPnlPeriod(restaurantId, fromYmd, toYmd),
    buildPnlPeriod(restaurantId, ymd(prevFrom), ymd(prevTo)),
  ]);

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

export function renderPnlCsv(report) {
  const c = report.current;
  const rows = [
    ['Line', 'Amount'],
    ['Net Sales', c.netSales.toFixed(2)],
    ['  Dine-in', c.revenueByChannel.dine_in.toFixed(2)],
    ['  Counter', c.revenueByChannel.counter.toFixed(2)],
    ['  Delivery', c.revenueByChannel.delivery.toFixed(2)],
    ['  Aggregator', c.revenueByChannel.aggregator.toFixed(2)],
    ['COGS', c.cogs.toFixed(2)],
    ['Gross Profit', c.grossProfit.toFixed(2)],
    ['Labour', c.labour.toFixed(2)],
    ['Prime Cost', c.primeCost.toFixed(2)],
    ['Operating Expenses', c.operating.toFixed(2)],
    ['Net Profit', c.netProfit.toFixed(2)],
    ['Food Cost %', c.ratios.foodCostPct ?? ''],
    ['Labour %', c.ratios.labourPct ?? ''],
    ['Prime Cost %', c.ratios.primeCostPct ?? ''],
    ['Net Margin %', c.ratios.netPct ?? ''],
  ];
  return rows.map((r) => r.join(',')).join('\n');
}

export async function renderPnlPdf(report) {
  const PDFDocument = (await import('pdfkit')).default;
  const c = report.current;
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const chunks = [];
  doc.on('data', (ch) => chunks.push(ch));
  const done = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  doc.fontSize(16).text('Profit & Loss', { align: 'center' });
  doc.fontSize(10).text(`${report.current.from} to ${report.current.to}`, { align: 'center' });
  doc.moveDown();

  const line = (label, amount, bold = false) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(11);
    const y = doc.y;
    doc.text(label, 40, y);
    doc.text(`Rs ${Math.round(Number(amount) || 0).toLocaleString('en-IN')}`, 360, y, { align: 'right', width: 160 });
    doc.moveDown(0.3);
  };
  line('Net Sales', c.netSales, true);
  line('  Dine-in', c.revenueByChannel.dine_in);
  line('  Counter', c.revenueByChannel.counter);
  line('  Delivery', c.revenueByChannel.delivery);
  line('  Aggregator', c.revenueByChannel.aggregator);
  line('COGS / Food Cost', c.cogs);
  line('Gross Profit', c.grossProfit, true);
  line('Labour', c.labour);
  line('Prime Cost (COGS + Labour)', c.primeCost, true);
  line('Operating Expenses', c.operating);
  line('Net Profit / (Loss)', c.netProfit, true);
  doc.moveDown();
  doc.fontSize(10).font('Helvetica').text(
    `Food cost ${c.ratios.foodCostPct ?? '-'}%  |  Labour ${c.ratios.labourPct ?? '-'}%  |  Prime ${c.ratios.primeCostPct ?? '-'}%  |  Gross ${c.ratios.grossPct ?? '-'}%  |  Net ${c.ratios.netPct ?? '-'}%`
  );
  doc.end();
  return done;
}
