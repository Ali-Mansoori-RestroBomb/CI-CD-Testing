import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('staff app: request notifications and dashboard decisions', () => {
  let mongoServer, app, supertest, hashPassword, notify;
  let Restaurant, Staff, StaffEmployment, Session, AdvanceRequest, LeaveRequest, StaffAdjustment, Notification, adjCtrl, core;
  let rid, ownerEmail;
  const PW = 'staff-pass-123';
  let sent;

  before(async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Staff = (await import('../models/Staff.js')).default;
    StaffEmployment = (await import('../models/StaffEmployment.js')).default;
    Session = (await import('../models/Session.js')).default;
    AdvanceRequest = (await import('../models/AdvanceRequest.js')).default;
    LeaveRequest = (await import('../models/LeaveRequest.js')).default;
    StaffAdjustment = (await import('../models/StaffAdjustment.js')).default;
    Notification = (await import('../models/Notification.js')).default;
    adjCtrl = await import('./staffAdjustment.controller.js');
    ({ hashPassword } = await import('../services/auth.service.js'));
    core = await import('../services/attendanceMarkCore.service.js');
    notify = await import('../services/staffRequestNotify.service.js');
    await (await import('../models/LedgerLock.js')).default.init();
    await AdvanceRequest.init();
    await StaffAdjustment.init();
    const auth = await import('./auth.controller.js');
    const staffAppRoutes = (await import('../routes/staffApp.routes.js')).default;
    const hrRoutes = (await import('../routes/hr.routes.js')).default;
    supertest = (await import('supertest')).default;
    app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.post('/login', auth.login);
    app.use('/api/v1/restaurants', staffAppRoutes);
    app.use('/api/v1/restaurants', hrRoutes);
  });
  after(async () => { notify.__setSender(); notify.__setFcmConfigured(); await mongoose.disconnect(); await mongoServer.stop(); });

  const makeRestaurant = async (flags = { staffApp: true, hrms: true }) => {
    ownerEmail = `o${Date.now()}${Math.random()}@x.com`;
    return String((await Restaurant.create({
      name: 'Cafe', owner: { name: 'O', email: ownerEmail, phone: '9', passwordHash: await hashPassword(PW) },
      plan: { tier: 'growth', isActive: true }, flags,
    }))._id);
  };

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Staff.deleteMany({}), StaffEmployment.deleteMany({}), Session.deleteMany({}),
      AdvanceRequest.deleteMany({}), LeaveRequest.deleteMany({}), StaffAdjustment.deleteMany({}), Notification.deleteMany({})]);
    rid = await makeRestaurant();
    sent = [];
    notify.__setSender(async (restaurantId, staffIds, payload) => { sent.push({ restaurantId, staffIds: staffIds.map(String), ...payload }); return { sent: 1, removed: 0 }; });
    notify.__setFcmConfigured(() => true);
  });

  const addPerson = async (name, { role = 'kitchen', isActive = true } = {}) => {
    const s = await Staff.create({ restaurantId: rid, name, email: `${name}@x.com`, role, isActive, passwordHash: await hashPassword(PW) });
    await StaffEmployment.create({
      restaurantId: rid, staffId: s._id, wageBasis: 'monthly', wageAmount: 15000,
      dutyStart: '09:00', dutyEnd: '17:00', weeklyOff: [],
      selfConsent: { acceptedAt: new Date(), acceptedVersion: core.CONSENT_VERSION },
    });
    return s;
  };
  const tokenOf = (res) => decodeURIComponent(res.headers['set-cookie'].find((c) => c.startsWith('rb_auth=')).split(';')[0].slice('rb_auth='.length));
  const loginAs = async (name) => tokenOf(await supertest(app).post('/login').send({ email: `${name}@x.com`, password: PW, client: 'staff_app' }));
  const ownerToken = async () => tokenOf(await supertest(app).post('/login').send({ email: ownerEmail, password: PW }));
  const appUrl = (p) => `/api/v1/restaurants/${rid}/staff-app/${p}`;
  const hrUrl = (p) => `/api/v1/restaurants/${rid}/hr/${p}`;
  const appPost = async (name, p, body = {}) => supertest(app).post(appUrl(p)).set('Authorization', `Bearer ${await loginAs(name)}`).send(body);
  const dash = async (who, method, p, body) => {
    // A dashboard sign-in: the staff-app token is refused on dashboard routes (R29).
    const token = who === 'owner' ? await ownerToken()
      : tokenOf(await supertest(app).post('/login').send({ email: `${who}@x.com`, password: PW }));
    const r = supertest(app)[method](hrUrl(p)).set('Authorization', `Bearer ${token}`);
    return method === 'get' ? r : r.send(body || {});
  };
  const day = (n = 2) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const leaveReq = (name, over = {}) => appPost(name, 'me/leave', { fromYmd: day(), toYmd: day(), leaveType: 'casual', reason: 'x', ...over });
  const advReq = (name, over = {}) => appPost(name, 'me/advance', { amount: 2000, reason: 'rent', ...over });
  const ownerCall = async (fn, id, body = {}) => {
    const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    await fn({ params: { restaurantId: rid, id: String(id) }, user: { id: rid, role: 'owner', restaurantId: rid, name: 'Owner' }, body, query: {} }, res, (e) => { if (e) throw e; });
    return res;
  };

  describe('new requests', () => {
    test('leave pushes the active managers, not the asker, supervisors, inactive managers or owner bell', async () => {
      const asha = await addPerson('asha');
      const mona = await addPerson('mona', { role: 'manager' });
      await addPerson('gone', { role: 'manager', isActive: false });
      await addPerson('sam', { role: 'supervisor' });
      assert.equal((await leaveReq('asha')).status, 201);
      assert.equal(sent.length, 1);
      assert.deepEqual(sent[0].staffIds, [String(mona._id)]);
      assert.equal(sent[0].title, 'Leave request');
      assert.ok(!sent[0].staffIds.includes(String(asha._id)));
      assert.equal(sent[0].data.type, 'leave_request');
      assert.equal(await Notification.countDocuments({}), 0);
    });

    test('a manager asking does not push themselves; with no other manager the owner is notified in-app, owner-only', async () => {
      await addPerson('mona', { role: 'manager' });
      assert.equal((await leaveReq('mona')).status, 201);
      assert.equal(sent.length, 0);
      const n = await Notification.findOne({ type: 'staff_request' }).lean();
      assert.ok(n);
      assert.deepEqual(n.audienceRoles, ['owner']);
    });

    test('advance with no manager at all notifies the owner; with a manager it pushes the manager', async () => {
      await addPerson('asha');
      assert.equal((await advReq('asha')).status, 201);
      assert.equal(sent.length, 0);
      assert.equal(await Notification.countDocuments({ type: 'staff_request' }), 1);
      await AdvanceRequest.deleteMany({});
      const mona = await addPerson('mona', { role: 'manager' });
      assert.equal((await advReq('asha')).status, 201);
      assert.deepEqual(sent.map((s) => s.staffIds), [[String(mona._id)]]);
      assert.equal(sent[0].title, 'Advance request');
    });

    describe('a push that reaches nobody falls back to the dashboard bell (R30)', () => {
      const bell = () => Notification.findOne({ type: 'staff_request' }).lean();
      test('FCM not configured: owner + manager bell', async () => {
        await addPerson('asha'); await addPerson('mona', { role: 'manager' });
        notify.__setFcmConfigured(() => false);
        assert.equal((await leaveReq('asha')).status, 201);
        assert.deepEqual((await bell()).audienceRoles, ['owner', 'manager']);
      });
      test('push sent to 0 phones: owner + manager bell', async () => {
        await addPerson('asha'); await addPerson('mona', { role: 'manager' });
        notify.__setSender(async () => ({ sent: 0, removed: 0 }));
        assert.equal((await advReq('asha')).status, 201);
        assert.deepEqual((await bell()).audienceRoles, ['owner', 'manager']);
      });
      test('push threw: owner + manager bell, request still 201', async () => {
        await addPerson('asha'); await addPerson('mona', { role: 'manager' });
        notify.__setSender(async () => { throw new Error('fcm down'); });
        assert.equal((await leaveReq('asha')).status, 201);
        assert.deepEqual((await bell()).audienceRoles, ['owner', 'manager']);
      });
      test('a manager asking: the bell is owner-only, never shown back to the requester', async () => {
        await addPerson('mona', { role: 'manager' }); await addPerson('ravi', { role: 'manager' });
        notify.__setSender(async () => ({ sent: 0, removed: 0 }));
        assert.equal((await leaveReq('mona')).status, 201);
        assert.deepEqual((await bell()).audienceRoles, ['owner']);
      });
    });

    test('a failing push never fails the request', async () => {
      await addPerson('asha');
      await addPerson('mona', { role: 'manager' });
      notify.__setSender(async () => { throw new Error('fcm down'); });
      const res = await leaveReq('asha');
      assert.equal(res.status, 201);
      assert.equal(await LeaveRequest.countDocuments({}), 1);
    });
  });

  describe('decisions go back to the requester', () => {
    test('the owner approval push is sent after the ledger lease is released', async () => {
      const LedgerLock = (await import('../models/LedgerLock.js')).default;
      await addPerson('asha');
      await addPerson('mona', { role: 'manager' });
      const r1 = await advReq('asha');
      assert.equal((await appPost('mona', `team/advance/${r1.body._id}/approve`)).status, 200);
      const adj = await StaffAdjustment.findOne({ advanceRequestId: r1.body._id });
      const leasesAtSend = [];
      notify.__setSender(async (restaurantId, staffIds, payload) => {
        leasesAtSend.push(await LedgerLock.countDocuments({}));
        sent.push({ restaurantId, staffIds: staffIds.map(String), ...payload });
        return { sent: 1, removed: 0 };
      });
      sent = [];
      assert.equal((await ownerCall(adjCtrl.approveAdjustment, adj._id)).statusCode, 200);
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(sent[0]?.title, 'Advance approved');
      assert.deepEqual(leasesAtSend, [0]);
    });

    test('leave approved / rejected', async () => {
      const asha = await addPerson('asha');
      await addPerson('mona', { role: 'manager' });
      const a = await leaveReq('asha', { fromYmd: day(2), toYmd: day(2) });
      const b = await leaveReq('asha', { fromYmd: day(5), toYmd: day(5) });
      sent = [];
      assert.equal((await appPost('mona', `team/leave/${a.body._id}/approve`, { leavePaid: true })).status, 200);
      assert.equal((await appPost('mona', `team/leave/${b.body._id}/reject`, { note: 'busy' })).status, 200);
      assert.deepEqual(sent.map((s) => [s.title, s.staffIds[0]]), [['Leave approved', String(asha._id)], ['Leave rejected', String(asha._id)]]);
    });

    test('advance: manager approve says waiting for owner; owner approve/reject of that adjustment follow up; reject too', async () => {
      const asha = await addPerson('asha');
      await addPerson('mona', { role: 'manager' });
      const r1 = await advReq('asha');
      sent = [];
      assert.equal((await appPost('mona', `team/advance/${r1.body._id}/approve`)).status, 200);
      assert.equal(sent[0].title, 'Advance approved by manager — waiting for owner');
      const adj = await StaffAdjustment.findOne({ advanceRequestId: r1.body._id });
      sent = [];
      assert.equal((await ownerCall(adjCtrl.approveAdjustment, adj._id)).statusCode, 200);
      assert.deepEqual(sent.map((s) => [s.title, s.staffIds[0]]), [['Advance approved', String(asha._id)]]);

      const r2 = await advReq('asha');
      assert.equal((await appPost('mona', `team/advance/${r2.body._id}/approve`)).status, 200);
      const adj2 = await StaffAdjustment.findOne({ advanceRequestId: r2.body._id });
      sent = [];
      assert.equal((await ownerCall(adjCtrl.rejectAdjustment, adj2._id, { note: 'no' })).statusCode, 200);
      assert.equal(sent[0].title, 'Advance rejected');

      const r3 = await advReq('asha');
      sent = [];
      assert.equal((await appPost('mona', `team/advance/${r3.body._id}/reject`, {})).status, 200);
      assert.equal(sent[0].title, 'Advance rejected');
    });

    test('an owner decision on an adjustment with no advanceRequestId pushes nothing', async () => {
      const asha = await addPerson('asha');
      const adj = await StaffAdjustment.create({
        restaurantId: rid, staffId: asha._id, kind: 'advance', amount: 500, paymentMode: 'cash',
        occurredAt: new Date(), approval: { status: 'pending' }, recordedBy: { userId: null, name: '', role: 'manager' },
      });
      sent = [];
      assert.equal((await ownerCall(adjCtrl.approveAdjustment, adj._id)).statusCode, 200);
      assert.equal(sent.length, 0);
    });
  });

  describe('dashboard endpoints', () => {
    test('the owner can approve a leave request and list it', async () => {
      const asha = await addPerson('asha');
      const l = await leaveReq('asha');
      const list = await dash('owner', 'get', 'leave-requests?status=pending');
      assert.equal(list.status, 200);
      assert.equal(list.body[0].name, 'asha');
      sent = [];
      const ok = await dash('owner', 'post', `leave-requests/${l.body._id}/approve`, { leavePaid: true });
      assert.equal(ok.status, 200, JSON.stringify(ok.body));
      assert.equal((await LeaveRequest.findById(l.body._id)).status, 'approved');
      assert.equal(sent[0].staffIds[0], String(asha._id));
    });

    test('the owner can reject a leave request', async () => {
      await addPerson('asha');
      const l = await leaveReq('asha');
      const res = await dash('owner', 'post', `leave-requests/${l.body._id}/reject`, { note: 'no' });
      assert.equal(res.status, 200);
      assert.equal(res.body.status, 'rejected');
    });

    test('the owner approving an advance is final: the adjustment is approved, the asker hears "Advance approved"', async () => {
      await addPerson('asha');
      const a = await advReq('asha');
      sent = [];
      const ok = await dash('owner', 'post', `advance-requests/${a.body._id}/approve`, {});
      assert.equal(ok.status, 200, JSON.stringify(ok.body));
      assert.equal(ok.body.stage, 'approved');
      const adj = await StaffAdjustment.findOne({ advanceRequestId: a.body._id }).lean();
      assert.equal(adj.approval.status, 'approved');
      assert.equal(sent[0].title, 'Advance approved');
    });

    test('the owner can reject an advance', async () => {
      await addPerson('asha');
      const a = await advReq('asha');
      const res = await dash('owner', 'post', `advance-requests/${a.body._id}/reject`, { note: 'no' });
      assert.equal(res.status, 200);
      assert.equal(res.body.stage, 'rejected');
    });

    test('a manager decides through the dashboard, but never their own request (403)', async () => {
      await addPerson('mona', { role: 'manager' });
      await addPerson('asha');
      const own = await advReq('mona');
      assert.equal((await dash('mona', 'post', `advance-requests/${own.body._id}/approve`, {})).status, 403);
      assert.equal((await dash('mona', 'post', `advance-requests/${own.body._id}/reject`, {})).status, 403);
      const ownLeave = await leaveReq('mona');
      assert.equal((await dash('mona', 'post', `leave-requests/${ownLeave.body._id}/approve`, { leavePaid: true })).status, 403);
      assert.equal((await dash('mona', 'post', `leave-requests/${ownLeave.body._id}/reject`, {})).status, 403);
      const theirs = await advReq('asha');
      const ok = await dash('mona', 'post', `advance-requests/${theirs.body._id}/approve`, {});
      assert.equal(ok.status, 200);
      assert.equal(ok.body.stage, 'waiting_owner');
    });

    test('the advance list keeps an approved-but-unlinked request (stage approving) so it can be retried', async () => {
      await addPerson('asha');
      const a = await advReq('asha');
      await AdvanceRequest.updateOne({ _id: a.body._id }, { $set: { status: 'approved' } });
      const list = await dash('owner', 'get', 'advance-requests?status=pending');
      assert.equal(list.body.length, 1);
      assert.equal(list.body[0].stage, 'approving');
      const retry = await dash('owner', 'post', `advance-requests/${a.body._id}/approve`, {});
      assert.equal(retry.status, 200);
      assert.equal((await dash('owner', 'get', 'advance-requests?status=pending')).body.length, 0);
    });

    test('an outlet without the HR flag gets 404 on every dashboard request route', async () => {
      const off = await makeRestaurant({ staffApp: true });
      const token = await ownerToken();
      const base = `/api/v1/restaurants/${off}/hr`;
      const id = new mongoose.Types.ObjectId();
      for (const [m, p] of [['get', 'leave-requests'], ['get', 'advance-requests'], ['post', `leave-requests/${id}/approve`],
        ['post', `leave-requests/${id}/reject`], ['post', `advance-requests/${id}/approve`], ['post', `advance-requests/${id}/reject`]]) {
        const r = await supertest(app)[m](`${base}/${p}`).set('Authorization', `Bearer ${token}`).send({});
        assert.equal(r.status, 404, `${m} ${p}`);
      }
    });
  });
});
