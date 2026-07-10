import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// Replay drives the real createManualOrder, so we seed a minimal restaurant + menu item.
describe('offline replay (idempotent op-log)', () => {
  let mongod, Restaurant, MenuItem, Order, NumberLease, OfflineOpAudit, ctrl;
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    NumberLease = (await import('../models/NumberLease.js')).default;
    OfflineOpAudit = (await import('../models/OfflineOpAudit.js')).default;
    ctrl = await import('./offline.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), MenuItem.deleteMany({}), Order.deleteMany({}), NumberLease.deleteMany({}), OfflineOpAudit.deleteMany({})]);
  });

  const noopIo = { to: () => ({ emit() {} }), emit() {}, of: () => ({ to: () => ({ emit() {} }) }) };
  function res() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }
  const req = (rid, body) => ({ user: { restaurantId: rid.toString(), id: new mongoose.Types.ObjectId().toString(), role: 'owner' }, body, app: { get: (k) => (k === 'io' ? noopIo : undefined) } });

  async function seed() {
    const r = await Restaurant.create({
      name: 'Cafe', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' },
      segment: 'cafe', settings: { timezone: 'Asia/Kolkata', printerType: 'none', kot: { enabled: false } },
    });
    const item = await MenuItem.create({ restaurantId: r._id, name: 'Latte', price: 100, category: 'Drinks', isAvailable: true });
    return { r, item };
  }

  // 3 create_order ops using leased ORD numbers.
  function makeOps(itemId, startSuffix, n) {
    return Array.from({ length: n }, (_, i) => ({
      clientOpId: `op-${startSuffix + i}`,
      opType: 'create_order',
      orderNumber: `ORD-${String(startSuffix + i).padStart(4, '0')}`,
      tokenNumber: startSuffix + i,
      deviceId: 'dev1',
      clientTs: new Date(Date.now() - 60000 + i).toISOString(),
      payload: { orderType: 'counter', items: [{ menuItemId: String(itemId), quantity: 1, price: 100 }] },
    }));
  }

  test('replays a batch → orders created with the leased numbers + clientOpId', async () => {
    const { r, item } = await seed();
    const ops = makeOps(item._id, 501, 3);
    const rs = res();
    await ctrl.replayOps(req(r._id, { ops }), rs, (e) => { if (e) throw e; });
    assert.equal(rs.body.results.length, 3);
    assert.ok(rs.body.results.every((x) => x.status === 'applied'), JSON.stringify(rs.body.results));
    assert.equal(await Order.countDocuments({ restaurantId: r._id }), 3);
    const nums = (await Order.find({ restaurantId: r._id }).select('orderNumber offline.clientOpId').lean()).map((o) => o.orderNumber).sort();
    assert.deepEqual(nums, ['ORD-0501', 'ORD-0502', 'ORD-0503']);
    assert.equal(await Order.countDocuments({ restaurantId: r._id, 'offline.clientOpId': { $type: 'string' } }), 3);
  });

  test('replaying the SAME batch again → all duplicate, still 3 orders (idempotent)', async () => {
    const { r, item } = await seed();
    const ops = makeOps(item._id, 501, 3);
    await ctrl.replayOps(req(r._id, { ops }), res(), (e) => { if (e) throw e; });
    const rs2 = res();
    await ctrl.replayOps(req(r._id, { ops }), rs2, (e) => { if (e) throw e; });
    assert.ok(rs2.body.results.every((x) => x.status === 'duplicate'), JSON.stringify(rs2.body.results));
    assert.equal(await Order.countDocuments({ restaurantId: r._id }), 3); // no dupes
    assert.equal(await OfflineOpAudit.countDocuments({ restaurantId: r._id }), 3);
  });

  test('malformed op → error, does not block the rest', async () => {
    const { r, item } = await seed();
    const ops = [{ opType: 'create_order' /* no clientOpId */ }, ...makeOps(item._id, 700, 1)];
    const rs = res();
    await ctrl.replayOps(req(r._id, { ops }), rs, (e) => { if (e) throw e; });
    assert.equal(rs.body.results[0].status, 'error');
    assert.equal(rs.body.results[1].status, 'applied');
    assert.equal(await Order.countDocuments({ restaurantId: r._id }), 1);
  });
});
