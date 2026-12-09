// A staff login now carries their display name — into the JWT, the login
// response, and req.user on every later request — so a printed bill can name
// the captain who punched it, and the POS header can show who's signed in.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);

let mongod, Staff, Session, Restaurant, authCtrl, hashPassword, verifyToken;

before(async () => {
  mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongod.getUri());
  Staff = (await import('../../models/Staff.js')).default;
  Session = (await import('../../models/Session.js')).default;
  Restaurant = (await import('../../models/Restaurant.js')).default;
  authCtrl = await import('../auth.controller.js');
  ({ hashPassword, verifyToken } = await import('../../services/auth.service.js'));
  await Staff.syncIndexes();
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Promise.all([Staff.deleteMany({}), Session.deleteMany({}), Restaurant.deleteMany({})]); });

const mkRes = () => ({
  code: 200, body: null, cookies: [],
  status(c) { this.code = c; return this; },
  json(b) { this.body = b; return this; },
  cookie(...a) { this.cookies.push(a); return this; },
  clearCookie() { return this; },
});
const throwNext = (e) => { throw e; };
const loginReq = (body) => ({ body, headers: {}, ip: '1.1.1.1' });

test('a captain login returns their name and it decodes back out of the issued token', async () => {
  const restaurant = await Restaurant.create({
    name: 'Jalaram-shaped test outlet',
    owner: { name: 'O', email: 'owner@x.com', phone: '9000000000', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
  });
  await Staff.create({
    restaurantId: restaurant._id, email: 'ravi@x.com', role: 'captain', name: 'Ravi Captain',
    passwordHash: await hashPassword('captain-pass'),
  });

  const res = mkRes();
  await authCtrl.login(loginReq({ email: 'ravi@x.com', password: 'captain-pass' }), res, throwNext);

  assert.equal(res.code, 200, JSON.stringify(res.body));
  assert.equal(res.body.user.name, 'Ravi Captain', 'name missing from the login response');

  const token = res.cookies.find((c) => c[0] === 'rb_auth')?.[1];
  assert.ok(token, 'auth cookie was not set');
  const decoded = verifyToken(token);
  assert.equal(decoded.name, 'Ravi Captain', 'name missing from the issued JWT');
});

test('a staff member with no name set on the Staff doc logs in fine, name comes back null', async () => {
  const restaurant = await Restaurant.create({
    name: 'Nameless Cafe',
    owner: { name: 'O', email: 'owner2@x.com', phone: '9000000001', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
  });
  await Staff.create({
    restaurantId: restaurant._id, email: 'noname@x.com', role: 'cashier',
    passwordHash: await hashPassword('no-name-pass'),
  });

  const res = mkRes();
  await authCtrl.login(loginReq({ email: 'noname@x.com', password: 'no-name-pass' }), res, throwNext);

  assert.equal(res.code, 200, JSON.stringify(res.body));
  assert.equal(res.body.user.name, null);
});
