import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, MenuItem, Ingredient, Recipe, ctrl;
const RID = new mongoose.Types.ObjectId();

const res = () => {
  const r = { code: 200, body: null };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
};
const req = (params = {}, body = {}) => ({
  params: { restaurantId: String(RID), ...params },
  user: { restaurantId: String(RID), id: String(new mongoose.Types.ObjectId()) },
  body,
});

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'recipeControllerTest' });
  MenuItem = (await import('../../models/MenuItem.js')).default;
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  Recipe = (await import('../../models/v2/Recipe.js')).default;
  ctrl = await import('./recipe.controller.js');
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await MenuItem.deleteMany({}); await Ingredient.deleteMany({}); await Recipe.deleteMany({});
});

describe('listRecipes', () => {
  it('refuses another outlet before touching the database', async () => {
    const r = res();
    const bad = req();
    bad.user.restaurantId = String(new mongoose.Types.ObjectId());
    await assert.rejects(() => ctrl.listRecipes(bad, r, (e) => { throw e; }));
  });

  it('returns coverage alongside the rules, with a readable match name', async () => {
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Latte', price: 120 });
    await Recipe.create({
      restaurantId: RID, scope: 'item', match: String(dish._id),
      lines: [{ ingredientId: new mongoose.Types.ObjectId(), qty: 0.2, unit: 'litre' }],
    });
    const r = res();
    await ctrl.listRecipes(req(), r, (e) => { throw e; });
    assert.equal(r.body.coverage.covered, 1);
    assert.deepEqual(r.body.coverage.uncovered, []);
    assert.equal(r.body.rules.length, 1);
    assert.equal(r.body.rules[0].matchName, 'Latte');
    assert.equal(r.body.rules[0].lineCount, 1);
  });

  it('names the once-per-order scopes in words, not ids', async () => {
    await Recipe.create({ restaurantId: RID, scope: 'bill', match: '', lines: [] });
    await Recipe.create({ restaurantId: RID, scope: 'order_type', match: 'delivery', lines: [] });
    const r = res();
    await ctrl.listRecipes(req(), r, (e) => { throw e; });
    const names = Object.fromEntries(r.body.rules.map((x) => [x.scope, x.matchName]));
    assert.equal(names.bill, 'Every bill');
    assert.equal(names.order_type, 'Delivery');
  });

  it('excludes production rules — this editor has no tab that can save one back', async () => {
    // A production rule's match is an IngredientV2._id (the mix being made), not
    // a MenuItem — matchNames() has no branch for it, so if this ever leaked
    // through it would render a raw ObjectId where a name belongs.
    const mix = await Ingredient.create({ restaurantId: RID, name: 'House Chai Base', unit: 'litre', stock: 0 });
    const input = await Ingredient.create({ restaurantId: RID, name: 'Tea Leaves', unit: 'kg', stock: 0 });
    await Recipe.create({
      restaurantId: RID, scope: 'production', match: String(mix._id),
      lines: [{ ingredientId: input._id, qty: 0.05, unit: 'kg' }],
    });
    const r = res();
    await ctrl.listRecipes(req(), r, (e) => { throw e; });
    assert.equal(r.body.rules.some((x) => x.scope === 'production'), false);
  });
});

describe('getRecipe', () => {
  it('resolves each line to its ingredient name and unit', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Latte', price: 120 });
    await Recipe.create({
      restaurantId: RID, scope: 'item', match: String(dish._id),
      lines: [{ ingredientId: ing._id, qty: 0.2, unit: 'litre' }],
    });
    const r = res();
    await ctrl.getRecipe(req({ scope: 'item', match: String(dish._id) }), r, (e) => { throw e; });
    assert.equal(r.body.lines[0].name, 'Milk');
    assert.equal(r.body.lines[0].unit, 'litre');
    assert.equal(r.body.lines[0].qty, 0.2);
  });

  it('returns an empty shell for a dish that has no rule yet', async () => {
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'New', price: 10 });
    const r = res();
    await ctrl.getRecipe(req({ scope: 'item', match: String(dish._id) }), r, (e) => { throw e; });
    // Not a 404: the editor opens on a dish, and "no rule yet" is a normal state
    // it must be able to render and then save into.
    assert.equal(r.code, 200);
    assert.deepEqual(r.body.lines, []);
    assert.equal(r.body.exists, false);
  });

  it('tolerates a line saved before 4.5, whose `when` is absent rather than null', async () => {
    // .lean() does not populate schema defaults, and only insertOne reproduces
    // the pre-4.5 shape — create() would fill `when` in.
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Tea', unit: 'kg', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Chai', price: 30 });
    await mongoose.connection.collection('recipes_v2').insertOne({
      restaurantId: RID, scope: 'item', match: String(dish._id),
      lines: [{ ingredientId: ing._id, qty: 0.01, unit: 'kg' }],
      yield: 1, createdAt: new Date(), updatedAt: new Date(),
    });
    const r = res();
    await ctrl.getRecipe(req({ scope: 'item', match: String(dish._id) }), r, (e) => { throw e; });
    assert.deepEqual(r.body.lines[0].when, { orderType: null, variantKey: null });
  });
});
