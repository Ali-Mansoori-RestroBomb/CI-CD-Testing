import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('fcm push and staff device tokens', () => {
  let mongoServer, app, Restaurant, Staff, Session, StaffDeviceToken, supertest, hashPassword, fcm;
  let rid;
  const PW = 'staff-pass-123';

  before(async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
    delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Staff = (await import('../models/Staff.js')).default;
    Session = (await import('../models/Session.js')).default;
    StaffDeviceToken = (await import('../models/StaffDeviceToken.js')).default;
    await StaffDeviceToken.init();
    ({ hashPassword } = await import('./auth.service.js'));
    fcm = await import('./fcm.service.js');
    const auth = await import('../controllers/auth.controller.js');
    const sessions = await import('../routes/sessions.routes.js');
    const staffAppRoutes = (await import('../routes/staffApp.routes.js')).default;
    supertest = (await import('supertest')).default;
    app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.post('/login', auth.login);
    app.use('/api/v1/restaurants/sessions', sessions.default);
    app.use('/api/v1/restaurants', staffAppRoutes);
  });
  after(async () => { fcm.__setMessaging(null); await mongoose.disconnect(); await mongoServer.stop(); });

  beforeEach(async () => {
    fcm.__setMessaging(null);
    await Promise.all([Restaurant.deleteMany({}), Staff.deleteMany({}), Session.deleteMany({}), StaffDeviceToken.deleteMany({})]);
    const r = await Restaurant.create({
      name: 'Cafe', owner: { name: 'O', email: 'o@x.com', phone: '9', passwordHash: 'x' },
      plan: { tier: 'growth', isActive: true }, flags: { staffApp: true },
    });
    rid = String(r._id);
  });

  const addStaff = async (email) => Staff.create({
    restaurantId: rid, name: email, email, passwordHash: await hashPassword(PW), role: 'kitchen',
  });
  const tokenOf = (res) => decodeURIComponent(res.headers['set-cookie'].find((c) => c.startsWith('rb_auth=')).split(';')[0].slice('rb_auth='.length));
  const login = async (email) => tokenOf(await supertest(app).post('/login').send({ email, password: PW, client: 'staff_app' }));
  const register = (t, token) => supertest(app).post(`/api/v1/restaurants/${rid}/staff-app/me/devices`).set('Authorization', `Bearer ${t}`).send({ token });
  const unregister = (t, token) => supertest(app).delete(`/api/v1/restaurants/${rid}/staff-app/me/devices/${token}`).set('Authorization', `Bearer ${t}`);
  const logout = (t) => supertest(app).post('/api/v1/restaurants/sessions/logout').set('Authorization', `Bearer ${t}`);

  // A device token tied to a real Session row (sendToStaff only pushes to live sessions).
  const mkTok = async (st, token, { revoked = false } = {}) => {
    const sessionId = `h-${token}`;
    await Session.create({ tokenHash: sessionId, userId: st._id, userModel: 'Staff', restaurantId: rid, isRevoked: revoked });
    return StaffDeviceToken.create({ restaurantId: rid, staffId: st._id, sessionId, token });
  };

  const fakeClient = (failures = {}) => {
    const calls = [];
    return {
      calls,
      async sendEachForMulticast(msg) {
        calls.push(msg);
        return { responses: msg.tokens.map((t) => (failures[t] ? { success: false, error: { code: failures[t] } } : { success: true })) };
      },
    };
  };

  test('unconfigured: sendToStaff does not throw and sends nothing', async () => {
    assert.equal(fcm.isFcmConfigured(), false);
    const st = await addStaff('a@x.com');
    await mkTok(st, 't1');
    assert.deepEqual(await fcm.sendToStaff(rid, [st._id], { title: 'T', body: 'B' }), { sent: 0, removed: 0 });
    assert.equal(await StaffDeviceToken.countDocuments({}), 1);
  });

  test('fans out to every token of each staff member, with string-only data', async () => {
    const a = await addStaff('a@x.com'); const b = await addStaff('b@x.com'); const c = await addStaff('c@x.com');
    await mkTok(a, 'a1'); await mkTok(a, 'a2'); await mkTok(b, 'b1'); await mkTok(c, 'c1');
    const fake = fakeClient(); fcm.__setMessaging(fake);
    assert.equal(fcm.isFcmConfigured(), true);
    const res = await fcm.sendToStaff(rid, [a._id, b._id], { title: 'T', body: 'B', data: { n: 5, ok: true } });
    assert.deepEqual(res, { sent: 3, removed: 0 });
    assert.deepEqual([...fake.calls[0].tokens].sort(), ['a1', 'a2', 'b1']);
    assert.deepEqual(fake.calls[0].data, { n: '5', ok: 'true' });
    assert.deepEqual(fake.calls[0].notification, { title: 'T', body: 'B' });
  });

  test('tokens FCM reports dead are deleted; transient failures are kept', async () => {
    const a = await addStaff('a@x.com');
    for (const t of ['ok', 'gone', 'bad', 'flaky']) await mkTok(a, t);
    fcm.__setMessaging(fakeClient({
      gone: 'messaging/registration-token-not-registered',
      bad: 'messaging/invalid-argument',
      flaky: 'messaging/internal-error',
    }));
    const res = await fcm.sendToStaff(rid, [a._id], { title: 'T', body: 'B' });
    assert.deepEqual(res, { sent: 1, removed: 2 });
    assert.deepEqual((await StaffDeviceToken.find({}).lean()).map((d) => d.token).sort(), ['flaky', 'ok']);
  });

  test('a throwing client never throws out of sendToStaff', async () => {
    const a = await addStaff('a@x.com');
    await mkTok(a, 't');
    fcm.__setMessaging({ sendEachForMulticast: async () => { throw new Error('boom'); } });
    assert.deepEqual(await fcm.sendToStaff(rid, [a._id], { title: 'T', body: 'B' }), { sent: 0, removed: 0 });
  });

  test('register stores the token against the calling session; re-register is idempotent', async () => {
    const a = await addStaff('a@x.com');
    const t = await login('a@x.com');
    assert.equal((await register(t, 'tok-1')).status, 200);
    assert.equal((await register(t, 'tok-1')).status, 200);
    const rows = await StaffDeviceToken.find({}).lean();
    assert.equal(rows.length, 1);
    assert.equal(String(rows[0].staffId), String(a._id));
    assert.equal(rows[0].sessionId, (await Session.findOne({}).lean()).tokenHash);
    assert.equal((await register(t, '')).status, 400);
  });

  test('registering a token another staff member holds moves it to the caller', async () => {
    const a = await addStaff('a@x.com'); const b = await addStaff('b@x.com');
    const ta = await login('a@x.com'); const tb = await login('b@x.com');
    await register(ta, 'shared');
    assert.equal((await register(tb, 'shared')).status, 200);
    const rows = await StaffDeviceToken.find({}).lean();
    assert.equal(rows.length, 1);
    assert.equal(String(rows[0].staffId), String(b._id));
    assert.notEqual(String(rows[0].staffId), String(a._id));
  });

  test('delete removes only the caller\'s own token', async () => {
    const a = await addStaff('a@x.com'); await addStaff('b@x.com');
    const ta = await login('a@x.com'); const tb = await login('b@x.com');
    await register(ta, 'mine');
    await unregister(tb, 'mine');
    assert.equal(await StaffDeviceToken.countDocuments({}), 1);
    assert.equal((await unregister(ta, 'mine')).status, 200);
    assert.equal(await StaffDeviceToken.countDocuments({ staffId: a._id }), 0);
  });

  test('routes sit behind the staff-app flag', async () => {
    await addStaff('a@x.com');
    const t = await login('a@x.com');
    await Restaurant.updateOne({ _id: rid }, { $set: { 'flags.staffApp': false } });
    assert.equal((await register(t, 'x')).status, 404);
  });

  test('logout of one session drops only that session\'s tokens; the other phone is still targeted', async () => {
    const a = await addStaff('a@x.com');
    const phone1 = await login('a@x.com');
    await new Promise((r) => setTimeout(r, 1100)); // a JWT minted in the same second is byte-identical: same session hash
    const phone2 = await login('a@x.com');
    await register(phone1, 'dev-1'); await register(phone2, 'dev-2');
    assert.equal((await logout(phone1)).status, 200);
    assert.deepEqual((await StaffDeviceToken.find({}).lean()).map((d) => d.token), ['dev-2']);
    const fake = fakeClient(); fcm.__setMessaging(fake);
    await fcm.sendToStaff(rid, [a._id], { title: 'T', body: 'B' });
    assert.deepEqual(fake.calls[0].tokens, ['dev-2']);
  });

  test('a token of a revoked session is not sent to and is deleted; a live one still sends', async () => {
    const a = await addStaff('a@x.com');
    await mkTok(a, 'live'); await mkTok(a, 'revoked');
    await Session.updateOne({ tokenHash: 'h-revoked' }, { isRevoked: true, revokedAt: new Date() });
    const fake = fakeClient(); fcm.__setMessaging(fake);
    assert.deepEqual(await fcm.sendToStaff(rid, [a._id], { title: 'T', body: 'B' }), { sent: 1, removed: 1 });
    assert.deepEqual(fake.calls[0].tokens, ['live']);
    assert.deepEqual((await StaffDeviceToken.find({}).lean()).map((d) => d.token), ['live']);
  });

  test('a token whose session row is gone (TTL-expired) is deleted, not sent', async () => {
    const a = await addStaff('a@x.com');
    await StaffDeviceToken.create({ restaurantId: rid, staffId: a._id, sessionId: 'no-such-session', token: 'orphan' });
    const fake = fakeClient(); fcm.__setMessaging(fake);
    assert.deepEqual(await fcm.sendToStaff(rid, [a._id], { title: 'T', body: 'B' }), { sent: 0, removed: 1 });
    assert.equal(fake.calls.length, 0);
  });

  test('deactivating the staff member via deactivateStaff stops pushes and drops the tokens', async () => {
    const a = await addStaff('a@x.com');
    const staffCtl = await import('../controllers/staff.controller.js');
    const { requireOwner } = await import('../middleware/auth.middleware.js');
    const app2 = express();
    app2.use(express.json()); app2.use(cookieParser());
    app2.patch('/api/v1/restaurants/:restaurantId/staff/:staffId/deactivate', ...requireOwner, staffCtl.deactivateStaff);
    await mkTok(a, 'dev');
    await Restaurant.updateOne({ _id: rid }, { $set: { 'owner.passwordHash': await hashPassword(PW) } });
    const ownerTok = tokenOf(await supertest(app).post('/login').send({ email: 'o@x.com', password: PW }));
    const d = await supertest(app2).patch(`/api/v1/restaurants/${rid}/staff/${a._id}/deactivate`).set('Authorization', `Bearer ${ownerTok}`);
    assert.equal(d.status, 200);
    // Make the session look live regardless of how deactivate treats sessions: the Staff check alone must stop the push.
    await Session.updateOne({ tokenHash: 'h-dev' }, { isRevoked: false });
    const fake = fakeClient(); fcm.__setMessaging(fake);
    assert.deepEqual(await fcm.sendToStaff(rid, [a._id], { title: 'T', body: 'B' }), { sent: 0, removed: 1 });
    assert.equal(fake.calls.length, 0);
    assert.equal(await StaffDeviceToken.countDocuments({}), 0);
  });

  test('a malformed FIREBASE_SERVICE_ACCOUNT_JSON logs a fixed line with no fragment of the value', async () => {
    const secret = 'SUPER-SECRET-PRIVATE-KEY-FRAGMENT';
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = `{"private_key": "${secret}" oops`;
    const a = await addStaff('a@x.com');
    await mkTok(a, 't');
    const logged = [];
    const orig = console.error;
    console.error = (...args) => logged.push(args.join(' '));
    try {
      assert.deepEqual(await fcm.sendToStaff(rid, [a._id], { title: 'T', body: 'B' }), { sent: 0, removed: 0 });
    } finally { console.error = orig; delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON; }
    assert.deepEqual(logged, ['[fcm] FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON']);
    assert.ok(!logged.join('').includes(secret));
  });

  test('register without a session hash is 401 (not stored as empty)', async () => {
    const { registerDevice } = await import('../controllers/staffApp.controller.js');
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    await registerDevice({ body: { token: 'x' }, params: { restaurantId: rid }, user: { id: String(new mongoose.Types.ObjectId()) } }, res, () => {});
    assert.equal(res.statusCode, 401);
    assert.equal(await StaffDeviceToken.countDocuments({}), 0);
  });
});
