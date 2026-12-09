import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('getKdsDevices health', () => {
  let mongo, Restaurant, getKdsDevices;
  before(async () => {
    process.env.JWT_SECRET = 'test-secret-at-least-32-chars-long-yes';
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    process.env.PRINT_AGENT_KDS_VERSION = '1.1.0';
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ getKdsDevices } = await import('./restaurant.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongo.stop(); });

  it('flags stale, never-seen and outdated screens and says whether the store is open', async () => {
    const r = await Restaurant.create({
      name: 'List Cafe',
      owner: { name: 'O', email: `l-${Date.now()}@t.com`, phone: '9000000003', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      kdsDevices: [
        { token: 'a', deviceId: 'fresh', platform: 'android_tv', lastSeenAt: new Date(), health: { appVersion: '1.1.0', lostTaps: 4, lostByReason: { moved: 3, cancel: 1 } } },
        { token: 'b', deviceId: 'old', platform: 'android_tv', lastSeenAt: new Date(Date.now() - 10 * 60 * 1000), health: { appVersion: '1.0.0' } },
        { token: 'c', deviceId: 'never', platform: 'android_tv' },
      ],
    });
    const res = { status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    await getKdsDevices({ user: { restaurantId: String(r._id) } }, res, (e) => { throw e; });
    const by = Object.fromEntries(res.body.devices.map((d) => [d.deviceId, d]));
    assert.equal(by.fresh.stale, false);
    assert.equal(by.old.stale, true);
    assert.equal(by.never.stale, true);
    assert.equal(by.old.outdated, true);
    assert.equal(by.fresh.outdated, false);
    assert.equal(by.never.health, null);
    assert.equal(by.fresh.health.lostTaps, 4);
    assert.deepEqual(by.fresh.health.lostByReason, { replaced: 0, moved: 3, cancel: 1 });
    assert.deepEqual(by.old.health.lostByReason, { replaced: 0, moved: 0, cancel: 0 });
    assert.equal(res.body.storeOpen, true); // no operating hours = always open
    assert.equal(res.body.latestVersion, '1.1.0');
    assert.equal(JSON.stringify(res.body).includes('"token"'), false);
  });
});
