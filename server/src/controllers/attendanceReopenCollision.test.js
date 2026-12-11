// server/src/controllers/attendanceReopenCollision.test.js
//
// The known collision between projects A and C. A's reopen endpoint can unlock
// a day inside a period that has already been paid, and re-marking it would
// leave the register disagreeing with the payslip and the bank. A draft run
// imposes nothing — that window is exactly when corrections are cheap.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import DailyAttendance from '../models/DailyAttendance.js';
import PayRun from '../models/PayRun.js';
import { reopenDay } from './attendance.controller.js';
import { utc, wipe, seedRestaurant, seedPerson, mockRes, next } from '../services/__tests__/payrollFixtures.js';

let mongo, rid, staffId;
const req = (date) => ({
  params: { restaurantId: rid, date },
  user: { id: rid, role: 'owner', restaurantId: rid, name: 'Owner' },
  body: {},
});
const run = (status) => PayRun.create({
  restaurantId: rid, period: { year: 2026, month: 9 }, status, rulesSnapshot: {},
});

before(async () => {
  mongo = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongo.getUri());
  await PayRun.init();
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await wipe();
  rid = await seedRestaurant();
  ({ staffId } = await seedPerson(rid, 'Ramesh'));
  await DailyAttendance.create({
    restaurantId: rid, date: utc(12), status: 'locked', lockedAt: new Date(),
    entries: [{ staffId, status: 'present', inTime: '09:00' }],
  });
});

describe('reopenDay inside a pay run', () => {
  test('with no run at all, the day re-opens as before', async () => {
    const res = mockRes();
    await reopenDay(req('2026-09-12'), res, next);
    assert.equal(res.statusCode, 200);
    assert.equal((await DailyAttendance.findOne({ restaurantId: rid }).lean()).status, 'draft');
  });

  test('a DRAFT run imposes nothing', async () => {
    await run('draft');
    const res = mockRes();
    await reopenDay(req('2026-09-12'), res, next);
    assert.equal(res.statusCode, 200);
    assert.equal((await DailyAttendance.findOne({ restaurantId: rid }).lean()).status, 'draft');
  });

  test('an APPROVED run refuses with 409 and the day stays locked', async () => {
    await run('approved');
    const res = mockRes();
    await reopenDay(req('2026-09-12'), res, next);
    assert.equal(res.statusCode, 409);
    assert.match(res.body.error, /September 2026/);
    assert.match(res.body.error, /approved/);
    assert.equal((await DailyAttendance.findOne({ restaurantId: rid }).lean()).status, 'locked');
  });

  test('a PAID run refuses too', async () => {
    await run('paid');
    const res = mockRes();
    await reopenDay(req('2026-09-12'), res, next);
    assert.equal(res.statusCode, 409);
    assert.match(res.body.error, /paid/);
    assert.equal((await DailyAttendance.findOne({ restaurantId: rid }).lean()).status, 'locked');
  });

  test("a run for a DIFFERENT month does not lock this day", async () => {
    await PayRun.create({
      restaurantId: rid, period: { year: 2026, month: 8 }, status: 'paid', rulesSnapshot: {},
    });
    const res = mockRes();
    await reopenDay(req('2026-09-12'), res, next);
    assert.equal(res.statusCode, 200);
    assert.equal((await DailyAttendance.findOne({ restaurantId: rid }).lean()).status, 'draft');
  });

  test("another restaurant's paid run does not lock this day", async () => {
    const other = await seedRestaurant();
    await PayRun.create({
      restaurantId: other, period: { year: 2026, month: 9 }, status: 'paid', rulesSnapshot: {},
    });
    const res = mockRes();
    await reopenDay(req('2026-09-12'), res, next);
    assert.equal(res.statusCode, 200);
    assert.equal((await DailyAttendance.findOne({ restaurantId: rid }).lean()).status, 'draft');
  });
});
