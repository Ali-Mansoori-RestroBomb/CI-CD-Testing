// server/src/services/attendanceDayLock.service.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, StaffEmployment, DailyAttendance, lockDay, rid, s1, s2;
const DATE = new Date(Date.UTC(2026, 7, 18));

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  StaffEmployment = (await import('../models/StaffEmployment.js')).default;
  DailyAttendance = (await import('../models/DailyAttendance.js')).default;
  ({ lockDay } = await import('./attendanceDayLock.service.js'));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([StaffEmployment.deleteMany({}), DailyAttendance.deleteMany({})]);
  rid = new mongoose.Types.ObjectId();
  s1 = new mongoose.Types.ObjectId();
  s2 = new mongoose.Types.ObjectId();
  await StaffEmployment.create({
    restaurantId: rid, staffId: s1, wageBasis: 'monthly', wageAmount: 15000,
    dutyStart: '09:00', dutyEnd: '17:00',
  });
  await StaffEmployment.create({
    restaurantId: rid, staffId: s2, wageBasis: 'hourly', wageAmount: 90,
    dutyStart: '09:00', dutyEnd: '17:00',
  });
});

describe('lockDay', () => {
  test('freezes lateness and marks the day locked', async () => {
    await DailyAttendance.create({
      restaurantId: rid, date: DATE,
      entries: [{ staffId: s1, status: 'present', inTime: '09:30' }],
    });
    const doc = await lockDay(rid, DATE, { lockedBy: null });
    assert.equal(doc.status, 'locked');
    assert.equal(doc.entries[0].lateMinutes, 30);
    assert.ok(doc.lockedAt);
  });

  test('locks anyway when a row is incomplete, and marks that row', async () => {
    await DailyAttendance.create({
      restaurantId: rid, date: DATE,
      entries: [{ staffId: s2, status: 'present', inTime: '09:00', outTime: null }],
    });
    const doc = await lockDay(rid, DATE, { lockedBy: null });
    assert.equal(doc.status, 'locked');
    assert.equal(doc.entries[0].incomplete, true);
  });

  test('is a no-op on an already-locked day', async () => {
    await DailyAttendance.create({
      restaurantId: rid, date: DATE, status: 'locked', lockedAt: new Date(),
      entries: [{ staffId: s1, status: 'present', inTime: '09:30' }],
    });
    assert.equal(await lockDay(rid, DATE, { lockedBy: null }), null);
  });

  test('returns null when there is no register for that day', async () => {
    assert.equal(await lockDay(rid, DATE, { lockedBy: null }), null);
  });

  test('does not recompute lateness after a duty timing changes', async () => {
    await DailyAttendance.create({
      restaurantId: rid, date: DATE,
      entries: [{ staffId: s1, status: 'present', inTime: '09:30' }],
    });
    await lockDay(rid, DATE, { lockedBy: null });
    await StaffEmployment.updateOne({ staffId: s1 }, { $set: { dutyStart: '10:00' } });
    const again = await lockDay(rid, DATE, { lockedBy: null });
    assert.equal(again, null);
    const doc = await DailyAttendance.findOne({ restaurantId: rid, date: DATE });
    assert.equal(doc.entries[0].lateMinutes, 30, 'frozen lateness must not move');
  });
});
