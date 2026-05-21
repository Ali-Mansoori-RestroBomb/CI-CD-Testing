import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Server } from 'socket.io';
import { io as Client } from 'socket.io-client';
import http from 'http';

describe('order.socket — agentToken auth via printAgents[]', () => {
  let mongoServer, Restaurant, attachOrderSocket, httpServer, ioServer, port;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ attachOrderSocket } = await import('./order.socket.js'));

    httpServer = http.createServer();
    ioServer = new Server(httpServer);
    attachOrderSocket(ioServer);
    await new Promise((resolve) => httpServer.listen(0, resolve));
    port = httpServer.address().port;
  });

  after(async () => {
    ioServer.close();
    httpServer.close();
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
  });

  test('accepts token that matches a printAgents[] entry', async () => {
    await Restaurant.create({
      name: 'R', slug: 'r-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgents: [{ token: 'array-tok-1', platform: 'windows', createdAt: new Date() }],
    });

    const client = Client(`http://localhost:${port}`, {
      auth: { agentToken: 'array-tok-1' },
      reconnection: false,
      transports: ['websocket'],
    });

    // Wait for either connect+stability or disconnect (server rejection).
    // If the server rejects the token it calls socket.disconnect(true) after the
    // async DB lookup; the client will get a 'disconnect' event shortly after
    // 'connect'. We settle the promise with the final state after a brief pause.
    const result = await new Promise((resolve, reject) => {
      let connected = false;
      client.on('connect', () => { connected = true; });
      client.on('disconnect', () => { connected = false; resolve('disconnected'); });
      client.on('connect_error', (err) => reject(err));
      // Allow 500 ms for the server-side async rejection to propagate if it will.
      setTimeout(() => resolve(connected ? 'connected' : 'disconnected'), 500);
    });

    assert.equal(result, 'connected', 'Expected connection to remain open for valid printAgents[] token');
    client.disconnect();
  });

  test('rejects unknown agentToken', async () => {
    const client = Client(`http://localhost:${port}`, {
      auth: { agentToken: 'nope' },
      reconnection: false,
      transports: ['websocket'],
    });

    // Server calls disconnect(true) after async lookup; wait for that event.
    await new Promise((resolve) => {
      client.on('disconnect', resolve);
      client.on('connect', () => {
        // connect fires before async auth; disconnect follows once the DB lookup returns null.
      });
      setTimeout(resolve, 2000);
    });

    assert.ok(!client.connected);
  });
});
