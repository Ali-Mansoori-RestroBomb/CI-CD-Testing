import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

/** Poll `check` until it returns a truthy value or `deadlineMs` elapses.
 *  Used instead of a fixed sleep to observe a fire-and-forget write without
 *  being race-prone on a loaded box. Returns the last (possibly falsy) result. */
async function waitForCondition(check, { deadlineMs = 2000, intervalMs = 20 } = {}) {
  const deadline = Date.now() + deadlineMs;
  let result = await check();
  while (!result && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, intervalMs));
    result = await check();
  }
  return result;
}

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
    // Load-bearing given requireRestaurantAuth's explicit kds_device deny: an
    // unrecognised token must leave NO populated req.user behind either, or a
    // route relying on that deny would see a phantom device principal.
    assert.equal(res.body.user, null);
  });

  test('a revoked screen stops being recognised immediately', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $pull: { kdsDevices: { deviceId: 'tv-1' } } });
    const res = await request(app).get('/probe').set('Authorization', 'Bearer good-token');
    assert.equal(res.body.device, null);
    assert.equal(res.body.user, null);
  });

  test('lastSeenAt is stamped so the dashboard can show the screen as live', async () => {
    await request(app).get('/probe').set('Authorization', 'Bearer good-token');
    const r = await waitForCondition(
      async () => {
        const doc = await Restaurant.findById(restaurant._id).lean();
        return doc.kdsDevices[0].lastSeenAt ? doc : null;
      },
    );
    assert.ok(r?.kdsDevices[0].lastSeenAt, 'lastSeenAt should be set');
  });

  test('a heartbeat within the throttle window is not rewritten', async () => {
    const recent = new Date(Date.now() - 5000); // 5s ago — well inside the 60s throttle
    await Restaurant.updateOne(
      { _id: restaurant._id, 'kdsDevices.deviceId': 'tv-1' },
      { $set: { 'kdsDevices.$.lastSeenAt': recent } },
    );
    await request(app).get('/probe').set('Authorization', 'Bearer good-token');
    // The write is skipped synchronously inside the request (no fire-and-forget
    // scheduled at all), so there is nothing to await — a stale timestamp here
    // proves the throttle, not a race against an in-flight write.
    const r = await Restaurant.findById(restaurant._id).lean();
    assert.equal(r.kdsDevices[0].lastSeenAt.getTime(), recent.getTime());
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

/**
 * The composition itself, away from any real route.
 *
 * What the route tests cannot show: whether the tenant check is this middleware's
 * doing or the controller's (both answer 403), and whether the user chain is
 * skipped or merely passed. Here the "user guard" records whether it ran and the
 * handler does no checking of its own, so each is attributable.
 */
describe('kdsScreenOr', () => {
  let mongod, Restaurant, kdsScreenOr, app, restaurant, guardRan;

  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ kdsScreenOr } = await import('./deviceAuth.middleware.js'));

    // Stands in for requireKitchen & co: refuses everyone, so anything that gets
    // through did so on the device branch.
    const denyEveryone = (_req, res) => { guardRan = true; res.status(401).json({ error: 'Unauthorized' }); };
    const handler = (req, res) => res.json({ device: req.device ?? null, rid: req.params.restaurantId ?? null });

    app = express();
    app.get('/r/:restaurantId/board', kdsScreenOr(denyEveryone), handler);
    // A guard array, the real shape of requireKitchen — every element must be skipped.
    app.get('/r/:restaurantId/array', kdsScreenOr([denyEveryone, denyEveryone]), handler);
    // No :restaurantId to scope against.
    app.get('/unscoped', kdsScreenOr(denyEveryone), handler);
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    guardRan = false;
    await Restaurant.deleteMany({});
    restaurant = await Restaurant.create({
      name: 'KDS Cafe', slug: 'kds-c-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      kdsDevices: [{ token: 'screen-token', deviceId: 'tv-1', platform: 'android_tv' }],
    });
  });

  const asScreen = (r) => r.set('Authorization', 'Bearer screen-token');

  test('a screen reaches the handler without the user guard running at all', async () => {
    const res = await asScreen(request(app).get(`/r/${restaurant._id}/board`));
    assert.equal(res.status, 200);
    assert.equal(res.body.device.deviceId, 'tv-1');
    assert.equal(guardRan, false, 'the user chain must be branched around, not run');
  });

  test('every element of a guard array is skipped, not just the first', async () => {
    const res = await asScreen(request(app).get(`/r/${restaurant._id}/array`));
    assert.equal(res.status, 200);
    assert.equal(guardRan, false);
  });

  test("a screen addressing another outlet is refused by the mount, before any handler can forget to check", async () => {
    const other = await Restaurant.create({
      name: 'Other', slug: 'kds-d-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O2', email: `o2${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
    });
    const res = await asScreen(request(app).get(`/r/${other._id}/board`));
    assert.equal(res.status, 403);
    assert.deepEqual(res.body, { error: 'Forbidden' });
  });

  test('a screen is refused on a route with nothing to scope it to — fails closed', async () => {
    const res = await asScreen(request(app).get('/unscoped'));
    assert.equal(res.status, 403);
  });

  test('everyone who is not a screen still meets the original guard', async () => {
    const res = await request(app).get(`/r/${restaurant._id}/board`).set('Authorization', 'Bearer some-user-jwt');
    assert.equal(res.status, 401);
    assert.equal(guardRan, true);
  });

  test('a revoked screen meets the original guard like any stranger', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $pull: { kdsDevices: { deviceId: 'tv-1' } } });
    const res = await asScreen(request(app).get(`/r/${restaurant._id}/board`));
    assert.equal(res.status, 401);
    assert.equal(guardRan, true);
  });
});
