// /chotu/days: the mood calendar's history (B7.1, #214).
//
// The notebook draws a ring for a day Chotu scored himself and fills it for a day
// the person answered. /today carries only today, so the calendar needs its own
// window — and a reply is PER PERSON: the owner's 4 is not the manager's.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

let mongod, app, Restaurant, Staff, Session, ChotuDay, signToken;

before(async () => {
  process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
  process.env.JWT_SECRET = 'x'.repeat(40);
  mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongod.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  Staff = (await import('../models/Staff.js')).default;
  Session = (await import('../models/Session.js')).default;
  ChotuDay = (await import('../models/ChotuDay.js')).default;
  ({ signToken } = await import('../services/auth.service.js'));
  app = (await import('../app.js')).default;
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

const mk = (extra = {}) => Restaurant.create({
  name: 'Sip',
  slug: `sip-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@test.com`, phone: '0', passwordHash: 'h' },
  plan: { tier: 'growth', isActive: true },
  flags: { chotuNotes: true },
  ...extra,
});
const hashOf = (jwt) => crypto.createHash('sha256').update(jwt).digest('hex');
async function tokenFor(rest, id, role) {
  const jwt = signToken({ id: String(id), restaurantId: String(rest._id), role, email: 'x@y.com' });
  await Session.create({ userId: id, userModel: role === 'owner' ? 'Restaurant' : 'Staff', restaurantId: rest._id, tokenHash: hashOf(jwt) });
  return jwt;
}
const get = (rest, jwt, qs = '') => request(app)
  .get(`/api/v1/restaurants/${rest._id}/chotu/days${qs}`)
  .set('Authorization', `Bearer ${jwt}`);

describe('GET /chotu/days', () => {
  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Staff.deleteMany({}), Session.deleteMany({}), ChotuDay.deleteMany({})]);
  });

  test('returns the scored days in the window, newest first', async () => {
    const rest = await mk();
    const jwt = await tokenFor(rest, rest._id, 'owner');
    await ChotuDay.create([
      { restaurantId: rest._id, businessDay: '2026-11-01', score: 3, reasons: [{ key: 'slow', text: 'dinner slow' }] },
      { restaurantId: rest._id, businessDay: '2026-11-02', score: 5, reasons: [] },
    ]);
    const res = await get(rest, jwt, '?from=2026-11-01&to=2026-11-02');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.days.map((d) => [d.businessDay, d.score]), [['2026-11-02', 5], ['2026-11-01', 3]]);
    assert.deepEqual(res.body.days[1].reasons, [{ key: 'slow', text: 'dinner slow' }]);
  });

  test('a reply is per person: mine is filled, somebody else\'s is not', async () => {
    const rest = await mk();
    const manager = await Staff.create({ restaurantId: rest._id, name: 'M', email: `m${Date.now()}@y.com`, phone: '1', role: 'manager', passwordHash: 'h' });
    await ChotuDay.setReply(rest._id, '2026-11-01', { staffId: rest._id, value: 4, raw: '4' });
    await ChotuDay.setReply(rest._id, '2026-11-01', { staffId: manager._id, value: 2, raw: '2' });

    const ownerSees = await get(rest, await tokenFor(rest, rest._id, 'owner'), '?from=2026-11-01&to=2026-11-01');
    assert.equal(ownerSees.body.days[0].myReply, 4);

    const managerSees = await get(rest, await tokenFor(rest, manager._id, 'manager'), '?from=2026-11-01&to=2026-11-01');
    assert.equal(managerSees.body.days[0].myReply, 2, 'the manager sees their own answer, not the owner\'s');
  });

  test('a day Chotu never scored is simply absent — the calendar draws nothing', async () => {
    const rest = await mk();
    const jwt = await tokenFor(rest, rest._id, 'owner');
    await ChotuDay.create({ restaurantId: rest._id, businessDay: '2026-11-01', score: 3 });
    const res = await get(rest, jwt, '?from=2026-10-25&to=2026-11-01');
    assert.equal(res.body.days.length, 1);
  });

  test('another outlet\'s days are never returned', async () => {
    const mine = await mk();
    const theirs = await mk();
    await ChotuDay.create({ restaurantId: theirs._id, businessDay: '2026-11-01', score: 5 });
    const res = await get(mine, await tokenFor(mine, mine._id, 'owner'), '?from=2026-11-01&to=2026-11-01');
    assert.deepEqual(res.body.days, []);
  });

  test('a malformed date is refused, not guessed at', async () => {
    const rest = await mk();
    const jwt = await tokenFor(rest, rest._id, 'owner');
    for (const qs of ['?from=yesterday&to=2026-11-01', '?from=2026-11-01&to=11-02-2026', '?from=2026-13-01&to=2026-13-02']) {
      assert.equal((await get(rest, jwt, qs)).status, 400, qs);
    }
  });

  test('an unbounded window is refused — the calendar shows months, not years', async () => {
    const rest = await mk();
    const jwt = await tokenFor(rest, rest._id, 'owner');
    assert.equal((await get(rest, jwt, '?from=2020-01-01&to=2026-11-01')).status, 400);
  });

  test('no window asked for: a sensible recent stretch, not everything', async () => {
    const rest = await mk();
    const jwt = await tokenFor(rest, rest._id, 'owner');
    const res = await get(rest, jwt);
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body.days));
  });

  test('the flag is off: the page does not exist, as everywhere else in Chotu', async () => {
    const rest = await mk({ flags: { chotuNotes: false } });
    const jwt = await tokenFor(rest, rest._id, 'owner');
    assert.equal((await get(rest, jwt, '?from=2026-11-01&to=2026-11-01')).status, 404);
  });

  test('no token is 401', async () => {
    const rest = await mk();
    const res = await request(app).get(`/api/v1/restaurants/${rest._id}/chotu/days`);
    assert.equal(res.status, 401);
  });
});
