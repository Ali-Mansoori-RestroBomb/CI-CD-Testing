import mongoose from 'mongoose';
import Order from '../models/Order.js';
import Expense from '../models/Expense.js';
import Restaurant from '../models/Restaurant.js';
import { tenderProjectStages } from '../utils/paymentTender.js';
import { businessDayStartFor } from './drawerClose.service.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';
import { supplierCashOut } from './supplierCredit/supplierCashOut.js';
import { envelopeDepositsTotal } from './cashEnvelope/envelope.service.js';

const LIVE_STATUSES = ['received', 'preparing', 'ready', 'served', 'delivered', 'out_for_delivery'];
const r2 = (n) => Math.round((n || 0) * 100) / 100;

/**
 * Two running cash pools for a restaurant, all-time and for today's business day.
 *
 *   cashInHand = cash sales + cash deposits − ALL cash expenses − cash withdrawals
 *                − cash supplier payments − envelope deposits
 *   cashInBank = (upi + card + online) sales − {upi,card,bank} expenses/withdrawals
 *                − {upi,card,bank} supplier payments + envelope deposits
 *
 * Both are independent of the daily drawer's float chain (so they never double-count);
 * `float` is the fixed change money shown separately. Split-tender-aware (only the cash
 * slice of a split bill feeds cash-in-hand). `credit` money-out is excluded from both.
 *
 * @param {string|ObjectId} restaurantId
 * @returns {Promise<{cashInHand:{total:number,today:number},cashInBank:{total:number,today:number},float:number}>}
 */
export async function computeCashPosition(restaurantId) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const rest = await Restaurant.findById(rid)
    .select('settings.businessDayStart settings.cashRegister.fixedFloat').lean();
  // settings.businessDayStart is stored as a String ('00:00', '06:00', ...) — every
  // other caller converts it via businessDayOffsetMinutes() before doing minutes
  // arithmetic. Passing the raw string into businessDayStartFor's numeric offset
  // produced an Invalid Date, and Mongo's $gte against it matched every document —
  // cashInHand.today / cashInBank.today silently equalled the all-time total.
  const offsetMin = businessDayOffsetMinutes(rest);
  const dayStart = businessDayStartFor(new Date(), offsetMin);

  // Sales, split-tender-aware, per method — all-time and today.
  const salesAgg = await Order.aggregate([
    { $match: { restaurantId: rid, status: { $in: LIVE_STATUSES }, 'internal.isInternal': { $ne: true } } },
    ...tenderProjectStages({ amountExpr: '$total', foldManualToCash: true }),
    { $group: {
      _id: '$__tenders.method',
      total: { $sum: '$__tenders.amount' },
      today: { $sum: { $cond: [{ $gte: ['$createdAt', dayStart] }, '$__tenders.amount', 0] } },
    } },
  ]);
  const sales = { cash: { total: 0, today: 0 }, bank: { total: 0, today: 0 } };
  for (const row of salesAgg) {
    const bucket = row._id === 'cash' ? sales.cash
      : (['upi', 'card', 'online'].includes(row._id) ? sales.bank : null);
    if (!bucket) continue; // 'unpaid' ignored
    bucket.total += row.total; bucket.today += row.today;
  }

  // Money out, all-time + today, split by cash vs digital (credit excluded, voided excluded).
  const expAgg = await Expense.aggregate([
    { $match: { restaurantId: rid, 'approval.status': 'approved', 'voided.isVoided': { $ne: true },
      paymentMode: { $ne: 'credit' } } },
    { $group: {
      _id: { cash: { $eq: ['$paymentMode', 'cash'] }, type: '$type' },
      total: { $sum: '$amount' },
      today: { $sum: { $cond: [{ $gte: ['$occurredAt', dayStart] }, '$amount', 0] } },
    } },
  ]);
  const out = {
    cash: { exp: { total: 0, today: 0 }, wd: { total: 0, today: 0 }, dep: { total: 0, today: 0 } },
    bank: { exp: { total: 0, today: 0 }, wd: { total: 0, today: 0 } },
  };
  for (const row of expAgg) {
    const side = row._id.cash ? out.cash : out.bank;
    const key = row._id.type === 'withdrawal' ? 'wd' : row._id.type === 'deposit' ? 'dep' : 'exp';
    if (!side[key]) continue; // bank has no 'dep' bucket (deposits are cash-only)
    side[key].total += row.total; side[key].today += row.today;
  }

  // Supplier payments move money out of hand (cash, drawer or reserve) or out of the bank.
  // Envelope deposits move money OUT of hand and INTO the bank — never an expense. Not
  // flag-gated: once a deposit exists the money has already moved, flag or no flag.
  const [supAll, supToday, envAll, envToday] = await Promise.all([
    supplierCashOut(rid, {}),
    supplierCashOut(rid, { from: dayStart }),
    envelopeDepositsTotal(rid, {}),
    envelopeDepositsTotal(rid, { from: dayStart }),
  ]);

  const cashInHand = {
    total: r2(sales.cash.total + out.cash.dep.total - out.cash.exp.total - out.cash.wd.total - (supAll.drawer + supAll.reserve) - envAll),
    today: r2(sales.cash.today + out.cash.dep.today - out.cash.exp.today - out.cash.wd.today - (supToday.drawer + supToday.reserve) - envToday),
  };
  const cashInBank = {
    total: r2(sales.bank.total - out.bank.exp.total - out.bank.wd.total - supAll.bank + envAll),
    today: r2(sales.bank.today - out.bank.exp.today - out.bank.wd.today - supToday.bank + envToday),
  };
  return { cashInHand, cashInBank, float: r2(rest?.settings?.cashRegister?.fixedFloat) };
}
