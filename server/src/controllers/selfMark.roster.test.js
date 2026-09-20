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

let ctrl, businessDateIST;
before(async () => {
  ctrl = await import('./selfMark.controller.js');
  ({ businessDateIST } = await import('../services/drawerClose.service.js'));
});

const kioskReq = () => ({
  params: { restaurantId: rid },
  kiosk: { restaurantId: rid, deviceId: 'tab-1' },
  user: { restaurantId: rid, role: 'hr_kiosk', id: 'kiosk:tab-1' },
});

const markRow = (staffId, kind, accepted = true) => AttendanceMark.create({
  restaurantId: rid, staffId, date: new Date(`${businessDateIST(new Date())}T00:00:00.000Z`),
  kind, at: new Date(), verdict: accepted ? 'ok' : 'outside_fence', accepted, deviceId: 'tab-1',
});

// UTC-midnight marker for today's IST business date, same convention
// AttendanceMark.date / DailyAttendance.date / isEmployedOn's `date` arg use.
const todayMidnightUTC = () => new Date(`${businessDateIST(new Date())}T00:00:00.000Z`);
const yesterday = () => new Date(todayMidnightUTC().getTime() - 86400000);
const tomorrow = () => new Date(todayMidnightUTC().getTime() + 86400000);

describe('kioskRoster', () => {
  test('lists people who are set up in HR, with today\'s state', async () => {
    const asha = await addPerson('Asha');
    await markRow(asha._id, 'in');
    const res = mockRes();
    await ctrl.kioskRoster(kioskReq(), res, next);
    const row = res.body.people.find((p) => String(p.staffId) === String(asha._id));
    assert.equal(row.name, 'Asha');
    assert.equal(row.markedIn, true);
    assert.equal(row.markedOut, false);
  });

  // Strengthened (Task 8 review, Elevated 3): a person who MUST survive the
  // filter sits alongside the one that must not, so this cannot pass because
  // the roster came back empty for the wrong reason (broken query, wrong
  // tenant, a swallowed exception).
  test('omits people with no StaffEmployment — they cannot self-mark', async () => {
    await addPerson('Asha');
    await addPerson('Ravi', null);
    const res = mockRes();
    await ctrl.kioskRoster(kioskReq(), res, next);
    assert.deepEqual(res.body.people.map((p) => p.name), ['Asha']);
  });

  test('omits deactivated staff', async () => {
    await addPerson('Asha');
    const s = await addPerson('Gone');
    await Staff.updateOne({ _id: s._id }, { $set: { isActive: false } });
    const res = mockRes();
    await ctrl.kioskRoster(kioskReq(), res, next);
    assert.deepEqual(res.body.people.map((p) => p.name), ['Asha']);
  });

  // Task 8 review, Important 1: `isEmployedOn` (attendancePrefill.service.js)
  // is the same window buildPrefillEntries applies to the register. A
  // departed person can be `isActive: true` with `exitedOn` in the past
  // (staffEmployment.controller.js:listPeople decouples the two
  // deliberately), so `isActive` alone must not be enough to list them.
  test('omits an ex-employee whose exitedOn has passed, even though isActive is still true', async () => {
    await addPerson('Asha');
    await addPerson('Gone', { exitedOn: yesterday() });
    const res = mockRes();
    await ctrl.kioskRoster(kioskReq(), res, next);
    assert.deepEqual(res.body.people.map((p) => p.name), ['Asha']);
  });

  test('omits a future joiner whose joinedOn has not arrived yet', async () => {
    await addPerson('Asha');
    await addPerson('NotYet', { joinedOn: tomorrow() });
    const res = mockRes();
    await ctrl.kioskRoster(kioskReq(), res, next);
    assert.deepEqual(res.body.people.map((p) => p.name), ['Asha']);
  });

  test('a REFUSED mark does not count as marked in', async () => {
    const asha = await addPerson('Asha');
    await markRow(asha._id, 'in', false);
    const res = mockRes();
    await ctrl.kioskRoster(kioskReq(), res, next);
    assert.equal(res.body.people[0].markedIn, false);
  });

  // Task 8 review, Elevated 5: the two endpoints of one feature must read the
  // same switch — selfMark already refuses (403) when this is off.
  test('403 when self-marking is switched off for the store', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.hrSelfMarking.enabled': false } });
    await addPerson('Asha');
    const res = mockRes();
    await ctrl.kioskRoster(kioskReq(), res, next);
    assert.equal(res.statusCode, 403);
  });

  test('carries no wage field of any kind', async () => {
    await addPerson('Asha');
    const res = mockRes();
    await ctrl.kioskRoster(kioskReq(), res, next);
    // On an EMPTY array the substring sweep below passes trivially — pin that
    // there is actually a row to sweep (Task 8 review, Elevated 3).
    assert.equal(res.body.people.length, 1);
    const s = JSON.stringify(res.body);
    for (const leak of ['wageAmount', 'wageBasis', 'salary']) {
      assert.ok(!s.includes(leak), `${leak} must never reach an unattended counter tablet`);
    }
  });

  // Task 8 review, Elevated 4: the substring sweep above only catches the
  // three names it was told to look for — it would miss `ctc`, `dailyRate`,
  // `perShiftRate`, `hourlyRate`, or a rename. A key allowlist fails on ANY
  // new field, wage-named or not, and pins the exact shape Task 11 consumes.
  //
  // EXTENDED (final wave): `consentAcceptedVersion` was added DELIBERATELY —
  // the tablet cannot know who to show the consent notice to without it. It
  // is one scalar read explicitly off `selfConsent`, and this allowlist still
  // fails on anything else appearing beside it.
  test('the response carries exactly the five fields the kiosk needs — nothing more', async () => {
    await addPerson('Asha');
    const res = mockRes();
    await ctrl.kioskRoster(kioskReq(), res, next);
    assert.equal(res.body.people.length, 1);
    assert.deepEqual(
      Object.keys(res.body.people[0]).sort(),
      ['consentAcceptedVersion', 'markedIn', 'markedOut', 'name', 'staffId'],
    );
  });

  // Spec §8: the notice is shown before the camera opens, so the tablet has
  // to know, per person, which notice they have accepted. Without this the
  // client cannot implement consent even in principle.
  test('reports each person\'s accepted consent version, and the current one', async () => {
    await addPerson('NeverAsked', { selfConsent: { acceptedAt: null, acceptedVersion: null } });
    await addPerson('Agreed', {
      selfConsent: { acceptedAt: new Date(), acceptedVersion: ctrl.CONSENT_VERSION },
    });
    // Derived from the constant, not a second literal: the point is that a
    // version DIFFERENT from the current one is reported as-is. A hardcoded
    // 'v0' only differs from `CONSENT_VERSION` by coincidence, and stops
    // testing anything the day the constant is set to it.
    const stale = `${ctrl.CONSENT_VERSION}-superseded`;
    assert.notEqual(stale, ctrl.CONSENT_VERSION);
    await addPerson('AgreedToOld', {
      selfConsent: { acceptedAt: new Date('2026-01-01'), acceptedVersion: stale },
    });
    const res = mockRes();
    await ctrl.kioskRoster(kioskReq(), res, next);

    const by = Object.fromEntries(res.body.people.map((p) => [p.name, p.consentAcceptedVersion]));
    assert.equal(by.NeverAsked, null, 'never asked must read as unconsented');
    assert.equal(by.Agreed, ctrl.CONSENT_VERSION);
    // A stale version is reported as-is, NOT normalised to the current one or
    // to null: the tablet compares it against `consentVersion` below, and
    // that comparison is what makes a version bump re-prompt.
    assert.equal(by.AgreedToOld, stale);
    assert.equal(res.body.consentVersion, ctrl.CONSENT_VERSION);
  });

  // Task 8 review, Elevated 6: 'Asha'/'Zara' sit nowhere near the boundary
  // where a naive (plain) sort and a locale-aware one disagree. 'Émilie'
  // does — under a plain codepoint compare, 'É' (U+00C9) sorts AFTER 'Z',
  // giving ['Zara', 'Émilie']; the explicit `localeCompare(..., 'en')` this
  // handler uses collates 'É' near 'E', giving ['Émilie', 'Zara'].
  test('is sorted by name so the grid is stable between renders', async () => {
    await addPerson('Zara');
    await addPerson('Émilie');
    const res = mockRes();
    await ctrl.kioskRoster(kioskReq(), res, next);
    assert.deepEqual(res.body.people.map((p) => p.name), ['Émilie', 'Zara']);
  });
});
