import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Server } from 'socket.io';
import { io as Client } from 'socket.io-client';
import http from 'http';

/**
 * The board is push-driven: without the socket a TV would sit on a stale screen
 * until its next poll. The device token is the only credential it has, so the
 * handshake has to take it — and take it no further than the staff room for its
 * own restaurant.
 */
describe('order.socket — kdsToken auth via kdsDevices[]', () => {
  let mongod, Restaurant, attachOrderSocket, httpServer, ioServer, port, restaurant;
  const open = [];

  /** Connect and settle: resolves once the server has had time to reject. */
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

  /** Poll for a room to fill rather than sleeping a fixed amount — the join is
   *  server-side and asynchronous, and a fixed wait flakes on a loaded box. */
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
    process.env.JWT_SECRET = 'x'.repeat(40);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ attachOrderSocket } = await import('./order.socket.js'));
    httpServer = http.createServer();
    ioServer = new Server(httpServer);
    attachOrderSocket(ioServer);
    await new Promise((resolve) => httpServer.listen(0, resolve));
    port = httpServer.address().port;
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
      name: 'KDS Cafe', slug: 'kds-sock-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      kdsDevices: [{ token: 'kds-sock-token', deviceId: 'tv-1', platform: 'android_tv' }],
    });
  });

  test('a paired screen joins its own restaurant room', async () => {
    const { client, connected } = await connect({ kdsToken: 'kds-sock-token' });
    assert.equal(connected, true, 'a paired screen must stay connected');
    assert.deepEqual(await idsIn(`restaurant:${restaurant._id}`), [client.id]);
    client.disconnect();
  });

  test('an unknown kdsToken is disconnected and joins nothing', async () => {
    const { connected } = await connect({ kdsToken: 'not-a-screen' });
    assert.equal(connected, false);
    assert.deepEqual(await idsIn(`restaurant:${restaurant._id}`), []);
  });

  test('a revoked screen cannot reconnect', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $pull: { kdsDevices: { deviceId: 'tv-1' } } });
    const { connected } = await connect({ kdsToken: 'kds-sock-token' });
    assert.equal(connected, false);
  });

  test('a screen registers itself as the kds screen for ring broadcasts', async () => {
    const { client } = await connect({ kdsToken: 'kds-sock-token' });
    client.emit('screen:register', { screen: 'kds' });
    assert.deepEqual(await idsInEventually(`screen:${restaurant._id}:kds`), [client.id]);
    client.disconnect();
  });

  test("a screen's token never lands it in another outlet's room", async () => {
    const other = await Restaurant.create({
      name: 'Other Diner', slug: 'kds-sock-b-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O2', email: `o2${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      kdsDevices: [{ token: 'other-sock-token', deviceId: 'tv-2', platform: 'android_tv' }],
    });
    const { client } = await connect({ kdsToken: 'kds-sock-token' });
    assert.deepEqual(await idsIn(`restaurant:${other._id}`), []);
    client.disconnect();
  });

  test('a handshake with no credential at all is still disconnected', async () => {
    const { connected } = await connect({});
    assert.equal(connected, false);
  });

  // ─────────────────────────────────────────────── what a screen may overhear

  /**
   * The shared restaurant room is not a permission level — it carries eighteen
   * different events, including the printed bill. These pin the rooms a device
   * is kept OUT of; the emit sites for those events target them.
   */
  test('a screen is not in the staff room, so billing and inventory traffic misses it', async () => {
    const { client } = await connect({ kdsToken: 'kds-sock-token' });
    assert.deepEqual(await idsIn(`staff:${restaurant._id}`), [], 'a screen must never be in the staff room');
    assert.deepEqual(await idsIn(`kds:${restaurant._id}`), [client.id], 'it has its own room instead');
    client.disconnect();
  });

  test('a screen is not in the print-agent room, so the ESC/POS bill misses it', async () => {
    const { client } = await connect({ kdsToken: 'kds-sock-token' });
    assert.deepEqual(await idsIn(`agents:${restaurant._id}`), []);
    client.disconnect();
  });

  /**
   * The other half of moving those events: if staff sessions did not join the
   * new room, `payment:completed`, `inventory:par_accepted` and
   * `bill:acknowledged` would silently stop reaching the dashboard. Same #28
   * gate as the shared room, so no human's subscriptions change.
   */
  test('a staff session joins the staff room as well as the shared one', async () => {
    const { signToken } = await import('../services/auth.service.js');
    const jwt = signToken({ id: String(new mongoose.Types.ObjectId()), role: 'manager', restaurantId: String(restaurant._id) });
    const { client, connected } = await connect({ token: jwt });
    assert.equal(connected, true);
    assert.deepEqual(await idsIn(`restaurant:${restaurant._id}`), [client.id]);
    assert.deepEqual(await idsIn(`staff:${restaurant._id}`), [client.id], 'billing traffic must still reach staff');
    client.disconnect();
  });

  test('a member whose ticks exclude Orders joins neither room', async () => {
    const { signToken } = await import('../services/auth.service.js');
    const jwt = signToken({
      id: String(new mongoose.Types.ObjectId()), role: 'supervisor',
      restaurantId: String(restaurant._id), modulePerms: ['menu'],
    });
    const { client } = await connect({ token: jwt });
    assert.deepEqual(await idsIn(`restaurant:${restaurant._id}`), []);
    assert.deepEqual(await idsIn(`staff:${restaurant._id}`), [], 'the #28 gate still governs both');
    client.disconnect();
  });

  test('a print agent is in the print-agent room and not the staff room', async () => {
    await Restaurant.updateOne(
      { _id: restaurant._id },
      { $set: { printAgents: [{ token: 'agent-tok', platform: 'windows', createdAt: new Date() }] } },
    );
    const { client, connected } = await connect({ agentToken: 'agent-tok' });
    assert.equal(connected, true);
    assert.deepEqual(await idsIn(`agents:${restaurant._id}`), [client.id], 'print jobs must still reach it');
    assert.deepEqual(await idsIn(`staff:${restaurant._id}`), []);
    client.disconnect();
  });

  // ───────────────────────────────────────────────────────────── revocation

  /**
   * The handshake resolves the token once, at connect. Revocation is the only
   * control a device token has, and "cannot reconnect" is not the same property
   * as "is disconnected" — a TV powered on in a kitchen never reconnects on its
   * own, so without a targeted drop a revoked screen keeps the live feed for as
   * long as it stays plugged in.
   */
  test('revoking a screen drops the socket it already has open', async () => {
    const { client } = await connect({ kdsToken: 'kds-sock-token' });
    assert.deepEqual(await idsIn(`restaurant:${restaurant._id}`), [client.id]);

    const { disconnectKdsDevice } = await import('./order.socket.js');
    await Restaurant.updateOne({ _id: restaurant._id }, { $pull: { kdsDevices: { deviceId: 'tv-1' } } });
    const dropped = await disconnectKdsDevice(String(restaurant._id), 'kds-sock-token');

    assert.equal(dropped, 1);
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(await idsIn(`restaurant:${restaurant._id}`), [], 'the live socket must be gone');
    assert.deepEqual(await idsIn(`kds:${restaurant._id}`), []);
    assert.equal(client.connected, false);
  });

  test('revoking one screen leaves the other screens in the kitchen alone', async () => {
    await Restaurant.updateOne(
      { _id: restaurant._id },
      { $push: { kdsDevices: { token: 'second-screen', deviceId: 'tv-2', platform: 'android_tv' } } },
    );
    const first = await connect({ kdsToken: 'kds-sock-token' });
    const second = await connect({ kdsToken: 'second-screen' });

    const { disconnectKdsDevice } = await import('./order.socket.js');
    const dropped = await disconnectKdsDevice(String(restaurant._id), 'kds-sock-token');

    assert.equal(dropped, 1);
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(await idsIn(`kds:${restaurant._id}`), [second.client.id], 'the pass screen keeps working');
    second.client.disconnect();
  });

  test('a revoke never reaches a staff session or another outlet', async () => {
    const other = await Restaurant.create({
      name: 'Other Diner', slug: 'kds-rev-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O2', email: `o2${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      kdsDevices: [{ token: 'other-outlet-screen', deviceId: 'tv-x', platform: 'android_tv' }],
    });
    const mine = await connect({ kdsToken: 'kds-sock-token' });
    const theirs = await connect({ kdsToken: 'other-outlet-screen' });

    const { disconnectKdsDevice } = await import('./order.socket.js');
    // Same token value, wrong outlet: must drop nothing.
    assert.equal(await disconnectKdsDevice(String(other._id), 'kds-sock-token'), 0);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(mine.client.connected, true, "another outlet's revoke must not touch this screen");
    assert.equal(theirs.client.connected, true);
    mine.client.disconnect();
    theirs.client.disconnect();
  });
});
