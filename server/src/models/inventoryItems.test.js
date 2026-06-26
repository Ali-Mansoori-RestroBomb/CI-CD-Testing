/**
 * Tests for Ingredient kind/isPackaging/purchase/productionRecipe fields
 * and migrate-inventory-items.js runMigration().
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *     node --test src/models/inventoryItems.test.js
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'inventoryItemsTest' });
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

// ── helpers ──────────────────────────────────────────────────────────────────

async function makeRestaurant() {
  const rid = new mongoose.Types.ObjectId();
  return rid;
}

// ── (a) defaults ─────────────────────────────────────────────────────────────

describe('Ingredient schema – new fields', () => {
  it('(a) defaults kind=bought, isPackaging=false on a new ingredient', async () => {
    const { default: Ingredient } = await import('./Ingredient.js');
    const rid = await makeRestaurant();
    const ing = await Ingredient.create({
      restaurantId: rid,
      name: 'Flour',
      unit: 'kg',
    });
    assert.equal(ing.kind, 'bought', 'kind should default to bought');
    assert.equal(ing.isPackaging, false, 'isPackaging should default to false');
  });

  // (b) Made ingredient persists productionRecipe
  it('(b) Made ingredient persists productionRecipe.components + batchYield', async () => {
    const { default: Ingredient } = await import('./Ingredient.js');
    const rid = await makeRestaurant();
    const ingA = await Ingredient.create({ restaurantId: rid, name: 'Water', unit: 'L' });
    const made = await Ingredient.create({
      restaurantId: rid,
      name: 'Dough',
      unit: 'kg',
      kind: 'made',
      productionRecipe: {
        components: [{ ingredientId: ingA._id, quantity: 0.5 }],
        batchYield: 2,
      },
    });
    const found = await Ingredient.findById(made._id).lean();
    assert.equal(found.kind, 'made');
    assert.equal(found.productionRecipe.components.length, 1);
    assert.equal(found.productionRecipe.components[0].quantity, 0.5);
    assert.equal(found.productionRecipe.batchYield, 2);
  });

  // (c) purchase sub-doc persists
  it('(c) purchase {unit, stockPerUnit, packLabel} persists', async () => {
    const { default: Ingredient } = await import('./Ingredient.js');
    const rid = await makeRestaurant();
    const ing = await Ingredient.create({
      restaurantId: rid,
      name: 'Sugar Bag',
      unit: 'kg',
      purchase: { unit: 'box', stockPerUnit: 9.6, packLabel: '9.6kg sack' },
    });
    const found = await Ingredient.findById(ing._id).lean();
    assert.equal(found.purchase.unit, 'box');
    assert.equal(found.purchase.stockPerUnit, 9.6);
    assert.equal(found.purchase.packLabel, '9.6kg sack');
  });
});

// ── (d) + (e) migration ───────────────────────────────────────────────────────

describe('runMigration', () => {
  it('(d) folds a Preparation → Made Ingredient with correct fields', async () => {
    const { default: Ingredient } = await import('./Ingredient.js');
    const { default: Preparation } = await import('./Preparation.js');
    const { runMigration } = await import('../scripts/migrate-inventory-items.js');

    const rid = await makeRestaurant();

    // Create a bought ingredient used in the prep
    const rawIng = await Ingredient.create({ restaurantId: rid, name: 'Rice', unit: 'kg' });

    // Create the preparation
    const prep = await Preparation.create({
      restaurantId: rid,
      name: 'Cooked Rice',
      ingredients: [{ ingredientId: rawIng._id, quantity: 0.2 }],
      yield: 1,
      calculatedCost: 15,
    });

    const map = await runMigration(mongoose.connection.db, { foldPreparations: true });

    // Should have an entry for this preparation
    assert.ok(map[prep._id.toString()], 'map should have an entry for the prep');

    const madeId = map[prep._id.toString()];
    const made = await Ingredient.findById(madeId).lean();

    assert.ok(made, 'made ingredient should exist');
    assert.equal(made.kind, 'made');
    assert.equal(made.restaurantId.toString(), rid.toString());
    assert.equal(made.name, 'Cooked Rice');
    // unit defaults to 'unit' when prep has no yield unit
    assert.ok(made.unit, 'unit should be set');
    assert.equal(made.productionRecipe.batchYield, 1);
    assert.equal(made.productionRecipe.components.length, 1);
    assert.equal(made.productionRecipe.components[0].quantity, 0.2);
    assert.equal(made.productionRecipe.components[0].ingredientId.toString(), rawIng._id.toString());
    assert.equal(made.costPerUnit, 15, 'costPerUnit should equal calculatedCost');
  });

  it('(e-opt) default runMigration (no foldPreparations) backfills kind but creates NO Made items from Preparations', async () => {
    const { default: Ingredient } = await import('./Ingredient.js');
    const { default: Preparation } = await import('./Preparation.js');
    const { runMigration } = await import('../scripts/migrate-inventory-items.js');

    const rid = await makeRestaurant();
    const rawIng = await Ingredient.create({ restaurantId: rid, name: 'Oats', unit: 'kg' });
    await Preparation.create({
      restaurantId: rid,
      name: 'Oat Porridge',
      ingredients: [{ ingredientId: rawIng._id, quantity: 0.1 }],
      yield: 1,
      calculatedCost: 5,
    });

    const beforeCount = await Ingredient.countDocuments({ restaurantId: rid, kind: 'made' });

    // Default call — no opts, no foldPreparations
    const map = await runMigration(mongoose.connection.db);

    const afterCount = await Ingredient.countDocuments({ restaurantId: rid, kind: 'made' });

    assert.equal(Object.keys(map).length, 0, 'returned map should be empty');
    assert.equal(afterCount, beforeCount, 'no Made ingredients should be created');

    // kind backfill still ran (rawIng was created without kind, so it should now have kind:'bought')
    const ing = await Ingredient.findById(rawIng._id).lean();
    assert.equal(ing.kind, 'bought', 'kind backfill should still run');
  });

  it('(e) migration is idempotent — second run creates nothing new', async () => {
    const { default: Ingredient } = await import('./Ingredient.js');
    const { default: Preparation } = await import('./Preparation.js');
    const { runMigration } = await import('../scripts/migrate-inventory-items.js');

    const rid = await makeRestaurant();
    const rawIng = await Ingredient.create({ restaurantId: rid, name: 'Milk', unit: 'L' });
    const prep = await Preparation.create({
      restaurantId: rid,
      name: 'Steamed Milk',
      ingredients: [{ ingredientId: rawIng._id, quantity: 0.3 }],
      yield: 1,
      calculatedCost: 8,
    });

    const map1 = await runMigration(mongoose.connection.db, { foldPreparations: true });
    const count1 = await Ingredient.countDocuments({ restaurantId: rid, kind: 'made' });

    const map2 = await runMigration(mongoose.connection.db, { foldPreparations: true });
    const count2 = await Ingredient.countDocuments({ restaurantId: rid, kind: 'made' });

    assert.equal(count1, count2, 'second migration must not create new made ingredients');
    assert.equal(
      map1[prep._id.toString()].toString(),
      map2[prep._id.toString()].toString(),
      'both runs must resolve to the same ingredient id',
    );
  });
});
