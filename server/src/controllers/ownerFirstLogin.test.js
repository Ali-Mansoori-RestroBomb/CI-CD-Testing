import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('owner first login', () => {
  let mongoServer, app, Restaurant, supertest, svc;
  before(async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    await Restaurant.syncIndexes();
    svc = await import('../services/quickOnboarding.service.js');
    const auth = await import('./auth.controller.js');
    const { requireOwner } = await import('../middleware/auth.middleware.js');
    supertest = (await import('supertest')).default;
    app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.post('/login', auth.login);
    app.post('/owner/set-password', ...requireOwner, auth.setOwnerPassword);
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Restaurant.deleteMany({}); });

  async function quick(o = {}) {
    return svc.quickCreateRestaurant({ restaurantName: 'Sharma', tableCount: 2, ownerPhone: '9876543210', ...o }, { adminId: new mongoose.Types.ObjectId() });
  }

  test('formatted phone logs in; signals set; firstOwnerLoginAt stamped once', async () => {
    const { restaurant, password } = await quick();
    const res = await supertest(app).post('/login').send({ email: '+91 98765-43210', password });
    assert.equal(res.status, 200);
    assert.equal(res.body.mustChangePassword, true);
    assert.equal(res.body.quickOnboardingPending, true);
    const first = (await Restaurant.findById(restaurant._id).lean()).onboarding.firstOwnerLoginAt;
    assert.ok(first);
    await supertest(app).post('/login').send({ email: '9876543210', password });
    const again = (await Restaurant.findById(restaurant._id).lean()).onboarding.firstOwnerLoginAt;
    assert.equal(String(again), String(first));
  });

  test('second store on same phone logs in by its email', async () => {
    await quick();
    const { password } = await quick({ restaurantName: 'Two', ownerEmail: 'two@x.com' });
    const res = await supertest(app).post('/login').send({ email: 'two@x.com', password });
    assert.equal(res.status, 200);
  });

  test('set-password clears the flag and accepts an email; skip keeps it', async () => {
    const { password } = await quick();
    const agent = supertest.agent(app);
    await agent.post('/login').send({ email: '9876543210', password });
    const short = await agent.post('/owner/set-password').send({ newPassword: 'short' });
    assert.equal(short.status, 400);
    const ok = await agent.post('/owner/set-password').send({ newPassword: 'a-good-pass-1', email: 'me@x.com' });
    assert.equal(ok.status, 200);
    const relog = await supertest(app).post('/login').send({ email: 'me@x.com', password: 'a-good-pass-1' });
    assert.equal(relog.status, 200);
    assert.equal(relog.body.mustChangePassword, false);
  });

  test('set-password after the flag is cleared requires the current password', async () => {
    const { password } = await quick();
    const agent = supertest.agent(app);
    await agent.post('/login').send({ email: '9876543210', password });
    const first = await agent.post('/owner/set-password').send({ newPassword: 'first-pass-1' });
    assert.equal(first.status, 200);
    // Flag is now false: a stolen cookie / counter tablet must not replace it.
    const missing = await agent.post('/owner/set-password').send({ newPassword: 'hijack-pass-1' });
    assert.equal(missing.status, 400);
    const wrong = await agent.post('/owner/set-password').send({ newPassword: 'hijack-pass-1', currentPassword: 'nope-nope' });
    assert.equal(wrong.status, 401);
    const still = await supertest(app).post('/login').send({ email: '9876543210', password: 'first-pass-1' });
    assert.equal(still.status, 200, 'refused attempts must not change the password');
    const ok = await agent.post('/owner/set-password').send({ newPassword: 'second-pass-1', currentPassword: 'first-pass-1' });
    assert.equal(ok.status, 200);
    const relog = await supertest(app).post('/login').send({ email: '9876543210', password: 'second-pass-1' });
    assert.equal(relog.status, 200);
  });

  test('set-password while the flag is true needs no current password', async () => {
    const { password } = await quick();
    const agent = supertest.agent(app);
    await agent.post('/login').send({ email: '9876543210', password });
    const ok = await agent.post('/owner/set-password').send({ newPassword: 'fresh-pass-1' });
    assert.equal(ok.status, 200);
  });

  test('set-password email clash is case-insensitive', async () => {
    const { hashPassword } = await import('../services/auth.service.js');
    await Restaurant.create({ name: 'Other', slug: 'other', owner: { name: 'o', email: 'Taken@X.com', phone: '9000000002', passwordHash: await hashPassword('pw-123456') }, plan: { tier: 'starter' } });
    const { password } = await quick();
    const agent = supertest.agent(app);
    await agent.post('/login').send({ email: '9876543210', password });
    const res = await agent.post('/owner/set-password').send({ newPassword: 'fresh-pass-1', email: 'taken@x.com' });
    assert.equal(res.status, 409);
  });

  test('self-registered owner gets mustChangePassword false', async () => {
    const { hashPassword } = await import('../services/auth.service.js');
    await Restaurant.create({ name: 'S', slug: 's', owner: { name: 'o', email: 's@x.com', phone: '9000000001', passwordHash: await hashPassword('pw-123456') }, plan: { tier: 'starter' } });
    const res = await supertest(app).post('/login').send({ email: 's@x.com', password: 'pw-123456' });
    assert.equal(res.body.mustChangePassword, false);
    assert.equal(res.body.quickOnboardingPending, false);
  });
});
