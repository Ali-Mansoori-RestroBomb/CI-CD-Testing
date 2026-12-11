/**
 * Order pre-save hook — daily tokenNumber assignment for ALL order types.
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *   node --test --test-timeout=60000 src/models/orderTokenHook.test.js
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('Order tokenNumber pre-save hook', () => {
  let mongoServer, Order, Restaurant, DailyCounter, restaurantId;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    DailyCounter = (await import('../models/DailyCounter.js')).default;
    await Order.init();

    const r = await Restaurant.create({
      name: 'Token Cafe',
      slug: 'token-cafe-' + Date.now(),
      orderType: 'dine_in',
      owner: { name: 'O', email: 'o' + Date.now() + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { timezone: 'Asia/Kolkata' },
    });
    restaurantId = r._id;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([Order.deleteMany({}), DailyCounter.deleteMany({})]);
  });

  const mk = (orderType) => Order.create({
    restaurantId,
    orderType,
    status: 'received',
    items: [{ name: 'X', price: 100, quantity: 1 }],
    subtotal: 100,
    total: 100,
  });

  test('dine_in, delivery, and counter orders all receive a sequential daily token', async () => {
    const a = await mk('dine_in');
    const b = await mk('delivery');
    const c = await mk('counter');
    assert.equal(a.tokenNumber, 1, 'dine-in gets #1');
    assert.equal(b.tokenNumber, 2, 'delivery gets #2');
    assert.equal(c.tokenNumber, 3, 'counter gets #3');
  });

  test('a pre-assigned tokenNumber (offline replay) is never overwritten', async () => {
    const o = await Order.create({
      restaurantId,
      orderType: 'counter',
      status: 'received',
      tokenNumber: 999, // leased offline
      items: [{ name: 'X', price: 50, quantity: 1 }],
      subtotal: 50,
      total: 50,
    });
    assert.equal(o.tokenNumber, 999, 'leased token preserved');
    // The DailyCounter was NOT consumed for the preset order.
    const next = await mk('dine_in');
    assert.equal(next.tokenNumber, 1, 'counter still starts at 1');
  });

  test('orderNumber (ORD-XXXX) is still assigned independently of the daily token', async () => {
    const o = await mk('counter');
    assert.match(o.orderNumber, /^ORD-\d+$/, 'permanent ORD id still assigned');
    assert.ok(o.tokenNumber >= 1, 'daily token also assigned');
  });
});
