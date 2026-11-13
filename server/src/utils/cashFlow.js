import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Expense from '../models/Expense.js';
import { LIVE_STATUSES } from './orderRollup.js';
import { tenderProjectStages } from './paymentTender.js';
import { supplierCashOut } from '../services/supplierCredit/supplierCashOut.js';

// Cash-flow snapshot for one restaurant over a [start, end) window:
//   cashSales        — Order.total for live, cash/manual-paid orders
//   cashOutExpense    — Expense(type:'expense', paymentMode:'cash') not rejected/voided
//   cashOutWithdrawal — Expense(type:'withdrawal', paymentMode:'cash') not rejected/voided
//   cashInDeposit     — Expense(type:'deposit', paymentMode:'cash') not rejected/voided
//   cashOutSupplier   — SupplierPayment(mode:'cash', outlet-scoped) not voided — drawer + reserve
//   netCash           — cashSales + cashInDeposit - cashOutExpense - cashOutWithdrawal - cashOutSupplier
export async function computeCashFlow(restaurantId, { start, end }) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));

  // Split-aware: a split bill contributes only its CASH portion to cash-in-hand, not the
  // whole total. tenderProjectStages folds manual → cash, so matching '__tenders.method' ===
  // 'cash' captures cash orders + the cash slice of any split, and excludes the UPI/card slice.
  const [salesAgg] = await Order.aggregate([
    { $match: { restaurantId: rid, createdAt: { $gte: start, $lt: end }, status: { $in: LIVE_STATUSES } } },
    ...tenderProjectStages(),
    { $match: { '__tenders.method': 'cash' } },
    { $group: { _id: null, total: { $sum: '$__tenders.amount' } } },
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

  const sup = await supplierCashOut(rid, { from: start, to: end });
  const cashOutSupplier = sup.drawer + sup.reserve;

  const r2 = (n) => Math.round((n || 0) * 100) / 100;
  return {
    cashSales: r2(cashSales),
    cashOutExpense: r2(cashOutExpense),
    cashOutWithdrawal: r2(cashOutWithdrawal),
    cashInDeposit: r2(cashInDeposit),
    cashOutSupplier: r2(cashOutSupplier),
    netCash: r2(cashSales + cashInDeposit - cashOutExpense - cashOutWithdrawal - cashOutSupplier),
  };
}
