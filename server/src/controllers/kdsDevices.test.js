import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import crypto from 'crypto';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Server } from 'socket.io';
import { io as Client } from 'socket.io-client';
import http from 'http';

/**
 * GET/DELETE /restaurants/me/kds-devices — Task 5 (dashboard pair/list/revoke).
 *
 * Two things this pins that a quick read of the brief's own sample controller
 * would miss:
 *  1. `kdsDevices` has no schema default — undefined on a restaurant that never
 *     paired a screen, not []. That's the empty state every owner hits first.
 *  2. Revoke has to drop the screen's LIVE socket, not just its DB row — a
 *     powered-on TV never reconnects on its own, so `$pull` alone leaves a
 *     revoked screen still watching the board until someone walks over and
 *     unplugs it.
 */
describe('kds-devices — list + revoke', () => {
  let mongod, Restaurant, getKdsDevices, revokeKdsDevice;
  let app, httpServer, ioServer, port, restaurant;
  const open = [];

  async function connect(auth) {
    const client = Client(`http://localhost:${port}`, { auth, reconnection: false, transports: ['websocket'] });
    open.push(client);
    const connected = await new Promise((resolve, reject) => {
      let up = false;
      client.on('connect', () => { up = true; });
      client.on('disconnect', () => resolve(false));
      client.on('connect_error', reject);
      setTimeout(() => resolve(up), 500);
    });
    return { client, connected };
  }
  const idsIn = async (room) => (await ioServer.in(room).fetchSockets()).map((s) => s.id);
  async function idsInEventually(room, { deadlineMs = 2000 } = {}) {
    const deadline = Date.now() + deadlineMs;
    let ids = await idsIn(room);
    while (!ids.length && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
      ids = await idsIn(room);
    }
    return ids;
  }

  before(async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
    process.env.PAYMENT_ENCRYPTION_KEY = process.env.PAYMENT_ENCRYPTION_KEY || 'a'.repeat(64);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    const { attachOrderSocket } = await import('../sockets/order.socket.js');
    ({ getKdsDevices, revokeKdsDevice } = await import('./restaurant.controller.js'));

    httpServer = http.createServer();
    ioServer = new Server(httpServer);
    attachOrderSocket(ioServer);
    await new Promise((resolve) => httpServer.listen(0, resolve));
    port = httpServer.address().port;

    app = express();
    app.use(express.json());
    app.get(
      '/kds-devices',
      (req, _res, next) => { req.user = { restaurantId: String(restaurant._id) }; next(); },
      getKdsDevices,
    );
    app.delete(
      '/kds-devices/:deviceId',
      (req, _res, next) => { req.user = { restaurantId: String(restaurant._id) }; next(); },
      revokeKdsDevice,
    );
  });

  after(async () => {
    for (const c of open) c.disconnect();
    ioServer.close();
    httpServer.close();
    await mongoose.disconnect();
    await mongod.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
    restaurant = await Restaurant.create({
      name: 'KDS Devices Cafe', slug: 'kds-dev-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
    });
  });

  test('an outlet that never paired a screen gets an empty list, not a crash', async () => {
    const r = await Restaurant.findById(restaurant._id).lean();
    assert.equal(r.kdsDevices, undefined, 'premise: no schema default array');
    const res = await request(app).get('/kds-devices');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual({ devices: res.body.devices, total: res.body.total }, { devices: [], total: 0 });
  });

  test('lists a paired screen and marks it live within the staleness window', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { kdsDevices: [
      { token: 't1', deviceId: 'tv-1', deviceLabel: 'Kitchen TV', platform: 'android_tv', version: '1.0.0', lastSeenAt: new Date() },
    ] } });
    const res = await request(app).get('/kds-devices');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.total, 1);
    assert.equal(res.body.devices[0].deviceId, 'tv-1');
    assert.equal(res.body.devices[0].deviceLabel, 'Kitchen TV');
    assert.equal(res.body.devices[0].version, '1.0.0');
    assert.equal(res.body.devices[0].connected, true);
  });

  test('marks a screen offline once its lastSeenAt is stale', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { kdsDevices: [
      { token: 't1', deviceId: 'tv-1', deviceLabel: 'Pass TV', platform: 'android_tv', lastSeenAt: new Date(Date.now() - 5 * 60 * 1000) },
    ] } });
    const res = await request(app).get('/kds-devices');
    assert.equal(res.body.devices[0].connected, false);
  });

  test('a device that has never connected (lastSeenAt null) is offline, not a crash on the date math', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { kdsDevices: [
      { token: 't1', deviceId: 'tv-1', platform: 'android_tv' },
    ] } });
    const res = await request(app).get('/kds-devices');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.devices[0].connected, false);
    assert.equal(res.body.devices[0].lastSeenAt, null);
    assert.equal(res.body.devices[0].deviceLabel, 'Kitchen screen', 'falls back to a friendly default label');
  });

  test('revoke removes exactly the targeted device, not the others', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { kdsDevices: [
      { token: 't1', deviceId: 'tv-1', deviceLabel: 'Kitchen TV', platform: 'android_tv' },
      { token: 't2', deviceId: 'tv-2', deviceLabel: 'Pass TV', platform: 'android_tv' },
    ] } });
    const res = await request(app).delete('/kds-devices/tv-1');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const r = await Restaurant.findById(restaurant._id).lean();
    assert.equal(r.kdsDevices.length, 1);
    assert.equal(r.kdsDevices[0].deviceId, 'tv-2');
  });

  test('revoking an unknown deviceId 404s instead of silently succeeding', async () => {
    const res = await request(app).delete('/kds-devices/does-not-exist');
    assert.equal(res.status, 404);
  });

  test('revoke drops the screen live socket immediately — HTTP alone is not enough', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { kdsDevices: [
      { token: 'live-token', deviceId: 'tv-live', deviceLabel: 'Kitchen TV', platform: 'android_tv' },
    ] } });
    const { client } = await connect({ kdsToken: 'live-token' });
    assert.deepEqual(await idsInEventually(`kds:${restaurant._id}`), [client.id]);

    const res = await request(app).delete('/kds-devices/tv-live');
    assert.equal(res.status, 200, JSON.stringify(res.body));

    await new Promise((r) => setTimeout(r, 150));
    assert.deepEqual(await idsIn(`kds:${restaurant._id}`), [], 'the revoked screen must stop receiving the live feed, not just fail its next HTTP call');
    assert.equal(client.connected, false);
  });

  test('revoking one screen does not disconnect the other screen in the same kitchen', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { kdsDevices: [
      { token: 'tok-a', deviceId: 'tv-a', platform: 'android_tv' },
      { token: 'tok-b', deviceId: 'tv-b', platform: 'android_tv' },
    ] } });
    const a = await connect({ kdsToken: 'tok-a' });
    const b = await connect({ kdsToken: 'tok-b' });
    await idsInEventually(`kds:${restaurant._id}`, { deadlineMs: 2000 });

    const res = await request(app).delete('/kds-devices/tv-a');
    assert.equal(res.status, 200, JSON.stringify(res.body));

    await new Promise((r) => setTimeout(r, 150));
    assert.equal(a.client.connected, false);
    assert.equal(b.client.connected, true, 'revoking tv-a must not blank tv-b');
    b.client.disconnect();
  });
});

/**
 * Guards route registration + auth in app.js itself — the unit tests above call
 * the handlers directly and can't catch a routes.js mount going missing or
 * getting the wrong auth gate.
 */
describe('kds-devices — mounted through the real app.js', () => {
  let mongod, app, Restaurant, Session, signToken, restaurant, ownerToken, kitchenToken;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = process.env.PAYMENT_ENCRYPTION_KEY || 'a'.repeat(64);
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'b'.repeat(32);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Session = (await import('../models/Session.js')).default;
    ({ signToken } = await import('../services/auth.service.js'));
    app = (await import('../app.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Session.deleteMany({})]);
    restaurant = await Restaurant.create({
      name: 'KDS Devices App Cafe', slug: 'kds-dev-app-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
    });
    ownerToken = signToken({
      id: restaurant._id.toString(), restaurantId: restaurant._id.toString(),
      email: restaurant.owner.email, role: 'owner',
    });
    kitchenToken = signToken({
      id: String(new mongoose.Types.ObjectId()), restaurantId: restaurant._id.toString(),
      email: `k${Math.random().toString(36).slice(2)}@x.com`, role: 'kitchen',
    });
    for (const t of [ownerToken, kitchenToken]) {
      const tokenHash = crypto.createHash('sha256').update(t).digest('hex');
      await Session.create({ userId: restaurant._id, userModel: 'Restaurant', restaurantId: restaurant._id, tokenHash, isRevoked: false });
    }
  });

  test('GET /api/v1/restaurants/me/kds-devices is reachable for an owner', async () => {
    const res = await request(app)
      .get('/api/v1/restaurants/me/kds-devices')
      .set('Authorization', `Bearer ${ownerToken}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual({ devices: res.body.devices, total: res.body.total }, { devices: [], total: 0 });
  });

  test('DELETE /api/v1/restaurants/me/kds-devices/:deviceId is reachable for an owner', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { kdsDevices: [
      { token: 't1', deviceId: 'tv-1', platform: 'android_tv' },
    ] } });
    const res = await request(app)
      .delete('/api/v1/restaurants/me/kds-devices/tv-1')
      .set('Authorization', `Bearer ${ownerToken}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
  });

  test('kitchen role cannot list or revoke paired screens', async () => {
    const list = await request(app)
      .get('/api/v1/restaurants/me/kds-devices')
      .set('Authorization', `Bearer ${kitchenToken}`);
    assert.equal(list.status, 403);

    const del = await request(app)
      .delete('/api/v1/restaurants/me/kds-devices/tv-1')
      .set('Authorization', `Bearer ${kitchenToken}`);
    assert.equal(del.status, 403);
  });
});
