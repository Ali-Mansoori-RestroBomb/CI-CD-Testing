import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, ShiftReport, openShift;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: ShiftReport } = await import('../models/ShiftReport.js'));
  await ShiftReport.syncIndexes();
  await import('../models/Order.js');
  await import('../models/Expense.js');
  ({ openShift } = await import('./shift.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await ShiftReport.deleteMany({}); });

function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }
const reqFor = (rid, body) => ({ params: { restaurantId: String(rid) }, user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), name: 'Ramesh' }, body });

describe('openShift', () => {
  it('opens a drawer with the opening float', async () => {
    const rid = new mongoose.Types.ObjectId();
    const res = mockRes();
    await openShift(reqFor(rid, { openingFloat: 2000 }), res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.shift.status, 'open');
    assert.equal(res.body.shift.openingFloat, 2000);
  });
  it('rejects a second open drawer with 409', async () => {
    const rid = new mongoose.Types.ObjectId();
    await openShift(reqFor(rid, { openingFloat: 0 }), mockRes(), (e) => { if (e) throw e; });
    const res = mockRes();
    await openShift(reqFor(rid, { openingFloat: 500 }), res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 409);
  });
});
