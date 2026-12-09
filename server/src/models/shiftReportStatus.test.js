import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, ShiftReport;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: ShiftReport } = await import('./ShiftReport.js'));
  await ShiftReport.syncIndexes();
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });

describe('ShiftReport.status', () => {
  it('defaults to closed', async () => {
    const r = await ShiftReport.create({ restaurantId: new mongoose.Types.ObjectId(), shiftDate: new Date() });
    assert.equal(r.status, 'closed');
  });
  it('allows only one open shift per restaurant', async () => {
    const rid = new mongoose.Types.ObjectId();
    await ShiftReport.create({ restaurantId: rid, shiftDate: new Date(), status: 'open' });
    await assert.rejects(
      ShiftReport.create({ restaurantId: rid, shiftDate: new Date(), status: 'open' }),
      /E11000|duplicate key/,
    );
  });
  it('allows many closed shifts per restaurant', async () => {
    const rid = new mongoose.Types.ObjectId();
    await ShiftReport.create({ restaurantId: rid, shiftDate: new Date(), status: 'closed' });
    await ShiftReport.create({ restaurantId: rid, shiftDate: new Date(), status: 'closed' });
    assert.ok(true);
  });
});
