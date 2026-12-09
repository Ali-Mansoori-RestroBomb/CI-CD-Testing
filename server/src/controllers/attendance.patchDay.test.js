// server/src/controllers/attendance.patchDay.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Staff, StaffEmployment, DailyAttendance, Restaurant, ctrl, rid, staffId, businessDateIST;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});
const next = (err) => { if (err) throw err; };

// The register's auto-create window is bounded to "today or yesterday" — the
// `beforeEach` below opens the day with a GET, so it has to use today's real
// business date rather than a literal that drifts stale as real time passes.
let TODAY;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Staff = (await import('../models/Staff.js')).default;
  StaffEmployment = (await import('../models/StaffEmployment.js')).default;
  DailyAttendance = (await import('../models/DailyAttendance.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
  ({ businessDateIST } = await import('../services/drawerClose.service.js'));
  ctrl = await import('./attendance.controller.js');
  TODAY = businessDateIST(new Date());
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

const ctx = (body, date = TODAY) => ({
  params: { restaurantId: rid, date },
  user: { id: rid, role: 'owner', restaurantId: rid, name: 'O' },
  body,
});

describe('patchDay', () => {
  beforeEach(async () => { await ctrl.getDay(ctx({}), mockRes(), next); });

  // A leave classification on a row that is no longer leave is stale data
  // heading for payroll. The invariant lives here rather than in the client so
  // it holds for every writer — including project B's self-marking.
  test('clears the leave classification when a row stops being leave', async () => {
    await ctrl.patchDay(ctx({ entries: [{ staffId, status: 'leave', leaveType: 'sick' }] }), mockRes(), next);
    const res = mockRes();
    await ctrl.patchDay(ctx({ entries: [{ staffId, status: 'present' }] }), res, next);
    const row = res.body.entries.find((e) => String(e.staffId) === staffId);
    assert.equal(row.status, 'present');
    assert.equal(row.leaveType, null, 'a present row must not carry a leave type');
    assert.equal(row.leavePaid, null, 'a present row must not carry a paid-leave override');
  });

  test('keeps the leave classification while the row is still leave', async () => {
    const res = mockRes();
    await ctrl.patchDay(ctx({ entries: [{ staffId, status: 'leave', leaveType: 'earned' }] }), res, next);
    const row = res.body.entries.find((e) => String(e.staffId) === staffId);
    assert.equal(row.leaveType, 'earned');
  });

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

// B1 (final review, blocking): a GET never persists a register for a date
// older than "today or yesterday" (see attendance.getDay.test.js). This
// proves editing such a day still works end to end — the first PATCH is what
// actually opens the register, prefilled the same way a create always is.
describe('patchDay — opens the register itself for an old date nobody has touched', () => {
  const oldDate = () => {
    const d = new Date(TODAY);
    d.setUTCDate(d.getUTCDate() - 10);
    return d.toISOString().slice(0, 10);
  };

  // A GET refuses to persist a register for a date this old precisely so a
  // read cannot fabricate payroll input. A PATCH that changes nothing is the
  // same fabrication behind a different verb — the register must be opened by
  // a real edit, never by a request that touched no row.
  test('a patch that changes nothing does not open the register', async () => {
    const res = mockRes();
    await ctrl.patchDay(ctx({ entries: [] }, oldDate()), res, next);
    assert.equal(res.statusCode, 200);
    assert.ok(res.body.entries.length > 0, 'the prefill is still returned');
    assert.equal(await DailyAttendance.countDocuments({}), 0, 'nothing may be persisted');
  });

  test('a patch naming only unknown staff does not open the register either', async () => {
    const stranger = new mongoose.Types.ObjectId().toString();
    const res = mockRes();
    await ctrl.patchDay(ctx({ entries: [{ staffId: stranger, status: 'absent' }] }, oldDate()), res, next);
    assert.equal(res.statusCode, 200);
    assert.equal(await DailyAttendance.countDocuments({}), 0);
  });

  test('creates the register on first write and applies the edit', async () => {
    assert.equal(await DailyAttendance.countDocuments({}), 0, 'no GET ran first — nothing should exist yet');

    const res = mockRes();
    await ctrl.patchDay(ctx({ entries: [{ staffId, status: 'absent' }] }, oldDate()), res, next);

    assert.equal(res.statusCode, 200);
    assert.equal(await DailyAttendance.countDocuments({}), 1);
    const row = res.body.entries.find((e) => String(e.staffId) === staffId);
    assert.equal(row.status, 'absent');
  });

  test('rejects a future date rather than fabricating one', async () => {
    const future = new Date(TODAY);
    future.setUTCDate(future.getUTCDate() + 5);
    const res = mockRes();
    await ctrl.patchDay(ctx({ entries: [{ staffId, status: 'absent' }] }, future.toISOString().slice(0, 10)), res, next);
    assert.equal(res.statusCode, 400);
    assert.equal(await DailyAttendance.countDocuments({}), 0);
  });
});

// B3 fix corrected an earlier decision that this codebase's HR controllers
// "deliberately carry no role checks" — see hrRouteGates.test.js's rewritten
// header comment. reopenDay's route is already owner-only (requireOwner), but
// the controller now checks too, mirroring reopenDailyStock
// (dailyStock.controller.js:353) — defence in depth, not redundancy.
describe('reopenDay — owner-only', () => {
  test('a non-owner is rejected with 403 and the day stays locked', async () => {
    await ctrl.getDay(ctx({}), mockRes(), next);
    await DailyAttendance.updateOne({ restaurantId: rid }, { $set: { status: 'locked', lockedAt: new Date() } });

    const res = mockRes();
    await ctrl.reopenDay({
      params: { restaurantId: rid, date: TODAY },
      user: { id: rid, role: 'manager', restaurantId: rid, name: 'M' },
    }, res, next);

    assert.equal(res.statusCode, 403);
    const doc = await DailyAttendance.findOne({ restaurantId: rid });
    assert.equal(doc.status, 'locked', 'a non-owner must not be able to reopen a locked day');
  });

  test('an owner can reopen a locked day', async () => {
    await ctrl.getDay(ctx({}), mockRes(), next);
    await DailyAttendance.updateOne({ restaurantId: rid }, { $set: { status: 'locked', lockedAt: new Date() } });

    const res = mockRes();
    await ctrl.reopenDay({
      params: { restaurantId: rid, date: TODAY },
      user: { id: rid, role: 'owner', restaurantId: rid, name: 'O' },
    }, res, next);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.status, 'draft');
  });
});
