import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('audit rows written by existing mutations', () => {
  let mongod, app, Restaurant, MenuItem, Order, Rider, OrderAudit;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    Rider = (await import('../models/Rider.js')).default;
    OrderAudit = (await import('../models/OrderAudit.js')).default;
    await Order.init();
    const c = await import('./order.controller.js');
    app = express();
    app.use(express.json());
    const owner = (req, _res, next) => { req.user = { id: new mongoose.Types.ObjectId().toString(), email: 'owner@x.com', role: 'owner', restaurantId: req.params.restaurantId }; req.app.set('io', null); next(); };
    app.post('/o/:restaurantId/orders/:orderId/settle', owner, c.settleCounterOrder);
    app.patch('/o/:restaurantId/orders/:orderId/status', owner, c.updateOrderStatus);
    app.patch('/o/:restaurantId/orders/:orderId/assign-rider', owner, c.assignRider);
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => { for (const cc of Object.values(mongoose.connection.collections)) await cc.deleteMany({}); });

  async function seedR() {
    return Restaurant.create({ name: 'C', slug: 'c-' + Date.now() + Math.random().toString(36).slice(2,5), owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, plan: { tier: 'growth', isActive: true }, settings: { gstRatePercent: 0, printerType: 'none', deliveryEnabled: true } });
  }

  test('settle writes an audit row', async () => {
    const { default: supertest } = await import('supertest');
    const r = await seedR();
    const o = await Order.create({ restaurantId: r._id, orderType: 'counter', tableType: 'counter', status: 'served', orderNumber: 'ORD-1', items: [{ name: 'Chai', price: 50, quantity: 1 }], subtotal: 50, total: 50, charges: [] });
    const res = await supertest(app).post(`/o/${r._id}/orders/${o._id}/settle`).send({ paymentMethod: 'cash' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await OrderAudit.find({ orderId: o._id, action: 'settle' })).length, 1);
  });

  test('status change writes an audit row', async () => {
    const { default: supertest } = await import('supertest');
    const r = await seedR();
    const o = await Order.create({ restaurantId: r._id, orderType: 'counter', tableType: 'counter', status: 'received', orderNumber: 'ORD-2', items: [{ name: 'Chai', price: 50, quantity: 1 }], subtotal: 50, total: 50, charges: [] });
    const res = await supertest(app).patch(`/o/${r._id}/orders/${o._id}/status`).send({ status: 'preparing' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await OrderAudit.find({ orderId: o._id, action: 'status_change' })).length, 1);
  });

  test('assign rider writes an audit row', async () => {
    const { default: supertest } = await import('supertest');
    const r = await seedR();
    const rider = await Rider.create({ restaurantId: r._id, name: 'Ravi', phone: '9000000000', isActive: true });
    const o = await Order.create({ restaurantId: r._id, orderType: 'delivery', tableType: 'counter', status: 'preparing', orderNumber: 'ORD-3', items: [{ name: 'Chai', price: 50, quantity: 1 }], subtotal: 50, total: 50, charges: [], delivery: { address: 'x', pinCode: '400001' } });
    const res = await supertest(app).patch(`/o/${r._id}/orders/${o._id}/assign-rider`).send({ riderId: rider._id.toString() });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await OrderAudit.find({ orderId: o._id, action: 'assign_rider' })).length, 1);
  });
});
