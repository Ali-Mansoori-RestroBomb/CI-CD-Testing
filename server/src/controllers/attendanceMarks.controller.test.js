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

const addPerson = async (name) => Staff.create({
  restaurantId: rid, name, phone: String(Math.floor(1e9 + Math.random() * 8e9)),
  passwordHash: 'x', role: 'kitchen',
});

let ctrl;
before(async () => { ctrl = await import('./attendanceMarks.controller.js'); });

const ownerReq = (query) => ({
  params: { restaurantId: rid }, query,
  user: { id: rid, role: 'owner', restaurantId: rid },
});

const markOn = (staffId, ymd, over = {}) => AttendanceMark.create({
  restaurantId: rid, staffId, date: new Date(`${ymd}T00:00:00.000Z`),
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

  // Boundary, not a range picked "far outside" the cap — a range far from the
  // cap would pass under a cap of any size. 2026-01-01 -> 2026-04-03 is a
  // 92-day gap under the controller's own (t - f) / 86_400_000 arithmetic
  // (Jan 31 + Feb 28 + Mar 31 + 3 = day 93 of the year, day 1 is Jan 1, so the
  // difference is exactly 92) — the last value the cap must still accept.
  test('accepts a range of exactly 92 days, the cap\'s own boundary', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.listMarks(ownerReq({ staffId: String(s._id), from: '2026-01-01', to: '2026-04-03' }), res, next);
    assert.notEqual(res.statusCode, 400);
    assert.ok(Array.isArray(res.body.marks));
  });

  // One day past the boundary above (2026-04-04, a 93-day gap) — refused. A
  // test using a range far outside the cap (say two years) would pass under a
  // cap of any size; only a boundary pair proves the cap is 92, not merely
  // "some cap exists".
  test('refuses a range one day past the 92-day cap, like monthGrid', async () => {
    const s = await addPerson('Asha');
    const res = mockRes();
    await ctrl.listMarks(ownerReq({ staffId: String(s._id), from: '2026-01-01', to: '2026-04-04' }), res, next);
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
