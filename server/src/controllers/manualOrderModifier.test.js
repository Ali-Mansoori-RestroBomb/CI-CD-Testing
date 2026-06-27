/**
 * manualOrderModifier — integration test
 *
 * Verifies that POST /:rid/orders/manual with a variant price + selectedModifiers
 * records the stored order line at variantPrice + option.priceAdjust — not just
 * the variant price, and not double-counted.
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *   node --test --test-timeout=60000 src/controllers/manualOrderModifier.test.js
 */

import { test, before, beforeEach, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('createManualOrder — variant + modifier pricing', () => {
  let mongoServer, app, Restaurant, MenuItem, Order;
  let restaurantId, menuItemId;
  let createManualOrder; // hoisted so postOrder() can close over it

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    process.env.JWT_SECRET = 'test-secret-at-least-32-chars-long!!';
    mongoServer = await MongoMemoryServer.create({
      instance: { launchTimeout: 60000 },
      binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY },
    });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem   = (await import('../models/MenuItem.js')).default;
    Order      = (await import('../models/Order.js')).default;

    ({ createManualOrder } = await import('./order.controller.js'));

    await Order.init();
    await MenuItem.init();

    // ── Seed restaurant ──────────────────────────────────────────────────────
    const rest = await Restaurant.create({
      name: 'Test Café',
      slug: 'testcafe-' + Date.now(),
      owner: {
        name: 'Test Owner',
        email: 'owner-' + Date.now() + '@test.com',
        phone: '9999999999',
        passwordHash: 'h',
      },
      plan: { tier: 'growth', isActive: true },
      settings: { printerType: 'none', kot: { enabled: false } },
      segment: 'cafe',
    });
    restaurantId = String(rest._id);

    // ── Seed menu item with portion variants + modifier group ─────────────
    const item = await MenuItem.create({
      restaurantId: rest._id,
      name: 'Omelette',
      price: 80,
      category: 'Breakfast',
      isAvailable: true,
      variantType: 'portion',
      priceVariants: [
        { key: 'quarter', label: 'Quarter', price: 80  },
        { key: 'half',    label: 'Half',    price: 120 },
        { key: 'full',    label: 'Full',    price: 160 },
      ],
      modifierGroups: [
        {
          id: 'g1',
          name: 'Spice Level',
          required: true,
          min: 1,
          max: 1,
          options: [
            { id: 'sp1', label: 'Mild',   priceAdjust: 0  },
            { id: 'sp2', label: 'Medium', priceAdjust: 0  },
            { id: 'sp3', label: 'Spicy',  priceAdjust: 10 },
          ],
        },
        {
          id: 'g2',
          name: 'Add-ons',
          required: false,
          min: 0,
          max: 2,
          options: [
            { id: 'ad1', label: 'Cheese', priceAdjust: 20 },
            { id: 'ad2', label: 'Butter', priceAdjust: 15 },
          ],
        },
      ],
    });
    menuItemId = String(item._id);

    // ── Set up Express stub ───────────────────────────────────────────────
    app = express();
    app.use(express.json());

    const testOwnerId = new mongoose.Types.ObjectId().toString();

    function stubAuth(req, _res, next) {
      req.user = { id: testOwnerId, role: 'owner', restaurantId };
      next();
    }

    app.post('/test/:restaurantId/orders/manual', stubAuth, createManualOrder);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  // Clear orders between tests so the sparse unique index on externalVendor+externalOrderId
  // (null,null) doesn't collide across tests in the same restaurant.
  beforeEach(async () => {
    if (Order) await Order.deleteMany({});
  });

  // ── Helper ──────────────────────────────────────────────────────────────────
  async function postOrder(body) {
    return new Promise((resolve, reject) => {
      const reqBody = JSON.stringify(body);
      const res = {
        statusCode: 200,
        body: '',
        headers: {},
        status(code) { this.statusCode = code; return this; },
        json(data) { this.body = data; resolve(this); return this; },
        setHeader(k, v) { this.headers[k] = v; },
        getHeader(k) { return this.headers[k]; },
      };
      // req.app.get('io') is called by deductItemStock; return null (no socket in tests)
      const req = {
        params: { restaurantId },
        user: { id: new mongoose.Types.ObjectId().toString(), role: 'owner', restaurantId },
        body: JSON.parse(reqBody),
        get(h) { return this.headers?.[h.toLowerCase()]; },
        app: { get: () => null },
        headers: {},
        socket: { remoteAddress: '127.0.0.1' },
        ip: '127.0.0.1',
      };
      createManualOrder(req, res, (err) => reject(err || new Error('next() called')));
    });
  }

  // ─────────────────────────────────────────────────────────────────────────────

  test('variant price + modifier total is stored correctly (not double-counted)', async () => {
    // Send: Full (₹160) + Spicy (+₹10) = ₹170 expected
    const result = await postOrder({
      orderType: 'counter',
      items: [
        {
          menuItemId,
          quantity: 1,
          price: 160, // Full variant — server validates against priceVariants
          variantKey: 'full',
          variantLabel: 'Full',
          selectedModifiers: [
            { modifierGroupId: 'g1', optionId: 'sp3' }, // Spicy +₹10
          ],
        },
      ],
    });

    assert.equal(result.statusCode, 201, `Expected 201 but got ${result.statusCode}: ${JSON.stringify(result.body)}`);
    const order = await Order.findById(result.body._id).lean();
    assert.ok(order, 'Order not found');
    const line = order.items[0];
    assert.equal(line.price, 170, `Expected price 170 (160 + 10 modifier), got ${line.price}`);
    assert.equal(line.variantKey, 'full');
    assert.equal(line.selectedModifiers?.length, 1);
    assert.equal(line.selectedModifiers[0].optionId, 'sp3');
    assert.equal(line.selectedModifiers[0].priceAdjust, 10);
  });

  test('server is authoritative: bogus client price is ignored, variantKey governs (full=160 + Spicy=10 → 170)', async () => {
    // Server-authoritative pricing: the client-sent price is IGNORED for the
    // zone/variant dimension. The server resolves the line price from the
    // matching priceVariant (variantKey:'full' → ₹160) plus the modifier total
    // (+₹10). A clearly-wrong client price (999) must not influence the stored price.
    const result = await postOrder({
      orderType: 'counter',
      items: [
        {
          menuItemId,
          quantity: 1,
          price: 999, // deliberately bogus — server must ignore this
          variantKey: 'full',
          selectedModifiers: [
            { modifierGroupId: 'g1', optionId: 'sp3' }, // Spicy +₹10
          ],
        },
      ],
    });

    assert.equal(result.statusCode, 201);
    const order = await Order.findById(result.body._id).lean();
    const line = order.items[0];
    // Server resolves: variantKey 'full' → ₹160 + modifier (10) = 170. Client's 999 is discarded.
    assert.equal(line.price, 170, `Expected server-resolved price 170 (160 variant + 10 modifier), got ${line.price}`);
    assert.equal(line.variantKey, 'full');
    assert.equal(line.selectedModifiers?.length, 1);
    assert.equal(line.selectedModifiers[0].optionId, 'sp3');
    assert.equal(line.selectedModifiers[0].priceAdjust, 10);
  });

  test('multiple modifiers are all added to the price', async () => {
    // Half (₹120) + Spicy (+₹10) + Cheese (+₹20) = ₹150
    const result = await postOrder({
      orderType: 'counter',
      items: [
        {
          menuItemId,
          quantity: 1,
          price: 120, // Half variant
          variantKey: 'half',
          variantLabel: 'Half',
          selectedModifiers: [
            { modifierGroupId: 'g1', optionId: 'sp3' }, // Spicy +₹10
            { modifierGroupId: 'g2', optionId: 'ad1' }, // Cheese +₹20
          ],
        },
      ],
    });

    assert.equal(result.statusCode, 201);
    const order = await Order.findById(result.body._id).lean();
    const line = order.items[0];
    assert.equal(line.price, 150, `Expected 150 (120 + 10 + 20), got ${line.price}`);
    assert.equal(line.selectedModifiers?.length, 2);
  });

  test('item with no selectedModifiers uses just the variant price', async () => {
    // Quarter (₹80), no modifiers
    const result = await postOrder({
      orderType: 'counter',
      items: [
        {
          menuItemId,
          quantity: 2,
          price: 80, // Quarter variant
          variantKey: 'quarter',
          variantLabel: 'Quarter',
        },
      ],
    });

    assert.equal(result.statusCode, 201);
    const order = await Order.findById(result.body._id).lean();
    const line = order.items[0];
    assert.equal(line.price, 80, `Expected 80 (no modifier), got ${line.price}`);
    assert.equal(line.quantity, 2);
    assert.ok(!line.selectedModifiers || line.selectedModifiers.length === 0);
  });
});
