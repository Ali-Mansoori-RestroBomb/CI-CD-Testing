import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Staff, AttendanceMark, Restaurant, rid;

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
  AttendanceMark = (await import('../models/AttendanceMark.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([Staff.deleteMany({}), AttendanceMark.deleteMany({}), Restaurant.deleteMany({})]);
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
    flags: { hrms: true },
    location: { type: 'Point', coordinates: [77.5946, 12.9716] },
  });
  rid = r._id.toString();
});

const addPerson = async (name, restaurantId = rid) => Staff.create({
  restaurantId, name, phone: String(Math.floor(1e9 + Math.random() * 8e9)),
  passwordHash: 'x', role: 'kitchen',
});

// A second tenant, for the cross-restaurant leak tests below. Own Restaurant
// document, own Staff — the only realistic way a `restaurantId` filter can be
// proven load-bearing, since staffId alone (an ObjectId) already implies a
// restaurant for any staff created through addPerson.
const makeOtherRestaurant = async () => {
  const r = await Restaurant.create({
    name: 'Other Cafe',
    owner: { name: 'O2', email: `o2${Date.now()}-${Math.random()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
    flags: { hrms: true },
    location: { type: 'Point', coordinates: [77.6, 12.98] },
  });
  return r._id.toString();
};

let ctrl;
before(async () => { ctrl = await import('./attendanceMarks.controller.js'); });

const ownerReq = (query) => ({
  params: { restaurantId: rid }, query,
  user: { id: rid, role: 'owner', restaurantId: rid },
});

const markOn = (staffId, ymd, over = {}) => AttendanceMark.create({
  restaurantId: over.restaurantId ?? rid, staffId, date: new Date(`${ymd}T00:00:00.000Z`),
  kind: 'in', at: new Date(`${ymd}T04:00:00.000Z`),
  verdict: 'ok', accepted: true, deviceId: 'tab-1',
  selfieUrl: 'https://cdn.test/a.jpg', distanceMeters: 4, accuracy: 8, ...over,
});

describe('listMarks — one day', () => {
  test('returns the day\'s marks with the person\'s name attached', async () => {
    const s = await addPerson('Asha');
    await markOn(s._id, '2026-09-18');
    const res = mockRes();
    await ctrl.listMarks(ownerReq({ date: '2026-09-18' }), res, next);
    assert.equal(res.body.marks.length, 1);
    assert.equal(res.body.marks[0].name, 'Asha');
    assert.equal(res.body.marks[0].selfieUrl, 'https://cdn.test/a.jpg');
  });

  // Review round 1, Important 1: every predicate in the ?date= filter must be
  // load-bearing, including restaurantId. A cross-tenant ghost mark on the
  // SAME date leaks in if restaurantId is ever dropped; a same-tenant ghost
  // mark on a DIFFERENT date leaks in if `date` is ever dropped. Either
  // deletion alone must turn this red.
  test('scopes the day\'s marks to this restaurant and this date only', async () => {
    const asha = await addPerson('Asha');
    await markOn(asha._id, '2026-09-18');

    const otherRid = await makeOtherRestaurant();
    const ghostStaff = await addPerson('Ghost', otherRid);
    await markOn(ghostStaff._id, '2026-09-18', { restaurantId: otherRid, deviceId: 'tab-x' });

    const neighbour = await addPerson('Neighbour');
    await markOn(neighbour._id, '2026-09-17');

    const res = mockRes();
    await ctrl.listMarks(ownerReq({ date: '2026-09-18' }), res, next);
    assert.equal(res.body.marks.length, 1);
    assert.equal(res.body.marks[0].name, 'Asha');
  });

  // The mark rows are inserted in the order ok, outside_fence, no_location —
  // and all three carry the SAME `at` timestamp, so a natural (insertion)
  // order would put the 'ok' mark first. Only VERDICT_RANK reordering makes
  // 'outside_fence' land at index 0.
  test('flagged and refused marks sort first — they are the whole point of the screen', async () => {
    const a = await addPerson('Asha');
    const b = await addPerson('Bina');
    const c = await addPerson('Chetan');
    await markOn(a._id, '2026-09-18', { verdict: 'ok', accepted: true });
    await markOn(b._id, '2026-09-18', { verdict: 'outside_fence', accepted: false });
    await markOn(c._id, '2026-09-18', { verdict: 'no_location', accepted: true });

    const res = mockRes();
    await ctrl.listMarks(ownerReq({ date: '2026-09-18' }), res, next);
    assert.equal(res.body.marks[0].verdict, 'outside_fence', 'refused first');
    assert.equal(res.body.marks[1].verdict, 'no_location', 'then flagged');
    assert.equal(res.body.marks[2].verdict, 'ok');
  });

  // Review round 1, Elevated 3: the previous "newest first" range test had
  // different DATES between its two marks, so the DB-level `date: -1` sort
  // alone already produced the right order — the `at` tiebreak in the JS
  // comparator was never actually exercised. Pinning it here means BOTH
  // marks share the same date and verdict, so ordering can only come from
  // `at`.
  test('within a tied verdict and date, the more recent mark sorts first', async () => {
    const s = await addPerson('Asha');
    await markOn(s._id, '2026-09-18', { kind: 'in', at: new Date('2026-09-18T04:00:00.000Z') });
    await markOn(s._id, '2026-09-18', { kind: 'out', at: new Date('2026-09-18T12:00:00.000Z') });
    const res = mockRes();
    await ctrl.listMarks(ownerReq({ date: '2026-09-18' }), res, next);
    assert.equal(res.body.marks.length, 2);
    assert.equal(res.body.marks[0].kind, 'out', 'the 12:00 mark is newer and must sort first');
    assert.equal(res.body.marks[1].kind, 'in');
  });

  test('400 on a malformed date', async () => {
    const res = mockRes();
    await ctrl.listMarks(ownerReq({ date: '18-09-2026' }), res, next);
    assert.equal(res.statusCode, 400);
  });

  // Task 9 requirement: the wage rule applies here too. Staff carries no HR
  // field, and this response must be built from an explicit literal — an
  // allowlist that fails on ANY new key, not just a wage-named one, same
  // reasoning as kioskRoster's key-shape test (selfMark.roster.test.js).
  test('the response carries exactly the fields the review screen needs — nothing more', async () => {
    const s = await addPerson('Asha');
    await markOn(s._id, '2026-09-18');
    const res = mockRes();
    await ctrl.listMarks(ownerReq({ date: '2026-09-18' }), res, next);
    assert.equal(res.body.marks.length, 1);
    assert.deepEqual(
      Object.keys(res.body.marks[0]).sort(),
      ['accepted', 'accuracy', 'at', 'date', 'deviceId', 'distanceMeters', 'id', 'kind', 'name', 'selfieUrl', 'staffId', 'verdict'],
    );
    // Review round 1, Elevated 6: both timestamp fields must serialize the
    // same way. A mixed Date/string row shape survives res.json() (Express
    // stringifies a bare Date the same way) but is exactly the kind of
    // inconsistency Task 13 would otherwise have to special-case around.
    assert.equal(typeof res.body.marks[0].date, 'string');
    assert.equal(typeof res.body.marks[0].at, 'string');
  });
});

describe('listMarks — one person over a range', () => {
  test('returns that person\'s marks in the window, newest first', async () => {
    const s = await addPerson('Asha');
    await markOn(s._id, '2026-09-10');
    await markOn(s._id, '2026-09-18');
    const res = mockRes();
    await ctrl.listMarks(ownerReq({ staffId: String(s._id), from: '2026-09-01', to: '2026-09-30' }), res, next);
    assert.equal(res.body.marks.length, 2);
    assert.equal(res.body.marks[0].date.slice(0, 10), '2026-09-18');
  });

  // Review round 1, Important 1: mirrors the day-filter scoping test above
  // for the range path. A same-person mark OUTSIDE the window leaks in if the
  // date-range predicate is dropped; a different-person mark INSIDE the
  // window leaks in if the staffId predicate is dropped.
  test('scopes a person\'s range to this person and this window only', async () => {
    const asha = await addPerson('Asha');
    await markOn(asha._id, '2026-09-18');

    await markOn(asha._id, '2026-01-01');

    const other = await addPerson('Other');
    await markOn(other._id, '2026-09-10');

    const res = mockRes();
    await ctrl.listMarks(ownerReq({ staffId: String(asha._id), from: '2026-09-01', to: '2026-09-30' }), res, next);
    assert.equal(res.body.marks.length, 1);
    assert.equal(res.body.marks[0].name, 'Asha');
    assert.equal(res.body.marks[0].date.slice(0, 10), '2026-09-18');
  });

  // Review round 1, Important 1: the restaurantId predicate on the range
  // path specifically — an owner from THIS restaurant passing another
  // outlet's real staffId must see nothing, not that other outlet's marks.
  test('cannot see another outlet\'s marks by guessing their staffId', async () => {
    const otherRid = await makeOtherRestaurant();
    const theirStaff = await addPerson('TheirPerson', otherRid);
    await markOn(theirStaff._id, '2026-09-18', { restaurantId: otherRid, deviceId: 'tab-x' });

    const res = mockRes();
    await ctrl.listMarks(
      ownerReq({ staffId: String(theirStaff._id), from: '2026-09-01', to: '2026-09-30' }),
      res, next,
    );
    assert.equal(res.body.marks.length, 0);
  });

  // Review round 1, Important 2: the cap must agree with monthGrid's own
  // inclusive-span arithmetic (Math.round((to - from) / 86400000) + 1), not
  // a plain day-diff. 2026-01-01 -> 2026-04-02 is a 92-day inclusive span
  // (Jan 31 + Feb 28 + Mar 31 + 2 = day 92 of the year; day 1 is Jan 1, so
  // the inclusive span is 92 - 1 + 1 = 92) — the last value the cap must
  // still accept, matching what monthGrid itself would accept.
  test('accepts a range of exactly 92 days, the cap\'s own boundary', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.listMarks(ownerReq({ staffId: String(s._id), from: '2026-01-01', to: '2026-04-02' }), res, next);
    assert.notEqual(res.statusCode, 400);
    assert.ok(Array.isArray(res.body.marks));
  });

  // One day past the boundary above (2026-04-03, a 93-day inclusive span) —
  // refused, same as monthGrid would refuse it. A test using a range far
  // outside the cap (say two years) would pass under a cap of any size; only
  // a boundary pair proves the cap is 92, not merely "some cap exists".
  test('refuses a range one day past the 92-day cap, like monthGrid', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.listMarks(ownerReq({ staffId: String(s._id), from: '2026-01-01', to: '2026-04-03' }), res, next);
    assert.equal(res.statusCode, 400);
  });

  // Review round 1, Elevated 4: the three other 400 branches on the range
  // path had no direct coverage.
  test('refuses a malformed staffId', async () => {
    const res = mockRes();
    await ctrl.listMarks(ownerReq({ staffId: 'not-an-id', from: '2026-09-01', to: '2026-09-30' }), res, next);
    assert.equal(res.statusCode, 400);
  });

  // Review round 2, Open 1: the malformed value must not land somewhere a
  // DIFFERENT guard masks. A malformed `from` (f=null) with a real `to`
  // makes `t - f` explode to a multi-decade span, which the CAP check (:58)
  // catches first — 400 either way, so deleting the YMD guard (:53) left
  // this test green for the wrong reason. A malformed `to` alone doesn't fix
  // it either: `t` becomes null/0, and `if (t < f)` (:54) compares 0 against
  // any real 2026-ish `from`, which is always positive, so THAT guard masks
  // it instead. `from: '1970-01-01'` (timestamp exactly 0, a legitimately
  // formatted date) sidesteps both: `t(=0) < f(=0)` is false, and the
  // resulting span is small, so with the YMD guard gone the request falls
  // through to a real (empty) 200 rather than any other 400.
  test('refuses a malformed to, on an otherwise-innocuous range', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.listMarks(ownerReq({ staffId: String(s._id), from: '1970-01-01', to: '01-09-2026' }), res, next);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.error, 'from and to must be YYYY-MM-DD');
  });

  test('refuses a range where to precedes from', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.listMarks(ownerReq({ staffId: String(s._id), from: '2026-09-30', to: '2026-09-01' }), res, next);
    assert.equal(res.statusCode, 400);
  });

  test('400 when neither a date nor a staff range is given', async () => {
    const res = mockRes();
    await ctrl.listMarks(ownerReq({}), res, next);
    assert.equal(res.statusCode, 400);
  });

  test('cannot read another outlet\'s marks', async () => {
    const res = mockRes();
    const req = ownerReq({ date: '2026-09-18' });
    req.user.restaurantId = new mongoose.Types.ObjectId().toString();
    await ctrl.listMarks(req, res, next);
    assert.equal(res.statusCode, 403);
  });
});
