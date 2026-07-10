import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, ShiftReport, Order, Expense, openShift, closeShift;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: ShiftReport } = await import('../models/ShiftReport.js'));
  await ShiftReport.syncIndexes();
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: Expense } = await import('../models/Expense.js'));
  ({ openShift, closeShift } = await import('./shift.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await Promise.all([ShiftReport.deleteMany({}), Order.deleteMany({}), Expense.deleteMany({})]); });

function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

describe('closeShift (drawer)', () => {
  it('closes the open drawer with denominations + variance', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ridStr = String(rid);
    const user = { restaurantId: ridStr, id: String(new mongoose.Types.ObjectId()), name: 'R' };
    await openShift({ params: { restaurantId: ridStr }, user, body: { openingFloat: 2000 } }, mockRes(), (e) => { if (e) throw e; });
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-1', orderType: 'dine_in', total: 8450, paymentMethod: 'cash', status: 'served' });

    const res = mockRes();
    await closeShift({ params: { restaurantId: ridStr }, user, body: {
      actualCash: 10400, denominations: [{ note: 500, count: 20 }, { note: 200, count: 2 }], notes: 'ok',
    } }, res, (e) => { if (e) throw e; });

    assert.equal(res.statusCode, 201);
    assert.equal(res.body.status, 'closed');
    assert.equal(res.body.paymentSummary.cash.expected, 10450); // 2000 + 8450
    assert.equal(res.body.paymentSummary.cash.variance, -50);    // 10400 - 10450
    assert.equal(res.body.denominations.length, 2);
    // the open drawer is now closed → none open
    assert.equal(await ShiftReport.countDocuments({ restaurantId: rid, status: 'open' }), 0);
  });

  it('counts manual-payment orders as cash (matches getCurrentShift)', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ridStr = String(rid);
    const user = { restaurantId: ridStr, id: String(new mongoose.Types.ObjectId()), name: 'R' };
    await openShift({ params: { restaurantId: ridStr }, user, body: { openingFloat: 1000 } }, mockRes(), (e) => { if (e) throw e; });
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-M', orderType: 'dine_in', total: 500, paymentMethod: 'manual', status: 'served' });

    const res = mockRes();
    await closeShift({ params: { restaurantId: ridStr }, user, body: { actualCash: 1500 } }, res, (e) => { if (e) throw e; });
    assert.equal(res.body.paymentSummary.cash.expected, 1500);       // 1000 float + 500 manual-as-cash
    assert.equal(res.body.paymentSummary.online.total, 0);           // manual must NOT fall through to online
    assert.equal(res.body.paymentSummary.cash.variance, 0);
  });
});
