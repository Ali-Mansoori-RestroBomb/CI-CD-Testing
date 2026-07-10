import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

function mockRes() {
  return { statusCode: 200, body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; } };
}

describe('transferPreview', () => {
  let mongod, Restaurant, MenuItem, Order, Table, TableSession, ctrl;
  let restaurant, americano, nonAcTable, acTable, session;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    ctrl = await import('./table.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant, MenuItem, Order, Table, TableSession].map((M) => M.deleteMany({})));
    restaurant = await Restaurant.create({
      name: 'Prev Cafe', slug: 'prev-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true }, settings: { gstRatePercent: 0 },
    });
    americano = await MenuItem.create({ restaurantId: restaurant._id, name: 'Americano', price: 120, category: 'Bev',
      isAvailable: true, zonePricingMode: null,
      priceVariants: [{ key: 'non_ac', label: 'Non-AC', price: 120 }, { key: 'ac', label: 'AC', price: 140 }] });
    nonAcTable = await Table.create({ restaurantId: restaurant._id, tableNumber: 1, isAc: false, isActive: true, qrToken: 'p1-' + Date.now() });
    acTable = await Table.create({ restaurantId: restaurant._id, tableNumber: 2, isAc: true, isActive: true, qrToken: 'p2-' + Date.now() });
    session = await TableSession.create({ restaurantId: restaurant._id, tableId: nonAcTable._id, endedAt: null });
    await Order.create({ restaurantId: restaurant._id, sessionId: session._id, tableId: nonAcTable._id, tableNumber: 1,
      orderNumber: 'ORD-0001', status: 'received', orderType: 'dine_in', subtotal: 120, total: 120,
      items: [{ menuItemId: americano._id, name: 'Americano', price: 120, quantity: 1, variantKey: 'non_ac', variantLabel: 'Non-AC' }] });
  });

  function req(sourceId, targetId) {
    return { params: { restaurantId: String(restaurant._id), tableId: String(sourceId) },
      body: { targetTableId: String(targetId) },
      user: { id: new mongoose.Types.ObjectId(), email: 'o@x.c', role: 'owner', restaurantId: String(restaurant._id) } };
  }

  test('non-AC → AC preview reports the delta and does NOT persist', async () => {
    const res = mockRes();
    await ctrl.transferPreview(req(nonAcTable._id, acTable._id), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.zoneChanged, true);
    assert.equal(res.body.targetZone, 'AC');
    assert.equal(res.body.oldTotal, 120);
    assert.equal(res.body.newTotal, 140);
    assert.deepEqual(res.body.changedLines, [{ name: 'Americano', from: 120, to: 140 }]);
    // not persisted:
    const order = await Order.findOne({ sessionId: session._id });
    assert.equal(order.items[0].price, 120);
    assert.equal(order.total, 120);
  });

  test('same-zone preview reports zoneChanged:false', async () => {
    const otherNonAc = await Table.create({ restaurantId: restaurant._id, tableNumber: 3, isAc: false, isActive: true, qrToken: 'p3-' + Date.now() });
    const res = mockRes();
    await ctrl.transferPreview(req(nonAcTable._id, otherNonAc._id), res, (e) => { throw e; });
    assert.equal(res.body.zoneChanged, false);
    assert.equal(res.body.oldTotal, res.body.newTotal);
  });
});
