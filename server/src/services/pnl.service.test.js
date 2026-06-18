// server/src/services/pnl.service.test.js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('pnl.service — computePnlRevenue', () => {
  let mongoServer, Order, Restaurant, TableSession, computePnlRevenue;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    await Order.init();
    try { await Order.collection.dropIndex('restaurantId_1_externalVendor_1_externalOrderId_1'); } catch (_) { /* may not exist */ }
    ({ computePnlRevenue } = await import('./pnl.service.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Promise.all([Order.deleteMany({}), Restaurant.deleteMany({}), TableSession.deleteMany({})]); });

  test('sums net-of-GST revenue for a counter order at 5% GST', async () => {
    const rid = new mongoose.Types.ObjectId();
    const start = new Date('2026-04-01T00:00:00Z');
    const end = new Date('2026-05-01T00:00:00Z');
    // taxableValue 100 at gst 5% -> grandTotal 105; netSales should be 100.
    await Order.create({
      restaurantId: rid, orderNumber: 'ORD-1', status: 'served', orderType: 'counter',
      createdAt: new Date('2026-04-10T08:00:00Z'),
      items: [{ name: 'Tea', quantity: 1, price: 100 }],
      subtotal: 100, total: 105,
    });
    const r = await computePnlRevenue(rid, start, end, 'Asia/Kolkata', 5);
    assert.equal(Math.round(r.netSales), 100);
    assert.equal(Math.round(r.byChannel.counter), 100);
  });

  test('aggregator order contributes gross total to aggregator channel', async () => {
    const rid = new mongoose.Types.ObjectId();
    const start = new Date('2026-04-01T00:00:00Z');
    const end = new Date('2026-05-01T00:00:00Z');
    await Order.create({
      restaurantId: rid, orderNumber: 'ORD-2', status: 'delivered', source: 'swiggy',
      orderType: 'delivery',
      createdAt: new Date('2026-04-11T08:00:00Z'),
      items: [{ name: 'Pizza', quantity: 1, price: 300 }], subtotal: 300, total: 300,
    });
    const r = await computePnlRevenue(rid, start, end, 'Asia/Kolkata', 5);
    assert.equal(Math.round(r.byChannel.aggregator), 300);
  });

  test('excludes cancelled orders', async () => {
    const rid = new mongoose.Types.ObjectId();
    const start = new Date('2026-04-01T00:00:00Z');
    const end = new Date('2026-05-01T00:00:00Z');
    await Order.create({ restaurantId: rid, orderNumber: 'ORD-3', status: 'cancelled', orderType: 'counter', createdAt: new Date('2026-04-12T08:00:00Z'), items: [{ name: 'X', quantity: 1, price: 50 }], subtotal: 50, total: 52.5 });
    const r = await computePnlRevenue(rid, start, end, 'Asia/Kolkata', 5);
    assert.equal(r.netSales, 0);
  });
});
