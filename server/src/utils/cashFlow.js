import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Expense from '../models/Expense.js';
import { LIVE_STATUSES } from './orderRollup.js';

// Cash-flow snapshot for one restaurant over a [start, end) window:
//   cashSales        — Order.total for live, cash/manual-paid orders
//   cashOutExpense    — Expense(type:'expense', paymentMode:'cash') not rejected/voided
//   cashOutWithdrawal — Expense(type:'withdrawal', paymentMode:'cash') not rejected/voided
//   cashInDeposit     — Expense(type:'deposit', paymentMode:'cash') not rejected/voided
//   netCash           — cashSales + cashInDeposit - cashOutExpense - cashOutWithdrawal
export async function computeCashFlow(restaurantId, { start, end }) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));

  const [salesAgg] = await Order.aggregate([
    { $match: { restaurantId: rid, createdAt: { $gte: start, $lt: end }, status: { $in: LIVE_STATUSES }, paymentMethod: { $in: ['cash', 'manual'] } } },
    { $group: { _id: null, total: { $sum: { $ifNull: ['$total', 0] } } } },
  ]);

  const expAgg = await Expense.aggregate([
    { $match: { restaurantId: rid, occurredAt: { $gte: start, $lt: end }, paymentMode: 'cash', 'approval.status': { $ne: 'rejected' }, 'voided.isVoided': { $ne: true } } },
    { $group: { _id: '$type', amount: { $sum: '$amount' } } },
  ]);
  const byType = Object.fromEntries(expAgg.map((row) => [row._id, row.amount]));

  const cashSales = salesAgg?.total || 0;
  const cashOutExpense = byType.expense || 0;
  const cashOutWithdrawal = byType.withdrawal || 0;
  const cashInDeposit = byType.deposit || 0;

  const r2 = (n) => Math.round((n || 0) * 100) / 100;
  return {
    cashSales: r2(cashSales),
    cashOutExpense: r2(cashOutExpense),
    cashOutWithdrawal: r2(cashOutWithdrawal),
    cashInDeposit: r2(cashInDeposit),
    netCash: r2(cashSales + cashInDeposit - cashOutExpense - cashOutWithdrawal),
  };
}
