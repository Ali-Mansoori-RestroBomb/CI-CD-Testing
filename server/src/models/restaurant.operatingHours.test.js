import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('Restaurant operatingHours and businessDayStart', () => {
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

  test('Restaurant.settings.operatingHours round-trip with dayOfWeek, opens, closes, closed', async () => {
    const r = await Restaurant.create({
      name: 'Test Restaurant',
      slug: 'test-' + Date.now(),
      owner: { name: 'Owner', email: 'owner@test.com', phone: '9999999999', passwordHash: 'hash' },
      segment: 'restro',
      plan: { tier: 'starter', isActive: true },
      settings: {
        operatingHours: [
          { dayOfWeek: 1, opens: '17:00', closes: '02:00', closed: false },
        ],
        businessDayStart: '05:00',
      },
    });

    const reloaded = await Restaurant.findById(r._id).lean();
    assert.ok(reloaded.settings.operatingHours);
    assert.equal(reloaded.settings.operatingHours.length, 1);
    assert.equal(reloaded.settings.operatingHours[0].dayOfWeek, 1);
    assert.equal(reloaded.settings.operatingHours[0].opens, '17:00');
    assert.equal(reloaded.settings.operatingHours[0].closes, '02:00');
    assert.equal(reloaded.settings.operatingHours[0].closed, false);
    assert.equal(reloaded.settings.businessDayStart, '05:00');
  });

  test('Restaurant.settings.businessDayStart defaults to 00:00 when not provided', async () => {
    const r = await Restaurant.create({
      name: 'Test Restaurant 2',
      slug: 'test-' + Date.now(),
      owner: { name: 'Owner', email: 'owner2@test.com', phone: '9999999999', passwordHash: 'hash' },
      segment: 'restro',
      plan: { tier: 'starter', isActive: true },
    });

    const reloaded = await Restaurant.findById(r._id).lean();
    assert.equal(reloaded.settings.businessDayStart, '00:00');
  });

  test('Restaurant.settings.operatingHours is undefined when not provided', async () => {
    const r = await Restaurant.create({
      name: 'Test Restaurant 3',
      slug: 'test-' + Date.now(),
      owner: { name: 'Owner', email: 'owner3@test.com', phone: '9999999999', passwordHash: 'hash' },
      segment: 'restro',
      plan: { tier: 'starter', isActive: true },
    });

    const reloaded = await Restaurant.findById(r._id).lean();
    assert.ok(reloaded.settings.operatingHours === undefined || reloaded.settings.operatingHours === null || reloaded.settings.operatingHours.length === 0);
  });

  test('Restaurant.settings.operatingHours enforces dayOfWeek min/max (0-6)', async () => {
    // Test valid range
    await Restaurant.create({
      name: 'Test Restaurant 4',
      slug: 'test-' + Date.now(),
      owner: { name: 'Owner', email: 'owner4@test.com', phone: '9999999999', passwordHash: 'hash' },
      segment: 'restro',
      plan: { tier: 'starter', isActive: true },
      settings: {
        operatingHours: [
          { dayOfWeek: 0, opens: '09:00', closes: '22:00', closed: false },
          { dayOfWeek: 6, opens: '10:00', closes: '23:00', closed: false },
        ],
      },
    });

    // Test invalid dayOfWeek (out of range)
    await assert.rejects(
      async () => await Restaurant.create({
        name: 'Test Restaurant 5',
        slug: 'test-invalid-' + Date.now(),
        owner: { name: 'Owner', email: 'owner5@test.com', phone: '9999999999', passwordHash: 'hash' },
        segment: 'restro',
        plan: { tier: 'starter', isActive: true },
        settings: {
          operatingHours: [
            { dayOfWeek: 7, opens: '09:00', closes: '22:00', closed: false },
          ],
        },
      }),
      /dayOfWeek/i,
    );
  });
});
