import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Staff, StaffEmployment, DailyAttendance, AttendanceMark, Restaurant, rid;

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
  AttendanceMark = (await import('../models/AttendanceMark.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([
    Staff.deleteMany({}), StaffEmployment.deleteMany({}), DailyAttendance.deleteMany({}),
    AttendanceMark.deleteMany({}), Restaurant.deleteMany({}),
  ]);
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
    flags: { hrms: true },
    location: { type: 'Point', coordinates: [77.5946, 12.9716] },  // [lng, lat] — Bengaluru
    settings: { hrSelfMarking: { enabled: true, fenceMeters: 10 } },
  });
  rid = r._id.toString();
});

const addPerson = async (name, empOver = {}) => {
  const s = await Staff.create({
    restaurantId: rid, name, phone: String(Math.floor(1e9 + Math.random() * 8e9)),
    passwordHash: 'x', role: 'kitchen',
  });
  if (empOver !== null) {
    await StaffEmployment.create({
      restaurantId: rid, staffId: s._id, wageBasis: 'monthly', wageAmount: 15000,
      dutyStart: '09:00', dutyEnd: '17:00', ...empOver,
    });
  }
  return s;
};

// storage.service is stubbed via a module-level injection point rather than a
// mock loader: the repo has no jest/vi module mocking on the node:test side.
let ctrl, businessDateIST, putCalls;

before(async () => {
  ctrl = await import('./selfMark.controller.js');
  ({ businessDateIST } = await import('../services/drawerClose.service.js'));
  ctrl.__setUploader(async ({ key }) => { putCalls.push(key); return `https://cdn.test/${key}`; });
});
beforeEach(() => { putCalls = []; });

const kioskReq = (over = {}) => ({
  params: { restaurantId: rid },
  body: { staffId: String(over.staffId), kind: 'in', lat: '12.9716', lng: '77.5946', accuracy: '8', ...over.body },
  file: over.file === null ? undefined : (over.file ?? { buffer: Buffer.from('jpegbytes'), mimetype: 'image/jpeg', size: 9 }),
  kiosk: { restaurantId: rid, deviceId: 'tab-1' },
  user: { restaurantId: rid, role: 'hr_kiosk', id: 'kiosk:tab-1' },
});

describe('selfMark — refusals that write nothing', () => {
  test('400 when there is no selfie — a mark with no evidence is not a mark', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id, file: null }), res, next);
    assert.equal(res.statusCode, 400);
    assert.equal(await AttendanceMark.countDocuments({}), 0);
  });

  test('400 on an unknown staffId', async () => {
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: new mongoose.Types.ObjectId() }), res, next);
    assert.equal(res.statusCode, 400);
    assert.equal(await AttendanceMark.countDocuments({}), 0);
  });

  test('400 for someone with no StaffEmployment — nothing to measure them against', async () => {
    const s = await addPerson('Ravi', null);
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id }), res, next);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /not set up/i);
  });

  // Task 8 review, Important 1: the roster's own employment-window filter
  // (isEmployedOn) is worthless as a defence if a tablet can still POST
  // /self-mark directly with the same staffId. Both endpoints must refuse.
  // `isActive: true` with `exitedOn` in the past is exactly the state
  // staffEmployment.controller.js:listPeople documents as reachable —
  // disabling a login and leaving the job are separate facts.
  test('400 for an ex-employee whose exitedOn has passed, even though isActive is still true', async () => {
    const ymd = businessDateIST(new Date());
    const yesterday = new Date(new Date(`${ymd}T00:00:00.000Z`).getTime() - 86400000);
    const s = await addPerson('Gone', { exitedOn: yesterday });
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id }), res, next);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /not employed/i);
    assert.equal(await AttendanceMark.countDocuments({}), 0);
    assert.equal(await DailyAttendance.countDocuments({}), 0, 'a refused mark must not fabricate a register row');
  });

  test('400 for a future joiner whose joinedOn has not arrived yet', async () => {
    const ymd = businessDateIST(new Date());
    const tomorrow = new Date(new Date(`${ymd}T00:00:00.000Z`).getTime() + 86400000);
    const s = await addPerson('NotYet', { joinedOn: tomorrow });
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id }), res, next);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /not employed/i);
    assert.equal(await AttendanceMark.countDocuments({}), 0);
    assert.equal(await DailyAttendance.countDocuments({}), 0, 'a refused mark must not fabricate a register row');
  });

  test('403 when self-marking is switched off for the store', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.hrSelfMarking.enabled': false } });
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id }), res, next);
    assert.equal(res.statusCode, 403);
    assert.equal(await AttendanceMark.countDocuments({}), 0);
  });

  test('400 on a bad kind', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id, body: { kind: 'lunch' } }), res, next);
    assert.equal(res.statusCode, 400);
  });

  test('400 on an unsupported file type — a photo cannot be silently mislabelled', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.selfMark(
      kioskReq({ staffId: s._id, file: { buffer: Buffer.from('heicbytes'), mimetype: 'image/heic', size: 9 } }),
      res, next,
    );
    assert.equal(res.statusCode, 400);
    assert.equal(await AttendanceMark.countDocuments({}), 0, 'an unsupported type must not be uploaded or stored');
  });
});

describe('selfMark — the mark is recorded', () => {
  test('an in-fence mark is accepted and stored with its evidence', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id }), res, next);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.accepted, true);
    assert.equal(res.body.verdict, 'ok');

    const m = await AttendanceMark.findOne({ staffId: s._id }).lean();
    assert.equal(m.kind, 'in');
    assert.equal(m.accepted, true);
    assert.equal(m.selfieUrl, `https://cdn.test/${putCalls[0]}`);
    assert.equal(m.deviceId, 'tab-1');
    assert.equal(m.date.toISOString().slice(0, 10), businessDateIST(new Date()));

    // Task 7's boundary: an ACCEPTED mark also writes through into the day's
    // register — the line Task 6 deliberately left at zero is now one.
    assert.equal(await DailyAttendance.countDocuments({}), 1);
    assert.equal(res.body.register.applied, true);
  });

  test('a mark from 4km away is REFUSED and still written', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id, body: { lat: '13.0076', lng: '77.5946', accuracy: '30' } }), res, next);
    assert.equal(res.body.accepted, false);
    assert.equal(res.body.verdict, 'outside_fence');

    const m = await AttendanceMark.findOne({ staffId: s._id }).lean();
    assert.ok(m, 'a refused attempt is evidence and must be recorded');
    assert.equal(m.accepted, false);
    assert.ok(m.distanceMeters > 3000);
  });

  test('a missing fix is accepted and flagged', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id, body: { lat: '', lng: '', accuracy: '' } }), res, next);
    assert.equal(res.body.verdict, 'no_location');
    assert.equal(res.body.accepted, true);
    const m = await AttendanceMark.findOne({ staffId: s._id }).lean();
    assert.equal(m.lat, null);
    assert.equal(m.distanceMeters, null);
  });

  test('the server recomputes distance — a client claiming zero from 4km away is still refused', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.selfMark(kioskReq({
      staffId: s._id,
      body: { lat: '13.0076', lng: '77.5946', accuracy: '30', distanceMeters: '0', verdict: 'ok', accepted: 'true' },
    }), res, next);
    assert.equal(res.body.accepted, false);
    const m = await AttendanceMark.findOne({ staffId: s._id }).lean();
    assert.ok(m.distanceMeters > 3000, 'the client\'s number must be ignored entirely');
  });

  test('consent is recorded on the first mark and not rewritten on the second', async () => {
    const s = await addPerson('Asha');
    await ctrl.selfMark(kioskReq({ staffId: s._id }), mockRes(), next);
    const first = await StaffEmployment.findOne({ staffId: s._id }).lean();
    assert.ok(first.selfConsent.acceptedAt);

    await new Promise((r) => setTimeout(r, 10));
    await ctrl.selfMark(kioskReq({ staffId: s._id, body: { kind: 'out' } }), mockRes(), next);
    const second = await StaffEmployment.findOne({ staffId: s._id }).lean();
    assert.equal(
      second.selfConsent.acceptedAt.getTime(), first.selfConsent.acceptedAt.getTime(),
      'consent is recorded once, not restamped on every mark',
    );
  });

  test('a cross-tenant staffId cannot be marked', async () => {
    const other = await Restaurant.create({
      name: 'Other', owner: { name: 'O', email: `x${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    });
    const foreign = await Staff.create({
      restaurantId: other._id, name: 'Foreign', phone: '9000000001', passwordHash: 'x', role: 'kitchen',
    });
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: foreign._id }), res, next);
    assert.equal(res.statusCode, 400);
    // Pins WHY this is refused, not just that it is 400. The foreign Staff
    // row exists with no StaffEmployment row at all, so dropping the
    // restaurantId scope from the Staff.findOne query would fall through to
    // the "not set up in HR yet" 400 one line later — same status code, same
    // zero-marks outcome, test still green. Matching the actual "Unknown
    // staff member" string is what makes this test fail if that scoping is
    // ever deleted.
    assert.match(res.body.error, /Unknown staff member/i);
    assert.equal(await AttendanceMark.countDocuments({}), 0);
  });
});

describe('selfMark — reaching the register', () => {
  test('an accepted mark lands in the day\'s register', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id }), res, next);
    assert.equal(res.body.register.applied, true);

    const ymd = businessDateIST(new Date());
    const doc = await DailyAttendance.findOne({ restaurantId: rid, date: new Date(`${ymd}T00:00:00.000Z`) }).lean();
    const e = doc.entries.find((x) => String(x.staffId) === String(s._id));
    assert.equal(e.status, 'present');
    assert.ok(e.inTime);
  });

  test('an accepted in-mark from a previous business date does not block today\'s first tap', async () => {
    // Pins the `date` filter in priorAcceptedIns (selfMark.controller.js). Both
    // taps in the sibling "second in-mark" test below are the SAME day, so
    // restaurantId/staffId/kind/accepted alone would already make that test
    // green — dropping `date` from the countDocuments filter would not be
    // caught there. Here, yesterday's row must be invisible to today's count:
    // if `date` is dropped, this mark is refused as already_marked_in and the
    // arrival never reaches today's register.
    const s = await addPerson('Asha');
    const ymd = businessDateIST(new Date());
    const today = new Date(`${ymd}T00:00:00.000Z`);
    const yesterday = new Date(today.getTime() - 86400000);
    await AttendanceMark.create({
      restaurantId: rid, staffId: s._id, date: yesterday, kind: 'in', at: yesterday,
      verdict: 'ok', accepted: true, deviceId: 'tab-1',
    });

    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id }), res, next);
    assert.equal(res.body.register.applied, true,
      'yesterday\'s accepted in-mark must not count against today\'s arrival');

    const doc = await DailyAttendance.findOne({ restaurantId: rid, date: today }).lean();
    const e = doc.entries.find((x) => String(x.staffId) === String(s._id));
    assert.ok(e.inTime, 'today\'s arrival must actually land, not just report applied: true');
  });

  test('a second in-mark of the day does not rewrite the arrival', async () => {
    // Proves the isFirstIn seam end to end: the controller counts BEFORE writing,
    // so the second call must pass isFirstIn: false.
    const s = await addPerson('Asha');
    await ctrl.selfMark(kioskReq({ staffId: s._id }), mockRes(), next);

    const ymd = businessDateIST(new Date());
    const date = new Date(`${ymd}T00:00:00.000Z`);
    const before = (await DailyAttendance.findOne({ restaurantId: rid, date }).lean())
      .entries.find((x) => String(x.staffId) === String(s._id)).inTime;

    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id }), res, next);
    assert.equal(res.body.register.applied, false);
    assert.equal(res.body.register.reason, 'already_marked_in');

    const after = (await DailyAttendance.findOne({ restaurantId: rid, date }).lean())
      .entries.find((x) => String(x.staffId) === String(s._id)).inTime;
    assert.equal(after, before);
    assert.equal(await AttendanceMark.countDocuments({ staffId: s._id }), 2,
      'both taps are still recorded as marks');
  });

  test('a REFUSED mark never opens a register', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id, body: { lat: '13.0076', lng: '77.5946', accuracy: '30' } }), res, next);
    assert.equal(res.body.accepted, false);
    assert.equal(res.body.register, null);
    assert.equal(await DailyAttendance.countDocuments({ restaurantId: rid }), 0,
      'a write that we rejected must not fabricate payroll input');
  });
});
