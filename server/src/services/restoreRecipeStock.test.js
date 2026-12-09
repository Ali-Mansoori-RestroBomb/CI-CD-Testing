/**
 * TDD test for restoreRecipeStock (Task B2).
 *
 * Seeds a real MongoMemoryServer instance with:
 *   - Restaurant (with flags.unifiedInventory = true so recomputeAvailability writes)
 *   - Ingredient (currentStock 1000g)
 *   - MenuItem
 *   - Recipe linking MenuItem → 50g of the ingredient per 1 unit yield
 *
 * Then:
 *   1. deductRecipeStock for qty 2 → expects stock 900g
 *   2. restoreRecipeStock for the same items → expects stock 1000g
 *   3. Asserts a StockLog row with type='adjustment', referenceType='order_cancel', quantity > 0
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// Models
import Restaurant from '../models/Restaurant.js';
import Ingredient from '../models/Ingredient.js';
import MenuItem from '../models/MenuItem.js';
import Recipe from '../models/Recipe.js';
import StockLog from '../models/StockLog.js';

// Services under test
import { deductRecipeStock, restoreRecipeStock } from './inventory.service.js';

let mongoServer;
let restaurantId;
let ingredientId;
let menuItemId;

describe('restoreRecipeStock', () => {
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    // Seed Restaurant (flags.unifiedInventory = true so the mutator actually persists flips)
    const restaurant = await Restaurant.create({
      name: 'Test Cafe',
      slug: 'test-cafe-' + Date.now(),
      owner: {
        name: 'Owner',
        email: 'owner-' + Date.now() + '@test.com',
        phone: '9999999999',
        passwordHash: 'hash',
      },
      flags: { unifiedInventory: true },
    });
    restaurantId = restaurant._id;

    // Seed Ingredient with currentStock 1000g
    const ingredient = await Ingredient.create({
      restaurantId,
      name: 'Flour',
      unit: 'g',
      currentStock: 1000,
    });
    ingredientId = ingredient._id;

    // Seed MenuItem
    const menuItem = await MenuItem.create({
      restaurantId,
      name: 'Croissant',
      price: 50,
      category: 'Bakery',
      availabilityMode: 'auto',
      isAvailable: true,
    });
    menuItemId = menuItem._id;

    // Seed Recipe: 1 Croissant uses 50g of Flour (yield=1)
    await Recipe.create({
      restaurantId,
      menuItemId,
      yield: 1,
      ingredients: [{ ingredientId, quantity: 50 }],
    });
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  it('deductRecipeStock reduces stock then restoreRecipeStock returns it to original', async () => {
    const orderId = new mongoose.Types.ObjectId();
    const orderItems = [{ menuItemId, quantity: 2 }];

    // Step 1: deduct — 2 × 50g = 100g consumed; stock 1000 → 900
    await deductRecipeStock(orderItems, restaurantId, { orderId, performedBy: undefined });

    const afterDeduct = await Ingredient.findById(ingredientId);
    assert.equal(afterDeduct.currentStock, 900, 'stock should be 900 after deducting 2 × 50g');

    // Step 2: restore — reverses the deduction; stock 900 → 1000
    const cancelOrderId = new mongoose.Types.ObjectId();
    await restoreRecipeStock(orderItems, restaurantId, { orderId: cancelOrderId, performedBy: undefined });

    const afterRestore = await Ingredient.findById(ingredientId);
    assert.equal(afterRestore.currentStock, 1000, 'stock should be 1000 after restoring 2 × 50g');

    // Step 3: StockLog with referenceType='order_cancel' and positive quantity must exist
    const log = await StockLog.findOne({ ingredientId, referenceType: 'order_cancel' });
    assert.ok(log, 'StockLog with referenceType order_cancel must exist');
    assert.ok(log.quantity > 0, 'StockLog quantity must be positive (stock returned)');
    assert.equal(log.type, 'adjustment', 'StockLog type must be adjustment');
  });
});
