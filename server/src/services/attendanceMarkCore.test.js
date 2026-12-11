import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Staff, StaffEmployment, DailyAttendance, AttendanceMark, Restaurant, LeaveRequest;
let core, businessDateIST, rid, putCalls;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Staff = (await import('../models/Staff.js')).default;
  StaffEmployment = (await import('../models/StaffEmployment.js')).default;
  DailyAttendance = (await import('../models/DailyAttendance.js')).default;
  AttendanceMark = (await import('../models/AttendanceMark.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
  LeaveRequest = (await import('../models/LeaveRequest.js')).default;
  core = await import('./attendanceMarkCore.service.js');
  ({ businessDateIST } = await import('./drawerClose.service.js'));
  core.__setUploader(async ({ key }) => { putCalls.push(key); return `https://cdn.test/${key}`; });
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  putCalls = [];
  await Promise.all([
    Staff.deleteMany({}), StaffEmployment.deleteMany({}), DailyAttendance.deleteMany({}),
    AttendanceMark.deleteMany({}), Restaurant.deleteMany({}), LeaveRequest.deleteMany({}),
  ]);
  const r = await Restaurant.create({
    name: 'Core Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
    flags: { hrms: true },
    location: { type: 'Point', coordinates: [77.5946, 12.9716] },
    settings: { hrSelfMarking: { enabled: true, fenceMeters: 10 } },
  });
  rid = r._id.toString();
});

const person = async () => {
  const s = await Staff.create({
    restaurantId: rid, name: 'Asha', phone: String(Math.floor(1e9 + Math.random() * 8e9)),
    passwordHash: 'x', role: 'kitchen',
  });
  await StaffEmployment.create({
    restaurantId: rid, staffId: s._id, wageBasis: 'monthly', wageAmount: 15000,
    dutyStart: '09:00', dutyEnd: '17:00',
    selfConsent: { acceptedAt: new Date(), acceptedVersion: core.CONSENT_VERSION },
    appConsent: { acceptedAt: new Date(), acceptedVersion: core.APP_CONSENT_VERSION },
  });
  return s;
};
const file = { buffer: Buffer.from('x'), mimetype: 'image/jpeg' };
const base = (s, over = {}) => ({
  restaurantId: rid, staffId: s._id, kind: 'in', file,
  lat: 12.9716, lng: 77.5946, accuracy: 5,
  source: 'app', consentVersion: (over.source ?? 'app') === 'app' ? core.APP_CONSENT_VERSION : core.CONSENT_VERSION, ...over,
});

describe('recordMark', () => {
  test('isMock writes a refused mock_location row and leaves the register alone', async () => {
    const s = await person();
    const { status, body } = await core.recordMark(base(s, { isMock: true }));
    assert.equal(status, 200);
    assert.equal(body.accepted, false);
    assert.equal(body.verdict, 'mock_location');
    assert.equal(body.register, null);
    const rows = await AttendanceMark.find({});
    assert.equal(rows.length, 1);
    assert.equal(rows[0].verdict, 'mock_location');
    assert.equal(rows[0].accepted, false);
    assert.equal(rows[0].mock, true);
    assert.equal(rows[0].source, 'app');
    assert.equal(await DailyAttendance.countDocuments({}), 0);
  });

  test('requireLocation with no coordinates is refused as no_location', async () => {
    const s = await person();
    const { body } = await core.recordMark(base(s, { lat: null, lng: null, accuracy: null, requireLocation: true }));
    assert.equal(body.verdict, 'no_location');
    assert.equal(body.accepted, false);
    assert.equal(body.register, null);
    assert.equal((await AttendanceMark.findOne({})).accepted, false);
  });

  test('without requireLocation, no coordinates is still accepted as no_location (kiosk behaviour)', async () => {
    const s = await person();
    const { body } = await core.recordMark(base(s, { lat: null, lng: null, accuracy: null, source: 'kiosk' }));
    assert.equal(body.verdict, 'no_location');
    assert.equal(body.accepted, true);
  });

  test('refuseOnLeave with approved leave today is a 400 and writes nothing', async () => {
    const s = await person();
    const ymd = businessDateIST(new Date());
    await LeaveRequest.create({
      restaurantId: rid, staffId: s._id, fromYmd: ymd, toYmd: ymd, leaveType: 'casual', status: 'approved',
    });
    const { status, body } = await core.recordMark(base(s, { refuseOnLeave: true }));
    assert.equal(status, 400);
    assert.deepEqual(body, { error: 'You are on leave today' });
    assert.equal(await AttendanceMark.countDocuments({}), 0);
    assert.equal(putCalls.length, 0);
  });

  test('refuseOnLeave ignores pending leave and leave that does not cover today', async () => {
    const s = await person();
    const ymd = businessDateIST(new Date());
    await LeaveRequest.create({
      restaurantId: rid, staffId: s._id, fromYmd: ymd, toYmd: ymd, leaveType: 'casual', status: 'pending',
    });
    await LeaveRequest.create({
      restaurantId: rid, staffId: s._id, fromYmd: '2020-01-01', toYmd: '2020-01-02', leaveType: 'casual', status: 'approved',
    });
    const { status, body } = await core.recordMark(base(s, { refuseOnLeave: true }));
    assert.equal(status, 200);
    assert.equal(body.accepted, true);
  });

  test('manager source carries markedBy and reason onto the row', async () => {
    const s = await person();
    const mgr = new mongoose.Types.ObjectId();
    await core.recordMark(base(s, { source: 'manager', markedBy: mgr, reason: 'phone died' }));
    const row = await AttendanceMark.findOne({});
    assert.equal(row.source, 'manager');
    assert.equal(String(row.markedBy), String(mgr));
    assert.equal(row.reason, 'phone died');
  });

  describe('consent is per surface', () => {
    const only = async (s, which) => {
      const unset = which === 'app' ? { selfConsent: 1 } : { appConsent: 1 };
      await StaffEmployment.updateOne({ staffId: s._id }, { $unset: unset });
    };
    test('the app needs the APP notice: kiosk acceptance alone is refused', async () => {
      const s = await person();
      await only(s, 'kiosk');
      const r = await core.recordMark(base(s));
      assert.equal(r.status, 400);
      assert.equal(await AttendanceMark.countDocuments({}), 0);
    });
    test('the app refuses a device that showed the kiosk notice', async () => {
      const s = await person();
      const r = await core.recordMark(base(s, { consentVersion: core.CONSENT_VERSION }));
      assert.equal(r.status, 400);
    });
    test('the kiosk is unchanged: app acceptance alone does not unlock it', async () => {
      const s = await person();
      await only(s, 'app');
      assert.equal((await core.recordMark(base(s, { source: 'kiosk' }))).status, 400);
    });
    test('a manager mark takes either acceptance', async () => {
      const a = await person(); await only(a, 'app');
      const k = await person(); await only(k, 'kiosk');
      assert.equal((await core.recordMark(base(a, { source: 'manager', reason: 'x' }))).body.accepted, true);
      assert.equal((await core.recordMark(base(k, { source: 'manager', reason: 'x' }))).body.accepted, true);
    });
    test('the app version string is its own and the kiosk version is untouched', () => {
      assert.equal(core.APP_CONSENT_VERSION, 'app-v1');
      assert.equal(core.CONSENT_VERSION, 'v2');
    });
  });
  describe('phone accuracy cap (R28)', () => {
    // ~1.3 km from the anchor: with a 2 km accuracy radius the subtraction
    // rule alone would accept it — that is the bypass the cap closes.
    const far = { lat: 12.9836, lng: 77.5946 };
    test('an app mark with accuracy 2000 is refused as low_accuracy, row still written', async () => {
      const s = await person();
      const { status, body } = await core.recordMark(base(s, { ...far, accuracy: 2000 }));
      assert.equal(status, 200);
      assert.equal(body.verdict, 'low_accuracy');
      assert.equal(body.accepted, false);
      assert.equal(body.register, null);
      const rows = await AttendanceMark.find({});
      assert.equal(rows.length, 1);
      assert.equal(rows[0].verdict, 'low_accuracy');
      assert.equal(rows[0].accepted, false);
      assert.equal(await DailyAttendance.countDocuments({}), 0);
    });
    test('a manager mark with accuracy 2000 is refused as low_accuracy', async () => {
      const s = await person();
      const { body } = await core.recordMark(base(s, { ...far, accuracy: 2000, source: 'manager', reason: 'x' }));
      assert.equal(body.verdict, 'low_accuracy');
      assert.equal(body.accepted, false);
    });
    test('an app mark with accuracy 80 inside the fence is accepted', async () => {
      const s = await person();
      const { body } = await core.recordMark(base(s, { accuracy: 80 }));
      assert.equal(body.verdict, 'ok');
      assert.equal(body.accepted, true);
    });
    test('the kiosk is unchanged: accuracy 2000 still uses the subtraction rule', async () => {
      const s = await person();
      const { body } = await core.recordMark(base(s, { ...far, accuracy: 2000, source: 'kiosk' }));
      assert.equal(body.verdict, 'ok');
      assert.equal(body.accepted, true);
    });
  });
});
