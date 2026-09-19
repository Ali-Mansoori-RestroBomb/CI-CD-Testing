// Reroute a dead printer's tickets to a working one (flags.printFailureAlerts).
//
//   GET    /restaurants/:rid/print-jobs/targets?from=<key>   working printers to send to
//   POST   /restaurants/:rid/print-jobs/reroute { jobIds, toKey }   the failed tickets, now
//   POST   /restaurants/:rid/print-redirects { fromKey, toKey }     NEW tickets, until end of day
//   DELETE /restaurants/:rid/print-redirects/:fromKey               stop (+ a test slip to fromKey)
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

let mongod, app, Restaurant, Staff, Session, PrintJob, signToken, queuePrintJob, redirectSvc;
let restaurant, other;

const MIN = 60 * 1000;
const HOUR = 60 * MIN;

async function issueToken(role, rest = restaurant) {
  const staff = await Staff.create({
    restaurantId: rest._id,
    email: `${role}-${Math.random().toString(36).slice(2)}@test.com`,
    passwordHash: 'unused',
    name: role,
    role: role === 'owner' ? 'manager' : role,
  });
  const jwt = signToken({ id: String(staff._id), role, restaurantId: String(rest._id), email: staff.email });
  await Session.create({
    userId: staff._id, userModel: 'Staff', restaurantId: rest._id,
    tokenHash: crypto.createHash('sha256').update(jwt).digest('hex'),
  });
  return { jwt, id: String(staff._id) };
}

async function job(fields) {
  const now = new Date();
  const doc = {
    _id: new mongoose.Types.ObjectId(),
    restaurantId: restaurant._id,
    type: 'kot',
    printerKey: 'kot-kitchen',
    payload: Buffer.from('ESC-POS').toString('base64'),
    label: 'KOT #1',
    status: 'failed',
    attempts: 1,
    printedAt: now,
    failReason: 'LAN printer connection timeout',
    createdAt: now,
    updatedAt: now,
    ...fields,
  };
  if (doc.status === 'pending') { delete doc.printedAt; delete doc.failReason; }
  await PrintJob.collection.insertOne(doc);
  return doc;
}

function fakeIo() {
  const emitted = [];
  return {
    emitted,
    to: (room) => ({ emit: (event, payload) => emitted.push({ room, event, payload }) }),
    in: () => ({ fetchSockets: async () => [] }),
  };
}

const withIo = async (io, fn) => {
  const prev = app.get('io');
  app.set('io', io);
  try { return await fn(); } finally { app.set('io', prev); }
};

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
  ({ queuePrintJob } = await import('../services/printer.service.js'));
  redirectSvc = await import('../services/printRedirect.service.js');
  app = (await import('../app.js')).default;
});

after(async () => { await mongoose.disconnect(); await mongod.stop(); });

const mkRestaurant = (name, flagOn, extra = {}) => Restaurant.create({
  name,
  slug: `${name.toLowerCase().replace(/\W+/g, '-')}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@test.com`, phone: '0', passwordHash: 'h' },
  plan: { tier: 'growth', isActive: true },
  settings: { printerType: 'agent', timezone: 'Asia/Kolkata', businessDayStart: '06:00' },
  flags: { printFailureAlerts: flagOn },
  printAgents: [
    // Counter PC: connected now, holds the bill printer and the main kot printer.
    { token: 'tok-counter', agentId: 'a-counter', platform: 'windows', printerKeys: ['bill', 'kot', 'kot-kitchen'], lastSeenAt: new Date(), createdAt: new Date() },
    // Bar tablet: last seen 5 minutes ago — not connected.
    { token: 'tok-bar', agentId: 'a-bar', platform: 'android', printerKeys: ['kot-bar'], lastSeenAt: new Date(Date.now() - 5 * MIN), createdAt: new Date() },
  ],
  ...extra,
});

beforeEach(async () => {
  await Promise.all([Restaurant, Staff, Session, PrintJob].map((M) => M.deleteMany({})));
  redirectSvc.invalidateRedirectCache();
  restaurant = await mkRestaurant('Reroute Cafe', true);
  other = await mkRestaurant('Other Cafe', true);
  // Recent history: bill prints fine, kot's last job failed, kot-kitchen is dead,
  // kot-bar printed but its agent is gone.
  await job({ printerKey: 'bill', type: 'receipt', status: 'printed', printedAt: new Date(Date.now() - 2 * MIN), createdAt: new Date(Date.now() - 2 * MIN) });
  await job({ printerKey: 'kot', status: 'printed', printedAt: new Date(Date.now() - 20 * MIN), createdAt: new Date(Date.now() - 20 * MIN) });
  await job({ printerKey: 'kot', status: 'failed', createdAt: new Date(Date.now() - 3 * MIN) });
  await job({ printerKey: 'kot-bar', status: 'printed', printedAt: new Date(Date.now() - 1 * MIN), createdAt: new Date(Date.now() - 1 * MIN) });
});

const url = (path, rid = restaurant._id) => `/api/v1/restaurants/${rid}${path}`;
const auth = (jwt) => ({ Authorization: `Bearer ${jwt}` });

describe('flag gate', () => {
  test('flag off: all four endpoints 404 and nothing is written', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.printFailureAlerts': false } });
    const { jwt } = await issueToken('owner');
    const j = await job({});
    assert.equal((await request(app).get(url('/print-jobs/targets?from=kot-kitchen')).set(auth(jwt))).status, 404);
    assert.equal((await request(app).post(url('/print-jobs/reroute')).set(auth(jwt)).send({ jobIds: [String(j._id)], toKey: 'bill' })).status, 404);
    assert.equal((await request(app).post(url('/print-redirects')).set(auth(jwt)).send({ fromKey: 'kot-kitchen', toKey: 'bill' })).status, 404);
    assert.equal((await request(app).delete(url('/print-redirects/kot-kitchen')).set(auth(jwt))).status, 404);
    const r = await Restaurant.findById(restaurant._id).lean();
    assert.deepEqual(r.printRedirects, []);
    assert.equal((await PrintJob.findById(j._id).lean()).retriedAt, undefined);
  });
});

describe('GET /print-jobs/targets', () => {
  test('only printers held by a connected agent whose latest job in 30 min printed; never the source', async () => {
    const { jwt } = await issueToken('kitchen');
    const res = await request(app).get(url('/print-jobs/targets?from=kot-kitchen')).set(auth(jwt));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.targets.map((t) => t.printerKey), ['bill']);
    assert.ok(res.body.targets[0].lastPrintedAt);

    const fromBill = await request(app).get(url('/print-jobs/targets?from=bill')).set(auth(jwt));
    assert.deepEqual(fromBill.body.targets, [], 'kot failed last, kot-bar has no live agent, bill is the source');
  });

  test('a printer with nothing printed in the last 30 min is not offered', async () => {
    const { jwt } = await issueToken('owner');
    await PrintJob.deleteMany({ printerKey: 'bill' });
    await job({ printerKey: 'bill', status: 'printed', printedAt: new Date(Date.now() - 45 * MIN), createdAt: new Date(Date.now() - 45 * MIN) });
    const res = await request(app).get(url('/print-jobs/targets?from=kot-kitchen')).set(auth(jwt));
    assert.deepEqual(res.body.targets, []);
  });

  test('a printer that is itself being rerouted is not offered', async () => {
    const { jwt } = await issueToken('owner');
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { printRedirects: [{ fromKey: 'bill', toKey: 'kot', setAt: new Date(), expiresAt: new Date(Date.now() + HOUR) }] } });
    const res = await request(app).get(url('/print-jobs/targets?from=kot-kitchen')).set(auth(jwt));
    assert.deepEqual(res.body.targets, []);
  });
});

describe('POST /print-jobs/reroute', () => {
  test('queues copies on the chosen printer, stamps the originals, tells every till', async () => {
    const { jwt } = await issueToken('cashier');
    const a = await job({ label: 'KOT a' });
    const b = await job({ label: 'KOT b', status: 'pending', createdAt: new Date(Date.now() - 45 * MIN) });
    const young = await job({ label: 'young', status: 'pending', createdAt: new Date(Date.now() - 5 * MIN) });
    const io = fakeIo();
    const res = await withIo(io, () => request(app).post(url('/print-jobs/reroute')).set(auth(jwt))
      .send({ jobIds: [String(a._id), String(b._id), String(young._id)], toKey: 'bill' }));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body, { rerouted: 2, skipped: 1 });

    for (const orig of [a, b]) {
      const o = await PrintJob.findById(orig._id).lean();
      assert.equal(o.reroutedTo, 'bill');
      assert.ok(o.retriedAt && o.retryJobId);
      assert.equal(o.status, orig.status, 'status untouched');
      const copy = await PrintJob.findById(o.retryJobId).lean();
      assert.equal(copy.printerKey, 'bill');
      assert.equal(copy.payload, orig.payload);
      assert.equal(copy.label, orig.label);
      assert.equal(copy.type, orig.type);
    }
    assert.equal((await PrintJob.findById(young._id).lean()).retriedAt, undefined, 'a job that may still print is left alone');
    const resolved = io.emitted.filter((e) => e.event === 'print:resolved');
    assert.equal(resolved.length, 1);
    assert.deepEqual(resolved[0].payload.jobIds.sort(), [String(a._id), String(b._id)].sort());
  });

  test('two taps at once reroute a ticket once', async () => {
    const t1 = await issueToken('owner');
    const t2 = await issueToken('cashier');
    const a = await job({ label: 'KOT once' });
    const send = (t) => request(app).post(url('/print-jobs/reroute')).set(auth(t)).send({ jobIds: [String(a._id)], toKey: 'bill' });
    const [r1, r2] = await Promise.all([send(t1.jwt), send(t2.jwt)]);
    assert.equal(r1.body.rerouted + r2.body.rerouted, 1);
    assert.equal(await PrintJob.countDocuments({ restaurantId: restaurant._id, printerKey: 'bill', label: 'KOT once' }), 1);
  });

  test('a target that is not working right now is refused (409), nothing claimed', async () => {
    const { jwt } = await issueToken('owner');
    const a = await job({});
    for (const toKey of ['kot', 'kot-bar', 'kot-kitchen', 'nope']) {
      const res = await request(app).post(url('/print-jobs/reroute')).set(auth(jwt)).send({ jobIds: [String(a._id)], toKey });
      assert.equal(res.status, 409, `${toKey}: ${JSON.stringify(res.body)}`);
      assert.ok(res.body.error.length > 10);
    }
    assert.equal((await PrintJob.findById(a._id).lean()).retriedAt, undefined);
  });

  test('the copy goes exactly where staff chose, even if that key is redirected meanwhile', async () => {
    const { jwt } = await issueToken('owner');
    const a = await job({});
    const res = await request(app).post(url('/print-jobs/reroute')).set(auth(jwt)).send({ jobIds: [String(a._id)], toKey: 'bill' });
    assert.equal(res.body.rerouted, 1);
    const o = await PrintJob.findById(a._id).lean();
    const copy = await PrintJob.findById(o.retryJobId).lean();
    assert.equal(copy.printerKey, 'bill');
    assert.equal(copy.redirectedFrom, undefined);
  });

  test('printing off (none) → 409; junk or too many ids → 400; other restaurant\'s ids ignored', async () => {
    const { jwt } = await issueToken('owner');
    const theirs = await job({ restaurantId: other._id });
    const res = await request(app).post(url('/print-jobs/reroute')).set(auth(jwt)).send({ jobIds: [String(theirs._id)], toKey: 'bill' });
    assert.deepEqual(res.body, { rerouted: 0, skipped: 1 });
    assert.equal((await request(app).post(url('/print-jobs/reroute')).set(auth(jwt)).send({ jobIds: 'x', toKey: 'bill' })).status, 400);
    const many = Array.from({ length: 201 }, () => String(new mongoose.Types.ObjectId()));
    assert.equal((await request(app).post(url('/print-jobs/reroute')).set(auth(jwt)).send({ jobIds: many, toKey: 'bill' })).status, 400);
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'settings.printerType': 'none' } });
    assert.equal((await request(app).post(url('/print-jobs/reroute')).set(auth(jwt)).send({ jobIds: [String(theirs._id)], toKey: 'bill' })).status, 409);
  });
});

describe('POST /print-redirects', () => {
  test('sets a redirect until the end of the business day; new tickets follow it at once', async () => {
    const { jwt, id } = await issueToken('manager');
    // Warm the cache with "no redirect" first — the endpoint must invalidate it.
    const before = await queuePrintJob(restaurant._id, Buffer.from('x'), { type: 'kot', printerKey: 'kot-kitchen' });
    assert.equal(before.printerKey, 'kot-kitchen');

    const io = fakeIo();
    const res = await withIo(io, () => request(app).post(url('/print-redirects')).set(auth(jwt)).send({ fromKey: 'kot-kitchen', toKey: 'bill' }));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.redirects.length, 1);
    const r = res.body.redirects[0];
    assert.equal(r.fromKey, 'kot-kitchen');
    assert.equal(r.toKey, 'bill');

    const { businessWindow } = await import('../utils/businessWindow.js');
    const { businessDayKey } = await import('../utils/analyticsPeriod.js');
    const { businessDayOffsetMinutes } = await import('../utils/operatingHours.js');
    const rest = await Restaurant.findById(restaurant._id).lean();
    const key = businessDayKey(new Date(), 'Asia/Kolkata', businessDayOffsetMinutes(rest));
    const expected = businessWindow(rest, key, key).end;
    assert.equal(new Date(r.expiresAt).getTime(), expected.getTime());
    assert.ok(new Date(r.expiresAt).getTime() > Date.now());
    assert.equal(String(rest.printRedirects[0].setBy), id);

    const after = await queuePrintJob(restaurant._id, Buffer.from('x'), { type: 'kot', printerKey: 'kot-kitchen' });
    assert.equal(after.printerKey, 'bill');
    assert.equal(after.redirectedFrom, 'kot-kitchen');

    const changed = io.emitted.filter((e) => e.event === 'print:redirect_changed');
    assert.equal(changed.length, 1);
    assert.equal(changed[0].room, `staff:${restaurant._id}`);
    assert.equal(changed[0].payload.redirects[0].toKey, 'bill');
  });

  test('one redirect per printer: setting it again replaces it', async () => {
    const { jwt } = await issueToken('owner');
    await request(app).post(url('/print-redirects')).set(auth(jwt)).send({ fromKey: 'kot-kitchen', toKey: 'bill' });
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'printAgents.0.printerKeys': ['bill', 'kot', 'kot-kitchen', 'kot-2'] } });
    await job({ printerKey: 'kot-2', status: 'printed', printedAt: new Date(), createdAt: new Date() });
    const res = await request(app).post(url('/print-redirects')).set(auth(jwt)).send({ fromKey: 'kot-kitchen', toKey: 'kot-2' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.redirects.map((r) => `${r.fromKey}>${r.toKey}`), ['kot-kitchen>kot-2']);
  });

  test('no chains: refuses a target that is itself redirected, or a source something is redirected to', async () => {
    const { jwt } = await issueToken('owner');
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { printRedirects: [{ fromKey: 'kot', toKey: 'bill', setAt: new Date(), expiresAt: new Date(Date.now() + HOUR) }] } });
    redirectSvc.invalidateRedirectCache(restaurant._id);
    // Every printer involved is otherwise working, so only the chain rule refuses.
    await job({ printerKey: 'kot-kitchen', status: 'printed', printedAt: new Date(), createdAt: new Date() });
    await job({ printerKey: 'kot', status: 'printed', printedAt: new Date(), createdAt: new Date() });
    // bill is a target of kot → bill cannot be redirected away.
    const a = await request(app).post(url('/print-redirects')).set(auth(jwt)).send({ fromKey: 'bill', toKey: 'kot-kitchen' });
    assert.equal(a.status, 409, JSON.stringify(a.body));
    assert.match(a.body.error, /already receiving/i);
    // kot is redirected → nothing may be redirected onto kot.
    const b = await request(app).post(url('/print-redirects')).set(auth(jwt)).send({ fromKey: 'kot-kitchen', toKey: 'kot' });
    assert.equal(b.status, 409, JSON.stringify(b.body));
    assert.match(b.body.error, /itself being rerouted/i);
  });

  test('refuses a target that is not working, and a printer onto itself', async () => {
    const { jwt } = await issueToken('owner');
    for (const body of [{ fromKey: 'kot-kitchen', toKey: 'kot-bar' }, { fromKey: 'bill', toKey: 'bill' }]) {
      const res = await request(app).post(url('/print-redirects')).set(auth(jwt)).send(body);
      assert.ok([400, 409].includes(res.status), JSON.stringify(res.body));
    }
    assert.deepEqual((await Restaurant.findById(restaurant._id).lean()).printRedirects, []);
  });
});

describe('DELETE /print-redirects/:fromKey', () => {
  test('stops the redirect, sends one test slip to the original printer, tells every till', async () => {
    const { jwt } = await issueToken('owner');
    await request(app).post(url('/print-redirects')).set(auth(jwt)).send({ fromKey: 'kot-kitchen', toKey: 'bill' });
    const io = fakeIo();
    const res = await withIo(io, () => request(app).delete(url('/print-redirects/kot-kitchen')).set(auth(jwt)));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.redirects, []);
    assert.equal(res.body.testTicket, true);

    const slip = await PrintJob.findOne({ restaurantId: restaurant._id, label: /rerouting stopped/i }).lean();
    assert.ok(slip, 'a test slip was queued');
    assert.equal(slip.printerKey, 'kot-kitchen');
    assert.equal(slip.redirectedFrom, undefined);

    const next = await queuePrintJob(restaurant._id, Buffer.from('x'), { type: 'kot', printerKey: 'kot-kitchen' });
    assert.equal(next.printerKey, 'kot-kitchen', 'new tickets go back to the original printer at once');
    assert.equal(io.emitted.filter((e) => e.event === 'print:redirect_changed').length, 1);
  });

  test('stopping a redirect that is not there sends no slip', async () => {
    const { jwt } = await issueToken('owner');
    const res = await request(app).delete(url('/print-redirects/kot-kitchen')).set(auth(jwt));
    assert.equal(res.status, 200);
    assert.equal(res.body.testTicket, false);
    assert.equal(await PrintJob.countDocuments({ label: /rerouting stopped/i }), 0);
  });
});

describe('GET /print-jobs/unresolved carries the active redirects', () => {
  test('active only; expired ones are left out', async () => {
    const { jwt } = await issueToken('kitchen');
    await Restaurant.updateOne({ _id: restaurant._id }, {
      $set: {
        printRedirects: [
          { fromKey: 'kot-kitchen', toKey: 'bill', setAt: new Date(), expiresAt: new Date(Date.now() + HOUR) },
          { fromKey: 'kot-bar', toKey: 'bill', setAt: new Date(), expiresAt: new Date(Date.now() - HOUR) },
        ],
      },
    });
    const res = await request(app).get(url('/print-jobs/unresolved')).set(auth(jwt));
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.redirects.map((r) => r.fromKey), ['kot-kitchen']);
  });
});

describe('auth', () => {
  test('kitchen may read targets but not reroute or redirect', async () => {
    const { jwt } = await issueToken('kitchen');
    const a = await job({});
    assert.equal((await request(app).get(url('/print-jobs/targets?from=kot-kitchen')).set(auth(jwt))).status, 200);
    assert.equal((await request(app).post(url('/print-jobs/reroute')).set(auth(jwt)).send({ jobIds: [String(a._id)], toKey: 'bill' })).status, 403);
    assert.equal((await request(app).post(url('/print-redirects')).set(auth(jwt)).send({ fromKey: 'kot-kitchen', toKey: 'bill' })).status, 403);
    assert.equal((await request(app).delete(url('/print-redirects/kot-kitchen')).set(auth(jwt))).status, 403);
  });

  test('another restaurant\'s routes → 403', async () => {
    const { jwt } = await issueToken('owner');
    assert.equal((await request(app).get(url('/print-jobs/targets?from=kot', other._id)).set(auth(jwt))).status, 403);
    assert.equal((await request(app).post(url('/print-redirects', other._id)).set(auth(jwt)).send({ fromKey: 'kot-kitchen', toKey: 'bill' })).status, 403);
    assert.equal((await request(app).delete(url('/print-redirects/kot-kitchen', other._id)).set(auth(jwt))).status, 403);
    assert.deepEqual((await Restaurant.findById(other._id).lean()).printRedirects, []);
  });
});
