import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, DailyAttendance;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  DailyAttendance = (await import('./DailyAttendance.js')).default;
  await DailyAttendance.syncIndexes();
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => { await DailyAttendance.deleteMany({}); });

const day = (over = {}) => ({
  restaurantId: new mongoose.Types.ObjectId(),
  date: new Date('2026-08-18T00:00:00.000Z'),
  entries: [],
  ...over,
});

describe('DailyAttendance', () => {
  test('one register per restaurant per date', async () => {
    const d = day();
    await DailyAttendance.create(d);
    await assert.rejects(
      () => DailyAttendance.create({ restaurantId: d.restaurantId, date: d.date, entries: [] }),
      (err) => err.code === 11000
    );
  });

  test('starts as a draft', async () => {
    const d = await DailyAttendance.create(day());
    assert.equal(d.status, 'draft');
    assert.equal(d.lockedAt, null);
  });

  test('entry defaults leavePaid to null so the rules decide', async () => {
    const d = await DailyAttendance.create(day({
      entries: [{ staffId: new mongoose.Types.ObjectId(), status: 'leave', leaveType: 'casual' }],
    }));
    assert.equal(d.entries[0].leavePaid, null);
    assert.equal(d.entries[0].incomplete, false);
  });

  test('rejects an unknown status', async () => {
    await assert.rejects(() => DailyAttendance.create(day({
      entries: [{ staffId: new mongoose.Types.ObjectId(), status: 'holiday' }],
    })));
  });
});
