import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// Headline success criteria: a full outage batch replays to unique orders, is idempotent,
// and settle/cancel ops that target a still-offline order resolve correctly.
describe('offline outage batch + settle/cancel replay', () => {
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
  const res = () => ({ code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
  const req = (rid, body) => ({ user: { restaurantId: rid.toString(), id: new mongoose.Types.ObjectId().toString(), role: 'owner' }, body, app: { get: (k) => (k === 'io' ? noopIo : undefined) } });
  async function seed() {
    const r = await Restaurant.create({ name: 'Cafe', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe', settings: { timezone: 'Asia/Kolkata', printerType: 'none', kot: { enabled: false } } });
    const item = await MenuItem.create({ restaurantId: r._id, name: 'Latte', price: 100, category: 'D', isAvailable: true });
    return { r, item };
  }
  const createOps = (itemId, start, n) => Array.from({ length: n }, (_, i) => ({
    clientOpId: `op-${start + i}`, opType: 'create_order',
    orderNumber: `ORD-${String(start + i).padStart(4, '0')}`, tokenNumber: start + i,
    deviceId: 'dev1', clientTs: new Date(Date.now() - 3_600_000 + i * 1000).toISOString(),
    payload: { orderType: 'counter', items: [{ menuItemId: String(itemId), quantity: 1, price: 100 }] },
  }));

  test('50-order outage → 50 unique orders; replay again → all duplicate, still 50', async () => {
    const { r, item } = await seed();
    const ops = createOps(item._id, 501, 50);
    const rs = res();
    await ctrl.replayOps(req(r._id, { ops }), rs, (e) => { if (e) throw e; });
    assert.equal(rs.body.results.filter((x) => x.status === 'applied').length, 50);
    assert.equal(await Order.countDocuments({ restaurantId: r._id }), 50);
    const nums = (await Order.find({ restaurantId: r._id }).select('orderNumber').lean()).map((o) => o.orderNumber);
    assert.equal(new Set(nums).size, 50, 'all order numbers unique');

    const rs2 = res();
    await ctrl.replayOps(req(r._id, { ops }), rs2, (e) => { if (e) throw e; });
    assert.ok(rs2.body.results.every((x) => x.status === 'duplicate'));
    assert.equal(await Order.countDocuments({ restaurantId: r._id }), 50, 'no dupes on re-replay');
  });

  test('settle op targeting a still-offline order (tmp-id) resolves + marks paid', async () => {
    const { r, item } = await seed();
    const [create] = createOps(item._id, 700, 1);
    const settle = {
      clientOpId: 'settle-1', opType: 'settle', targetOrderId: `tmp-${create.clientOpId}`,
      deviceId: 'dev1', clientTs: new Date().toISOString(), payload: { paymentMethod: 'cash' },
    };
    const rs = res();
    await ctrl.replayOps(req(r._id, { ops: [create, settle] }), rs, (e) => { if (e) throw e; });
    assert.deepEqual(rs.body.results.map((x) => x.status), ['applied', 'applied'], JSON.stringify(rs.body.results));
    const order = await Order.findOne({ restaurantId: r._id, 'offline.clientOpId': create.clientOpId }).lean();
    assert.equal(order.payment?.status, 'paid');
    assert.equal(order.payment?.method, 'cash');
  });
});
