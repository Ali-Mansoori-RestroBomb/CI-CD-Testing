import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('getKdsBootstrap records screen health', () => {
  let mongo, Restaurant, getKdsBootstrap, rid;
  before(async () => {
    process.env.JWT_SECRET = 'test-secret-at-least-32-chars-long-yes';
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ getKdsBootstrap } = await import('./kdsBootstrap.controller.js'));
    const r = await Restaurant.create({
      name: 'Screen Cafe',
      owner: { name: 'O', email: `s-${Date.now()}@t.com`, phone: '9000000002', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      kdsDevices: [{ token: 't1', deviceId: 'tv-1', platform: 'android_tv' }],
    });
    rid = String(r._id);
  });
  after(async () => { await mongoose.disconnect(); await mongo.stop(); });

  const call = async (query, ua) => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    await getKdsBootstrap({ device: { restaurantId: rid, deviceId: 'tv-1', screen: 'kitchen' }, query, headers: { 'user-agent': ua } }, res, (e) => { throw e; });
    return res;
  };

  it('stores app/webview and adds lost presses', async () => {
    const ua = 'Mozilla/5.0 Chrome/118.0 Safari/537.36 RestroBombKDS/1.1.0';
    assert.equal((await call({ lost: '3' }, ua)).statusCode, 200);
    await call({ lost: '2' }, ua);
    const d = (await Restaurant.findById(rid).lean()).kdsDevices[0];
    assert.equal(d.health.appVersion, '1.1.0');
    assert.equal(d.health.webView, '118');
    assert.equal(d.health.lostTaps, 5);
    assert.ok(d.health.reportedAt instanceof Date);
  });

  it('ignores a junk lost value', async () => {
    await call({ lost: '-9' }, 'x');
    await call({ lost: 'abc' }, 'x');
    await call({ lost: '100000' }, 'x');
    const d = (await Restaurant.findById(rid).lean()).kdsDevices[0];
    assert.equal(d.health.lostTaps, 5); // unchanged; >1000 per minute is not a real kitchen
  });
});
