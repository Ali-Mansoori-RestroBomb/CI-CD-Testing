import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('createManualOrder charges + round-off', () => {
  let mongoServer, app, Restaurant, Table, MenuItem, Order;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    const { createManualOrder } = await import('./order.controller.js');
    await Order.init();
    app = express();
    app.use(express.json());
    app.post(
      '/test/:restaurantId/orders/manual',
      (req, _res, next) => {
        req.user = {
          id: 'test-owner',
          role: 'owner',
          restaurantId: req.params.restaurantId,
        };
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
    await Promise.all([
      Restaurant.deleteMany({}),
      Table.deleteMany({}),
      MenuItem.deleteMany({}),
      Order.deleteMany({}),
    ]);
  });

  /** Seed a Restaurant with a Container flat charge preset + a MenuItem priced at ₹50. */
  async function seed({ extraChargesSettings = [] } = {}) {
    const restaurant = await Restaurant.create({
      name: 'Charges Test Cafe',
      slug: 'charges-test-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'delivery',
      owner: {
        name: 'Owner',
        email: 'owner-' + Math.random().toString(36).slice(2) + '@x.com',
        phone: '0000000000',
        passwordHash: 'h',
      },
      plan: { tier: 'starter', isActive: true },
      settings: {
        gstRatePercent: 0,
        timezone: 'Asia/Kolkata',
        charges: [
          { name: 'Container', type: 'flat', value: 10, autoApplyTo: 'takeaway', enabled: true },
          ...extraChargesSettings,
        ],
      },
    });
    const menuItem = await MenuItem.create({
      restaurantId: restaurant._id,
      name: 'Chai',
      price: 50,
      isAvailable: true,
      category: 'Beverages',
    });
    return { restaurant, menuItem };
  }

  test('counter order auto-applies takeaway preset charge + roundOff makes total integer', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        orderType: 'counter',
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }],
      });

    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);

    const reloaded = await Order.findById(res.body._id).lean();
    assert.ok(reloaded, 'Order should exist in DB');

    // subtotal = 50; Container flat=10 → chargesTotal=10; exactTotal=60; roundedTotal=60; roundOff=0
    const containerCharge = reloaded.charges.find((c) => c.name === 'Container');
    assert.ok(containerCharge, 'Container preset charge should be present in order.charges');
    assert.equal(containerCharge.source, 'preset', 'Container charge source should be "preset"');
    assert.equal(containerCharge.amount, 10, 'Container charge amount should be 10');

    assert.equal(reloaded.total, 60, 'total should be subtotal(50) + Container(10) = 60');
    assert.equal(Number.isInteger(reloaded.total), true, 'total should be an integer (roundOff applied)');
    assert.equal(typeof reloaded.roundOff, 'number', 'roundOff should be a number');
  });

  test('ad-hoc charge from req.body.charges persists with source "adhoc"', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed();

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        orderType: 'counter',
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }],
        charges: [{ name: 'Tip', amount: 7 }],
      });

    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);

    const reloaded = await Order.findById(res.body._id).lean();
    assert.ok(reloaded, 'Order should exist in DB');

    const tipCharge = reloaded.charges.find((c) => c.name === 'Tip');
    assert.ok(tipCharge, 'Tip ad-hoc charge should be present in order.charges');
    assert.equal(tipCharge.source, 'adhoc', 'Tip charge source should be "adhoc"');
    assert.equal(tipCharge.amount, 7, 'Tip charge amount should be 7');

    // subtotal=50 + Container(10) + Tip(7) = 67 → roundedTotal=67, roundOff=0
    assert.equal(reloaded.total, 67, 'total should be 50 + 10 (Container) + 7 (Tip) = 67');
    assert.equal(Number.isInteger(reloaded.total), true, 'total should be an integer');
  });

  test('preset with autoApplyTo "none" is NOT applied to counter order', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, menuItem } = await seed({
      extraChargesSettings: [{ name: 'DineInOnly', type: 'flat', value: 20, autoApplyTo: 'none', enabled: true }],
    });

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        orderType: 'counter',
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }],
      });

    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const reloaded = await Order.findById(res.body._id).lean();
    const dineInCharge = reloaded.charges.find((c) => c.name === 'DineInOnly');
    assert.equal(dineInCharge, undefined, 'DineInOnly charge should NOT be applied to counter order');
    // Container(10) still applies; DineInOnly(20) does not
    assert.equal(reloaded.total, 60, 'total should be 50 + 10 = 60 (no DineInOnly)');
  });

  test('disabled preset charge is NOT applied', async () => {
    const { default: supertest } = await import('supertest');
    // Seed with only a disabled takeaway charge
    const restaurant = await Restaurant.create({
      name: 'Disabled Charge Cafe',
      slug: 'disabled-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'delivery',
      owner: {
        name: 'Owner',
        email: 'owner-disabled-' + Math.random().toString(36).slice(2) + '@x.com',
        phone: '0000000000',
        passwordHash: 'h',
      },
      plan: { tier: 'starter', isActive: true },
      settings: {
        gstRatePercent: 0,
        timezone: 'Asia/Kolkata',
        charges: [{ name: 'DisabledCharge', type: 'flat', value: 15, autoApplyTo: 'takeaway', enabled: false }],
      },
    });
    const menuItem = await MenuItem.create({
      restaurantId: restaurant._id,
      name: 'Coffee',
      price: 30,
      isAvailable: true,
      category: 'Beverages',
    });

    const res = await supertest(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        orderType: 'counter',
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }],
      });

    assert.equal(res.status, 201, `expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    const reloaded = await Order.findById(res.body._id).lean();
    const disabledCharge = reloaded.charges.find((c) => c.name === 'DisabledCharge');
    assert.equal(disabledCharge, undefined, 'Disabled charge should NOT be applied');
    assert.equal(reloaded.total, 30, 'total should equal subtotal only when no charges apply');
  });
});
