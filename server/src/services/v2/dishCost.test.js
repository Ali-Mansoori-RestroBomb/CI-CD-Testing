import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, Recipe, dishCosts;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'dishCostTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  Recipe = (await import('../../models/v2/Recipe.js')).default;
  ({ dishCosts } = await import('./dishCost.js'));
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Ingredient.deleteMany({});
  await Recipe.deleteMany({});
});

const RID = new mongoose.Types.ObjectId();

describe('dishCosts', () => {
  it('(a) sums ingredient usable cost by base quantity — 200g onion at 85% yield + 1 bun', async () => {
    const onion = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg', cost: 34, yieldPercent: 85 });
    const bun = await Ingredient.create({ restaurantId: RID, name: 'Bun', unit: 'piece', cost: 8 });
    const MENU = new mongoose.Types.ObjectId();
    await Recipe.create({
      restaurantId: RID,
      scope: 'item',
      match: String(MENU),
      lines: [
        { ingredientId: onion._id, qty: 200, unit: 'g' },
        { ingredientId: bun._id, qty: 1, unit: 'piece' },
      ],
    });
    const costs = await dishCosts(RID);
    assert.equal(costs.get(String(MENU)).cost, 16);
  });

  it('(b) a line scoped to delivery does not count toward the dish cost', async () => {
    const onion = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg', cost: 34, yieldPercent: 85 });
    const box = await Ingredient.create({ restaurantId: RID, name: 'Box', unit: 'piece', cost: 5 });
    const MENU = new mongoose.Types.ObjectId();
    await Recipe.create({
      restaurantId: RID,
      scope: 'item',
      match: String(MENU),
      lines: [
        { ingredientId: onion._id, qty: 200, unit: 'g' },
        { ingredientId: box._id, qty: 1, unit: 'piece', when: { orderType: 'delivery' } },
      ],
    });
    const costs = await dishCosts(RID);
    assert.equal(costs.get(String(MENU)).cost, 8);
  });

  it('(c) sized lines compute per-variant cost; a full-only line stays out of cost and half', async () => {
    const paneer = await Ingredient.create({ restaurantId: RID, name: 'Paneer', unit: 'kg', cost: 400 });
    const MENU_A = new mongoose.Types.ObjectId();
    await Recipe.create({
      restaurantId: RID,
      scope: 'item',
      match: String(MENU_A),
      lines: [
        {
          ingredientId: paneer._id,
          qty: 100,
          unit: 'g',
          variants: [{ key: 'half', label: 'Half', qty: 50 }, { key: 'full', label: 'Full', qty: 100 }],
        },
      ],
    });
    const costsA = await dishCosts(RID);
    const a = costsA.get(String(MENU_A));
    assert.equal(a.cost, 40);
    assert.equal(a.byVariant.half, 20);
    assert.equal(a.byVariant.full, 40);

    const garnish = await Ingredient.create({ restaurantId: RID, name: 'Garnish', unit: 'kg', cost: 100 });
    const MENU_B = new mongoose.Types.ObjectId();
    await Recipe.create({
      restaurantId: RID,
      scope: 'item',
      match: String(MENU_B),
      lines: [
        {
          ingredientId: paneer._id,
          qty: 100,
          unit: 'g',
          variants: [{ key: 'half', label: 'Half', qty: 50 }, { key: 'full', label: 'Full', qty: 100 }],
        },
        { ingredientId: garnish._id, qty: 50, unit: 'g', when: { variantKey: 'full' } },
      ],
    });
    const costsB = await dishCosts(RID);
    const b = costsB.get(String(MENU_B));
    // The full-only garnish line (0.05kg × 100/kg = 5) shows up in byVariant.full only.
    assert.equal(b.cost, 40);
    assert.equal(b.byVariant.half, 20);
    assert.equal(b.byVariant.full, 45);
  });

  it('(d) a dish using a mix is costed from the mix\'s production recipe', async () => {
    const flour = await Ingredient.create({ restaurantId: RID, name: 'Flour', unit: 'kg', cost: 40 });
    const oil = await Ingredient.create({ restaurantId: RID, name: 'Oil', unit: 'litre', cost: 150 });
    const batter = await Ingredient.create({ restaurantId: RID, name: 'Batter', unit: 'kg', kind: 'made', cost: 0 });
    await Recipe.create({
      restaurantId: RID,
      scope: 'production',
      match: String(batter._id),
      yield: 2,
      lines: [{ ingredientId: flour._id, qty: 1, unit: 'kg' }, { ingredientId: oil._id, qty: 200, unit: 'ml' }],
    });
    const MENU = new mongoose.Types.ObjectId();
    await Recipe.create({
      restaurantId: RID,
      scope: 'item',
      match: String(MENU),
      lines: [{ ingredientId: batter._id, qty: 100, unit: 'g' }],
    });
    const costs = await dishCosts(RID);
    // batter usable cost = (1×40 + 0.2×150) ÷ 2 = 35/kg; 100g of it = 3.5.
    assert.equal(costs.get(String(MENU)).cost, 3.5);
  });

  it('(e) missing names ingredients costed at zero; a dish with no item recipe is absent', async () => {
    const ghost = await Ingredient.create({ restaurantId: RID, name: 'Ghost Spice', unit: 'kg', cost: 0 });
    const MENU = new mongoose.Types.ObjectId();
    const NO_RECIPE_MENU = new mongoose.Types.ObjectId();
    await Recipe.create({
      restaurantId: RID,
      scope: 'item',
      match: String(MENU),
      lines: [{ ingredientId: ghost._id, qty: 10, unit: 'g' }],
    });
    const costs = await dishCosts(RID);
    const entry = costs.get(String(MENU));
    assert.equal(entry.cost, 0);
    assert.deepEqual(entry.missing, ['Ghost Spice']);
    assert.equal(costs.has(String(NO_RECIPE_MENU)), false);
  });

  it('(f) menuItemIds limits which dishes are returned', async () => {
    const onion = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg', cost: 34, yieldPercent: 85 });
    const MENU_1 = new mongoose.Types.ObjectId();
    const MENU_2 = new mongoose.Types.ObjectId();
    await Recipe.create({ restaurantId: RID, scope: 'item', match: String(MENU_1), lines: [{ ingredientId: onion._id, qty: 100, unit: 'g' }] });
    await Recipe.create({ restaurantId: RID, scope: 'item', match: String(MENU_2), lines: [{ ingredientId: onion._id, qty: 100, unit: 'g' }] });
    const costs = await dishCosts(RID, { menuItemIds: [String(MENU_1)] });
    assert.equal(costs.size, 1);
    assert.equal(costs.has(String(MENU_1)), true);
    assert.equal(costs.has(String(MENU_2)), false);
  });
});
