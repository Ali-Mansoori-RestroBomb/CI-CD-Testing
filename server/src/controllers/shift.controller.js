import ShiftReport from '../models/ShiftReport.js';
import Order from '../models/Order.js';
import mongoose from 'mongoose';
import Expense from '../models/Expense.js';
import PurchaseOrder from '../models/PurchaseOrder.js';
import Restaurant from '../models/Restaurant.js';
import TableSession from '../models/TableSession.js';
import { businessDayOffsetMinutes } from '../utils/operatingHours.js';
import { resolveWindow } from './todayReport.controller.js';

function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

export async function closeShift(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { actualCash, notes } = req.body;

    // Prefer the currently-open drawer; fall back to the legacy ad-hoc window.
    const openDrawer = await ShiftReport.findOne({ restaurantId, status: 'open' });
    const shiftStart = (openDrawer?.windowFrom || openDrawer?.openedAt)
      ? new Date(openDrawer.windowFrom || openDrawer.openedAt)
      : (req.body.openedAt ? new Date(req.body.openedAt) : new Date(new Date().setHours(0, 0, 0, 0)));
    const shiftEnd = new Date();
    const openingFloatResolved = openDrawer
      ? (openDrawer.openingFloat || 0)
      : Math.max(0, Number(req.body.openingFloat) || 0);

    const orders = await Order.find({
      restaurantId,
      createdAt: { $gte: shiftStart, $lte: shiftEnd },
      'internal.isInternal': { $ne: true },
    }).lean();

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
      switch (order.paymentMethod) {
        case 'cash':
        case 'manual': // manual folds into cash — must match getCurrentShift's live drawer math
          cashExpected += amount;
          break;
        case 'card':
          cardTotal += amount;
          break;
        case 'upi':
          upiTotal += amount;
          break;
        default:
          onlineTotal += amount;
          break;
      }
    }

    const cashSales = cashExpected; // the loop above summed cash-payment orders

    const denominations = Array.isArray(req.body.denominations)
      ? req.body.denominations
          .filter((d) => d && typeof d === 'object')
          .map((d) => ({ note: Number(d.note) || 0, count: Math.max(0, Math.round(Number(d.count) || 0)) }))
          .filter((d) => d.note > 0 && d.count > 0)
      : [];

    const cashAgg = await Expense.aggregate([
      {
        $match: {
          restaurantId: new mongoose.Types.ObjectId(restaurantId),
          paymentMode: 'cash',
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
    // Net out give-away discounts (incl. lucky free bills) on cash bills — cashSales counts
    // orders at full total, so without this a free bill causes a false drawer shortage.
    const discSessionsClose = await TableSession.find({
      restaurantId, 'payment.status': 'paid', 'payment.method': { $in: ['cash', 'manual'] },
      'payment.paidAt': { $gte: shiftStart, $lte: shiftEnd }, discountAmount: { $gt: 0 },
    }).select('discountAmount').lean();
    const cashDiscountsTotal = Math.round(discSessionsClose.reduce((s, x) => s + (x.discountAmount || 0), 0) * 100) / 100;
    const expectedCash = openingFloatResolved + cashSales + cashDepositsTotal - cashExpensesTotal - cashWithdrawalsTotal - cashDiscountsTotal;

    const reportFields = {
      restaurantId,
      status: 'closed',
      shiftDate: shiftStart,
      openedAt: shiftStart,
      closedAt: shiftEnd,
      closedBy: req.user.id,
      closedByName: req.user.name || req.user.email,
      openingFloat: openingFloatResolved,
      openedBy: openDrawer?.openedBy || req.user.id,
      openedByName: openDrawer?.openedByName || req.user.name || req.user.email,
      denominations,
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
      cancelledOrders,
      cancelledAmount,
      notes: notes || '',
    };

    let report;
    if (openDrawer) {
      openDrawer.set(reportFields);
      report = await openDrawer.save();
    } else {
      report = await ShiftReport.create(reportFields);
    }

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
    const existing = await ShiftReport.findOne({ restaurantId, status: 'open' }).lean();
    if (existing) return res.status(409).json({ error: 'A drawer is already open. Close it before opening a new one.' });

    const openingFloat = Math.max(0, Number(req.body?.openingFloat) || 0);
    const now = new Date();

    // Late open must not orphan the morning's sales: the register window starts at
    // the business-day start (or the previous drawer's close, whichever is later),
    // not at the moment the cashier taps "Open".
    const rest = await Restaurant.findById(restaurantId).select('settings.businessDayStart').lean();
    const offsetMin = businessDayOffsetMinutes(rest);
    const dayStart = new Date(now);
    dayStart.setHours(0, 0, 0, 0);
    dayStart.setMinutes(dayStart.getMinutes() + offsetMin);
    if (dayStart > now) dayStart.setDate(dayStart.getDate() - 1); // before day-start hour → the business day began yesterday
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
      res.status(201).json({ shift });
    } catch (err) {
      // Partial-unique index lost a race → another drawer opened first.
      if (err?.code === 11000) return res.status(409).json({ error: 'A drawer is already open.' });
      throw err;
    }
  } catch (err) { next(err); }
}

/**
 * Break down sales by payment method for the drawer view: per method (cash / upi / card /
 * online) return order count, amount, discount given, and the top items sold on that method.
 * `cash` folds in `manual`; null/other payment methods bucket into `online` (mirrors the
 * existing cash/digital sums so the counts line up with the amounts already shown).
 * Orders must be fetched with `items` + `discountAmount` selected.
 */
export function buildPaymentBreakdown(orders, { topN = 8 } = {}) {
  // A missing payment method = not yet settled (order still cooking / open table) → 'unpaid',
  // NOT 'online'. Only an explicit 'online' method counts as an online sale.
  const bucket = (m) =>
    (m === 'cash' || m === 'manual') ? 'cash'
      : m === 'upi' ? 'upi'
        : m === 'card' ? 'card'
          : m === 'online' ? 'online'
            : 'unpaid';
  const bm = {
    cash: { count: 0, amount: 0, discount: 0, _items: new Map() },
    upi: { count: 0, amount: 0, discount: 0, _items: new Map() },
    card: { count: 0, amount: 0, discount: 0, _items: new Map() },
    online: { count: 0, amount: 0, discount: 0, _items: new Map() },
    unpaid: { count: 0, amount: 0, discount: 0, _items: new Map() },
  };
  for (const o of orders) {
    if (o.status === 'cancelled') continue;
    const b = bm[bucket(o.paymentMethod)];
    b.count += 1;
    b.amount += o.total || 0;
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
      .slice(0, topN)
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

    // All four window reads are independent — fetch in parallel, then tally in memory.
    const [orders, expenses, discSessions, creditPOsRaw] = await Promise.all([
      Order.find({ restaurantId: rid, createdAt: { $gte: from, $lte: to }, 'internal.isInternal': { $ne: true } })
        .select('total paymentMethod status orderNumber createdAt tableNumber items discountAmount').lean(),
      Expense.find({
        restaurantId: rid, 'approval.status': 'approved',
        'voided.isVoided': { $ne: true }, occurredAt: { $gte: from, $lte: to },
      }).select('type amount paymentMode paidTo category subCategory poId occurredAt notes inventoryItems')
        .populate('category', 'name').lean(),
      TableSession.find({
        restaurantId: rid, 'payment.status': 'paid', 'payment.method': { $in: ['cash', 'manual'] },
        'payment.paidAt': { $gte: from, $lte: to }, discountAmount: { $gt: 0 },
      }).select('discountAmount').lean(),
      PurchaseOrder.find({
        restaurantId: rid, paymentStatus: 'unpaid', status: 'received',
        receivedAt: { $gte: from, $lte: to },
      }).select('totalAmount supplierId receivedAt').populate('supplierId', 'name').lean(),
    ]);
    let cashSales = 0, upi = 0, card = 0, online = 0, unpaid = 0, revenue = 0, count = 0;
    const saleEntries = [];
    for (const o of orders) {
      if (o.status === 'cancelled') continue;
      const amt = o.total || 0;
      revenue += amt; count += 1;
      const isCashSale = o.paymentMethod === 'cash' || o.paymentMethod === 'manual';
      // No payment method yet = order still cooking / table open → UNPAID, not online.
      const isUnpaid = !o.paymentMethod;
      if (isCashSale) cashSales += amt;
      else if (o.paymentMethod === 'upi') upi += amt;
      else if (o.paymentMethod === 'card') card += amt;
      else if (o.paymentMethod === 'online') online += amt;
      else unpaid += amt;
      saleEntries.push({
        id: String(o._id), kind: 'sale', channel: isCashSale ? 'cash' : 'online',
        title: o.tableNumber != null ? `Table ${o.tableNumber}` : (o.orderNumber || 'Sale'),
        label: o.orderNumber || 'Sale',
        method: o.paymentMethod || 'unpaid',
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
        if (e.type === 'expense') expenseTotal += amt;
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
    // Unified feed: sales (cash/online) + cash ledger movements, newest first.
    const allEntries = [...saleEntries, ...entries].sort((a, b) => new Date(b.at) - new Date(a.at));

    // Discounts on cash-settled bills (fetched above) — net the give-away out so a free
    // bill doesn't read as a shortage at count.
    const discounts = Math.round(discSessions.reduce((s, x) => s + (x.discountAmount || 0), 0) * 100) / 100;

    const openingFloat = shift.openingFloat || 0;
    const expected = openingFloat + cashSales - discounts + depositTotal - expenseTotal - withdrawalTotal;

    // Credit POs received (unpaid) in window (fetched above) → non-cash notes.
    const creditPOs = creditPOsRaw.map((p) => ({
      poId: String(p._id), supplierName: p.supplierId?.name || 'Supplier',
      amount: p.totalAmount || 0, receivedAt: p.receivedAt,
    }));

    res.json({
      open: true,
      shiftId: String(shift._id),
      openedAt: shift.openedAt, openedByName: shift.openedByName || '',
      openingFloat,
      cash: { sales: cashSales, discounts, deposits: depositTotal, expenses: expenseTotal, withdrawals: withdrawalTotal, expected },
      // `unpaid` = orders not yet settled (still cooking / open table) — money not collected,
      // so it's excluded from the online total and the "in all" collected total below.
      digital: { upi, card, online, unpaid, total: Math.round((upi + card + online) * 100) / 100 },
      // Money paid OUT digitally (UPI/card/bank) in this shift window — recorded
      // for visibility; does not change cash `expected` or the collected totals.
      digitalOut: {
        expenses: Math.round(digitalExpenseTotal * 100) / 100,
        withdrawals: Math.round(digitalWithdrawalTotal * 100) / 100,
        total: Math.round((digitalExpenseTotal + digitalWithdrawalTotal) * 100) / 100,
      },
      inAllTotal: Math.round((expected + upi + card + online) * 100) / 100,
      entries: allEntries, creditPOs,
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
    const restaurant = await Restaurant.findById(rid).select('name').lean();

    // ---- Sales (exclude cancelled) ----
    const orders = await Order.find({ restaurantId: rid, createdAt: { $gte: from, $lte: to }, status: { $ne: 'cancelled' }, 'internal.isInternal': { $ne: true } })
      .select('total paymentMethod source items discountAmount').lean();
    // Dining-only (exclude Swiggy/Zomato) per-method breakdown with top items sold.
    const byMethod = buildPaymentBreakdown(orders.filter((o) => o.source !== 'swiggy' && o.source !== 'zomato'));
    const dining = { total: 0, cash: 0, upi: 0, card: 0, online: 0, unpaid: 0 };
    const online = { swiggy: 0, zomato: 0 };
    for (const o of orders) {
      const amt = o.total || 0;
      if (o.source === 'swiggy') { online.swiggy += amt; continue; }
      if (o.source === 'zomato') { online.zomato += amt; continue; }
      dining.total += amt;
      // No payment method = not yet settled (still cooking / open table) → 'unpaid', not 'online'.
      const m = (o.paymentMethod === 'cash' || o.paymentMethod === 'manual') ? 'cash'
        : o.paymentMethod === 'upi' ? 'upi' : o.paymentMethod === 'card' ? 'card'
          : o.paymentMethod === 'online' ? 'online' : 'unpaid';
      dining[m] += amt;
    }

    // ---- Expenses / personal use / deposits (approved, in window; ALL payment modes) ----
    // Show every recorded expense (cash + UPI/card/bank) in the money-out sections so the
    // report matches the Expenses ledger. Only CASH movements reduce cash-in-hand — those
    // are tallied separately (cash*Total) and drive the drawer math below.
    const expDocs = await Expense.find({
      restaurantId: rid, 'approval.status': 'approved',
      'voided.isVoided': { $ne: true }, occurredAt: { $gte: from, $lte: to },
    }).select('type amount paymentMode paidTo subCategory notes category inventoryItems poId').populate('category', 'name').lean();

    const groups = {}; // categoryName -> items[]
    const personalUse = [];
    let expenseTotal = 0, personalTotal = 0, depositTotal = 0;             // all modes (display)
    let cashExpenseTotal = 0, cashPersonalTotal = 0, cashDepositTotal = 0; // cash only (drawer math)
    for (const e of expDocs) {
      const amt = e.amount || 0;
      const isCash = e.paymentMode === 'cash';
      if (e.type === 'withdrawal') {
        personalUse.push({ name: e.subCategory || e.notes || e.paidTo || 'Personal use', amount: amt, mode: e.paymentMode });
        personalTotal += amt; if (isCash) cashPersonalTotal += amt; continue;
      }
      if (e.type === 'deposit') { depositTotal += amt; if (isCash) cashDepositTotal += amt; continue; }
      expenseTotal += amt; if (isCash) cashExpenseTotal += amt;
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
    const cashInHand = Math.round((openingFloat + cashSales - discounts + cashDepositTotal - cashExpenseTotal - cashPersonalTotal) * 100) / 100;
    const counted = shift.status === 'closed' ? (shift.paymentSummary?.cash?.actual ?? null) : null;

    // Internal / given-away (bogus punches) in the window — by reason and by staff.
    const internalOrders = await Order.find({
      restaurantId: rid, createdAt: { $gte: from, $lte: to }, status: { $ne: 'cancelled' }, 'internal.isInternal': true,
    }).select('internal').lean();
    const reasonMap = new Map();
    const staffMap = new Map();
    let intCount = 0, intCost = 0, intMenu = 0;
    for (const o of internalOrders) {
      const i = o.internal || {};
      const cost = Number(i.costValue) || 0, menu = Number(i.menuValue) || 0;
      intCount += 1; intCost += cost; intMenu += menu;
      const rk = i.reason || 'other';
      const r = reasonMap.get(rk) || { reason: rk, count: 0, cost: 0, menu: 0 };
      r.count += 1; r.cost += cost; r.menu += menu; reasonMap.set(rk, r);
      const sk = i.staffId ? String(i.staffId) : 'unknown';
      const s = staffMap.get(sk) || { staffId: sk, staffName: i.staffName || 'Unknown', count: 0, cost: 0, menu: 0 };
      s.count += 1; s.cost += cost; s.menu += menu; staffMap.set(sk, s);
    }
    const round2 = (n) => Math.round(n * 100) / 100;
    const internal = {
      total: { count: intCount, cost: round2(intCost), menu: round2(intMenu) },
      byReason: [...reasonMap.values()].map((r) => ({ ...r, cost: round2(r.cost), menu: round2(r.menu) })).sort((a, b) => b.menu - a.menu),
      byStaff: [...staffMap.values()].map((s) => ({ ...s, cost: round2(s.cost), menu: round2(s.menu) })).sort((a, b) => b.menu - a.menu),
    };

    res.json({
      hasData: true,
      restaurantName: restaurant?.name || '',
      date: to,
      status: shift.status,
      openedAt: shift.openedAt,
      dining,
      byMethod,
      online,
      expenses: { groups: expenses, total: expenseTotal },
      personalUse: { items: personalUse, total: personalTotal },
      deposits: depositTotal,
      discounts,
      internal,
      cash: {
        // CASH block reflects the physical-drawer math → cash-only movements.
        openingFloat, cashSales, discounts, deposits: cashDepositTotal, expenses: cashExpenseTotal, personalUse: cashPersonalTotal,
        cashInHand, cashInDrawer: counted, variance: counted != null ? Math.round((counted - cashInHand) * 100) / 100 : null,
      },
    });
  } catch (err) { next(err); }
}
