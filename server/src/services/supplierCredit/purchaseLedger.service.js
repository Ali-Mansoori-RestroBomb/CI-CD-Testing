import mongoose from 'mongoose';
import Expense from '../../models/Expense.js';

/** What was bought, from whom, at what price — over stock-purchase expenses (all modes). */
export const PURCHASE_EXPORT_CAP = 5000;
const r2 = (n) => Math.round((n || 0) * 100) / 100;
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function baseStages({ restaurantIds, from, to, supplierId, item, mode }) {
  const match = {
    restaurantId: { $in: restaurantIds.map((id) => new mongoose.Types.ObjectId(String(id))) },
    type: 'expense', 'voided.isVoided': { $ne: true }, 'approval.status': { $ne: 'rejected' },
    'inventoryItems.0': { $exists: true }, occurredAt: { $gte: from, $lt: to },
  };
  if (supplierId && mongoose.Types.ObjectId.isValid(String(supplierId))) match.supplierId = new mongoose.Types.ObjectId(String(supplierId));
  if (mode) match.paymentMode = String(mode);
  const stages = [{ $match: match }, { $unwind: '$inventoryItems' }];
  if (item) stages.push({ $match: { 'inventoryItems.name': { $regex: escapeRe(String(item).trim()), $options: 'i' } } });
  return stages;
}

async function summarise(opts) {
  const agg = await Expense.aggregate([
    ...baseStages(opts),
    { $sort: { occurredAt: 1 } },
    { $group: {
      _id: { n: { $toLower: { $trim: { input: '$inventoryItems.name' } } }, u: '$inventoryItems.unit' },
      item: { $last: '$inventoryItems.name' }, unit: { $last: '$inventoryItems.unit' },
      quantity: { $sum: '$inventoryItems.quantity' }, spend: { $sum: '$inventoryItems.amount' },
      lastQty: { $last: '$inventoryItems.quantity' }, lastAmt: { $last: '$inventoryItems.amount' },
    } },
  ]);
  return agg;
}

export async function purchaseLedger({ restaurantIds, from, to, supplierId, item, mode, page = 1, limit = 100, all = false }) {
  const opts = { restaurantIds, from, to, supplierId, item, mode };
  const pageN = Math.max(1, Number(page) || 1);
  const lim = all ? PURCHASE_EXPORT_CAP : Math.min(500, Math.max(1, Number(limit) || 100));
  const [rowsAgg, countAgg, cur, prev] = await Promise.all([
    Expense.aggregate([
      ...baseStages(opts),
      { $sort: { occurredAt: -1, _id: -1 } },
      { $skip: all ? 0 : (pageN - 1) * lim }, { $limit: lim },
      { $lookup: { from: 'suppliers', localField: 'supplierId', foreignField: '_id', as: 's' } },
      { $project: {
        restaurantId: 1, occurredAt: 1, supplierId: 1, paymentMode: 1, credit: 1, approval: 1, paidTo: 1,
        supplierName: { $ifNull: [{ $arrayElemAt: ['$s.name', 0] }, '$paidTo'] }, line: '$inventoryItems',
      } },
    ]),
    Expense.aggregate([...baseStages(opts), { $count: 'n' }]),
    summarise(opts),
    summarise({ ...opts, from: new Date(from.getTime() - (to.getTime() - from.getTime())), to: from }),
  ]);
  const total = countAgg[0]?.n || 0;
  const prevBy = new Map(prev.map((p) => [`${p._id.n}|${p._id.u}`, p.quantity > 0 ? p.spend / p.quantity : null]));
  const rows = rowsAgg.map((e) => ({
    expenseId: String(e._id), restaurantId: String(e.restaurantId), at: e.occurredAt,
    supplierId: e.supplierId ? String(e.supplierId) : null, supplierName: e.supplierName || '',
    item: e.line.name || '', quantity: e.line.quantity, unit: e.line.unit || '', amount: e.line.amount,
    unitPrice: e.line.quantity > 0 ? r2(e.line.amount / e.line.quantity) : null,
    mode: e.paymentMode, creditStatus: e.paymentMode === 'credit' ? (e.credit?.status || 'unpaid') : null,
    pending: e.approval?.status === 'pending',
  }));
  const summary = cur.map((c) => {
    const avg = c.quantity > 0 ? c.spend / c.quantity : null;
    const prevAvg = prevBy.get(`${c._id.n}|${c._id.u}`) ?? null;
    return {
      item: c.item, unit: c.unit || '', quantity: r2(c.quantity), spend: r2(c.spend), avgPrice: r2(avg),
      lastPrice: c.lastQty > 0 ? r2(c.lastAmt / c.lastQty) : null,
      prevAvgPrice: prevAvg == null ? null : r2(prevAvg),
      changePct: prevAvg ? r2(((avg - prevAvg) / prevAvg) * 100) : null,
    };
  }).sort((a, b) => b.spend - a.spend);
  return { rows, total, page: pageN, pages: all ? 1 : Math.max(1, Math.ceil(total / lim)), summary, capped: all && total > PURCHASE_EXPORT_CAP };
}
