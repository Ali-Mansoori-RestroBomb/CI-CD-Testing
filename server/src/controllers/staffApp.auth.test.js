import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('staff app: login, gate and /me', () => {
  let mongoServer, app, Restaurant, Staff, Session, supertest, hashPassword;
  let rid, otherRid;
  const PW = 'staff-pass-123';

  before(async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Staff = (await import('../models/Staff.js')).default;
    Session = (await import('../models/Session.js')).default;
    ({ hashPassword } = await import('../services/auth.service.js'));
    const auth = await import('./auth.controller.js');
    const staffCtl = await import('./staff.controller.js');
    const { requireOwner } = await import('../middleware/auth.middleware.js');
    const staffAppRoutes = (await import('../routes/staffApp.routes.js')).default;
    supertest = (await import('supertest')).default;
    app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.post('/login', auth.login);
    app.patch('/api/v1/restaurants/:restaurantId/staff/:staffId/deactivate', ...requireOwner, staffCtl.deactivateStaff);
    app.use('/api/v1/restaurants', staffAppRoutes);
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  const mkRestaurant = (flags, tag) => Restaurant.create({
    name: `Cafe ${tag}`,
    owner: { name: 'O', email: `o-${tag}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
    flags,
  });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Staff.deleteMany({}), Session.deleteMany({})]);
    const r = await mkRestaurant({ staffApp: true, hrms: true, ops: true }, 'a');
    const o = await mkRestaurant({ staffApp: true }, 'b');
    rid = String(r._id); otherRid = String(o._id);
  });

  const addStaff = async (role, email = `${role}@x.com`) => Staff.create({
    restaurantId: rid, name: `N ${role}`, email, passwordHash: await hashPassword(PW), role,
  });
  const tokenOf = (res) => decodeURIComponent(res.headers['set-cookie'].find((c) => c.startsWith('rb_auth=')).split(';')[0].slice('rb_auth='.length));
  const login = (email, extra = {}) => supertest(app).post('/login').send({ email, password: PW, ...extra });
  const me = (token, id = rid) => supertest(app).get(`/api/v1/restaurants/${id}/staff-app/me`).set('Authorization', `Bearer ${token}`);

  test('client:staff_app login issues a 30-day token; plain login stays at 24h', async () => {
    await addStaff('kitchen');
    const app30 = await login('kitchen@x.com', { client: 'staff_app' });
    assert.equal(app30.status, 200);
    const c = jwt.decode(tokenOf(app30));
    assert.equal(c.exp - c.iat, 30 * 86400);
    assert.match(app30.headers['set-cookie'][0], /Max-Age=2592000|Expires=/);
    assert.equal(await Session.countDocuments({ userModel: 'Staff' }), 1);

    const plain = await login('kitchen@x.com');
    const p = jwt.decode(tokenOf(plain));
    assert.equal(p.exp - p.iat, 24 * 3600);
  });

  test('owner login with client:staff_app is refused with the exact copy', async () => {
    const hash = await hashPassword(PW);
    await Restaurant.updateOne({ _id: rid }, { $set: { 'owner.passwordHash': hash } });
    const res = await login('o-a@x.com', { client: 'staff_app' });
    assert.equal(res.status, 403);
    assert.equal(res.body.error, 'This app is for team members — use the dashboard');
    assert.equal(await Session.countDocuments({}), 0);
  });

  test('/me returns identity, sections and grace; kitchen is not a manager, supervisor is', async () => {
    await addStaff('kitchen'); await addStaff('supervisor');
    const k = await login('kitchen@x.com', { client: 'staff_app' });
    const km = await me(tokenOf(k));
    assert.equal(km.status, 200);
    assert.equal(km.body.role, 'kitchen');
    assert.equal(km.body.isManager, false);
    assert.equal(km.body.name, 'N kitchen');
    assert.deepEqual(km.body.sections, { hr: true, ops: true, opsIncentives: false });
    assert.equal(km.body.grace, 10);
    const s = await login('supervisor@x.com', { client: 'staff_app' });
    assert.equal((await me(tokenOf(s))).body.isManager, true);
  });

  test('sections.hr needs the hr plan feature too; sections.ops follows flags.ops', async () => {
    await addStaff('kitchen');
    await Restaurant.updateOne({ _id: rid }, { $set: { 'flags.ops': false, 'plan.tier': 'starter' } });
    const t = tokenOf(await login('kitchen@x.com', { client: 'staff_app' }));
    const res = await me(t);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.sections, { hr: false, ops: false, opsIncentives: false });
  });

  test('sections.opsIncentives needs flags.opsIncentives AND flags.ops', async () => {
    await addStaff('kitchen');
    const t = tokenOf(await login('kitchen@x.com', { client: 'staff_app' }));
    await Restaurant.updateOne({ _id: rid }, { $set: { 'flags.opsIncentives': true } });
    assert.equal((await me(t)).body.sections.opsIncentives, true);
    await Restaurant.updateOne({ _id: rid }, { $set: { 'flags.ops': false } });
    assert.equal((await me(t)).body.sections.opsIncentives, false);
  });

  test('flag off is 404; another outlet is 403 before the flag check', async () => {
    await addStaff('kitchen');
    const t = tokenOf(await login('kitchen@x.com', { client: 'staff_app' }));
    await Restaurant.updateOne({ _id: rid }, { $set: { 'flags.staffApp': false } });
    assert.equal((await me(t)).status, 404);
    await Restaurant.updateOne({ _id: otherRid }, { $set: { 'flags.staffApp': false } });
    assert.equal((await me(t, otherRid)).status, 403);
  });

  test('owner, group and kiosk principals are refused', async () => {
    const sign = (claims) => jwt.sign(claims, process.env.JWT_SECRET, { expiresIn: '1h' });
    const { createHash } = await import('crypto');
    const mk = async (claims) => {
      const token = sign(claims);
      await Session.create({ tokenHash: createHash('sha256').update(token).digest('hex'), userId: new mongoose.Types.ObjectId(), userModel: 'Staff', restaurantId: rid });
      return token;
    };
    const owner = await mk({ id: rid, restaurantId: rid, role: 'owner' });
    assert.equal((await me(owner)).status, 403);
    const acting = await mk({ id: rid, restaurantId: rid, role: 'owner', actingAs: 'group', groupId: String(new mongoose.Types.ObjectId()) });
    assert.equal((await me(acting)).status, 403);
    const kiosk = await mk({ id: 'k1', restaurantId: rid, role: 'hr_kiosk' });
    assert.equal((await me(kiosk)).status, 403);
    const groupStaff = await mk({ id: String(new mongoose.Types.ObjectId()), restaurantId: rid, role: 'manager', groupId: String(new mongoose.Types.ObjectId()) });
    assert.equal((await me(groupStaff)).status, 403);
  });

  test('deactivating the staff member makes /me 401', async () => {
    const st = await addStaff('kitchen');
    const t = tokenOf(await login('kitchen@x.com', { client: 'staff_app' }));
    assert.equal((await me(t)).status, 200);
    await Restaurant.updateOne({ _id: rid }, { $set: { 'owner.passwordHash': await hashPassword(PW) } });
    const ownerTok = tokenOf(await login('o-a@x.com'));
    const d = await supertest(app).patch(`/api/v1/restaurants/${rid}/staff/${st._id}/deactivate`).set('Authorization', `Bearer ${ownerTok}`);
    assert.equal(d.status, 200);
    assert.equal((await me(t)).status, 401);
  });
});
