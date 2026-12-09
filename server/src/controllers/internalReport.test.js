import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, ShiftReport, Order, openShift, getDailyReport;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: ShiftReport } = await import('../models/ShiftReport.js'));
  await ShiftReport.syncIndexes();
  ({ default: Order } = await import('../models/Order.js'));
  await import('../models/Expense.js'); await import('../models/ExpenseCategory.js');
  await import('../models/PurchaseOrder.js'); await import('../models/Restaurant.js'); await import('../models/TableSession.js');
  ({ openShift, getDailyReport } = await import('./shift.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

describe('getDailyReport internal breakdown', () => {
  it('groups internal punches by reason and staff', async () => {
    const rid = new mongoose.Types.ObjectId(); const ridStr = String(rid);
    await mongoose.connection.collection('restaurants').insertOne({ _id: rid, name: '9 Teas' });
    const user = { restaurantId: ridStr, id: String(new mongoose.Types.ObjectId()), name: 'R' };
    await openShift({ params: { restaurantId: ridStr }, user, body: { openingFloat: 0 } }, mockRes(), (e) => { if (e) throw e; });
    const staffA = new mongoose.Types.ObjectId();
    await Order.create({ restaurantId: rid, orderNumber: 'I1', orderType: 'counter', total: 0, status: 'served', internal: { isInternal: true, reason: 'staff_meal', staffId: staffA, staffName: 'Ramesh', costValue: 40, menuValue: 90 }, items: [{ name: 'Samosa', quantity: 1, price: 90 }] });
    await Order.create({ restaurantId: rid, orderNumber: 'I2', orderType: 'counter', total: 0, status: 'served', internal: { isInternal: true, reason: 'staff_meal', staffId: staffA, staffName: 'Ramesh', costValue: 20, menuValue: 50 }, items: [{ name: 'Samosa', quantity: 2, price: 25 }] });
    await Order.create({ restaurantId: rid, orderNumber: 'I3', orderType: 'counter', total: 0, status: 'served', internal: { isInternal: true, reason: 'complimentary', staffId: new mongoose.Types.ObjectId(), staffName: 'Sita', costValue: 10, menuValue: 30 }, items: [{ name: 'Tea', quantity: 1, price: 30 }] });
    const res = mockRes();
    await getDailyReport({ params: { restaurantId: ridStr }, user }, res, (e) => { if (e) throw e; });
    const inc = res.body.internal;
    assert.equal(inc.total.count, 3);
    assert.equal(inc.total.cost, 70);   // 40+20+10
    assert.equal(inc.total.menu, 170);  // 90+50+30
    const meal = inc.byReason.find((r) => r.reason === 'staff_meal');
    assert.equal(meal.count, 2); assert.equal(meal.menu, 140);
    const ramesh = inc.byStaff.find((s) => s.staffName === 'Ramesh');
    assert.equal(ramesh.count, 2); assert.equal(ramesh.cost, 60);
    // By dish: Samosa ×3 @ (90 + 2×25) = 140 leads, then Tea ×1 = 30
    assert.equal(inc.byDish[0].name, 'Samosa');
    assert.equal(inc.byDish[0].qty, 3);
    assert.equal(inc.byDish[0].menu, 140);
    const tea = inc.byDish.find((d) => d.name === 'Tea');
    assert.equal(tea.qty, 1); assert.equal(tea.menu, 30);
  });
});
