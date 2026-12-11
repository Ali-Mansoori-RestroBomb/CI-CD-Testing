/**
 * TDD: zone×size pricing model fields
 * Task 1 — MenuItem.zonePrices, MenuItem.zonePricingMode, Restaurant.settings.zonePricing
 * Run: cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/models/zonePricingModel.test.js
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY },
  });
  await mongoose.connect(mongod.getUri());
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

// ── MenuItem tests ────────────────────────────────────────────────────────────

describe('MenuItem zone pricing fields', async () => {
  let MenuItem;

  before(async () => {
    // Re-import fresh each test suite (models are cached by mongoose after first import)
    const mod = await import('./MenuItem.js');
    MenuItem = mod.default;
  });

  it('saves and reads back priceVariants with zonePrices', async () => {
    const doc = await MenuItem.create({
      restaurantId: new mongoose.Types.ObjectId(),
      category: 'Main',
      name: 'Dal Makhani',
      price: 200,
      priceVariants: [
        {
          key: 'small',
          label: 'Small',
          price: 100,
          zonePrices: [{ zone: 'ac', price: 120 }],
        },
      ],
      zonePricingMode: 'explicit',
    });

    const found = await MenuItem.findById(doc._id).lean();
    assert.equal(found.priceVariants[0].key, 'small');
    assert.equal(found.priceVariants[0].price, 100);
    assert.deepEqual(found.priceVariants[0].zonePrices, [{ zone: 'ac', price: 120 }]);
    assert.equal(found.zonePricingMode, 'explicit');

    await MenuItem.deleteOne({ _id: doc._id });
  });

  it('saves and reads back item-level zonePrices', async () => {
    const doc = await MenuItem.create({
      restaurantId: new mongoose.Types.ObjectId(),
      category: 'Main',
      name: 'Paneer Tikka',
      price: 300,
      zonePrices: [{ zone: 'ac', price: 50 }],
    });

    const found = await MenuItem.findById(doc._id).lean();
    assert.deepEqual(found.zonePrices, [{ zone: 'ac', price: 50 }]);

    await MenuItem.deleteOne({ _id: doc._id });
  });

  it('zonePricingMode defaults to "inherit" when omitted', async () => {
    const doc = await MenuItem.create({
      restaurantId: new mongoose.Types.ObjectId(),
      category: 'Starters',
      name: 'Soup',
      price: 80,
    });

    const found = await MenuItem.findById(doc._id).lean();
    assert.equal(found.zonePricingMode, 'inherit');

    await MenuItem.deleteOne({ _id: doc._id });
  });

  it('rejects an invalid zonePricingMode value', async () => {
    // node:assert.rejects with a RegExp matches String(error) — Mongoose throws
    // "ValidationError: fieldName: `val` is not a valid enum value …"
    await assert.rejects(
      () =>
        MenuItem.create({
          restaurantId: new mongoose.Types.ObjectId(),
          category: 'Drinks',
          name: 'Lassi',
          price: 60,
          zonePricingMode: 'bogus',
        }),
      /is not a valid enum value/i,
    );
  });

  it('rejects variantType "zone" (removed from enum)', async () => {
    await assert.rejects(
      () =>
        MenuItem.create({
          restaurantId: new mongoose.Types.ObjectId(),
          category: 'Main',
          name: 'Biryani',
          price: 250,
          variantType: 'zone',
        }),
      /is not a valid enum value/i,
    );
  });

  it('accepts variantType "portion" (still valid)', async () => {
    const doc = await MenuItem.create({
      restaurantId: new mongoose.Types.ObjectId(),
      category: 'Main',
      name: 'Biryani Half',
      price: 150,
      variantType: 'portion',
    });
    const found = await MenuItem.findById(doc._id).lean();
    assert.equal(found.variantType, 'portion');
    await MenuItem.deleteOne({ _id: doc._id });
  });
});

// ── Restaurant tests ──────────────────────────────────────────────────────────

describe('Restaurant settings.zonePricing', async () => {
  let Restaurant;

  before(async () => {
    const mod = await import('./Restaurant.js');
    Restaurant = mod.default;
  });

  it('saves and reads back settings.zonePricing.ac as plain object', async () => {
    const doc = await Restaurant.create({
      name: 'Test Cafe',
      owner: {
        name: 'Tester',
        email: `test-${Date.now()}@example.com`,
        phone: '9999999999',
        passwordHash: 'hashed',
      },
      settings: {
        zonePricing: {
          ac: { type: 'percent', value: 10 },
          nonac: { type: 'flat', value: 20 },
        },
      },
    });

    const found = await Restaurant.findById(doc._id).lean();
    // Plain-object access (no .get() needed — shape is Schema.Types.Mixed)
    assert.deepEqual(found.settings.zonePricing.ac, { type: 'percent', value: 10 });
    assert.deepEqual(found.settings.zonePricing.nonac, { type: 'flat', value: 20 });

    await Restaurant.deleteOne({ _id: doc._id });
  });

  it('settings.zonePricing is absent (undefined) when not provided', async () => {
    const doc = await Restaurant.create({
      name: 'No Zone Cafe',
      owner: {
        name: 'Tester2',
        email: `test2-${Date.now()}@example.com`,
        phone: '8888888888',
        passwordHash: 'hashed',
      },
    });

    const found = await Restaurant.findById(doc._id).lean();
    // Should be absent (default: undefined) — not polluting old docs
    assert.ok(
      found.settings.zonePricing == null,
      `expected zonePricing to be absent, got ${JSON.stringify(found.settings.zonePricing)}`,
    );

    await Restaurant.deleteOne({ _id: doc._id });
  });
});
