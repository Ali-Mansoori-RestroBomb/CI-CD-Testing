// Printer redirect (reroute a dead printer's NEW tickets to a working one).
//
// This pins the ONE owner-approved printing-path change (2026-09-19):
// queuePrintJob resolves printerKey through an active redirect — only while
// flags.printFailureAlerts is on and the redirect has not expired — and marks
// the job `redirectedFrom`. With the flag off, no redirect, or an expired one,
// the job is byte-identical to today's. The lookup is cached in-process (30 s)
// and invalidated by the redirect endpoints.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, PrintJob, queuePrintJob, setPrinterIo, redirect;
let restaurant;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  PrintJob = (await import('../models/PrintJob.js')).default;
  ({ queuePrintJob, setPrinterIo } = await import('./printer.service.js'));
  redirect = await import('./printRedirect.service.js');
  setPrinterIo(null);
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

const HOUR = 60 * 60 * 1000;

async function seed({ flag = true, redirects = [] } = {}) {
  await Promise.all([Restaurant.deleteMany({}), PrintJob.deleteMany({})]);
  redirect.invalidateRedirectCache();
  restaurant = await Restaurant.create({
    name: 'Redirect Cafe', slug: `redir-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
    flags: { printFailureAlerts: flag },
    printRedirects: redirects,
  });
}

const active = (fromKey, toKey, ms = HOUR) => ({ fromKey, toKey, setAt: new Date(), expiresAt: new Date(Date.now() + ms) });

beforeEach(async () => { await seed(); });

describe('queuePrintJob resolves an active redirect', () => {
  test('flag on + active redirect: the job goes to the target key, marked redirectedFrom', async () => {
    await seed({ redirects: [active('kot-kitchen', 'bill')] });
    const job = await queuePrintJob(restaurant._id, Buffer.from('kot'), { type: 'kot', printerKey: 'kot-kitchen', label: 'KOT #1' });
    assert.equal(job.printerKey, 'bill');
    assert.equal(job.redirectedFrom, 'kot-kitchen');
    const doc = await PrintJob.findById(job._id).lean();
    assert.equal(doc.printerKey, 'bill');
    assert.equal(doc.redirectedFrom, 'kot-kitchen');
    assert.equal(doc.label, 'KOT #1');
    assert.equal(doc.type, 'kot');
  });

  test('other keys are untouched by a redirect', async () => {
    await seed({ redirects: [active('kot-kitchen', 'bill')] });
    const job = await queuePrintJob(restaurant._id, Buffer.from('bill'), { type: 'receipt', printerKey: 'kot-bar' });
    const doc = await PrintJob.findById(job._id).lean();
    assert.equal(doc.printerKey, 'kot-bar');
    assert.equal('redirectedFrom' in doc, false);
  });

  for (const [name, opts] of [
    ['flag off', { flag: false, redirects: [active('kot-kitchen', 'bill')] }],
    ['no redirect', { flag: true, redirects: [] }],
    ['expired redirect', { flag: true, redirects: [active('kot-kitchen', 'bill', -1000)] }],
  ]) {
    test(`${name}: the job is exactly what it is today`, async () => {
      await seed(opts);
      const job = await queuePrintJob(restaurant._id, Buffer.from('kot'), { type: 'kot', printerKey: 'kot-kitchen', label: 'KOT #2' });
      const doc = await PrintJob.findById(job._id).lean();
      assert.deepEqual(
        Object.keys(doc).sort(),
        ['__v', '_id', 'attempts', 'createdAt', 'label', 'payload', 'printerKey', 'restaurantId', 'status', 'type', 'updatedAt'],
      );
      assert.equal(doc.printerKey, 'kot-kitchen');
    });
  }

  test('skipRedirect: an explicit choice is never redirected', async () => {
    await seed({ redirects: [active('kot-kitchen', 'bill')] });
    const job = await queuePrintJob(restaurant._id, Buffer.from('kot'), { type: 'kot', printerKey: 'kot-kitchen', skipRedirect: true });
    const doc = await PrintJob.findById(job._id).lean();
    assert.equal(doc.printerKey, 'kot-kitchen');
    assert.equal('redirectedFrom' in doc, false);
  });

  test('a failing lookup never blocks printing: falls back to the requested key', async () => {
    await seed({ redirects: [active('kot-kitchen', 'bill')] });
    const orig = Restaurant.findById;
    Restaurant.findById = () => { throw new Error('db down'); };
    try {
      const job = await queuePrintJob(restaurant._id, Buffer.from('kot'), { type: 'kot', printerKey: 'kot-kitchen' });
      assert.equal(job.printerKey, 'kot-kitchen');
    } finally {
      Restaurant.findById = orig;
    }
  });
});

describe('the lookup is cached per restaurant', () => {
  test('one Restaurant read serves many jobs; invalidation picks up a change at once', async () => {
    let reads = 0;
    const orig = Restaurant.findById;
    Restaurant.findById = function counted(...args) { reads += 1; return orig.apply(this, args); };
    try {
      for (let i = 0; i < 5; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        await queuePrintJob(restaurant._id, Buffer.from('x'), { type: 'kot', printerKey: 'kot-kitchen' });
      }
      assert.equal(reads, 1, 'cached after the first job');

      await Restaurant.updateOne({ _id: restaurant._id }, { $set: { printRedirects: [active('kot-kitchen', 'bill')] } });
      const stale = await queuePrintJob(restaurant._id, Buffer.from('x'), { type: 'kot', printerKey: 'kot-kitchen' });
      assert.equal(stale.printerKey, 'kot-kitchen', 'still cached (30 s TTL)');

      redirect.invalidateRedirectCache(restaurant._id);
      const fresh = await queuePrintJob(restaurant._id, Buffer.from('x'), { type: 'kot', printerKey: 'kot-kitchen' });
      assert.equal(fresh.printerKey, 'bill');
      assert.equal(reads, 2);
    } finally {
      Restaurant.findById = orig;
    }
  });
});
