import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, requireHrKiosk, requireKioskOwnsRestaurant, rid;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});

const run = async (mw, req) => {
  const res = mockRes();
  let passed = false;
  await mw(req, res, () => { passed = true; });
  return { passed, res, req };
};

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  ({ requireHrKiosk, requireKioskOwnsRestaurant } = await import('./hrKioskAuth.middleware.js'));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Restaurant.deleteMany({});
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    hrKiosks: [{ token: 'good-token', deviceId: 'tab-1' }],
  });
  rid = r._id.toString();
});

const req = (token, params = {}) => ({
  headers: token ? { authorization: `Bearer ${token}` } : {},
  params,
});

describe('requireHrKiosk', () => {
  test('a valid token becomes an hr_kiosk principal', async () => {
    const { passed, req: r } = await run(requireHrKiosk, req('good-token', { restaurantId: rid }));
    assert.equal(passed, true);
    assert.equal(r.user.role, 'hr_kiosk');
    assert.equal(r.user.restaurantId, rid);
    assert.equal(r.user.id, 'kiosk:tab-1');
    assert.equal(r.kiosk.deviceId, 'tab-1');
  });

  test('401s on an unknown token — unlike allowKdsDevice it does NOT fall through', async () => {
    // The KDS middleware never rejects because its routes serve screens AND
    // humans. These routes serve only kiosks, so an unknown token is an error,
    // not an anonymous request to pass along.
    const { passed, res } = await run(requireHrKiosk, req('nope', { restaurantId: rid }));
    assert.equal(passed, false);
    assert.equal(res.statusCode, 401);
  });

  test('401s when there is no Authorization header at all', async () => {
    const { passed, res } = await run(requireHrKiosk, req(null, { restaurantId: rid }));
    assert.equal(passed, false);
    assert.equal(res.statusCode, 401);
  });

  test('a revoked kiosk stops working immediately', async () => {
    await Restaurant.updateOne({ _id: rid }, { $pull: { hrKiosks: { deviceId: 'tab-1' } } });
    const { res } = await run(requireHrKiosk, req('good-token', { restaurantId: rid }));
    assert.equal(res.statusCode, 401);
  });

  test('stamps lastSeenAt', async () => {
    await run(requireHrKiosk, req('good-token', { restaurantId: rid }));
    let doc;
    // The write is deliberately fire-and-forget (`.catch(() => {})`) relative to
    // the middleware's `next()`, so poll briefly instead of assuming any single
    // delay is long enough — a fixed short sleep flakes under load without
    // saying anything about the production code.
    for (let i = 0; i < 20; i++) {
      doc = await Restaurant.findById(rid).lean();
      if (doc.hrKiosks[0].lastSeenAt) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(doc.hrKiosks[0].lastSeenAt);
  });
});

describe('requireKioskOwnsRestaurant', () => {
  test('passes when the path restaurant is the token\'s own', async () => {
    const r = req('good-token', { restaurantId: rid });
    r.kiosk = { restaurantId: rid, deviceId: 'tab-1' };
    const { passed } = await run(requireKioskOwnsRestaurant, r);
    assert.equal(passed, true);
  });

  test('403s a kiosk addressing another outlet', async () => {
    const other = new mongoose.Types.ObjectId().toString();
    const r = req('good-token', { restaurantId: other });
    r.kiosk = { restaurantId: rid, deviceId: 'tab-1' };
    const { passed, res } = await run(requireKioskOwnsRestaurant, r);
    assert.equal(passed, false);
    assert.equal(res.statusCode, 403);
  });

  test('fails closed on a route with no :restaurantId', async () => {
    const r = req('good-token', {});
    r.kiosk = { restaurantId: rid, deviceId: 'tab-1' };
    const { passed, res } = await run(requireKioskOwnsRestaurant, r);
    assert.equal(passed, false);
    assert.equal(res.statusCode, 403);
  });
});
