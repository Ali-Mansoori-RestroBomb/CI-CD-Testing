import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, ShiftReport, Order, Expense, openShift, getCurrentShift;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: ShiftReport } = await import('../models/ShiftReport.js'));
  await ShiftReport.syncIndexes();
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: Expense } = await import('../models/Expense.js'));
  await import('../models/ExpenseCategory.js'); await import('../models/PurchaseOrder.js');
  await import('../models/Restaurant.js'); await import('../models/TableSession.js');
  ({ openShift, getCurrentShift } = await import('./shift.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

describe('internal orders excluded from cash register', () => {
  it('does not count a ₹0 internal punch as a sale/entry', async () => {
    const rid = new mongoose.Types.ObjectId(); const ridStr = String(rid);
    const user = { restaurantId: ridStr, id: String(new mongoose.Types.ObjectId()), name: 'R' };
    await openShift({ params: { restaurantId: ridStr }, user, body: { openingFloat: 0 } }, mockRes(), (e) => { if (e) throw e; });
    await Order.create({ restaurantId: rid, orderNumber: 'S1', orderType: 'counter', total: 500, paymentMethod: 'cash', status: 'served' });
    await Order.create({ restaurantId: rid, orderNumber: 'I1', orderType: 'counter', total: 0, paymentMethod: 'cash', status: 'served', internal: { isInternal: true, reason: 'staff_meal' } });
    const res = mockRes();
    await getCurrentShift({ params: { restaurantId: ridStr }, user }, res, (e) => { if (e) throw e; });
    assert.equal(res.body.cash.sales, 500);      // only the real sale
    assert.equal(res.body.orders.count, 1);       // internal not counted
    assert.equal(res.body.entries.filter((e) => e.kind === 'sale').length, 1);
  });
});
