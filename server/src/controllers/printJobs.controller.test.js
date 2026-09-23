// /restaurants/:restaurantId/print-jobs/* — list, reprint and dismiss the
// tickets that did not print (flags.printFailureAlerts).
//
// Pins: the flag gate (404 while off), what "unresolved" means, that the list
// never carries the bill bytes, that a reprint is a NEW job through the normal
// queue with the original stamped (never re-statused), that two staff tapping
// Reprint at once print once, tenant isolation, and who may do what.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

let mongod, app, Restaurant, Staff, Session, PrintJob, signToken;
let restaurant, other;

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

async function issueToken(role, rest = restaurant, extraClaims = {}) {
  const staff = await Staff.create({
    restaurantId: rest._id,
    email: `${role}-${Math.random().toString(36).slice(2)}@test.com`,
    passwordHash: 'unused',
    name: role,
    role: role === 'owner' ? 'manager' : role,
  });
  const jwt = signToken({ id: String(staff._id), role, restaurantId: String(rest._id), email: staff.email, ...extraClaims });
  await Session.create({
    userId: staff._id,
    userModel: 'Staff',
    restaurantId: rest._id,
    tokenHash: crypto.createHash('sha256').update(jwt).digest('hex'),
  });
  return { jwt, id: String(staff._id) };
}

/** Insert raw so createdAt can be back-dated (timestamps would overwrite it). */
async function job(fields) {
  const now = new Date();
  const doc = {
    _id: new mongoose.Types.ObjectId(),
    restaurantId: restaurant._id,
    type: 'kot',
    printerKey: 'kot-kitchen',
    payload: Buffer.from('ESC-POS-BYTES').toString('base64'),
    label: 'KOT #1',
    status: 'failed',
    attempts: 1,
    printedAt: now,
    failReason: 'LAN printer connection timeout',
    agentAcked: { agentId: 'a-1', status: 'failed', ackedAt: now, errorMessage: 'LAN printer connection timeout' },
    createdAt: now,
    updatedAt: now,
    ...fields,
  };
  if (doc.status === 'pending') { delete doc.printedAt; delete doc.agentAcked; delete doc.failReason; }
  await PrintJob.collection.insertOne(doc);
  return doc;
}

const base = (rid = restaurant._id) => `/api/v1/restaurants/${rid}/print-jobs`;

before(async () => {
  process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
  process.env.JWT_SECRET = 'x'.repeat(40);
  mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongod.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  Staff = (await import('../models/Staff.js')).default;
  Session = (await import('../models/Session.js')).default;
  PrintJob = (await import('../models/PrintJob.js')).default;
  ({ signToken } = await import('../services/auth.service.js'));
  app = (await import('../app.js')).default;
});

after(async () => { await mongoose.disconnect(); await mongod.stop(); });

const mkRestaurant = (name, flagOn) => Restaurant.create({
  name,
  slug: `${name.toLowerCase().replace(/\W+/g, '-')}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@test.com`, phone: '0', passwordHash: 'h' },
  plan: { tier: 'growth', isActive: true },
  settings: { printerType: 'agent' },
  flags: { printFailureAlerts: flagOn },
});

/** A stand-in Socket.IO server: records emits, reports `agents` sockets in any room. */
function fakeIo({ agents = 0 } = {}) {
  const emitted = [];
  return {
    emitted,
    to: (room) => ({ emit: (event, payload) => emitted.push({ room, event, payload }) }),
    in: () => ({ fetchSockets: async () => Array.from({ length: agents }, (_, i) => ({ id: `s${i}` })) }),
  };
}

beforeEach(async () => {
  await Promise.all([Restaurant, Staff, Session, PrintJob].map((M) => M.deleteMany({})));
  restaurant = await mkRestaurant('Alert Cafe', true);
  other = await mkRestaurant('Other Cafe', true);
});

describe('flag gate', () => {
  test('flag off: every endpoint answers 404 and writes nothing', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.printFailureAlerts': false } });
    const { jwt } = await issueToken('owner');
    const j = await job({});
    const auth = { Authorization: `Bearer ${jwt}` };

    const list = await request(app).get(`${base()}/unresolved`).set(auth);
    assert.equal(list.status, 404, JSON.stringify(list.body));
    const retry = await request(app).post(`${base()}/retry`).set(auth).send({ jobIds: [String(j._id)] });
    assert.equal(retry.status, 404);
    const dismiss = await request(app).post(`${base()}/dismiss`).set(auth).send({ jobIds: [String(j._id)] });
    assert.equal(dismiss.status, 404);

    assert.equal(await PrintJob.countDocuments({}), 1);
    const same = await PrintJob.findById(j._id).lean();
    assert.equal(same.retriedAt, undefined);
    assert.equal(same.dismissedAt, undefined);
  });
});

describe('GET /print-jobs/unresolved', () => {
  test('lists failed + stuck-pending jobs in the window, and nothing else', async () => {
    const { jwt } = await issueToken('owner');
    const now = Date.now();
    const failed = await job({ label: 'failed-recent', createdAt: new Date(now - 30 * MIN) });
    const stuck = await job({ label: 'pending-5min', status: 'pending', printerKey: 'bill', type: 'receipt', createdAt: new Date(now - 5 * MIN) });
    await job({ label: 'pending-fresh', status: 'pending', createdAt: new Date(now - 30 * 1000) });
    await job({ label: 'retried', retriedAt: new Date(), retryJobId: new mongoose.Types.ObjectId() });
    await job({ label: 'dismissed', dismissedAt: new Date() });
    await job({ label: 'too-old', createdAt: new Date(now - 13 * HOUR) });
    await job({ label: 'printed', status: 'printed' });
    await job({ label: 'other-tenant', restaurantId: other._id });

    const res = await request(app).get(`${base()}/unresolved`).set('Authorization', `Bearer ${jwt}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const labels = res.body.jobs.map((j) => j.label).sort();
    assert.deepEqual(labels, ['failed-recent', 'pending-5min']);

    const f = res.body.jobs.find((j) => j.label === 'failed-recent');
    assert.equal(f.jobId, String(failed._id));
    assert.equal(f.printerKey, 'kot-kitchen');
    assert.equal(f.type, 'kot');
    assert.equal(f.status, 'failed');
    assert.equal(f.error, 'LAN printer connection timeout');
    assert.ok(f.createdAt);

    const p = res.body.jobs.find((j) => j.label === 'pending-5min');
    assert.equal(p.jobId, String(stuck._id));
    assert.equal(p.status, 'pending');
    assert.equal(p.reason, 'no_agent');

    for (const j of res.body.jobs) {
      assert.equal(j.payload, undefined, 'never the bill bytes');
    }
    assert.ok(!JSON.stringify(res.body).includes(Buffer.from('ESC-POS-BYTES').toString('base64')));
  });

  test('?hours narrows the window, and is capped', async () => {
    const { jwt } = await issueToken('owner');
    const now = Date.now();
    await job({ label: 'h0', createdAt: new Date(now - 10 * MIN) });
    await job({ label: 'h2', createdAt: new Date(now - 2 * HOUR) });
    await job({ label: 'h30', createdAt: new Date(now - 30 * HOUR) });

    const one = await request(app).get(`${base()}/unresolved?hours=1`).set('Authorization', `Bearer ${jwt}`);
    assert.deepEqual(one.body.jobs.map((j) => j.label), ['h0']);

    const huge = await request(app).get(`${base()}/unresolved?hours=9999`).set('Authorization', `Bearer ${jwt}`);
    assert.deepEqual(huge.body.jobs.map((j) => j.label).sort(), ['h0', 'h2'], 'capped at 24h');
  });
});

describe('POST /print-jobs/retry', () => {
  test('queues a copy with identical payload/printerKey/type/label and stamps the original', async () => {
    const { jwt, id } = await issueToken('cashier');
    const orig = await job({ label: 'KOT #12 T4' });

    const res = await request(app).post(`${base()}/retry`).set('Authorization', `Bearer ${jwt}`).send({ jobIds: [String(orig._id)] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body, { retried: 1, skipped: 0 });

    const after = await PrintJob.findById(orig._id).lean();
    assert.equal(after.status, 'failed', 'the original keeps its status');
    assert.ok(after.retriedAt);
    assert.equal(String(after.retriedBy), id);
    assert.ok(after.retryJobId);

    const copy = await PrintJob.findById(after.retryJobId).lean();
    assert.equal(copy.status, 'pending');
    assert.equal(copy.payload, orig.payload);
    assert.equal(copy.printerKey, orig.printerKey);
    assert.equal(copy.type, orig.type);
    assert.equal(copy.label, orig.label);
    assert.equal(String(copy.restaurantId), String(restaurant._id));

    const list = await request(app).get(`${base()}/unresolved`).set('Authorization', `Bearer ${jwt}`);
    assert.deepEqual(list.body.jobs, [], 'a retried job is resolved');
  });

  test('a job already retried is skipped, not printed twice', async () => {
    const { jwt } = await issueToken('owner');
    const orig = await job({});
    const send = () => request(app).post(`${base()}/retry`).set('Authorization', `Bearer ${jwt}`).send({ jobIds: [String(orig._id)] });
    assert.deepEqual((await send()).body, { retried: 1, skipped: 0 });
    assert.deepEqual((await send()).body, { retried: 0, skipped: 1 });
    assert.equal(await PrintJob.countDocuments({ restaurantId: restaurant._id }), 2);
  });

  test('two staff tapping Reprint at once print it once', async () => {
    const a = await issueToken('owner');
    const b = await issueToken('cashier');
    const orig = await job({});
    const send = (t) => request(app).post(`${base()}/retry`).set('Authorization', `Bearer ${t}`).send({ jobIds: [String(orig._id)] });
    const [r1, r2] = await Promise.all([send(a.jwt), send(b.jwt)]);
    assert.equal(r1.body.retried + r2.body.retried, 1);
    assert.equal(r1.body.skipped + r2.body.skipped, 1);
    assert.equal(await PrintJob.countDocuments({ restaurantId: restaurant._id }), 2, 'exactly one copy');
  });

  test('another restaurant\'s job ids are ignored', async () => {
    const { jwt } = await issueToken('owner');
    const theirs = await job({ restaurantId: other._id });
    const res = await request(app).post(`${base()}/retry`).set('Authorization', `Bearer ${jwt}`).send({ jobIds: [String(theirs._id)] });
    assert.deepEqual(res.body, { retried: 0, skipped: 1 });
    const untouched = await PrintJob.findById(theirs._id).lean();
    assert.equal(untouched.retriedAt, undefined);
    assert.equal(await PrintJob.countDocuments({}), 1);
  });

  test('a job still waiting for an agent is not reprinted (it may yet print)', async () => {
    const { jwt } = await issueToken('owner');
    const waiting = await job({ status: 'pending', createdAt: new Date(Date.now() - 5 * MIN) });
    const res = await request(app).post(`${base()}/retry`).set('Authorization', `Bearer ${jwt}`).send({ jobIds: [String(waiting._id)] });
    assert.deepEqual(res.body, { retried: 0, skipped: 1 });
    assert.equal(await PrintJob.countDocuments({}), 1);
  });

  test('a dismissed job is not reprinted', async () => {
    const { jwt } = await issueToken('owner');
    const gone = await job({ dismissedAt: new Date() });
    const res = await request(app).post(`${base()}/retry`).set('Authorization', `Bearer ${jwt}`).send({ jobIds: [String(gone._id)] });
    assert.deepEqual(res.body, { retried: 0, skipped: 1 });
  });

  test('junk ids are skipped; more than 200 ids is refused; a non-array is refused', async () => {
    const { jwt } = await issueToken('owner');
    const auth = { Authorization: `Bearer ${jwt}` };
    const junk = await request(app).post(`${base()}/retry`).set(auth).send({ jobIds: ['nope', '123'] });
    assert.equal(junk.status, 200);
    assert.deepEqual(junk.body, { retried: 0, skipped: 2 });

    const many = Array.from({ length: 201 }, () => String(new mongoose.Types.ObjectId()));
    const big = await request(app).post(`${base()}/retry`).set(auth).send({ jobIds: many });
    assert.equal(big.status, 400);

    const bad = await request(app).post(`${base()}/retry`).set(auth).send({ jobIds: 'x' });
    assert.equal(bad.status, 400);
  });
});

describe('POST /print-jobs/dismiss', () => {
  test('stamps dismissedAt/By and drops the job from the list; status untouched', async () => {
    const { jwt, id } = await issueToken('manager');
    const a = await job({ label: 'a' });
    const b = await job({ label: 'b', status: 'pending', createdAt: new Date(Date.now() - 5 * MIN) });
    const theirs = await job({ restaurantId: other._id });

    const res = await request(app).post(`${base()}/dismiss`).set('Authorization', `Bearer ${jwt}`)
      .send({ jobIds: [String(a._id), String(b._id), String(theirs._id)] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body, { dismissed: 2 });

    const da = await PrintJob.findById(a._id).lean();
    assert.ok(da.dismissedAt);
    assert.equal(String(da.dismissedBy), id);
    assert.equal(da.status, 'failed');
    assert.equal((await PrintJob.findById(theirs._id).lean()).dismissedAt, undefined);

    const list = await request(app).get(`${base()}/unresolved`).set('Authorization', `Bearer ${jwt}`);
    assert.deepEqual(list.body.jobs, []);
  });
});

describe('auth', () => {
  test('no token → 401', async () => {
    const res = await request(app).get(`${base()}/unresolved`);
    assert.equal(res.status, 401);
  });

  test('another restaurant\'s route → 403', async () => {
    const { jwt } = await issueToken('owner');
    const auth = { Authorization: `Bearer ${jwt}` };
    const theirs = await job({ restaurantId: other._id });
    assert.equal((await request(app).get(`${base(other._id)}/unresolved`).set(auth)).status, 403);
    assert.equal((await request(app).post(`${base(other._id)}/retry`).set(auth).send({ jobIds: [String(theirs._id)] })).status, 403);
    assert.equal((await request(app).post(`${base(other._id)}/dismiss`).set(auth).send({ jobIds: [String(theirs._id)] })).status, 403);
    assert.equal((await PrintJob.findById(theirs._id).lean()).retriedAt, undefined);
  });

  test('kitchen may list but not reprint or dismiss (same as the reprint endpoint)', async () => {
    const { jwt } = await issueToken('kitchen');
    const auth = { Authorization: `Bearer ${jwt}` };
    const j = await job({});
    assert.equal((await request(app).get(`${base()}/unresolved`).set(auth)).status, 200);
    assert.equal((await request(app).post(`${base()}/retry`).set(auth).send({ jobIds: [String(j._id)] })).status, 403);
    assert.equal((await request(app).post(`${base()}/dismiss`).set(auth).send({ jobIds: [String(j._id)] })).status, 403);
  });

  test('captain and supervisor may reprint (they can reprint from the POS today)', async () => {
    for (const role of ['captain', 'supervisor']) {
      const { jwt } = await issueToken(role);
      const j = await job({});
      const res = await request(app).post(`${base()}/retry`).set('Authorization', `Bearer ${jwt}`).send({ jobIds: [String(j._id)] });
      assert.equal(res.status, 200, `${role}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.retried, 1);
    }
  });

  test('module ticks (#28): orders:view lists but cannot reprint; orders:print can', async () => {
    const viewer = await issueToken('cashier', restaurant, { modulePerms: ['orders:view'] });
    const printer = await issueToken('cashier', restaurant, { modulePerms: ['orders:view', 'orders:print'] });
    const menuOnly = await issueToken('cashier', restaurant, { modulePerms: ['menu'] });
    const j = await job({});
    const retry = (t) => request(app).post(`${base()}/retry`).set('Authorization', `Bearer ${t}`).send({ jobIds: [String(j._id)] });

    assert.equal((await request(app).get(`${base()}/unresolved`).set('Authorization', `Bearer ${viewer.jwt}`)).status, 200);
    assert.equal((await retry(viewer.jwt)).status, 403);
    assert.equal((await request(app).get(`${base()}/unresolved`).set('Authorization', `Bearer ${menuOnly.jwt}`)).status, 403);
    const ok = await retry(printer.jwt);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.retried, 1);
  });

  test('accountant may not see the list', async () => {
    const { jwt } = await issueToken('accountant');
    assert.equal((await request(app).get(`${base()}/unresolved`).set('Authorization', `Bearer ${jwt}`)).status, 403);
  });
});

describe('fix round 1', () => {
  const withIo = async (io, fn) => {
    const prev = app.get('io');
    app.set('io', io);
    try { return await fn(); } finally { app.set('io', prev); }
  };

  test('pending jobs are classed: stale past the replay window, unconfirmed when an agent is connected', async () => {
    const { jwt } = await issueToken('owner');
    const now = Date.now();
    await job({ label: 'p5', status: 'pending', createdAt: new Date(now - 5 * MIN) });
    await job({ label: 'p45', status: 'pending', createdAt: new Date(now - 45 * MIN) });
    await job({ label: 'p35', status: 'pending', createdAt: new Date(now - 35 * MIN) });
    const get = () => request(app).get(`${base()}/unresolved`).set('Authorization', `Bearer ${jwt}`);

    const noAgent = await withIo(fakeIo({ agents: 0 }), get);
    const byLabel = (res) => Object.fromEntries(res.body.jobs.map((j) => [j.label, j.reason]));
    assert.deepEqual(byLabel(noAgent), { p5: 'no_agent', p35: 'no_agent', p45: 'stale' });
    assert.equal(noAgent.body.agentConnected, false);

    const withAgent = await withIo(fakeIo({ agents: 1 }), get);
    assert.deepEqual(byLabel(withAgent), { p5: 'unconfirmed', p35: 'unconfirmed', p45: 'stale' });
    assert.equal(withAgent.body.agentConnected, true);
    const p5 = withAgent.body.jobs.find((j) => j.label === 'p5');
    assert.notEqual(p5.error, 'No print agent connected', 'never claims the agent is offline when it is not');
  });

  test('a stale pending job (older than STALE_PENDING_MS, 40 min) can be reprinted; a younger one cannot', async () => {
    const { jwt } = await issueToken('owner');
    const now = Date.now();
    const stale = await job({ label: 'stale', status: 'pending', createdAt: new Date(now - 45 * MIN) });
    // Past the 30-min replay window but inside the 40-min margin: an agent may
    // still be working through it, so it is not reprintable yet.
    const young = await job({ label: 'young', status: 'pending', createdAt: new Date(now - 35 * MIN) });
    const res = await request(app).post(`${base()}/retry`).set('Authorization', `Bearer ${jwt}`)
      .send({ jobIds: [String(stale._id), String(young._id)] });
    assert.deepEqual(res.body, { retried: 1, skipped: 1 });
    const orig = await PrintJob.findById(stale._id).lean();
    assert.equal(orig.status, 'pending', 'the original keeps its status');
    assert.ok(orig.retriedAt && orig.retryJobId);
    const copy = await PrintJob.findById(orig.retryJobId).lean();
    assert.equal(copy.payload, stale.payload);
    assert.equal(copy.status, 'pending');
    assert.equal((await PrintJob.findById(young._id).lean()).retriedAt, undefined);
  });

  // Same guard as the manual reprint (order.controller.js printOrderEscpos):
  // only 'none' refuses. A bluetooth/browser_print store with a paired agent
  // still sends every KOT and bill through that agent, so it must be able to
  // reprint through it too.
  test('retry refuses with 409 only when printing is off (none); every other mode reprints', async () => {
    const { jwt } = await issueToken('owner');
    const j = await job({});
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'settings.printerType': 'none' } });
    const off = await request(app).post(`${base()}/retry`).set('Authorization', `Bearer ${jwt}`).send({ jobIds: [String(j._id)] });
    assert.equal(off.status, 409, JSON.stringify(off.body));
    assert.ok(off.body.error && off.body.error.length > 10);
    assert.equal((await PrintJob.findById(j._id).lean()).retriedAt, undefined, 'nothing claimed');
    assert.equal(await PrintJob.countDocuments({}), 1, 'nothing queued');

    for (const mode of ['bluetooth', 'browser_print', 'agent']) {
      await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'settings.printerType': mode } });
      const one = await job({ label: mode });
      const res = await request(app).post(`${base()}/retry`).set('Authorization', `Bearer ${jwt}`).send({ jobIds: [String(one._id)] });
      assert.equal(res.status, 200, `${mode}: ${JSON.stringify(res.body)}`);
      assert.deepEqual(res.body, { retried: 1, skipped: 0 }, mode);
    }
  });

  test('if the copy was queued but linking it fails, the claim is KEPT (a retap must not print twice)', async () => {
    const { jwt } = await issueToken('owner');
    const j = await job({});
    const orig = PrintJob.updateOne;
    PrintJob.updateOne = function patched(filter, update, ...rest) {
      if (update?.$set?.retryJobId) return Promise.reject(new Error('link write failed'));
      return orig.call(this, filter, update, ...rest);
    };
    try {
      const res = await request(app).post(`${base()}/retry`).set('Authorization', `Bearer ${jwt}`).send({ jobIds: [String(j._id)] });
      assert.deepEqual(res.body, { retried: 1, skipped: 0 });
    } finally {
      PrintJob.updateOne = orig;
    }
    assert.ok((await PrintJob.findById(j._id).lean()).retriedAt, 'claim kept');
    const again = await request(app).post(`${base()}/retry`).set('Authorization', `Bearer ${jwt}`).send({ jobIds: [String(j._id)] });
    assert.deepEqual(again.body, { retried: 0, skipped: 1 });
    assert.equal(await PrintJob.countDocuments({}), 2, 'exactly one copy');
  });

  test('if no copy could be queued, the claim is released so it can be retried', async () => {
    const { jwt } = await issueToken('owner');
    const j = await job({});
    const orig = PrintJob.create;
    PrintJob.create = () => Promise.reject(new Error('db down'));
    try {
      const res = await request(app).post(`${base()}/retry`).set('Authorization', `Bearer ${jwt}`).send({ jobIds: [String(j._id)] });
      assert.deepEqual(res.body, { retried: 0, skipped: 1 });
    } finally {
      PrintJob.create = orig;
    }
    assert.equal((await PrintJob.findById(j._id).lean()).retriedAt, undefined, 'claim released');
  });

  test('retry and dismiss tell every till via print:resolved in the staff room', async () => {
    const { jwt } = await issueToken('owner');
    const a = await job({ label: 'a' });
    const b = await job({ label: 'b' });
    const theirs = await job({ restaurantId: other._id });
    const io = fakeIo();
    await withIo(io, async () => {
      await request(app).post(`${base()}/retry`).set('Authorization', `Bearer ${jwt}`).send({ jobIds: [String(a._id)] });
      await request(app).post(`${base()}/dismiss`).set('Authorization', `Bearer ${jwt}`).send({ jobIds: [String(b._id), String(theirs._id)] });
      // Nothing resolved → nothing emitted.
      await request(app).post(`${base()}/dismiss`).set('Authorization', `Bearer ${jwt}`).send({ jobIds: [String(b._id)] });
    });
    const resolved = io.emitted.filter((e) => e.event === 'print:resolved');
    assert.equal(resolved.length, 2);
    for (const e of resolved) assert.equal(e.room, `staff:${restaurant._id}`);
    assert.deepEqual(resolved[0].payload.jobIds, [String(a._id)]);
    assert.deepEqual(resolved[1].payload.jobIds, [String(b._id)]);
  });

  test('flag off: no print:resolved (nothing is written either)', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.printFailureAlerts': false } });
    const { jwt } = await issueToken('owner');
    const a = await job({});
    const io = fakeIo();
    await withIo(io, () => request(app).post(`${base()}/dismiss`).set('Authorization', `Bearer ${jwt}`).send({ jobIds: [String(a._id)] }));
    assert.deepEqual(io.emitted, []);
  });
});
