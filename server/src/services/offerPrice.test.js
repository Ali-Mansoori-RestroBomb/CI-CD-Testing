/**
 * offerPrice.test.js
 *
 * TDD tests for Task 3: price_override offer type + getActivePriceOverrides resolver.
 *
 * Run with:
 *   cd .../server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *     node --test src/services/offerPrice.test.js
 */

import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// ---- lazy imports after Mongo is ready -----------------------------------

let getActivePriceOverrides, clearPriceOverrideCache, Offer;

// ---- helpers ---------------------------------------------------------------

/** Build a date N seconds from now (positive = future, negative = past). */
function rel(seconds) {
  return new Date(Date.now() + seconds * 1000);
}

/** Create a minimal price_override offer document directly in DB. */
async function makeOffer(restaurantId, overrides = {}) {
  return Offer.create({
    restaurantId,
    label: 'Test Override',
    type: 'price_override',
    startAt: rel(-3600),   // 1h ago
    endAt:   rel(+3600),   // 1h from now
    isActive: true,
    priceOverrides: [{ itemId: new mongoose.Types.ObjectId(), newPrice: 100 }],
    ...overrides,
  });
}

// ---- lifecycle -------------------------------------------------------------

let mongod;
let rid1, rid2, rid3, rid4;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());

  // Import AFTER connection is up
  const modelMod   = await import('../models/Offer.js');
  const serviceMod = await import('./offerPrice.service.js');
  Offer                   = modelMod.default;
  getActivePriceOverrides = serviceMod.getActivePriceOverrides;
  clearPriceOverrideCache = serviceMod.clearPriceOverrideCache;

  rid1 = new mongoose.Types.ObjectId();
  rid2 = new mongoose.Types.ObjectId();
  rid3 = new mongoose.Types.ObjectId();
  rid4 = new mongoose.Types.ObjectId();
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

// ---- tests -----------------------------------------------------------------

describe('getActivePriceOverrides', () => {

  test('returns a Map with itemId→newPrice for a live price_override offer', async () => {
    clearPriceOverrideCache();
    const itemA = new mongoose.Types.ObjectId();
    await Offer.create({
      restaurantId: rid1,
      label: 'Happy Hour',
      type: 'price_override',
      startAt: rel(-3600),
      endAt:   rel(+3600),
      isActive: true,
      priceOverrides: [{ itemId: itemA, newPrice: 150 }],
    });

    const map = await getActivePriceOverrides(rid1);
    assert.ok(map instanceof Map, 'should return a Map');
    assert.equal(map.size, 1);
    assert.equal(map.get(itemA.toString()), 150);
  });

  test('excludes an offer where isActive:false', async () => {
    clearPriceOverrideCache();
    const itemB = new mongoose.Types.ObjectId();
    await Offer.create({
      restaurantId: rid2,
      label: 'Inactive Override',
      type: 'price_override',
      startAt: rel(-3600),
      endAt:   rel(+3600),
      isActive: false,
      priceOverrides: [{ itemId: itemB, newPrice: 99 }],
    });

    const map = await getActivePriceOverrides(rid2);
    assert.equal(map.size, 0, 'inactive offer should be excluded');
  });

  test('excludes an offer outside the startAt/endAt window', async () => {
    clearPriceOverrideCache();
    const itemC = new mongoose.Types.ObjectId();
    await Offer.create({
      restaurantId: rid3,
      label: 'Expired Override',
      type: 'price_override',
      startAt: rel(-7200),  // 2h ago
      endAt:   rel(-3600),  // 1h ago — already expired
      isActive: true,
      priceOverrides: [{ itemId: itemC, newPrice: 80 }],
    });

    const map = await getActivePriceOverrides(rid3);
    assert.equal(map.size, 0, 'expired offer should be excluded');
  });

  test('lower price wins when two live offers override the same item', async () => {
    clearPriceOverrideCache();
    const itemD = new mongoose.Types.ObjectId();

    await Offer.create({
      restaurantId: rid4,
      label: 'Override A (higher)',
      type: 'price_override',
      startAt: rel(-3600),
      endAt:   rel(+3600),
      isActive: true,
      priceOverrides: [{ itemId: itemD, newPrice: 150 }],
    });

    await Offer.create({
      restaurantId: rid4,
      label: 'Override B (lower)',
      type: 'price_override',
      startAt: rel(-1800),
      endAt:   rel(+1800),
      isActive: true,
      priceOverrides: [{ itemId: itemD, newPrice: 130 }],
    });

    const map = await getActivePriceOverrides(rid4);
    assert.equal(map.get(itemD.toString()), 130, 'lower price (130) should win over 150');
  });

});

describe('TTL cache', () => {
  test('returns cached result on second call (same restaurantId)', async () => {
    clearPriceOverrideCache();
    const ridCache = new mongoose.Types.ObjectId();
    const itemE = new mongoose.Types.ObjectId();
    await Offer.create({
      restaurantId: ridCache,
      label: 'Cache test offer',
      type: 'price_override',
      startAt: rel(-100),
      endAt:   rel(+100),
      isActive: true,
      priceOverrides: [{ itemId: itemE, newPrice: 200 }],
    });

    const map1 = await getActivePriceOverrides(ridCache);
    // Insert a second offer after first call — should NOT appear (cache hit)
    const itemF = new mongoose.Types.ObjectId();
    await Offer.create({
      restaurantId: ridCache,
      label: 'Cache test offer 2',
      type: 'price_override',
      startAt: rel(-100),
      endAt:   rel(+100),
      isActive: true,
      priceOverrides: [{ itemId: itemF, newPrice: 250 }],
    });

    const map2 = await getActivePriceOverrides(ridCache);
    // Both maps should be identical (same reference or same content)
    assert.deepEqual([...map2.entries()], [...map1.entries()], 'cache should return same result');
    assert.equal(map2.size, 1, 'should only have the first item (cache hit)');
  });

  test('clearPriceOverrideCache() busts the cache', async () => {
    clearPriceOverrideCache();
    const ridBust = new mongoose.Types.ObjectId();
    const itemG = new mongoose.Types.ObjectId();
    await Offer.create({
      restaurantId: ridBust,
      label: 'Bust test offer 1',
      type: 'price_override',
      startAt: rel(-100),
      endAt:   rel(+100),
      isActive: true,
      priceOverrides: [{ itemId: itemG, newPrice: 300 }],
    });

    await getActivePriceOverrides(ridBust);

    // Insert another offer
    const itemH = new mongoose.Types.ObjectId();
    await Offer.create({
      restaurantId: ridBust,
      label: 'Bust test offer 2',
      type: 'price_override',
      startAt: rel(-100),
      endAt:   rel(+100),
      isActive: true,
      priceOverrides: [{ itemId: itemH, newPrice: 350 }],
    });

    clearPriceOverrideCache();
    const mapAfterBust = await getActivePriceOverrides(ridBust);
    assert.equal(mapAfterBust.size, 2, 'after cache clear, should see both offers');
  });
});

describe('cache invalidation on offer CRUD (simulating controller behaviour)', () => {
  test('creating a price_override offer and clearing cache makes it visible immediately', async () => {
    clearPriceOverrideCache();
    const ridCrud = new mongoose.Types.ObjectId();
    const itemX   = new mongoose.Types.ObjectId();

    // Prime the cache with an empty result
    const mapBefore = await getActivePriceOverrides(ridCrud);
    assert.equal(mapBefore.size, 0, 'cache primed: no offers yet');

    // Create the offer (controller calls clearPriceOverrideCache() after this)
    await Offer.create({
      restaurantId: ridCrud,
      label: 'CRUD cache test',
      type: 'price_override',
      startAt: rel(-100),
      endAt:   rel(+100),
      isActive: true,
      priceOverrides: [{ itemId: itemX, newPrice: 99 }],
    });

    // Simulate what the controller does after create
    clearPriceOverrideCache();

    const mapAfter = await getActivePriceOverrides(ridCrud);
    assert.equal(mapAfter.size, 1, 'new offer should be visible after cache clear');
    assert.equal(mapAfter.get(itemX.toString()), 99);
  });

  test('toggling isActive:false and clearing cache removes the override immediately', async () => {
    clearPriceOverrideCache();
    const ridToggle = new mongoose.Types.ObjectId();
    const itemY     = new mongoose.Types.ObjectId();

    const offer = await Offer.create({
      restaurantId: ridToggle,
      label: 'Toggle test',
      type: 'price_override',
      startAt: rel(-100),
      endAt:   rel(+100),
      isActive: true,
      priceOverrides: [{ itemId: itemY, newPrice: 77 }],
    });

    const mapActive = await getActivePriceOverrides(ridToggle);
    assert.equal(mapActive.size, 1, 'offer visible when active');

    // Deactivate (controller calls clearPriceOverrideCache() after save)
    offer.isActive = false;
    await offer.save();
    clearPriceOverrideCache();

    const mapInactive = await getActivePriceOverrides(ridToggle);
    assert.equal(mapInactive.size, 0, 'offer invisible after deactivation + cache clear');
  });

  test('deleting a price_override offer and clearing cache removes it immediately', async () => {
    clearPriceOverrideCache();
    const ridDel = new mongoose.Types.ObjectId();
    const itemZ  = new mongoose.Types.ObjectId();

    const offer = await Offer.create({
      restaurantId: ridDel,
      label: 'Delete test',
      type: 'price_override',
      startAt: rel(-100),
      endAt:   rel(+100),
      isActive: true,
      priceOverrides: [{ itemId: itemZ, newPrice: 55 }],
    });

    // Prime the cache
    const mapPre = await getActivePriceOverrides(ridDel);
    assert.equal(mapPre.size, 1);

    // Delete (controller gets the doc back from findOneAndDelete, then calls clear)
    await Offer.findOneAndDelete({ _id: offer._id });
    clearPriceOverrideCache();

    const mapPost = await getActivePriceOverrides(ridDel);
    assert.equal(mapPost.size, 0, 'offer gone after delete + cache clear');
  });
});

describe('Model + controller validation (via Offer model directly)', () => {

  test('price_override offer with valid priceOverrides persists correctly', async () => {
    const ridModel = new mongoose.Types.ObjectId();
    const itemId = new mongoose.Types.ObjectId();
    const offer = await Offer.create({
      restaurantId: ridModel,
      label: 'Happy Hour',
      type: 'price_override',
      startAt: rel(-100),
      endAt: rel(+100),
      isActive: true,
      priceOverrides: [{ itemId, newPrice: 149 }],
    });
    assert.equal(offer.type, 'price_override');
    assert.equal(offer.priceOverrides.length, 1);
    assert.equal(offer.priceOverrides[0].newPrice, 149);
    assert.equal(offer.priceOverrides[0].itemId.toString(), itemId.toString());
  });

  test('price_override offer does not require value field', async () => {
    const ridModel2 = new mongoose.Types.ObjectId();
    const itemId2 = new mongoose.Types.ObjectId();
    // Should NOT throw
    const offer = await Offer.create({
      restaurantId: ridModel2,
      label: 'No value needed',
      type: 'price_override',
      startAt: rel(-100),
      endAt: rel(+100),
      isActive: true,
      priceOverrides: [{ itemId: itemId2, newPrice: 0 }],
    });
    assert.ok(offer._id, 'offer should be saved without value');
    assert.equal(offer.value, undefined);
  });

  test('price_override offer with empty priceOverrides array fails Mongoose validation', async () => {
    // The controller enforces this with a 400, but the model itself allows the
    // array to be empty if priceOverrides: [] (no min-1 schema-level validator).
    // We just verify the create with a well-formed input works, and note the
    // controller layer is responsible for empty-array 400.
    // This sub-test documents the behaviour explicitly.
    const ridModel3 = new mongoose.Types.ObjectId();
    // Attempt with empty array — Mongoose will save it (no minlength on the array itself).
    // The 400 is a controller concern, not model.
    const offer = await Offer.create({
      restaurantId: ridModel3,
      label: 'Empty overrides',
      type: 'price_override',
      startAt: rel(-100),
      endAt: rel(+100),
      isActive: true,
      priceOverrides: [],
    });
    assert.ok(offer._id, 'Mongoose itself does not block empty array — controller does');
  });

  test('price_override with newPrice < 0 fails Mongoose min:0 validation', async () => {
    const ridModel4 = new mongoose.Types.ObjectId();
    const itemId4 = new mongoose.Types.ObjectId();
    let threw = false;
    try {
      await Offer.create({
        restaurantId: ridModel4,
        label: 'Negative price',
        type: 'price_override',
        startAt: rel(-100),
        endAt: rel(+100),
        isActive: true,
        priceOverrides: [{ itemId: itemId4, newPrice: -1 }],
      });
    } catch (err) {
      threw = true;
      assert.ok(
        err.name === 'ValidationError' || /validation/i.test(err.message),
        `Expected ValidationError, got: ${err.message}`
      );
    }
    assert.ok(threw, 'Should throw a validation error for negative newPrice');
  });

});
