import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, IngredientV2, RecipeV2, MenuItem, mod;
const RID = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'orderScopesTest' });
  IngredientV2 = (await import('../../models/v2/Ingredient.js')).default;
  RecipeV2 = (await import('../../models/v2/Recipe.js')).default;
  MenuItem = (await import('../../models/MenuItem.js')).default;
  mod = await import('./orderScopes.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([IngredientV2.deleteMany({}), RecipeV2.deleteMany({}), MenuItem.deleteMany({})]);
});

async function ing(name, unit = 'kg', stock = 100) {
  return IngredientV2.create({ restaurantId: RID, name, unit, stock });
}

describe('collectOrderDeltas', () => {
  it('(a) item scope, scaled by line quantity', async () => {
    const batter = await ing('Batter');
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains' });
    await RecipeV2.create({
      restaurantId: RID, scope: 'item', match: String(mi._id),
      lines: [{ ingredientId: batter._id, qty: 100, unit: 'g' }],
    });

    const { deltas } = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 3 }] },
      RID,
    );
    assert.equal(deltas.get(String(batter._id)), 0.3, '3 x 100g = 300g = 0.3kg');
  });

  it('(b) per-variant quantity is honoured', async () => {
    const batter = await ing('Batter');
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains' });
    await RecipeV2.create({
      restaurantId: RID, scope: 'item', match: String(mi._id),
      lines: [{
        ingredientId: batter._id, qty: 100, unit: 'g',
        variants: [{ key: 'half', label: 'Half', qty: 60 }],
      }],
    });

    const { deltas } = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 1, variantKey: 'half' }] },
      RID,
    );
    assert.equal(deltas.get(String(batter._id)), 0.06, 'the legacy round-add path lost this');
  });

  it('(c) option scope fires from selectedModifiers', async () => {
    const cheese = await ing('Cheese');
    const mi = await MenuItem.create({
      restaurantId: RID, name: 'Burger', price: 120, category: 'Mains',
      modifierGroups: [{
        id: 'g1', name: 'Add-ons',
        options: [{ id: 'o1', label: 'Extra cheese', price: 30 }],
      }],
    });
    await RecipeV2.create({
      restaurantId: RID, scope: 'option', match: 'Extra cheese',
      lines: [{ ingredientId: cheese._id, qty: 30, unit: 'g' }],
    });

    const { deltas } = await mod.collectOrderDeltas(
      {
        orderType: 'dine_in',
        items: [{
          menuItemId: mi._id, quantity: 2,
          selectedModifiers: [{ modifierGroupId: 'g1', optionId: 'o1', label: 'Extra cheese' }],
        }],
      },
      RID,
    );
    assert.equal(deltas.get(String(cheese._id)), 0.06, '2 x 30g');
  });

  it('(d) category scope fires once per matching line, keyed by category NAME', async () => {
    // MenuItem.category is a required String — there is no categoryId field and
    // no MenuCategory model in this codebase. Category rules key on that string.
    const leaf = await ing('Banana leaf', 'piece');
    const mi = await MenuItem.create({
      restaurantId: RID, name: 'Dosa', price: 90, category: 'S-Indian mains',
    });
    await RecipeV2.create({
      restaurantId: RID, scope: 'category', match: 'S-Indian mains',
      lines: [{ ingredientId: leaf._id, qty: 1, unit: 'piece' }],
    });

    const { deltas } = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 4 }] },
      RID,
    );
    assert.equal(deltas.get(String(leaf._id)), 4);
  });

  it('(e) bill scope fires exactly once per order, whatever the line count', async () => {
    const tissue = await ing('Tissue', 'piece');
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Tea', price: 20, category: 'Drinks' });
    await RecipeV2.create({
      restaurantId: RID, scope: 'bill', match: '',
      lines: [{ ingredientId: tissue._id, qty: 1, unit: 'piece' }],
    });

    const { deltas } = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 7 }, { menuItemId: mi._id, quantity: 3 }] },
      RID,
    );
    assert.equal(deltas.get(String(tissue._id)), 1, 'once per bill, not per line or per unit');
  });

  it('(f) order_type scope fires once, and only for a matching type', async () => {
    const bag = await ing('Carry bag', 'piece');
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Tea', price: 20, category: 'Drinks' });
    await RecipeV2.create({
      restaurantId: RID, scope: 'order_type', match: 'delivery',
      lines: [{ ingredientId: bag._id, qty: 1, unit: 'piece' }],
    });

    const hit = await mod.collectOrderDeltas(
      { orderType: 'delivery', items: [{ menuItemId: mi._id, quantity: 2 }] }, RID);
    assert.equal(hit.deltas.get(String(bag._id)), 1);

    const miss = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 2 }] }, RID);
    assert.equal(miss.deltas.has(String(bag._id)), false);
  });

  it('(g) combo selections deduct their components', async () => {
    const batter = await ing('Batter');
    const component = await MenuItem.create({ restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains' });
    const combo = await MenuItem.create({ restaurantId: RID, name: 'Combo', price: 150, category: 'Combos' });
    await RecipeV2.create({
      restaurantId: RID, scope: 'item', match: String(component._id),
      lines: [{ ingredientId: batter._id, qty: 100, unit: 'g' }],
    });

    const { deltas } = await mod.collectOrderDeltas(
      {
        orderType: 'dine_in',
        items: [{ menuItemId: combo._id, quantity: 2, comboSelections: [{ menuItemId: component._id }] }],
      },
      RID,
    );
    assert.equal(deltas.get(String(batter._id)), 0.2, 'the legacy reconcile path lost this');
  });

  it('(h) one order hitting several scopes sums them per ingredient', async () => {
    const shared = await ing('Shared');
    const mi = await MenuItem.create({
      restaurantId: RID, name: 'Thing', price: 50, category: 'Mains',
    });
    await RecipeV2.create({
      restaurantId: RID, scope: 'item', match: String(mi._id),
      lines: [{ ingredientId: shared._id, qty: 10, unit: 'g' }],
    });
    await RecipeV2.create({
      restaurantId: RID, scope: 'category', match: 'Mains',
      lines: [{ ingredientId: shared._id, qty: 5, unit: 'g' }],
    });
    await RecipeV2.create({
      restaurantId: RID, scope: 'bill', match: '',
      lines: [{ ingredientId: shared._id, qty: 2, unit: 'g' }],
    });

    const { deltas } = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 2 }] }, RID);
    // item 2x10 + category 2x5 + bill 1x2 = 32g
    assert.equal(deltas.get(String(shared._id)), 0.032);
  });

  it('(i) an item with no rule anywhere contributes nothing and is not an error', async () => {
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Untracked', price: 10, category: 'Misc' });
    const res = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 1 }] }, RID);
    assert.equal(res.deltas.size, 0);
    assert.equal(res.unresolved.length, 0);
  });

  it('(j) a line with no menuItemId is reported as unresolved, not silently skipped', async () => {
    const res = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ name: 'Mystery item', quantity: 1 }] }, RID);
    assert.equal(res.unresolved.length, 1);
    assert.match(res.unresolved[0].reason, /no_menu_item/);
  });

  it('(k) a zero-quantity line deducts nothing, rather than defaulting to one', async () => {
    const batter = await ing('Batter');
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains' });
    await RecipeV2.create({
      restaurantId: RID, scope: 'item', match: String(mi._id),
      lines: [{ ingredientId: batter._id, qty: 100, unit: 'g' }],
    });

    const { deltas } = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 0 }] },
      RID,
    );
    // `Number(0) || 1` is 1 — the original code deducted a full portion here.
    assert.equal(deltas.has(String(batter._id)), false);
  });

  it('(l) a missing quantity still defaults to one', async () => {
    const batter = await ing('Batter');
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains' });
    await RecipeV2.create({
      restaurantId: RID, scope: 'item', match: String(mi._id),
      lines: [{ ingredientId: batter._id, qty: 100, unit: 'g' }],
    });

    const { deltas } = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: mi._id }] },
      RID,
    );
    assert.equal(deltas.get(String(batter._id)), 0.1);
  });
});
