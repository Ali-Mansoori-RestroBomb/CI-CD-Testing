// Orders page "Edited" flag + filter: an order changed after punching (Edit
// panel reconcile, or an item removed/voided) carries editedAt / editCount /
// editKinds, stamped by recordOrderAudit — the one place every such change is
// logged — and listOrders?edited=true returns only those.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('order edit flag', () => {
  let mongoServer, app, Restaurant, Order, recordOrderAudit, restaurant;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    await Order.init();
    ({ recordOrderAudit } = await import('./orderAudit.service.js'));
    const { listOrders } = await import('../controllers/order.controller.js');
    app = express();
    app.get('/test/:restaurantId/orders', (req, _res, next) => {
      req.user = { id: 'owner', role: 'owner', restaurantId: req.params.restaurantId };
      req.app.set('io', null);
      next();
    }, listOrders);
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Order.deleteMany({})]);
    restaurant = await Restaurant.create({
      name: 'Edit Cafe', slug: 'edit-' + Date.now(), orderType: 'delivery',
      owner: { name: 'O', email: `o-${Date.now()}@x.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true }, settings: { timezone: 'Asia/Kolkata' },
    });
  });

  const mk = (n) => Order.create({
    restaurantId: restaurant._id, source: 'direct', orderType: 'counter', orderNumber: `ORD-${n}`,
    status: 'served', total: 100, items: [{ name: 'Dose', quantity: 1, price: 100 }],
  });
  const req = { user: { id: String(new mongoose.Types.ObjectId()), email: 'm@x.com', role: 'manager' } };

  test('edit panel and item removal stamp the flag; other actions do not', async () => {
    const edited = await mk('0001');
    const voided = await mk('0002');
    const plain = await mk('0003');
    await recordOrderAudit({ req, order: edited, action: 'reconcile', changes: [] });
    await recordOrderAudit({ req, order: edited, action: 'void_item', changes: [] });
    await recordOrderAudit({ req, order: voided, action: 'void_item', changes: [] });
    for (const action of ['status_change', 'settle', 'cancel', 'transfer']) {
      await recordOrderAudit({ req, order: plain, action, changes: [] });
    }
    const e = await Order.findById(edited._id).lean();
    assert.equal(e.editCount, 2);
    assert.ok(e.editedAt instanceof Date);
    assert.deepEqual([...e.editKinds].sort(), ['edited', 'item_removed']);
    const v = await Order.findById(voided._id).lean();
    assert.equal(v.editCount, 1);
    assert.deepEqual(v.editKinds, ['item_removed']);
    const p = await Order.findById(plain._id).lean();
    assert.equal(p.editCount, 0);
    assert.equal(p.editedAt, null);
  });

  test('listOrders?edited=true returns only edited orders', async () => {
    const { default: supertest } = await import('supertest');
    const a = await mk('0011');
    await mk('0012');
    await recordOrderAudit({ req, order: a, action: 'reconcile', changes: [] });
    const all = await supertest(app).get(`/test/${restaurant._id}/orders`);
    assert.equal(all.body.orders.length, 2);
    const only = await supertest(app).get(`/test/${restaurant._id}/orders?edited=true`);
    assert.equal(only.status, 200, JSON.stringify(only.body));
    assert.deepEqual(only.body.orders.map((o) => o.orderNumber), ['ORD-0011']);
    assert.equal(only.body.orders[0].editCount, 1);
  });
});
