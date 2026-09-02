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
