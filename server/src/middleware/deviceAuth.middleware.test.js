import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('allowKdsDevice', () => {
  let mongod, app, Restaurant, restaurant;

  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    const { allowKdsDevice } = await import('./deviceAuth.middleware.js');
    app = express();
    app.get('/probe', allowKdsDevice, (req, res) => res.json({ device: req.device || null, user: req.user || null }));
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
    restaurant = await Restaurant.create({
      name: 'KDS Cafe', slug: 'kds-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      kdsDevices: [{ token: 'good-token', deviceId: 'tv-1', platform: 'android_tv' }],
    });
  });

  test('a paired screen is recognised', async () => {
    const res = await request(app).get('/probe').set('Authorization', 'Bearer good-token');
    assert.equal(res.status, 200);
    assert.equal(res.body.device.deviceId, 'tv-1');
    assert.equal(res.body.device.restaurantId, String(restaurant._id));
  });

  test('an unknown token is not a device — the request falls through to user auth', async () => {
    const res = await request(app).get('/probe').set('Authorization', 'Bearer nope');
    assert.equal(res.status, 200);
    assert.equal(res.body.device, null);
  });

  test('a revoked screen stops being recognised immediately', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $pull: { kdsDevices: { deviceId: 'tv-1' } } });
    const res = await request(app).get('/probe').set('Authorization', 'Bearer good-token');
    assert.equal(res.body.device, null);
  });

  test('lastSeenAt is stamped so the dashboard can show the screen as live', async () => {
    await request(app).get('/probe').set('Authorization', 'Bearer good-token');
    await new Promise((r) => setTimeout(r, 50));
    const r = await Restaurant.findById(restaurant._id).lean();
    assert.ok(r.kdsDevices[0].lastSeenAt, 'lastSeenAt should be set');
  });

  // --- Additional refusal / scoping coverage beyond the brief's four cases ---

  test('no Authorization header at all falls through untouched', async () => {
    const res = await request(app).get('/probe');
    assert.equal(res.status, 200);
    assert.equal(res.body.device, null);
    assert.equal(res.body.user, null);
  });

  test('a non-Bearer Authorization scheme falls through untouched', async () => {
    const res = await request(app).get('/probe').set('Authorization', 'Basic good-token');
    assert.equal(res.body.device, null);
  });

  test("restaurant A's token never resolves against restaurant B — device is scoped to its own restaurant, not a sibling's", async () => {
    const restaurantB = await Restaurant.create({
      name: 'Other Diner', slug: 'kds-b-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O2', email: `o2${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      kdsDevices: [{ token: 'b-token', deviceId: 'tv-b', platform: 'android_tv' }],
    });

    // Restaurant A's token resolves to restaurant A, never restaurant B.
    const resA = await request(app).get('/probe').set('Authorization', 'Bearer good-token');
    assert.equal(resA.body.device.restaurantId, String(restaurant._id));
    assert.notEqual(resA.body.device.restaurantId, String(restaurantB._id));

    // Restaurant B's token resolves to restaurant B, never restaurant A.
    const resB = await request(app).get('/probe').set('Authorization', 'Bearer b-token');
    assert.equal(resB.body.device.restaurantId, String(restaurantB._id));
    assert.equal(resB.body.device.deviceId, 'tv-b');
  });

  test('sets req.user with role kds_device so existing role guards can recognise the screen', async () => {
    const res = await request(app).get('/probe').set('Authorization', 'Bearer good-token');
    assert.equal(res.body.user.role, 'kds_device');
    assert.equal(res.body.user.restaurantId, String(restaurant._id));
  });

  test('a bare "Bearer " with no token falls through untouched', async () => {
    const res = await request(app).get('/probe').set('Authorization', 'Bearer ');
    assert.equal(res.body.device, null);
  });
});
