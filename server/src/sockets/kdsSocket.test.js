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
});
