/**
 * TDD test for Task 4: variant + unit-aware stock deduction.
 *
 * Seeds a real MongoMemoryServer with:
 *   - Momo ingredient (unit='piece', stock=100) + recipe with variantQuantities [{4pc→4},{6pc→6}]
 *   - Cheese ingredient (unit='kg', stock=5) + recipe with g-unit line (quantity=22, unit='g')
 *   - Salt ingredient (no meaningful unit on recipe line) for back-compat (no variantQuantities)
 *
 * Asserts:
 *   1. 4pc order deducts 4 pieces (not the base 6)
 *   2. 6pc order deducts 6 pieces
 *   3. g-unit line on kg ingredient deducts 0.022 kg
 *   4. No-unit/no-variantQuantities line deducts raw quantity (back-compat)
 *
 * Run: cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/services/recipeDeduction.test.js
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import Restaurant from '../models/Restaurant.js';
import Ingredient from '../models/Ingredient.js';
import MenuItem from '../models/MenuItem.js';
import Recipe from '../models/Recipe.js';

import { deductRecipeStock } from './inventory.service.js';

let mongoServer;
let restaurantId;
let momoIngId;
let cheeseIngId;
let noUnitLineIngId;
let momoMenuItemId;
let kgMenuItemId;
let noUnitLineMenuItemId;

describe('deductRecipeStock — variant + unit conversion', () => {
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    const restaurant = await Restaurant.create({
      name: 'Dimsum Palace',
      slug: 'dimsum-palace-' + Date.now(),
      owner: {
        name: 'Owner',
        email: 'owner-' + Date.now() + '@test.com',
        phone: '9999999999',
        passwordHash: 'hash',
      },
      flags: { unifiedInventory: true },
    });
    restaurantId = restaurant._id;

    // Ingredient 1: Momo (piece unit, stock 100)
    const momoIng = await Ingredient.create({
      restaurantId, name: 'Momo', unit: 'piece', currentStock: 100,
    });
    momoIngId = momoIng._id;

    // Ingredient 2: Cheese (kg unit, stock 5)
    const cheeseIng = await Ingredient.create({
      restaurantId, name: 'Cheese', unit: 'kg', currentStock: 5,
    });
    cheeseIngId = cheeseIng._id;

    // Ingredient 3: Back-compat ingredient (stock 50; the recipe line will have no unit)
    const noUnitLineIng = await Ingredient.create({
      restaurantId, name: 'Salt', unit: 'g', currentStock: 50,
    });
    noUnitLineIngId = noUnitLineIng._id;

    // MenuItem 1: Dimsum (Momo)
    const momoItem = await MenuItem.create({
      restaurantId, name: 'Dimsum', price: 120, category: 'Appetizer',
    });
    momoMenuItemId = momoItem._id;

    // MenuItem 2: Pizza (Cheese)
    const kgItem = await MenuItem.create({
      restaurantId, name: 'Pizza', price: 200, category: 'Main',
    });
    kgMenuItemId = kgItem._id;

    // MenuItem 3: Salted Croissant (back-compat)
    const noUnitLineItem = await MenuItem.create({
      restaurantId, name: 'Salted Croissant', price: 80, category: 'Bakery',
    });
    noUnitLineMenuItemId = noUnitLineItem._id;

    // Recipe 1: Dimsum — variantQuantities for 4pc and 6pc
    await Recipe.create({
      restaurantId,
      menuItemId: momoMenuItemId,
      yield: 1,
      ingredients: [{
        ingredientId: momoIngId,
        quantity: 6,         // base quantity (used when no variant matches)
        unit: 'piece',
        variantQuantities: [
          { variantKey: '4pc', quantity: 4 },
          { variantKey: '6pc', quantity: 6 },
        ],
      }],
    });

    // Recipe 2: Pizza — g-unit line on kg ingredient
    await Recipe.create({
      restaurantId,
      menuItemId: kgMenuItemId,
      yield: 1,
      ingredients: [{
        ingredientId: cheeseIngId,
        quantity: 22,
        unit: 'g',
      }],
    });

    // Recipe 3: Salted Croissant — no unit, no variantQuantities (pure back-compat)
    await Recipe.create({
      restaurantId,
      menuItemId: noUnitLineMenuItemId,
      yield: 1,
      ingredients: [{
        ingredientId: noUnitLineIngId,
        quantity: 10,
        // intentionally no unit, no variantQuantities
      }],
    });
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  it('4pc variant: deducts 4 pieces (not the base 6)', async () => {
    // Start: Momo stock = 100
    await deductRecipeStock(
      [{ menuItemId: momoMenuItemId, quantity: 1, variantKey: '4pc' }],
      restaurantId,
      {},
    );
    const ing = await Ingredient.findById(momoIngId);
    assert.equal(ing.currentStock, 96, 'should deduct 4 pieces, leaving 96');
  });

  it('6pc variant: deducts 6 pieces', async () => {
    // Stock is now 96 from previous test
    await deductRecipeStock(
      [{ menuItemId: momoMenuItemId, quantity: 1, variantKey: '6pc' }],
      restaurantId,
      {},
    );
    const ing = await Ingredient.findById(momoIngId);
    assert.equal(ing.currentStock, 90, 'should deduct 6 more, leaving 90');
  });

  it('g-unit line on kg ingredient: deducts 0.022 kg (22g converted)', async () => {
    // Start: Cheese stock = 5 kg
    await deductRecipeStock(
      [{ menuItemId: kgMenuItemId, quantity: 1 }],
      restaurantId,
      {},
    );
    const ing = await Ingredient.findById(cheeseIngId);
    // 5 - 0.022 = 4.978
    assert.ok(
      Math.abs(ing.currentStock - 4.978) < 1e-9,
      `expected 4.978 kg, got ${ing.currentStock}`,
    );
  });

  it('back-compat: no-unit/no-variantQuantities line deducts raw quantity', async () => {
    // Start: Salt stock = 50; recipe line quantity = 10, no unit
    await deductRecipeStock(
      [{ menuItemId: noUnitLineMenuItemId, quantity: 2, variantKey: 'large' }],
      restaurantId,
      {},
    );
    const ing = await Ingredient.findById(noUnitLineIngId);
    // 2 × 10 = 20 deducted; 50 - 20 = 30 (variantKey 'large' has no match → falls back to raw)
    assert.equal(ing.currentStock, 30, 'should deduct 2 × 10 = 20 raw units, leaving 30');
  });
});
