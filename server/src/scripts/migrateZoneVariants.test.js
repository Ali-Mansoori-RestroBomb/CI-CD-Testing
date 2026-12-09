/**
 * TDD tests for migrate-zone-variants-to-zoneprices.js
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *     node --test src/scripts/migrateZoneVariants.test.js
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('migrate-zone-variants-to-zoneprices', () => {
  let mongoServer, MenuItem, runZoneMigration;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    MenuItem = (await import('../models/MenuItem.js')).default;
    runZoneMigration = (await import('./migrate-zone-variants-to-zoneprices.js')).runZoneMigration;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await MenuItem.collection.deleteMany({});
  });

  /** Insert a legacy zone item directly, bypassing Mongoose enum validation. */
  async function insertLegacyZoneItem(overrides = {}) {
    const doc = {
      restaurantId: new mongoose.Types.ObjectId(),
      category: 'Beverages',
      name: 'Masala Chai',
      price: 100,
      variantType: 'zone',
      priceVariants: [
        { key: 'ac', label: 'AC', price: 120 },
        { key: 'non_ac', label: 'Non-AC', price: 100 },
      ],
      isVeg: true,
      isAvailable: true,
      ...overrides,
    };
    const { insertedId } = await MenuItem.collection.insertOne(doc);
    return insertedId;
  }

  test('migrates legacy zone item: base=Non-AC price, zonePrices=[{zone:ac}], mode=explicit, variants cleared', async () => {
    const id = await insertLegacyZoneItem();

    const result = await runZoneMigration();

    assert.equal(result.migrated, 1, 'expected 1 item migrated');
    assert.equal(result.skipped, 0, 'expected 0 skipped');

    const doc = await MenuItem.collection.findOne({ _id: id });

    // base price = Non-AC price
    assert.equal(doc.price, 100, 'base price should be Non-AC price');

    // item-level zonePrices has the AC entry
    assert.ok(Array.isArray(doc.zonePrices), 'zonePrices should be an array');
    assert.equal(doc.zonePrices.length, 1, 'zonePrices should have exactly one entry');
    assert.equal(doc.zonePrices[0].zone, 'ac');
    assert.equal(doc.zonePrices[0].price, 120);

    // mode set to explicit
    assert.equal(doc.zonePricingMode, 'explicit');

    // no ac / non_ac entries remain in priceVariants
    const remaining = doc.priceVariants || [];
    const hasLegacyKeys = remaining.some(v => v.key === 'ac' || v.key === 'non_ac');
    assert.equal(hasLegacyKeys, false, 'priceVariants must not contain ac or non_ac entries after migration');

    // variantType cleared
    assert.equal(doc.variantType, undefined, 'variantType should be unset');
  });

  test('idempotent: second run finds nothing to migrate', async () => {
    await insertLegacyZoneItem();

    const first = await runZoneMigration();
    assert.equal(first.migrated, 1);

    const second = await runZoneMigration();
    assert.equal(second.migrated, 0, 'second run should migrate 0 items');
    // The item is already migrated, so scanned count reflects that.
    assert.equal(second.scanned, 0, 'already-migrated item should not be found by the query');
  });

  test('non-zone item (portion variants) is left completely untouched', async () => {
    const portionDoc = {
      restaurantId: new mongoose.Types.ObjectId(),
      category: 'Starters',
      name: 'Chicken 65',
      price: 200,
      variantType: 'portion',
      priceVariants: [
        { key: 'quarter', label: 'Quarter', price: 200 },
        { key: 'half', label: 'Half', price: 350 },
        { key: 'full', label: 'Full', price: 600 },
      ],
      isVeg: false,
      isAvailable: true,
    };
    const { insertedId } = await MenuItem.collection.insertOne(portionDoc);

    const result = await runZoneMigration();
    assert.equal(result.migrated, 0, 'non-zone item should not be migrated');

    const after = await MenuItem.collection.findOne({ _id: insertedId });
    assert.equal(after.price, 200, 'price unchanged');
    assert.equal(after.variantType, 'portion', 'variantType unchanged');
    assert.equal(after.priceVariants.length, 3, 'all 3 variants preserved');
    assert.equal(after.zonePricingMode, undefined, 'zonePricingMode should not be set');
    assert.equal(after.zonePrices, undefined, 'zonePrices should not be set');
  });
});
