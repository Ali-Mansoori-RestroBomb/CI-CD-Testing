/**
 * Day close surfaces Flash POS tokens left unpaid — a warning, never a block.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('buildCloseReportFields — open token tabs', () => {
  let mongoServer, Restaurant, Order, buildCloseReportFields, restaurant;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    ({ buildCloseReportFields } = await import('./drawerClose.service.js'));
    await Order.init();
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Order.deleteMany({})]);
    restaurant = await Restaurant.create({
      name: 'Flash Cafe',
      slug: 'flash-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      owner: {
        name: 'Owner',
        email: 'owner-' + Math.random().toString(36).slice(2) + '@x.com',
        phone: '0000000000',
        passwordHash: 'h',
      },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent: 0, timezone: 'Asia/Kolkata' },
    });
  });

  const mkOrder = (over = {}) => Order.create({
    restaurantId: restaurant._id,
    orderType: 'counter',
    tableType: 'counter',
    items: [{ name: 'Chai', price: 20, quantity: 1 }],
    subtotal: 20,
    total: 20,
    status: 'ready',
    ...over,
  });

  const close = () => buildCloseReportFields(restaurant._id, {
    shiftStart: new Date(Date.now() - 3600_000),
    shiftEnd: new Date(Date.now() + 3600_000),
    openingFloat: 0,
    actualCash: 0,
  });

  test('counts unpaid counter tabs in the window', async () => {
    await mkOrder();
    await mkOrder({ total: 120 });
    await mkOrder({ payment: { status: 'paid' }, paymentMethod: 'cash', status: 'served' });

    const fields = await close();

    assert.equal(fields.openTokenTabs.count, 2);
    assert.equal(fields.openTokenTabs.total, 140);
  });

  test('ignores cancelled tabs', async () => {
    await mkOrder({ status: 'cancelled' });

    const fields = await close();

    assert.equal(fields.openTokenTabs.count, 0);
    assert.equal(fields.openTokenTabs.total, 0);
  });

  test('ignores unpaid dine-in orders — this is a counter-tab warning', async () => {
    await mkOrder({ orderType: 'dine_in', tableType: 'dine_in' });

    const fields = await close();

    assert.equal(fields.openTokenTabs.count, 0);
  });

  test('reports zero when every token was settled', async () => {
    await mkOrder({ payment: { status: 'paid' }, paymentMethod: 'cash', status: 'served' });

    const fields = await close();

    assert.equal(fields.openTokenTabs.count, 0);
    assert.equal(fields.openTokenTabs.total, 0);
  });
});
