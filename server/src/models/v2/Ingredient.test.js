import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'ingredientV2Test' });
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('IngredientV2 schema', () => {
  it('(a) binds to the ingredients_v2 collection', async () => {
    const { default: Ingredient } = await import('./Ingredient.js');
    assert.equal(Ingredient.collection.collectionName, 'ingredients_v2');
  });

  it('(b) defaults kind=bought, yieldPercent=100, countCadence=weekly, stock=0', async () => {
    const { default: Ingredient } = await import('./Ingredient.js');
    const ing = await Ingredient.create({
      restaurantId: new mongoose.Types.ObjectId(),
      name: 'Milk',
      unit: 'litre',
    });
    assert.equal(ing.kind, 'bought');
    assert.equal(ing.yieldPercent, 100);
    assert.equal(ing.countCadence, 'weekly');
    assert.equal(ing.location, 'unassigned');
    assert.equal(ing.stock, 0);
    assert.equal(ing.isPackaging, false);
    assert.equal(ing.isActive, true);
  });

  it('(c) rejects a countCadence outside the allowed set', async () => {
    const { default: Ingredient } = await import('./Ingredient.js');
    await assert.rejects(
      Ingredient.create({
        restaurantId: new mongoose.Types.ObjectId(),
        name: 'Rice',
        unit: 'kg',
        countCadence: 'hourly',
      }),
      /countCadence/,
    );
  });

  it('(d) rejects yieldPercent outside 1..100', async () => {
    const { default: Ingredient } = await import('./Ingredient.js');
    await assert.rejects(
      Ingredient.create({
        restaurantId: new mongoose.Types.ObjectId(),
        name: 'Onion',
        unit: 'kg',
        yieldPercent: 0,
      }),
      /yieldPercent/,
    );
  });

  it('(e) stores a made ingredient with purchase pack fields', async () => {
    const { default: Ingredient } = await import('./Ingredient.js');
    const ing = await Ingredient.create({
      restaurantId: new mongoose.Types.ObjectId(),
      name: 'Coconut chutney',
      unit: 'kg',
      kind: 'made',
      purchaseUnit: 'sack',
      packSize: 9.6,
      packLabel: '9.6 kg sack',
    });
    assert.equal(ing.kind, 'made');
    assert.equal(ing.packSize, 9.6);
    assert.equal(ing.packLabel, '9.6 kg sack');
  });

  it('(f) leaves legacyId absent when unset, so the sparse index stays sparse', async () => {
    const { default: Ingredient } = await import('./Ingredient.js');
    const ing = await Ingredient.create({
      restaurantId: new mongoose.Types.ObjectId(),
      name: 'Cardamom',
      unit: 'kg',
    });
    const raw = await Ingredient.collection.findOne({ _id: ing._id });
    assert.equal('legacyId' in raw, false, 'legacyId must be absent, not null');
  });

  it('(g) two ordinary ingredients can coexist in one restaurant', async () => {
    const { default: Ingredient } = await import('./Ingredient.js');
    await Ingredient.syncIndexes();
    const rid = new mongoose.Types.ObjectId();
    // Neither carries a legacyId. A compound sparse+unique index would index
    // both as {restaurantId, null} and reject the second — which would break
    // ordinary ingredient creation for every outlet.
    await Ingredient.create({ restaurantId: rid, name: 'Salt', unit: 'kg' });
    await Ingredient.create({ restaurantId: rid, name: 'Pepper', unit: 'kg' });
    assert.equal(await Ingredient.countDocuments({ restaurantId: rid }), 2);
  });
});
