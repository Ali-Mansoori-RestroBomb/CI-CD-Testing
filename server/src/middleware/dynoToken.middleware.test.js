import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('verifyDynoToken middleware', () => {
  let mongoServer, Restaurant, verifyDynoToken, generateDynoToken;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    verifyDynoToken = (await import('./dynoToken.middleware.js')).verifyDynoToken;
    generateDynoToken = (await import('../utils/dynoToken.js')).generateDynoToken;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
  });

  function fakeReq(token) {
    return { params: { token } };
  }
  function fakeRes() {
    let _status, _body;
    return {
      status(s) { _status = s; return this; },
      json(b) { _body = b; return this; },
      get statusCode() { return _status; },
      get body() { return _body; },
    };
  }

  async function makeRestaurant({ enabled = true, sec = null, planFeatureOn = true } = {}) {
    return await Restaurant.create({
      name: 'Test',
      slug: 'r-' + Date.now() + Math.random(),
      orderType: 'delivery',
      owner: {
        name: 'O',
        email: 'o-' + Date.now() + Math.random() + '@x.com',
        phone: '0000000000',
        passwordHash: 'hash',
      },
      plan: { tier: 'starter', isActive: true,
              featureOverrides: { aggregatorSync: planFeatureOn } },
      integrations: { dyno: { enabled, tokenSecret: sec || 'pendingsec' } },
    });
  }

  test('valid token sets req.restaurant', async () => {
    const r = await makeRestaurant();
    const { token, sec } = generateDynoToken({ restaurantId: r._id.toString() });
    r.integrations.dyno.tokenSecret = sec;
    await r.save();

    const req = fakeReq(token);
    const res = fakeRes();
    let nextCalled = false;
    await verifyDynoToken(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, true);
    assert.equal(req.restaurant._id.toString(), r._id.toString());
  });

  test('invalid token → 401', async () => {
    const req = fakeReq('garbage');
    const res = fakeRes();
    await verifyDynoToken(req, res, () => assert.fail('next should not run'));
    assert.equal(res.statusCode, 401);
  });

  test('revoked secret (mismatch) → 401', async () => {
    const r = await makeRestaurant();
    const { token } = generateDynoToken({ restaurantId: r._id.toString() });
    // Don't update r.integrations.dyno.tokenSecret — leave default 'pendingsec' which won't match
    const req = fakeReq(token);
    const res = fakeRes();
    await verifyDynoToken(req, res, () => assert.fail('next should not run'));
    assert.equal(res.statusCode, 401);
  });

  test('integration disabled → 403', async () => {
    const r = await makeRestaurant({ enabled: false });
    const { token, sec } = generateDynoToken({ restaurantId: r._id.toString() });
    r.integrations.dyno.tokenSecret = sec;
    r.integrations.dyno.enabled = false;
    await r.save();
    const req = fakeReq(token);
    const res = fakeRes();
    await verifyDynoToken(req, res, () => assert.fail('next should not run'));
    assert.equal(res.statusCode, 403);
  });

  test('aggregatorSync plan feature off → 403', async () => {
    const r = await makeRestaurant({ planFeatureOn: false });
    const { token, sec } = generateDynoToken({ restaurantId: r._id.toString() });
    r.integrations.dyno.tokenSecret = sec;
    await r.save();
    const req = fakeReq(token);
    const res = fakeRes();
    await verifyDynoToken(req, res, () => assert.fail('next should not run'));
    assert.equal(res.statusCode, 403);
  });

  test('tokenLastUsedAt is updated on success', async () => {
    const r = await makeRestaurant();
    const { token, sec } = generateDynoToken({ restaurantId: r._id.toString() });
    r.integrations.dyno.tokenSecret = sec;
    r.integrations.dyno.tokenLastUsedAt = null;
    await r.save();

    const req = fakeReq(token);
    const res = fakeRes();
    await verifyDynoToken(req, res, () => {});
    await new Promise((r) => setTimeout(r, 100));
    const reloaded = await Restaurant.findById(r._id).lean();
    assert.ok(reloaded.integrations.dyno.tokenLastUsedAt instanceof Date);
  });
});
