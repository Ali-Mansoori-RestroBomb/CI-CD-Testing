import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('reconcileOrderController + getOrderAudit', () => {
  let mongod, app, Restaurant, MenuItem, Order, OrderAudit, chai, samosa;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    OrderAudit = (await import('../models/OrderAudit.js')).default;
    await Order.init();
    const { reconcileOrderController, getOrderAudit } = await import('./order.controller.js');
    app = express();
    app.use(express.json());
    const asRole = (role) => (req, _res, next) => { req.user = { id: new mongoose.Types.ObjectId().toString(), email: `${role}@x.com`, role, restaurantId: req.params.restaurantId }; req.app.set('io', null); next(); };
    app.post('/o/:restaurantId/orders/:orderId/reconcile', asRole('manager'), reconcileOrderController);
    app.get('/o/:restaurantId/orders/:orderId/audit', asRole('owner'), getOrderAudit);
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({});
  });

  async function seed() {
    const r = await Restaurant.create({ name: 'C', slug: 'c-' + Date.now() + Math.random().toString(36).slice(2,5), owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, plan: { tier: 'growth', isActive: true }, settings: { gstRatePercent: 0 } });
    chai = await MenuItem.create({ restaurantId: r._id, name: 'Chai', price: 50, category: 'B', isAvailable: true });
    samosa = await MenuItem.create({ restaurantId: r._id, name: 'Samosa', price: 20, category: 'S', isAvailable: true });
    const o = await Order.create({ restaurantId: r._id, orderType: 'counter', tableType: 'counter', status: 'served', orderNumber: 'ORD-0001', items: [{ menuItemId: chai._id, name: 'Chai', price: 50, quantity: 2 }], subtotal: 100, total: 100, charges: [] });
    return { r, o };
  }

  test('reconcile add item → 200, total up, audit written, GET audit returns it', async () => {
    const { default: supertest } = await import('supertest');
    const { r, o } = await seed();
    const res = await supertest(app).post(`/o/${r._id}/orders/${o._id}/reconcile`).send({
      items: [{ _id: o.items[0]._id.toString(), menuItemId: chai._id.toString(), quantity: 2 }, { menuItemId: samosa._id.toString(), quantity: 3 }],
      note: 'guest added samosas',
    });
    assert.equal(res.status, 200, `${res.status}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.order.total, 160);

    const audits = await OrderAudit.find({ orderId: o._id }).lean();
    assert.equal(audits.length, 1);
    assert.equal(audits[0].action, 'reconcile');
    assert.equal(audits[0].note, 'guest added samosas');

    const getRes = await supertest(app).get(`/o/${r._id}/orders/${o._id}/audit`);
    assert.equal(getRes.status, 200);
    assert.equal(getRes.body.length, 1);
  });

  test('reconcile a cancelled order → 409', async () => {
    const { default: supertest } = await import('supertest');
    const { r, o } = await seed();
    o.status = 'cancelled'; await o.save();
    const res = await supertest(app).post(`/o/${r._id}/orders/${o._id}/reconcile`).send({ items: [] });
    assert.equal(res.status, 409);
  });
});
