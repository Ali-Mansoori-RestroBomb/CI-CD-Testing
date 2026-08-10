import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, requireInventoryV2, __clearFlagCache;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'requireInventoryV2Test' });
  Restaurant = (await import('../models/Restaurant.js')).default;
  ({ requireInventoryV2 } = await import('./requireInventoryV2.js'));
  ({ __clearFlagCache } = await import('../services/v2/inventoryFlag.js'));
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Restaurant.deleteMany({});
  __clearFlagCache();
});

function ownerFixture() {
  return {
    name: 'Owner', email: `owner-${Date.now()}-${Math.random()}@example.com`,
    phone: '9999999999', passwordHash: 'x',
  };
}

async function outlet(v2) {
  return Restaurant.create({ name: 'Outlet', owner: ownerFixture(), flags: { inventoryV2: v2 } });
}

function mockRes() {
  return {
    body: null,
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

describe('requireInventoryV2', () => {
  it('refuses with 403 and an { error } body when the outlet flag is off', async () => {
    const r = await outlet(false);
    const req = { params: { restaurantId: String(r._id) } };
    const res = mockRes();
    let nextArg = 'not called';
    await requireInventoryV2(req, res, (arg) => { nextArg = arg; });

    assert.equal(nextArg, 'not called', 'next must not be called on the refusal path');
    assert.equal(res.statusCode, 403);
    assert.equal(typeof res.body.error, 'string');
  });

  it('calls next() with no arguments when the outlet flag is on', async () => {
    const r = await outlet(true);
    const req = { params: { restaurantId: String(r._id) } };
    const res = mockRes();
    let nextCalled = false;
    let nextArg = 'unset';
    await requireInventoryV2(req, res, (arg) => { nextCalled = true; nextArg = arg; });

    assert.equal(nextCalled, true);
    assert.equal(nextArg, undefined, 'next must be called with no arguments — not an error');
    assert.equal(res.body, null, 'the flag-on path must not itself send a response');
  });

  it('the flag-off case is not a false positive from a stale cached true', async () => {
    // Same restaurant id, flag flips true -> false; without __clearFlagCache in
    // beforeEach this would still read the memoised `true` and wrongly pass.
    const r = await outlet(true);
    const req = { params: { restaurantId: String(r._id) } };
    let firstNextCalled = false;
    await requireInventoryV2(req, mockRes(), () => { firstNextCalled = true; });
    assert.equal(firstNextCalled, true, 'sanity: flag-on outlet passes through first');

    await Restaurant.updateOne({ _id: r._id }, { $set: { 'flags.inventoryV2': false } });
    __clearFlagCache();

    const res2 = mockRes();
    let secondNextArg = 'not called';
    await requireInventoryV2(req, res2, (arg) => { secondNextArg = arg; });
    assert.equal(secondNextArg, 'not called');
    assert.equal(res2.statusCode, 403);
  });
});
