/**
 * Drawer close math + auto day-close.
 *
 * buildCloseReportFields — the single source of the close computation (orders,
 * cash expenses/withdrawals, give-away discounts, expected cash). closeShift
 * (manual close) and autoCloseOverdueDrawers (cron) both use it so the numbers
 * can never drift apart.
 *
 * autoCloseOverdueDrawers — where settings.cashRegister.autoDayClose is on, a
 * drawer left open past the business-day boundary is closed automatically AT the
 * boundary (not at cron time), so orders punched after the boundary fall into the
 * next drawer's window (openShift anchors windowFrom to max(day start, last close)).
 */
import mongoose from 'mongoose';
import ShiftReport from '../models/ShiftReport.js';
import Order from '../models/Order.js';
import Expense from '../models/Expense.js';
import Restaurant from '../models/Restaurant.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';
import { orderTenderBuckets } from '../utils/paymentTender.js';
import { sumGstCollected } from './gstCollected.service.js';
import { supplierCashOut } from './supplierCredit/supplierCashOut.js';

const IST_OFFSET_MS = 330 * 60000; // IST has no DST
const DAY_MS = 86400000;

/**
 * Most recent business-day start at or before `now`, in IST whatever the host
 * clock says. `offsetMin` is minutes after IST midnight. The server runs in UTC:
 * reading a 09:00 start through the host clock made it 14:30 IST, and the
 * auto-close sweep shut drawers at that moment in the middle of service.
 */
export function businessDayStartFor(now, offsetMin) {
  const istMidnight = Math.floor((+now + IST_OFFSET_MS) / DAY_MS) * DAY_MS - IST_OFFSET_MS;
  const dayStart = istMidnight + (offsetMin || 0) * 60000;
  return new Date(dayStart > +now ? dayStart - DAY_MS : dayStart);
}

/**
 * The IST business date `instant` falls in, given `offsetMin` (minutes after
 * IST midnight the business day starts — same unit `businessDayOffsetMinutes`
 * returns).
 *
 * Returns a date string where `businessDayStartFor` returns an instant. Both
 * reason in IST explicitly, like `businessDayOffsetMinutes`, `todayIST()`
 * (opsAutoSatisfy.service.js) and every other "which day is this" answer in
 * the product — not in "whatever TZ this box happens to be". This one does it
 * via `Intl`'s `timeZone` option.
 */
export function businessDateIST(instant, offsetMin = 0) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  const minutesOfDay = get('hour') * 60 + get('minute') + get('second') / 60;
  // A UTC-midnight marker for the IST calendar date, so day arithmetic below
  // is whole days with no host-TZ or DST involvement (IST has none anyway —
  // see opsRecurrence.service.js's parseYmd for the same reasoning).
  const day = new Date(Date.UTC(get('year'), get('month') - 1, get('day')));
  // Before the business day has actually started (e.g. 04:00 IST against a
  // 05:00 start) belongs to the PREVIOUS business day — same rule
  // businessDayStartFor encodes, applied here to an explicit IST instant.
  if (minutesOfDay < (offsetMin || 0)) day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
}

/**
 * The instant a closed drawer is filed under (`shiftDate`): a moment inside the
 * business day it actually TRADED on, which is not always the day it was opened.
 * 9 Teas Virar closes ~23:30 and opens the next drawer straight away; dated by its
 * opening, each day's drawer landed on the day before in the Master Register (one
 * date twice, the next day "never opened", sales beside the wrong cash count).
 *
 * The day with the most live (not cancelled) bills wins, ties going to the bigger
 * takings, then the earlier day. A drawer with no bills takes the day at the
 * middle of its time open. When that day is the one the drawer started in, the
 * start itself is returned, so an ordinary drawer is dated exactly as before.
 *
 * @param {{ orders: object[], shiftStart: Date, shiftEnd: Date, offsetMin?: number }} args
 * @returns {Date}
 */
export function tradingDayAnchor({ orders = [], shiftStart, shiftEnd, offsetMin = 0 }) {
  const start = new Date(shiftStart);
  if (Number.isNaN(+start)) return shiftStart;
  const startDay = businessDateIST(start, offsetMin);
  const days = new Map(); // date -> { count, takings, first }
  for (const o of orders) {
    if (o.status === 'cancelled' || o.status === 'rejected') continue;
    const at = new Date(o.createdAt);
    if (Number.isNaN(+at)) continue; // a bill with no usable time can't vote; never fail a close over it
    const d = businessDateIST(at, offsetMin);
    const b = days.get(d) || { count: 0, takings: 0, first: at };
    b.count += 1;
    b.takings += Number(o.total) || 0;
    if (at < b.first) b.first = at;
    days.set(d, b);
  }
  if (days.size === 0) {
    const mid = new Date((+start + +new Date(shiftEnd)) / 2);
    return businessDateIST(mid, offsetMin) === startDay ? start : mid;
  }
  const [bestDay, best] = [...days.entries()].sort(([da, a], [db, b]) =>
    (b.count - a.count) || (b.takings - a.takings) || da.localeCompare(db))[0];
  return bestDay === startDay ? start : best.first;
}

/**
 * Compute the full close-report fields for [shiftStart, shiftEnd]. Caller adds closedBy/openedBy.
 *
 * `opsDateInstant`, when given, is a REAL instant (never a synthesised
 * marker) the caller wants the ops-checklist "day" derived from — see
 * `businessDateIST` above. Computed here, not by the caller, so closing a
 * shift never needs a second Restaurant read purely to feed a checklist
 * signal: this function already loads the restaurant doc for
 * `gstRatePercent`, so `businessDayStart` rides along on that same query.
 */
export async function buildCloseReportFields(restaurantId, { shiftStart, shiftEnd, openingFloat, actualCash, notes, denominations = [], opsDateInstant } = {}) {
  const orders = await Order.find({
    restaurantId,
    createdAt: { $gte: shiftStart, $lte: shiftEnd },
    'internal.isInternal': { $ne: true },
  }).lean();

  const restaurantDoc = await Restaurant.findById(restaurantId).select('settings.gstRatePercent settings.businessDayStart').lean();
  const gstRatePercent = restaurantDoc?.settings?.gstRatePercent;

  let cashExpected = 0;
  let cardTotal = 0;
  let upiTotal = 0;
  let onlineTotal = 0;
  let totalRevenue = 0;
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

  // Revenue on this report is GST-inclusive; surface how much of it is tax so the
  // drawer can be read against what is owed. Billed per session, not per order.
  const gstCollected = await sumGstCollected(orders, gstRatePercent);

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
  // Supplier payments (money movements, never expenses) paid from today's drawer.
  const supplierOut = await supplierCashOut(restaurantId, { from: shiftStart, to: shiftEnd, inclusiveEnd: true });
  const cashSupplierPaymentsTotal = supplierOut.drawer;

  // Discounts are NOT netted out here: settle writes the NET total onto each
  // order (distributeSessionTotals), so cashSales is already post-discount —
  // subtracting the session discountAmount again read as a false shortage.
  const expectedCash = openingFloat + cashSales + cashDepositsTotal - cashExpensesTotal - cashWithdrawalsTotal - cashSupplierPaymentsTotal;

  // Ops-checklist signal only — NOT a ShiftReport field (callers must strip it
  // before spreading this object onto a document to save; see
  // shift.controller.js's closeShift). Falls back to `null`, which
  // markAutoSatisfied's own isValidYmd treats the same as "no date given" and
  // resolves to today.
  //
  // The attendance-lock accelerator that used to fire here, on this same
  // business date, now lives in closeShift itself (shift.controller.js),
  // beside markAutoSatisfied — AFTER the ShiftReport is actually saved, and
  // with the closer's real identity (req.user) in hand for attribution. This
  // function runs before the save and has no access to req.user, and it is
  // also called from autoCloseOverdueDrawers below and from the DRY-RUN path
  // of rebase-drawer-boundary.js — neither of which should be locking
  // attendance as a side effect of a report recompute.
  const opsBusinessDate = opsDateInstant ? businessDateIST(opsDateInstant, businessDayOffsetMinutes(restaurantDoc)) : null;

  return {
    restaurantId,
    status: 'closed',
    // Filed under the day it traded on, not the day it was opened (see tradingDayAnchor).
    shiftDate: tradingDayAnchor({ orders, shiftStart, shiftEnd, offsetMin: businessDayOffsetMinutes(restaurantDoc) }),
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
        supplierPayments: cashSupplierPaymentsTotal,
      },
      card: { total: cardTotal },
      upi: { total: upiTotal },
      online: { total: onlineTotal },
    },
    totalOrders: orders.filter((o) => o.status !== 'cancelled').length,
    totalRevenue,
    gstCollected,
    cancelledOrders,
    cancelledAmount,
    openTokenTabs,
    notes: notes || '',
    opsBusinessDate,
  };
}

/**
 * Earliest minutes-after-IST-midnight at which the sweep may auto-close. An
 * outlet whose day starts at 00:00 still trades past midnight, so closing the
 * moment the boundary passes would pre-empt a live shift; the trigger waits
 * until this clock time. The drawer is still closed AT the boundary.
 */
export const DRAWER_AUTOCLOSE_FLOOR_MIN = 300;

/**
 * Close one open drawer AT `boundary` (never at cron time), flagged autoClosed.
 * Claims the close atomically (`status: 'open'` in the filter) so the cron sweep and
 * openShift can race on the same drawer safely. Returns the closed drawer, or null
 * when it was no longer open (someone else closed it first).
 */
export async function autoCloseDrawer(drawer, boundary) {
  const windowStart = drawer.windowFrom || drawer.openedAt || drawer.createdAt;
  const { opsBusinessDate, ...fields } = await buildCloseReportFields(drawer.restaurantId, {
    shiftStart: new Date(windowStart),
    shiftEnd: boundary,
    openingFloat: drawer.openingFloat || 0,
    actualCash: null, // nobody counted the drawer — actual mirrors expected, variance 0
    notes: 'Auto-closed at business-day end — the drawer was left open.',
  });
  return ShiftReport.findOneAndUpdate(
    { _id: drawer._id, status: 'open' },
    { $set: { ...fields, autoClosed: true, closedBy: null, closedByName: 'Auto day-close' } },
    { new: true },
  );
}

/**
 * Close every drawer of an outlet with auto-close on that was opened before the
 * current business-day boundary. Returns [{ restaurantId, reportId }] for the drawers closed.
 * Per-drawer failures are logged and skipped — one bad outlet never blocks the rest.
 */
export async function autoCloseOverdueDrawers(now = new Date()) {
  const openDrawers = await ShiftReport.find({ status: 'open' });
  const closed = [];
  for (const drawer of openDrawers) {
    try {
      const rest = await Restaurant.findById(drawer.restaurantId).select('settings.businessDayStart settings.cashRegister.autoDayClose').lean();
      if (!rest) continue; // orphaned drawer (deleted account) — leave it alone
      if (rest.settings?.cashRegister?.autoDayClose !== true) continue; // off unless the outlet turned it on
      const offsetMin = businessDayOffsetMinutes(rest);
      const boundary = businessDayStartFor(now, offsetMin);
      // When it was opened, not windowFrom: a drawer opened before businessDayStartFor read IST can have today's open with a window reaching back into yesterday.
      const opened = drawer.openedAt || drawer.windowFrom || drawer.createdAt;
      if (!opened || new Date(opened) >= boundary) continue; // current business day — not overdue
      // Trigger floor: hold off until DRAWER_AUTOCLOSE_FLOOR_MIN after IST midnight (the close itself stays at the boundary).
      if (now < new Date(+boundary + Math.max(0, DRAWER_AUTOCLOSE_FLOOR_MIN - offsetMin) * 60000)) continue;

      if (!(await autoCloseDrawer(drawer, boundary))) continue; // already closed by someone else
      closed.push({ restaurantId: String(drawer.restaurantId), reportId: String(drawer._id) });
    } catch (err) {
      console.error(`[autoDayClose] failed for restaurant ${drawer.restaurantId}:`, err?.message);
    }
  }
  return closed;
}
