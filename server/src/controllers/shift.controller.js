import ShiftReport from '../models/ShiftReport.js';
import Order from '../models/Order.js';
import mongoose from 'mongoose';
import Expense from '../models/Expense.js';
import PurchaseOrder from '../models/PurchaseOrder.js';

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
    const shiftStart = openDrawer?.openedAt
      ? new Date(openDrawer.openedAt)
      : (req.body.openedAt ? new Date(req.body.openedAt) : new Date(new Date().setHours(0, 0, 0, 0)));
    const shiftEnd = new Date();
    const openingFloatResolved = openDrawer
      ? (openDrawer.openingFloat || 0)
      : Math.max(0, Number(req.body.openingFloat) || 0);

    const orders = await Order.find({
      restaurantId,
      createdAt: { $gte: shiftStart, $lte: shiftEnd },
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
    const expectedCash = openingFloatResolved + cashSales + cashDepositsTotal - cashExpensesTotal - cashWithdrawalsTotal;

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

    const [reports, total] = await Promise.all([
      ShiftReport.find({ restaurantId }).sort({ closedAt: -1 }).skip(skip).limit(limit).lean(),
      ShiftReport.countDocuments({ restaurantId }),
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

export async function openShift(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const existing = await ShiftReport.findOne({ restaurantId, status: 'open' }).lean();
    if (existing) return res.status(409).json({ error: 'A drawer is already open. Close it before opening a new one.' });

    const openingFloat = Math.max(0, Number(req.body?.openingFloat) || 0);
    const now = new Date();
    try {
      const shift = await ShiftReport.create({
        restaurantId,
        status: 'open',
        shiftDate: now,
        openedAt: now,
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

export async function getCurrentShift(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const shift = await ShiftReport.findOne({ restaurantId, status: 'open' }).lean();
    if (!shift) {
      const lastClose = await ShiftReport.findOne({ restaurantId, status: 'closed' }).sort({ closedAt: -1 }).lean();
      return res.json({ open: false, lastClose: lastClose || null });
    }

    const rid = new mongoose.Types.ObjectId(restaurantId);
    const from = shift.openedAt || shift.createdAt;
    const to = new Date();

    // Orders in window (exclude cancelled) → cash sales + digital totals.
    const orders = await Order.find({ restaurantId: rid, createdAt: { $gte: from, $lte: to } })
      .select('total paymentMethod status').lean();
    let cashSales = 0, upi = 0, card = 0, online = 0, revenue = 0, count = 0;
    for (const o of orders) {
      if (o.status === 'cancelled') continue;
      const amt = o.total || 0;
      revenue += amt; count += 1;
      if (o.paymentMethod === 'cash' || o.paymentMethod === 'manual') cashSales += amt;
      else if (o.paymentMethod === 'upi') upi += amt;
      else if (o.paymentMethod === 'card') card += amt;
      else online += amt;
    }

    // Cash ledger rows in window (approved, not voided).
    const expenses = await Expense.find({
      restaurantId: rid, paymentMode: 'cash', 'approval.status': 'approved',
      'voided.isVoided': { $ne: true }, occurredAt: { $gte: from, $lte: to },
    }).select('type amount paidTo category subCategory poId occurredAt notes inventoryItems')
      .populate('category', 'name').lean();

    let expenseTotal = 0, withdrawalTotal = 0, depositTotal = 0;
    const entries = [];
    for (const e of expenses) {
      const amt = e.amount || 0;
      if (e.type === 'expense') expenseTotal += amt;
      else if (e.type === 'withdrawal') withdrawalTotal += amt;
      else if (e.type === 'deposit') depositTotal += amt;
      const item = Array.isArray(e.inventoryItems) && e.inventoryItems[0] ? e.inventoryItems[0] : null;
      const categoryName = e.category?.name || '';
      // Primary title = what was bought / paid, in plain words.
      const title = item?.name
        || (e.poId ? 'Stock purchase (PO)' : null)
        || (e.type === 'withdrawal' ? (e.subCategory || e.notes || e.paidTo || 'Personal use') : null)
        || e.subCategory || e.paidTo || categoryName || (e.type === 'deposit' ? 'Cash deposit' : 'Expense');
      entries.push({
        id: String(e._id), kind: e.type,
        label: title, title,
        category: categoryName,
        vendor: e.paidTo || '',
        note: e.notes || '',
        item: item ? { name: item.name, quantity: item.quantity, unit: item.unit } : null,
        amount: amt, at: e.occurredAt, poId: e.poId ? String(e.poId) : null,
      });
    }
    entries.sort((a, b) => new Date(b.at) - new Date(a.at));

    const openingFloat = shift.openingFloat || 0;
    const expected = openingFloat + cashSales + depositTotal - expenseTotal - withdrawalTotal;

    // Credit POs received (unpaid) in window → non-cash notes.
    const creditPOsRaw = await PurchaseOrder.find({
      restaurantId: rid, paymentStatus: 'unpaid', status: 'received',
      receivedAt: { $gte: from, $lte: to },
    }).select('totalAmount supplierId receivedAt').populate('supplierId', 'name').lean();
    const creditPOs = creditPOsRaw.map((p) => ({
      poId: String(p._id), supplierName: p.supplierId?.name || 'Supplier',
      amount: p.totalAmount || 0, receivedAt: p.receivedAt,
    }));

    res.json({
      open: true,
      shiftId: String(shift._id),
      openedAt: shift.openedAt, openedByName: shift.openedByName || '',
      openingFloat,
      cash: { sales: cashSales, deposits: depositTotal, expenses: expenseTotal, withdrawals: withdrawalTotal, expected },
      digital: { upi, card, online },
      entries, creditPOs,
      orders: { count, revenue },
    });
  } catch (err) { next(err); }
}
