/**
 * Schema test: Order.payment.split persists correctly.
 * TDD RED phase: run before adding the field to Order.js.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('Order.payment.split schema', () => {
  let mongoServer, Restaurant, Table, TableSession, Order;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Order = (await import('../models/Order.js')).default;
    await Order.init();
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}),
      Table.deleteMany({}),
      TableSession.deleteMany({}),
      Order.deleteMany({}),
    ]);
  });

  async function seedRestaurant() {
    return Restaurant.create({
      name: 'Split Test Cafe',
      slug: 'split-test-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      orderType: 'delivery',
      owner: {
        name: 'Owner',
        email: 'owner-split-' + Math.random().toString(36).slice(2) + '@x.com',
        phone: '0000000000',
        passwordHash: 'h',
      },
      plan: { tier: 'starter', isActive: true },
      settings: {},
    });
  }

  test('payment.split with two legs persists and reloads correctly', async () => {
    const restaurant = await seedRestaurant();
    const table = await Table.create({
      restaurantId: restaurant._id,
      tableNumber: 1,
      qrToken: 'qr-split-' + Math.random().toString(36).slice(2),
    });
    const session = await TableSession.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      startedAt: new Date(),
    });

    const order = await Order.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      sessionId: session._id,
      orderType: 'dine_in',
      status: 'served',
      items: [{ name: 'Chai', price: 170, quantity: 1 }],
      subtotal: 170,
      total: 270,
      externalVendor: 'swiggy',
      externalOrderId: 'split-test-1-' + Math.random().toString(36).slice(2),
      'payment.split': [
        { method: 'cash', amount: 170 },
        { method: 'upi', amount: 100 },
      ],
    });

    const reloaded = await Order.findById(order._id).lean();
    assert.ok(Array.isArray(reloaded.payment.split), 'payment.split should be an array');
    assert.equal(reloaded.payment.split.length, 2, 'should have 2 split entries');

    const cashRow = reloaded.payment.split.find((r) => r.method === 'cash');
    const upiRow = reloaded.payment.split.find((r) => r.method === 'upi');

    assert.ok(cashRow, 'cash split row should exist');
    assert.ok(upiRow, 'upi split row should exist');
    assert.equal(cashRow.amount, 170, 'cash amount should be 170');
    assert.equal(upiRow.amount, 100, 'upi amount should be 100');
  });

  test('invalid split method is rejected by schema validation', async () => {
    const restaurant = await seedRestaurant();
    const table = await Table.create({
      restaurantId: restaurant._id,
      tableNumber: 2,
      qrToken: 'qr-split-invalid-' + Math.random().toString(36).slice(2),
    });
    const session = await TableSession.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      startedAt: new Date(),
    });

    await assert.rejects(
      () =>
        Order.create({
          restaurantId: restaurant._id,
          tableId: table._id,
          sessionId: session._id,
          orderType: 'dine_in',
          status: 'served',
          items: [{ name: 'Item', price: 100, quantity: 1 }],
          subtotal: 100,
          total: 100,
          externalVendor: 'swiggy',
          externalOrderId: 'split-invalid-' + Math.random().toString(36).slice(2),
          'payment.split': [{ method: 'bitcoin', amount: 100 }],
        }),
      (err) => {
        assert.ok(
          err.name === 'ValidationError' || String(err.message).includes('enum'),
          `expected ValidationError, got: ${err.name}: ${err.message}`
        );
        return true;
      }
    );
  });
});
