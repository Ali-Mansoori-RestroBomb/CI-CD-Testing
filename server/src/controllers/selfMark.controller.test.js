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
      dutyStart: '09:00', dutyEnd: '17:00',
      // Consent is a PRECONDITION of marking now (spec §8): the notice is
      // accepted through its own endpoint before the camera opens, and
      // `selfMark` refuses a mark without a matching acceptance. Every test
      // in this file that is about something else gets a consented person by
      // default; the consent tests below override this explicitly.
      selfConsent: { acceptedAt: new Date(), acceptedVersion: ctrl.CONSENT_VERSION },
      ...empOver,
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

/** A version string that is NOT the current one, derived from the current one.
 *
 * The consent tests below are about a RELATIONSHIP — stored version differs
 * from `CONSENT_VERSION`, therefore re-prompt — not about any particular pair
 * of strings. Hardcoding a second literal such as 'v0' tests that relationship
 * only by coincidence: the day someone sets `CONSENT_VERSION = 'v0'` the
 * assertions all still pass while testing nothing, and until then they sit a
 * whole made-up version away from the boundary. Deriving it keeps the two
 * values one guaranteed step apart whatever the constant becomes. */
const staleVersion = () => {
  const v = `${ctrl.CONSENT_VERSION}-superseded`;
  assert.notEqual(v, ctrl.CONSENT_VERSION, 'the stale fixture must differ from the current version');
  return v;
};

const kioskReq = (over = {}) => ({
  params: { restaurantId: rid },
  body: {
    staffId: String(over.staffId), kind: 'in', lat: '12.9716', lng: '77.5946', accuracy: '8',
    // What the tablet displayed. The server refuses a mark whose version is
    // not the one it is on.
    consentVersion: ctrl.CONSENT_VERSION,
    ...over.body,
  },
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

  // Spec §11: "Consent: no mark without it". Before this, the controller
  // WROTE selfConsent as a side effect of a mark, after the mark — so the
  // database asserted an acceptance for a notice that was never shown, and no
  // mark could ever be refused for want of consent.
  test('400, and NOTHING is written, when this person has never accepted the notice', async () => {
    const s = await addPerson('Asha', { selfConsent: { acceptedAt: null, acceptedVersion: null } });
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id }), res, next);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /notice/i);
    assert.equal(await AttendanceMark.countDocuments({}), 0, 'a mark without consent must not be recorded');
    assert.equal(await DailyAttendance.countDocuments({}), 0, 'nor may it fabricate payroll input');
    assert.equal(putCalls.length, 0, 'nor may it cost an object-store write');
    // And the refusal must not manufacture the consent it just refused for.
    const emp = await StaffEmployment.findOne({ staffId: s._id }).lean();
    assert.equal(emp.selfConsent.acceptedAt, null);
  });

  // Spec §11: "a version bump re-prompts". A stored acceptance of an OLDER
  // notice is not an acceptance of the current one. This is what fails if the
  // gate is ever weakened back to a truthiness test on acceptedAt — which is
  // exactly the shape the old side-effect write used.
  test('400 when the stored acceptance is for an older notice version', async () => {
    const s = await addPerson('Asha', {
      selfConsent: { acceptedAt: new Date('2026-01-01'), acceptedVersion: staleVersion() },
    });
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id }), res, next);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /notice/i);
    assert.equal(await AttendanceMark.countDocuments({}), 0);
  });

  // The other half of the same rule: a tablet running an older bundle showed
  // older wording, so it may not mark even for someone whose stored
  // acceptance is current (a second, updated tablet could have collected it).
  test('400 when the TABLET sends a stale consent version', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id, body: { consentVersion: staleVersion() } }), res, next);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /out-of-date/i);
    assert.equal(await AttendanceMark.countDocuments({}), 0);
  });

  test('a consented person marks normally — the gate refuses nobody it should not', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id }), res, next);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.accepted, true);
  });

  test('marking does not touch selfConsent — only acceptConsent writes it', async () => {
    const stamped = new Date('2026-02-03T04:05:06.000Z');
    const s = await addPerson('Asha', {
      selfConsent: { acceptedAt: stamped, acceptedVersion: ctrl.CONSENT_VERSION },
    });
    await ctrl.selfMark(kioskReq({ staffId: s._id }), mockRes(), next);
    const emp = await StaffEmployment.findOne({ staffId: s._id }).lean();
    assert.equal(
      emp.selfConsent.acceptedAt.getTime(), stamped.getTime(),
      'a mark must never restamp consent — the record would then say they consented today',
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

describe('CONSENT_VERSION', () => {
  // Not a style rule — a permission. The rows the old side-effect write left
  // behind all read `acceptedVersion: 'v1'`, and they were written AFTER a
  // mark, for a notice that did not exist yet. The gate reads that field as
  // consent, so setting the constant back to 'v1' would silently re-arm every
  // one of those fabrications as a live permission to be photographed. No
  // other string is forbidden here; this one is, for ever, whatever the
  // wording does next.
  test("'v1' is burned — the old side-effect wrote it without showing anyone a notice", () => {
    assert.notEqual(
      ctrl.CONSENT_VERSION, 'v1',
      'CONSENT_VERSION must never return to v1: it would re-validate the fabricated acceptances',
    );
  });

  // The relationship the bump relies on, asserted through the real gate
  // rather than by comparing two strings: whatever is stored, if it is not
  // the current version the mark is refused and nothing is written. This is
  // what makes "bump the constant" a complete fix with no migration.
  test('a stored v1 reads as unconsented under the current constant', async () => {
    const s = await addPerson('Asha', {
      selfConsent: { acceptedAt: new Date('2026-01-01'), acceptedVersion: 'v1' },
    });
    const res = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id }), res, next);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /notice/i);
    assert.equal(await AttendanceMark.countDocuments({}), 0);
  });
});

// acceptConsent is the ONLY writer of StaffEmployment.selfConsent. Its own
// endpoint deliberately: a consent gate that the mark request also satisfies
// could never refuse anything (see the controller's docblock).
describe('acceptConsent', () => {
  const consentReq = (over = {}) => ({
    params: { restaurantId: rid },
    body: { staffId: String(over.staffId), version: ctrl.CONSENT_VERSION, ...over.body },
    kiosk: { restaurantId: rid, deviceId: 'tab-1' },
    user: { restaurantId: rid, role: 'hr_kiosk', id: 'kiosk:tab-1' },
  });

  test('records the acceptance, and the mark that follows is allowed', async () => {
    const s = await addPerson('Asha', { selfConsent: { acceptedAt: null, acceptedVersion: null } });
    const res = mockRes();
    await ctrl.acceptConsent(consentReq({ staffId: s._id }), res, next);
    assert.equal(res.statusCode, 200);

    const emp = await StaffEmployment.findOne({ staffId: s._id }).lean();
    assert.ok(emp.selfConsent.acceptedAt, 'the acceptance must be recorded');
    assert.equal(emp.selfConsent.acceptedVersion, ctrl.CONSENT_VERSION);

    const markRes = mockRes();
    await ctrl.selfMark(kioskReq({ staffId: s._id }), markRes, next);
    assert.equal(markRes.statusCode, 200);
    assert.equal(markRes.body.accepted, true);
  });

  // The old side-effect write filtered on `'selfConsent.acceptedAt': null`,
  // so a stored v1 could NEVER be overwritten by a v2 acceptance: the person
  // would be re-prompted for ever and their answer never recorded. The filter
  // is on the version for exactly this case.
  test('a NEWER version overwrites an older stored acceptance', async () => {
    const old = new Date('2026-01-01T00:00:00.000Z');
    const s = await addPerson('Asha', { selfConsent: { acceptedAt: old, acceptedVersion: staleVersion() } });
    await ctrl.acceptConsent(consentReq({ staffId: s._id }), mockRes(), next);
    const emp = await StaffEmployment.findOne({ staffId: s._id }).lean();
    assert.equal(emp.selfConsent.acceptedVersion, ctrl.CONSENT_VERSION);
    assert.ok(emp.selfConsent.acceptedAt.getTime() > old.getTime(),
      'accepting a new notice restamps the date they agreed to THAT notice');
  });

  test('re-accepting the SAME version does not restamp the date', async () => {
    const stamped = new Date('2026-02-03T04:05:06.000Z');
    const s = await addPerson('Asha', {
      selfConsent: { acceptedAt: stamped, acceptedVersion: ctrl.CONSENT_VERSION },
    });
    await ctrl.acceptConsent(consentReq({ staffId: s._id }), mockRes(), next);
    const emp = await StaffEmployment.findOne({ staffId: s._id }).lean();
    assert.equal(emp.selfConsent.acceptedAt.getTime(), stamped.getTime());
  });

  test('refuses an out-of-date notice version, recording nothing', async () => {
    const s = await addPerson('Asha', { selfConsent: { acceptedAt: null, acceptedVersion: null } });
    const res = mockRes();
    await ctrl.acceptConsent(consentReq({ staffId: s._id, body: { version: staleVersion() } }), res, next);
    assert.equal(res.statusCode, 400);
    const emp = await StaffEmployment.findOne({ staffId: s._id }).lean();
    assert.equal(emp.selfConsent.acceptedAt, null,
      'older wording must never be recorded as acceptance of the current notice');
  });

  test('403 when self-marking is switched off for the store', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.hrSelfMarking.enabled': false } });
    const s = await addPerson('Asha', { selfConsent: { acceptedAt: null, acceptedVersion: null } });
    const res = mockRes();
    await ctrl.acceptConsent(consentReq({ staffId: s._id }), res, next);
    assert.equal(res.statusCode, 403);
    const emp = await StaffEmployment.findOne({ staffId: s._id }).lean();
    assert.equal(emp.selfConsent.acceptedAt, null);
  });

  test('a cross-tenant staffId cannot be consented for', async () => {
    const other = await Restaurant.create({
      name: 'Other', owner: { name: 'O', email: `c${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    });
    const foreign = await Staff.create({
      restaurantId: other._id, name: 'Foreign', phone: '9000000002', passwordHash: 'x', role: 'kitchen',
    });
    const res = mockRes();
    await ctrl.acceptConsent(consentReq({ staffId: foreign._id }), res, next);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /Unknown staff member/i);
  });
});
