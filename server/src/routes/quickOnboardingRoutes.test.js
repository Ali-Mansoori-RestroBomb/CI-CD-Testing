import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// Exercises the real superadmin router (authenticate → creatorCheck → handler),
// so the gate on the two follow-up routes is tested as mounted, not in isolation.
describe('superadmin follow-up routes: reset-owner-password, table-qrs.pdf', () => {
  let mongoServer, app, Restaurant, Table, Session, AuditLog, supertest, svc, signToken;
  const creatorId = new mongoose.Types.ObjectId().toString();
  const otherId = new mongoose.Types.ObjectId().toString();

  before(async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
    process.env.CLIENT_URL = 'https://app.example.com';
    process.env.PWA_URL = process.env.PWA_URL || 'http://localhost:5174';
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    Session = (await import('../models/Session.js')).default;
    AuditLog = (await import('../models/AuditLog.js')).default;
    await Restaurant.syncIndexes();
    // authenticate() re-reads Admin.isActive for admin tokens, so the token's admin must exist.
    const Admin = (await import('../models/Admin.js')).default;
    await Admin.create([creatorId, otherId].map((id, i) => ({ _id: id, username: `a${i}`, email: `a${i}@rb.com`, displayName: 'Asha', passwordHash: 'h', role: 'sales' })));
    svc = await import('../services/quickOnboarding.service.js');
    ({ signToken } = await import('../services/auth.service.js'));
    const superadminRouter = (await import('./superadmin.routes.js')).default;
    const auth = await import('../controllers/auth.controller.js');
    const { requireOwner } = await import('../middleware/auth.middleware.js');
    supertest = (await import('supertest')).default;
    app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.post('/auth/login', auth.login);
    app.get('/owner/me', ...requireOwner, (_req, res) => res.json({ ok: true }));
    app.use('/superadmin', superadminRouter);
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => {
    await Restaurant.deleteMany({}); await Table.deleteMany({});
    await Session.deleteMany({}); await AuditLog.deleteMany({});
  });

  const tokenFor = (id) => `Bearer ${signToken({ id, role: 'sales', displayName: 'Asha', permissions: ['onboarding'] }, '1h')}`;
  const quick = () => svc.quickCreateRestaurant(
    { restaurantName: 'Sharma Dhaba', tableCount: 2, ownerPhone: '9876543210' },
    { adminId: creatorId },
  );

  test('reset-owner-password: creator gets new one-time password; old stops working; flag set; sessions revoked; audit clean', async () => {
    const { restaurant, password: oldPw } = await quick();
    // Owner signs in and sets their own password, so the flag is false before the reset.
    const owner = supertest.agent(app);
    assert.equal((await owner.post('/auth/login').send({ email: '9876543210', password: oldPw })).status, 200);
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'owner.mustChangePassword': false } });
    assert.equal((await owner.get('/owner/me')).status, 200);

    const res = await supertest(app)
      .post(`/superadmin/restaurants/${restaurant._id}/reset-owner-password`)
      .set('Authorization', tokenFor(creatorId));
    assert.equal(res.status, 200);
    assert.equal(res.headers['cache-control'], 'no-store');
    const { credentials, tables, restaurant: r } = res.body;
    assert.equal(String(r._id), String(restaurant._id));
    assert.equal(r.name, 'Sharma Dhaba');
    assert.ok(r.slug);
    assert.equal(r.owner, undefined);
    assert.equal(tables.count, 2);
    assert.equal(tables.qrPdfUrl, `/api/v1/superadmin/restaurants/${restaurant._id}/table-qrs.pdf`);
    assert.equal(credentials.loginId, '9876543210');
    assert.equal(credentials.shownOnce, true);
    assert.equal(credentials.loginUrl, 'https://app.example.com/login?u=9876543210');
    assert.match(credentials.password, /-\d{2}$/);
    assert.notEqual(credentials.password, oldPw);

    const stored = await Restaurant.findById(restaurant._id).lean();
    assert.equal(stored.owner.mustChangePassword, true);
    assert.notEqual(stored.owner.passwordHash, credentials.password);

    assert.equal((await owner.get('/owner/me')).status, 401, 'existing owner session must be revoked');
    assert.equal((await supertest(app).post('/auth/login').send({ email: '9876543210', password: oldPw })).status, 401);
    const relog = await supertest(app).post('/auth/login').send({ email: '9876543210', password: credentials.password });
    assert.equal(relog.status, 200);
    assert.equal(relog.body.mustChangePassword, true);

    const audits = await AuditLog.find({ action: 'restaurant.owner_password_reset' }).lean();
    assert.equal(audits.length, 1);
    assert.equal(String(audits[0].targetId), String(restaurant._id));
    assert.ok(!JSON.stringify(await AuditLog.find().lean()).includes(credentials.password));
  });

  test('reset-owner-password: a non-creator onboarding admin gets 403 and nothing changes', async () => {
    const { restaurant, password } = await quick();
    const before = (await Restaurant.findById(restaurant._id).lean()).owner.passwordHash;
    const res = await supertest(app)
      .post(`/superadmin/restaurants/${restaurant._id}/reset-owner-password`)
      .set('Authorization', tokenFor(otherId));
    assert.equal(res.status, 403);
    assert.equal((await Restaurant.findById(restaurant._id).lean()).owner.passwordHash, before);
    assert.equal((await supertest(app).post('/auth/login').send({ email: '9876543210', password })).status, 200);
    assert.equal(await AuditLog.countDocuments({ action: 'restaurant.owner_password_reset' }), 0);
  });

  test('reset-owner-password: 404 for an unknown store (restaurants holder)', async () => {
    const tok = `Bearer ${signToken({ id: otherId, role: 'support', permissions: ['restaurants'] }, '1h')}`;
    const res = await supertest(app)
      .post(`/superadmin/restaurants/${new mongoose.Types.ObjectId()}/reset-owner-password`)
      .set('Authorization', tok);
    assert.equal(res.status, 404);
  });

  test('table-qrs.pdf: creator gets a PDF; non-creator 403', async () => {
    const { restaurant } = await quick();
    const ok = await supertest(app)
      .get(`/superadmin/restaurants/${restaurant._id}/table-qrs.pdf`)
      .set('Authorization', tokenFor(creatorId))
      .buffer(true)
      .parse((r, cb) => { const chunks = []; r.on('data', (c) => chunks.push(c)); r.on('end', () => cb(null, Buffer.concat(chunks))); });
    assert.equal(ok.status, 200);
    assert.match(ok.headers['content-type'], /^application\/pdf/);
    assert.equal(ok.body.subarray(0, 4).toString(), '%PDF');
    const denied = await supertest(app)
      .get(`/superadmin/restaurants/${restaurant._id}/table-qrs.pdf`)
      .set('Authorization', tokenFor(otherId));
    assert.equal(denied.status, 403);
  });
});
