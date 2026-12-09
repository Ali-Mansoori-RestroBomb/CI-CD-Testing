/**
 * Discounts must NOT reduce expected cash — settle already writes the NET
 * total onto each order (distributeSessionTotals), so the collected cash/UPI
 * figures are post-discount. Subtracting the session discountAmount again
 * made every discounted day read as a drawer shortage. The discount stays a
 * separate informational figure.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, ShiftReport, Order, Expense, TableSession, Restaurant, getCurrentShift, svc;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: ShiftReport } = await import('../models/ShiftReport.js'));
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: Expense } = await import('../models/Expense.js'));
  ({ default: TableSession } = await import('../models/TableSession.js'));
  ({ default: Restaurant } = await import('../models/Restaurant.js'));
  await import('../models/ExpenseCategory.js');
  await import('../models/PurchaseOrder.js');
  ({ getCurrentShift } = await import('./shift.controller.js'));
  svc = await import('../services/drawerClose.service.js');
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => Promise.all([
  ShiftReport.deleteMany({}), Order.deleteMany({}), Expense.deleteMany({}), TableSession.deleteMany({}), Restaurant.deleteMany({}),
]));

const mockRes = () => ({ statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} });
const reqFor = (rid) => ({ params: { restaurantId: String(rid) }, user: { restaurantId: String(rid) } });
const hoursAgo = (h) => new Date(Date.now() - h * 3600000);

async function seedDiscountedCashDay(rid) {
  // A ₹300 bill settled cash with a ₹100 discount: the order's stored total is
  // ALREADY the net ₹200 (distributeSessionTotals writes it back at settle).
  const session = await TableSession.create({
    restaurantId: rid, tableId: new mongoose.Types.ObjectId(), startedAt: hoursAgo(2),
    payment: { status: 'paid', method: 'cash', paidAt: hoursAgo(1) },
    discountAmount: 100,
  });
  await Order.create({
    restaurantId: rid, orderNumber: 'ORD-D1', orderType: 'dine_in', sessionId: session._id,
    total: 200, discountAmount: 100, paymentMethod: 'cash', status: 'served', createdAt: hoursAgo(1),
  });
}

it('live drawer: expected cash = float + NET cash sales (discount shown separately, not subtracted)', async () => {
  const rid = new mongoose.Types.ObjectId();
  await ShiftReport.create({ restaurantId: rid, status: 'open', shiftDate: hoursAgo(3), openedAt: hoursAgo(3), openingFloat: 500 });
  await seedDiscountedCashDay(rid);

  const res = mockRes();
  await getCurrentShift(reqFor(rid), res, (e) => { if (e) throw e; });
  assert.equal(res.body.cash.sales, 200, 'sales are the net collected amount');
  assert.equal(res.body.cash.discounts, 100, 'discount still reported — as information');
  assert.equal(res.body.cash.expected, 700, '500 float + 200 collected; NOT 600');
});

it('day close: same rule — no discount subtraction from expected cash', async () => {
  const rid = new mongoose.Types.ObjectId();
  await seedDiscountedCashDay(rid);
  const fields = await svc.buildCloseReportFields(rid, {
    shiftStart: hoursAgo(3), shiftEnd: new Date(), openingFloat: 500, actualCash: null, notes: '',
  });
  assert.equal(fields.paymentSummary.cash.expected, 700, '500 + 200 net cash; NOT 600');
});
