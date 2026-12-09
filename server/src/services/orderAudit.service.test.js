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

  /**
   * A paired kitchen screen is a principal but not a user, and `performedBy.id`
   * is an ObjectId. Before this, the cast failed and the best-effort catch below
   * ate the whole row — every action taken on a TV lost its trail silently.
   */
  test('a device principal is recorded by name instead of being dropped', async () => {
    const rid = new mongoose.Types.ObjectId();
    const req = { user: { id: 'kds:tv-1', role: 'kds_device', restaurantId: rid.toString() } };
    const order = { _id: new mongoose.Types.ObjectId(), restaurantId: rid, orderNumber: 'ORD-0002' };
    await svc.recordOrderAudit({ req, order, action: 'status_change', changes: [{ field: 'status', from: 'received', to: 'ready' }] });
    const rows = await OrderAudit.find({ orderId: order._id }).lean();
    assert.equal(rows.length, 1, 'the row must survive');
    assert.equal(rows[0].performedBy.id, null);
    assert.equal(rows[0].performedBy.name, 'kds:tv-1');
    assert.equal(rows[0].performedBy.role, 'kds_device');
  });

  /**
   * `ObjectId.isValid` has accepted any 12-character string across mongoose
   * majors. A device id that happens to be 12 characters must not be cast into a
   * meaningless ObjectId and filed against a user who does not exist.
   */
  test('a 12-character device id is still not a user id', async () => {
    const rid = new mongoose.Types.ObjectId();
    const req = { user: { id: 'kds:kitchen1', role: 'kds_device' } }; // exactly 12 chars
    assert.equal(req.user.id.length, 12, 'the trap only exists at this length');
    const order = { _id: new mongoose.Types.ObjectId(), restaurantId: rid, orderNumber: 'ORD-0003' };
    await svc.recordOrderAudit({ req, order, action: 'status_change' });
    const row = await OrderAudit.findOne({ orderId: order._id }).lean();
    assert.equal(row.performedBy.id, null);
    assert.equal(row.performedBy.name, 'kds:kitchen1');
  });

  test('a real user id is still stored as an id, unchanged', async () => {
    const rid = new mongoose.Types.ObjectId();
    const userId = new mongoose.Types.ObjectId().toString();
    const req = { user: { id: userId, email: 'chef@x.com', role: 'kitchen' } };
    const order = { _id: new mongoose.Types.ObjectId(), restaurantId: rid, orderNumber: 'ORD-0004' };
    await svc.recordOrderAudit({ req, order, action: 'status_change' });
    const row = await OrderAudit.findOne({ orderId: order._id }).lean();
    assert.equal(String(row.performedBy.id), userId);
    assert.equal(row.performedBy.name, 'chef@x.com');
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
