/**
 * runWaveFire (cron.service.js, driven every 30s by startWaveFireInterval):
 * one order whose save throws (a Mongoose VersionError when a kitchen tap
 * bumped __v between the cron's read and its save) must not abort the run for
 * every other order and store.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('runWaveFire isolates per-order failures', () => {
  let mongoServer, Restaurant, Order, runWaveFire;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    ({ runWaveFire } = await import('./cron.service.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Promise.all([Restaurant.deleteMany({}), Order.deleteMany({})]); });

  const mkStore = (name) => Restaurant.create({
    name, slug: `wave-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, orderType: 'delivery',
    owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
    plan: { tier: 'growth', isActive: true },
    settings: { kitchen: { railModeEnabled: true, autoFireBufferMinutes: 1 } },
  });
  const mkOrder = (restaurantId, createdAt) => Order.create({
    restaurantId, orderType: 'dine_in', status: 'preparing', createdAt,
    items: [{ name: 'Soup', quantity: 1, price: 1, courseOrder: 1, preparedQty: 1 }, { name: 'Curry', quantity: 1, price: 1, courseOrder: 2 }],
    waveProgress: [
      { courseOrder: 1, status: 'done_cooking', completedAt: new Date(Date.now() - 10 * 60000) },
      { courseOrder: 2, status: 'queued' },
    ],
  });

  test('a VersionError on one order still fires the due course on the others', async () => {
    const a = await mkStore('Store A');
    const b = await mkStore('Store B');
    const bad = await mkOrder(a._id, new Date(Date.now() - 20 * 60000));
    const good = await mkOrder(b._id, new Date(Date.now() - 10 * 60000));

    const realSave = Order.prototype.save;
    Order.prototype.save = function patched(...args) {
      if (String(this._id) === String(bad._id)) {
        return Promise.reject(new mongoose.Error.VersionError(this, 0, ['waveProgress']));
      }
      return realSave.apply(this, args);
    };
    const errLog = console.error;
    console.error = () => {};
    try {
      await runWaveFire(null);
    } finally {
      Order.prototype.save = realSave;
      console.error = errLog;
    }
    const goodAfter = await Order.findById(good._id).lean();
    assert.equal(goodAfter.waveProgress[0].status, 'served');
    assert.equal(goodAfter.waveProgress[1].status, 'active');
    const badAfter = await Order.findById(bad._id).lean();
    assert.equal(badAfter.waveProgress[0].status, 'done_cooking', 'the failed order is simply retried next run');
  });
});
