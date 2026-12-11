// requireChotu + GET /chotu/tier. 404 (not 403) while the flag is off, and the
// outlet check runs first so the status code is not a cross-tenant oracle.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

let mongod, app, Restaurant, Staff, Session, signToken, routeHandlerNames;
let on, offR;

before(async () => {
  process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
  process.env.JWT_SECRET = 'x'.repeat(40);
  mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongod.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  Staff = (await import('../models/Staff.js')).default;
  Session = (await import('../models/Session.js')).default;
  ({ signToken } = await import('../services/auth.service.js'));
  ({ routeHandlerNames } = await import('../config/routeCoverage.js'));
  app = (await import('../app.js')).default;
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

const mk = (name, flags) => Restaurant.create({
  name,
  slug: `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@test.com`, phone: '0', passwordHash: 'h' },
  plan: { tier: 'growth', isActive: true },
  flags,
});

const hashOf = (jwt) => crypto.createHash('sha256').update(jwt).digest('hex');

async function ownerToken(rest) {
  const jwt = signToken({ id: String(rest._id), restaurantId: String(rest._id), role: 'owner', email: rest.owner.email });
  await Session.create({ userId: rest._id, userModel: 'Restaurant', restaurantId: rest._id, tokenHash: hashOf(jwt) });
  return jwt;
}

async function staffToken(role, rest) {
  const staff = await Staff.create({
    restaurantId: rest._id,
    email: `${role}-${Math.random().toString(36).slice(2)}@test.com`,
    passwordHash: 'unused', name: role, role,
  });
  const jwt = signToken({ id: String(staff._id), role, restaurantId: String(rest._id), email: staff.email });
  await Session.create({ userId: staff._id, userModel: 'Staff', restaurantId: rest._id, tokenHash: hashOf(jwt) });
  return jwt;
}

const url = (r) => `/api/v1/restaurants/${r._id}/chotu/tier`;
const get = (r, jwt) => request(app).get(url(r)).set('Authorization', `Bearer ${jwt}`);

beforeEach(async () => {
  await Promise.all([Restaurant, Staff, Session].map((M) => M.deleteMany({})));
  on = await mk('on', { chotuNotes: true });
  offR = await mk('off', {});
});

describe('GET /chotu/tier', () => {
  test('404 when the flag is off', async () => {
    const res = await get(offR, await ownerToken(offR));
    assert.equal(res.status, 404);
  });

  test('200 with the tier when on (owner and manager)', async () => {
    const o = await get(on, await ownerToken(on));
    assert.equal(o.status, 200);
    assert.deepEqual(o.body, { tier: 'full' });
    const m = await get(on, await staffToken('manager', on));
    assert.equal(m.status, 200);
  });

  test('starter outlet gets light', async () => {
    await Restaurant.updateOne({ _id: on._id }, { $set: { 'plan.tier': 'starter' } });
    const res = await get(on, await ownerToken(on));
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { tier: 'light' });
  });

  test('cross-tenant is 403 before the flag is read', async () => {
    const res = await get(on, await ownerToken(offR));
    assert.equal(res.status, 403);
    const res2 = await get(offR, await ownerToken(on));
    assert.equal(res2.status, 403);
  });

  test('cashier and kitchen are refused', async () => {
    for (const role of ['cashier', 'kitchen']) {
      const res = await get(on, await staffToken(role, on));
      assert.equal(res.status, 403, role);
    }
  });

  test('no token is 401', async () => {
    const res = await request(app).get(url(on));
    assert.equal(res.status, 401);
  });

  test('route carries the gate in order', () => {
    const chain = routeHandlerNames(app, '/api/v1/restaurants/:restaurantId/chotu/tier', 'get');
    assert.ok(chain, 'route not mounted');
    assert.ok(chain.includes('requireOutletMatch'));
    assert.ok(chain.includes('requireChotu'));
    assert.ok(chain.indexOf('requireOutletMatch') < chain.indexOf('requireChotu'));
  });
});
