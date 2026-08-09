/**
 * Drawer close math + auto day-close.
 *
 * buildCloseReportFields — the single source of the close computation (orders,
 * cash expenses/withdrawals, give-away discounts, expected cash). closeShift
 * (manual close) and autoCloseOverdueDrawers (cron) both use it so the numbers
 * can never drift apart.
 *
 * autoCloseOverdueDrawers — a drawer left open past the business-day boundary
 * is closed automatically AT the boundary (not at cron time), so orders punched
 * after the boundary fall into the next drawer's window (openShift anchors
 * windowFrom to max(day start, last close)).
 */
import mongoose from 'mongoose';
import ShiftReport from '../models/ShiftReport.js';
import Order from '../models/Order.js';
import Expense from '../models/Expense.js';
import Restaurant from '../models/Restaurant.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';
import { orderTenderBuckets } from '../utils/paymentTender.js';
import { gstCollectedForOrder } from './sessionBill.service.js';

/** Most recent business-day start at or before `now` (server-local, like openShift). */
export function businessDayStartFor(now, offsetMin) {
  const dayStart = new Date(now);
  dayStart.setHours(0, 0, 0, 0);
  dayStart.setMinutes(dayStart.getMinutes() + (offsetMin || 0));
  if (dayStart > now) dayStart.setDate(dayStart.getDate() - 1);
  return dayStart;
}

/** Compute the full close-report fields for [shiftStart, shiftEnd]. Caller adds closedBy/openedBy. */
export async function buildCloseReportFields(restaurantId, { shiftStart, shiftEnd, openingFloat, actualCash, notes, denominations = [] }) {
  const orders = await Order.find({
    restaurantId,
    createdAt: { $gte: shiftStart, $lte: shiftEnd },
    'internal.isInternal': { $ne: true },
  }).lean();

  const gstRatePercent = (await Restaurant.findById(restaurantId).select('settings.gstRatePercent').lean())?.settings?.gstRatePercent;

  let cashExpected = 0;
  let cardTotal = 0;
  let upiTotal = 0;
  let onlineTotal = 0;
  let totalRevenue = 0;
  let gstCollected = 0;
  let cancelledOrders = 0;
  let cancelledAmount = 0;

  for (const order of orders) {
    if (order.status === 'cancelled') {
      cancelledOrders++;
      cancelledAmount += order.total || 0;
      continue;
    }
    const amount = order.total || 0;
    totalRevenue += amount;
    // Revenue on this report is GST-inclusive; surface how much of it is tax so
    // the drawer can be reconciled against what is owed to the government.
    gstCollected += gstCollectedForOrder(order, gstRatePercent);
    // Split-aware (must match getCurrentShift's live drawer math): a split bill's ₹ lands in
    // each method it was paid with, so only its CASH portion raises the expected drawer.
    // manual folds into cash; online/unpaid bucket into onlineTotal (as the old default did).
    for (const t of orderTenderBuckets(order)) {
      if (t.method === 'cash') cashExpected += t.amount;
      else if (t.method === 'card') cardTotal += t.amount;
      else if (t.method === 'upi') upiTotal += t.amount;
      else onlineTotal += t.amount;
    }
  }

  const cashSales = cashExpected; // the loop above summed cash-payment orders

  // Flash POS: counter tokens still carrying an unpaid tab when the drawer closes.
  // Surfaced on the close report so forgotten tabs are seen instead of silently
  // rolling over — informational only, it never blocks or auto-settles anything.
  // Read off the orders already fetched above, so no extra query.
  const unpaidTabs = orders.filter(
    (o) => o.orderType === 'counter'
      && o.status !== 'cancelled'
      && o.status !== 'rejected'
      && o.payment?.status !== 'paid',
  );
  const openTokenTabs = {
    count: unpaidTabs.length,
    total: Math.round(unpaidTabs.reduce((sum, o) => sum + (Number(o.total) || 0), 0)),
  };

  const cleanDenominations = Array.isArray(denominations)
    ? denominations
        .filter((d) => d && typeof d === 'object')
        .map((d) => ({ note: Number(d.note) || 0, count: Math.max(0, Math.round(Number(d.count) || 0)) }))
        .filter((d) => d.note > 0 && d.count > 0)
    : [];

  const cashAgg = await Expense.aggregate([
    {
      $match: {
        restaurantId: new mongoose.Types.ObjectId(String(restaurantId)),
        paymentMode: 'cash',
        // Reserve-paid cash expenses came from the accumulated reserve, not today's till —
        // exclude them so the drawer still tallies. ($ne keeps 'drawer' + legacy/missing.)
        cashSource: { $ne: 'reserve' },
        'approval.status': 'approved',
        'voided.isVoided': { $ne: true },
        occurredAt: { $gte: shiftStart, $lte: shiftEnd },
      },
    },
    { $group: { _id: '$type', total: { $sum: '$amount' } } },
  ]);
  let cashExpensesTotal = 0, cashWithdrawalsTotal = 0, cashDepositsTotal = 0;
  for (const row of cashAgg) {
    if (row._id === 'expense') cashExpensesTotal = row.total || 0;
    else if (row._id === 'withdrawal') cashWithdrawalsTotal = row.total || 0;
    else if (row._id === 'deposit') cashDepositsTotal = row.total || 0;
  }
  // Discounts are NOT netted out here: settle writes the NET total onto each
  // order (distributeSessionTotals), so cashSales is already post-discount —
  // subtracting the session discountAmount again read as a false shortage.
  const expectedCash = openingFloat + cashSales + cashDepositsTotal - cashExpensesTotal - cashWithdrawalsTotal;

  return {
    restaurantId,
    status: 'closed',
    shiftDate: shiftStart,
    openedAt: shiftStart,
    closedAt: shiftEnd,
    openingFloat,
    denominations: cleanDenominations,
    paymentSummary: {
      cash: {
        expected: expectedCash,
        actual: actualCash != null ? Number(actualCash) : expectedCash,
        variance: actualCash != null ? Number(actualCash) - expectedCash : 0,
        payIns: cashDepositsTotal,
        expenses: cashExpensesTotal,
        withdrawals: cashWithdrawalsTotal,
      },
      card: { total: cardTotal },
      upi: { total: upiTotal },
      online: { total: onlineTotal },
    },
    totalOrders: orders.filter((o) => o.status !== 'cancelled').length,
    totalRevenue,
    gstCollected: Math.round(gstCollected * 100) / 100,
    cancelledOrders,
    cancelledAmount,
    openTokenTabs,
    notes: notes || '',
  };
}

/**
 * Close every drawer whose window started before the current business-day
 * boundary. Returns [{ restaurantId, reportId }] for the drawers closed.
 * Per-drawer failures are logged and skipped — one bad outlet never blocks the rest.
 */
export async function autoCloseOverdueDrawers(now = new Date()) {
  const openDrawers = await ShiftReport.find({ status: 'open' });
  const closed = [];
  for (const drawer of openDrawers) {
    try {
      const rest = await Restaurant.findById(drawer.restaurantId).select('settings.businessDayStart').lean();
      if (!rest) continue; // orphaned drawer (deleted account) — leave it alone
      const boundary = businessDayStartFor(now, businessDayOffsetMinutes(rest));
      const windowStart = drawer.windowFrom || drawer.openedAt || drawer.createdAt;
      if (!windowStart || new Date(windowStart) >= boundary) continue; // current business day — not overdue

      const fields = await buildCloseReportFields(drawer.restaurantId, {
        shiftStart: new Date(windowStart),
        shiftEnd: boundary,
        openingFloat: drawer.openingFloat || 0,
        actualCash: null, // nobody counted the drawer — actual mirrors expected, variance 0
        notes: 'Auto-closed at business-day end — the drawer was left open.',
      });
      drawer.set({
        ...fields,
        autoClosed: true,
        closedBy: null,
        closedByName: 'Auto day-close',
        openedBy: drawer.openedBy,
        openedByName: drawer.openedByName,
      });
      await drawer.save();
      closed.push({ restaurantId: String(drawer.restaurantId), reportId: String(drawer._id) });
    } catch (err) {
      console.error(`[autoDayClose] failed for restaurant ${drawer.restaurantId}:`, err?.message);
    }
  }
  return closed;
}
