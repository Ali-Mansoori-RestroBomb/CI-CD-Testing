// /chotu/prefs: per-person preferences, keyed by (outlet, req.user.id).
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

let mongod, app, Restaurant, Staff, Session, ChotuPrefs, signToken;
let on;

before(async () => {
  process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
  process.env.JWT_SECRET = 'x'.repeat(40);
  mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongod.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  Staff = (await import('../models/Staff.js')).default;
  Session = (await import('../models/Session.js')).default;
  ChotuPrefs = (await import('../models/ChotuPrefs.js')).default;
  ({ signToken } = await import('../services/auth.service.js'));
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
async function managerToken(rest) {
  const staff = await Staff.create({
    restaurantId: rest._id, email: `m-${Math.random().toString(36).slice(2)}@test.com`,
    passwordHash: 'unused', name: 'm', role: 'manager',
  });
  const jwt = signToken({ id: String(staff._id), role: 'manager', restaurantId: String(rest._id), email: staff.email });
  await Session.create({ userId: staff._id, userModel: 'Staff', restaurantId: rest._id, tokenHash: hashOf(jwt) });
  return { jwt, staff };
}
const base = (r) => `/api/v1/restaurants/${r._id}/chotu/prefs`;
const auth = (req, jwt) => req.set('Authorization', `Bearer ${jwt}`);

beforeEach(async () => {
  await Promise.all([Restaurant, Staff, Session, ChotuPrefs].map((M) => M.deleteMany({})));
  on = await mk('on', { chotuNotes: true });
});

const patch = (jwt, body) => auth(request(app).patch(base(on)).send(body), jwt);

describe('/chotu/prefs', () => {
  test('first GET creates defaults', async () => {
    const jwt = await ownerToken(on);
    const res = await auth(request(app).get(base(on)), jwt);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { prefs: {
      whatsapp: true, volume: 'normal', lang: 'hinglish',
      quietHours: { start: null, end: null }, mutedTopics: [],
    } });
  });

  test('PATCH whatsapp false and volume less persists', async () => {
    const jwt = await ownerToken(on);
    const p = await patch(jwt, { whatsapp: false, volume: 'less' });
    assert.equal(p.status, 200);
    const g = await auth(request(app).get(base(on)), jwt);
    assert.equal(g.body.prefs.whatsapp, false);
    assert.equal(g.body.prefs.volume, 'less');
  });

  test('quietHours validation', async () => {
    const jwt = await ownerToken(on);
    assert.equal((await patch(jwt, { quietHours: { start: '23:00' } })).status, 400);
    assert.equal((await patch(jwt, { quietHours: { start: '24:00', end: '07:00' } })).status, 400);
    const ok = await patch(jwt, { quietHours: { start: '23:00', end: '07:00' } });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body.prefs.quietHours, { start: '23:00', end: '07:00' });
    const clr = await patch(jwt, { quietHours: { start: null, end: null } });
    assert.equal(clr.status, 200);
  });

  test('unknown / identity keys and bad bodies are 400', async () => {
    const jwt = await ownerToken(on);
    for (const body of [{ staffId: String(on._id) }, { restaurantId: String(on._id) }, { foo: 1 },
      { whatsapp: 'true' }, { volume: 'loud' }, { lang: 'fr' }, []]) {
      assert.equal((await patch(jwt, body)).status, 400, JSON.stringify(body));
    }
    for (const raw of ['[]', 'null']) {
      const res = await auth(request(app).patch(base(on)).set('Content-Type', 'application/json').send(raw), jwt);
      assert.equal(res.status, 400, raw);
    }
  });

  test('mutedTopics: 21 entries and empty strings are 400, 20 ok', async () => {
    const jwt = await ownerToken(on);
    assert.equal((await patch(jwt, { mutedTopics: Array.from({ length: 21 }, (_, i) => `t${i}`) })).status, 400);
    assert.equal((await patch(jwt, { mutedTopics: ['a', ''] })).status, 400);
    assert.equal((await patch(jwt, { mutedTopics: [1] })).status, 400);
    const ok = await patch(jwt, { mutedTopics: Array.from({ length: 20 }, (_, i) => `t${i}`) });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.prefs.mutedTopics.length, 20);
  });

  test('owner and manager prefs are independent', async () => {
    const oj = await ownerToken(on);
    const { jwt } = await managerToken(on);
    assert.equal((await patch(jwt, { whatsapp: false, lang: 'en' })).status, 200);
    const o = await auth(request(app).get(base(on)), oj);
    assert.equal(o.body.prefs.whatsapp, true);
    assert.equal(o.body.prefs.lang, 'hinglish');
  });

  test('flag off is 404', async () => {
    const off = await mk('off', { chotuNotes: false });
    assert.equal((await auth(request(app).get(base(off)), await ownerToken(off))).status, 404);
  });
});
