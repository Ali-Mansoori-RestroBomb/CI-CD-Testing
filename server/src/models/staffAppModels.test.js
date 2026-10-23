import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, AttendanceMark, DailyAttendance, OpsProcess;
let LeaveRequest, AdvanceRequest, StaffDeviceToken, OpsReminderLog, MARK_VERDICTS;
const rid = new mongoose.Types.ObjectId();
const sid = new mongoose.Types.ObjectId();

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('./Restaurant.js')).default;
  const am = await import('./AttendanceMark.js');
  AttendanceMark = am.default;
  MARK_VERDICTS = am.MARK_VERDICTS;
  DailyAttendance = (await import('./DailyAttendance.js')).default;
  OpsProcess = (await import('./OpsProcess.js')).default;
  LeaveRequest = (await import('./LeaveRequest.js')).default;
  AdvanceRequest = (await import('./AdvanceRequest.js')).default;
  StaffDeviceToken = (await import('./StaffDeviceToken.js')).default;
  OpsReminderLog = (await import('./OpsReminderLog.js')).default;
  await OpsReminderLog.init();
  await StaffDeviceToken.init();
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => { await OpsReminderLog.deleteMany({}); await StaffDeviceToken.deleteMany({}); });

describe('Restaurant staff-app fields', () => {
  test('flags.staffApp defaults false and graceMinutes defaults 10', () => {
    const r = new Restaurant({});
    assert.equal(r.flags.staffApp, false);
    assert.equal(r.settings.hrSelfMarking.graceMinutes, 10);
  });
  test('graceMinutes is bounded 0..60', () => {
    const lo = new Restaurant({ settings: { hrSelfMarking: { graceMinutes: -1 } } });
    const hi = new Restaurant({ settings: { hrSelfMarking: { graceMinutes: 61 } } });
    const ok = new Restaurant({ settings: { hrSelfMarking: { graceMinutes: 0 } } });
    assert.ok(lo.validateSync()?.errors['settings.hrSelfMarking.graceMinutes']);
    assert.ok(hi.validateSync()?.errors['settings.hrSelfMarking.graceMinutes']);
    assert.equal(ok.validateSync()?.errors['settings.hrSelfMarking.graceMinutes'], undefined);
  });
});

describe('AttendanceMark staff-app fields', () => {
  const base = { restaurantId: rid, staffId: sid, date: new Date(), kind: 'in', verdict: 'ok', accepted: true };
  test('defaults to a kiosk mark', () => {
    const m = new AttendanceMark(base);
    assert.equal(m.source, 'kiosk');
    assert.equal(m.markedBy, null);
    assert.equal(m.reason, '');
    assert.equal(m.mock, false);
  });
  test('accepts app/manager sources and the mock_location verdict', () => {
    assert.ok(MARK_VERDICTS.includes('mock_location'));
    for (const source of ['app', 'manager']) {
      assert.equal(new AttendanceMark({ ...base, source, verdict: 'mock_location' }).validateSync(), undefined);
    }
    assert.ok(new AttendanceMark({ ...base, source: 'web' }).validateSync().errors.source);
  });
});

describe('DailyAttendance early/late exit fields', () => {
  test('default null', () => {
    const d = new DailyAttendance({ restaurantId: rid, date: new Date(), entries: [{ staffId: sid, status: 'present' }] });
    const e = d.entries[0];
    assert.equal(e.earlyArrivalMinutes, null);
    assert.equal(e.earlyExitMinutes, null);
    assert.equal(e.lateExitMinutes, null);
  });
});

describe('OpsProcess category dueBy', () => {
  const proc = (dueBy) => new OpsProcess({
    restaurantId: rid, name: 'p', categories: [{ key: 'k', label: 'K', dueBy }],
  });
  test('rejects 25:00, accepts 09:30 and empty', () => {
    assert.ok(proc('25:00').validateSync().errors['categories.0.dueBy']);
    assert.equal(proc('09:30').validateSync()?.errors['categories.0.dueBy'], undefined);
    assert.equal(proc('').validateSync()?.errors['categories.0.dueBy'], undefined);
    assert.equal(new OpsProcess({ restaurantId: rid, name: 'p', categories: [{ key: 'k', label: 'K' }] }).categories[0].dueBy, '');
  });
});

describe('LeaveRequest', () => {
  const base = { restaurantId: rid, staffId: sid, fromYmd: '2026-10-25', toYmd: '2026-10-26', leaveType: 'casual' };
  test('defaults pending and rejects unknown leaveType', () => {
    const l = new LeaveRequest(base);
    assert.equal(l.status, 'pending');
    assert.equal(l.leavePaid, null);
    assert.deepEqual([...l.skippedYmds], []);
    assert.equal(l.validateSync(), undefined);
    assert.ok(new LeaveRequest({ ...base, leaveType: 'unpaid' }).validateSync().errors.leaveType);
  });
});

describe('AdvanceRequest', () => {
  test('rejects amount 0, accepts positive, defaults pending', () => {
    const base = { restaurantId: rid, staffId: sid };
    assert.ok(new AdvanceRequest({ ...base, amount: 0 }).validateSync().errors.amount);
    const a = new AdvanceRequest({ ...base, amount: 500 });
    assert.equal(a.validateSync(), undefined);
    assert.equal(a.status, 'pending');
    assert.equal(a.adjustmentId, null);
  });
});

describe('StaffDeviceToken', () => {
  test('token is unique', async () => {
    const d = { restaurantId: rid, staffId: sid, sessionId: 's1', token: 'tok' };
    await StaffDeviceToken.create(d);
    await assert.rejects(StaffDeviceToken.create({ ...d, sessionId: 's2' }), /E11000/);
  });
});

describe('OpsReminderLog', () => {
  test('duplicate {itemRef,staffId,kind} is E11000; different kind is fine', async () => {
    const d = { restaurantId: rid, itemRef: 'run1:t1', staffId: sid, kind: 'due_soon' };
    await OpsReminderLog.create(d);
    await assert.rejects(OpsReminderLog.create(d), /E11000/);
    await OpsReminderLog.create({ ...d, kind: 'overdue' });
  });
  test('has a 7-day TTL index on createdAt', async () => {
    const idx = await OpsReminderLog.collection.indexes();
    const ttl = idx.find((i) => i.key.createdAt === 1);
    assert.equal(ttl.expireAfterSeconds, 7 * 24 * 3600);
  });
});
