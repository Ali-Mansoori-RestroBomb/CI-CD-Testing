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

describe('line conditions', () => {
  it('(a) a counter-only line fires on a counter order', async () => {
    const napkin = await ing('Napkin', 'piece');
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Combo Box', price: 50, category: 'Mains' });
    await RecipeV2.create({
      restaurantId: RID, scope: 'item', match: String(mi._id),
      lines: [{ ingredientId: napkin._id, qty: 1, unit: 'piece', when: { orderType: 'counter' } }],
    });

    const { deltas } = await mod.collectOrderDeltas(
      { orderType: 'counter', items: [{ menuItemId: mi._id, quantity: 1 }] }, RID,
    );
    assert.equal(deltas.get(String(napkin._id)), 1);
  });

  it('(b) the same line does NOT fire on a dine-in order', async () => {
    const napkin = await ing('Napkin', 'piece');
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Combo Box', price: 50, category: 'Mains' });
    await RecipeV2.create({
      restaurantId: RID, scope: 'item', match: String(mi._id),
      lines: [{ ingredientId: napkin._id, qty: 1, unit: 'piece', when: { orderType: 'counter' } }],
    });

    const { deltas } = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 1 }] }, RID,
    );
    assert.equal(deltas.has(String(napkin._id)), false);
  });

  it('(c) an unconditioned line fires on every order type — the property that must not regress', async () => {
    const batter = await ing('Batter');
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains' });
    await RecipeV2.create({
      restaurantId: RID, scope: 'item', match: String(mi._id),
      lines: [{ ingredientId: batter._id, qty: 100, unit: 'g' }],
    });

    for (const orderType of ['counter', 'dine_in', 'delivery']) {
      const { deltas } = await mod.collectOrderDeltas(
        { orderType, items: [{ menuItemId: mi._id, quantity: 1 }] }, RID,
      );
      assert.equal(deltas.get(String(batter._id)), 0.1, `should fire on ${orderType}`);
    }
  });

  it('(d) a size-conditioned line fires only for that size', async () => {
    const cup = await ing('Small cup', 'piece');
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Shake', price: 80, category: 'Drinks' });
    await RecipeV2.create({
      restaurantId: RID, scope: 'item', match: String(mi._id),
      lines: [{ ingredientId: cup._id, qty: 1, unit: 'piece', when: { variantKey: 'small' } }],
    });

    const small = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 1, variantKey: 'small' }] }, RID,
    );
    const large = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 1, variantKey: 'large' }] }, RID,
    );
    assert.equal(small.deltas.get(String(cup._id)), 1);
    assert.equal(large.deltas.has(String(cup._id)), false);
  });

  it('(e) a size-conditioned line does not fire on an order line with no size', async () => {
    const cup = await ing('Small cup', 'piece');
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Shake', price: 80, category: 'Drinks' });
    await RecipeV2.create({
      restaurantId: RID, scope: 'item', match: String(mi._id),
      lines: [{ ingredientId: cup._id, qty: 1, unit: 'piece', when: { variantKey: 'small' } }],
    });

    const { deltas } = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 1 }] }, RID,
    );
    assert.equal(deltas.has(String(cup._id)), false);
  });

  it('(f) both conditions must hold together', async () => {
    const box = await ing('Small takeaway box', 'piece');
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Biryani', price: 180, category: 'Mains' });
    await RecipeV2.create({
      restaurantId: RID, scope: 'item', match: String(mi._id),
      lines: [{ ingredientId: box._id, qty: 1, unit: 'piece', when: { orderType: 'counter', variantKey: 'small' } }],
    });

    const both = await mod.collectOrderDeltas(
      { orderType: 'counter', items: [{ menuItemId: mi._id, quantity: 1, variantKey: 'small' }] }, RID,
    );
    const wrongType = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 1, variantKey: 'small' }] }, RID,
    );
    const wrongSize = await mod.collectOrderDeltas(
      { orderType: 'counter', items: [{ menuItemId: mi._id, quantity: 1, variantKey: 'large' }] }, RID,
    );
    assert.equal(both.deltas.get(String(box._id)), 1);
    assert.equal(wrongType.deltas.has(String(box._id)), false);
    assert.equal(wrongSize.deltas.has(String(box._id)), false);
  });

  it('(g) conditioned and unconditioned lines coexist in one rule — the Radhe shape', async () => {
    // A bowl-cake: the cake itself always, the small bowl only on the Small.
    const cake = await ing('Cake base', 'kg');
    const smallBowl = await ing('Small bowl', 'piece');
    const mediumBowl = await ing('Medium bowl', 'piece');
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Bowl Cake', price: 250, category: 'Desserts' });
    await RecipeV2.create({
      restaurantId: RID, scope: 'item', match: String(mi._id),
      lines: [
        { ingredientId: cake._id, qty: 0.2, unit: 'kg' },
        { ingredientId: smallBowl._id, qty: 1, unit: 'piece', when: { variantKey: 'small' } },
        { ingredientId: mediumBowl._id, qty: 1, unit: 'piece', when: { variantKey: 'medium' } },
      ],
    });

    const { deltas } = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 1, variantKey: 'small' }] }, RID,
    );
    assert.equal(deltas.get(String(cake._id)), 0.2, 'the cake always');
    assert.equal(deltas.get(String(smallBowl._id)), 1, 'the small bowl');
    assert.equal(deltas.has(String(mediumBowl._id)), false, 'NOT the medium bowl');
  });

  it('(h) a bill-scoped line conditioned on delivery fires once, on delivery only', async () => {
    const bag = await ing('Delivery bag', 'piece');
    await RecipeV2.create({
      restaurantId: RID, scope: 'bill', match: '',
      lines: [{ ingredientId: bag._id, qty: 1, unit: 'piece', when: { orderType: 'delivery' } }],
    });

    const delivery = await mod.collectOrderDeltas(
      { orderType: 'delivery', items: [{ menuItemId: new mongoose.Types.ObjectId(), quantity: 3 }] }, RID,
    );
    const dinein = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: new mongoose.Types.ObjectId(), quantity: 3 }] }, RID,
    );
    assert.equal(delivery.deltas.get(String(bag._id)), 1, 'once per bill, not once per item');
    assert.equal(dinein.deltas.has(String(bag._id)), false);
  });

  it('(i) a legacy line saved before `when` existed still fires — .lean() does not backfill schema defaults', async () => {
    // Bypass Mongoose entirely so the stored document has no `when` key at
    // all, the way every recipes_v2 line written before Task 1 does.
    // Going through RecipeV2.create()/save() would apply the schema's
    // `when` default and mask exactly the gap this guards against — see
    // orderScopes.js's `conditionHolds`, which must treat `when` itself as
    // possibly absent, not just its subfields.
    const batter = await ing('Batter');
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains' });
    await RecipeV2.collection.insertOne({
      restaurantId: RID, scope: 'item', match: String(mi._id),
      lines: [{ ingredientId: batter._id, qty: 100, unit: 'g' }],
      yield: 1,
    });

    const { deltas } = await mod.collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: mi._id, quantity: 1 }] },
      RID,
    );
    assert.equal(deltas.get(String(batter._id)), 0.1);
  });
});

describe('combo components', () => {
  async function setup() {
    const small = await ing('Small cup', 'piece');
    const large = await ing('Large cup', 'piece');
    const coffee = await MenuItem.create({
      restaurantId: RID, name: 'Latte', price: 120, category: 'Coffee',
      priceVariants: [{ key: 'small', label: 'Small', price: 120 }, { key: 'large', label: 'Large', price: 160 }],
    });
    await RecipeV2.create({
      restaurantId: RID, scope: 'item', match: String(coffee._id),
      lines: [
        { ingredientId: small._id, qty: 1, unit: 'piece', when: { variantKey: 'small' } },
        { ingredientId: large._id, qty: 1, unit: 'piece', when: { variantKey: 'large' } },
      ],
    });
    return { small, large, coffee };
  }

  it('(a) a component punched with its own size deducts that size', async () => {
    const { small, large, coffee } = await setup();
    const combo = await MenuItem.create({ restaurantId: RID, name: 'Breakfast combo', price: 200, category: 'Combos', isCombo: true });
    const { deltas } = await mod.collectOrderDeltas({
      orderType: 'dine_in',
      items: [{ menuItemId: combo._id, quantity: 2, comboSelections: [{ menuItemId: coffee._id, variantId: 'large' }] }],
    }, RID);
    assert.equal(deltas.get(String(large._id)), 2);
    assert.equal(deltas.has(String(small._id)), false);
  });

  it('(b) with no size on the selection, the combo definition\'s size is used', async () => {
    const { small, coffee } = await setup();
    const combo = await MenuItem.create({
      restaurantId: RID, name: 'Breakfast combo', price: 200, category: 'Combos', isCombo: true,
      comboItems: [{ menuItemId: coffee._id, variantId: 'small', quantity: 1 }],
    });
    const { deltas } = await mod.collectOrderDeltas({
      orderType: 'dine_in',
      items: [{ menuItemId: combo._id, quantity: 1, comboSelections: [{ menuItemId: coffee._id }] }],
    }, RID);
    assert.equal(deltas.get(String(small._id)), 1);
  });

  it('(c) no component size anywhere → the parent line\'s size, exactly as before', async () => {
    const { large, coffee } = await setup();
    const combo = await MenuItem.create({ restaurantId: RID, name: 'Breakfast combo', price: 200, category: 'Combos', isCombo: true });
    const { deltas } = await mod.collectOrderDeltas({
      orderType: 'dine_in',
      items: [{ menuItemId: combo._id, quantity: 1, variantKey: 'large', comboSelections: [{ menuItemId: coffee._id }] }],
    }, RID);
    assert.equal(deltas.get(String(large._id)), 1);
  });
});
