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
  user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), ...(over.user || {}) },
});

// reopenDailyStock has a pre-existing owner-only check that (correctly, after
// the ordering fix) now runs before the v2 guard — so exercising the guard
// itself requires a caller who already clears that check.
const CASES = [
  ['patchDailyStock', () => dailyStock.patchDailyStock, {}],
  ['submitDailyStock', () => dailyStock.submitDailyStock, {}],
  ['reopenDailyStock', () => dailyStock.reopenDailyStock, { user: { role: 'owner' } }],
  ['receivePurchaseOrder', () => inv.receivePurchaseOrder, {}],
  ['quickPurchase', () => inv.quickPurchase, {}],
  ['createWasteLog', () => inv.createWasteLog, {}],
  ['stockTake', () => inv.stockTake, {}],
  ['produce', () => inv.produce, { params: { id: String(new mongoose.Types.ObjectId()) } }],
];

describe('legacy inbound writers on a v2 outlet', () => {
  for (const [name, get, over] of CASES) {
    it(`(${name}) refuses with 409 and names the replacement`, async () => {
      const r = await v2Restaurant();
      const res = mockRes();
      await get()(reqFor(r._id, over), res, (e) => { throw e; });
      assert.equal(res.statusCode, 409, `${name} must refuse on a v2 outlet`);
      assert.match(res.body.error, /new inventory/i);
    });
  }

  it('(legacy outlet) the same handlers are not blocked when the flag is off', async () => {
    const r = await Restaurant.create({ name: 'Legacy Outlet', owner: ownerFixture(), flags: {} });
    const res = mockRes();
    // Reaching past the guard is enough on its own — see the stronger checks
    // below for proof the handlers actually did real legacy work, not just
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

  it('(legacy outlet) submitDailyStock reaches its own 404 — proof the guard let real work happen', async () => {
    const r = await Restaurant.create({ name: 'Legacy Outlet 3', owner: ownerFixture(), flags: {} });
    const res = mockRes();
    let nextErr = null;
    await dailyStock.submitDailyStock(reqFor(r._id), res, (e) => { nextErr = e; });
    assert.equal(nextErr, null, 'handler should not have errored past the guard');
    assert.equal(res.statusCode, 404);
    assert.match(res.body.error, /daily stock not found/i);
  });

  it('(legacy outlet) reopenDailyStock reaches its own 404 — proof the guard let real work happen', async () => {
    // Needs role: 'owner' to clear reopenDailyStock's pre-existing owner-only
    // check (which, like the flag guard, must still run) before it can reach
    // the DailyStock lookup this asserts on.
    const r = await Restaurant.create({ name: 'Legacy Outlet 4', owner: ownerFixture(), flags: {} });
    const res = mockRes();
    let nextErr = null;
    const req = reqFor(r._id, { user: { role: 'owner' } });
    await dailyStock.reopenDailyStock(req, res, (e) => { nextErr = e; });
    assert.equal(nextErr, null, 'handler should not have errored past the guard');
    assert.equal(res.statusCode, 404);
    assert.match(res.body.error, /daily stock not found/i);
  });

  // --- Ordering: the v2 guard must run AFTER the pre-existing authorization
  // checks, never before them. Restaurant ids are not secret (they appear in
  // every table QR and menu URL), so if the guard ran first, any authenticated
  // user of restaurant A could name restaurant B and learn B's inventoryV2
  // status from a 409-vs-fall-through — instead of getting an immediate 403
  // for not being B's user. assertRestaurantMatch performs no I/O, so running
  // it first does not reintroduce the "half-does-its-job" risk the guard's
  // placement rule (first thing before any query/write) is otherwise aimed at.
  for (const [name, get] of CASES) {
    it(`(${name}) a restaurant-id mismatch is rejected with 403 before the v2 flag is ever checked`, async () => {
      // v2 is ON for the named restaurant — if the ordering regressed, the
      // mismatched caller would see 409 (proof the flag leaked) instead of 403.
      const r = await v2Restaurant();
      const res = mockRes();
      let caughtErr = null;
      const req = reqFor(r._id, { user: { restaurantId: String(new mongoose.Types.ObjectId()) } });
      await get()(req, res, (e) => { caughtErr = e; });
      assert.ok(caughtErr, `${name} must reject the mismatched caller via next(err), not fall through`);
      assert.equal(caughtErr.status, 403, `${name} must reject with 403 (Forbidden)`);
      assert.notEqual(res.statusCode, 409, `${name} must not reveal the outlet's v2 status to an unauthorized caller`);
    });
  }

  it('(legacy outlet) createWasteLog reaches its own validation — proof the guard let real work happen', async () => {
    const r = await Restaurant.create({ name: 'Legacy Outlet 5', owner: ownerFixture(), flags: {} });
    const res = mockRes();
    let nextErr = null;
    await inv.createWasteLog(reqFor(r._id), res, (e) => { nextErr = e; });
    assert.equal(nextErr, null, 'handler should not have errored past the guard');
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /ingredientId and quantity are required/i);
  });

  it('(legacy outlet) stockTake reaches its own validation — proof the guard let real work happen', async () => {
    const r = await Restaurant.create({ name: 'Legacy Outlet 6', owner: ownerFixture(), flags: {} });
    const res = mockRes();
    let nextErr = null;
    await inv.stockTake(reqFor(r._id), res, (e) => { nextErr = e; });
    assert.equal(nextErr, null, 'handler should not have errored past the guard');
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /items array required/i);
  });

  it('(legacy outlet) produce reaches its own 404 — proof the guard let real work happen', async () => {
    const r = await Restaurant.create({ name: 'Legacy Outlet 7', owner: ownerFixture(), flags: {} });
    const res = mockRes();
    let nextErr = null;
    const req = reqFor(r._id, { params: { id: String(new mongoose.Types.ObjectId()) } });
    await inv.produce(req, res, (e) => { nextErr = e; });
    assert.equal(nextErr, null, 'handler should not have errored past the guard');
    assert.equal(res.statusCode, 404);
    assert.match(res.body.error, /ingredient not found/i);
  });

  it('(reopenDailyStock) a non-owner is rejected with 403 before the v2 flag is ever checked', async () => {
    // reopenDailyStock has a second pre-existing check beyond assertRestaurantMatch
    // — owner-only — which must also run before the guard, for the same reason.
    const r = await v2Restaurant();
    const res = mockRes();
    const req = reqFor(r._id, { user: { role: 'manager' } });
    await dailyStock.reopenDailyStock(req, res, (e) => { throw e; });
    assert.equal(res.statusCode, 403, 'must hit the owner-only check, not the v2 guard');
    assert.match(res.body.error, /owner/i);
  });
});
