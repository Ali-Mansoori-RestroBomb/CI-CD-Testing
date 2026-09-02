import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import { io as ioClient } from 'socket.io-client';

const TOKEN = 'agent-token-lan-test';
let mongoServer, Restaurant, attachOrderSocket, httpServer, ioServer, port, restaurant;

describe('agent:hello — lanAddresses reach printAgents[]', () => {
  before(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    ({ default: Restaurant } = await import('../models/Restaurant.js'));
    ({ attachOrderSocket } = await import('./order.socket.js'));
    // Fixture shape copied from server/src/sockets/order.socket.test.js — Restaurant
    // requires slug and the owner subdoc, and creation fails validation without them.
    restaurant = await Restaurant.create({
      name: 'LAN Test', slug: 'lan-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'lan@test.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgents: [{ token: TOKEN, agentId: 'a-1', platform: 'windows', createdAt: new Date() }],
    });
    httpServer = createServer();
    ioServer = new Server(httpServer);
    attachOrderSocket(ioServer);
    await new Promise((r) => httpServer.listen(0, r));
    port = httpServer.address().port;
  });

  after(async () => {
    ioServer?.close(); httpServer?.close();
    await mongoose.disconnect(); await mongoServer?.stop();
  });

  const hello = async (payload) => {
    const c = ioClient(`http://localhost:${port}`, { auth: { agentToken: TOKEN }, transports: ['websocket'] });
    await new Promise((r) => c.on('connect', r));
    // Wait for the server-side async connection handler (Restaurant.findOne + role
    // assignment) to finish registering its agent:hello listener before emitting.
    // Same race documented in order.socket.test.js:147-150 — without this, hello
    // arrives before socket.data.role is set and the event is dropped.
    await new Promise((r) => setTimeout(r, 200));
    c.emit('agent:hello', payload);
    await new Promise((r) => setTimeout(r, 250));
    c.close();
    const fresh = await Restaurant.findById(restaurant._id).lean();
    return fresh.printAgents[0];
  };

  test('stores the reported addresses', async () => {
    const agent = await hello({ agentId: 'a-1', version: '1.3.0', lanAddresses: ['192.168.0.188', '10.0.0.5'] });
    assert.deepEqual(agent.lanAddresses, ['192.168.0.188', '10.0.0.5']);
  });

  test('rejects anything that is not a dotted quad — this value is handed to a browser', async () => {
    const agent = await hello({ agentId: 'a-1', lanAddresses: ['192.168.0.9', 'evil.example.com', 'javascript:alert(1)'] });
    assert.deepEqual(agent.lanAddresses, ['192.168.0.9']);
  });

  test('caps the list so a VPN-laden machine cannot grow the document', async () => {
    const many = Array.from({ length: 20 }, (_, i) => `10.0.0.${i + 1}`);
    const agent = await hello({ agentId: 'a-1', lanAddresses: many });
    assert.equal(agent.lanAddresses.length, 8);
  });
});

describe('agent:hello — hub:role obeys the offlineMode plan feature, not just flags.offlineHub', () => {
  // GET/PUT /me/hub are gated by requireActivePlan + requirePlanFeature('offlineMode')
  // (restaurant.routes.js), but this socket push is what actually starts a hub
  // process on the counter PC — it needs the same gate, applied inline against
  // Restaurant.plan the way requirePlanFeature does (planFeatures.js).
  //
  // Self-contained Mongo + http/socket.io scaffolding — deliberately NOT sharing the
  // outer describe's `mongoServer`/`httpServer`/`port`, which are torn down in ITS
  // own `after()` before this describe's tests run (sibling `describe` blocks run
  // in file order, sequentially).
  let mongoServer2, httpServer2, ioServer2, port2, Restaurant2;

  before(async () => {
    mongoServer2 = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer2.getUri());
    ({ default: Restaurant2 } = await import('../models/Restaurant.js'));
    const { attachOrderSocket: attach2 } = await import('./order.socket.js');
    httpServer2 = createServer();
    ioServer2 = new Server(httpServer2);
    attach2(ioServer2);
    await new Promise((r) => httpServer2.listen(0, r));
    port2 = httpServer2.address().port;
  });

  after(async () => {
    ioServer2?.close(); httpServer2?.close();
    await mongoose.disconnect(); await mongoServer2?.stop();
  });

  const capture = async (token, payload) => {
    const c = ioClient(`http://localhost:${port2}`, { auth: { agentToken: token }, transports: ['websocket'] });
    await new Promise((r) => c.on('connect', r));
    // Same connect-handler race documented above in `hello()`.
    await new Promise((r) => setTimeout(r, 200));
    const rolePromise = new Promise((resolve) => c.once('hub:role', resolve));
    c.emit('agent:hello', payload);
    const role = await Promise.race([
      rolePromise,
      new Promise((resolve) => setTimeout(() => resolve(undefined), 1500)),
    ]);
    c.close();
    return role;
  };

  test('flags.offlineHub true + designated hub, but plan lacks offlineMode (starter) — told enabled: false', async () => {
    const token = 'hub-plan-starter-token';
    await Restaurant2.create({
      name: 'Hub Plan Starter', slug: 'hub-plan-starter-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'hubplanstarter@test.com', phone: '0000000002', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      flags: { offlineHub: true },
      hub: { agentId: 'hub-agent-starter', port: 7180 },
      printAgents: [{ token, agentId: 'hub-agent-starter', platform: 'windows', createdAt: new Date() }],
    });

    const role = await capture(token, { agentId: 'hub-agent-starter', version: '1.0.0' });
    assert.ok(role, 'hub:role must still be emitted — the agent needs the answer, just a negative one');
    assert.equal(role.enabled, false);
  });

  test('same designation on a plan WITH offlineMode (growth) — told enabled: true', async () => {
    // Positive control: proves the false above is really the plan gate, not some
    // unrelated mismatch (e.g. isDesignatedHub) that would produce false regardless.
    const token = 'hub-plan-growth-token';
    await Restaurant2.create({
      name: 'Hub Plan Growth', slug: 'hub-plan-growth-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'hubplangrowth@test.com', phone: '0000000003', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      flags: { offlineHub: true },
      hub: { agentId: 'hub-agent-growth', port: 7180 },
      printAgents: [{ token, agentId: 'hub-agent-growth', platform: 'windows', createdAt: new Date() }],
    });

    const role = await capture(token, { agentId: 'hub-agent-growth', version: '1.0.0' });
    assert.ok(role);
    assert.equal(role.enabled, true);
  });
});
