import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';

// Ruling R29: the 30-day staff-app token is scoped to the staff app's own
// routes and the dashboard endpoints the app calls. On anything else it is a
// 403, so a token lifted off a phone is not a month-long dashboard login.
describe('staff-app token scope', () => {
  let mongoServer, app, Restaurant, Staff, Session, supertest, hashPassword, rid;
  const PW = 'staff-pass-123';

  before(async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Staff = (await import('../models/Staff.js')).default;
    Session = (await import('../models/Session.js')).default;
    ({ hashPassword } = await import('../services/auth.service.js'));
    const auth = await import('../controllers/auth.controller.js');
    const { authenticate } = await import('./auth.middleware.js');
    supertest = (await import('supertest')).default;
    app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.post('/login', auth.login);
    // Every path reaches authenticate and, if it passes, answers 200.
    app.use('/api/v1', authenticate, (req, res) => res.json({ ok: true }));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Staff.deleteMany({}), Session.deleteMany({})]);
    rid = String((await Restaurant.create({
      name: 'Cafe', owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
      plan: { tier: 'growth', isActive: true }, flags: { staffApp: true, hrms: true, ops: true },
    }))._id);
    await Staff.create({ restaurantId: rid, name: 'Mona', email: 'mona@x.com', role: 'manager', passwordHash: await hashPassword(PW) });
  });

  const tokenOf = (res) => decodeURIComponent(res.headers['set-cookie'].find((c) => c.startsWith('rb_auth=')).split(';')[0].slice('rb_auth='.length));
  const login = async (extra = {}) => tokenOf(await supertest(app).post('/login').send({ email: 'mona@x.com', password: PW, ...extra }));
  const hit = (token, method, p) => supertest(app)[method](p).set('Authorization', `Bearer ${token}`);

  test('the app login carries app: "staff"; the dashboard login does not', async () => {
    assert.equal(jwt.decode(await login({ client: 'staff_app' })).app, 'staff');
    assert.equal(jwt.decode(await login()).app, undefined);
  });

  test('an app token on a dashboard-only route is 403 with the staff-app copy', async () => {
    const tok = await login({ client: 'staff_app' });
    for (const p of [
      `/api/v1/restaurants/${rid}/orders`,
      `/api/v1/restaurants/${rid}/orders/today-summary`,
      `/api/v1/restaurants/${rid}/expenses`,
      `/api/v1/restaurants/${rid}/hr/people`,
      `/api/v1/restaurants/${rid}/hr/attendance/2026-10-01/reopen`,
      `/api/v1/restaurants/${rid}/ops/rules`,
      '/api/v1/restaurants/me',
    ]) {
      const r = await hit(tok, 'get', p);
      assert.equal(r.status, 403, p);
      assert.deepEqual(r.body, { error: 'This sign-in only works in the staff app' }, p);
    }
  });

  test('an app token passes on every family the app calls', async () => {
    const tok = await login({ client: 'staff_app' });
    for (const [m, p] of [
      ['get', `/api/v1/restaurants/${rid}/staff-app/me`],
      ['post', `/api/v1/restaurants/${rid}/staff-app/team/abc/mark`],
      ['get', `/api/v1/restaurants/${rid}/ops/today`],
      ['post', `/api/v1/restaurants/${rid}/ops/runs/r1/entries/t1`],
      ['post', `/api/v1/restaurants/${rid}/ops/photo`],
      ['get', `/api/v1/restaurants/${rid}/ops/tasks?date=2026-10-01`],
      ['post', `/api/v1/restaurants/${rid}/ops/tasks`],
      ['patch', `/api/v1/restaurants/${rid}/ops/tasks/t1`],
      ['post', `/api/v1/restaurants/${rid}/ops/tasks/t1/submit`],
      ['post', `/api/v1/restaurants/${rid}/ops/tasks/t1/review`],
      ['get', `/api/v1/restaurants/${rid}/ops/cases`],
      ['post', `/api/v1/restaurants/${rid}/ops/cases/c1/decide`],
      ['get', `/api/v1/restaurants/${rid}/staff/names`],
      ['get', `/api/v1/restaurants/${rid}/hr/attendance/2026-10-01`],
      ['patch', `/api/v1/restaurants/${rid}/hr/attendance/2026-10-01`],
      ['post', '/api/v1/restaurants/sessions/logout'],
    ]) {
      assert.equal((await hit(tok, m, p)).status, 200, `${m} ${p}`);
    }
  });

  test('the sessions allowance is exactly logout — nothing else mounted under restaurants/sessions', async () => {
    const tok = await login({ client: 'staff_app' });
    for (const [m, p] of [
      ['post', '/api/v1/restaurants/sessions/offline/replay'],
      ['get', '/api/v1/restaurants/sessions'],
      ['get', '/api/v1/restaurants/sessions/logout/extra'],
      ['get', '/api/v1/auth/me'],
      ['get', '/api/v1/auth/socket-token'],
    ]) {
      assert.equal((await hit(tok, m, p)).status, 403, `${m} ${p}`);
    }
    // case-insensitive, query-stripped, trailing-slash tolerant
    for (const p of ['/api/v1/restaurants/Sessions/Logout/', '/api/v1/restaurants/sessions/logout?x=1']) {
      assert.equal((await hit(tok, 'post', p)).status, 200, p);
    }
  });

  test('a dashboard token is unaffected', async () => {
    const tok = await login();
    assert.equal((await hit(tok, 'get', `/api/v1/restaurants/${rid}/orders`)).status, 200);
    assert.equal((await hit(tok, 'get', `/api/v1/restaurants/${rid}/hr/people`)).status, 200);
    assert.equal((await hit(tok, 'post', '/api/v1/restaurants/sessions/offline/replay')).status, 200);
    assert.equal((await hit(tok, 'get', '/api/v1/auth/me')).status, 200);
  });
});
