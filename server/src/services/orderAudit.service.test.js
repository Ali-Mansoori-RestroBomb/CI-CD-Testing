import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('orderAudit.service', () => {
  let mongod, OrderAudit, svc;
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    OrderAudit = (await import('../models/OrderAudit.js')).default;
    svc = await import('./orderAudit.service.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => { await OrderAudit.deleteMany({}); });

  test('recordOrderAudit writes an entry with performedBy from req.user', async () => {
    const rid = new mongoose.Types.ObjectId();
    const req = { user: { id: new mongoose.Types.ObjectId().toString(), email: 'mgr@x.com', role: 'manager', restaurantId: rid.toString() } };
    const order = { _id: new mongoose.Types.ObjectId(), restaurantId: rid, orderNumber: 'ORD-0001' };
    await svc.recordOrderAudit({ req, order, action: 'reconcile', changes: [{ field: 'total', from: 100, to: 150 }], note: 'added chai' });
    const rows = await OrderAudit.find({ orderId: order._id }).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].action, 'reconcile');
    assert.equal(rows[0].performedBy.name, 'mgr@x.com');
    assert.equal(rows[0].performedBy.role, 'manager');
    assert.equal(rows[0].changes[0].to, 150);
    assert.equal(rows[0].note, 'added chai');
  });

  test('recordOrderAudit never throws on bad input (best-effort)', async () => {
    await svc.recordOrderAudit({ req: {}, order: null, action: 'settle' }); // must not throw
    assert.ok(true);
  });

  test('diffFields returns only changed fields', () => {
    const out = svc.diffFields({ a: 1, b: 2 }, { a: 1, b: 9 }, ['a', 'b']);
    assert.deepEqual(out, [{ field: 'b', from: 2, to: 9 }]);
  });
});
