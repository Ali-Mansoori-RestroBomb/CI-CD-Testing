import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Staff, listNames;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Staff } = await import('../models/Staff.js'));
  ({ listNames } = await import('./staff.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await Staff.deleteMany({}); });
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

describe('listNames', () => {
  it('returns active staff id+name+role', async () => {
    const rid = new mongoose.Types.ObjectId();
    await Staff.create({ restaurantId: rid, name: 'Ramesh', role: 'kitchen', isActive: true, email: 'ramesh@example.com', passwordHash: 'x' });
    await Staff.create({ restaurantId: rid, name: 'Gone', role: 'cashier', isActive: false, email: 'gone@example.com', passwordHash: 'x' });
    const res = mockRes();
    await listNames({ params: { restaurantId: String(rid) }, user: { restaurantId: String(rid) } }, res, (e) => { if (e) throw e; });
    assert.equal(res.body.length, 1);
    assert.equal(res.body[0].name, 'Ramesh');
  });

  it('rejects cross-tenant access with 403', async () => {
    const rid1 = new mongoose.Types.ObjectId();
    const rid2 = new mongoose.Types.ObjectId();
    await Staff.create({ restaurantId: rid1, name: 'RestaurantA Staff', role: 'kitchen', isActive: true, email: 'a@example.com', passwordHash: 'x' });
    const res = mockRes();
    let caughtError;
    await listNames(
      { params: { restaurantId: String(rid1) }, user: { restaurantId: String(rid2) } },
      res,
      (e) => { caughtError = e; }
    );
    assert.ok(caughtError, 'Error should be thrown');
    assert.equal(caughtError.status, 403, 'Error status should be 403');
    assert.equal(caughtError.message, 'Forbidden', 'Error message should be Forbidden');
  });
});
