import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, ShiftReport, openShift, editCurrentShift;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: ShiftReport } = await import('../models/ShiftReport.js'));
  await ShiftReport.syncIndexes();
  await import('../models/Order.js');
  await import('../models/Expense.js');
  ({ openShift, editCurrentShift } = await import('./shift.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await ShiftReport.deleteMany({}); });

function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }
const reqFor = (rid, body) => ({ params: { restaurantId: String(rid) }, user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), name: 'Ramesh' }, body });

describe('editCurrentShift', () => {
  it('corrects the opening float on the open drawer', async () => {
    const rid = new mongoose.Types.ObjectId();
    await openShift(reqFor(rid, { openingFloat: 2000 }), mockRes(), (e) => { if (e) throw e; });
    const res = mockRes();
    await editCurrentShift(reqFor(rid, { openingFloat: 3500 }), res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.shift.openingFloat, 3500);
    const fresh = await ShiftReport.findOne({ restaurantId: rid, status: 'open' }).lean();
    assert.equal(fresh.openingFloat, 3500);
  });
  it('404 when no drawer is open', async () => {
    const rid = new mongoose.Types.ObjectId();
    const res = mockRes();
    await editCurrentShift(reqFor(rid, { openingFloat: 100 }), res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 404);
  });
  it('400 on a negative opening float', async () => {
    const rid = new mongoose.Types.ObjectId();
    await openShift(reqFor(rid, { openingFloat: 500 }), mockRes(), (e) => { if (e) throw e; });
    const res = mockRes();
    await editCurrentShift(reqFor(rid, { openingFloat: -5 }), res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 400);
  });
  it('400 when nothing to update', async () => {
    const rid = new mongoose.Types.ObjectId();
    await openShift(reqFor(rid, { openingFloat: 500 }), mockRes(), (e) => { if (e) throw e; });
    const res = mockRes();
    await editCurrentShift(reqFor(rid, {}), res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 400);
  });
});
