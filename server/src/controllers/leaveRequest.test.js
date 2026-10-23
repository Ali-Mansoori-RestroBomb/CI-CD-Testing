import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('staff app: leave requests', () => {
  let mongoServer, app, supertest, hashPassword;
  let Restaurant, Staff, StaffEmployment, AttendanceMark, DailyAttendance, Session, LeaveRequest;
  let core, businessDateIST, rid;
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
    LeaveRequest = (await import('../models/LeaveRequest.js')).default;
    ({ hashPassword } = await import('../services/auth.service.js'));
    ({ businessDateIST } = await import('../services/drawerClose.service.js'));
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

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Staff.deleteMany({}), StaffEmployment.deleteMany({}),
      AttendanceMark.deleteMany({}), DailyAttendance.deleteMany({}), Session.deleteMany({}), LeaveRequest.deleteMany({})]);
    rid = String((await Restaurant.create({
      name: 'Cafe', owner: { name: 'O', email: `o${Date.now()}${Math.random()}@x.com`, phone: '9', passwordHash: 'x' },
      plan: { tier: 'growth', isActive: true },
      flags: { staffApp: true, hrms: true },
      location: { type: 'Point', coordinates: [77.5946, 12.9716] },
      settings: { hrSelfMarking: { enabled: true, fenceMeters: 10 } },
    }))._id);
  });

  const addPerson = async (name, { role = 'kitchen', emp = {} } = {}) => {
    const s = await Staff.create({
      restaurantId: rid, name, email: `${name}@x.com`, role, passwordHash: await hashPassword(PW),
    });
    await StaffEmployment.create({
      restaurantId: rid, staffId: s._id, wageBasis: 'monthly', wageAmount: 15000,
      dutyStart: '09:00', dutyEnd: '17:00', weeklyOff: [],
      selfConsent: { acceptedAt: new Date(), acceptedVersion: core.CONSENT_VERSION },
      appConsent: { acceptedAt: new Date(), acceptedVersion: core.APP_CONSENT_VERSION },
      ...emp,
    });
    return s;
  };
  const tokenOf = (res) => decodeURIComponent(res.headers['set-cookie'].find((c) => c.startsWith('rb_auth=')).split(';')[0].slice('rb_auth='.length));
  const loginAs = async (name) => tokenOf(await supertest(app).post('/login').send({ email: `${name}@x.com`, password: PW, client: 'staff_app' }));
  const url = (p) => `/api/v1/restaurants/${rid}/staff-app/${p}`;
  const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00.000Z`) + n * 86400000).toISOString().slice(0, 10);
  const today = () => businessDateIST(new Date());
  const post = async (name, p, body = {}) => supertest(app).post(url(p)).set('Authorization', `Bearer ${await loginAs(name)}`).send(body);
  const get = async (name, p) => supertest(app).get(url(p)).set('Authorization', `Bearer ${await loginAs(name)}`);
  const dateOf = (ymd) => new Date(`${ymd}T00:00:00.000Z`);
  const apply = (name, over = {}) => post(name, 'me/leave', { fromYmd: today(), toYmd: today(), leaveType: 'casual', reason: 'family', ...over });

  describe('applying', () => {
    test('creates a pending request for the caller only', async () => {
      const a = await addPerson('asha');
      const b = await addPerson('bela');
      const res = await apply('asha', { fromYmd: addDays(today(), 2), toYmd: addDays(today(), 3), staffId: String(b._id) });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.equal(res.body.status, 'pending');
      const row = await LeaveRequest.findOne({}).lean();
      assert.equal(String(row.staffId), String(a._id));
    });

    test('rejects impossible calendar dates, reversed ranges, long spans and old starts', async () => {
      await addPerson('asha');
      assert.equal((await apply('asha', { fromYmd: '2026-02-30', toYmd: '2026-02-30' })).status, 400);
      assert.equal((await apply('asha', { fromYmd: addDays(today(), 3), toYmd: addDays(today(), 2) })).status, 400);
      assert.equal((await apply('asha', { fromYmd: today(), toYmd: addDays(today(), 31) })).status, 400);
      assert.equal((await apply('asha', { fromYmd: addDays(today(), -8), toYmd: today() })).status, 400);
      assert.equal((await apply('asha', { leaveType: 'holiday' })).status, 400);
      assert.equal(await LeaveRequest.countDocuments({}), 0);
      // boundaries are allowed: 31 days inclusive, and exactly 7 days back
      assert.equal((await apply('asha', { fromYmd: today(), toYmd: addDays(today(), 30) })).status, 201);
      await LeaveRequest.deleteMany({});
      assert.equal((await apply('asha', { fromYmd: addDays(today(), -7), toYmd: addDays(today(), -7) })).status, 201);
    });

    test('overlap with my pending or approved request is a 409; cancelled/rejected do not block', async () => {
      await addPerson('asha');
      const first = await apply('asha', { fromYmd: addDays(today(), 2), toYmd: addDays(today(), 4) });
      const clash = await apply('asha', { fromYmd: addDays(today(), 4), toYmd: addDays(today(), 6) });
      assert.equal(clash.status, 409);
      assert.equal(clash.body.error, 'You already asked for leave on these dates');
      await LeaveRequest.updateOne({ _id: first.body._id }, { $set: { status: 'approved' } });
      assert.equal((await apply('asha', { fromYmd: addDays(today(), 3), toYmd: addDays(today(), 3) })).status, 409);
      await LeaveRequest.updateOne({ _id: first.body._id }, { $set: { status: 'cancelled' } });
      assert.equal((await apply('asha', { fromYmd: addDays(today(), 3), toYmd: addDays(today(), 3) })).status, 201);
    });

    test('list is mine only; cancel works on pending only and only for the owner', async () => {
      await addPerson('asha');
      await addPerson('bela');
      const mine = await apply('asha', { fromYmd: addDays(today(), 2), toYmd: addDays(today(), 2) });
      await apply('bela', { fromYmd: addDays(today(), 2), toYmd: addDays(today(), 2) });
      const list = await get('asha', 'me/leave');
      assert.equal(list.body.length, 1);
      assert.equal(list.body[0]._id, mine.body._id);
      assert.equal((await post('bela', `me/leave/${mine.body._id}/cancel`)).status, 404);
      const ok = await post('asha', `me/leave/${mine.body._id}/cancel`);
      assert.equal(ok.status, 200);
      assert.equal(ok.body.status, 'cancelled');
      assert.equal((await post('asha', `me/leave/${mine.body._id}/cancel`)).status, 409);
    });
  });

  describe('deciding', () => {
    test('team routes need a manager or supervisor', async () => {
      await addPerson('asha');
      assert.equal((await get('asha', 'team/leave?status=pending')).status, 403);
    });

    test('team list shows pending requests with names', async () => {
      await addPerson('mona', { role: 'manager' });
      await addPerson('asha');
      await apply('asha', { fromYmd: addDays(today(), 2), toYmd: addDays(today(), 2) });
      const res = await get('mona', 'team/leave?status=pending');
      assert.equal(res.status, 200);
      assert.equal(res.body.length, 1);
      assert.equal(res.body[0].name, 'asha');
    });

    test('a manager cannot decide their own request', async () => {
      await addPerson('mona', { role: 'manager' });
      const mine = await apply('mona', { fromYmd: addDays(today(), 2), toYmd: addDays(today(), 2) });
      const a = await post('mona', `team/leave/${mine.body._id}/approve`, { leavePaid: true });
      assert.equal(a.status, 403);
      assert.equal(a.body.error, 'Someone else has to decide your own request');
      assert.equal((await post('mona', `team/leave/${mine.body._id}/reject`, { note: 'no' })).status, 403);
      assert.equal((await LeaveRequest.findById(mine.body._id)).status, 'pending');
    });

    test('approve needs a boolean leavePaid', async () => {
      await addPerson('mona', { role: 'manager' });
      await addPerson('asha');
      const r = await apply('asha', { fromYmd: addDays(today(), 2), toYmd: addDays(today(), 2) });
      assert.equal((await post('mona', `team/leave/${r.body._id}/approve`, {})).status, 400);
    });

    test('reject records the note and decider; a decided request cannot be decided again', async () => {
      const m = await addPerson('mona', { role: 'manager' });
      await addPerson('asha');
      const r = await apply('asha', { fromYmd: addDays(today(), 2), toYmd: addDays(today(), 2) });
      const rej = await post('mona', `team/leave/${r.body._id}/reject`, { note: 'busy week' });
      assert.equal(rej.status, 200);
      assert.equal(rej.body.status, 'rejected');
      assert.equal(rej.body.decisionNote, 'busy week');
      assert.equal(String(rej.body.decidedBy), String(m._id));
      assert.equal((await post('mona', `team/leave/${r.body._id}/approve`, { leavePaid: true })).status, 409);
    });

    test('a locked date in range is a 409 listing dates; request stays pending and nothing changes', async () => {
      await addPerson('mona', { role: 'manager' });
      const a = await addPerson('asha');
      const d1 = today();
      const d2 = addDays(today(), 1);
      const open = await DailyAttendance.create({
        restaurantId: rid, date: dateOf(d1),
        entries: [{ staffId: a._id, status: 'present', inTime: '09:00' }],
      });
      await DailyAttendance.create({
        restaurantId: rid, date: dateOf(d2), status: 'locked',
        entries: [{ staffId: a._id, status: 'present', inTime: '09:00' }],
      });
      const r = await apply('asha', { fromYmd: d1, toYmd: d2 });
      const res = await post('mona', `team/leave/${r.body._id}/approve`, { leavePaid: true });
      assert.equal(res.status, 409);
      assert.deepEqual(res.body.lockedYmds, [d2]);
      assert.equal(res.body.error, `Some dates are already closed: ${d2}. Ask the owner to reopen them.`);
      assert.equal((await LeaveRequest.findById(r.body._id)).status, 'pending');
      const after = await DailyAttendance.findById(open._id).lean();
      assert.equal(after.entries[0].status, 'present');
      assert.equal(after.editHistory.length, 0);
    });

    test('approval turns an existing draft entry to leave and records who did it', async () => {
      const m = await addPerson('mona', { role: 'manager' });
      const a = await addPerson('asha');
      const d = today();
      await DailyAttendance.create({
        restaurantId: rid, date: dateOf(d), entries: [{ staffId: a._id, status: 'present', inTime: '09:00' }],
      });
      const r = await apply('asha', { fromYmd: d, toYmd: d, leaveType: 'sick' });
      const res = await post('mona', `team/leave/${r.body._id}/approve`, { leavePaid: false });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.status, 'approved');
      assert.equal(res.body.leavePaid, false);
      const day = await DailyAttendance.findOne({}).lean();
      const e = day.entries[0];
      assert.equal(e.status, 'leave');
      assert.equal(e.leaveType, 'sick');
      assert.equal(e.leavePaid, false);
      assert.equal(e.inTime, null);
      assert.equal(String(day.editHistory.at(-1).by), String(m._id));
      assert.equal(day.editHistory.at(-1).action, 'leave_approved');
    });

    test('a day with an accepted mark is skipped and reported', async () => {
      await addPerson('mona', { role: 'manager' });
      const a = await addPerson('asha');
      const d1 = today();
      const d2 = addDays(today(), 1);
      for (const d of [d1, d2]) {
        await DailyAttendance.create({ restaurantId: rid, date: dateOf(d), entries: [{ staffId: a._id, status: 'present', inTime: '09:00' }] });
      }
      await AttendanceMark.collection.insertOne({
        restaurantId: new mongoose.Types.ObjectId(rid), staffId: a._id, kind: 'in', accepted: true, date: dateOf(d1),
      });
      const r = await apply('asha', { fromYmd: d1, toYmd: d2 });
      const res = await post('mona', `team/leave/${r.body._id}/approve`, { leavePaid: true });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.deepEqual(res.body.skippedYmds, [d1]);
      const one = await DailyAttendance.findOne({ date: dateOf(d1) }).lean();
      const two = await DailyAttendance.findOne({ date: dateOf(d2) }).lean();
      assert.equal(one.entries[0].status, 'present');
      assert.equal(two.entries[0].status, 'leave');
    });

    test('a future date with no register becomes leave when the register is created', async () => {
      await addPerson('mona', { role: 'manager' });
      const a = await addPerson('asha');
      const d = addDays(today(), 5);
      const r = await apply('asha', { fromYmd: d, toYmd: d, leaveType: 'earned' });
      const res = await post('mona', `team/leave/${r.body._id}/approve`, { leavePaid: true });
      assert.equal(res.status, 200);
      assert.equal(await DailyAttendance.countDocuments({}), 0, 'approval does not fabricate a register');
      const { createRegister, liveEmployments } = await import('../services/attendancePrefill.service.js');
      const { live } = await liveEmployments(rid);
      const doc = await createRegister(rid, dateOf(d), live);
      const e = doc.entries.find((x) => String(x.staffId) === String(a._id));
      assert.equal(e.status, 'leave');
      assert.equal(e.leaveType, 'earned');
      assert.equal(e.leavePaid, true);
      assert.equal(e.inTime, null);
    });

    test('after approval a mark-in for that day is refused', async () => {
      await addPerson('mona', { role: 'manager' });
      await addPerson('asha');
      const r = await apply('asha');
      assert.equal((await post('mona', `team/leave/${r.body._id}/approve`, { leavePaid: true })).status, 200);
      let m = supertest(app).post(url('mark')).set('Authorization', `Bearer ${await loginAs('asha')}`);
      for (const [k, v] of Object.entries({ kind: 'in', ...AT, consentVersion: core.APP_CONSENT_VERSION })) m = m.field(k, String(v));
      m = m.attach('selfie', JPEG, { filename: 's.jpg', contentType: 'image/jpeg' });
      const res = await m;
      assert.equal(res.status, 400);
      assert.equal(res.body.error, 'You are on leave today');
    });
  });

  describe('week-offs and mid-approval locks', () => {
    const dowOf = (ymd) => new Date(`${ymd}T00:00:00.000Z`).getUTCDay();

    test('prefill keeps a weekly off inside an approved range as week_off', async () => {
      const { buildPrefillEntries } = await import('../services/attendancePrefill.service.js');
      const sid = new mongoose.Types.ObjectId();
      const d = '2026-11-03';
      const emp = [{ staffId: sid, dutyStart: '09:00', weeklyOff: [dowOf(d)] }];
      const out = buildPrefillEntries(emp, dateOf(d), [{ staffId: sid, fromYmd: '2026-11-01', toYmd: '2026-11-05', leaveType: 'casual', leavePaid: true }]);
      assert.equal(out[0].status, 'week_off');
    });

    test('approving over a draft week_off leaves it unchanged and does not report it skipped', async () => {
      await addPerson('mona', { role: 'manager' });
      const a = await addPerson('asha', { emp: { weeklyOff: [dowOf(today())] } });
      const d1 = today();
      const d2 = addDays(today(), 1);
      for (const [d, st] of [[d1, 'week_off'], [d2, 'present']]) {
        await DailyAttendance.create({ restaurantId: rid, date: dateOf(d), entries: [{ staffId: a._id, status: st }] });
      }
      const r = await apply('asha', { fromYmd: d1, toYmd: d2 });
      const res = await post('mona', `team/leave/${r.body._id}/approve`, { leavePaid: true });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.deepEqual(res.body.skippedYmds, []);
      assert.deepEqual(res.body.lockedSkippedYmds, []);
      const one = await DailyAttendance.findOne({ date: dateOf(d1) }).lean();
      assert.equal(one.entries[0].status, 'week_off');
      assert.equal(one.editHistory.length, 0);
      assert.equal((await DailyAttendance.findOne({ date: dateOf(d2) }).lean()).entries[0].status, 'leave');
    });

    test('a day that locks between the pre-check and the write is reported as lockedSkippedYmds', async () => {
      const m = await addPerson('mona', { role: 'manager' });
      const a = await addPerson('asha');
      const d = addDays(today(), 1);
      await DailyAttendance.create({ restaurantId: rid, date: dateOf(d), status: 'locked', entries: [{ staffId: a._id, status: 'present' }] });
      const r = await LeaveRequest.create({ restaurantId: rid, staffId: a._id, fromYmd: d, toYmd: d, leaveType: 'casual' });
      // Make the pre-check see the day as open: the lock "arrives" afterwards.
      const orig = DailyAttendance.find;
      DailyAttendance.find = (...args) => {
        const q = orig.apply(DailyAttendance, args);
        return { select: () => ({ lean: async () => (await q.select('date status').lean()).map((x) => ({ ...x, status: 'draft' })) }) };
      };
      let out;
      try {
        const svc = await import('../services/leaveRequest.service.js');
        out = await svc.approveLeave(String(r._id), { id: String(m._id), name: 'mona' }, { restaurantId: rid, leavePaid: true });
      } finally { DailyAttendance.find = orig; }
      assert.deepEqual(out.lockedSkippedYmds, [d]);
      assert.deepEqual(out.skippedYmds, []);
      assert.equal((await DailyAttendance.findOne({}).lean()).entries[0].status, 'present');
    });
  });

  describe('only a manager decides', () => {
    test('a supervisor gets 403 on approve and reject but can read the queue', async () => {
      await addPerson('sam', { role: 'supervisor' });
      await addPerson('asha');
      const r = await apply('asha', { fromYmd: addDays(today(), 2), toYmd: addDays(today(), 2) });
      const a = await post('sam', `team/leave/${r.body._id}/approve`, { leavePaid: true });
      assert.equal(a.status, 403);
      assert.equal(a.body.error, 'Only a manager can decide requests');
      assert.equal((await post('sam', `team/leave/${r.body._id}/reject`, { note: 'x' })).status, 403);
      assert.equal((await get('sam', 'team/leave?status=pending')).status, 200);
      assert.equal((await LeaveRequest.findById(r.body._id)).status, 'pending');
    });
  });

  test('buildPrefillEntries marks leave from an approved list', async () => {
    const { buildPrefillEntries } = await import('../services/attendancePrefill.service.js');
    const sid = new mongoose.Types.ObjectId();
    const date = dateOf('2026-11-03');
    const emp = [{ staffId: sid, dutyStart: '09:00', weeklyOff: [] }];
    assert.equal(buildPrefillEntries(emp, date)[0].status, 'present');
    const out = buildPrefillEntries(emp, date, [{ staffId: sid, fromYmd: '2026-11-01', toYmd: '2026-11-03', leaveType: 'casual', leavePaid: false }]);
    assert.equal(out[0].status, 'leave');
    assert.equal(out[0].leavePaid, false);
    assert.equal(out[0].inTime, null);
    const miss = buildPrefillEntries(emp, date, [{ staffId: sid, fromYmd: '2026-11-04', toYmd: '2026-11-05', leaveType: 'casual', leavePaid: true }]);
    assert.equal(miss[0].status, 'present');
  });
});
