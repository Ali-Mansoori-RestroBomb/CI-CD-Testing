import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('staff app: advance requests', () => {
  let mongoServer, app, supertest, hashPassword;
  let Restaurant, Staff, StaffEmployment, Session, AdvanceRequest, StaffAdjustment, adjCtrl, core, rid;
  const PW = 'staff-pass-123';

  before(async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Staff = (await import('../models/Staff.js')).default;
    StaffEmployment = (await import('../models/StaffEmployment.js')).default;
    Session = (await import('../models/Session.js')).default;
    AdvanceRequest = (await import('../models/AdvanceRequest.js')).default;
    StaffAdjustment = (await import('../models/StaffAdjustment.js')).default;
    adjCtrl = await import('./staffAdjustment.controller.js');
    ({ hashPassword } = await import('../services/auth.service.js'));
    core = await import('../services/attendanceMarkCore.service.js');
    await (await import('../models/LedgerLock.js')).default.init();
    await AdvanceRequest.init();
    await StaffAdjustment.init();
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
      Session.deleteMany({}), AdvanceRequest.deleteMany({}), StaffAdjustment.deleteMany({})]);
    rid = String((await Restaurant.create({
      name: 'Cafe', owner: { name: 'O', email: `o${Date.now()}${Math.random()}@x.com`, phone: '9', passwordHash: 'x' },
      plan: { tier: 'growth', isActive: true },
      flags: { staffApp: true, hrms: true },
    }))._id);
  });

  const addPerson = async (name, { role = 'kitchen' } = {}) => {
    const s = await Staff.create({ restaurantId: rid, name, email: `${name}@x.com`, role, passwordHash: await hashPassword(PW) });
    await StaffEmployment.create({
      restaurantId: rid, staffId: s._id, wageBasis: 'monthly', wageAmount: 15000,
      dutyStart: '09:00', dutyEnd: '17:00', weeklyOff: [],
      selfConsent: { acceptedAt: new Date(), acceptedVersion: core.CONSENT_VERSION },
    });
    return s;
  };
  const tokenOf = (res) => decodeURIComponent(res.headers['set-cookie'].find((c) => c.startsWith('rb_auth=')).split(';')[0].slice('rb_auth='.length));
  const loginAs = async (name) => tokenOf(await supertest(app).post('/login').send({ email: `${name}@x.com`, password: PW, client: 'staff_app' }));
  const url = (p) => `/api/v1/restaurants/${rid}/staff-app/${p}`;
  const post = async (name, p, body = {}) => supertest(app).post(url(p)).set('Authorization', `Bearer ${await loginAs(name)}`).send(body);
  const get = async (name, p) => supertest(app).get(url(p)).set('Authorization', `Bearer ${await loginAs(name)}`);
  const ask = (name, over = {}) => post(name, 'me/advance', { amount: 2000, reason: 'rent', ...over });
  const ownerCall = async (fn, id, body = {}) => {
    const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    await fn({ params: { restaurantId: rid, id: String(id) }, user: { id: rid, role: 'owner', restaurantId: rid, name: 'Owner' }, body, query: {} }, res, (e) => { if (e) throw e; });
    return res;
  };
  const stageOf = async (name) => (await get(name, 'me/advance')).body[0].stage;

  describe('asking', () => {
    test('creates a pending request for the caller and validates the amount', async () => {
      const a = await addPerson('asha');
      const b = await addPerson('bela');
      const res = await ask('asha', { staffId: String(b._id) });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.equal(res.body.status, 'pending');
      assert.equal(String((await AdvanceRequest.findOne({}).lean()).staffId), String(a._id));
      await AdvanceRequest.deleteMany({});
      for (const amount of [0, -5, 'abc', null, 100001, Infinity]) {
        assert.equal((await ask('asha', { amount })).status, 400, `amount ${amount}`);
      }
      assert.equal((await ask('asha', { amount: 100000 })).status, 201);
    });

    test('a long reason is refused', async () => {
      await addPerson('asha');
      assert.equal((await ask('asha', { reason: 'x'.repeat(301) })).status, 400);
    });

    test('one pending request at a time, even when two arrive together', async () => {
      await addPerson('asha');
      assert.equal((await ask('asha')).status, 201);
      const again = await ask('asha');
      assert.equal(again.status, 409);
      assert.equal(again.body.error, 'You already have an advance request waiting');
      await AdvanceRequest.deleteMany({});
      const both = await Promise.all([ask('asha'), ask('asha')]);
      assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
      assert.equal(await AdvanceRequest.countDocuments({}), 1);
    });

    test('cancel works on a pending request, 404 for someone else, 409 once decided', async () => {
      await addPerson('asha');
      await addPerson('bela');
      const r = await ask('asha');
      assert.equal((await post('bela', `me/advance/${r.body._id}/cancel`)).status, 404);
      const c = await post('asha', `me/advance/${r.body._id}/cancel`);
      assert.equal(c.status, 200);
      assert.equal(c.body.status, 'cancelled');
      assert.equal((await post('asha', `me/advance/${r.body._id}/cancel`)).status, 409);
      assert.equal(await stageOf('asha'), 'cancelled');
      assert.equal((await ask('asha')).status, 201);   // free to ask again
    });
  });

  describe('deciding', () => {
    test('manager approve creates a PENDING advance adjustment; owner decides the rest', async () => {
      const a = await addPerson('asha');
      const m = await addPerson('mona', { role: 'manager' });
      const r = await ask('asha');
      assert.equal(await stageOf('asha'), 'waiting_manager');
      const ok = await post('mona', `team/advance/${r.body._id}/approve`);
      assert.equal(ok.status, 200, JSON.stringify(ok.body));
      const adj = await StaffAdjustment.findOne({}).lean();
      assert.equal(adj.kind, 'advance');
      assert.equal(adj.amount, 2000);
      assert.equal(String(adj.staffId), String(a._id));
      assert.equal(adj.approval.status, 'pending');
      assert.equal(String(adj.recordedBy.userId), String(m._id));
      assert.equal(adj.recordedBy.role, 'manager');
      assert.equal(String((await AdvanceRequest.findOne({}).lean()).adjustmentId), String(adj._id));
      assert.equal(await stageOf('asha'), 'waiting_owner');

      assert.equal((await ownerCall(adjCtrl.approveAdjustment, adj._id)).statusCode, 200);
      assert.equal(await stageOf('asha'), 'approved');
    });

    test('owner rejecting the adjustment shows rejected; voiding it after approval shows cancelled', async () => {
      await addPerson('asha');
      await addPerson('mona', { role: 'manager' });
      const r = await ask('asha');
      await post('mona', `team/advance/${r.body._id}/approve`);
      const adj = await StaffAdjustment.findOne({}).lean();
      assert.equal((await ownerCall(adjCtrl.rejectAdjustment, adj._id, { note: 'no' })).statusCode, 200);
      assert.equal(await stageOf('asha'), 'rejected');

      await AdvanceRequest.deleteMany({}); await StaffAdjustment.deleteMany({});
      const r2 = await ask('asha');
      await post('mona', `team/advance/${r2.body._id}/approve`);
      const adj2 = await StaffAdjustment.findOne({}).lean();
      await ownerCall(adjCtrl.approveAdjustment, adj2._id);
      assert.equal((await ownerCall(adjCtrl.voidAdjustment, adj2._id, { reason: 'mistake' })).statusCode, 200);
      assert.equal(await stageOf('asha'), 'cancelled');
    });

    test('double approve is 409 and writes one adjustment, also when concurrent', async () => {
      await addPerson('asha');
      await addPerson('mona', { role: 'manager' });
      const r = await ask('asha');
      const both = await Promise.all([post('mona', `team/advance/${r.body._id}/approve`), post('mona', `team/advance/${r.body._id}/approve`)]);
      assert.ok(both.some((x) => x.status === 200));
      assert.ok(both.every((x) => [200, 409].includes(x.status)));
      assert.equal(await StaffAdjustment.countDocuments({}), 1);
      // linked now, so a further approve is a plain 409 and still one row
      assert.equal((await post('mona', `team/advance/${r.body._id}/approve`)).status, 409);
      assert.equal(await StaffAdjustment.countDocuments({}), 1);
    });

    test('a failed adjustment write leaves the request pending', async () => {
      await addPerson('asha');
      await addPerson('mona', { role: 'manager' });
      const r = await ask('asha');
      const bad = await post('mona', `team/advance/${r.body._id}/approve`, { paymentMode: 'payroll' });
      assert.equal(bad.status, 400);
      assert.equal((await AdvanceRequest.findOne({}).lean()).status, 'pending');
      assert.equal(await StaffAdjustment.countDocuments({}), 0);
      assert.equal((await post('mona', `team/advance/${r.body._id}/approve`)).status, 200);
    });

    test('a link failure leaves a retryable request; the retry links exactly one adjustment', async () => {
      await addPerson('asha');
      await addPerson('mona', { role: 'manager' });
      const r = await ask('asha');
      const orig = AdvanceRequest.findOneAndUpdate;
      let blown = false;
      AdvanceRequest.findOneAndUpdate = function (filter, ...rest) {
        if (!blown && filter && filter.adjustmentId === null) { blown = true; throw new Error('link boom'); }
        return orig.call(this, filter, ...rest);
      };
      try {
        const bad = await post('mona', `team/advance/${r.body._id}/approve`);
        assert.equal(bad.status, 500);
      } finally { AdvanceRequest.findOneAndUpdate = orig; }
      assert.equal(await StaffAdjustment.countDocuments({}), 1);
      let row = await AdvanceRequest.findOne({}).lean();
      assert.equal(row.status, 'approved');
      assert.equal(row.adjustmentId, null);
      assert.equal(await stageOf('asha'), 'approving');
      // the staff member may already be asking again; the retry must not care
      assert.equal((await ask('asha', { amount: 500 })).status, 201);

      const retry = await post('mona', `team/advance/${r.body._id}/approve`);
      assert.equal(retry.status, 200, JSON.stringify(retry.body));
      assert.equal(await StaffAdjustment.countDocuments({}), 1);
      row = await AdvanceRequest.findById(r.body._id).lean();
      assert.equal(String(row.adjustmentId), String((await StaffAdjustment.findOne({}).lean())._id));
    });

    test('a createAdjustment failure then a retry writes exactly one adjustment', async () => {
      await addPerson('asha');
      await addPerson('mona', { role: 'manager' });
      const r = await ask('asha');
      const orig = StaffAdjustment.create;
      StaffAdjustment.create = async () => { throw new Error('create boom'); };
      try {
        assert.equal((await post('mona', `team/advance/${r.body._id}/approve`)).status, 500);
      } finally { StaffAdjustment.create = orig; }
      assert.equal(await StaffAdjustment.countDocuments({}), 0);
      assert.equal(await stageOf('asha'), 'approving');
      assert.equal((await post('mona', `team/advance/${r.body._id}/approve`)).status, 200);
      assert.equal(await StaffAdjustment.countDocuments({}), 1);
      assert.equal(await stageOf('asha'), 'waiting_owner');
    });

    test('a retry cannot be made by the asker, and not once linked', async () => {
      await addPerson('mona', { role: 'manager' });
      await addPerson('mo2', { role: 'manager' });
      const mine = await ask('mona');
      await AdvanceRequest.updateOne({ _id: mine.body._id }, { $set: { status: 'approved' } });
      assert.equal((await post('mona', `team/advance/${mine.body._id}/approve`)).status, 403);
      assert.equal((await post('mo2', `team/advance/${mine.body._id}/approve`)).status, 200);
      assert.equal((await post('mo2', `team/advance/${mine.body._id}/approve`)).status, 409);
      assert.equal(await StaffAdjustment.countDocuments({}), 1);
    });

    test('reject records the note; the stage is rejected', async () => {
      await addPerson('asha');
      const m = await addPerson('mona', { role: 'manager' });
      const r = await ask('asha');
      const rej = await post('mona', `team/advance/${r.body._id}/reject`, { note: 'not this month' });
      assert.equal(rej.status, 200);
      const row = await AdvanceRequest.findOne({}).lean();
      assert.equal(row.status, 'rejected');
      assert.equal(row.decisionNote, 'not this month');
      assert.equal(String(row.decidedBy), String(m._id));
      assert.equal(await stageOf('asha'), 'rejected');
      assert.equal((await post('mona', `team/advance/${r.body._id}/reject`, {})).status, 409);
      assert.equal(await StaffAdjustment.countDocuments({}), 0);
    });

    test('a manager cannot decide their own request', async () => {
      await addPerson('mona', { role: 'manager' });
      const mine = await ask('mona');
      const a = await post('mona', `team/advance/${mine.body._id}/approve`);
      assert.equal(a.status, 403);
      assert.equal(a.body.error, 'Someone else has to decide your own request');
      assert.equal((await post('mona', `team/advance/${mine.body._id}/reject`, {})).status, 403);
      assert.equal((await AdvanceRequest.findOne({}).lean()).status, 'pending');
    });

    test('only a manager decides; a supervisor reads the queue; staff are refused', async () => {
      await addPerson('asha');
      await addPerson('sam', { role: 'supervisor' });
      await addPerson('mona', { role: 'manager' });
      const r = await ask('asha');
      const a = await post('sam', `team/advance/${r.body._id}/approve`);
      assert.equal(a.status, 403);
      assert.equal(a.body.error, 'Only a manager can decide requests');
      assert.equal((await post('sam', `team/advance/${r.body._id}/reject`, {})).status, 403);
      assert.equal((await post('asha', `team/advance/${r.body._id}/approve`)).status, 403);
      assert.equal((await get('asha', 'team/advance')).status, 403);
      const q = await get('sam', 'team/advance?status=pending');
      assert.equal(q.status, 200);
      assert.equal(q.body.length, 1);
      assert.equal(q.body[0].name, 'asha');
      assert.equal(q.body[0].stage, 'waiting_manager');
      assert.equal((await get('sam', 'team/advance?status=bogus')).status, 400);
    });

    test('an unknown or foreign id is 404', async () => {
      await addPerson('mona', { role: 'manager' });
      assert.equal((await post('mona', `team/advance/${new mongoose.Types.ObjectId()}/approve`)).status, 404);
      assert.equal((await post('mona', 'team/advance/nope/reject', {})).status, 404);
    });
  });
});
