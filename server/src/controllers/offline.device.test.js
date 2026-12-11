// Device registration — what replaced the NumberLease dispenser.
//
// The lease handed a device a contiguous block of order/token/invoice numbers carved out
// of the LIVE counters, so arming a device advanced the day by 200 and the first real
// customer was called #201. A label reserves nothing: it is just an identity that prefixes
// the reference an offline order carries ("A-3").
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('offline device registration', () => {
  let mongod, Restaurant, DailyCounter, ctrl;
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    DailyCounter = (await import('../models/DailyCounter.js')).default;
    ctrl = await import('./offline.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), DailyCounter.deleteMany({})]);
  });

  function res() {
    return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  }
  const req = (rid, body) => ({ user: { restaurantId: rid.toString(), role: 'owner' }, body });

  const seed = () => Restaurant.create({
    name: 'Cafe', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' },
    segment: 'cafe', settings: { timezone: 'Asia/Kolkata' },
  });

  async function register(r, deviceId) {
    const rs = res();
    await ctrl.registerOfflineDevice(req(r._id, { deviceId }), rs, (e) => { if (e) throw e; });
    return rs;
  }

  test('first device gets A', async () => {
    const r = await seed();
    const rs = await register(r, 'dev-1');
    assert.equal(rs.body.label, 'A');
    assert.equal(rs.code, 201);
  });

  test('a second device gets B — labels are unique within the outlet', async () => {
    const r = await seed();
    await register(r, 'dev-1');
    const rs = await register(r, 'dev-2');
    assert.equal(rs.body.label, 'B');
  });

  test('re-registering the same device returns the same label, and adds no row', async () => {
    const r = await seed();
    const first = await register(r, 'dev-1');
    const again = await register(r, 'dev-1');
    assert.equal(again.body.label, first.body.label);
    const row = await Restaurant.findById(r._id).select('offlineDevices').lean();
    assert.equal(row.offlineDevices.length, 1);
  });

  test('registering reserves NOTHING — the day counter is untouched', async () => {
    // The whole point. dispenseLeases did $inc: { counter: size } on this row, so simply
    // opening the POS on a new device moved the day's first customer to #201.
    const r = await seed();
    await register(r, 'dev-1');
    await register(r, 'dev-2');
    assert.equal(await DailyCounter.countDocuments({ restaurantId: r._id }), 0);
  });

  test('registering does not move the invoice series either', async () => {
    const r = await seed();
    const before = (await Restaurant.findById(r._id).select('lastInvoiceNumber').lean()).lastInvoiceNumber;
    await register(r, 'dev-1');
    const after = (await Restaurant.findById(r._id).select('lastInvoiceNumber').lean()).lastInvoiceNumber;
    assert.equal(after, before);
  });

  test('labels skip I and O so they cannot be misread off a printed slip', async () => {
    const r = await seed();
    const labels = [];
    for (let i = 0; i < 24; i += 1) labels.push((await register(r, `dev-${i}`)).body.label);
    assert.ok(!labels.includes('I'));
    assert.ok(!labels.includes('O'));
    assert.equal(new Set(labels).size, labels.length);
  });

  test('past 24 devices it keeps going rather than colliding', async () => {
    const r = await seed();
    const labels = [];
    for (let i = 0; i < 26; i += 1) labels.push((await register(r, `dev-${i}`)).body.label);
    assert.equal(new Set(labels).size, 26);
  });

  test('a missing deviceId is refused', async () => {
    const r = await seed();
    const rs = res();
    await ctrl.registerOfflineDevice(req(r._id, {}), rs, (e) => { if (e) throw e; });
    assert.equal(rs.code, 400);
  });
});
