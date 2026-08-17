// End-to-end for the inventory password gate (#5): settings validation, the
// unlock exchange, and the middleware that actually enforces it.
//
// The middleware test is the important one — the client prompt is only UX, so if
// this gate does not hold, the feature does not exist.

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-at-least-32-characters-long!!';

let mongoServer, Restaurant, patchMe, unlockInventory, requireInventoryUnlock, hashPassword, rid;

function mockRes() {
  return {
    statusCode: 200, body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}
/** Minimal req with the header accessor Express provides. */
function mockReq(over = {}) {
  const headers = over.headers || {};
  return { user: { restaurantId: rid, id: rid, role: 'owner' }, body: {}, ...over,
    get: (h) => headers[String(h).toLowerCase()] };
}

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  ({ patchMe, unlockInventory } = await import('./restaurant.controller.js'));
  ({ requireInventoryUnlock } = await import('../middleware/inventoryLock.middleware.js'));
  ({ hashPassword } = await import('../services/auth.service.js'));
});

after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Restaurant.deleteMany({});
  const r = await Restaurant.create({
    name: 'Radhe Desserts',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: await hashPassword('ownerpass') },
  });
  rid = r._id.toString();
});

describe('settings', () => {
  test('is OFF by default — outlets that do not want it are unaffected', async () => {
    const fresh = await Restaurant.findById(rid).lean();
    assert.notEqual(fresh.settings?.inventoryLock?.enabled, true);
  });

  test('stores a PIN only as a hash, never in plaintext', async () => {
    const res = mockRes();
    await patchMe(mockReq({ body: { settings: { inventoryLock: { enabled: true, mode: 'pin', pin: '4321' } } } }), res, (e) => { throw e; });
    const fresh = await Restaurant.findById(rid).lean();
    const lock = fresh.settings.inventoryLock;
    assert.ok(lock.pinHash && lock.pinHash !== '4321', 'PIN must be hashed');
    assert.equal(lock.pin, undefined, 'raw PIN must not be persisted');
    assert.equal(JSON.stringify(res.body).includes('4321'), false, 'PIN must not be echoed back');
  });

  test('rejects a non-numeric or too-short PIN', async () => {
    for (const pin of ['12', 'abcd', '123456789']) {
      const res = mockRes();
      await patchMe(mockReq({ body: { settings: { inventoryLock: { mode: 'pin', pin } } } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 400, `expected 400 for "${pin}"`);
    }
  });

  test('refuses to arm PIN mode with no PIN set', async () => {
    // Otherwise inventory is locked behind a secret nobody has.
    const res = mockRes();
    await patchMe(mockReq({ body: { settings: { inventoryLock: { enabled: true, mode: 'pin' } } } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });
});

describe('unlock exchange', () => {
  beforeEach(async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.inventoryLock': { enabled: true, mode: 'account', ttlMinutes: 15 } } });
  });

  test('the correct account password returns a grant', async () => {
    const res = mockRes();
    await unlockInventory(mockReq({ body: { password: 'ownerpass' } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200);
    assert.ok(res.body.token, 'expected a grant token');
  });

  test('a wrong password is rejected', async () => {
    const res = mockRes();
    await unlockInventory(mockReq({ body: { password: 'nope' } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 401);
    assert.equal(res.body.token, undefined);
  });

  test('reports locked:false when the feature is off, instead of minting a grant', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.inventoryLock.enabled': false } });
    const res = mockRes();
    await unlockInventory(mockReq({ body: { password: 'ownerpass' } }), res, (e) => { throw e; });
    assert.equal(res.body.locked, false);
  });
});

describe('middleware enforcement — the part that actually matters', () => {
  test('passes straight through when the lock is off', async () => {
    let called = false;
    await requireInventoryUnlock(mockReq(), mockRes(), () => { called = true; });
    assert.equal(called, true);
  });

  test('BLOCKS a mutation with no grant once enabled', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.inventoryLock': { enabled: true, mode: 'account' } } });
    const res = mockRes();
    let called = false;
    await requireInventoryUnlock(mockReq(), res, () => { called = true; });
    assert.equal(called, false, 'must not reach the controller');
    assert.equal(res.statusCode, 423);
    assert.equal(res.body.code, 'INVENTORY_LOCKED');
  });

  test('allows the mutation when a valid grant is presented', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.inventoryLock': { enabled: true, mode: 'account' } } });
    const unlockRes = mockRes();
    await unlockInventory(mockReq({ body: { password: 'ownerpass' } }), unlockRes, (e) => { throw e; });

    let called = false;
    await requireInventoryUnlock(
      mockReq({ headers: { 'x-inventory-unlock': unlockRes.body.token } }),
      mockRes(), () => { called = true; }
    );
    assert.equal(called, true);
  });

  test('rejects a grant issued to a DIFFERENT user on the same device', async () => {
    // A shared terminal must not let one manager's unlock authorise everyone.
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.inventoryLock': { enabled: true, mode: 'account' } } });
    const unlockRes = mockRes();
    await unlockInventory(mockReq({ body: { password: 'ownerpass' } }), unlockRes, (e) => { throw e; });

    const res = mockRes();
    let called = false;
    const req = mockReq({ headers: { 'x-inventory-unlock': unlockRes.body.token } });
    req.user = { ...req.user, id: new mongoose.Types.ObjectId().toString() };
    await requireInventoryUnlock(req, res, () => { called = true; });
    assert.equal(called, false);
    assert.equal(res.statusCode, 423);
  });

  test('rejects a forged grant', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.inventoryLock': { enabled: true, mode: 'account' } } });
    const res = mockRes();
    let called = false;
    await requireInventoryUnlock(mockReq({ headers: { 'x-inventory-unlock': 'bogus.token' } }), res, () => { called = true; });
    assert.equal(called, false);
    assert.equal(res.statusCode, 423);
  });
});
