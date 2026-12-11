/**
 * Opening a new day's drawer closes the forgotten one (at the business-day boundary)
 * instead of refusing with 409. A drawer from the CURRENT business day still 409s.
 */
import { describe, it, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, ShiftReport, Order, Restaurant, openShift, getCurrentShift;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: ShiftReport } = await import('../models/ShiftReport.js'));
  await ShiftReport.syncIndexes();
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: Restaurant } = await import('../models/Restaurant.js'));
  await import('../models/Expense.js');
  await import('../models/ExpenseCategory.js');
  await import('../models/PurchaseOrder.js');
  ({ openShift, getCurrentShift } = await import('./shift.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await Promise.all([ShiftReport.deleteMany({}), Order.deleteMany({}), Restaurant.deleteMany({})]); });

function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }
const reqFor = (rid, body = {}) => ({ params: { restaurantId: String(rid) }, user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), name: 'Ramesh' }, body });
// IST, on any host clock (the same clock businessDayStartFor reads).
const IST_MS = 330 * 60000;
const DAY_MS = 86400000;
const at = (dayOffset, h, m = 0) => new Date(
  Math.floor((Date.now() + IST_MS) / DAY_MS) * DAY_MS - IST_MS + dayOffset * DAY_MS + (h * 60 + m) * 60000,
);
async function seedRestaurant(autoDayClose = true) {
  const uniq = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  return Restaurant.create({
    name: 'Rollover Cafe', slug: 'ro-' + uniq,
    owner: { name: 'O', email: `o-${uniq}@x.c`, phone: '1', passwordHash: 'h' },
    settings: { businessDayStart: '00:00', cashRegister: { autoDayClose } },
  });
}
const next = (e) => { if (e) throw e; };

describe('openShift across a business-day boundary', () => {
  it("auto-closes yesterday's drawer at midnight and opens a new one", async () => {
    const r = await seedRestaurant();
    await ShiftReport.create({ restaurantId: r._id, status: 'open', shiftDate: at(-1, 10), openedAt: at(-1, 10), windowFrom: at(-1, 10), openingFloat: 0 });
    await Order.create({ restaurantId: r._id, orderNumber: 'ORD-Y', orderType: 'counter', total: 500, paymentMethod: 'cash', status: 'served', createdAt: at(-1, 13) });
    await Order.create({ restaurantId: r._id, orderNumber: 'ORD-T', orderType: 'counter', total: 300, paymentMethod: 'cash', status: 'served', createdAt: at(0, 0, 30) });

    // Pin "now" to 00:45 today so the test is stable whenever it runs.
    mock.timers.enable({ apis: ['Date'], now: at(0, 0, 45) });
    try {
      const res = mockRes();
      await openShift(reqFor(r._id, { openingFloat: 0 }), res, next);
      assert.equal(res.statusCode, 201, JSON.stringify(res.body));
      assert.ok(res.body.autoClosedPrevious?.id, 'response reports the auto-closed drawer');
      assert.equal(+new Date(res.body.autoClosedPrevious.closedAt), +at(0, 0));

      const old = await ShiftReport.findById(res.body.autoClosedPrevious.id).lean();
      assert.equal(old.status, 'closed');
      assert.equal(old.autoClosed, true);
      assert.equal(+new Date(old.closedAt), +at(0, 0));
      assert.equal(old.totalRevenue, 500, "only yesterday's order is in the old drawer");

      assert.equal(+new Date(res.body.shift.windowFrom), +at(0, 0));
      const cur = mockRes();
      await getCurrentShift(reqFor(r._id), cur, next);
      assert.equal(cur.body.open, true);
      assert.equal(cur.body.cash.sales, 300, "today's order counts in the new drawer");
    } finally {
      mock.timers.reset();
    }
  });

  it("with auto-close off, yesterday's drawer is left open and the new open gets 409", async () => {
    const r = await seedRestaurant(false);
    await ShiftReport.create({ restaurantId: r._id, status: 'open', shiftDate: at(-1, 10), openedAt: at(-1, 10), windowFrom: at(-1, 10), openingFloat: 0 });

    mock.timers.enable({ apis: ['Date'], now: at(0, 0, 45) });
    try {
      const res = mockRes();
      await openShift(reqFor(r._id), res, next);
      assert.equal(res.statusCode, 409);
      assert.equal(await ShiftReport.countDocuments({ restaurantId: r._id, status: 'open' }), 1);
      assert.equal(await ShiftReport.countDocuments({ restaurantId: r._id, status: 'closed' }), 0);
    } finally {
      mock.timers.reset();
    }
  });

  it("a drawer opened today still 409s when its window reaches back into yesterday", async () => {
    const r = await seedRestaurant();
    await ShiftReport.create({ restaurantId: r._id, status: 'open', shiftDate: at(0, 0, 10), openedAt: at(0, 0, 10), windowFrom: at(-1, 23), openingFloat: 0 });

    mock.timers.enable({ apis: ['Date'], now: at(0, 0, 45) });
    try {
      const res = mockRes();
      await openShift(reqFor(r._id), res, next);
      assert.equal(res.statusCode, 409);
      assert.equal(await ShiftReport.countDocuments({ restaurantId: r._id, status: 'closed' }), 0);
    } finally {
      mock.timers.reset();
    }
  });

  it("a drawer from the current business day still returns 409 and is left open", async () => {
    const r = await seedRestaurant();
    await ShiftReport.create({ restaurantId: r._id, status: 'open', shiftDate: at(0, 0, 10), openedAt: at(0, 0, 10), windowFrom: at(0, 0, 10), openingFloat: 0 });

    mock.timers.enable({ apis: ['Date'], now: at(0, 0, 45) });
    try {
      const res = mockRes();
      await openShift(reqFor(r._id), res, next);
      assert.equal(res.statusCode, 409);
      assert.equal(res.body.error, 'A drawer is already open. Close it before opening a new one.');
      assert.equal(await ShiftReport.countDocuments({ restaurantId: r._id, status: 'open' }), 1);
      assert.equal(await ShiftReport.countDocuments({ restaurantId: r._id, status: 'closed' }), 0);
    } finally {
      mock.timers.reset();
    }
  });
});
