import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, requireDailyRegisterV2;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'requireDailyRegisterV2Test' });
  Restaurant = (await import('../models/Restaurant.js')).default;
  ({ requireDailyRegisterV2 } = await import('./requireDailyRegisterV2.js'));
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => { await Restaurant.deleteMany({}); });

function ownerFixture() {
  return {
    name: 'Owner', email: `owner-${Date.now()}-${Math.random()}@example.com`,
    phone: '9999999999', passwordHash: 'x',
  };
}

async function outlet(dailyRegisterV2) {
  return Restaurant.create({ name: 'Outlet', owner: ownerFixture(), flags: { dailyRegisterV2 } });
}

function mockRes() {
  return {
    body: null,
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

describe('requireDailyRegisterV2', () => {
  it('refuses with 403 and an { error } body when the flag is off', async () => {
    const r = await outlet(false);
    const req = { params: { restaurantId: String(r._id) } };
    const res = mockRes();
    let nextArg = 'not called';
    await requireDailyRegisterV2(req, res, (arg) => { nextArg = arg; });

    assert.equal(nextArg, 'not called', 'next must not be called on the refusal path');
    assert.equal(res.statusCode, 403);
    assert.equal(typeof res.body.error, 'string');
  });

  it('refuses with 403 when the flag is genuinely absent — a legacy document from before this field existed', async () => {
    // Restaurant.create() always persists the schema default (false) into a
    // freshly-created document, so a real "absent" row — one written before
    // dailyRegisterV2 existed in the schema at all — has to be simulated by
    // bypassing Mongoose and unsetting the path directly, the same shape a
    // pre-migration production document would actually have.
    const r = await outlet(false);
    await Restaurant.collection.updateOne({ _id: r._id }, { $unset: { 'flags.dailyRegisterV2': 1 } });

    const req = { params: { restaurantId: String(r._id) } };
    const res = mockRes();
    let nextCalled = false;
    await requireDailyRegisterV2(req, res, () => { nextCalled = true; });

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 403);
  });

  it('refuses with 403 when the restaurant does not exist at all', async () => {
    const req = { params: { restaurantId: String(new mongoose.Types.ObjectId()) } };
    const res = mockRes();
    let nextCalled = false;
    await requireDailyRegisterV2(req, res, () => { nextCalled = true; });

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 403);
  });

  it('calls next() with no arguments when the flag is on', async () => {
    const r = await outlet(true);
    const req = { params: { restaurantId: String(r._id) } };
    const res = mockRes();
    let nextCalled = false;
    let nextArg = 'unset';
    await requireDailyRegisterV2(req, res, (arg) => { nextCalled = true; nextArg = arg; });

    assert.equal(nextCalled, true);
    assert.equal(nextArg, undefined, 'next must be called with no arguments — not an error');
    assert.equal(res.body, null, 'the flag-on path must not itself send a response');
  });

  it('the flag is read fresh per request, not memoised — flipping it changes the very next call with no cache to clear', async () => {
    // Unlike requireInventoryV2 (backed by inventoryFlag.js's 30s memo cache,
    // which its own test must clear between cases), this middleware queries
    // Restaurant directly on every call. There is no cache here to clear —
    // this test is the proof of that, not a workaround for one.
    const r = await outlet(true);
    const req = { params: { restaurantId: String(r._id) } };

    let firstNextCalled = false;
    await requireDailyRegisterV2(req, mockRes(), () => { firstNextCalled = true; });
    assert.equal(firstNextCalled, true, 'sanity: flag-on outlet passes through first');

    await Restaurant.updateOne({ _id: r._id }, { $set: { 'flags.dailyRegisterV2': false } });

    const res2 = mockRes();
    let secondNextArg = 'not called';
    await requireDailyRegisterV2(req, res2, (arg) => { secondNextArg = arg; });
    assert.equal(secondNextArg, 'not called', 'the very next call must see the flip immediately');
    assert.equal(res2.statusCode, 403);
  });

  it('a lookup failure is passed to next(err), not swallowed into a false refusal or a false pass', async () => {
    const req = { params: { restaurantId: 'not-a-valid-object-id' } };
    const res = mockRes();
    let caught = null;
    let jsonCalled = false;
    const origJson = res.json.bind(res);
    res.json = (p) => { jsonCalled = true; return origJson(p); };
    await requireDailyRegisterV2(req, res, (arg) => { caught = arg; });

    assert.ok(caught instanceof Error, 'a malformed restaurantId must surface as an error, not a silent 403');
    assert.equal(jsonCalled, false, 'the error path must not also send its own response');
  });
});
