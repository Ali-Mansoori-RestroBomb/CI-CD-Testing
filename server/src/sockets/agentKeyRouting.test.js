// Print jobs must reach the agent that owns the printerKey — and nobody else.
//
// The fan-out used to go to every agent in the outlet with no filter, and the ack
// handler marks a job failed on the FIRST ack from ANY agent. An agent without the
// key fails in microseconds (a sync config read); the one that owns it needs a TCP
// round-trip to the printer. So the wrong agent always won, and the job was marked
// failed while the right printer was still printing it.
//
// Fixing it in the ack handler would be a race patch. The fix is at the source:
// only send the job to agents that claim the key.

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Server } from 'socket.io';
import { io as Client } from 'socket.io-client';
import http from 'http';

let mongoServer, Restaurant, PrintJob, attachOrderSocket, queuePrintJob, setPrinterIo;
let httpServer, ioServer, port, restaurant;

const TANDOOR_TOK = 'tok-tandoor';
const COUNTER_TOK = 'tok-counter';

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
});

after(async () => {
  ioServer.close();
  httpServer.close();
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await Promise.all([Restaurant.deleteMany({}), PrintJob.deleteMany({})]);
  restaurant = await Restaurant.create({
    name: 'Seven Printers', slug: 'seven-' + Date.now(),
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
    printAgents: [
      { token: TANDOOR_TOK, agentId: 'a-tandoor', platform: 'windows', printerKeys: ['kot-tandoor'], createdAt: new Date() },
      { token: COUNTER_TOK, agentId: 'a-counter', platform: 'windows', printerKeys: ['bill', 'kot'], createdAt: new Date() },
    ],
  });
});

/** Connect an agent, say hello, and collect every print:job it is sent. */
async function connectAgent(token, agentId, printerKeys) {
  const client = Client(`http://localhost:${port}`, {
    auth: { agentToken: token }, reconnection: false, transports: ['websocket'],
  });
  const received = [];
  client.on('print:job', (job) => received.push(job));
  await new Promise((resolve, reject) => {
    client.on('connect', resolve);
    client.on('connect_error', reject);
  });
  // The per-key rooms are joined off agent:hello, so wait for the server to have
  // processed it rather than racing the next emit.
  client.emit('agent:hello', { agentId, version: '1.0.0', printerKeys });
  await new Promise((r) => setTimeout(r, 250));
  return { client, received };
}

const keysOf = (received) => received.map((j) => j.printerKey).sort();

describe('print jobs reach only the agent that owns the key', () => {
  test('a station job goes to that station agent alone', async () => {
    const tandoor = await connectAgent(TANDOOR_TOK, 'a-tandoor', ['kot-tandoor']);
    const counter = await connectAgent(COUNTER_TOK, 'a-counter', ['bill', 'kot']);
    try {
      await queuePrintJob(restaurant._id, Buffer.from('tandoor ticket'), {
        type: 'kot', printerKey: 'kot-tandoor', label: 'KOT [Tandoor]',
      });
      await new Promise((r) => setTimeout(r, 250));

      assert.deepEqual(keysOf(tandoor.received), ['kot-tandoor']);
      assert.deepEqual(counter.received, [], 'the counter agent must never see a job it cannot print');
    } finally {
      tandoor.client.close(); counter.client.close();
    }
  });

  test('the bill goes to the counter agent alone', async () => {
    const tandoor = await connectAgent(TANDOOR_TOK, 'a-tandoor', ['kot-tandoor']);
    const counter = await connectAgent(COUNTER_TOK, 'a-counter', ['bill', 'kot']);
    try {
      await queuePrintJob(restaurant._id, Buffer.from('bill'), { type: 'receipt', printerKey: 'bill' });
      await new Promise((r) => setTimeout(r, 250));

      assert.deepEqual(keysOf(counter.received), ['bill']);
      assert.deepEqual(tandoor.received, []);
    } finally {
      tandoor.client.close(); counter.client.close();
    }
  });

  test('one machine holding many keys receives every one of them', async () => {
    // The master-PC topology: a single agent wired to seven LAN printers.
    const keys = ['bill', 'kot', 'kot-tandoor', 'kot-chinese', 'kot-tikka', 'kot-dessert', 'kot-bar'];
    await Restaurant.updateOne(
      { _id: restaurant._id, 'printAgents.token': COUNTER_TOK },
      { $set: { 'printAgents.$.printerKeys': keys } }
    );
    const master = await connectAgent(COUNTER_TOK, 'a-counter', keys);
    try {
      for (const k of keys) {
        await queuePrintJob(restaurant._id, Buffer.from(k), { type: 'kot', printerKey: k });
      }
      await new Promise((r) => setTimeout(r, 400));
      assert.deepEqual(keysOf(master.received), [...keys].sort());
    } finally {
      master.client.close();
    }
  });

  test('a key nobody claims still reaches ONE agent, so the ticket is not lost and not doubled', async () => {
    // The owner mapped a station whose printer was never set up on any machine.
    // Dropping it would lose the food, so it still goes out and the agent-side
    // fallback prints it on that machine's default printer.
    //
    // It goes to exactly one agent, though: sending an orphan ticket to every
    // machine means every machine's default printer prints it, which is the same
    // duplicate this routing exists to avoid.
    const tandoor = await connectAgent(TANDOOR_TOK, 'a-tandoor', ['kot-tandoor']);
    const counter = await connectAgent(COUNTER_TOK, 'a-counter', ['bill', 'kot']);
    try {
      await queuePrintJob(restaurant._id, Buffer.from('orphan'), { type: 'kot', printerKey: 'kot-nobody' });
      await new Promise((r) => setTimeout(r, 250));

      const delivered = [...keysOf(tandoor.received), ...keysOf(counter.received)];
      assert.deepEqual(delivered, ['kot-nobody'], 'exactly one machine gets the orphan ticket, not both');
    } finally {
      tandoor.client.close(); counter.client.close();
    }
  });
});

describe('the reconnect replay respects key ownership too', () => {
  test('an agent is replayed only its own pending jobs', async () => {
    // Jobs queued while everyone was offline. On connect the server used to replay
    // ALL of them to whoever turned up first — which fail-acked another printer's
    // tickets before that printer had even connected.
    await PrintJob.create([
      { restaurantId: restaurant._id, type: 'kot', printerKey: 'kot-tandoor', payload: 'dA==' },
      { restaurantId: restaurant._id, type: 'receipt', printerKey: 'bill', payload: 'Yg==' },
      { restaurantId: restaurant._id, type: 'kot', printerKey: 'kot-nobody', payload: 'bg==' },
    ]);

    const tandoor = await connectAgent(TANDOOR_TOK, 'a-tandoor', ['kot-tandoor']);
    try {
      // Its own key, plus the orphan nobody can claim. Never the bill.
      assert.deepEqual(keysOf(tandoor.received), ['kot-nobody', 'kot-tandoor']);
    } finally {
      tandoor.client.close();
    }
  });

  test('a legacy agent with no registered keys is still replayed everything', async () => {
    // printAgents[] entries predating key assignment, and the deprecated
    // printAgentToken path, must keep working exactly as before.
    await Restaurant.updateOne(
      { _id: restaurant._id, 'printAgents.token': TANDOOR_TOK },
      { $set: { 'printAgents.$.printerKeys': [] } }
    );
    await PrintJob.create([
      { restaurantId: restaurant._id, type: 'kot', printerKey: 'kot-tandoor', payload: 'dA==' },
      { restaurantId: restaurant._id, type: 'receipt', printerKey: 'bill', payload: 'Yg==' },
    ]);

    const legacy = await connectAgent(TANDOOR_TOK, 'a-tandoor', []);
    try {
      assert.deepEqual(keysOf(legacy.received), ['bill', 'kot-tandoor']);
    } finally {
      legacy.client.close();
    }
  });
});
