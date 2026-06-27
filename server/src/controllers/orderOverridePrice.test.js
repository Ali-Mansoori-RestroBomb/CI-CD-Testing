/**
 * orderOverridePrice.test.js
 *
 * TDD tests for Task 4: order validation accepts the active price-override price.
 *
 * Run with:
 *   cd .../server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *     node --test src/controllers/orderOverridePrice.test.js
 */

import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// Lazily imported after Mongo is up
let createManualOrder;
let Restaurant, MenuItem, Table, Offer;
let clearPriceOverrideCache;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Build a date N seconds relative to now. */
function rel(seconds) {
  return new Date(Date.now() + seconds * 1000);
}

/**
 * Build a minimal Express-like req / res pair.
 * Returns { req, res, getStatus, getBody }.
 */
function buildReqRes({ restaurantId, user, params, body }) {
  let statusCode = null;
  let responseBody = null;

  const res = {
    status(code) {
      statusCode = code;
      return res;
    },
    json(body) {
      responseBody = body;
      return res;
    },
  };

  const req = {
    params: { restaurantId: String(restaurantId), ...params },
    user: { restaurantId: String(restaurantId), ...user },
    body: { ...body },
    // Socket.IO instance (controller emits on it — we stub to avoid errors)
    app: { get: () => ({ to: () => ({ emit: () => {} }) }) },
  };

  return {
    req,
    res,
    getStatus: () => statusCode,
    getBody: () => responseBody,
  };
}

/** A no-op next function (controllers call next(err) on unexpected errors). */
function noop(err) {
  if (err) throw err;
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

let mongod;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());

  // Import modules AFTER connection is established so model registration works
  const [
    orderMod,
    restaurantMod,
    menuItemMod,
    tableMod,
    offerMod,
    offerPriceMod,
  ] = await Promise.all([
    import('./order.controller.js'),
    import('../models/Restaurant.js'),
    import('../models/MenuItem.js'),
    import('../models/Table.js'),
    import('../models/Offer.js'),
    import('../services/offerPrice.service.js'),
  ]);

  createManualOrder     = orderMod.createManualOrder;
  Restaurant            = restaurantMod.default;
  MenuItem              = menuItemMod.default;
  Table                 = tableMod.default;
  Offer                 = offerMod.default;
  clearPriceOverrideCache = offerPriceMod.clearPriceOverrideCache;
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

// ---------------------------------------------------------------------------
// Shared seed helpers
// ---------------------------------------------------------------------------

async function seedRestaurant() {
  return Restaurant.create({
    name: 'Test Cafe',
    segment: 'cafe',
    plan: { tier: 'growth', isActive: true },
    settings: { printerType: 'none', kot: { enabled: false } },
    flags: {},
    owner: {
      name: 'Test Owner',
      email: `owner_${Date.now()}_${Math.random().toString(36).slice(2)}@test.com`,
      phone: '9999999999',
      passwordHash: 'testhash',
    },
  });
}

async function seedMenuItem(restaurantId, { price = 180, priceVariants = [] } = {}) {
  return MenuItem.create({
    restaurantId,
    name: 'Cappuccino',
    price,
    priceVariants,
    isAvailable: true,
    category: 'beverages',
  });
}

async function seedCounterTable(restaurantId) {
  return Table.create({
    restaurantId,
    tableType: 'counter',
    tableNumber: 0,
    label: 'Counter',
    isActive: true,
    qrToken: `counter_${restaurantId}_${Date.now()}`,
  });
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

describe('Order validation — price_override acceptance', () => {

  // -------------------------------------------------------------------------
  // Test 1: WITH an active override (itemA→150), ordering at 150 SUCCEEDS
  //         and the order line records price 150, not the base 180.
  // -------------------------------------------------------------------------
  test('WITH active override: ordering at override price (150) is accepted and recorded at 150', async () => {
    clearPriceOverrideCache();

    const restaurant = await seedRestaurant();
    const rid = restaurant._id;
    const menuItem = await seedMenuItem(rid, { price: 180 });
    await seedCounterTable(rid);

    // Seed a live price_override offer: itemA → 150
    await Offer.create({
      restaurantId: rid,
      label: 'Happy Hour',
      type: 'price_override',
      startAt: rel(-3600),
      endAt:   rel(+3600),
      isActive: true,
      priceOverrides: [{ itemId: menuItem._id, newPrice: 150 }],
    });

    const { req, res, getStatus, getBody } = buildReqRes({
      restaurantId: rid,
      body: {
        orderType: 'counter',
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1, price: 150 }],
      },
    });

    await createManualOrder(req, res, noop);

    const body = getBody();
    const status = getStatus();

    // Should NOT be a 400 (or any 4xx)
    assert.ok(
      status === null || (status >= 200 && status < 300),
      `Expected success but got status ${status}: ${JSON.stringify(body)}`
    );

    // The created order's first item should be recorded at price 150
    if (body && body.items) {
      assert.equal(body.items[0].price, 150, 'Line price should be the override price 150');
    } else {
      // If the response body doesn't include items array directly, check via DB
      const Order = (await import('../models/Order.js')).default;
      const order = await Order.findOne({ restaurantId: rid }).sort({ createdAt: -1 }).lean();
      assert.ok(order, 'Order should have been created');
      assert.equal(order.items[0].price, 150, 'Order line price must be the override price 150');
    }
  });

  // -------------------------------------------------------------------------
  // Test 2: WITH active override, the override AUTO-APPLIES regardless of the
  //         client-sent price. A wrong price (137) is irrelevant — the server
  //         resolves to the override price (150) unconditionally.
  // -------------------------------------------------------------------------
  test('WITH active override: the override auto-applies (₹150) regardless of the client-sent price', async () => {
    clearPriceOverrideCache();

    const restaurant = await seedRestaurant();
    const rid = restaurant._id;
    const menuItem = await seedMenuItem(rid, { price: 180 });
    await seedCounterTable(rid);

    await Offer.create({
      restaurantId: rid,
      label: 'Happy Hour',
      type: 'price_override',
      startAt: rel(-3600),
      endAt:   rel(+3600),
      isActive: true,
      priceOverrides: [{ itemId: menuItem._id, newPrice: 150 }],
    });

    const { req, res, getStatus, getBody } = buildReqRes({
      restaurantId: rid,
      body: {
        orderType: 'counter',
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1, price: 137 }],
      },
    });

    await createManualOrder(req, res, noop);

    const body = getBody();
    const status = getStatus();

    // Should succeed — server-authoritative pricing never 400s on a wrong client price
    assert.ok(
      status === null || (status >= 200 && status < 300),
      `Expected success but got status ${status}: ${JSON.stringify(body)}`
    );

    // With an active override, the override price (150) wins over both the base (180)
    // and the client-sent price (137). The stored line must be exactly 150.
    const Order = (await import('../models/Order.js')).default;
    const order = await Order.findOne({ restaurantId: rid }).sort({ createdAt: -1 }).lean();
    assert.ok(order, 'Order should have been created');
    assert.equal(order.items[0].price, 150, 'Active override auto-applies: line must be ₹150, not base 180 or client price 137');
    assert.notEqual(order.items[0].price, 137, 'Client-sent wrong price 137 must NOT be stored');
    assert.notEqual(order.items[0].price, 180, 'Base price 180 must be superseded by the active override');
  });

  // -------------------------------------------------------------------------
  // Test 3: WITHOUT active override, ordering at 150 falls back to base 180
  //         (unchanged — override price is only valid when there's an active offer).
  // -------------------------------------------------------------------------
  test('WITHOUT active override: ordering at 150 (non-base) falls back to base 180', async () => {
    clearPriceOverrideCache();

    const restaurant = await seedRestaurant();
    const rid = restaurant._id;
    const menuItem = await seedMenuItem(rid, { price: 180 });
    await seedCounterTable(rid);

    // No active offer seeded

    const { req, res, getStatus, getBody } = buildReqRes({
      restaurantId: rid,
      body: {
        orderType: 'counter',
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1, price: 150 }],
      },
    });

    await createManualOrder(req, res, noop);

    const body = getBody();
    const status = getStatus();

    // Should succeed
    assert.ok(
      status === null || (status >= 200 && status < 300),
      `Expected success but got status ${status}: ${JSON.stringify(body)}`
    );

    // Price should be base 180, not 150 (no override)
    const Order = (await import('../models/Order.js')).default;
    const order = await Order.findOne({ restaurantId: rid }).sort({ createdAt: -1 }).lean();
    assert.ok(order, 'Order should have been created');
    assert.equal(order.items[0].price, 180, 'Without override, price 150 must not be accepted; should fall back to base 180');
    assert.notEqual(order.items[0].price, 150, 'Override price 150 must NOT be accepted without an active offer');
  });

  // -------------------------------------------------------------------------
  // Test 4: WITHOUT active override, ordering at base price 180 still works.
  // -------------------------------------------------------------------------
  test('WITHOUT active override: ordering at base price 180 works normally', async () => {
    clearPriceOverrideCache();

    const restaurant = await seedRestaurant();
    const rid = restaurant._id;
    const menuItem = await seedMenuItem(rid, { price: 180 });
    await seedCounterTable(rid);

    const { req, res, getStatus, getBody } = buildReqRes({
      restaurantId: rid,
      body: {
        orderType: 'counter',
        items: [{ menuItemId: menuItem._id.toString(), quantity: 1, price: 180 }],
      },
    });

    await createManualOrder(req, res, noop);

    const body = getBody();
    const status = getStatus();

    assert.ok(
      status === null || (status >= 200 && status < 300),
      `Expected success but got status ${status}: ${JSON.stringify(body)}`
    );

    const Order = (await import('../models/Order.js')).default;
    const order = await Order.findOne({ restaurantId: rid }).sort({ createdAt: -1 }).lean();
    assert.ok(order, 'Order should have been created');
    assert.equal(order.items[0].price, 180, 'Base price 180 should be accepted');
  });

});
