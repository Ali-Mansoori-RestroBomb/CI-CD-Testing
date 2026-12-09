import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('Dyno schema deltas', () => {
  let mongoServer;
  let Order, Restaurant, AggregatorAlert, DynoStockChange, DynoOrderHistory, DynoCatalog;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('./Order.js')).default;
    Restaurant = (await import('./Restaurant.js')).default;
    AggregatorAlert = (await import('./AggregatorAlert.js')).default;
    DynoStockChange = (await import('./DynoStockChange.js')).default;
    DynoOrderHistory = (await import('./DynoOrderHistory.js')).default;
    DynoCatalog = (await import('./DynoCatalog.js')).default;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      Order.deleteMany({}),
      Restaurant.deleteMany({}),
      AggregatorAlert.deleteMany({}),
      DynoStockChange.deleteMany({}),
      DynoOrderHistory.deleteMany({}),
      DynoCatalog.deleteMany({}),
    ]);
  });

  test('Order schema: dynoStatusCode defaults to 0', async () => {
    const o = await Order.create({
      restaurantId: new mongoose.Types.ObjectId(),
      orderType: 'delivery',
      customerName: 'Test',
      items: [{ name: 'Tea', quantity: 1, price: 20 }],
      subtotal: 20, total: 20, status: 'received',
    });
    assert.equal(o.dynoStatusCode, 0);
    assert.equal(o.dynoStatusResponse, undefined);
    assert.equal(o.dynoStatusUpdatedAt, undefined);
  });

  test('Order schema: dynoStatusCode accepts integer values', async () => {
    const o = await Order.create({
      restaurantId: new mongoose.Types.ObjectId(),
      orderType: 'delivery',
      customerName: 'Test',
      items: [{ name: 'Tea', quantity: 1, price: 20 }],
      subtotal: 20, total: 20, status: 'received',
      dynoStatusCode: 1,
      dynoStatusResponse: { foo: 'bar' },
      dynoStatusUpdatedAt: new Date(),
    });
    const reloaded = await Order.findById(o._id).lean();
    assert.equal(reloaded.dynoStatusCode, 1);
    assert.deepEqual(reloaded.dynoStatusResponse, { foo: 'bar' });
    assert.ok(reloaded.dynoStatusUpdatedAt instanceof Date);
  });

  test('Restaurant schema: integrations.dyno new fields', async () => {
    const r = await Restaurant.create({
      name: 'Test',
      slug: 'test-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      owner: {
        name: 'Owner',
        email: 'owner-' + Date.now() + '@test.com',
        phone: '9999999999',
        passwordHash: 'hash',
      },
      plan: { tier: 'starter', isActive: true },
      integrations: {
        dyno: {
          enabled: true,
          tokenSecret: 'a'.repeat(32),
          tokenIssuedAt: new Date(),
          tokenLastUsedAt: new Date(),
          requestOrderHistory: true,
          requestAllItems: false,
        },
      },
    });
    const reloaded = await Restaurant.findById(r._id).lean();
    assert.equal(reloaded.integrations.dyno.tokenSecret.length, 32);
    assert.ok(reloaded.integrations.dyno.tokenIssuedAt instanceof Date);
    assert.ok(reloaded.integrations.dyno.tokenLastUsedAt instanceof Date);
    assert.equal(reloaded.integrations.dyno.requestOrderHistory, true);
    assert.equal(reloaded.integrations.dyno.requestAllItems, false);
  });

  test('AggregatorAlert schema: accepts new enum values', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const a1 = await AggregatorAlert.create({
      restaurantId, type: 'reject_unconfirmed', payload: { orderId: 'X' },
    });
    const a2 = await AggregatorAlert.create({
      restaurantId, type: 'dyno_error', payload: { errorMessage: 'oops' },
    });
    assert.equal(a1.type, 'reject_unconfirmed');
    assert.equal(a2.type, 'dyno_error');
  });

  test('DynoStockChange: round-trip', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const sc = await DynoStockChange.create({
      restaurantId, vendor: 'swiggy', entityType: 'item', entityId: 'item-1', stockStatus: false,
    });
    assert.equal(sc.isProcessed, false);
    assert.ok(sc.createdAt instanceof Date);
  });

  test('DynoOrderHistory: one doc per restaurant (unique)', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    await DynoOrderHistory.create({ restaurantId, payload: { orders: [] } });
    await assert.rejects(
      () => DynoOrderHistory.create({ restaurantId, payload: { orders: [{}] } }),
      /duplicate/i,
    );
  });

  test('DynoCatalog: unique per (restaurantId, vendor)', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    await DynoCatalog.create({ restaurantId, vendor: 'swiggy', payload: { items: [] } });
    await DynoCatalog.create({ restaurantId, vendor: 'zomato', payload: { items: [] } });  // different vendor — ok
    await assert.rejects(
      () => DynoCatalog.create({ restaurantId, vendor: 'swiggy', payload: { items: [{}] } }),
      /duplicate/i,
    );
  });
});
