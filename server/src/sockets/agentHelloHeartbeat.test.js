// PERF-018: agent:hello is also the 30 s heartbeat, and it cost up to five
// Restaurant round trips per connected agent (seed keys, main update, legacy
// fallback, re-read keys, re-read hub role). These tests pin its contract —
// what it persists, that an owner's manual key assignment always wins, the
// legacy single-token pairing, the hub:role answer — and its cost.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Server } from 'socket.io';
import { io as Client } from 'socket.io-client';
import http from 'http';

let mongoServer, Restaurant, PrintJob, attachOrderSocket, queuePrintJob, setPrinterIo;
let httpServer, ioServer, port, restaurant;
const clients = [];

// Count operations on the restaurants collection.
let restaurantOps = [];
function countRestaurantOps(coll, method) {
  if (coll === 'restaurants') restaurantOps.push(method);
}

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  PrintJob = (await import('../models/PrintJob.js')).default;
  ({ attachOrderSocket } = await import('./order.socket.js'));
  ({ queuePrintJob, setPrinterIo } = await import('../services/printer.service.js'));
  httpServer = http.createServer();
  ioServer = new Server(httpServer);
  attachOrderSocket(ioServer);
  setPrinterIo(ioServer);
  await new Promise((resolve) => httpServer.listen(0, resolve));
  port = httpServer.address().port;
  mongoose.set('debug', countRestaurantOps);
});

after(async () => {
  mongoose.set('debug', false);
  for (const c of clients) c.close();
  ioServer.close();
  httpServer.close();
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  for (const c of clients.splice(0)) c.close();
  await Promise.all([Restaurant.deleteMany({}), PrintJob.deleteMany({})]);
  restaurant = await Restaurant.create({
    name: 'Heartbeat Cafe', slug: `hb-${Date.now()}`,
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
    printAgents: [
      { token: 'tok-auto', agentId: 'a-auto', platform: 'windows', printerKeys: [], createdAt: new Date() },
      { token: 'tok-manual', agentId: 'a-manual', platform: 'windows', printerKeys: ['kot-tandoor'], printerKeysManual: true, createdAt: new Date() },
    ],
  });
});

async function connect(token) {
  const client = Client(`http://localhost:${port}`, { auth: { agentToken: token }, reconnection: false, transports: ['websocket'] });
  clients.push(client);
  await new Promise((resolve, reject) => { client.on('connect', resolve); client.on('connect_error', reject); });
  // The server registers its agent:hello listener after an async token lookup;
  // a hello sent before that is dropped (same wait as agentKeyRouting.test.js).
  await new Promise((r) => setTimeout(r, 250));
  return client;
}

/** Send hello and resolve with the hub:role reply (the handler's last step). */
function hello(client, payload) {
  const role = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('no hub:role reply within 3s')), 3000);
    client.once('hub:role', (r) => { clearTimeout(t); resolve(r); });
  });
  client.emit('agent:hello', payload);
  return role;
}

const agentByToken = async (token) => (await Restaurant.findById(restaurant._id).lean()).printAgents.find((a) => a.token === token);

describe('agent:hello heartbeat', () => {
  test('persists agentId, version, lastSeenAt, lanAddresses and op counts', async () => {
    const c = await connect('tok-auto');
    const before = Date.now();
    await hello(c, { agentId: 'a-auto-2', version: '1.2.3', printerKeys: ['bill'], lanAddresses: ['192.168.1.5', 'bogus'], undrainedOps: 3, deadLetteredOps: -1 });
    const a = await agentByToken('tok-auto');
    assert.equal(a.agentId, 'a-auto-2');
    assert.equal(a.version, '1.2.3');
    assert.ok(new Date(a.lastSeenAt).getTime() >= before - 5);
    assert.deepEqual(a.lanAddresses, ['192.168.1.5']);
    assert.equal(a.undrainedOps, 3);
    assert.equal(a.deadLetteredOps, 0);
  });

  test('agent-reported keys seed an entry the owner has not assigned', async () => {
    // No manual printer in this shop (see the next test for why that matters).
    await Restaurant.updateOne({ _id: restaurant._id }, { $pull: { printAgents: { token: 'tok-manual' } } });
    const c = await connect('tok-auto');
    await hello(c, { agentId: 'a-auto', version: '1', printerKeys: ['bill', 'kot'] });
    assert.deepEqual((await agentByToken('tok-auto')).printerKeys, ['bill', 'kot']);
  });

  test('pre-existing behaviour kept: while any printer is manual, others are not seeded', async () => {
    // Deliberately unchanged by PERF-018 — changing it re-routes live printing.
    const c = await connect('tok-auto');
    await hello(c, { agentId: 'a-auto', version: '1', printerKeys: ['bill', 'kot'] });
    assert.deepEqual((await agentByToken('tok-auto')).printerKeys, []);
  });

  test('an owner\'s manual assignment is never overwritten, and routing follows it', async () => {
    const c = await connect('tok-manual');
    const got = [];
    c.on('print:job', (j) => got.push(j.printerKey));
    await hello(c, { agentId: 'a-manual', version: '1', printerKeys: ['bill', 'kot'] });
    assert.deepEqual((await agentByToken('tok-manual')).printerKeys, ['kot-tandoor']);
    await queuePrintJob(restaurant._id, Buffer.from('tandoor'), { type: 'kot', printerKey: 'kot-tandoor' });
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(got.includes('kot-tandoor'), 'the manually-assigned key reaches this agent');
  });

  test('hub:role: enabled only for the designated hub with the flag and the plan feature', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, {
      $set: { 'flags.offlineHub': true, hub: { agentId: 'a-auto', port: 7222 }, 'plan.tier': 'growth', 'plan.isActive': true },
    });
    const c = await connect('tok-auto');
    const role = await hello(c, { agentId: 'a-auto', version: '1' });
    assert.equal(role.port, 7222);
    // Whatever the tier grants, the answer must match what the plan table says.
    const { hasPlanFeature } = await import('../config/plans.js');
    const doc = await Restaurant.findById(restaurant._id).lean();
    assert.equal(role.enabled, hasPlanFeature(doc, 'offlineMode'));
    const other = await connect('tok-manual');
    const notHub = await hello(other, { agentId: 'a-manual', version: '1' });
    assert.equal(notHub.enabled, false, 'a non-designated agent is never told it is the hub');
  });

  test('legacy single-token pairing still records status and gets a hub:role reply', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { printAgentToken: 'tok-legacy' } });
    const c = await connect('tok-legacy');
    const role = await hello(c, { agentId: 'a-legacy', version: '0.9', printerKeys: ['bill'] });
    assert.equal(role.enabled, false);
    const doc = await Restaurant.findById(restaurant._id).lean();
    assert.equal(doc.printAgentStatus.agentId, 'a-legacy');
    assert.deepEqual(doc.printAgentStatus.printerKeys, ['bill']);
  });

  test('a heartbeat costs at most TWO Restaurant round trips (was four)', async () => {
    const c = await connect('tok-auto');
    await hello(c, { agentId: 'a-auto', version: '1', printerKeys: ['bill'] }); // first hello
    restaurantOps = [];
    await hello(c, { agentId: 'a-auto', version: '1', printerKeys: ['bill'] }); // heartbeat with keys
    assert.equal(restaurantOps.length, 2, `ops: ${restaurantOps.join(', ')}`);
    restaurantOps = [];
    await hello(c, { agentId: 'a-auto', version: '1' }); // heartbeat without keys
    assert.equal(restaurantOps.length, 1, `ops: ${restaurantOps.join(', ')}`);
  });
});
