/**
 * GST at punch time.
 *
 * order.total used to be stored PRE-tax and only became GST-inclusive if something
 * later re-billed the order (settle / void / add-round). The Orders page, the orders
 * summary and every analytics rollup read order.total, so they all reported net of
 * tax while the printed slip showed CGST/SGST — the two never reconciled.
 *
 * These tests pin the contract: a punched order is billed by the same engine as
 * settle, and the printed slip's own lines add up to the total printed on it.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('createManualOrder — GST is applied at punch', () => {
  let mongoServer, app, Restaurant, MenuItem, Order, escPosOrderBody;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    ({ escPosOrderBody } = await import('../services/printer.service.js'));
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
    await Promise.all([Restaurant.deleteMany({}), MenuItem.deleteMany({}), Order.deleteMany({})]);
  });

  async function seed({ gstRatePercent = 5, charges = [] } = {}) {
    const restaurant = await Restaurant.create({
      name: 'GST Cafe',
      slug: 'gst-cafe-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent, timezone: 'Asia/Kolkata', printerType: 'agent', charges },
    });
    const menuItem = await MenuItem.create({
      restaurantId: restaurant._id, name: 'Filter Coffee', price: 100, isAvailable: true, category: 'Beverages',
    });
    return { restaurant, menuItem };
  }

  const punch = (restaurant, menuItem, body = {}) =>
    request(app)
      .post(`/test/${restaurant._id}/orders/manual`)
      .send({
        orderType: 'counter',
        isTakeaway: true,
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1 }],
        ...body,
      });

  test('unpaid counter punch stores a GST-inclusive total', async () => {
    const { restaurant, menuItem } = await seed({ gstRatePercent: 5 });
    const res = await punch(restaurant, menuItem);
    assert.equal(res.status, 201, JSON.stringify(res.body));

    const order = await Order.findById(res.body._id).lean();
    assert.equal(order.subtotal, 100, 'subtotal stays the pre-tax item total');
    assert.equal(order.total, 105, 'total carries 5% GST (100 + 2.50 CGST + 2.50 SGST)');
  });

  test('GST is charged on the post-charge base, and the slip reconciles', async () => {
    const { restaurant, menuItem } = await seed({
      gstRatePercent: 5,
      charges: [{ name: 'Container', type: 'flat', value: 10, autoApplyTo: 'takeaway', enabled: true }],
    });
    const res = await punch(restaurant, menuItem);
    assert.equal(res.status, 201, JSON.stringify(res.body));

    const order = await Order.findById(res.body._id).lean();
    // taxable = 100 + 10 container = 110; GST 5% = 5.50; grand = 115.50 → 116 (nearest rupee)
    assert.equal(order.total, 116, 'charges are inside the taxable base');
    assert.equal(order.roundOff, 0.5, 'round-off recorded against the taxed total');

    const slip = escPosOrderBody(order, restaurant.toObject()).toString('latin1');
    // Take the LAST money figure on the labelled line — "CGST 2.5%" carries a rate
    // in the label itself, so a naive first-number match would read the rate.
    const lines = slip.split('\n').map((l) => l.replace(/[\x00-\x1f]/g, '').trim());
    const num = (label) => {
      const line = lines.find((l) => l.includes(label));
      assert.ok(line, `slip should carry a ${label} line`);
      const figures = line.match(/[0-9]+\.[0-9]{2}/g);
      assert.ok(figures, `${label} line should carry an amount — got "${line}"`);
      return Number(figures[figures.length - 1]);
    };
    const printed = num('Sub Total') + num('Container') + num('CGST') + num('SGST') + num('Round off');
    assert.equal(
      Math.round(printed * 100) / 100,
      num('GRAND TOTAL'),
      'the slip lines must add up to the grand total printed beneath them'
    );
    assert.equal(num('GRAND TOTAL'), order.total, 'printed grand total matches the stored total');
  });

  test('GST off (rate 0) leaves the total untaxed and prints no tax lines', async () => {
    const { restaurant, menuItem } = await seed({ gstRatePercent: 0 });
    const res = await punch(restaurant, menuItem);
    assert.equal(res.status, 201, JSON.stringify(res.body));

    const order = await Order.findById(res.body._id).lean();
    assert.equal(order.total, 100, 'no GST configured → total is the plain subtotal');

    const slip = escPosOrderBody(order, restaurant.toObject()).toString('latin1');
    assert.ok(!/CGST/.test(slip), 'no CGST line when GST is off');
  });
});
