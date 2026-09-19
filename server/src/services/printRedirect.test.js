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

// ── Round 4 ────────────────────────────────────────────────────────────────

const ESC_AT = Buffer.from([0x1b, 0x40]);
const BOLD_ON = Buffer.from([0x1b, 0x45, 0x01]);
const BOLD_OFF = Buffer.from([0x1b, 0x45, 0x00]);
const header = (text) => Buffer.concat([BOLD_ON, Buffer.from(`${text}\n`, 'utf8'), BOLD_OFF, Buffer.from('\n', 'utf8')]);

describe('rerouted tickets say so on paper (owner-approved 2026-09-19)', () => {
  test('payload starting with ESC @: the header goes right after it, no second init', () => {
    const body = Buffer.from('\x1b@KOT BODY\n', 'binary');
    const out = redirect.withRerouteHeader(body, 'kot-kitchen');
    assert.deepEqual(out, Buffer.concat([ESC_AT, header('REROUTED FROM Kitchen printer (kot-kitchen)'), Buffer.from('KOT BODY\n', 'binary')]));
  });

  test('payload without an init: init + header go in front', () => {
    const body = Buffer.from('BILL BODY\n', 'binary');
    const out = redirect.withRerouteHeader(body, 'kot-bar');
    assert.deepEqual(out, Buffer.concat([ESC_AT, header('REROUTED FROM Bar printer (kot-bar)'), body]));
  });

  test('a PDF is never touched; non-ASCII in a key is made printable', () => {
    const pdf = Buffer.from('%PDF-1.4 ...', 'binary');
    assert.deepEqual(redirect.withRerouteHeader(pdf, 'bill'), pdf);
    const out = redirect.withRerouteHeader(Buffer.from('x'), 'Käse');
    assert.ok(!/[^\x00-\x7f]/.test(out.toString('binary')), 'ASCII only on the wire');
  });

  test('queuePrintJob: a redirected job carries the header; a normal job is byte-identical', async () => {
    await seed({ redirects: [active('kot-kitchen', 'bill')] });
    const body = Buffer.from('\x1b@KOT BODY\n', 'binary');
    const redirected = await queuePrintJob(restaurant._id, body, { type: 'kot', printerKey: 'kot-kitchen' });
    assert.deepEqual(Buffer.from(redirected.payload, 'base64'), redirect.withRerouteHeader(body, 'kot-kitchen'));
    const normal = await queuePrintJob(restaurant._id, body, { type: 'kot', printerKey: 'kot-bar' });
    assert.equal(normal.payload, body.toString('base64'));
    const skipped = await queuePrintJob(restaurant._id, body, { type: 'kot', printerKey: 'kot-kitchen', skipRedirect: true });
    assert.equal(skipped.payload, body.toString('base64'));
  });

  test('friendly names: kot → Kitchen printer, kot-<x> → <X> printer', () => {
    assert.equal(redirect.printerName('bill'), 'Bill printer');
    assert.equal(redirect.printerName('kot'), 'Kitchen printer');
    assert.equal(redirect.printerName('kot-kitchen'), 'Kitchen printer');
    assert.equal(redirect.printerName('kot-bar'), 'Bar printer');
    assert.equal(redirect.printerName('area-ac-1'), 'ac-1 printer');
    assert.equal(redirect.printerName('Main Kitchen'), 'Main Kitchen printer');
  });
});

describe('cross-process cache invalidation', () => {
  test('every process clears its cache on print:redirect_invalidate', async () => {
    const handlers = {};
    redirect.attachRedirectInvalidation({ on: (ev, fn) => { handlers[ev] = fn; } });
    assert.equal(typeof handlers['print:redirect_invalidate'], 'function');

    const first = await queuePrintJob(restaurant._id, Buffer.from('x'), { type: 'kot', printerKey: 'kot-kitchen' });
    assert.equal(first.printerKey, 'kot-kitchen');
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { printRedirects: [active('kot-kitchen', 'bill')] } });
    // Another worker set it: this one hears the invalidation.
    handlers['print:redirect_invalidate'](String(restaurant._id));
    const after = await queuePrintJob(restaurant._id, Buffer.from('x'), { type: 'kot', printerKey: 'kot-kitchen' });
    assert.equal(after.printerKey, 'bill');
  });

  test('broadcastRedirectInvalidate survives the in-memory adapter throwing', () => {
    const calls = [];
    redirect.broadcastRedirectInvalidate({ serverSideEmit: (ev, rid) => calls.push([ev, rid]) }, 'r1');
    assert.deepEqual(calls, [['print:redirect_invalidate', 'r1']]);
    assert.doesNotThrow(() => redirect.broadcastRedirectInvalidate({ serverSideEmit: () => { throw new Error('does not support serverSideEmit()'); } }, 'r1'));
    assert.doesNotThrow(() => redirect.broadcastRedirectInvalidate(null, 'r1'));
  });
});

// ── Round 5 ────────────────────────────────────────────────────────────────

describe('the REROUTED FROM header never stacks', () => {
  test('hasRerouteHeader sees it with or without a leading ESC @', () => {
    const body = Buffer.from('\x1b@KOT BODY\n', 'binary');
    const once = redirect.withRerouteHeader(body, 'kot-kitchen');
    assert.equal(redirect.hasRerouteHeader(once), true);
    assert.equal(redirect.hasRerouteHeader(once.subarray(2)), true, 'without the init');
    assert.equal(redirect.hasRerouteHeader(body), false);
    assert.equal(redirect.hasRerouteHeader(Buffer.from('REROUTED FROM x', 'binary')), false, 'plain text is not the header');
  });

  test('stamping a stamped ticket again is a no-op', () => {
    const body = Buffer.from('\x1b@KOT BODY\n', 'binary');
    const once = redirect.withRerouteHeader(body, 'kot-kitchen');
    assert.deepEqual(redirect.withRerouteHeader(once, 'kot-bar'), once);
  });

  test('a stamped job whose printer is later redirected is not stamped again', async () => {
    await seed({ redirects: [active('bill', 'kot-bar')] });
    const stamped = redirect.withRerouteHeader(Buffer.from('\x1b@X\n', 'binary'), 'kot-kitchen');
    const job = await queuePrintJob(restaurant._id, stamped, { type: 'kot', printerKey: 'bill' });
    assert.equal(job.printerKey, 'kot-bar');
    assert.equal(job.payload, stamped.toString('base64'));
  });
});

describe('the stop slip is ASCII only', () => {
  test('no byte above 0x7E, whatever the ICU build does with am/pm', async () => {
    const { buildEscPosRerouteStopped } = await import('./printer.service.js');
    for (const tz of ['Asia/Kolkata', 'America/New_York', 'Europe/London']) {
      const buf = buildEscPosRerouteStopped({ settings: { timezone: tz } }, 'kot-kitchen', new Date('2026-09-19T14:05:00Z'));
      assert.ok(![...buf].some((b) => b > 0x7e), `${tz}: non-ASCII byte in the slip`);
      assert.match(buf.toString('binary'), /from \d{1,2}:\d{2} (AM|PM)\./);
    }
    const ist = buildEscPosRerouteStopped({ settings: { timezone: 'Asia/Kolkata' } }, 'kot', new Date('2026-09-19T14:05:00Z')).toString('binary');
    assert.match(ist, /from 7:35 PM\./);
  });
});
