import { test, before, after, beforeEach, describe, mock } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, app, Order, Restaurant, AggregatorAlert, generateDynoToken;

before(async () => {
  process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Order = (await import('../models/Order.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
  AggregatorAlert = (await import('../models/AggregatorAlert.js')).default;
  generateDynoToken = (await import('../utils/dynoToken.js')).generateDynoToken;
  const router = (await import('../routes/aggregator.webhook.routes.js')).default;
  app = express();
  app.use('/api/v1/webhooks/aggregator', router);
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

async function makeRestaurant(opts = {}) {
  const r = await Restaurant.create({
    name: 'Test',
    slug: 'r-' + Date.now() + Math.random(),
    orderType: 'delivery',
    owner: { name: 'O', email: 'o' + Math.random() + '@x.com', phone: '0000000000', passwordHash: 'h' },
    plan: { tier: 'starter', isActive: true, featureOverrides: { aggregatorSync: true } },
    integrations: { dyno: { enabled: true } },
    settings: { aggregator: { autoAccept: opts.autoAccept ?? false } },
  });
  const { token, sec } = generateDynoToken({ restaurantId: r._id.toString() });
  r.integrations.dyno.tokenSecret = sec;
  await r.save();
  return { restaurant: r, token };
}

describe('aggregator.webhook.controller — healthcheck', () => {
  test('GET /dyno/status returns up-and-running message (no auth)', async () => {
    const { default: supertest } = await import('supertest');
    const res = await supertest(app).get('/api/v1/webhooks/aggregator/dyno/status');
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 200);
    assert.match(res.body.message, /up and running/i);
  });
});

describe('POST /orders', () => {
  beforeEach(async () => {
    await Order.deleteMany({});
    await Restaurant.deleteMany({});
    await AggregatorAlert.deleteMany({});
  });

  function swiggyData(orderId) {
    return {
      order_id: orderId,
      customer: { name: 'Alice', phone: '9999900000', address: 'Test Addr' },
      items: [{ item_id: 'sw-it-1', name: 'Burger', quantity: 1, unit_price: 100, modifiers: [] }],
      subtotal: 100, delivery_charge: 20, total: 120, placed_at: '2026-05-02T10:00:00Z',
    };
  }

  test('valid Swiggy order creates Order with status=pending_approval', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    const res = await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({
        orders: [{ vendor: 'Swiggy', orderId: 'SW123', resId: 'res-99', status: 'NEW', data: swiggyData('SW123') }],
      });
    assert.equal(res.status, 200);
    assert.equal(res.body[0].status, 200);
    assert.match(res.body[0].message, /Inserted Successfully/);
    const order = await Order.findOne({ externalOrderId: 'SW123' });
    assert.ok(order);
    assert.equal(order.source, 'swiggy');
    assert.equal(order.externalVendor, 'swiggy');
    assert.equal(order.status, 'pending_approval');
    assert.equal(order.dynoStatusCode, 0);
    assert.equal(order.customerName, 'Alice');
    assert.equal(order.items.length, 1);
    assert.equal(order.items[0].name, 'Burger');
  });

  test('autoAccept restaurant: order created with status=received and dynoStatusCode=1', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant({ autoAccept: true });
    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({ orders: [{ vendor: 'Swiggy', orderId: 'SW-AUTO', resId: 'r', status: 'NEW', data: swiggyData('SW-AUTO') }] });
    const order = await Order.findOne({ externalOrderId: 'SW-AUTO' });
    assert.equal(order.status, 'received');
    assert.equal(order.dynoStatusCode, 1);
  });

  test('duplicate orderId returns "Updated Successfully" without creating a second doc', async () => {
    const { default: supertest } = await import('supertest');
    const { token } = await makeRestaurant();
    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({ orders: [{ vendor: 'Swiggy', orderId: 'SW-DUP', resId: 'r', status: 'NEW', data: swiggyData('SW-DUP') }] });
    const res = await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({ orders: [{ vendor: 'Swiggy', orderId: 'SW-DUP', resId: 'r', status: 'PREPARING', data: swiggyData('SW-DUP') }] });
    assert.match(res.body[0].message, /Updated Successfully/);
    const count = await Order.countDocuments({ externalOrderId: 'SW-DUP' });
    assert.equal(count, 1);
  });

  test('invalid token → 401', async () => {
    const { default: supertest } = await import('supertest');
    const res = await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/invalid-token-blob/orders`)
      .send({ orders: [] });
    assert.equal(res.status, 401);
  });

  test('missing orderId → row error 400, batch still 200', async () => {
    const { default: supertest } = await import('supertest');
    const { token } = await makeRestaurant();
    const res = await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({ orders: [{ vendor: 'Swiggy', orderId: '', resId: 'r', status: 'NEW', data: {} }] });
    assert.equal(res.status, 200);
    assert.equal(res.body[0].status, 400);
  });

  test('parse failure logs AggregatorAlert(parse_failed) and reports row 400', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    // Send Swiggy data missing the required order_id field
    const res = await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({ orders: [{ vendor: 'Swiggy', orderId: 'SW-BAD', resId: 'r', status: 'NEW', data: { /* no order_id */ } }] });
    assert.equal(res.body[0].status, 400);
    const alert = await AggregatorAlert.findOne({ restaurantId: restaurant._id, type: 'parse_failed' });
    assert.ok(alert);
  });

  test('unknown vendor → row error 400', async () => {
    const { default: supertest } = await import('supertest');
    const { token } = await makeRestaurant();
    const res = await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({ orders: [{ vendor: 'Foodpanda', orderId: 'X', resId: 'r', status: 'NEW', data: {} }] });
    assert.equal(res.body[0].status, 400);
    assert.match(res.body[0].message, /unknown vendor/i);
  });
});

describe('GET /:restaurantId/orders/status', () => {
  beforeEach(async () => { await Order.deleteMany({}); await Restaurant.deleteMany({}); });

  test('returns only orders with dynoStatusCode in {1,3,5}', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    const baseFields = (extOid, dynoCode) => ({
      restaurantId: restaurant._id, customerName: 'a', items: [], subtotal: 0, total: 0,
      orderType: 'delivery',
      externalOrderId: extOid, externalVendor: 'swiggy', externalRawPayload: { resId: 'res-99' },
      dynoStatusCode: dynoCode, dynoStatusUpdatedAt: new Date(),
    });
    await Order.create([
      { ...baseFields('A', 1), source: 'swiggy', status: 'pending_approval', orderNumber: 'ORD-0001' },
      { ...baseFields('B', 2), source: 'swiggy', status: 'received', orderNumber: 'ORD-0002' },
      { ...baseFields('C', 3), source: 'swiggy', status: 'received', orderNumber: 'ORD-0003' },
    ]);
    const res = await supertest(app).get(`/api/v1/webhooks/aggregator/dyno/${token}/${restaurant._id}/orders/status`);
    assert.equal(res.status, 200);
    const ids = res.body.orders.map((o) => o.orderId).sort();
    assert.deepEqual(ids, ['A', 'C']);
    assert.equal(res.body.orders.find(o => o.orderId === 'A').status, 1);
    assert.equal(res.body.orders.find(o => o.orderId === 'C').status, 3);
  });

  test('orderHistory flag mirrors restaurant.integrations.dyno.requestOrderHistory', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    restaurant.integrations.dyno.requestOrderHistory = true;
    await restaurant.save();
    const res = await supertest(app).get(`/api/v1/webhooks/aggregator/dyno/${token}/${restaurant._id}/orders/status`);
    assert.equal(res.body.orderHistory, true);
  });

  test('stale entries (older than 24h) are not returned', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    const oneDayAgo = new Date(Date.now() - 25 * 60 * 60 * 1000);
    await Order.create({
      restaurantId: restaurant._id, source: 'swiggy', customerName: 'old', items: [], subtotal: 0, total: 0,
      orderType: 'delivery', status: 'pending_approval',
      externalOrderId: 'OLD', externalVendor: 'swiggy', externalRawPayload: {},
      dynoStatusCode: 1, dynoStatusUpdatedAt: oneDayAgo, orderNumber: 'ORD-0001',
    });
    const res = await supertest(app).get(`/api/v1/webhooks/aggregator/dyno/${token}/${restaurant._id}/orders/status`);
    assert.equal(res.body.orders.length, 0);
  });
});

describe('POST /orders/:orderId/status', () => {
  beforeEach(async () => { await Order.deleteMany({}); await Restaurant.deleteMany({}); await AggregatorAlert.deleteMany({}); });

  test('1→2 flips Order.status to received', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    const o = await Order.create({
      restaurantId: restaurant._id, source: 'swiggy', customerName: 't', items: [], subtotal: 0, total: 0,
      orderType: 'delivery', status: 'pending_approval',
      externalOrderId: 'X1', externalVendor: 'swiggy', externalRawPayload: {},
      dynoStatusCode: 1, dynoStatusUpdatedAt: new Date(),
    });
    const res = await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders/X1/status`)
      .send({ statusCode: 2, statusResponse: { ok: true } });
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 2);
    const reloaded = await Order.findById(o._id);
    assert.equal(reloaded.status, 'received');
    assert.equal(reloaded.dynoStatusCode, 2);
    assert.deepEqual(reloaded.dynoStatusResponse, { ok: true });
  });

  test('3→4 flips Order.status to ready', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    await Order.create({
      restaurantId: restaurant._id, source: 'swiggy', customerName: 't', items: [], subtotal: 0, total: 0,
      orderType: 'delivery', status: 'received',
      externalOrderId: 'X2', externalVendor: 'swiggy', externalRawPayload: {},
      dynoStatusCode: 3, dynoStatusUpdatedAt: new Date(),
    });
    const res = await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders/X2/status`)
      .send({ statusCode: 4, statusResponse: {} });
    assert.equal(res.status, 200);
    const reloaded = await Order.findOne({ externalOrderId: 'X2' });
    assert.equal(reloaded.status, 'ready');
    assert.equal(reloaded.dynoStatusCode, 4);
  });

  test('illegal transition 1→4 logs AggregatorAlert', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    await Order.create({
      restaurantId: restaurant._id, source: 'swiggy', customerName: 't', items: [], subtotal: 0, total: 0,
      orderType: 'delivery', status: 'pending_approval',
      externalOrderId: 'X3', externalVendor: 'swiggy', externalRawPayload: {},
      dynoStatusCode: 1, dynoStatusUpdatedAt: new Date(),
    });
    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders/X3/status`)
      .send({ statusCode: 4, statusResponse: {} });
    const alert = await AggregatorAlert.findOne({ type: 'sync_failed' });
    assert.ok(alert);
  });

  test('unknown orderId → 200 with informational message (forgiving)', async () => {
    const { default: supertest } = await import('supertest');
    const { token } = await makeRestaurant();
    const res = await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders/UNKNOWN/status`)
      .send({ statusCode: 2, statusResponse: {} });
    assert.equal(res.status, 200);
  });

  test('idempotent: re-sending the same statusCode is a no-op (no alert)', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    await Order.create({
      restaurantId: restaurant._id, source: 'swiggy', customerName: 't', items: [], subtotal: 0, total: 0,
      orderType: 'delivery', status: 'received',
      externalOrderId: 'X-IDEMPOTENT', externalVendor: 'swiggy', externalRawPayload: {},
      dynoStatusCode: 2, dynoStatusUpdatedAt: new Date(),
    });
    await AggregatorAlert.deleteMany({});
    const res = await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders/X-IDEMPOTENT/status`)
      .send({ statusCode: 2, statusResponse: { ok: true } });
    assert.equal(res.status, 200);
    assert.match(res.body.message, /no-op|already/i);
    const alerts = await AggregatorAlert.find({});
    assert.equal(alerts.length, 0);
  });
});

// ── Slice 2 Task 8: aggregator orders reach inventory ───────────────────────
//
// Aggregator lines carry externalItemId and no menuItemId, so until now every
// deduction path keyed off a field that was not there and Swiggy/Zomato sales
// deducted nothing at all — on either engine. These tests assert the money
// question: does the ingredient count actually move, and does a rejection put
// it back exactly where it was.

describe('aggregator stock deduction', () => {
  let Ingredient, Recipe, MenuItem, IngredientV2, RecipeV2, StockLogV2, InventoryAlert, clearFlagCache;

  before(async () => {
    Ingredient = (await import('../models/Ingredient.js')).default;
    Recipe = (await import('../models/Recipe.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    IngredientV2 = (await import('../models/v2/Ingredient.js')).default;
    RecipeV2 = (await import('../models/v2/Recipe.js')).default;
    StockLogV2 = (await import('../models/v2/StockLog.js')).default;
    InventoryAlert = (await import('../models/InventoryAlert.js')).default;
    clearFlagCache = (await import('../services/v2/stockRouter.js')).__clearFlagCache;
  });

  beforeEach(async () => {
    await Promise.all([
      Order.deleteMany({}), Restaurant.deleteMany({}), AggregatorAlert.deleteMany({}),
      Ingredient.deleteMany({}), Recipe.deleteMany({}), MenuItem.deleteMany({}),
      IngredientV2.deleteMany({}), RecipeV2.deleteMany({}),
      StockLogV2.deleteMany({}), InventoryAlert.deleteMany({}),
    ]);
    clearFlagCache();
  });

  function swiggyOrder(orderId, items) {
    return {
      vendor: 'Swiggy', orderId, resId: 'res-1', status: 'NEW',
      data: {
        order_id: orderId,
        customer: { name: 'Alice', phone: '9999900000', address: 'Addr' },
        items, subtotal: 100, delivery_charge: 0, total: 100,
        placed_at: '2026-08-09T10:00:00Z',
      },
    };
  }

  /** Legacy engine (flag off — every live Dyno outlet today): recipe on MenuItem. */
  async function seedLegacy(restaurantId, { swiggyItemId = 'sw-it-1', perDish = 4, opening = 20 } = {}) {
    const ing = await Ingredient.create({
      restaurantId, name: 'Potato', unit: 'kg', currentStock: opening, minimumStock: 0,
    });
    const item = await MenuItem.create({
      restaurantId, name: 'Vada Pav', price: 40, category: 'Snacks',
      externalIds: { swiggyItemId },
    });
    await Recipe.create({
      restaurantId, menuItemId: item._id,
      ingredients: [{ ingredientId: ing._id, quantity: perDish, unit: 'kg' }],
    });
    return { ing, item };
  }

  /** v2 engine (flag on): item-scope rule in recipes_v2. */
  async function seedV2(restaurantId, { swiggyItemId = 'sw-it-1', perDish = 4, opening = 20 } = {}) {
    const ing = await IngredientV2.create({
      restaurantId, name: 'Potato', unit: 'kg', stock: opening,
    });
    const item = await MenuItem.create({
      restaurantId, name: 'Vada Pav', price: 40, category: 'Snacks',
      externalIds: { swiggyItemId },
    });
    await RecipeV2.create({
      restaurantId, scope: 'item', match: String(item._id),
      lines: [{ ingredientId: ing._id, qty: perDish, unit: 'kg' }],
    });
    return { ing, item };
  }

  const line = (id, qty) => ({ item_id: id, name: 'Vada Pav', quantity: qty, unit_price: 40, modifiers: [] });

  test('legacy engine: a Swiggy order deducts its recipe from stock', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    const { ing } = await seedLegacy(restaurant._id, { perDish: 4, opening: 20 });

    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({ orders: [swiggyOrder('SW-DEDUCT', [line('sw-it-1', 3)])] });

    const after = await Ingredient.findById(ing._id);
    assert.equal(after.currentStock, 8); // 20 - (4 × 3)
  });

  test('v2 engine: the same order deducts through the v2 rules', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    restaurant.flags = { ...(restaurant.flags || {}), inventoryV2: true };
    await restaurant.save();
    clearFlagCache();
    const { ing } = await seedV2(restaurant._id, { perDish: 4, opening: 20 });

    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({ orders: [swiggyOrder('SW-V2', [line('sw-it-1', 3)])] });

    const after = await IngredientV2.findById(ing._id);
    assert.equal(after.stock, 8); // 20 - (4 × 3)
  });

  test('an unmapped line raises unmapped_item naming the item, and deducts nothing', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    const { ing } = await seedLegacy(restaurant._id, { swiggyItemId: 'sw-mapped', opening: 20 });

    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({
        orders: [swiggyOrder('SW-UNMAPPED', [
          { item_id: 'sw-ghost', name: 'Ghost Dish', quantity: 2, unit_price: 50, modifiers: [] },
        ])],
      });

    const order = await Order.findOne({ externalOrderId: 'SW-UNMAPPED' });
    assert.ok(order, 'the order is still created — stock must never cost us the order');

    const alert = await AggregatorAlert.findOne({ restaurantId: restaurant._id, type: 'unmapped_item' });
    assert.ok(alert, 'operator gets an alert rather than a silent zero');
    assert.equal(String(alert.orderId), String(order._id));
    // AggregatorAlert has no vendor/message field — everything descriptive must
    // live in payload or Mongoose strict mode drops it and the alert says nothing.
    assert.equal(alert.payload.externalItemId, 'sw-ghost');
    assert.equal(alert.payload.name, 'Ghost Dish');
    assert.equal(alert.payload.vendor, 'swiggy');

    const after = await Ingredient.findById(ing._id);
    assert.equal(after.currentStock, 20);
  });

  test('a mixed order deducts what it can and alerts only for the rest', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    const { ing } = await seedLegacy(restaurant._id, { swiggyItemId: 'sw-it-1', perDish: 4, opening: 20 });

    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({
        orders: [swiggyOrder('SW-MIXED', [
          line('sw-it-1', 2),
          { item_id: 'sw-ghost', name: 'Ghost Dish', quantity: 1, unit_price: 50, modifiers: [] },
        ])],
      });

    const after = await Ingredient.findById(ing._id);
    assert.equal(after.currentStock, 12); // 20 - (4 × 2); the ghost deducts nothing
    const alerts = await AggregatorAlert.find({ type: 'unmapped_item' });
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].payload.externalItemId, 'sw-ghost');
  });

  test('legacy engine: a rejected order gives the stock back — full round trip', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    const { ing } = await seedLegacy(restaurant._id, { perDish: 4, opening: 20 });

    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({ orders: [swiggyOrder('SW-REJECT', [line('sw-it-1', 3)])] });

    const midpoint = (await Ingredient.findById(ing._id)).currentStock;
    assert.equal(midpoint, 8, 'it must actually have fallen, or "restored" proves nothing');

    // Operator rejects: Accept/Ready/Reject park a target code that Dyno polls,
    // then Dyno reports back 6. That path sets status inline and never reaches
    // cancelOrder, so the restore has to live here.
    const order = await Order.findOne({ externalOrderId: 'SW-REJECT' });
    order.dynoStatusCode = 5;
    order.dynoStatusUpdatedAt = new Date();
    await order.save();

    const res = await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders/SW-REJECT/status`)
      .send({ statusCode: 6, statusResponse: { ok: true } });
    assert.equal(res.status, 200);

    const reloaded = await Order.findById(order._id);
    assert.equal(reloaded.status, 'cancelled');
    const after = await Ingredient.findById(ing._id);
    assert.equal(after.currentStock, 20, 'a rejection must leave stock exactly where it started');
  });

  test('v2 engine: a rejected order gives the stock back — full round trip', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    restaurant.flags = { ...(restaurant.flags || {}), inventoryV2: true };
    await restaurant.save();
    clearFlagCache();
    const { ing } = await seedV2(restaurant._id, { perDish: 4, opening: 20 });

    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({ orders: [swiggyOrder('SW-V2-REJECT', [line('sw-it-1', 3)])] });

    assert.equal((await IngredientV2.findById(ing._id)).stock, 8);

    const order = await Order.findOne({ externalOrderId: 'SW-V2-REJECT' });
    order.dynoStatusCode = 5;
    order.dynoStatusUpdatedAt = new Date();
    await order.save();

    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders/SW-V2-REJECT/status`)
      .send({ statusCode: 6, statusResponse: {} });

    assert.equal((await IngredientV2.findById(ing._id)).stock, 20);
  });

  test('v2: an aggregator order is a WHOLE bill — the once-per-bill scopes fire exactly once', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    restaurant.flags = { ...(restaurant.flags || {}), inventoryV2: true };
    await restaurant.save();
    clearFlagCache();
    await seedV2(restaurant._id, { perDish: 4, opening: 20 });
    // One bag per bill, and one delivery sticker per delivery order. If the
    // webhook passed `partial` these would never fire at all; if it somehow
    // fired per line they would fire twice for a two-line order.
    const bag = await IngredientV2.create({
      restaurantId: restaurant._id, name: 'Carry bag', unit: 'pc', stock: 100, isPackaging: true,
    });
    await RecipeV2.create({
      restaurantId: restaurant._id, scope: 'bill', match: '',
      lines: [{ ingredientId: bag._id, qty: 1, unit: 'pc' }],
    });
    const sticker = await IngredientV2.create({
      restaurantId: restaurant._id, name: 'Delivery sticker', unit: 'pc', stock: 100,
    });
    await RecipeV2.create({
      restaurantId: restaurant._id, scope: 'order_type', match: 'delivery',
      lines: [{ ingredientId: sticker._id, qty: 1, unit: 'pc' }],
    });

    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({
        orders: [swiggyOrder('SW-BILL', [
          line('sw-it-1', 1),
          { item_id: 'sw-it-1', name: 'Vada Pav', quantity: 1, unit_price: 40, modifiers: [] },
        ])],
      });

    assert.equal((await IngredientV2.findById(bag._id)).stock, 99, 'one bag per bill, not per line');
    assert.equal((await IngredientV2.findById(sticker._id)).stock, 99);

    // …and a rejection hands both back, once.
    const order = await Order.findOne({ externalOrderId: 'SW-BILL' });
    order.dynoStatusCode = 5;
    order.dynoStatusUpdatedAt = new Date();
    await order.save();
    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders/SW-BILL/status`)
      .send({ statusCode: 6, statusResponse: {} });

    assert.equal((await IngredientV2.findById(bag._id)).stock, 100);
    assert.equal((await IngredientV2.findById(sticker._id)).stock, 100);
  });

  test('accepting (5→6 is the only restoring transition): 1→2 leaves stock alone', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant({ autoAccept: true });
    const { ing } = await seedLegacy(restaurant._id, { perDish: 4, opening: 20 });

    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({ orders: [swiggyOrder('SW-ACCEPT', [line('sw-it-1', 1)])] });
    assert.equal((await Ingredient.findById(ing._id)).currentStock, 16);

    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders/SW-ACCEPT/status`)
      .send({ statusCode: 2, statusResponse: {} });

    assert.equal((await Ingredient.findById(ing._id)).currentStock, 16,
      'an acceptance must not double-deduct nor give anything back');
  });

  test('a duplicate webhook for the same order does not deduct twice', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    const { ing } = await seedLegacy(restaurant._id, { perDish: 4, opening: 20 });

    const body = { orders: [swiggyOrder('SW-DUPE', [line('sw-it-1', 2)])] };
    await supertest(app).post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`).send(body);
    await supertest(app).post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`).send(body);

    assert.equal((await Ingredient.findById(ing._id)).currentStock, 12); // one deduction, not two
  });

  test('a stock failure never fails the webhook — the aggregator must not retry the order', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    restaurant.flags = { ...(restaurant.flags || {}), inventoryV2: true };
    await restaurant.save();
    clearFlagCache();
    await seedV2(restaurant._id, { perDish: 4, opening: 20 });

    // A database blip mid-deduction is the exact failure this must survive.
    // If it escaped, the aggregator would see an error, retry, and we would
    // duplicate the order — a far worse outcome than a stock number being off.
    mock.method(RecipeV2, 'find', () => { throw new Error('simulated db failure'); });
    try {
      const res = await supertest(app)
        .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
        .send({ orders: [swiggyOrder('SW-SAFE', [line('sw-it-1', 1)])] });

      assert.equal(res.status, 200);
      assert.equal(res.body[0].status, 200);
      assert.match(res.body[0].message, /Inserted Successfully/);
    } finally {
      mock.restoreAll();
    }
    assert.ok(await Order.findOne({ externalOrderId: 'SW-SAFE' }));
  });

  test('two lines of the same dish deduct twice, not once', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    const { ing } = await seedLegacy(restaurant._id, { perDish: 4, opening: 20 });

    // Swiggy splits a repeated dish into separate lines rather than bumping qty.
    // Resolving them through one shared id map must not collapse them.
    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({ orders: [swiggyOrder('SW-TWOLINE', [line('sw-it-1', 1), line('sw-it-1', 1)])] });

    assert.equal((await Ingredient.findById(ing._id)).currentStock, 12); // 20 - (4 × 1) × 2
  });

  // ── Critical 1: the stored line must identify its dish ─────────────────────

  test('the stored line carries the resolved menuItemId, so every death path can restore it', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    const { item } = await seedLegacy(restaurant._id, { perDish: 4, opening: 20 });

    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({ orders: [swiggyOrder('SW-IDS', [line('sw-it-1', 1)])] });

    const order = await Order.findOne({ externalOrderId: 'SW-IDS' });
    assert.equal(String(order.items[0].menuItemId), String(item._id),
      'without this every order-lifecycle restore path resolves nothing and gives nothing back');
    assert.equal(order.items[0].externalItemId, 'sw-it-1', 'and the aggregator id is still there');
  });

  test('legacy: the drawer Reject (the ordinary lifecycle restore) gives aggregator stock back', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    const { ing } = await seedLegacy(restaurant._id, { perDish: 4, opening: 20 });
    const { restoreOrderStock } = await import('./orderApproval.controller.js');

    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({ orders: [swiggyOrder('SW-DRAWER', [line('sw-it-1', 2)])] });
    assert.equal((await Ingredient.findById(ing._id)).currentStock, 12);

    // Aggregator orders land as pending_approval (autoAccept defaults off) and
    // the drawer offers Approve / Reject on any pending_approval order with no
    // source check — so this, not Dyno 5→6, is the common way one dies.
    const order = await Order.findOne({ externalOrderId: 'SW-DRAWER' });
    await restoreOrderStock(order, restaurant._id, {});

    assert.equal((await Ingredient.findById(ing._id)).currentStock, 20);
  });

  test('v2: the drawer Reject gives aggregator stock back', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    restaurant.flags = { ...(restaurant.flags || {}), inventoryV2: true };
    await restaurant.save();
    clearFlagCache();
    const { ing } = await seedV2(restaurant._id, { perDish: 4, opening: 20 });
    const { restoreOrderStock } = await import('./orderApproval.controller.js');

    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({ orders: [swiggyOrder('SW-DRAWER-V2', [line('sw-it-1', 2)])] });
    assert.equal((await IngredientV2.findById(ing._id)).stock, 12);

    const order = await Order.findOne({ externalOrderId: 'SW-DRAWER-V2' });
    await restoreOrderStock(order, restaurant._id, {});

    assert.equal((await IngredientV2.findById(ing._id)).stock, 20);
  });

  // ── Critical 2: a bill restores once, however many times it dies ───────────

  test('v2: a bill that dies twice restores once — the carry bag does not climb', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    restaurant.flags = { ...(restaurant.flags || {}), inventoryV2: true };
    await restaurant.save();
    clearFlagCache();
    const { ing } = await seedV2(restaurant._id, { perDish: 4, opening: 20 });
    const bag = await IngredientV2.create({
      restaurantId: restaurant._id, name: 'Carry bag', unit: 'pc', stock: 100, isPackaging: true,
    });
    await RecipeV2.create({
      restaurantId: restaurant._id, scope: 'bill', match: '',
      lines: [{ ingredientId: bag._id, qty: 1, unit: 'pc' }],
    });
    const { restoreOrderStock } = await import('./orderApproval.controller.js');

    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({ orders: [swiggyOrder('SW-TWICE', [line('sw-it-1', 2)])] });
    assert.equal((await IngredientV2.findById(bag._id)).stock, 99);
    assert.equal((await IngredientV2.findById(ing._id)).stock, 12);

    // Death 1: the drawer's Reject.
    let order = await Order.findOne({ externalOrderId: 'SW-TWICE' });
    await restoreOrderStock(order, restaurant._id, {});
    assert.equal((await IngredientV2.findById(bag._id)).stock, 100);

    // Death 2: the operator's Reject parked dynoStatusCode 5 and Dyno reports 6.
    order = await Order.findById(order._id);
    order.dynoStatusCode = 5;
    order.dynoStatusUpdatedAt = new Date();
    await order.save();
    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders/SW-TWICE/status`)
      .send({ statusCode: 6, statusResponse: {} });

    assert.equal((await IngredientV2.findById(bag._id)).stock, 100, 'one bag back, not two');
    assert.equal((await IngredientV2.findById(ing._id)).stock, 20, 'and one recipe restore, not two');
    assert.equal((await Order.findById(order._id)).status, 'cancelled');
  });

  test('legacy: a bill that dies twice restores once', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    const { ing } = await seedLegacy(restaurant._id, { perDish: 4, opening: 20 });
    const { restoreOrderStock } = await import('./orderApproval.controller.js');

    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({ orders: [swiggyOrder('SW-TWICE-L', [line('sw-it-1', 2)])] });
    assert.equal((await Ingredient.findById(ing._id)).currentStock, 12);

    let order = await Order.findOne({ externalOrderId: 'SW-TWICE-L' });
    await restoreOrderStock(order, restaurant._id, {});
    assert.equal((await Ingredient.findById(ing._id)).currentStock, 20);

    order = await Order.findById(order._id);
    order.dynoStatusCode = 5;
    order.dynoStatusUpdatedAt = new Date();
    await order.save();
    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders/SW-TWICE-L/status`)
      .send({ statusCode: 6, statusResponse: {} });

    assert.equal((await Ingredient.findById(ing._id)).currentStock, 20, 'not 28');
  });

  // ── Important 3: no deduction, no restore — and a failure leaves a record ──

  test('a deduction that throws still leaves the unmapped line on the record', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    restaurant.flags = { ...(restaurant.flags || {}), inventoryV2: true };
    await restaurant.save();
    clearFlagCache();
    await seedV2(restaurant._id, { swiggyItemId: 'sw-it-1', perDish: 4, opening: 20 });

    mock.method(RecipeV2, 'find', () => { throw new Error('simulated db failure'); });
    try {
      await supertest(app)
        .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
        .send({
          orders: [swiggyOrder('SW-GHOST-THROW', [
            line('sw-it-1', 1),
            { item_id: 'sw-ghost', name: 'Ghost Dish', quantity: 1, unit_price: 50, modifiers: [] },
          ])],
        });
    } finally {
      mock.restoreAll();
    }

    const alerts = await AggregatorAlert.find({ type: 'unmapped_item' });
    assert.equal(alerts.length, 1, 'the alert is the record and must not depend on the deduction');
    assert.equal(alerts[0].payload.externalItemId, 'sw-ghost');
  });

  test('a rejection restores nothing when the arrival deducted nothing', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    restaurant.flags = { ...(restaurant.flags || {}), inventoryV2: true };
    await restaurant.save();
    clearFlagCache();
    const { ing } = await seedV2(restaurant._id, { perDish: 4, opening: 20 });

    mock.method(RecipeV2, 'find', () => { throw new Error('simulated db failure'); });
    try {
      await supertest(app)
        .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
        .send({ orders: [swiggyOrder('SW-NODEDUCT', [line('sw-it-1', 2)])] });
    } finally {
      mock.restoreAll();
    }
    assert.equal((await IngredientV2.findById(ing._id)).stock, 20, 'nothing was deducted');

    const order = await Order.findOne({ externalOrderId: 'SW-NODEDUCT' });
    assert.equal(order.stockAppliedAt, undefined, 'and nothing claims otherwise');
    order.dynoStatusCode = 5;
    order.dynoStatusUpdatedAt = new Date();
    await order.save();
    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders/SW-NODEDUCT/status`)
      .send({ statusCode: 6, statusResponse: {} });

    assert.equal((await IngredientV2.findById(ing._id)).stock, 20,
      'a restore with no deduction behind it would leave 28 against an opening of 20');
  });

  // ── Important 4: one alert per unmapped dish per day ───────────────────────

  test('the same unmapped dish across three orders alerts once, not three times', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    await seedLegacy(restaurant._id, { swiggyItemId: 'sw-mapped', opening: 20 });

    const ghost = (n) => swiggyOrder(`SW-NOISE-${n}`, [
      { item_id: 'sw-ghost', name: 'Ghost Dish', quantity: 1, unit_price: 50, modifiers: [] },
      { item_id: 'sw-ghost-2', name: 'Other Ghost', quantity: 1, unit_price: 50, modifiers: [] },
    ]);
    for (const n of [1, 2, 3]) {
      await supertest(app)
        .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
        .send({ orders: [ghost(n)] });
    }

    const alerts = await AggregatorAlert.find({ type: 'unmapped_item' });
    assert.equal(alerts.length, 2, 'one per unmapped dish, not one per line per order (was 6)');
    assert.deepEqual(
      alerts.map((a) => a.payload.externalItemId).sort(),
      ['sw-ghost', 'sw-ghost-2'],
    );
  });

  // ── A failed restore must not spend the bill's one restore ─────────────────

  test('a restore that fails hands the claim back, so the real cancel still restores', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    restaurant.flags = { ...(restaurant.flags || {}), inventoryV2: true };
    await restaurant.save();
    clearFlagCache();
    const { ing } = await seedV2(restaurant._id, { perDish: 4, opening: 20 });
    const { restoreOrderStock } = await import('./orderApproval.controller.js');

    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({ orders: [swiggyOrder('SW-FAILED-RESTORE', [line('sw-it-1', 2)])] });
    assert.equal((await IngredientV2.findById(ing._id)).stock, 12, 'the deduction has to have happened');

    // A transient write failure part-way through the restore. The ledger is
    // written first, so failing there means nothing moved at all — and the claim
    // was stamped before any of it ran.
    const order = await Order.findOne({ externalOrderId: 'SW-FAILED-RESTORE' });
    mock.method(StockLogV2, 'insertMany', () => { throw new Error('simulated write failure'); });
    try {
      await restoreOrderStock(order, restaurant._id, {});
    } finally {
      mock.restoreAll();
    }
    assert.equal((await IngredientV2.findById(ing._id)).stock, 12, 'nothing was given back');
    assert.equal(
      (await Order.findById(order._id)).stockRestoredAt ?? null, null,
      'and the claim must be back on the shelf — spec §6 calls a failure retryable',
    );

    // The operator cancels for real a moment later.
    const fresh = await Order.findById(order._id);
    await restoreOrderStock(fresh, restaurant._id, {});

    assert.equal((await IngredientV2.findById(ing._id)).stock, 20,
      'the 8 kg the bill took is owed back; a consumed claim strands it forever');
  });

  test('the retry is still a claim: two survivors of a failed restore give back once', async () => {
    // Releasing must not trade the double-restore protection away. After a failed
    // attempt the claim is winnable again — by exactly one caller.
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    restaurant.flags = { ...(restaurant.flags || {}), inventoryV2: true };
    await restaurant.save();
    clearFlagCache();
    const { ing } = await seedV2(restaurant._id, { perDish: 4, opening: 20 });
    const { restoreOrderStock } = await import('./orderApproval.controller.js');

    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({ orders: [swiggyOrder('SW-RETRY-ONCE', [line('sw-it-1', 2)])] });

    const order = await Order.findOne({ externalOrderId: 'SW-RETRY-ONCE' });
    mock.method(StockLogV2, 'insertMany', () => { throw new Error('simulated write failure'); });
    try {
      await restoreOrderStock(order, restaurant._id, {});
    } finally {
      mock.restoreAll();
    }

    await restoreOrderStock(await Order.findById(order._id), restaurant._id, {});
    await restoreOrderStock(await Order.findById(order._id), restaurant._id, {});

    assert.equal((await IngredientV2.findById(ing._id)).stock, 20, 'once, not twice — 28 would be the old bug');
  });

  // ── An unmapped line is not a restore failure ──────────────────────────────

  test('rejecting a bill with an unmapped line raises no stock_apply_failed alert', async () => {
    // The arrival deducts `resolution.items`, so the unmapped line never reaches
    // the engine going out. Coming back in it did, and the engine read "no
    // menuItemId" as an order whose stock could not be calculated: a critical
    // InventoryAlert on every rejection, with nothing having failed. The gap is
    // real and IS reported — as an unmapped_item AggregatorAlert, once.
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    restaurant.flags = { ...(restaurant.flags || {}), inventoryV2: true };
    await restaurant.save();
    clearFlagCache();
    const { ing } = await seedV2(restaurant._id, { perDish: 4, opening: 20 });
    const { restoreOrderStock } = await import('./orderApproval.controller.js');

    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/orders`)
      .send({
        orders: [swiggyOrder('SW-GHOST-REJECT', [
          line('sw-it-1', 2),
          { item_id: 'sw-ghost', name: 'Ghost Dish', quantity: 1, unit_price: 50, modifiers: [] },
        ])],
      });
    assert.equal(await InventoryAlert.countDocuments({ alertType: 'stock_apply_failed' }), 0,
      'the deduction side is already quiet — the asymmetry is the whole finding');

    await restoreOrderStock(await Order.findOne({ externalOrderId: 'SW-GHOST-REJECT' }), restaurant._id, {});

    assert.equal(await InventoryAlert.countDocuments({ alertType: 'stock_apply_failed' }), 0,
      'nothing failed: the unmapped line was never deducted, so restoring nothing is exact');
    assert.equal((await IngredientV2.findById(ing._id)).stock, 20, 'and the mapped line still comes back');
    assert.equal(await AggregatorAlert.countDocuments({ type: 'unmapped_item' }), 1,
      'the gap itself is still reported, once, where an operator can act on it');
  });

  test('a punch that cannot be calculated still alerts — only the restore side went quiet', async () => {
    // The narrowing is one-directional. Stock going OUT with a line nobody can
    // account for is exactly the failure this engine exists to make visible.
    const { applyOrderStock } = await import('../services/v2/orderStock.service.js');
    const { restaurant } = await makeRestaurant();
    const { ing } = await seedV2(restaurant._id, { perDish: 4, opening: 20 });

    await applyOrderStock(
      { _id: new mongoose.Types.ObjectId(), orderType: 'delivery', items: [{ name: 'Ghost', quantity: 1 }] },
      restaurant._id,
      {},
    );

    assert.equal(await InventoryAlert.countDocuments({ alertType: 'stock_apply_failed' }), 1,
      'a deduction that could not be calculated must still be visible');
    assert.equal((await IngredientV2.findById(ing._id)).stock, 20);
  });
});

// ── Task 8 ──────────────────────────────────────────────────────────────────

describe('POST /:restaurantId/orders/history', () => {
  beforeEach(async () => { await Restaurant.deleteMany({}); });

  test('persists DynoOrderHistory and clears the request flag', async () => {
    const { default: supertest } = await import('supertest');
    const DynoOrderHistory = (await import('../models/DynoOrderHistory.js')).default;
    await DynoOrderHistory.deleteMany({});
    const { restaurant, token } = await makeRestaurant();
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'integrations.dyno.requestOrderHistory': true } });

    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/${restaurant._id}/orders/history`)
      .send({ status: false, statusResponse: { orders: [{ id: 'A' }, { id: 'B' }] } });

    const hist = await DynoOrderHistory.findOne({ restaurantId: restaurant._id });
    assert.ok(hist);
    assert.equal(hist.payload.orders.length, 2);

    const reloaded = await Restaurant.findById(restaurant._id);
    assert.equal(reloaded.integrations.dyno.requestOrderHistory, false);
  });
});

// ── Task 9 ──────────────────────────────────────────────────────────────────

describe('GET /:restaurantId/items', () => {
  beforeEach(async () => { await Restaurant.deleteMany({}); });

  test('returns unprocessed DynoStockChange rows split by entityType', async () => {
    const { default: supertest } = await import('supertest');
    const DynoStockChange = (await import('../models/DynoStockChange.js')).default;
    await DynoStockChange.deleteMany({});
    const { restaurant, token } = await makeRestaurant();
    await DynoStockChange.create([
      { restaurantId: restaurant._id, vendor: 'swiggy', entityType: 'item', entityId: 'i1', stockStatus: false },
      { restaurantId: restaurant._id, vendor: 'swiggy', entityType: 'category', entityId: 'c1', stockStatus: true },
      { restaurantId: restaurant._id, vendor: 'swiggy', entityType: 'item', entityId: 'i2', stockStatus: true, isProcessed: true },
    ]);
    const res = await supertest(app).get(`/api/v1/webhooks/aggregator/dyno/${token}/${restaurant._id}/items`);
    assert.equal(res.status, 200);
    assert.equal(res.body.restaurantId, restaurant._id.toString());
    assert.equal(res.body.items.length, 1);
    assert.equal(res.body.items[0].id, 'i1');
    assert.equal(res.body.categories.length, 1);
    assert.equal(res.body.categories[0].id, 'c1');
    assert.equal(res.body.getAllItems, false);
  });

  test('getAllItems flag mirrors requestAllItems on Restaurant', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'integrations.dyno.requestAllItems': true } });
    const res = await supertest(app).get(`/api/v1/webhooks/aggregator/dyno/${token}/${restaurant._id}/items`);
    assert.equal(res.body.getAllItems, true);
  });
});

// ── Task 10 ─────────────────────────────────────────────────────────────────

describe('POST /:restaurantId/items', () => {
  beforeEach(async () => { await Restaurant.deleteMany({}); });

  test('persists DynoCatalog and clears requestAllItems flag', async () => {
    const { default: supertest } = await import('supertest');
    const DynoCatalog = (await import('../models/DynoCatalog.js')).default;
    await DynoCatalog.deleteMany({});
    const { restaurant, token } = await makeRestaurant();
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'integrations.dyno.requestAllItems': true } });

    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/${restaurant._id}/items`)
      .send({ aggregator: 'swiggy', items: [{ id: 'i1' }], categories: [{ id: 'c1' }] });

    const cat = await DynoCatalog.findOne({ restaurantId: restaurant._id, vendor: 'swiggy' });
    assert.ok(cat);
    assert.equal(cat.payload.items.length, 1);

    const reloaded = await Restaurant.findById(restaurant._id);
    assert.equal(reloaded.integrations.dyno.requestAllItems, false);
  });

  test('vendor inferred from body.aggregator field; defaults to "swiggy" if missing', async () => {
    const { default: supertest } = await import('supertest');
    const DynoCatalog = (await import('../models/DynoCatalog.js')).default;
    await DynoCatalog.deleteMany({});
    const { restaurant, token } = await makeRestaurant();
    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/${restaurant._id}/items`)
      .send({ items: [] });
    const cat = await DynoCatalog.findOne({ restaurantId: restaurant._id });
    assert.ok(['swiggy', 'zomato'].includes(cat.vendor));
  });
});

// ── Task 11 ─────────────────────────────────────────────────────────────────

describe('POST /:restaurantId/items/status', () => {
  beforeEach(async () => { await Restaurant.deleteMany({}); });

  test('marks DynoStockChange as processed when isProcessed=true', async () => {
    const { default: supertest } = await import('supertest');
    const DynoStockChange = (await import('../models/DynoStockChange.js')).default;
    await DynoStockChange.deleteMany({});
    const { restaurant, token } = await makeRestaurant();
    const sc = await DynoStockChange.create({
      restaurantId: restaurant._id, vendor: 'swiggy', entityType: 'item',
      entityId: 'item-X', stockStatus: false,
    });
    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/${restaurant._id}/items/status`)
      .send({
        aggregator: 'swiggy', entityId: 'item-X', isProcessed: true,
        statusResponse: { ok: true }, stockStatus: false,
      });
    const reloaded = await DynoStockChange.findById(sc._id);
    assert.equal(reloaded.isProcessed, true);
    assert.ok(reloaded.processedAt instanceof Date);
    assert.deepEqual(reloaded.statusResponse, { ok: true });
  });

  test('logs AggregatorAlert when statusResponse indicates failure', async () => {
    const { default: supertest } = await import('supertest');
    const DynoStockChange = (await import('../models/DynoStockChange.js')).default;
    await DynoStockChange.deleteMany({});
    await AggregatorAlert.deleteMany({});
    const { restaurant, token } = await makeRestaurant();
    await DynoStockChange.create({
      restaurantId: restaurant._id, vendor: 'swiggy', entityType: 'item',
      entityId: 'item-Y', stockStatus: false,
    });
    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/${restaurant._id}/items/status`)
      .send({
        aggregator: 'swiggy', entityId: 'item-Y', isProcessed: true,
        statusResponse: { error: 'aggregator down' }, stockStatus: false,
      });
    const alert = await AggregatorAlert.findOne({ type: 'sync_failed' });
    assert.ok(alert);
  });
});

describe('POST /:restaurantId/categories/status', () => {
  beforeEach(async () => { await Restaurant.deleteMany({}); });

  test('marks category-typed DynoStockChange as processed', async () => {
    const { default: supertest } = await import('supertest');
    const DynoStockChange = (await import('../models/DynoStockChange.js')).default;
    await DynoStockChange.deleteMany({});
    const { restaurant, token } = await makeRestaurant();
    await DynoStockChange.create({
      restaurantId: restaurant._id, vendor: 'zomato', entityType: 'category',
      entityId: 'cat-Z', stockStatus: true,
    });
    await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/${restaurant._id}/categories/status`)
      .send({
        aggregator: 'zomato', entityId: 'cat-Z', isProcessed: true,
        statusResponse: { ok: true }, stockStatus: true,
      });
    const reloaded = await DynoStockChange.findOne({ entityId: 'cat-Z' });
    assert.equal(reloaded.isProcessed, true);
  });
});

// ── Task 12 ─────────────────────────────────────────────────────────────────

describe('POST /errors', () => {
  beforeEach(async () => { await Restaurant.deleteMany({}); await AggregatorAlert.deleteMany({}); });

  test('appends AggregatorAlert(type=dyno_error)', async () => {
    const { default: supertest } = await import('supertest');
    const { restaurant, token } = await makeRestaurant();
    const res = await supertest(app)
      .post(`/api/v1/webhooks/aggregator/dyno/${token}/errors`)
      .send({ accessToken: 'ignored', errorMessage: 'Firefox crashed', resId: 'res-99' });
    assert.equal(res.status, 200);
    assert.equal(res.body.status, true);
    const alert = await AggregatorAlert.findOne({ restaurantId: restaurant._id, type: 'dyno_error' });
    assert.ok(alert);
    assert.equal(alert.payload.errorMessage, 'Firefox crashed');
  });
});
