import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('createManualOrder auto-stacking combos', () => {
  let mongoServer, app, Restaurant, MenuItem, Offer, Order, clearComboOfferCache;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Offer = (await import('../models/Offer.js')).default;
    Order = (await import('../models/Order.js')).default;
    ({ clearComboOfferCache } = await import('../services/comboCache.service.js'));
    const { createManualOrder } = await import('./order.controller.js');
    await Order.init();
    app = express();
    app.use(express.json());
    app.post(
      '/test/:restaurantId/orders/manual',
      (req, _res, next) => {
        req.user = { id: 'test-owner', role: 'owner', restaurantId: req.params.restaurantId };
        req.app.set('io', null);
        next();
      },
      createManualOrder
    );
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), MenuItem.deleteMany({}), Offer.deleteMany({}), Order.deleteMany({})]);
    clearComboOfferCache();
  });

  async function seedFourPizzaCombo() {
    const restaurant = await Restaurant.create({
      name: 'Combo Test QSR',
      slug: 'combo-test-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'delivery',
      owner: { name: 'Owner', email: 'o-' + Math.random().toString(36).slice(2) + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent: 0, timezone: 'Asia/Kolkata' },
    });
    const names = ['Tomato Pizza', 'Corn Pizza', 'Capsicum Pizza', 'Onion Pizza'];
    const items = [];
    for (const name of names) {
      items.push(await MenuItem.create({ restaurantId: restaurant._id, name, price: 110, isAvailable: true, category: 'Pizza' }));
    }
    const now = Date.now();
    await Offer.create({
      restaurantId: restaurant._id,
      label: '4 Pizza Combo (6") @ ₹299',
      type: 'combo',
      comboPrice: 299,
      comboItems: items.map((it) => ({ itemId: it._id, name: it.name, qty: 1 })),
      isActive: true,
      startAt: new Date(now - 1000),
      endAt: new Date(now + 3600_000),
    });
    return { restaurant, items };
  }

  test('auto-applies a full combo on a counter punch', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, items } = await seedFourPizzaCombo();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        orderType: 'counter',
        items: items.map((it) => ({ menuItemId: it._id.toString(), quantity: 1 })),
      });

    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const reloaded = await Order.findById(res.body._id).lean();
    assert.ok(Array.isArray(reloaded.appliedCombos), 'appliedCombos should be stored');
    assert.equal(reloaded.appliedCombos.length, 1);
    assert.equal(reloaded.appliedCombos[0].discountAmount, 141); // 440 - 299
    assert.equal(reloaded.total, 299, 'total = 440 - 141 combo (no GST)');
  });

  test('no combo, no appliedCombos, full price', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, items } = await seedFourPizzaCombo();

    // Only 3 of the 4 pizzas → combo cannot form.
    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        orderType: 'counter',
        items: items.slice(0, 3).map((it) => ({ menuItemId: it._id.toString(), quantity: 1 })),
      });

    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const reloaded = await Order.findById(res.body._id).lean();
    assert.ok(!reloaded.appliedCombos || reloaded.appliedCombos.length === 0);
    assert.equal(reloaded.total, 330, '3 × 110, no combo');
  });
});
