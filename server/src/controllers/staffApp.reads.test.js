import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('staff app: my records + team today', () => {
  let mongoServer, app, supertest, hashPassword, today;
  let Restaurant, Staff, StaffEmployment, AttendanceMark, DailyAttendance, Session, LeaveRequest, StaffAdjustment, OpsOutcome, PayRun;
  let rid;
  const PW = 'staff-pass-123';

  before(async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    const m = async (f) => (await import(`../models/${f}.js`)).default;
    [Restaurant, Staff, StaffEmployment, AttendanceMark, DailyAttendance, Session, LeaveRequest, StaffAdjustment, OpsOutcome, PayRun] =
      await Promise.all(['Restaurant', 'Staff', 'StaffEmployment', 'AttendanceMark', 'DailyAttendance', 'Session',
        'LeaveRequest', 'StaffAdjustment', 'OpsOutcome', 'PayRun'].map(m));
    ({ hashPassword } = await import('../services/auth.service.js'));
    ({ businessDateIST: today } = await import('../services/drawerClose.service.js'));
    const auth = await import('./auth.controller.js');
    const routes = (await import('../routes/staffApp.routes.js')).default;
    supertest = (await import('supertest')).default;
    app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.post('/login', auth.login);
    app.use('/api/v1/restaurants', routes);
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  const mkRestaurant = (flags = {}) => Restaurant.create({
    name: 'Cafe', owner: { name: 'O', email: `o${Date.now()}${Math.random()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
    flags: { staffApp: true, hrms: true, ...flags },
  });

  beforeEach(async () => {
    await Promise.all([Restaurant, Staff, StaffEmployment, AttendanceMark, DailyAttendance, Session, LeaveRequest,
      StaffAdjustment, OpsOutcome, PayRun].map((M) => M.deleteMany({})));
    rid = String((await mkRestaurant({ ops: true }))._id);
  });

  const addPerson = async (name, { role = 'kitchen', emp = {} } = {}) => {
    const s = await Staff.create({ restaurantId: rid, name, email: `${name}@x.com`, role, passwordHash: await hashPassword(PW) });
    await StaffEmployment.create({
      restaurantId: rid, staffId: s._id, wageBasis: 'monthly', wageAmount: 15000, dutyStart: '09:00', dutyEnd: '17:00', ...emp,
    });
    return s;
  };
  const loginAs = async (name) => {
    const res = await supertest(app).post('/login').send({ email: `${name}@x.com`, password: PW, client: 'staff_app' });
    return decodeURIComponent(res.headers['set-cookie'].find((c) => c.startsWith('rb_auth=')).split(';')[0].slice('rb_auth='.length));
  };
  const get = (token, p, id = rid) => supertest(app).get(`/api/v1/restaurants/${id}/staff-app/${p}`).set('Authorization', `Bearer ${token}`);
  const markAt = (s, kind, extra = {}) => AttendanceMark.create({
    restaurantId: rid, staffId: s._id, date: new Date(`${today(new Date())}T00:00:00.000Z`), kind, accepted: true, verdict: 'ok', source: 'app', ...extra,
  });

  test('?staffId=<other> is ignored on every /me route', async () => {
    const a = await addPerson('asha'); const b = await addPerson('bala');
    await StaffAdjustment.create({ restaurantId: rid, staffId: b._id, kind: 'advance', amount: 500, paymentMode: 'cash', approval: { status: 'approved' } });
    await OpsOutcome.create({ restaurantId: rid, staffId: b._id, ymd: today(new Date()), itemKey: 'k', source: 'task', outcome: 'missed' });
    const tok = await loginAs('asha');
    for (const p of ['today', 'attendance', 'money', 'payslips', 'ops-score']) {
      const r = await get(tok, `me/${p}?staffId=${b._id}`);
      assert.equal(r.status, 200, p);
    }
    assert.equal((await get(tok, `me/money?staffId=${b._id}`)).body.rows.length, 0);
    assert.equal((await get(tok, `me/ops-score?staffId=${b._id}`)).body.missed, 0);
    assert.ok(a);
  });

  test('payslip: own line yields a PDF, another run without my line is 404', async () => {
    const a = await addPerson('asha'); const b = await addPerson('bala');
    const mkRun = (month, staff) => PayRun.create({
      restaurantId: rid, period: { year: 2026, month }, status: 'paid', rulesSnapshot: {},
      lines: [{ staffId: staff._id, name: staff.name, netPay: 1000 }],
    });
    const mine = await mkRun(8, a); const theirs = await mkRun(9, b);
    const tok = await loginAs('asha');
    const list = await get(tok, 'me/payslips');
    assert.deepEqual(list.body.runs.map((r) => r.runId), [String(mine._id)]);
    const pdf = await get(tok, `me/payslips/${mine._id}`).buffer(true).parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    assert.equal(pdf.status, 200);
    assert.match(pdf.headers['content-type'], /pdf/);
    assert.equal((await get(tok, `me/payslips/${theirs._id}`)).status, 404);
  });

  test('GET /me/attendance on a month with no register writes nothing', async () => {
    await addPerson('asha', { emp: { joinedOn: new Date('2020-01-01') } });
    const tok = await loginAs('asha');
    const before = await DailyAttendance.countDocuments();
    const r = await get(tok, `me/attendance?month=${today(new Date()).slice(0, 7)}`);
    assert.equal(r.status, 200);
    assert.ok(r.body.days.length >= 1);
    assert.equal(await DailyAttendance.countDocuments(), before);
    assert.equal((await get(tok, 'me/attendance?month=2026-13')).status, 400);
  });

  test('/team/today as kitchen is 403; manager sees leave and in/not_in', async () => {
    const k = await addPerson('kala'); const m = await addPerson('mani', { role: 'manager' }); const l = await addPerson('lata');
    await LeaveRequest.create({ restaurantId: rid, staffId: l._id, fromYmd: today(new Date()), toYmd: today(new Date()), leaveType: 'sick', status: 'approved' });
    await markAt(k, 'in');
    assert.equal((await get(await loginAs('kala'), 'team/today')).status, 403);
    const r = await get(await loginAs('mani'), 'team/today');
    assert.equal(r.status, 200);
    assert.match(r.body.ymd, /^\d{4}-\d{2}-\d{2}$/);
    const by = Object.fromEntries(r.body.people.map((p) => [p.name, p]));
    assert.equal(by.lata.status, 'leave');
    assert.equal(by.kala.status, 'in');
    assert.equal(by.kala.lastMarkSource, 'app');
    assert.equal(by.mani.status, 'not_in');
  });

  test('/me/today: canMark follows marks and leave', async () => {
    const a = await addPerson('asha');
    const tok = await loginAs('asha');
    assert.deepEqual((await get(tok, 'me/today')).body.canMark, { in: true, out: false });
    await markAt(a, 'in');
    assert.deepEqual((await get(tok, 'me/today')).body.canMark, { in: false, out: true });
    await markAt(a, 'out');
    assert.equal((await get(tok, 'me/today')).body.canMark.out, false);
    await LeaveRequest.create({ restaurantId: rid, staffId: a._id, fromYmd: today(new Date()), toYmd: today(new Date()), leaveType: 'casual', status: 'approved' });
    const t = (await get(tok, 'me/today')).body;
    assert.equal(t.onLeave, true);
    assert.equal(t.status, 'leave');
    assert.match(t.canMark.reason, /leave/);
  });

  describe('times are arrivals, never the prefilled duty start (I2)', () => {
    const todayDate = () => new Date(`${today(new Date())}T00:00:00.000Z`);
    // A register opened by SOMEONE ELSE's mark: my row is the prefill, inTime = dutyStart.
    const registerOpenedByOther = (s, other, row = {}) => DailyAttendance.create({
      restaurantId: rid, date: todayDate(),
      entries: [
        { staffId: s._id, status: 'present', inTime: '09:00', outTime: null, ...row },
        { staffId: other._id, status: 'present', inTime: '08:55', outTime: null },
      ],
    });

    test('/me/today: a prefilled row shows no inTime and canMark.in stays true', async () => {
      const a = await addPerson('asha'); const b = await addPerson('bala');
      await registerOpenedByOther(a, b);
      await markAt(b, 'in');
      const t = (await get(await loginAs('asha'), 'me/today')).body;
      assert.equal(t.inTime, null);
      assert.equal(t.outTime, null);
      assert.equal(t.canMark.in, true);
    });

    test('/me/today: an accepted mark shows the mark time; a manager-typed time wins', async () => {
      const a = await addPerson('asha'); const b = await addPerson('bala');
      const at = new Date(`${today(new Date())}T03:42:00.000Z`); // 09:12 IST
      await markAt(a, 'in', { at });
      const tok = await loginAs('asha');
      assert.equal((await get(tok, 'me/today')).body.inTime, '09:12');
      await registerOpenedByOther(a, b, { inTime: '09:05' });
      assert.equal((await get(tok, 'me/today')).body.inTime, '09:05');
    });

    test('/team/today: a prefilled row is not_in with null time', async () => {
      const a = await addPerson('asha'); const m = await addPerson('mani', { role: 'manager' });
      await registerOpenedByOther(a, m);
      await markAt(m, 'in');
      const by = Object.fromEntries((await get(await loginAs('mani'), 'team/today')).body.people.map((p) => [p.name, p]));
      assert.equal(by.asha.status, 'not_in');
      assert.equal(by.asha.inTime, null);
      assert.equal(by.asha.outTime, null);
    });

    test('/me/attendance: a past open day without a register has null times; a locked day keeps the register', async () => {
      const a = await addPerson('asha', { emp: { joinedOn: new Date('2020-01-01'), weeklyOff: [] } });
      const t = new Date(`${today(new Date())}T00:00:00.000Z`);
      const prev = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, 1));
      const month = prev.toISOString().slice(0, 7);
      await DailyAttendance.create({
        restaurantId: rid, date: new Date(`${month}-02T00:00:00.000Z`), status: 'locked',
        entries: [{ staffId: a._id, status: 'present', inTime: '09:00', outTime: '17:00' }],
      });
      const days = (await get(await loginAs('asha'), `me/attendance?month=${month}`)).body.days;
      const by = Object.fromEntries(days.map((d) => [d.ymd, d]));
      assert.equal(by[`${month}-01`].status, 'present');
      assert.equal(by[`${month}-01`].inTime, null);
      assert.equal(by[`${month}-01`].outTime, null);
      assert.equal(by[`${month}-02`].inTime, '09:00');
      assert.equal(by[`${month}-02`].outTime, '17:00');
    });
  });

  test('/me/ops-score needs the ops flag, not the HR gate', async () => {
    const a = await addPerson('asha');
    const ymd = today(new Date());
    await OpsOutcome.create([
      { restaurantId: rid, staffId: a._id, ymd, itemKey: 'a', source: 'task', outcome: 'done' },
      { restaurantId: rid, staffId: a._id, ymd, itemKey: 'b', source: 'task', outcome: 'late' },
      { restaurantId: rid, staffId: a._id, ymd, itemKey: 'c', source: 'task', outcome: 'missed' },
      { restaurantId: rid, staffId: a._id, ymd, itemKey: 'd', source: 'task', outcome: 'sent_back' },
    ]);
    const tok = await loginAs('asha');
    assert.deepEqual((await get(tok, 'me/ops-score?days=30')).body, { done: 1, late: 1, missed: 1, sentBack: 1, rate: 50 });
    await Restaurant.updateOne({ _id: rid }, { 'flags.hrms': false });
    assert.equal((await get(tok, 'me/ops-score')).status, 200);
    assert.equal((await get(tok, 'me/today')).status, 404);
    await Restaurant.updateOne({ _id: rid }, { 'flags.ops': false });
    assert.equal((await get(tok, 'me/ops-score')).status, 404);
  });
});
