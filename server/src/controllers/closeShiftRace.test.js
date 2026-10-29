// closeShift vs. the automatic day-close: the cron / openShift can close a
// drawer under a cashier who is mid-count. closeShift must never overwrite
// that auto-close, nor invent a second report for it.
import { describe, it, before, after, beforeEach, mock } from 'node:test';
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
const ALREADY_CLOSED = 'This drawer was already closed by the automatic day-close. Refresh to see it.';
function ctx() {
  const rid = new mongoose.Types.ObjectId();
  const ridStr = String(rid);
  const user = { restaurantId: ridStr, id: String(new mongoose.Types.ObjectId()), name: 'R' };
  return { rid, params: { restaurantId: ridStr }, user };
}

describe('closeShift vs automatic day-close', () => {
  it('no open drawer and no openedAt -> 409, writes nothing', async () => {
    const { rid, params, user } = ctx();
    const res = mockRes();
    await closeShift({ params, user, body: { actualCash: 100 } }, res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.error, ALREADY_CLOSED);
    assert.equal(await ShiftReport.countDocuments({ restaurantId: rid }), 0);
  });

  it('no open drawer but openedAt given (old client) -> legacy ad-hoc report still created', async () => {
    const { rid, params, user } = ctx();
    const res = mockRes();
    await closeShift({ params, user, body: { actualCash: 100, openedAt: new Date(Date.now() - 3600e3).toISOString() } }, res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 201);
    assert.equal(await ShiftReport.countDocuments({ restaurantId: rid, status: 'closed' }), 1);
  });

  it('drawer auto-closed between lookup and save -> 409 and the auto-close is untouched', async () => {
    const { rid, params, user } = ctx();
    await openShift({ params, user, body: { openingFloat: 500 } }, mockRes(), (e) => { if (e) throw e; });
    const { autoCloseDrawer } = await import('../services/drawerClose.service.js');

    // Flip the drawer to closed right after closeShift has looked it up.
    const orig = ShiftReport.findOne;
    const stub = mock.method(ShiftReport, 'findOne', async function (...args) {
      const doc = await orig.apply(this, args);
      if (doc) await autoCloseDrawer(doc, new Date());
      return doc;
    });
    const res = mockRes();
    try {
      await closeShift({ params, user, body: { actualCash: 999 } }, res, (e) => { if (e) throw e; });
    } finally { stub.mock.restore(); }

    assert.equal(res.statusCode, 409);
    assert.equal(res.body.error, ALREADY_CLOSED);
    const all = await ShiftReport.find({ restaurantId: rid }).lean();
    assert.equal(all.length, 1);
    assert.equal(all[0].autoClosed, true);
    assert.notEqual(String(all[0].closedBy), user.id);
  });

  it('normal close still works and marks autoClosed false', async () => {
    const { rid, params, user } = ctx();
    await openShift({ params, user, body: { openingFloat: 500 } }, mockRes(), (e) => { if (e) throw e; });
    const res = mockRes();
    await closeShift({ params, user, body: { actualCash: 500 } }, res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.status, 'closed');
    assert.equal(res.body.autoClosed, false);
    assert.equal(String(res.body.closedBy), user.id);
  });
});
