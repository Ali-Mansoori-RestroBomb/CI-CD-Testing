import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('quick onboarding controller', () => {
  let mongoServer, app, Restaurant, AuditLog, supertest;
  before(async () => {
    process.env.CLIENT_URL = 'https://app.example.com';
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    AuditLog = (await import('../models/AuditLog.js')).default;
    await Restaurant.syncIndexes();
    const ctrl = await import('./quickOnboarding.controller.js');
    const { injectAuditHelper } = await import('../middleware/adminAudit.middleware.js');
    supertest = (await import('supertest')).default;
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = { id: new mongoose.Types.ObjectId().toString(), role: 'sales', displayName: 'Asha', permissions: ['onboarding'] }; next(); });
    app.use(injectAuditHelper);
    app.post('/quick', ctrl.quickCreate);
    app.get('/quick/:id/status', ctrl.quickStatus);
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Restaurant.deleteMany({}); await AuditLog.deleteMany({}); });

  test('201 with one-time credentials; audit has no password', async () => {
    const res = await supertest(app).post('/quick').send({ restaurantName: 'Sharma Dhaba', tableCount: 3, ownerPhone: '9876543210' });
    assert.equal(res.status, 201);
    const { credentials, tables, restaurant } = res.body;
    assert.equal(credentials.loginId, '9876543210');
    assert.equal(credentials.shownOnce, true);
    assert.equal(credentials.loginUrl, 'https://app.example.com/login?u=9876543210');
    assert.equal(tables.count, 3);
    assert.equal(tables.qrPdfUrl, `/api/v1/superadmin/restaurants/${restaurant._id}/table-qrs.pdf`);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.ok(restaurant._id);
    assert.equal(restaurant.owner, undefined, 'owner subdoc (with hash) must not be returned');
    const audits = await AuditLog.find().lean();
    assert.equal(audits.length, 1);
    assert.equal(audits[0].action, 'restaurant.quick_created');
    assert.ok(!JSON.stringify(audits).includes(credentials.password));
  });

  test('email given → loginId is the email', async () => {
    const res = await supertest(app).post('/quick').send({ restaurantName: 'Two', tableCount: 1, ownerPhone: '9876543210', ownerEmail: 'A@X.com' });
    assert.equal(res.body.credentials.loginId, 'a@x.com');
  });

  test('double submit → second is 409, one store exists', async () => {
    const body = { restaurantName: 'Dup', tableCount: 2, ownerPhone: '9123456789' };
    const [a, b] = await Promise.all([supertest(app).post('/quick').send(body), supertest(app).post('/quick').send(body)]);
    const statuses = [a.status, b.status].sort();
    assert.deepEqual(statuses, [201, 409]);
    assert.equal(await Restaurant.countDocuments(), 1);
  });

  test('400 maps from service error with code passthrough', async () => {
    const res = await supertest(app).post('/quick').send({ restaurantName: 'X', tableCount: 2, ownerPhone: '9876543210' });
    assert.equal(res.status, 400);
    assert.ok(res.body.error);
  });

  test('status never contains password and 404s for unknown id', async () => {
    const created = await supertest(app).post('/quick').send({ restaurantName: 'Status Cafe', tableCount: 1, ownerPhone: '9988776655' });
    const s = await supertest(app).get(`/quick/${created.body.restaurant._id}/status`);
    assert.equal(s.status, 200);
    assert.ok(!JSON.stringify(s.body).includes(created.body.credentials.password));
    const missing = await supertest(app).get(`/quick/${new mongoose.Types.ObjectId()}/status`);
    assert.equal(missing.status, 404);
  });
});
