/**
 * Late drawer open — the register window anchors BACK to the start of the
 * business day (or the last drawer's close, whichever is later), so orders
 * punched before the cashier taps "Open drawer" still count for the day.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, ShiftReport, Order, Expense, openShift, getCurrentShift, closeShift;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: ShiftReport } = await import('../models/ShiftReport.js'));
  await ShiftReport.syncIndexes();
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: Expense } = await import('../models/Expense.js'));
  await import('../models/ExpenseCategory.js');
  await import('../models/PurchaseOrder.js');
  await import('../models/Restaurant.js');
  ({ openShift, getCurrentShift, closeShift } = await import('./shift.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await Promise.all([ShiftReport.deleteMany({}), Order.deleteMany({}), Expense.deleteMany({})]); });

function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }
const reqFor = (rid, body = {}) => ({ params: { restaurantId: String(rid) }, user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), name: 'Ramesh' }, body });
const hoursAgo = (h) => new Date(Date.now() - h * 3600 * 1000);

describe('late drawer open anchors the window back', () => {
  it('an order punched before the drawer opened still counts (same business day)', async () => {
    const rid = new mongoose.Types.ObjectId();
    // Punched 1 hour BEFORE the drawer opens (same calendar day for any tz offset ≥ 0
    // as long as the test doesn't run within an hour after midnight — use 1h to keep it tight).
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-EARLY', orderType: 'counter', total: 500, paymentMethod: 'cash', status: 'served', createdAt: hoursAgo(1) });

    await openShift(reqFor(rid, { openingFloat: 1000 }), mockRes(), (e) => { if (e) throw e; });
    const res = mockRes();
    await getCurrentShift(reqFor(rid), res, (e) => { if (e) throw e; });

    assert.equal(res.body.open, true);
    assert.equal(res.body.cash.sales, 500, 'pre-open cash order must count toward the drawer');
    assert.equal(res.body.cash.expected, 1000 + 500);
    assert.ok(res.body.entries.some((en) => en.label === 'ORD-EARLY'), 'pre-open order appears in the feed');
  });

  it('the window never reaches past the previous drawer close', async () => {
    const rid = new mongoose.Types.ObjectId();
    // Yesterday's shift closed 2 hours ago — order settled 3 hours ago belongs to IT.
    await ShiftReport.create({ restaurantId: rid, status: 'closed', shiftDate: hoursAgo(10), openedAt: hoursAgo(10), closedAt: hoursAgo(2), openingFloat: 0 });
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-OLD', orderType: 'counter', total: 300, paymentMethod: 'cash', status: 'served', createdAt: hoursAgo(3) });
    // This one landed AFTER the close but before the new open — belongs to the new drawer.
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-GAP', orderType: 'counter', total: 200, paymentMethod: 'cash', status: 'served', createdAt: hoursAgo(1) });

    await openShift(reqFor(rid, { openingFloat: 0 }), mockRes(), (e) => { if (e) throw e; });
    const res = mockRes();
    await getCurrentShift(reqFor(rid), res, (e) => { if (e) throw e; });

    assert.equal(res.body.cash.sales, 200, 'only the post-close order counts');
    assert.ok(!res.body.entries.some((en) => en.label === 'ORD-OLD'), 'previous shift\'s order stays out');
  });

  it('day close includes the pre-open orders too', async () => {
    const rid = new mongoose.Types.ObjectId();
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-EARLY', orderType: 'counter', total: 400, paymentMethod: 'cash', status: 'served', createdAt: hoursAgo(1) });
    await openShift(reqFor(rid, { openingFloat: 100 }), mockRes(), (e) => { if (e) throw e; });

    const res = mockRes();
    await closeShift(reqFor(rid, { actualCash: 500 }), res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    assert.equal(res.body.totalRevenue, 400, 'pre-open order is in the close report');
  });
});
