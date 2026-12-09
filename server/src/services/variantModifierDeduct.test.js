// Size-specific stock deduction end to end (#11, Crunchiz).
//
// The acceptance criterion from the sheet: "the Large-Mango flavour packet stock
// is reduced by 1, not the Small-Mango stock." A wrong deduction here is
// invisible — the right flavour is served — and only surfaces weeks later as a
// stock-take discrepancy, so it is worth pinning against the real DB path.

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Ingredient, MenuItem, deductRecipeStock, rid;
let smallMango, largeMango, cup;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Ingredient = (await import('../models/Ingredient.js')).default;
  MenuItem = (await import('../models/MenuItem.js')).default;
  ({ deductRecipeStock } = await import('./inventory.service.js'));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([Ingredient.deleteMany({}), MenuItem.deleteMany({})]);
  rid = new mongoose.Types.ObjectId();

  const mk = (name) => Ingredient.create({
    restaurantId: rid, name, unit: 'piece', currentStock: 100, minimumStock: 5,
  });
  [smallMango, largeMango] = await Promise.all([mk('Small Mango packet'), mk('Large Mango packet')]);

  cup = await MenuItem.create({
    restaurantId: rid,
    category: 'Cups',
    name: 'Crunchiz Cup',
    price: 100,
    priceVariants: [
      { key: 'small', label: 'Small', price: 100 },
      { key: 'large', label: 'Large', price: 180 },
    ],
    modifierGroups: [{
      id: 'g-flavour',
      name: 'Flavour',
      required: true,
      min: 1,
      max: 1,
      options: [
        {
          id: 'mango',
          label: 'Mango',
          variantKeys: ['small', 'large'],
          variantLinks: [
            { variantKey: 'small', ingredientId: smallMango._id, quantity: 1, unit: 'piece' },
            { variantKey: 'large', ingredientId: largeMango._id, quantity: 1, unit: 'piece' },
          ],
        },
      ],
    }],
  });
});

const stockOf = async (id) => (await Ingredient.findById(id).lean()).currentStock;

/** One line: a cup of the given size with Mango selected. */
const line = (variantKey, quantity = 1) => ([{
  menuItemId: cup._id,
  name: 'Crunchiz Cup',
  quantity,
  variantKey,
  selectedModifiers: [{ modifierGroupId: 'g-flavour', optionId: 'mango', label: 'Mango', priceAdjust: 0 }],
}]);

describe('size-specific flavour deduction', () => {
  test('a LARGE cup empties a Large packet and leaves Small untouched', async () => {
    await deductRecipeStock(line('large'), rid);
    assert.equal(await stockOf(largeMango._id), 99);
    assert.equal(await stockOf(smallMango._id), 100);
  });

  test('a SMALL cup empties a Small packet and leaves Large untouched', async () => {
    await deductRecipeStock(line('small'), rid);
    assert.equal(await stockOf(smallMango._id), 99);
    assert.equal(await stockOf(largeMango._id), 100);
  });

  test('scales with the line quantity', async () => {
    await deductRecipeStock(line('large', 3), rid);
    assert.equal(await stockOf(largeMango._id), 97);
    assert.equal(await stockOf(smallMango._id), 100);
  });

  test('an UNMAPPED size deducts nothing rather than guessing a packet', async () => {
    await MenuItem.updateOne(
      { _id: cup._id },
      { $push: { priceVariants: { key: 'medium', label: 'Medium', price: 140 } } }
    );
    await deductRecipeStock(line('medium'), rid);
    assert.equal(await stockOf(smallMango._id), 100);
    assert.equal(await stockOf(largeMango._id), 100);
  });

  test('an ordinary add-on with a plain link is unaffected by all of this', async () => {
    // Regression guard: the overwhelming majority of add-ons have no per-size
    // links and must keep deducting exactly as before.
    const cheese = await Ingredient.create({
      restaurantId: rid, name: 'Cheese', unit: 'g', currentStock: 1000, minimumStock: 100,
    });
    const pizza = await MenuItem.create({
      restaurantId: rid, category: 'Pizza', name: 'Margherita', price: 200,
      modifierGroups: [{
        id: 'g-extra', name: 'Extras', min: 0, max: 2,
        options: [{
          id: 'x-cheese', label: 'Extra Cheese', priceAdjust: 30,
          ingredientLink: { ingredientId: cheese._id, quantity: 30, unit: 'g' },
        }],
      }],
    });
    await deductRecipeStock([{
      menuItemId: pizza._id, name: 'Margherita', quantity: 2,
      selectedModifiers: [{ modifierGroupId: 'g-extra', optionId: 'x-cheese', label: 'Extra Cheese', priceAdjust: 30 }],
    }], rid);
    assert.equal(await stockOf(cheese._id), 940);
  });

  test('writes a StockLog row for the size that was actually served', async () => {
    const StockLog = (await import('../models/StockLog.js')).default;
    await deductRecipeStock(line('large'), rid);
    const logs = await StockLog.find({ restaurantId: rid }).lean();
    const ids = logs.map((l) => String(l.ingredientId));
    assert.ok(ids.includes(String(largeMango._id)), 'Large packet logged');
    assert.ok(!ids.includes(String(smallMango._id)), 'Small packet NOT logged');
  });
});
