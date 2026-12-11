/**
 * MenuItem.stationName used to be the only way to hand a dish to a station — and
 * it never worked, because the value was never copied onto an order line. A
 * station now names its own dishes. This moves the intent across.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('migrate-station-dishes', () => {
  let mongoServer, Restaurant, MenuItem, runMigration;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    runMigration = (await import('./migrate-station-dishes.js')).runMigration;
  });

  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Promise.all([Restaurant.deleteMany({}), MenuItem.deleteMany({})]); });

  const seed = (stations) => Restaurant.create({
    name: 'Cafe', slug: 'c-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
    owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0000000000', passwordHash: 'h' },
    plan: { tier: 'starter', isActive: true },
    settings: { kitchen: { stations } },
  });

  const dish = (rid, name, stationName) => MenuItem.create({
    restaurantId: rid, name, price: 50, category: 'Tea', courseOrder: 5, stationName,
  });

  test('moves a dish onto the station it named', async () => {
    const r = await seed([{ name: 'Tea Station', courseOrders: [5], chefCount: 1 }]);
    const chai = await dish(r._id, 'Masala Chai', 'Tea Station');

    const result = await runMigration({ apply: true });
    assert.equal(result.moved, 1);

    const after = await Restaurant.findById(r._id).lean();
    assert.deepEqual(after.settings.kitchen.stations[0].menuItemIds.map(String), [chai._id.toString()]);
  });

  test('a dry run reports without writing — the default', async () => {
    const r = await seed([{ name: 'Tea Station', courseOrders: [5], chefCount: 1 }]);
    await dish(r._id, 'Masala Chai', 'Tea Station');

    const result = await runMigration();
    assert.equal(result.moved, 1, 'still reports what it would do');

    const after = await Restaurant.findById(r._id).lean();
    assert.equal(after.settings.kitchen.stations[0].menuItemIds?.length ?? 0, 0, 'nothing written');
  });

  test('is idempotent — a second run adds nothing', async () => {
    const r = await seed([{ name: 'Tea Station', courseOrders: [5], chefCount: 1 }]);
    await dish(r._id, 'Masala Chai', 'Tea Station');

    await runMigration({ apply: true });
    const second = await runMigration({ apply: true });
    assert.equal(second.moved, 0);

    const after = await Restaurant.findById(r._id).lean();
    assert.equal(after.settings.kitchen.stations[0].menuItemIds.length, 1);
  });

  test('reports a stationName that matches no station instead of dropping it', async () => {
    const r = await seed([{ name: 'Tea Station', courseOrders: [5], chefCount: 1 }]);
    await dish(r._id, 'Espresso', 'Coffee Bar');

    const result = await runMigration({ apply: true });
    assert.equal(result.moved, 0);
    assert.equal(result.unmatched.length, 1);
    assert.match(result.unmatched[0], /Coffee Bar/);
  });

  test('leaves a store with no stationName anywhere untouched', async () => {
    const r = await seed([{ name: 'Tea Station', courseOrders: [5], chefCount: 1 }]);
    await dish(r._id, 'Masala Chai', undefined);

    const result = await runMigration({ apply: true });
    assert.equal(result.moved, 0);
    const after = await Restaurant.findById(r._id).lean();
    assert.equal(after.settings.kitchen.stations[0].menuItemIds?.length ?? 0, 0);
  });

  test('does not invent a station for a store that has none', async () => {
    const r = await seed(undefined);
    await dish(r._id, 'Masala Chai', 'Tea Station');

    const result = await runMigration({ apply: true });
    assert.equal(result.moved, 0);
    const after = await Restaurant.findById(r._id).lean();
    assert.equal(after.settings?.kitchen?.stations, undefined);
  });
});
