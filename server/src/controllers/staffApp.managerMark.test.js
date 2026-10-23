import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('staff app: manager marks a team member', () => {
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

  const addPerson = async (name, { role = 'kitchen', consent = true, restaurantId = rid } = {}) => {
    const s = await Staff.create({
      restaurantId, name, email: `${name}@x.com`, role, passwordHash: await hashPassword(PW),
    });
    await StaffEmployment.create({
      restaurantId, staffId: s._id, wageBasis: 'monthly', wageAmount: 15000,
      dutyStart: '09:00', dutyEnd: '17:00',
      ...(consent ? { selfConsent: { acceptedAt: new Date(), acceptedVersion: core.CONSENT_VERSION } } : {}),
    });
    return s;
  };
  const tokenOf = (res) => decodeURIComponent(res.headers['set-cookie'].find((c) => c.startsWith('rb_auth=')).split(';')[0].slice('rb_auth='.length));
  const loginAs = async (name) => tokenOf(await supertest(app).post('/login').send({ email: `${name}@x.com`, password: PW, client: 'staff_app' }));
  const markFor = (token, staffId, fields = {}, { file = true } = {}) => {
    let r = supertest(app).post(`/api/v1/restaurants/${rid}/staff-app/team/${staffId}/mark`).set('Authorization', `Bearer ${token}`);
    const f = { kind: 'in', ...AT, reason: 'Phone is dead', ...fields };
    for (const [k, v] of Object.entries(f)) if (v !== undefined) r = r.field(k, String(v));
    if (file) r = r.attach('selfie', JPEG, { filename: 's.jpg', contentType: 'image/jpeg' });
    return r;
  };

  test('a subject who accepted only the phone notice can be marked by a manager', async () => {
    const m = await addPerson('mgr', { role: 'manager' });
    const b = await addPerson('bela', { consent: false });
    await StaffEmployment.updateOne({ staffId: b._id }, { $set: { appConsent: { acceptedAt: new Date(), acceptedVersion: core.APP_CONSENT_VERSION } } });
    const res = await markFor(await loginAs('mgr'), String(b._id));
    assert.equal(res.status, 200);
    assert.equal(res.body.accepted, true);
  });

  test('a kitchen role is refused', async () => {
    const k = await addPerson('kiran');
    const b = await addPerson('bela');
    const res = await markFor(await loginAs('kiran'), b._id);
    assert.equal(res.status, 403);
    assert.equal(await AttendanceMark.countDocuments({}), 0);
    void k;
  });

  test('a missing or short reason is refused with the copy', async () => {
    await addPerson('mona', { role: 'manager' });
    const b = await addPerson('bela');
    const t = await loginAs('mona');
    for (const reason of [undefined, '  ab ', '']) {
      const res = await markFor(t, b._id, { reason });
      assert.equal(res.status, 400);
      assert.equal(res.body.error, 'Give a reason (at least 3 characters)');
    }
    const long = await markFor(t, b._id, { reason: 'x'.repeat(201) });
    assert.equal(long.status, 400);
    assert.equal(await AttendanceMark.countDocuments({}), 0);
  });

  test('staff of another outlet is unknown', async () => {
    await addPerson('mona', { role: 'manager' });
    const other = String((await mkRestaurant())._id);
    const x = await addPerson('xavi', { restaurantId: other });
    const res = await markFor(await loginAs('mona'), x._id);
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'Unknown staff member');
  });

  test('a malformed staffId is unknown, not a 500', async () => {
    await addPerson('mona', { role: 'manager' });
    const res = await markFor(await loginAs('mona'), 'not-an-id');
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'Unknown staff member');
  });

  test('a manager cannot mark themselves', async () => {
    const m = await addPerson('mona', { role: 'manager' });
    const res = await markFor(await loginAs('mona'), m._id);
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'Mark yourself from Home');
    assert.equal(await AttendanceMark.countDocuments({}), 0);
  });

  test('self-marking switched off is refused', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.hrSelfMarking.enabled': false } });
    await addPerson('mona', { role: 'manager' });
    const b = await addPerson('bela');
    const res = await markFor(await loginAs('mona'), b._id);
    assert.equal(res.status, 403);
  });

  test("the manager's mock location is refused", async () => {
    await addPerson('mona', { role: 'manager' });
    const b = await addPerson('bela');
    const res = await markFor(await loginAs('mona'), b._id, { isMock: 'true' });
    assert.equal(res.body.accepted, false);
    assert.equal(res.body.verdict, 'mock_location');
    assert.equal(await DailyAttendance.countDocuments({}), 0);
  });

  test('a subject who never accepted the notice is named in the refusal', async () => {
    await addPerson('mona', { role: 'manager' });
    const b = await addPerson('bela', { consent: false });
    const res = await markFor(await loginAs('mona'), b._id);
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'bela has not accepted the attendance photo notice yet');
  });

  test('accepted: mark row carries manager + reason, register note names both, timing returned', async () => {
    const m = await addPerson('mona', { role: 'supervisor' });
    const b = await addPerson('bela');
    const res = await markFor(await loginAs('mona'), b._id, { reason: '  Phone is dead  ' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.accepted, true);
    assert.equal(res.body.name, 'bela');
    assert.ok(res.body.timing);
    const row = await AttendanceMark.findOne({}).lean();
    assert.equal(String(row.staffId), String(b._id));
    assert.equal(row.source, 'manager');
    assert.equal(String(row.markedBy), String(m._id));
    assert.equal(row.reason, 'Phone is dead');
    assert.match(row.deviceId, /^app:/);
    const day = await DailyAttendance.findOne({}).lean();
    const entry = day.entries.find((e) => String(e.staffId) === String(b._id));
    assert.equal(entry.status, 'present');
    assert.equal(day.editHistory.at(-1).byName, 'mona for bela: Phone is dead');
  });

  test('a subject on approved leave is refused by name', async () => {
    await addPerson('mona', { role: 'manager' });
    const b = await addPerson('bela');
    const LeaveRequest = (await import('../models/LeaveRequest.js')).default;
    const { businessDateIST } = await import('../services/drawerClose.service.js');
    const ymd = businessDateIST(new Date());
    await LeaveRequest.collection.insertOne({
      restaurantId: new mongoose.Types.ObjectId(rid), staffId: b._id, status: 'approved', fromYmd: ymd, toYmd: ymd,
    });
    const res = await markFor(await loginAs('mona'), b._id);
    assert.equal(res.status, 400);
    assert.equal(res.body.error, 'bela is on leave today');
  });
});
