import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Server } from 'socket.io';
import { io as Client } from 'socket.io-client';
import http from 'http';

describe('revokePrintAgent', () => {
  let mongoServer, Restaurant, revokePrintAgent;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ revokePrintAgent } = await import('./restaurant.controller.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
  });

  function mockRes() {
    return {
      statusCode: 200,
      _json: null,
      status(c) { this.statusCode = c; return this; },
      json(p) { this._json = p; return this; },
    };
  }

  test('removes the matching agent from printAgents[]', async () => {
    const r = await Restaurant.create({
      name: 'R', slug: 'rev-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgents: [
        { token: 't1', agentId: 'a1', platform: 'windows', createdAt: new Date() },
        { token: 't2', agentId: 'a2', platform: 'android', createdAt: new Date() },
      ],
    });
    const req = {
      user: { restaurantId: r._id.toString() },
      params: { agentId: 'a1' },
    };
    const res = mockRes();
    await revokePrintAgent(req, res, () => {});
    assert.equal(res.statusCode, 200);

    const fresh = await Restaurant.findById(r._id);
    assert.equal(fresh.printAgents.length, 1);
    assert.equal(fresh.printAgents[0].agentId, 'a2');
  });

  test('returns 404 if no matching agentId', async () => {
    const r = await Restaurant.create({
      name: 'R', slug: 'rev-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgents: [],
    });
    const req = {
      user: { restaurantId: r._id.toString() },
      params: { agentId: 'nope' },
    };
    const res = mockRes();
    await revokePrintAgent(req, res, () => {});
    assert.equal(res.statusCode, 404);
  });
});

/**
 * A ghost print agent is what "bill and KOT print twice" looks like in the
 * wild: a device gets revoked/re-paired but its already-connected socket
 * never learns about it, stays in the restaurant's agentRoom, and keeps
 * printing every job broadcast there right alongside its replacement. $pull
 * alone (covered above) only refuses the agent's *next* auth attempt — these
 * tests pin that revoke also drops the LIVE socket, exactly as revokeKdsDevice
 * already does for kitchen screens (kdsDevices.test.js).
 */
describe('revokePrintAgent — live socket', () => {
  let mongod, Restaurant, revokePrintAgent;
  let ioServer, httpServer, port, restaurant;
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
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    const { attachOrderSocket } = await import('../sockets/order.socket.js');
    ({ revokePrintAgent } = await import('./restaurant.controller.js'));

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
      name: 'Print Agent Cafe', slug: 'print-agent-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
    });
  });

  test('revoke drops the agent live socket immediately — HTTP alone is not enough', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { printAgents: [
      { token: 'live-token', agentId: 'agent-live', platform: 'windows', createdAt: new Date() },
    ] } });
    const { client } = await connect({ agentToken: 'live-token' });
    assert.deepEqual(await idsInEventually(`agents:${restaurant._id}`), [client.id]);

    const req = { user: { restaurantId: restaurant._id.toString() }, params: { agentId: 'agent-live' } };
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(p) { this._json = p; return this; } };
    await revokePrintAgent(req, res, () => {});
    assert.equal(res.statusCode, 200);

    await new Promise((r) => setTimeout(r, 150));
    assert.deepEqual(await idsIn(`agents:${restaurant._id}`), [], 'the revoked agent must stop receiving print:job broadcasts, not just fail its next HTTP call');
    assert.equal(client.connected, false);
  });

  test('revoking one agent does not disconnect another agent paired at the same restaurant', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { printAgents: [
      { token: 'tok-a', agentId: 'agent-a', platform: 'windows', createdAt: new Date() },
      { token: 'tok-b', agentId: 'agent-b', platform: 'android', createdAt: new Date() },
    ] } });
    const a = await connect({ agentToken: 'tok-a' });
    const b = await connect({ agentToken: 'tok-b' });
    await idsInEventually(`agents:${restaurant._id}`, { deadlineMs: 2000 });

    const req = { user: { restaurantId: restaurant._id.toString() }, params: { agentId: 'agent-a' } };
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(p) { this._json = p; return this; } };
    await revokePrintAgent(req, res, () => {});
    assert.equal(res.statusCode, 200);

    await new Promise((r) => setTimeout(r, 150));
    assert.equal(a.client.connected, false);
    assert.equal(b.client.connected, true, 'revoking agent-a must not drop agent-b');
    b.client.disconnect();
  });
});
