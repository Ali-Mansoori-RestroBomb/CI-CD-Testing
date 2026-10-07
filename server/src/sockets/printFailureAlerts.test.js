// Failed-print alerts (flags.printFailureAlerts).
//
// 2026-09-19: Jalaram's main kitchen printer failed every ticket for ~9 hours
// (159 KOTs, all "LAN printer connection timeout") and nobody noticed — the
// failure was recorded on the PrintJob and told to no human. These tests pin
// the staff-facing signal: print:failed on a failed ack (and when a job is
// queued with no agent to hand it to), print:ok when a printer prints again —
// and that NOTHING new is emitted while the flag is off.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Server } from 'socket.io';
import { io as Client } from 'socket.io-client';
import http from 'http';

let mongoServer, Restaurant, PrintJob, attachOrderSocket, queuePrintJob, setPrinterIo, signToken;
let resetPrintAlertsCache;
let httpServer, ioServer, port, restaurant;
const clients = [];

before(async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  PrintJob = (await import('../models/PrintJob.js')).default;
  ({ attachOrderSocket } = await import('./order.socket.js'));
  ({ queuePrintJob, setPrinterIo } = await import('../services/printer.service.js'));
  ({ signToken } = await import('../services/auth.service.js'));
  ({ _resetPrintAlertsCache: resetPrintAlertsCache } = await import('../services/printAlerts.service.js'));
  httpServer = http.createServer();
  ioServer = new Server(httpServer);
  attachOrderSocket(ioServer);
  setPrinterIo(ioServer);
  await new Promise((resolve) => httpServer.listen(0, resolve));
  port = httpServer.address().port;
});

after(async () => {
  for (const c of clients) c.close();
  ioServer.close();
  httpServer.close();
  await mongoose.disconnect();
  await mongoServer.stop();
});

async function seed(flagOn) {
  for (const c of clients.splice(0)) c.close();
  await Promise.all([Restaurant.deleteMany({}), PrintJob.deleteMany({})]);
  resetPrintAlertsCache();
  restaurant = await Restaurant.create({
    name: 'Alert Cafe', slug: `alert-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
    flags: { printFailureAlerts: flagOn },
    printAgents: [
      { token: 'tok-a', agentId: 'a-1', platform: 'windows', printerKeys: ['bill', 'kot', 'kot-kitchen'], createdAt: new Date() },
    ],
  });
}

async function connectClient(auth) {
  const client = Client(`http://localhost:${port}`, { auth, reconnection: false, transports: ['websocket'] });
  clients.push(client);
  await new Promise((resolve, reject) => { client.on('connect', resolve); client.on('connect_error', reject); });
  // Server-side joins/listeners are set up after async lookups; give them a beat.
  await new Promise((r) => setTimeout(r, 250));
  return client;
}

const connectAgent = () => connectClient({ agentToken: 'tok-a' });
const connectStaff = () => connectClient({
  token: signToken({ id: String(new mongoose.Types.ObjectId()), role: 'owner', restaurantId: String(restaurant._id), email: 'o@x.com' }),
});

/** Collect every emit of `event` on `client`. */
function collect(client, event) {
  const got = [];
  client.on(event, (p) => got.push(p));
  return got;
}

const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms));

/** Queue a KOT with the agent connected, and return the jobId the agent was handed. */
async function queueToAgent(agent, opts = {}) {
  const jobs = collect(agent, 'print:job');
  await queuePrintJob(restaurant._id, Buffer.from('ticket'), {
    type: 'kot', printerKey: 'kot-kitchen', label: 'KOT #12 T4', ...opts,
  });
  await settle(200);
  assert.equal(jobs.length, 1, 'agent was handed the job');
  return jobs[0].jobId;
}

describe('print:failed on a failed ack', () => {
  test('flag on: staff hear print:failed with the job fields, never the payload', async () => {
    await seed(true);
    const agent = await connectAgent();
    const staff = await connectStaff();
    const failed = collect(staff, 'print:failed');
    const agentHeard = collect(agent, 'print:failed');

    const jobId = await queueToAgent(agent);
    agent.emit('print:ack', { jobId, status: 'failed', error: 'LAN printer connection timeout', agentId: 'a-1' });
    await settle();

    assert.equal(failed.length, 1);
    const ev = failed[0];
    assert.equal(ev.jobId, jobId);
    assert.equal(ev.printerKey, 'kot-kitchen');
    assert.equal(ev.type, 'kot');
    assert.equal(ev.label, 'KOT #12 T4');
    assert.equal(ev.error, 'LAN printer connection timeout');
    assert.ok(ev.at && !Number.isNaN(new Date(ev.at).getTime()), 'carries a timestamp');
    assert.equal(ev.payload, undefined, 'the bill bytes never go to staff screens');
    assert.deepEqual(agentHeard, [], 'print agents are not in the staff room');

    // Printing's own write is untouched.
    const job = await PrintJob.findById(jobId).lean();
    assert.equal(job.status, 'failed');
    assert.equal(job.agentAcked.errorMessage, 'LAN printer connection timeout');
  });

  test('a second ack for the same job emits nothing more (first ack wins)', async () => {
    await seed(true);
    const agent = await connectAgent();
    const staff = await connectStaff();
    const failed = collect(staff, 'print:failed');

    const jobId = await queueToAgent(agent);
    agent.emit('print:ack', { jobId, status: 'failed', error: 'boom', agentId: 'a-1' });
    await settle();
    agent.emit('print:ack', { jobId, status: 'failed', error: 'boom again', agentId: 'a-1' });
    await settle();

    assert.equal(failed.length, 1);
  });

  test('flag off: nothing is emitted, the job is still marked failed', async () => {
    await seed(false);
    const agent = await connectAgent();
    const staff = await connectStaff();
    const failed = collect(staff, 'print:failed');

    const jobId = await queueToAgent(agent);
    agent.emit('print:ack', { jobId, status: 'failed', error: 'LAN printer connection timeout', agentId: 'a-1' });
    await settle();

    assert.deepEqual(failed, []);
    assert.equal((await PrintJob.findById(jobId).lean()).status, 'failed');
  });
});

describe('print:ok on a successful ack', () => {
  test('flag on: staff hear print:ok for that printer', async () => {
    await seed(true);
    const agent = await connectAgent();
    const staff = await connectStaff();
    const ok = collect(staff, 'print:ok');

    const jobId = await queueToAgent(agent);
    agent.emit('print:ack', { jobId, status: 'ok', agentId: 'a-1' });
    await settle();

    assert.equal(ok.length, 1);
    assert.equal(ok[0].printerKey, 'kot-kitchen');
    assert.ok(ok[0].at);
    assert.equal((await PrintJob.findById(jobId).lean()).status, 'printed');
  });

  test('flag off: no print:ok', async () => {
    await seed(false);
    const agent = await connectAgent();
    const staff = await connectStaff();
    const ok = collect(staff, 'print:ok');

    const jobId = await queueToAgent(agent);
    agent.emit('print:ack', { jobId, status: 'ok', agentId: 'a-1' });
    await settle();

    assert.deepEqual(ok, []);
    assert.equal((await PrintJob.findById(jobId).lean()).status, 'printed');
  });
});

describe('print:failed when no agent is connected', () => {
  test('flag on: reason no_agent, the job stays pending', async () => {
    await seed(true);
    const staff = await connectStaff();
    const failed = collect(staff, 'print:failed');

    const job = await queuePrintJob(restaurant._id, Buffer.from('bill'), { type: 'receipt', printerKey: 'bill', label: 'Bill #7' });
    await settle();

    assert.equal(failed.length, 1);
    assert.equal(failed[0].jobId, String(job._id));
    assert.equal(failed[0].reason, 'no_agent');
    assert.equal(failed[0].error, 'No print agent connected');
    assert.equal(failed[0].printerKey, 'bill');
    assert.equal(failed[0].type, 'receipt');
    assert.equal(failed[0].label, 'Bill #7');
    assert.equal(failed[0].payload, undefined);
    assert.equal((await PrintJob.findById(job._id).lean()).status, 'pending');
  });

  test('flag off: nothing is emitted', async () => {
    await seed(false);
    const staff = await connectStaff();
    const failed = collect(staff, 'print:failed');

    await queuePrintJob(restaurant._id, Buffer.from('bill'), { type: 'receipt', printerKey: 'bill' });
    await settle();

    assert.deepEqual(failed, []);
  });

  test('an agent that IS connected gets the job and no alert is raised', async () => {
    await seed(true);
    const agent = await connectAgent();
    const staff = await connectStaff();
    const failed = collect(staff, 'print:failed');

    await queueToAgent(agent);
    await settle();

    assert.deepEqual(failed, []);
  });
});

// The /print-jobs retry endpoint reprints a PENDING job only once it is older
// than STALE_PENDING_MS, on the promise that the agent connect handler will
// never replay it. This pins that promise against the real replay code: if the
// replay window ever grows, this fails before a ticket can print twice.
//
// STALE_PENDING_MS is 40 min against a 30-min replay window: the margin covers
// an agent (the Android one prints sequentially) still working through a batch
// it was handed by a replay just before the window closed.
describe('replay window vs STALE_PENDING_MS', () => {
  test('replay resends only the last 30 min; STALE_PENDING_MS keeps a margin past it', async () => {
    await seed(true);
    const { STALE_PENDING_MS } = await import('../controllers/printJobs.controller.js');
    assert.equal(STALE_PENDING_MS, 40 * 60 * 1000);
    const now = Date.now();
    const base = { restaurantId: restaurant._id, type: 'kot', printerKey: 'kot-kitchen', payload: 'eA==', status: 'pending', attempts: 0 };
    const stale = new mongoose.Types.ObjectId();
    const margin = new mongoose.Types.ObjectId();
    const young = new mongoose.Types.ObjectId();
    await PrintJob.collection.insertMany([
      { ...base, _id: stale, label: 'stale', createdAt: new Date(now - STALE_PENDING_MS - 1000) },
      { ...base, _id: margin, label: 'margin', createdAt: new Date(now - 30.5 * 60 * 1000) },
      { ...base, _id: young, label: 'young', createdAt: new Date(now - 25 * 60 * 1000) },
    ]);
    const client = Client(`http://localhost:${port}`, { auth: { agentToken: 'tok-a' }, reconnection: false, transports: ['websocket'] });
    clients.push(client);
    const got = [];
    client.on('print:job', (j) => got.push(j.jobId));
    await new Promise((resolve, reject) => { client.on('connect', resolve); client.on('connect_error', reject); });
    await settle(500);
    assert.ok(got.includes(String(young)), 'a job inside the window is replayed');
    assert.ok(!got.includes(String(margin)), 'a job at 30.5 min is already outside the replay window');
    assert.ok(!got.includes(String(stale)), 'a job past STALE_PENDING_MS is never replayed');
  });
});

describe('print:failed carries the ticket\'s queue time', () => {
  test('ack failure: createdAt is the job\'s createdAt, not the failure time', async () => {
    await seed(true);
    const agent = await connectAgent();
    const staff = await connectStaff();
    const failed = collect(staff, 'print:failed');
    const jobId = await queueToAgent(agent);
    const doc = await PrintJob.findById(jobId).lean();
    agent.emit('print:ack', { jobId, status: 'failed', error: 'boom', agentId: 'a-1' });
    await settle();
    assert.equal(failed.length, 1);
    assert.equal(new Date(failed[0].createdAt).getTime(), new Date(doc.createdAt).getTime());
  });

  test('no agent: createdAt is the job\'s createdAt', async () => {
    await seed(true);
    const staff = await connectStaff();
    const failed = collect(staff, 'print:failed');
    const job = await queuePrintJob(restaurant._id, Buffer.from('bill'), { type: 'receipt', printerKey: 'bill' });
    await settle();
    assert.equal(failed.length, 1);
    assert.equal(new Date(failed[0].createdAt).getTime(), new Date(job.createdAt).getTime());
  });
});

describe('printer redirect reaches the right agent', () => {
  test('a redirected job is routed to the agent that holds the TARGET key', async () => {
    await seed(true);
    const { invalidateRedirectCache } = await import('../services/printRedirect.service.js');
    await Restaurant.updateOne({ _id: restaurant._id }, {
      $set: {
        'printAgents.0.printerKeys': ['bill'],
        printRedirects: [{ fromKey: 'kot-kitchen', toKey: 'bill', setAt: new Date(), expiresAt: new Date(Date.now() + 60 * 60 * 1000) }],
      },
    });
    invalidateRedirectCache(restaurant._id);
    const agent = await connectAgent();
    const jobs = collect(agent, 'print:job');
    const job = await queuePrintJob(restaurant._id, Buffer.from('kot'), { type: 'kot', printerKey: 'kot-kitchen', label: 'KOT #9' });
    await settle(300);
    assert.equal(job.printerKey, 'bill');
    assert.equal(job.redirectedFrom, 'kot-kitchen');
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].printerKey, 'bill');
    assert.equal(jobs[0].jobId, String(job._id));
  });
});
