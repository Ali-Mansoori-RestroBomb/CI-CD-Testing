// server/src/controllers/attendance.patchDay.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Staff, StaffEmployment, DailyAttendance, Restaurant, ctrl, rid, staffId;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});
const next = (err) => { if (err) throw err; };

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Staff = (await import('../models/Staff.js')).default;
  StaffEmployment = (await import('../models/StaffEmployment.js')).default;
  DailyAttendance = (await import('../models/DailyAttendance.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
  ctrl = await import('./attendance.controller.js');
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([
    Staff.deleteMany({}), StaffEmployment.deleteMany({}),
    DailyAttendance.deleteMany({}), Restaurant.deleteMany({}),
  ]);
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
  });
  rid = r._id.toString();
  const s = await Staff.create({
    restaurantId: rid, name: 'Ramesh', phone: '9876543210', passwordHash: 'x', role: 'kitchen',
  });
  staffId = s._id.toString();
  await StaffEmployment.create({
    restaurantId: rid, staffId: s._id, wageBasis: 'monthly', wageAmount: 15000,
    dutyStart: '09:00', dutyEnd: '17:00',
  });
});

const ctx = (body) => ({
  params: { restaurantId: rid, date: '2026-08-18' },
  user: { id: rid, role: 'owner', restaurantId: rid, name: 'O' },
  body,
});

describe('patchDay', () => {
  beforeEach(async () => { await ctrl.getDay(ctx({}), mockRes(), next); });

  test('updates only the fields named', async () => {
    const res = mockRes();
    await ctrl.patchDay(ctx({ entries: [{ staffId, status: 'absent' }] }), res, next);
    const row = res.body.entries.find((e) => String(e.staffId) === staffId);
    assert.equal(row.status, 'absent');
    assert.equal(row.inTime, '09:00', 'in-time must survive an untouched field');
  });

  test('records a late arrival', async () => {
    const res = mockRes();
    await ctrl.patchDay(ctx({ entries: [{ staffId, inTime: '10:45' }] }), res, next);
    assert.equal(res.body.entries[0].inTime, '10:45');
  });

  test('rejects a bad time', async () => {
    const res = mockRes();
    await ctrl.patchDay(ctx({ entries: [{ staffId, inTime: '25:99' }] }), res, next);
    assert.equal(res.statusCode, 400);
  });

  test('ignores a staffId that is not on the register', async () => {
    const res = mockRes();
    const stranger = new mongoose.Types.ObjectId().toString();
    await ctrl.patchDay(ctx({ entries: [{ staffId: stranger, status: 'absent' }] }), res, next);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.entries.length, 1);
  });

  test('returns 409 on a locked day rather than silently doing nothing', async () => {
    await DailyAttendance.updateOne({ restaurantId: rid }, { $set: { status: 'locked', lockedAt: new Date() } });
    const res = mockRes();
    await ctrl.patchDay(ctx({ entries: [{ staffId, status: 'absent' }] }), res, next);
    assert.equal(res.statusCode, 409);
  });

  test('a no-op patch on a reopened day does not grow editHistory', async () => {
    // Simulate Task 8's reopenDay: status back to draft, lockedAt left intact
    // as real history. A day in this state is exactly what future edits are
    // audited against.
    await DailyAttendance.updateOne(
      { restaurantId: rid },
      { $set: { status: 'draft', lockedAt: new Date() } }
    );
    const before = await DailyAttendance.findOne({ restaurantId: rid });
    assert.equal(before.editHistory.length, 0);

    const res = mockRes();
    await ctrl.patchDay(ctx({ entries: [] }), res, next);
    assert.equal(res.statusCode, 200);

    const after = await DailyAttendance.findOne({ restaurantId: rid });
    assert.equal(after.editHistory.length, 0, 'a no-op must not fabricate an audit row');
  });

  test('rejects an explicit null status', async () => {
    const res = mockRes();
    await ctrl.patchDay(ctx({ entries: [{ staffId, status: null }] }), res, next);
    assert.equal(res.statusCode, 400);
  });
});
