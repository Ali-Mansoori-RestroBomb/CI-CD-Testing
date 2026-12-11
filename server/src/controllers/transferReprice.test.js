// server/src/controllers/transferReprice.test.js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// Minimal mock res that captures status + json.
function mockRes() {
  return { statusCode: 200, body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; } };
}

describe('transferSession zone re-pricing', () => {
  let mongod, Restaurant, MenuItem, Order, Table, TableSession, OrderAudit, ctrl;
  let restaurant, americano, acTable, nonAcTable, session;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    OrderAudit = (await import('../models/OrderAudit.js')).default;
    ctrl = await import('./table.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant, MenuItem, Order, Table, TableSession, OrderAudit].map((M) => M.deleteMany({})));
    restaurant = await Restaurant.create({
      name: 'Zone Cafe', slug: 'zone-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true }, settings: { gstRatePercent: 0 },
    });
    americano = await MenuItem.create({ restaurantId: restaurant._id, name: 'Americano', price: 120, category: 'Bev',
      isAvailable: true, zonePricingMode: null,
      priceVariants: [{ key: 'non_ac', label: 'Non-AC', price: 120 }, { key: 'ac', label: 'AC', price: 140 }] });
    nonAcTable = await Table.create({ restaurantId: restaurant._id, tableNumber: 1, isAc: false, isActive: true, qrToken: 't1-' + Date.now() });
    acTable = await Table.create({ restaurantId: restaurant._id, tableNumber: 2, isAc: true, isActive: true, qrToken: 't2-' + Date.now() });
    session = await TableSession.create({ restaurantId: restaurant._id, tableId: nonAcTable._id, endedAt: null });
    await Order.create({ restaurantId: restaurant._id, sessionId: session._id, tableId: nonAcTable._id, tableNumber: 1,
      orderNumber: 'ORD-0001', status: 'received', orderType: 'dine_in', subtotal: 120, total: 120,
      items: [{ menuItemId: americano._id, name: 'Americano', price: 120, quantity: 1, variantKey: 'non_ac', variantLabel: 'Non-AC' }] });
  });

  function req(sourceId, targetId) {
    return { params: { restaurantId: String(restaurant._id), tableId: String(sourceId) },
      body: { targetTableId: String(targetId) },
      user: { id: new mongoose.Types.ObjectId(), email: 'o@x.c', role: 'owner', restaurantId: String(restaurant._id) },
      app: { get: () => null } };
  }

  test('non-AC → AC re-prices the moved order and writes a transfer audit', async () => {
    const res = mockRes();
    await ctrl.transferSession(req(nonAcTable._id, acTable._id), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.repriced, 1);
    const order = await Order.findOne({ sessionId: session._id });
    assert.equal(order.items[0].price, 140);
    assert.equal(order.items[0].variantKey, 'ac');
    assert.equal(order.total, 140);
    const audits = await OrderAudit.find({ orderId: order._id, action: 'transfer' });
    assert.equal(audits.length, 1);
    assert.equal(audits[0].changes.find((c) => c.field === 'total').to, 140);
  });

  test('same-zone transfer leaves prices and writes no transfer audit', async () => {
    const otherNonAc = await Table.create({ restaurantId: restaurant._id, tableNumber: 3, isAc: false, isActive: true, qrToken: 't3-' + Date.now() });
    const res = mockRes();
    await ctrl.transferSession(req(nonAcTable._id, otherNonAc._id), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.repriced || 0, 0);
    const order = await Order.findOne({ sessionId: session._id });
    assert.equal(order.items[0].price, 120);
    assert.equal(await OrderAudit.countDocuments({ action: 'transfer' }), 0);
  });

  test('counter → dine-in transfer re-tags tableType/orderType/isTakeaway', async () => {
    const counterTable = await Table.create({ restaurantId: restaurant._id, tableNumber: 0, tableType: 'counter', isActive: true, qrToken: 'c0-' + Date.now() });
    const counterSess = await TableSession.create({ restaurantId: restaurant._id, tableId: counterTable._id, endedAt: null });
    await Order.create({ restaurantId: restaurant._id, sessionId: counterSess._id, tableId: counterTable._id, tableNumber: 0,
      orderNumber: 'ORD-0009', status: 'received', orderType: 'counter', tableType: 'counter', isTakeaway: true, subtotal: 50, total: 50,
      items: [{ menuItemId: americano._id, name: 'Americano', price: 50, quantity: 1 }] });
    const dineTable = await Table.create({ restaurantId: restaurant._id, tableNumber: 5, tableType: 'dine_in', isAc: false, isActive: true, qrToken: 'd5-' + Date.now() });
    const res = mockRes();
    await ctrl.transferSession(req(counterTable._id, dineTable._id), res, (e) => { throw e; });
    assert.equal(res.statusCode, 200);
    const moved = await Order.findOne({ sessionId: counterSess._id });
    assert.equal(moved.tableType, 'dine_in', 'tableType re-tagged to dine_in');
    assert.equal(moved.orderType, 'dine_in', 'orderType re-tagged to dine_in');
    assert.equal(moved.isTakeaway, false, 'isTakeaway cleared');
    assert.equal(moved.tableNumber, 5);
  });

  test('occupied target still returns 409 (regression)', async () => {
    await TableSession.create({ restaurantId: restaurant._id, tableId: acTable._id, endedAt: null });
    const res = mockRes();
    await ctrl.transferSession(req(nonAcTable._id, acTable._id), res, (e) => { throw e; });
    assert.equal(res.statusCode, 409);
  });
});
