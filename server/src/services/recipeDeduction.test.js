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

import { deductRecipeStock, restoreRecipeStock } from './inventory.service.js';

let mongoServer;
let restaurantId;
let momoIngId;
let cheeseIngId;
let noUnitLineIngId;
let momoMenuItemId;
let kgMenuItemId;
let noUnitLineMenuItemId;

// Task 5: stockLink direct-deduct fixtures
let cokeIngId;
let cokeMenuItemId;
let sodaIngId;
let sodaMenuItemId;
let noLinkMenuItemId;
let dummyIngId; // sanity-check ingredient for "no deduction" test

// I1 double-deduction guard fixtures
let dualIngId;
let dualMenuItemId;

// Task 1: piece auto-parse stockLink fixtures (no variantQuantities — relies on label parsing)
let autoParseIngId;
let autoParseMenuItemId;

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

    // ── Task 5: stockLink fixtures ─────────────────────────────────────────
    // Ingredient: Coke Can (piece, stock 50)
    const cokeIng = await Ingredient.create({
      restaurantId, name: 'Coke Can', unit: 'piece', currentStock: 50,
    });
    cokeIngId = cokeIng._id;

    // MenuItem: Coke 330ml — stockLink pointing at cokeIng, no recipe
    const cokeItem = await MenuItem.create({
      restaurantId, name: 'Coke 330ml', price: 60, category: 'Beverages',
      stockLink: { ingredientId: cokeIngId, quantityPerSale: 1 },
    });
    cokeMenuItemId = cokeItem._id;

    // Ingredient: Soda Water (litre, stock 10)
    const sodaIng = await Ingredient.create({
      restaurantId, name: 'Soda Water', unit: 'litre', currentStock: 10,
    });
    sodaIngId = sodaIng._id;

    // MenuItem: Soda — stockLink with variantQuantities (500ml vs 1L)
    const sodaItem = await MenuItem.create({
      restaurantId, name: 'Soda', price: 40, category: 'Beverages',
      stockLink: {
        ingredientId: sodaIngId,
        quantityPerSale: 500,
        unit: 'ml',
        variantQuantities: [
          { variantKey: '500ml', quantity: 500 },
          { variantKey: '1L', quantity: 1000 },
        ],
      },
    });
    sodaMenuItemId = sodaItem._id;

    // MenuItem: Plain Toast — no recipe and no stockLink (back-compat "no deduction" test)
    const noLinkItem = await MenuItem.create({
      restaurantId, name: 'Plain Toast', price: 30, category: 'Bakery',
    });
    noLinkMenuItemId = noLinkItem._id;

    // Dummy ingredient: solely used to prove the no-link item deducts nothing
    const dummyIng = await Ingredient.create({
      restaurantId, name: 'Dummy Pantry Item', unit: 'piece', currentStock: 100,
    });
    dummyIngId = dummyIng._id;

    // ── I1 double-deduction guard fixtures ────────────────────────────────────
    // Ingredient that appears in BOTH a recipe AND a stockLink for the same MenuItem.
    const dualIng = await Ingredient.create({
      restaurantId, name: 'Dual Ingredient', unit: 'piece', currentStock: 100,
    });
    dualIngId = dualIng._id;

    // MenuItem: has a recipe (deducts 3 pieces) AND a stockLink (would deduct 3 more).
    const dualItem = await MenuItem.create({
      restaurantId, name: 'Dual Item', price: 50, category: 'Test',
      stockLink: { ingredientId: dualIngId, quantityPerSale: 3 },
    });
    dualMenuItemId = dualItem._id;

    // Recipe for the same MenuItem, deducting 3 pieces.
    await Recipe.create({
      restaurantId,
      menuItemId: dualMenuItemId,
      yield: 1,
      ingredients: [{
        ingredientId: dualIngId,
        quantity: 3,
        unit: 'piece',
      }],
    });

    // ── Task 1: piece auto-parse stockLink fixtures ────────────────────────────
    // Ingredient: DimPack (piece unit, stock 100). No variantQuantities on the stockLink —
    // piece count must be inferred from the variantLabel via PIECE_LABEL auto-parse.
    const autoParseIng = await Ingredient.create({
      restaurantId, name: 'DimPack', unit: 'piece', currentStock: 100,
    });
    autoParseIngId = autoParseIng._id;

    const autoParseItem = await MenuItem.create({
      restaurantId, name: 'DimPack Bao', price: 90, category: 'Beverages',
      stockLink: { ingredientId: autoParseIngId, quantityPerSale: 1 },
    });
    autoParseMenuItemId = autoParseItem._id;
    // No Recipe for this item; stockLink deduction path applies.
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

  // ── Task 5: stockLink direct-deduct tests ────────────────────────────────

  it('stockLink (no recipe): deducts ingredient directly, quantity:3 → stock 47', async () => {
    // cokeIng starts at 50; quantityPerSale=1, order qty=3 → deduct 3
    await deductRecipeStock(
      [{ menuItemId: cokeMenuItemId, quantity: 3 }],
      restaurantId,
      {},
    );
    const ing = await Ingredient.findById(cokeIngId);
    assert.equal(ing.currentStock, 47, 'should deduct 3 × 1 can, leaving 47');
  });

  it('stockLink with variantQuantities (500ml): deducts resolved+converted qty', async () => {
    // sodaIng starts at 10L; order 2 × 500ml = 1L → stock 9L
    await deductRecipeStock(
      [{ menuItemId: sodaMenuItemId, quantity: 2, variantKey: '500ml' }],
      restaurantId,
      {},
    );
    const ing = await Ingredient.findById(sodaIngId);
    // 2 × 500ml → 2 × 0.5L = 1L; 10 - 1 = 9
    assert.ok(Math.abs(ing.currentStock - 9) < 1e-9, `expected 9L, got ${ing.currentStock}`);
  });

  it('stockLink with variantQuantities (1L): deducts 1L per unit', async () => {
    // sodaIng is now 9L; order 1 × 1L → stock 8L
    await deductRecipeStock(
      [{ menuItemId: sodaMenuItemId, quantity: 1, variantKey: '1L' }],
      restaurantId,
      {},
    );
    const ing = await Ingredient.findById(sodaIngId);
    // 1 × 1000ml → 1L; 9 - 1 = 8
    assert.ok(Math.abs(ing.currentStock - 8) < 1e-9, `expected 8L, got ${ing.currentStock}`);
  });

  it('no recipe AND no stockLink: no deduction on any ingredient', async () => {
    // dummyIng has stock=100 and is not linked to noLinkMenuItemId by recipe or stockLink
    await deductRecipeStock(
      [{ menuItemId: noLinkMenuItemId, quantity: 5 }],
      restaurantId,
      {},
    );
    const dummy = await Ingredient.findById(dummyIngId);
    assert.equal(dummy.currentStock, 100, 'no-link item must not deduct stock');
    // Also verify cokeIng is still 47 (unchanged by this call)
    const coke = await Ingredient.findById(cokeIngId);
    assert.equal(coke.currentStock, 47, 'unrelated coke stock must remain 47');
  });

  it('stockLink restore: restoreRecipeStock returns ingredient stock to pre-deduction value', async () => {
    // cokeIng is currently at 47 (50 - 3 from the deduct test above).
    // Restoring 3 units should bring it back to 50.
    await restoreRecipeStock(
      [{ menuItemId: cokeMenuItemId, quantity: 3 }],
      restaurantId,
      {},
    );
    const ing = await Ingredient.findById(cokeIngId);
    assert.equal(ing.currentStock, 50, 'restore 3 × 1 can should return stock from 47 → 50');
  });

  // ── I1: double-deduction guard tests ────────────────────────────────────────

  it('I1 guard: item with recipe AND stockLink deducts ingredient ONCE (via recipe only)', async () => {
    // dualIng starts at 100; recipe deducts 3 pieces per sale.
    // Without the guard, the stockLink would deduct another 3, giving -6 total.
    // With the guard, stockLink is skipped because recipeMap has this item → deduct 3 only.
    await deductRecipeStock(
      [{ menuItemId: dualMenuItemId, quantity: 1 }],
      restaurantId,
      {},
    );
    const ing = await Ingredient.findById(dualIngId);
    assert.equal(ing.currentStock, 97, 'recipe deducts 3; stockLink skipped → 100 - 3 = 97');
  });

  it('I1 guard restore: restoreRecipeStock restores ONCE when recipe+stockLink coexist', async () => {
    // dualIng is now at 97. Restore 1 sale → should add back 3 (recipe amount), not 6.
    await restoreRecipeStock(
      [{ menuItemId: dualMenuItemId, quantity: 1 }],
      restaurantId,
      {},
    );
    const ing = await Ingredient.findById(dualIngId);
    assert.equal(ing.currentStock, 100, 'restore adds back 3 once (not 6) → 97 + 3 = 100');
  });

  // ── Task 1: piece auto-parse (resolveStockLinkPieces) integration tests ─────

  it('piece auto-parse: "4pc" label deducts 4 pieces per unit sold (×qty)', async () => {
    // autoParseIng starts at 100; order qty=2 × "4pc" → 2 × 4 = 8 deducted
    await deductRecipeStock(
      [{ menuItemId: autoParseMenuItemId, quantity: 2, variantLabel: '4pc' }],
      restaurantId,
      {},
    );
    const ing = await Ingredient.findById(autoParseIngId);
    assert.equal(ing.currentStock, 92, '2 × 4pc = 8 deducted → 100 - 8 = 92');
  });

  it('piece auto-parse: "6pc" label deducts 6 pieces', async () => {
    // autoParseIng is now 92; order 1 × "6pc" → 6 deducted
    await deductRecipeStock(
      [{ menuItemId: autoParseMenuItemId, quantity: 1, variantLabel: '6pc' }],
      restaurantId,
      {},
    );
    const ing = await Ingredient.findById(autoParseIngId);
    assert.equal(ing.currentStock, 86, '6 deducted → 92 - 6 = 86');
  });

  it('piece auto-parse: no variant → quantityPerSale (1)', async () => {
    // autoParseIng is now 86; order 1 with no variant → quantityPerSale=1
    await deductRecipeStock(
      [{ menuItemId: autoParseMenuItemId, quantity: 1 }],
      restaurantId,
      {},
    );
    const ing = await Ingredient.findById(autoParseIngId);
    assert.equal(ing.currentStock, 85, 'quantityPerSale=1 deducted → 86 - 1 = 85');
  });

  it('piece auto-parse: "500ml" label falls back to quantityPerSale (NOT 500)', async () => {
    // autoParseIng is now 85; order 1 × "500ml" → must NOT auto-parse 500, only deduct quantityPerSale=1
    await deductRecipeStock(
      [{ menuItemId: autoParseMenuItemId, quantity: 1, variantLabel: '500ml' }],
      restaurantId,
      {},
    );
    const ing = await Ingredient.findById(autoParseIngId);
    assert.equal(ing.currentStock, 84, '500ml must not parse as 500 pieces → only 1 deducted: 85 - 1 = 84');
  });

  it('empty-recipe guard: item with an EMPTY recipe + stockLink still deducts via stockLink', async () => {
    // Regression: a recipe DOC with no ingredient lines must NOT suppress the stockLink.
    // (The old guard skipped the stockLink whenever any recipe doc existed, so a beverage
    //  with an empty recipe shell deducted nothing.)
    const bevIng = await Ingredient.create({
      restaurantId, name: 'Bottled Coke', unit: 'piece', currentStock: 50,
    });
    const bevItem = await MenuItem.create({
      restaurantId, name: 'Coke 300ml', price: 40, category: 'Beverages',
      stockLink: { ingredientId: bevIng._id, quantityPerSale: 1 },
    });
    await Recipe.create({ restaurantId, menuItemId: bevItem._id, yield: 1, ingredients: [] });

    await deductRecipeStock([{ menuItemId: bevItem._id, quantity: 2 }], restaurantId, {});
    const ing = await Ingredient.findById(bevIng._id);
    assert.equal(ing.currentStock, 48, 'stockLink deducts 2 despite the empty recipe → 50 - 2 = 48');
  });

  it('add-on ingredientLink deducts directly even when cheese is NOT in the recipe', async () => {
    const cheese = await Ingredient.create({ restaurantId, name: 'Mod Cheese', unit: 'kg', currentStock: 5 });
    const burger = await MenuItem.create({
      restaurantId, name: 'Plain Burger', price: 100, category: 'Main',
      modifierGroups: [{
        id: 'g1', name: 'Add-ons', options: [
          { id: 'o1', label: 'Extra Cheese', ingredientLink: { ingredientId: cheese._id, quantity: 30, unit: 'g' } },
          { id: 'o2', label: 'No Onion' }, // no link → deducts nothing
        ],
      }],
    });
    // No recipe for the burger; cheese is only on the add-on.
    await deductRecipeStock(
      [{ menuItemId: burger._id, quantity: 2, selectedModifiers: [{ modifierGroupId: 'g1', optionId: 'o1' }] }],
      restaurantId, {},
    );
    const after = await Ingredient.findById(cheese._id);
    assert.equal(Number(after.currentStock.toFixed(3)), 4.94, '30g × 2 = 60g = 0.06kg → 5 - 0.06 = 4.94');

    // restore puts it back
    await restoreRecipeStock(
      [{ menuItemId: burger._id, quantity: 2, selectedModifiers: [{ modifierGroupId: 'g1', optionId: 'o1' }] }],
      restaurantId, {},
    );
    const restored = await Ingredient.findById(cheese._id);
    assert.equal(Number(restored.currentStock.toFixed(3)), 5, 'restore adds back 0.06 → 5');
  });
});
