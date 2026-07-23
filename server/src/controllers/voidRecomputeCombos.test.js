/**
 * voidRecomputeCombos.test.js
 *
 * Voiding a component of an auto-applied combo (stored in appliedCombos[])
 * must re-price the combo away — parallels voidRecomputeOffer for the new
 * auto-combo layer.
 */
import { describe, test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import supertestP from 'supertest';

describe('void recomputes appliedCombos', () => {
  let mongoServer, app, Restaurant, Order, Offer, clearComboOfferCache;
  const toastId = new mongoose.Types.ObjectId();
  const chaiId = new mongoose.Types.ObjectId();

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    Offer = (await import('../models/Offer.js')).default;
    await import('../models/MenuItem.js');
    ({ clearComboOfferCache } = await import('../services/comboCache.service.js'));
    await Order.init();
    const { voidOrderItem } = await import('./order.controller.js');
    app = express();
    app.use(express.json());
    app.post('/r/:restaurantId/orders/:orderId/items/:itemId/void', (req, _res, next) => {
      req.user = { id: new mongoose.Types.ObjectId().toString(), name: 'Mgr', role: 'manager', restaurantId: req.params.restaurantId };
      req.app.set('io', null);
      next();
    }, voidOrderItem);
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => {
    for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({});
    clearComboOfferCache();
  });

  test('void a combo component → appliedCombos drops to empty, total rises', async () => {
    const restaurant = await Restaurant.create({
      name: 'Combo Void Cafe', slug: 'combo-void-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      owner: { name: 'O', email: `o-${Date.now()}@x.com`, phone: '9000000041', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true }, settings: { gstRatePercent: 0, printerType: 'none' },
    });
    const offer = await Offer.create({
      restaurantId: restaurant._id, label: 'Toast + Chai @ 49', type: 'combo', comboPrice: 49,
      comboItems: [{ itemId: toastId, qty: 1, name: 'Toast' }, { itemId: chaiId, qty: 1, name: 'Chai' }],
      isActive: true, startAt: new Date(Date.now() - 1000), endAt: new Date(Date.now() + 86400000), usageCount: 1,
    });
    const order = await Order.create({
      restaurantId: restaurant._id, orderType: 'counter', tableType: 'counter', status: 'received',
      items: [
        { menuItemId: toastId, name: 'Toast', price: 70, quantity: 1 },
        { menuItemId: chaiId, name: 'Chai', price: 15, quantity: 1 },
      ],
      subtotal: 85, total: 49,
      appliedCombos: [{ offerId: offer._id, label: 'Toast + Chai @ 49', comboPrice: 49, sets: 1, discountAmount: 36 }],
      charges: [],
    });

    const res = await supertestP(app)
      .post(`/r/${restaurant._id}/orders/${order._id}/items/${order.items[1]._id}/void`)
      .send({ reason: 'cancelled' });

    assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
    const saved = await Order.findById(order._id).lean();
    assert.ok(!saved.appliedCombos || saved.appliedCombos.length === 0, 'combo must drop when incomplete');
    assert.equal(saved.total, 70, 'total should be 70 (toast only, no combo)');
  });
});
