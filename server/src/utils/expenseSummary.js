import mongoose from 'mongoose';
import Expense from '../models/Expense.js';

export async function computeExpenseSummary(restaurantId, { start, end }) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const rows = await Expense.aggregate([
    { $match: { restaurantId: rid, occurredAt: { $gte: start, $lt: end }, 'approval.status': { $ne: 'rejected' } } },
    { $group: { _id: { type: '$type', mode: '$paymentMode' }, amount: { $sum: '$amount' } } },
  ]);
  const out = { expense: 0, withdrawal: 0, deposit: 0, byPaymentMode: { cash: 0, upi: 0, card: 0, bank: 0, credit: 0 }, total: 0 };
  for (const r of rows) {
    const type = r._id.type; const mode = r._id.mode;
    if (out[type] !== undefined) out[type] += r.amount || 0;
    if (out.byPaymentMode[mode] !== undefined) out.byPaymentMode[mode] += r.amount || 0;
    out.total += r.amount || 0;
  }
  return out;
}
