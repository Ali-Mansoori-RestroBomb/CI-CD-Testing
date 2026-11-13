import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('staff app: self mark + self consent', () => {
  let mongoServer, app, supertest, hashPassword;
  let Restaurant, Staff, StaffEmployment, AttendanceMark, DailyAttendance, Session;
  let core, rid;
  const PW = 'staff-pass-123';
  const JPEG = Buffer.from('jpegbytes');
  const AT = { lat: '12.9716', lng: '77.5946', accuracy: '8' };

  before(async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Staff = (await import('../models/Staff.js')).default;
    StaffEmployment = (await import('../models/StaffEmployment.js')).default;
    AttendanceMark = (await import('../models/AttendanceMark.js')).default;
    DailyAttendance = (await import('../models/DailyAttendance.js')).default;
    Session = (await import('../models/Session.js')).default;
    ({ hashPassword } = await import('../services/auth.service.js'));
    core = await import('../services/attendanceMarkCore.service.js');
    core.__setUploader(async ({ key }) => `https://cdn.test/${key}`);
    const auth = await import('./auth.controller.js');
    const staffAppRoutes = (await import('../routes/staffApp.routes.js')).default;
    supertest = (await import('supertest')).default;
    app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.post('/login', auth.login);
    app.use('/api/v1/restaurants', staffAppRoutes);
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  const mkRestaurant = (over = {}) => Restaurant.create({
    name: 'Cafe', owner: { name: 'O', email: `o${Date.now()}${Math.random()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
    flags: { staffApp: true, hrms: true },
    location: { type: 'Point', coordinates: [77.5946, 12.9716] },
    settings: { hrSelfMarking: { enabled: true, fenceMeters: 10 } },
    ...over,
  });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Staff.deleteMany({}), StaffEmployment.deleteMany({}),
      AttendanceMark.deleteMany({}), DailyAttendance.deleteMany({}), Session.deleteMany({})]);
    rid = String((await mkRestaurant())._id);
  });

  const addPerson = async (name, { consent = true, emp = {} } = {}) => {
    const s = await Staff.create({
      restaurantId: rid, name, email: `${name}@x.com`, role: 'kitchen',
      passwordHash: await hashPassword(PW),
    });
    await StaffEmployment.create({
      restaurantId: rid, staffId: s._id, wageBasis: 'monthly', wageAmount: 15000,
      dutyStart: '09:00', dutyEnd: '17:00',
      ...(consent ? { appConsent: { acceptedAt: new Date(), acceptedVersion: core.APP_CONSENT_VERSION } } : {}),
      ...emp,
    });
    return s;
  };
  const tokenOf = (res) => decodeURIComponent(res.headers['set-cookie'].find((c) => c.startsWith('rb_auth=')).split(';')[0].slice('rb_auth='.length));
  const loginAs = async (name) => tokenOf(await supertest(app).post('/login').send({ email: `${name}@x.com`, password: PW, client: 'staff_app' }));
  const url = (p, id = rid) => `/api/v1/restaurants/${id}/staff-app/${p}`;
  const mark = (token, fields = {}, { file = true, id = rid } = {}) => {
    let r = supertest(app).post(url('mark', id)).set('Authorization', `Bearer ${token}`);
    const f = { kind: 'in', ...AT, consentVersion: core.APP_CONSENT_VERSION, ...fields };
    for (const [k, v] of Object.entries(f)) r = r.field(k, String(v));
    if (file) r = r.attach('selfie', JPEG, { filename: 's.jpg', contentType: 'image/jpeg' });
    return r;
  };

  test('a body staffId of someone else is ignored: the mark lands on the caller', async () => {
    const a = await addPerson('asha');
    const b = await addPerson('bela');
    const res = await mark(await loginAs('asha'), { staffId: String(b._id) });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.accepted, true);
    const marks = await AttendanceMark.find({}).lean();
    assert.equal(marks.length, 1);
    assert.equal(String(marks[0].staffId), String(a._id));
    assert.equal(marks[0].source, 'app');
    assert.match(marks[0].deviceId, /^app:.{8,}/);
  });

  test('inside the fence is accepted and the register inTime is set', async () => {
    const a = await addPerson('asha');
    const res = await mark(await loginAs('asha'));
    assert.equal(res.body.verdict, 'ok');
    const day = await DailyAttendance.findOne({}).lean();
    const entry = day.entries.find((e) => String(e.staffId) === String(a._id));
    assert.equal(entry.status, 'present');
    assert.match(entry.inTime, /^\d\d:\d\d$/);
  });

  test('an accepted mark returns timing from the register and the duty hours', async () => {
    await addPerson('asha', { emp: { dutyStart: '00:00', dutyEnd: '23:59' } });
    const res = await mark(await loginAs('asha'));
    assert.equal(res.body.accepted, true);
    assert.ok(res.body.timing, 'timing present');
    assert.equal(typeof res.body.timing.lateMinutes, 'number');
    assert.equal(res.body.timing.onTimeIn, false);          // marked well after 00:00 + grace
    assert.equal(res.body.timing.earlyExitMinutes, null);   // no out-time yet
    const out = await mark(await loginAs('asha'), { kind: 'out' });
    assert.equal(out.body.accepted, true);
    assert.equal(typeof out.body.timing.earlyExitMinutes, 'number');
  });

  test('a refused mark carries no timing', async () => {
    await addPerson('asha');
    const res = await mark(await loginAs('asha'), { lat: '12.9816' });
    assert.equal(res.body.accepted, false);
    assert.equal(res.body.timing, undefined);
  });

  test('outside the fence is refused with the distance, and written as evidence', async () => {
    await addPerson('asha');
    const res = await mark(await loginAs('asha'), { lat: '12.9816' });
    assert.equal(res.status, 200);
    assert.equal(res.body.accepted, false);
    assert.equal(res.body.verdict, 'outside_fence');
    assert.ok(res.body.distanceMeters > 1000);
    assert.equal(await DailyAttendance.countDocuments({}), 0);
    assert.equal(await AttendanceMark.countDocuments({ accepted: false }), 1);
  });

  test('a mock location is refused', async () => {
    await addPerson('asha');
    const res = await mark(await loginAs('asha'), { isMock: 'true' });
    // 200, not 4xx: every refusal verdict is a normal answer the app renders (client copy depends on it).
    assert.equal(res.status, 200);
    assert.equal(res.body.accepted, false);
    assert.equal(res.body.verdict, 'mock_location');
  });

  test('no location fix is refused (the app requires one)', async () => {
    await addPerson('asha');
    const res = await mark(await loginAs('asha'), { lat: '', lng: '' });
    assert.equal(res.status, 200);
    assert.equal(res.body.accepted, false);
    assert.equal(res.body.verdict, 'no_location');
    assert.equal(await AttendanceMark.countDocuments({ accepted: false, verdict: 'no_location' }), 1);
  });

  test('stale notice version gets the app copy; no consent is refused', async () => {
    await addPerson('asha');
    const t = await loginAs('asha');
    const stale = await mark(t, { consentVersion: 'v0' });
    assert.equal(stale.status, 400);
    assert.equal(stale.body.error, 'Your app is showing an out-of-date notice — close and reopen it');
    await addPerson('bela', { consent: false });
    const none = await mark(await loginAs('bela'));
    assert.equal(none.status, 400);
    assert.match(none.body.error, /not accepted/);
  });

  test('the kiosk notice does not unlock the phone, and a mark never writes consent', async () => {
    const a = await addPerson('asha', { consent: false });
    await StaffEmployment.updateOne({ staffId: a._id }, { $set: { selfConsent: { acceptedAt: new Date(), acceptedVersion: core.CONSENT_VERSION } } });
    const t = await loginAs('asha');
    const kioskVersion = await mark(t, { consentVersion: core.CONSENT_VERSION });
    assert.equal(kioskVersion.status, 400);
    const noAppConsent = await mark(t);
    assert.equal(noAppConsent.status, 400);
    assert.match(noAppConsent.body.error, /not accepted/);
    const e = await StaffEmployment.findOne({ staffId: a._id }).lean();
    assert.ok(!e.appConsent?.acceptedVersion);
  });

  test('self-marking switched off in settings is refused with 403', async () => {
    await addPerson('asha');
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.hrSelfMarking.enabled': false } });
    const res = await mark(await loginAs('asha'));
    assert.equal(res.status, 403);
    assert.equal(await AttendanceMark.countDocuments({}), 0);
  });

  test('HR gates: hrms flag off is 404; plan without hr is refused', async () => {
    await addPerson('asha');
    const t = await loginAs('asha');
    await Restaurant.updateOne({ _id: rid }, { $set: { 'flags.hrms': false } });
    assert.equal((await mark(t)).status, 404);
    assert.equal((await supertest(app).get(url('consent')).set('Authorization', `Bearer ${t}`)).status, 404);
    await Restaurant.updateOne({ _id: rid }, { $set: { 'flags.hrms': true, 'plan.tier': 'starter' } });
    const { invalidateRestaurantPlan } = await import('../services/authCache.js').catch(() => ({}));
    if (invalidateRestaurantPlan) invalidateRestaurantPlan(rid);
    const res = await mark(t);
    assert.ok([402, 403].includes(res.status), `got ${res.status}`);
  });

  test('consent: GET reports versions; POST records for the caller only', async () => {
    const a = await addPerson('asha', { consent: false });
    const b = await addPerson('bela', { consent: false });
    const t = await loginAs('asha');
    const g0 = await supertest(app).get(url('consent')).set('Authorization', `Bearer ${t}`);
    assert.deepEqual(g0.body, { consentVersion: core.APP_CONSENT_VERSION, acceptedVersion: null });

    const bad = await supertest(app).post(url('consent')).set('Authorization', `Bearer ${t}`)
      .send({ version: 'v0', staffId: String(b._id) });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error, 'Your app is showing an out-of-date notice — close and reopen it');

    const ok = await supertest(app).post(url('consent')).set('Authorization', `Bearer ${t}`)
      .send({ version: core.APP_CONSENT_VERSION, staffId: String(b._id) });
    assert.equal(ok.status, 200);
    const ea = await StaffEmployment.findOne({ staffId: a._id }).lean();
    const eb = await StaffEmployment.findOne({ staffId: b._id }).lean();
    assert.equal(ea.appConsent.acceptedVersion, core.APP_CONSENT_VERSION);
    assert.ok(!eb.appConsent?.acceptedVersion);
    assert.ok(!ea.selfConsent?.acceptedVersion, 'the kiosk notice is never touched');
    const g1 = await supertest(app).get(url('consent')).set('Authorization', `Bearer ${t}`);
    assert.equal(g1.body.acceptedVersion, core.APP_CONSENT_VERSION);
  });

  test('rate limit: 20 per minute per session, 21st is 429; another session is unaffected', async () => {
    await addPerson('asha'); await addPerson('bela');
    const t = await loginAs('asha');
    let last;
    for (let i = 0; i < 21; i++) last = await mark(t, {}, { file: false });
    assert.equal(last.status, 429);
    const other = await mark(await loginAs('bela'), {}, { file: false });
    assert.equal(other.status, 400);
  });
});
