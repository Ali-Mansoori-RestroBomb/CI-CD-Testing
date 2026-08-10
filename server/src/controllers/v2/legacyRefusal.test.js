import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, dailyStock, inv, flag;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'legacyRefusalTest' });
  Restaurant = (await import('../../models/Restaurant.js')).default;
  dailyStock = await import('../dailyStock.controller.js');
  inv = await import('../inventory.controller.js');
  flag = await import('../../services/v2/inventoryFlag.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Restaurant.deleteMany({});
  flag.__clearFlagCache();
});

function mockRes() {
  return {
    body: null,
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

// `Restaurant.owner.{name,email,phone,passwordHash}` are all `required: true` on
// the schema (see server/src/models/Restaurant.js) — a bare `{ name, flags }`
// fixture fails validation. Matches the fixture shape already used in
// src/middleware/requireInventoryV2.test.js for the same model.
function ownerFixture() {
  return {
    name: 'Owner',
    email: `owner-${Date.now()}-${Math.random()}@example.com`,
    phone: '9999999999',
    passwordHash: 'x',
  };
}

/** A restaurant on v2, and the request shape every one of these handlers takes. */
async function v2Restaurant() {
  const r = await Restaurant.create({
    name: 'V2 Outlet', owner: ownerFixture(), flags: { inventoryV2: true },
  });
  return r;
}

const reqFor = (rid, over = {}) => ({
  params: { restaurantId: String(rid), date: '2026-08-10', ...(over.params || {}) },
  query: {},
  body: over.body || {},
  user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()) },
});

const CASES = [
  ['patchDailyStock', () => dailyStock.patchDailyStock],
  ['submitDailyStock', () => dailyStock.submitDailyStock],
  ['reopenDailyStock', () => dailyStock.reopenDailyStock],
  ['receivePurchaseOrder', () => inv.receivePurchaseOrder],
  ['quickPurchase', () => inv.quickPurchase],
];

describe('legacy inbound writers on a v2 outlet', () => {
  for (const [name, get] of CASES) {
    it(`(${name}) refuses with 409 and names the replacement`, async () => {
      const r = await v2Restaurant();
      const res = mockRes();
      await get()(reqFor(r._id), res, (e) => { throw e; });
      assert.equal(res.statusCode, 409, `${name} must refuse on a v2 outlet`);
      assert.match(res.body.error, /new inventory/i);
    });
  }

  it('(legacy outlet) the same handlers are not blocked when the flag is off', async () => {
    const r = await Restaurant.create({ name: 'Legacy Outlet', owner: ownerFixture(), flags: {} });
    const res = mockRes();
    // Reaching past the guard is enough on its own — see the stronger check
    // below for proof the handler actually did real legacy work, not just
    // "didn't 409".
    await dailyStock.patchDailyStock(reqFor(r._id), res, () => {});
    assert.notEqual(res.statusCode, 409);
  });

  it('(legacy outlet) patchDailyStock reaches its own 404 — proof the guard let real work happen', async () => {
    // A weaker version of this test would only assert "not 409", which also
    // passes if the guard silently swallowed the request. Asserting the
    // handler's own (unrelated) 404 for "no register for this date" proves
    // control passed all the way through the guard into legacy logic.
    const r = await Restaurant.create({ name: 'Legacy Outlet 2', owner: ownerFixture(), flags: {} });
    const res = mockRes();
    let nextErr = null;
    await dailyStock.patchDailyStock(reqFor(r._id), res, (e) => { nextErr = e; });
    assert.equal(nextErr, null, 'handler should not have errored past the guard');
    assert.equal(res.statusCode, 404);
    assert.match(res.body.error, /daily stock not found/i);
  });
});
