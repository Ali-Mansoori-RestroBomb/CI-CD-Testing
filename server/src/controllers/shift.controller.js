import ShiftReport from '../models/ShiftReport.js';
import Order from '../models/Order.js';
import mongoose from 'mongoose';
import Expense from '../models/Expense.js';
import ExpenseCategory from '../models/ExpenseCategory.js';
import Restaurant from '../models/Restaurant.js';
import TableSession from '../models/TableSession.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';
import { buildCloseReportFields, businessDayStartFor, autoCloseDrawer, businessDateIST } from '../services/drawerClose.service.js';
import { markAutoSatisfied } from '../services/opsAutoSatisfy.service.js';
import { lockDayForDrawerClose } from '../services/attendanceDayLock.service.js';
import { orderTenderBuckets, isSplitTender } from '../utils/paymentTender.js';
import { sumGstCollected } from '../services/gstCollected.service.js';
import { resolveWindow } from './todayReport.controller.js';
import { buildGiveawayBreakdown } from '../services/giveawayReport.service.js';
import { findCreditPOs } from '../services/creditPOs.service.js';
import { supplierCashOut } from '../services/supplierCredit/supplierCashOut.js';
import { envelopeDepositsTotal, getEnvelope } from '../services/cashEnvelope/envelope.service.js';

function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

const DRAWER_ALREADY_CLOSED = 'This drawer was already closed. Refresh to see it.';

export async function closeShift(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { actualCash, notes, retainedFloat } = req.body;

    // Prefer the currently-open drawer; fall back to the legacy ad-hoc window.
    const openDrawer = await ShiftReport.findOne({ restaurantId, status: 'open' });
    // No open drawer and no client-supplied window: the drawer is already
    // closed — by the automatic day-close (the cron can close a drawer under a cashier who is
    // counting it) or by a colleague on another device. Writing an ad-hoc report now would invent a false
    // variance and double-count revenue, so write nothing. Only old clients
    // that send `openedAt` still get the legacy ad-hoc path below.
    if (!openDrawer && !req.body.openedAt) {
      return res.status(409).json({ error: DRAWER_ALREADY_CLOSED });
    }
    // A REAL instant this drawer was actually opened at — as opposed to the
    // synthesised local-midnight marker used below when neither exists. Only
    // a genuine instant is safe to run through a business-day lens: the
    // marker is not a moment that ever happened, so reading it as one (as an
    // earlier version of this fix did) silently rolls the ops-checklist date
    // to the wrong day depending on the outlet's businessDayStart offset.
    const genuineOpenAt = openDrawer?.windowFrom || openDrawer?.openedAt || req.body.openedAt || null;
    const shiftStart = genuineOpenAt
      ? new Date(genuineOpenAt)
      : new Date(new Date().setHours(0, 0, 0, 0));
    const shiftEnd = new Date();
    const openingFloatResolved = openDrawer
      ? (openDrawer.openingFloat || 0)
      : Math.max(0, Number(req.body.openingFloat) || 0);

    const computed = await buildCloseReportFields(restaurantId, {
      shiftStart, shiftEnd,
      openingFloat: openingFloatResolved,
      actualCash: actualCash != null ? Number(actualCash) : null,
      notes,
      denominations: req.body.denominations,
      // The ops checklist's "day" for this close: the genuine open instant
      // when there is one, else the close instant itself (now) — NEVER the
      // synthesised ad-hoc midnight marker above, which isn't a real moment
      // a business day can be read relative to.
      opsDateInstant: genuineOpenAt ? shiftStart : shiftEnd,
    });
    // opsBusinessDate is for the ops-checklist signal only (see
    // buildCloseReportFields) — split it out before anything gets spread onto
    // the document that is actually saved.
    const { opsBusinessDate, ...computedForReport } = computed;
    const reportFields = {
      ...computedForReport,
      closedBy: req.user.id,
      closedByName: req.user.name || req.user.email,
      openedBy: openDrawer?.openedBy || req.user.id,
      openedByName: openDrawer?.openedByName || req.user.name || req.user.email,
      // Owner's chosen next-day float (extended report only); null when not provided.
      ...(retainedFloat != null && Number.isFinite(Number(retainedFloat))
        ? { retainedFloat: Math.max(0, Math.round(Number(retainedFloat) * 100) / 100) }
        : {}),
    };

    let report;
    if (openDrawer) {
      // Claim the close atomically: if the cron / openShift auto-closed this
      // drawer while the report was being built, the claim misses and the
      // auto-close record is left exactly as it was.
      report = await ShiftReport.findOneAndUpdate(
        { _id: openDrawer._id, status: 'open' },
        { $set: { ...reportFields, autoClosed: false } },
        { new: true },
      );
      if (!report) return res.status(409).json({ error: DRAWER_ALREADY_CLOSED });
    } else {
      report = await ShiftReport.create(reportFields);
    }

    // Tick the ops checklist's day-close task (fire-and-forget). Deliberately
    // NO Restaurant read here: opsBusinessDate came from the doc
    // buildCloseReportFields already fetched ABOVE, before the save — a
    // failure there is covered by this handler's existing try/catch and can
    // never surface as a 500 for a drawer that is already saved and closed.
    // A counter-money endpoint must not grow a second, avoidable DB
    // round-trip on its response path for the sake of a checklist tick.
    markAutoSatisfied(restaurantId, 'day_closed', { date: opsBusinessDate });

    // Attendance-lock accelerator (fire-and-forget, same reasoning as
    // markAutoSatisfied just above): lock the SAME business date, the moment
    // the drawer is known to have actually closed — AFTER the save, so a
    // close that later throws never leaves a day locked for a drawer that
    // never closed — with the real closer's identity for attribution instead
    // of a placeholder string. lockDayForDrawerClose catches everything
    // internally and never rejects, and no-ops on a null date (which is what
    // opsBusinessDate is for every auto-closed drawer — see
    // autoCloseOverdueDrawers, which never passes opsDateInstant); the
    // nightly boundary sweep (lockYesterdayForAllRestaurants) remains the
    // primary mechanism regardless.
    lockDayForDrawerClose(restaurantId, opsBusinessDate ? new Date(opsBusinessDate) : null, {
      lockedBy: req.user.id,
      lockedByName: req.user.name || req.user.email,
    });

    res.status(201).json(report);
  } catch (err) {
    next(err);
  }
}

export async function listShifts(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    const skip = (page - 1) * limit;

    const filter = { restaurantId };
    // Optional business-day period filter (preset | from+to) — same window resolution
    // as the other reports, so past days are browsable in the familiar format.
    if (req.query.preset || (req.query.from && req.query.to)) {
      const rest = await Restaurant.findById(restaurantId)
        .select('settings.timezone settings.businessDayStart settings.operatingHours')
        .lean();
      const tz = rest?.settings?.timezone || 'Asia/Kolkata';
      const win = resolveWindow(req.query, tz, businessDayOffsetMinutes(rest));
      if (!win?.error && win?.start && win?.end) {
        filter.closedAt = { $gte: win.start, $lt: win.end };
      }
    }

    const [reports, total] = await Promise.all([
      ShiftReport.find(filter).sort({ closedAt: -1 }).skip(skip).limit(limit).lean(),
      ShiftReport.countDocuments(filter),
    ]);

    res.json({ reports, total, page, pages: Math.ceil(total / limit) });
  } catch (err) {
    next(err);
  }
}

export async function getShift(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const report = await ShiftReport.findOne({ _id: req.params.shiftId, restaurantId }).lean();
    if (!report) return res.status(404).json({ error: 'Shift report not found' });
    res.json(report);
  } catch (err) {
    next(err);
  }
}

/**
 * PATCH /restaurants/:restaurantId/shifts/current — correct a mistake in the OPEN drawer
 * (e.g. wrong opening float entered at open). Owner/manager only. The live drawer view
 * recomputes "expected" from openingFloat, so fixing the float corrects the whole drawer.
 */
export async function editCurrentShift(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const shift = await ShiftReport.findOne({ restaurantId, status: 'open' });
    if (!shift) return res.status(404).json({ error: 'No open drawer to edit.' });

    const body = req.body || {};
    let changed = false;
    if (body.openingFloat !== undefined) {
      const v = Number(body.openingFloat);
      if (!Number.isFinite(v) || v < 0) {
        return res.status(400).json({ error: 'Opening float must be a number of 0 or more.' });
      }
      shift.openingFloat = Math.round(v * 100) / 100;
      changed = true;
    }
    if (typeof body.notes === 'string') {
      shift.notes = body.notes.slice(0, 500);
      changed = true;
    }
    if (!changed) return res.status(400).json({ error: 'Nothing to update.' });

    await shift.save();
    res.json({ shift });
  } catch (err) {
    next(err);
  }
}

export async function openShift(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const existing = await ShiftReport.findOne({ restaurantId, status: 'open' });
    const openingFloat = Math.max(0, Number(req.body?.openingFloat) || 0);
    const now = new Date();

    const rest = await Restaurant.findById(restaurantId).select('settings.businessDayStart settings.cashRegister.autoDayClose').lean();
    const dayStart = businessDayStartFor(now, businessDayOffsetMinutes(rest));

    // With auto-close on, a drawer left open from a PREVIOUS business day is closed at the
    // boundary so the cashier is not stuck. Otherwise any open drawer blocks a second one.
    let autoClosedPrevious = null;
    if (existing) {
      // When it was opened, not windowFrom — same rule as autoCloseOverdueDrawers.
      const existingOpened = existing.openedAt || existing.windowFrom || existing.createdAt;
      if (rest?.settings?.cashRegister?.autoDayClose !== true || new Date(existingOpened) >= dayStart) {
        return res.status(409).json({ error: 'A drawer is already open. Close it before opening a new one.' });
      }
      // null = the cron sweep (or another tap) closed it first — nothing left to do.
      const closedDoc = await autoCloseDrawer(existing, dayStart);
      if (closedDoc) autoClosedPrevious = { id: closedDoc._id, closedAt: closedDoc.closedAt };
    }

    // Late open must not orphan the morning's sales: the register window starts at
    // the business-day start (or the previous drawer's close, whichever is later),
    // not at the moment the cashier taps "Open".
    const lastClose = await ShiftReport.findOne({ restaurantId, status: 'closed' })
      .sort({ closedAt: -1 }).select('closedAt').lean();
    let windowFrom = dayStart;
    if (lastClose?.closedAt && new Date(lastClose.closedAt) > windowFrom) windowFrom = new Date(lastClose.closedAt);
    if (windowFrom > now) windowFrom = now;

    try {
      const shift = await ShiftReport.create({
        restaurantId,
        status: 'open',
        shiftDate: now,
        openedAt: now,
        windowFrom,
        openedBy: req.user.id,
        openedByName: req.user.name || req.user.email,
        openingFloat,
      });
      res.status(201).json(autoClosedPrevious ? { shift, autoClosedPrevious } : { shift });
    } catch (err) {
      // Partial-unique index lost a race → another drawer opened first.
      if (err?.code === 11000) return res.status(409).json({ error: 'A drawer is already open.' });
      throw err;
    }
  } catch (err) { next(err); }
}

/**
 * Break down sales by payment method for the drawer view: per method (cash / upi / card /
 * online) return order count, amount, discount given, and EVERY item sold on that method.
 *
 * This used to return only the top 8 by quantity, with nothing on screen saying so. On a
 * real shift that hid 15 of 23 cash items and 10 of 18 UPI ones — an owner reconciling a
 * drawer saw a list that looked complete and simply did not contain what they had sold.
 * The client decides how many to show; the server no longer decides what is worth seeing.
 * `cash` folds in `manual`; null/other payment methods bucket into `online` (mirrors the
 * existing cash/digital sums so the counts line up with the amounts already shown).
 * Orders must be fetched with `items` + `discountAmount` selected.
 */
/** Payload guard only — far above any real menu, so nothing is cut in practice. */
export const ITEM_ROLLUP_CAP = 300;

export function buildPaymentBreakdown(orders, { topN = ITEM_ROLLUP_CAP } = {}) {
  // A missing payment method = not yet settled (order still cooking / open table) → 'unpaid',
  // NOT 'online'. Only an explicit 'online' method counts as an online sale. Split-tender
  // orders distribute their ₹ across methods via orderTenderBuckets (below).
  const bm = {
    cash: { count: 0, amount: 0, discount: 0, _items: new Map() },
    upi: { count: 0, amount: 0, discount: 0, _items: new Map() },
    card: { count: 0, amount: 0, discount: 0, _items: new Map() },
    online: { count: 0, amount: 0, discount: 0, _items: new Map() },
    unpaid: { count: 0, amount: 0, discount: 0, _items: new Map() },
  };
  for (const o of orders) {
    if (o.status === 'cancelled') continue;
    // Split-aware amounts: a split bill's ₹ lands in each method it was paid with.
    // Count / discount / top-items are attributed to the DOMINANT method (largest slice) —
    // splitting item lines across tenders isn't meaningful, but the money must reconcile.
    const tenders = orderTenderBuckets(o); // folds manual → cash; unknown → unpaid
    for (const t of tenders) {
      const dest = bm[t.method] || bm.unpaid;
      dest.amount += t.amount || 0;
    }
    const dominant = tenders.reduce((a, b2) => (b2.amount > a.amount ? b2 : a), tenders[0]);
    const b = bm[dominant?.method] || bm.unpaid;
    b.count += 1;
    b.discount += o.discountAmount || 0;
    for (const it of o.items || []) {
      if (it.billAdjustment?.voided) continue; // post-settle voided line — not sold
      const name = it.name || 'Item';
      const cur = b._items.get(name) || { name, qty: 0, revenue: 0 };
      const qty = Number(it.quantity) || 0;
      cur.qty += qty;
      cur.revenue += qty * (Number(it.price) || 0);
      b._items.set(name, cur);
    }
  }
  const round2 = (n) => Math.round(n * 100) / 100;
  const out = {};
  for (const [k, b] of Object.entries(bm)) {
    const items = [...b._items.values()]
      .sort((a, z) => z.qty - a.qty)
      .slice(0, topN) // a sanity bound on payload size, not an editorial cut
      .map((i) => ({ name: i.name, qty: i.qty, revenue: round2(i.revenue) }));
    out[k] = { count: b.count, amount: round2(b.amount), discount: round2(b.discount), items };
  }
  return out;
}

export async function getCurrentShift(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const shift = await ShiftReport.findOne({ restaurantId, status: 'open' }).lean();
    if (!shift) {
      const lastClose = await ShiftReport.findOne({ restaurantId, status: 'closed' }).sort({ closedAt: -1 }).lean();
      return res.json({ open: false, lastClose: lastClose || null });
    }

    const rid = new mongoose.Types.ObjectId(restaurantId);
    const from = shift.windowFrom || shift.openedAt || shift.createdAt;
    const to = new Date();

    // All four window reads plus the restaurant's GST rate are independent —
    // fetch in one round trip, then tally in memory.
    const [orders, expenses, discSessions, creditPOsRaw, restaurantDoc, supplierOut] = await Promise.all([
      Order.find({ restaurantId: rid, createdAt: { $gte: from, $lte: to }, 'internal.isInternal': { $ne: true } })
        .select('total paymentMethod payment.split payment.status orderType status orderNumber createdAt tableNumber items discountAmount sessionId charges appliedOffer appliedCombos manualDiscount').lean(),
      Expense.find({
        restaurantId: rid, 'approval.status': 'approved',
        'voided.isVoided': { $ne: true }, occurredAt: { $gte: from, $lte: to },
      }).select('type amount paymentMode cashSource paidTo category subCategory poId occurredAt notes inventoryItems')
        .populate('category', 'name').lean(),
      TableSession.find({
        restaurantId: rid, 'payment.status': 'paid', 'payment.method': { $in: ['cash', 'manual'] },
        'payment.paidAt': { $gte: from, $lte: to }, discountAmount: { $gt: 0 },
      }).select('discountAmount').lean(),
      findCreditPOs(rid, { from, to, toInclusive: true, receivedOnly: true }),
      Restaurant.findById(rid).select('settings.gstRatePercent').lean(),
      supplierCashOut(rid, { from, to, inclusiveEnd: true }),
    ]);
    const gstRatePercent = restaurantDoc?.settings?.gstRatePercent;
    let cashSales = 0, upi = 0, card = 0, online = 0, unpaid = 0, revenue = 0, count = 0;
    const saleEntries = [];
    for (const o of orders) {
      if (o.status === 'cancelled') continue;
      const amt = o.total || 0;
      revenue += amt; count += 1;
      // No payment method yet = order still cooking / table open → UNPAID, not online.
      const isUnpaid = !o.paymentMethod && !isSplitTender(o);
      // Split-aware: distribute the bill's ₹ across the methods it was actually paid with,
      // so the drawer expects only the CASH portion of a split (not the whole bill).
      const tenders = orderTenderBuckets(o); // folds manual → cash
      for (const t of tenders) {
        if (t.method === 'cash') cashSales += t.amount;
        else if (t.method === 'upi') upi += t.amount;
        else if (t.method === 'card') card += t.amount;
        else if (t.method === 'online') online += t.amount;
        else unpaid += t.amount;
      }
      const hasCash = tenders.some((t) => t.method === 'cash');
      const split = isSplitTender(o);
      saleEntries.push({
        id: String(o._id), kind: 'sale', channel: hasCash ? 'cash' : 'online',
        title: o.tableNumber != null ? `Table ${o.tableNumber}` : (o.orderNumber || 'Sale'),
        label: o.orderNumber || 'Sale',
        method: split ? 'split' : (o.paymentMethod || 'unpaid'),
        split: split ? tenders.map((t) => ({ method: t.method, amount: t.amount })) : undefined,
        unpaid: isUnpaid,
        amount: amt, at: o.createdAt,
      });
    }

    // Money-out ledger rows in window (approved, not voided, ALL payment modes) — fetched
    // above. Only CASH movements reduce the physical drawer (the *Total accumulators); the
    // non-cash rows (UPI/card/bank) still show in the feed so the register reflects the
    // Expenses ledger, but they never touch cash-in-hand.
    let expenseTotal = 0, withdrawalTotal = 0, depositTotal = 0;
    // Digital money-out (UPI/card/bank) tracked separately: it never touches the
    // physical drawer, but the register must still RECORD it — otherwise a UPI
    // expense from the Expenses tab looks like it vanished. 'credit' is pay-later,
    // not money out yet, so it stays out of these totals (feed-only).
    let digitalExpenseTotal = 0, digitalWithdrawalTotal = 0;
    const entries = [];
    for (const e of expenses) {
      const amt = e.amount || 0;
      const isCash = e.paymentMode === 'cash';
      if (isCash) {
        // Reserve-paid expenses came from the accumulated reserve, not today's till — they
        // don't reduce the drawer's expected cash (but still appear in the feed below).
        if (e.type === 'expense') { if (e.cashSource !== 'reserve') expenseTotal += amt; }
        else if (e.type === 'withdrawal') withdrawalTotal += amt;
        else if (e.type === 'deposit') depositTotal += amt;
      } else if (e.paymentMode !== 'credit') {
        if (e.type === 'expense') digitalExpenseTotal += amt;
        else if (e.type === 'withdrawal') digitalWithdrawalTotal += amt;
      }
      const item = Array.isArray(e.inventoryItems) && e.inventoryItems[0] ? e.inventoryItems[0] : null;
      const categoryName = e.category?.name || '';
      // Primary title = what was bought / paid, in plain words.
      const title = item?.name
        || (e.poId ? 'Stock purchase (PO)' : null)
        || (e.type === 'withdrawal' ? (e.subCategory || e.notes || e.paidTo || 'Personal use') : null)
        || e.subCategory || e.paidTo || categoryName || (e.type === 'deposit' ? 'Cash deposit' : 'Expense');
      entries.push({
        id: String(e._id), kind: e.type, channel: isCash ? 'cash' : 'online',
        mode: e.paymentMode,
        label: title, title,
        category: categoryName,
        vendor: e.paidTo || '',
        note: e.notes || '',
        item: item ? { name: item.name, quantity: item.quantity, unit: item.unit } : null,
        amount: amt, at: e.occurredAt, poId: e.poId ? String(e.poId) : null,
      });
    }

    // Supplier payments — money movements, never expenses — paid in this window.
    const supplierPaymentTotal = supplierOut.drawer;
    for (const p of supplierOut.list) {
      entries.push({
        id: p.id, kind: 'supplier_payment', channel: p.mode === 'cash' ? 'cash' : 'online', mode: p.mode,
        label: `Paid ${p.supplierName}`, title: `Paid ${p.supplierName}`, category: 'Supplier payment',
        vendor: p.supplierName, note: p.cashSource === 'reserve' ? 'From reserve' : '', item: null,
        amount: p.amount, at: p.at, poId: null,
      });
    }

    // Unified feed: sales (cash/online) + cash ledger movements, newest first.
    const allEntries = [...saleEntries, ...entries].sort((a, b) => new Date(b.at) - new Date(a.at));

    // Discounts on cash-settled bills (fetched above) — net the give-away out so a free
    // bill doesn't read as a shortage at count.
    const discounts = Math.round(discSessions.reduce((s, x) => s + (x.discountAmount || 0), 0) * 100) / 100;

    const openingFloat = shift.openingFloat || 0;
    // Discounts are NOT subtracted: settle writes the NET total onto each order
    // (distributeSessionTotals), so cashSales is already post-discount money.
    // `discounts` stays in the payload purely as give-away information.
    const expected = openingFloat + cashSales + depositTotal - expenseTotal - withdrawalTotal - supplierPaymentTotal;

    // Credit POs received (unpaid) in window (fetched above) → non-cash notes.
    const creditPOs = creditPOsRaw.map((p) => ({
      poId: String(p._id), supplierName: p.supplierId?.name || 'Supplier',
      amount: p.totalAmount || 0, receivedAt: p.receivedAt,
    }));

    // ---- Petty cash FUND (all-time, not window-bound — the float carries across days) ----
    // Deposited into petty − spent from petty = balance available in the box.
    const pettyCash = { deposited: 0, spent: 0, balance: 0 };
    const pettyCatIds = (await ExpenseCategory.find({ $or: [{ restaurantId: rid }, { restaurantId: null }], name: /petty/i }).select('_id').lean()).map((c) => c._id);
    if (pettyCatIds.length) {
      const pettyAgg = await Expense.aggregate([
        { $match: {
          restaurantId: rid, category: { $in: pettyCatIds },
          'approval.status': 'approved', 'voided.isVoided': { $ne: true },
        } },
        { $group: { _id: '$type', total: { $sum: '$amount' } } },
      ]);
      for (const row of pettyAgg) {
        if (row._id === 'deposit') pettyCash.deposited = row.total || 0;
        else if (row._id === 'expense') pettyCash.spent = row.total || 0;
      }
      pettyCash.balance = Math.round((pettyCash.deposited - pettyCash.spent) * 100) / 100;
    }

    res.json({
      open: true,
      shiftId: String(shift._id),
      openedAt: shift.openedAt, openedByName: shift.openedByName || '',
      openingFloat,
      cash: { sales: cashSales, discounts, deposits: depositTotal, expenses: expenseTotal, withdrawals: withdrawalTotal, supplierPayments: supplierPaymentTotal, expected },
      // `unpaid` = orders not yet settled (still cooking / open table) — money not collected,
      // so it's excluded from the online total and the "in all" collected total below.
      digital: {
        upi, card, online, unpaid,
        total: Math.round((upi + card + online) * 100) / 100,
        // Net that should land in the bank = digital collected − digital paid out (UPI/card/bank/supplier).
        netToBank: Math.round((upi + card + online - digitalExpenseTotal - digitalWithdrawalTotal - supplierOut.bank) * 100) / 100,
      },
      // Money paid OUT digitally (UPI/card/bank) in this shift window — recorded
      // for visibility; does not change cash `expected` or the collected totals.
      digitalOut: {
        expenses: Math.round(digitalExpenseTotal * 100) / 100,
        withdrawals: Math.round(digitalWithdrawalTotal * 100) / 100,
        supplierPayments: supplierOut.bank,
        total: Math.round((digitalExpenseTotal + digitalWithdrawalTotal + supplierOut.bank) * 100) / 100,
      },
      inAllTotal: Math.round((expected + upi + card + online) * 100) / 100,
      gstCollected: await sumGstCollected(orders, gstRatePercent),
      // Flash POS: counter tokens still carrying an unpaid tab in this window.
      // Surfaced on the close sheet so a forgotten tab is seen BEFORE the drawer
      // is counted. Informational — it never blocks the close.
      openTokenTabs: (() => {
        const tabs = orders.filter(
          (o) => o.orderType === 'counter'
            && o.status !== 'cancelled'
            && o.status !== 'rejected'
            && o.payment?.status !== 'paid',
        );
        return {
          count: tabs.length,
          total: Math.round(tabs.reduce((sum, o) => sum + (Number(o.total) || 0), 0)),
        };
      })(),
      entries: allEntries, creditPOs,
      pettyCash,
      orders: { count, revenue },
      // Per-payment-method breakdown: count / amount / discount / top items sold on each.
      byMethod: buildPaymentBreakdown(orders),
    });
  } catch (err) { next(err); }
}

/**
 * GET /shifts/report — the full daily report for the current (or last-closed) drawer,
 * shaped for the 9 Teas-style day sheet: dining sale by payment, online sale by
 * aggregator, itemised expenses grouped by category, personal use, and cash-in-hand
 * vs cash-in-drawer. Read-only aggregation over Orders + the Expense ledger.
 */
export async function getDailyReport(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const rid = new mongoose.Types.ObjectId(restaurantId);

    // A specific past shift (from the Day-Close history) — else the open shift, else the
    // most recently closed one.
    let shift;
    const { shiftId } = req.query || {};
    if (shiftId && mongoose.Types.ObjectId.isValid(String(shiftId))) {
      shift = await ShiftReport.findOne({ _id: shiftId, restaurantId }).lean();
    } else {
      shift = await ShiftReport.findOne({ restaurantId, status: 'open' }).lean();
      if (!shift) shift = await ShiftReport.findOne({ restaurantId, status: 'closed' }).sort({ closedAt: -1 }).lean();
    }
    if (!shift) return res.json({ hasData: false });

    const from = shift.windowFrom || shift.openedAt || shift.createdAt;
    const to = shift.status === 'closed' ? (shift.closedAt || new Date()) : new Date();
    const restaurant = await Restaurant.findById(rid).select('name flags settings.businessDayStart').lean();
    const extendedReport = restaurant?.flags?.dailyReportBankOut === true;

    // ---- Sales (exclude cancelled) ----
    const orders = await Order.find({ restaurantId: rid, createdAt: { $gte: from, $lte: to }, status: { $ne: 'cancelled' }, 'internal.isInternal': { $ne: true } })
      .select('total paymentMethod payment.split source items discountAmount').lean();
    // Dining-only (exclude Swiggy/Zomato) per-method breakdown with top items sold.
    const byMethod = buildPaymentBreakdown(orders.filter((o) => o.source !== 'swiggy' && o.source !== 'zomato'));
    const dining = { total: 0, cash: 0, upi: 0, card: 0, online: 0, unpaid: 0 };
    const online = { swiggy: 0, zomato: 0 };
    for (const o of orders) {
      const amt = o.total || 0;
      if (o.source === 'swiggy') { online.swiggy += amt; continue; }
      if (o.source === 'zomato') { online.zomato += amt; continue; }
      dining.total += amt;
      // Split-aware: a split bill's ₹ lands in each method it was paid with (folds manual →
      // cash); no payment method yet = still cooking / open table → 'unpaid'. cashSales below
      // reads dining.cash, so this must only credit the cash slice of a split — not the whole bill.
      for (const t of orderTenderBuckets(o)) {
        if (dining[t.method] != null) dining[t.method] += t.amount;
        else dining.unpaid += t.amount;
      }
    }

    // ---- Expenses / personal use / deposits (approved, in window; ALL payment modes) ----
    // Show every recorded expense (cash + UPI/card/bank) in the money-out sections so the
    // report matches the Expenses ledger. Only CASH movements reduce cash-in-hand — those
    // are tallied separately (cash*Total) and drive the drawer math below.
    const expDocs = await Expense.find({
      restaurantId: rid, 'approval.status': 'approved',
      'voided.isVoided': { $ne: true }, occurredAt: { $gte: from, $lte: to },
    }).select('type amount paymentMode cashSource paidTo subCategory notes category inventoryItems poId').populate('category', 'name').lean();

    const groups = {}; // categoryName -> items[]
    const personalUse = [];
    let expenseTotal = 0, personalTotal = 0, depositTotal = 0;             // all modes (display)
    let cashExpenseTotal = 0, cashPersonalTotal = 0, cashDepositTotal = 0; // cash only (drawer math)
    let digitalExpenseTotal = 0, digitalPersonalTotal = 0;                 // UPI/card/bank (bank recon)
    for (const e of expDocs) {
      const amt = e.amount || 0;
      const isCash = e.paymentMode === 'cash';
      // Digital = paid out of a bank/UPI account (not physical cash, not owed-on-credit).
      const isDigital = !isCash && e.paymentMode !== 'credit';
      if (e.type === 'withdrawal') {
        personalUse.push({ name: e.subCategory || e.notes || e.paidTo || 'Personal use', amount: amt, mode: e.paymentMode });
        personalTotal += amt; if (isCash) cashPersonalTotal += amt; else if (isDigital) digitalPersonalTotal += amt; continue;
      }
      if (e.type === 'deposit') { depositTotal += amt; if (isCash) cashDepositTotal += amt; continue; }
      expenseTotal += amt;
      // Reserve-paid cash expenses stay in the display total/groups but skip the drawer accumulator.
      if (isCash) { if (e.cashSource !== 'reserve') cashExpenseTotal += amt; }
      else if (isDigital) digitalExpenseTotal += amt;
      const cat = e.category?.name || 'Other';
      const item = Array.isArray(e.inventoryItems) && e.inventoryItems[0] ? e.inventoryItems[0] : null;
      (groups[cat] = groups[cat] || []).push({
        name: item?.name || e.subCategory || e.paidTo || (e.poId ? 'PO payment' : 'Expense'),
        qty: item ? item.quantity : null, unit: item ? item.unit : null, amount: amt, mode: e.paymentMode,
      });
    }
    const expenses = Object.entries(groups)
      .map(([category, items]) => ({ category, items, subtotal: items.reduce((s, i) => s + i.amount, 0) }))
      .sort((a, b) => b.subtotal - a.subtotal);

    // Supplier payments — money movements, never expenses — paid in this window.
    const supplierOut = await supplierCashOut(rid, { from, to, inclusiveEnd: true });

    // Discounts / give-aways (incl. lucky free bills) on cash-settled bills in the window.
    // dining.cash counts orders at their FULL total, so the discount must be netted out —
    // otherwise a free bill would show as cash never collected and cause a false shortage.
    const cashSessions = await TableSession.find({
      restaurantId: rid, 'payment.status': 'paid', 'payment.method': { $in: ['cash', 'manual'] },
      'payment.paidAt': { $gte: from, $lte: to }, discountAmount: { $gt: 0 },
    }).select('discountAmount').lean();
    const discounts = Math.round(cashSessions.reduce((s, x) => s + (x.discountAmount || 0), 0) * 100) / 100;

    const openingFloat = shift.openingFloat || 0;
    const cashSales = dining.cash;
    // Only CASH movements affect the physical drawer — UPI/card/bank expenses are shown in
    // the report but never reduce cash-in-hand.
    // No `- discounts`: order totals are already net of the bill's discount.
    const cashInHand = Math.round((openingFloat + cashSales + cashDepositTotal - cashExpenseTotal - cashPersonalTotal - supplierOut.drawer) * 100) / 100;
    const counted = shift.status === 'closed' ? (shift.paymentSummary?.cash?.actual ?? null) : null;

    // Internal / given-away (bogus punches) in the window — by dish, staff, reason.
    const internal = await buildGiveawayBreakdown(rid, from, to);

    const cashBlock = {
      // CASH block reflects the physical-drawer math → cash-only movements.
      openingFloat, cashSales, discounts, deposits: cashDepositTotal, expenses: cashExpenseTotal, personalUse: cashPersonalTotal,
      supplierPayments: supplierOut.drawer,
      cashInHand, cashInDrawer: counted, variance: counted != null ? Math.round((counted - cashInHand) * 100) / 100 : null,
    };

    // Extended (9 Teas-style) report: keep a chosen float for tomorrow and bank the rest.
    // `retainedFloat` is owner-entered at close (null until then). Cash to bank is drawn from
    // the counted cash when available, else the expected cash-in-hand.
    if (extendedReport) {
      const retainedFloat = shift.retainedFloat != null ? Number(shift.retainedFloat) : null;
      cashBlock.retainedFloat = retainedFloat;
      if (retainedFloat != null) {
        const base = counted != null ? counted : cashInHand;
        cashBlock.cashToBank = Math.round((base - retainedFloat) * 100) / 100;
      } else {
        cashBlock.cashToBank = null;
      }

      // Envelope lines only when the envelope is enabled (cashEnvelope AND
      // dailyReportBankOut — the latter is `extendedReport` here). Off → neither key,
      // and no extra query for outlets that never turned it on.
      if (restaurant?.flags?.cashEnvelope === true) {
        cashBlock.envelopeDeposited = await envelopeDepositsTotal(rid, { from, to, inclusiveEnd: true });
        // The balance is a LIVE figure (now), not a snapshot at this shift's close —
        // so it is only attached to the open shift or the outlet's most recent
        // closed shift. A past report omits it rather than printing today's
        // balance under an old date.
        let isCurrentShift = shift.status === 'open';
        if (!isCurrentShift && shift.status === 'closed') {
          const latestClosed = await ShiftReport.findOne({ restaurantId, status: 'closed' })
            .sort({ closedAt: -1 }).select('_id').lean();
          isCurrentShift = !!latestClosed && String(latestClosed._id) === String(shift._id);
        }
        if (isCurrentShift) {
          const envelope = await getEnvelope(rid);
          if (envelope.started) cashBlock.envelopeBalance = envelope.balance;
        }
      }
    }

    // DIGITAL (UPI/Card) reconciliation — the mirror of the cash drawer, but its "drawer" is
    // the bank/UPI account. Digital money in (UPI + card + online, all settle to a bank) minus
    // digital money out (UPI/card/bank expenses + withdrawals) = what should net into the bank.
    // Purely a report line: it never touches the cash-in-hand math above.
    const digital = (() => {
      const upiSales = Math.round(dining.upi * 100) / 100;
      const cardSales = Math.round(dining.card * 100) / 100;
      const onlineSales = Math.round(dining.online * 100) / 100;
      const salesIn = Math.round((dining.upi + dining.card + dining.online) * 100) / 100;
      const expenses = Math.round(digitalExpenseTotal * 100) / 100;
      const withdrawals = Math.round(digitalPersonalTotal * 100) / 100;
      const supplierPayments = Math.round(supplierOut.bank * 100) / 100;
      const netToBank = Math.round((salesIn - digitalExpenseTotal - digitalPersonalTotal - supplierOut.bank) * 100) / 100;
      return { upiSales, cardSales, onlineSales, salesIn, expenses, withdrawals, supplierPayments, netToBank };
    })();

    res.json({
      hasData: true,
      extendedReport,
      restaurantName: restaurant?.name || '',
      // The drawer's business day (same anchor the Master Register uses), not the
      // close instant — an auto-close at the boundary lands on the next calendar day.
      date: businessDateIST(shift.shiftDate || from, businessDayOffsetMinutes(restaurant)),
      status: shift.status,
      openedAt: shift.openedAt,
      dining,
      byMethod,
      online,
      // Combined Dining + Aggregator sale — the "GRAND TOTAL SALE" line on the day sheet.
      grandTotalSale: Math.round((dining.total + online.swiggy + online.zomato) * 100) / 100,
      expenses: { groups: expenses, total: expenseTotal },
      personalUse: { items: personalUse, total: personalTotal },
      deposits: depositTotal,
      discounts,
      internal,
      cash: cashBlock,
      digital,
      supplierPayments: supplierOut.list.map((p) => ({ name: p.supplierName, amount: p.amount, mode: p.mode, fromReserve: p.cashSource === 'reserve' })),
    });
  } catch (err) { next(err); }
}
