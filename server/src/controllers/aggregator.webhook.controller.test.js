import { test, before, after, beforeEach, describe } from 'node:test';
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
