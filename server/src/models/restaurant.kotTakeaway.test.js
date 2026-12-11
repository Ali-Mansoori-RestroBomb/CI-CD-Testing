import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('Restaurant settings.kot.printForTakeaway', () => {
  let mongoServer, Restaurant;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('./Restaurant.js')).default;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
  });

  test('Restaurant.settings.kot.printForTakeaway defaults to true', async () => {
    const r = await Restaurant.create({
      name: 'Test Restaurant',
      slug: 'test-' + Date.now(),
      owner: { name: 'Owner', email: 'owner@test.com', phone: '9999999999', passwordHash: 'hash' },
      segment: 'restro',
      plan: { tier: 'starter', isActive: true },
    });

    const reloaded = await Restaurant.findById(r._id).lean();
    assert.equal(reloaded.settings.kot.printForTakeaway, true);
  });

  test('Restaurant.settings.kot.printForTakeaway rounds-trip false when explicitly set', async () => {
    const r = await Restaurant.create({
      name: 'Test Restaurant 2',
      slug: 'test-' + Date.now(),
      owner: { name: 'Owner', email: 'owner2@test.com', phone: '9999999999', passwordHash: 'hash' },
      segment: 'restro',
      plan: { tier: 'starter', isActive: true },
      settings: {
        kot: {
          printForTakeaway: false,
        },
      },
    });

    const reloaded = await Restaurant.findById(r._id).lean();
    assert.equal(reloaded.settings.kot.printForTakeaway, false);
  });

  test('Restaurant.settings.kot.enabled and printForTakeaway coexist', async () => {
    const r = await Restaurant.create({
      name: 'Test Restaurant 3',
      slug: 'test-' + Date.now(),
      owner: { name: 'Owner', email: 'owner3@test.com', phone: '9999999999', passwordHash: 'hash' },
      segment: 'restro',
      plan: { tier: 'starter', isActive: true },
      settings: {
        kot: {
          enabled: false,
          printForTakeaway: true,
        },
      },
    });

    const reloaded = await Restaurant.findById(r._id).lean();
    assert.equal(reloaded.settings.kot.enabled, false);
    assert.equal(reloaded.settings.kot.printForTakeaway, true);
  });
});
