/**
 * Auto stock-link: suggester + link/unlink controller (in-memory Mongo).
 * Recipe-BOM items must be excluded from suggestions; suggestions match by name;
 * link sets MenuItem.stockLink; unlink clears it; cross-tenant items are ignored.
 *
 * Run: cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/__tests__/stockLink.test.js
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import Restaurant from '../../models/Restaurant.js';
import Ingredient from '../../models/Ingredient.js';
import MenuItem from '../../models/MenuItem.js';
import Recipe from '../../models/Recipe.js';
import {
  stockLinkSuggestions, saveStockLinks, removeStockLink,
  addonLinkSuggestions, saveAddonLinks, removeAddonLink,
} from '../inventory.controller.js';

let mongoServer;
let rid;
let wildId, watermelonId, pizzaId; // menu items
let wildIngId, watermelonIngId; // ingredients

function mockRes() {
  const res = { body: null, code: 200 };
  res.json = (d) => { res.body = d; return res; };
  res.status = (c) => { res.code = c; return res; };
  return res;
}
const reqFor = (extraParams = {}, body = {}) => ({
  params: { restaurantId: rid.toString(), ...extraParams },
  user: { restaurantId: rid.toString() },
  body,
});
const next = (e) => { if (e) throw e; };

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  const r = await Restaurant.create({
    name: 'Cafe', slug: 'cafe-' + Date.now(),
    owner: { name: 'O', email: 'o-' + Date.now() + '@t.com', phone: '9', passwordHash: 'h' },
  });
  rid = r._id;

  const wildIng = await Ingredient.create({ restaurantId: rid, name: 'Wild Mushroom Dim-sum', unit: 'piece', currentStock: 0 });
  wildIngId = wildIng._id;
  const watermelonIng = await Ingredient.create({ restaurantId: rid, name: 'Watermelon Drink', unit: 'piece', currentStock: 5 });
  watermelonIngId = watermelonIng._id;
  await Ingredient.create({ restaurantId: rid, name: 'Cheese', unit: 'kg', currentStock: 2 });

  const wild = await MenuItem.create({ restaurantId: rid, name: 'Wild Mushroom', price: 200, category: 'Dim-sum', priceVariants: [{ key: '4pc', label: '4pc', price: 200 }, { key: '6pc', label: '6pc', price: 270 }] });
  wildId = wild._id;
  const watermelon = await MenuItem.create({ restaurantId: rid, name: 'Watermelon Drink', price: 90, category: 'Beverages' });
  watermelonId = watermelon._id;
  const pizza = await MenuItem.create({ restaurantId: rid, name: 'Pizza', price: 300, category: 'Main' });
  pizzaId = pizza._id;
  // Pizza HAS a recipe with an ingredient line → must be excluded from suggestions.
  await Recipe.create({ restaurantId: rid, menuItemId: pizzaId, yield: 1, ingredients: [{ ingredientId: wildIngId, quantity: 1, unit: 'piece' }] });
});

after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

test('suggestions exclude recipe items and match by name', async () => {
  const res = mockRes();
  await stockLinkSuggestions(reqFor(), res, next);
  const rows = res.body.items;
  const names = rows.map((r) => r.name);
  assert.ok(names.includes('Wild Mushroom'), 'beverage/dimsum included');
  assert.ok(names.includes('Watermelon Drink'));
  assert.ok(!names.includes('Pizza'), 'recipe item excluded');
  const wildRow = rows.find((r) => r.name === 'Wild Mushroom');
  assert.equal(wildRow.suggestedIngredientId, wildIngId.toString());
  assert.equal(wildRow.suggestionConfidence, 'partial');
  assert.equal(wildRow.hasVariants, true);
  const wmRow = rows.find((r) => r.name === 'Watermelon Drink');
  assert.equal(wmRow.suggestionConfidence, 'exact');
});

test('saveStockLinks sets stockLink; cross-tenant ignored', async () => {
  const res = mockRes();
  await saveStockLinks(reqFor({}, { links: [
    { menuItemId: wildId.toString(), ingredientId: wildIngId.toString() },
    { menuItemId: watermelonId.toString(), ingredientId: watermelonIngId.toString(), quantityPerSale: 1 },
    { menuItemId: new mongoose.Types.ObjectId().toString(), ingredientId: wildIngId.toString() }, // not ours
  ] }), res, next);
  const wild = await MenuItem.findById(wildId).lean();
  assert.equal(String(wild.stockLink.ingredientId), wildIngId.toString());
  assert.equal(wild.stockLink.quantityPerSale, 1);
});

test('removeStockLink clears it', async () => {
  const res = mockRes();
  await removeStockLink(reqFor({ menuItemId: wildId.toString() }), res, next);
  const wild = await MenuItem.findById(wildId).lean();
  assert.ok(!wild.stockLink, 'stockLink unset');
});

// ── add-on (modifier option) links ────────────────────────────────────────────
let cheeseIngId, burgerAId, burgerBId;
test('addon: suggestions return distinct labels with name match', async () => {
  const cheese = await Ingredient.findOne({ restaurantId: rid, name: 'Cheese' }); // created in setup
  cheeseIngId = cheese._id;
  await Ingredient.create({ restaurantId: rid, name: 'Ketchup', unit: 'litre', currentStock: 2 });
  const mods = (extra) => ([{ id: 'g1', name: 'Add-ons', options: [
    { id: 'o1', label: 'Extra Cheese' }, ...extra,
  ] }]);
  const a = await MenuItem.create({ restaurantId: rid, name: 'Burger A', price: 100, category: 'Main', modifierGroups: mods([{ id: 'o2', label: 'Ketchup' }]) });
  const b = await MenuItem.create({ restaurantId: rid, name: 'Burger B', price: 110, category: 'Main', modifierGroups: mods([]) });
  burgerAId = a._id; burgerBId = b._id;

  const res = mockRes();
  await addonLinkSuggestions(reqFor(), res, next);
  const rows = res.body.items;
  const cheeseRow = rows.find((r) => r.label === 'Extra Cheese');
  assert.equal(cheeseRow.count, 2, 'Extra Cheese appears on 2 items');
  assert.equal(cheeseRow.suggestedIngredientId, cheeseIngId.toString());
  const ketchupRow = rows.find((r) => r.label === 'Ketchup');
  assert.equal(ketchupRow.suggestionConfidence, 'exact');
});

test('addon: saveAddonLinks sets ingredientLink on ALL options with that label', async () => {
  const res = mockRes();
  await saveAddonLinks(reqFor({}, { links: [{ optionLabel: 'Extra Cheese', ingredientId: cheeseIngId.toString(), quantity: 30, unit: 'g' }] }), res, next);
  const a = await MenuItem.findById(burgerAId).lean();
  const b = await MenuItem.findById(burgerBId).lean();
  const optA = a.modifierGroups[0].options.find((o) => o.label === 'Extra Cheese');
  const optB = b.modifierGroups[0].options.find((o) => o.label === 'Extra Cheese');
  assert.equal(String(optA.ingredientLink.ingredientId), cheeseIngId.toString());
  assert.equal(optA.ingredientLink.quantity, 30);
  assert.equal(optA.ingredientLink.unit, 'g');
  assert.ok(optB.ingredientLink, 'applied to every option with that label');
});

test('addon: removeAddonLink clears it on all matching options', async () => {
  const res = mockRes();
  await removeAddonLink(reqFor({ label: 'Extra Cheese' }), res, next);
  const a = await MenuItem.findById(burgerAId).lean();
  const optA = a.modifierGroups[0].options.find((o) => o.label === 'Extra Cheese');
  assert.ok(!optA.ingredientLink, 'ingredientLink unset');
});
