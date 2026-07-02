import ShiftReport from '../models/ShiftReport.js';
import Order from '../models/Order.js';
import mongoose from 'mongoose';
import Expense from '../models/Expense.js';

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
    const { openedAt, actualCash, notes } = req.body;

    const shiftStart = openedAt ? new Date(openedAt) : new Date(new Date().setHours(0, 0, 0, 0));
    const shiftEnd = new Date();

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
        cancelledAmount += order.totalAmount || 0;
        continue;
      }
      const amount = order.totalAmount || 0;
      totalRevenue += amount;
      switch (order.paymentMethod) {
        case 'cash':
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

    const openingFloat = Math.max(0, Number(req.body.openingFloat) || 0);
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
    const expectedCash = openingFloat + cashSales + cashDepositsTotal - cashExpensesTotal - cashWithdrawalsTotal;

    const report = await ShiftReport.create({
      restaurantId,
      shiftDate: shiftStart,
      openedAt: shiftStart,
      closedAt: shiftEnd,
      closedBy: req.user.id,
      closedByName: req.user.name || req.user.email,
      openingFloat,
      openedBy: req.user.id,
      openedByName: req.user.name || req.user.email,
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
