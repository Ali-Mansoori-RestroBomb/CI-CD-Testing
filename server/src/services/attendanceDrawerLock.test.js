// server/src/services/attendanceDrawerLock.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, DailyAttendance, lockDayForDrawerClose;
let rid;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  DailyAttendance = (await import('../models/DailyAttendance.js')).default;
  ({ lockDayForDrawerClose } = await import('./attendanceDayLock.service.js'));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => {
  await DailyAttendance.deleteMany({});
  rid = new mongoose.Types.ObjectId();
});

describe('lockDayForDrawerClose', () => {
  test('locks the register for the drawer business date', async () => {
    const date = new Date(Date.UTC(2026, 7, 18));
    await DailyAttendance.create({ restaurantId: rid, date, entries: [] });
    await lockDayForDrawerClose(rid, date, { lockedBy: null, lockedByName: 'Cashier' });
    const doc = await DailyAttendance.findOne({ restaurantId: rid, date });
    assert.equal(doc.status, 'locked');
  });

  test('never throws when there is no register — drawer close must not fail', async () => {
    await assert.doesNotReject(() =>
      lockDayForDrawerClose(rid, new Date(Date.UTC(2026, 7, 18)), {}));
  });

  test('swallows errors so a drawer close always completes', async () => {
    await assert.doesNotReject(() => lockDayForDrawerClose(null, null, {}));
  });
});
