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

  it('lists categories and add-ons an owner can write a rule for', async () => {
    await MenuItem.create({ restaurantId: RID, category: 'Coffee', name: 'Latte', price: 120,
      modifierGroups: [{ id: 'g', name: 'Add-ons', options: [{ id: 'o', label: 'Oat milk', price: 40 }] }] });
    await MenuItem.create({ restaurantId: RID, category: 'Coffee', name: 'Mocha', price: 140 });
    const r = res();
    await ctrl.listRecipes(req(), r, (e) => { throw e; });
    assert.deepEqual(r.body.targets.categories, [{ name: 'Coffee', dishCount: 2 }]);
    assert.deepEqual(r.body.targets.options, [{ label: 'Oat milk', dishCount: 1 }]);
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

  it('offers the dish\'s real sizes, keyed the way the engine matches them', async () => {
    const dish = await MenuItem.create({
      restaurantId: RID, category: 'Beverages', name: 'Latte', price: 120,
      priceVariants: [
        { key: 'sm', label: 'Small', price: 100 },
        { key: 'lg', label: 'Large', price: 150 },
      ],
    });
    const r = res();
    await ctrl.getRecipe(req({ scope: 'item', match: String(dish._id) }), r, (e) => { throw e; });
    assert.deepEqual(r.body.variantOptions, [
      { key: 'sm', label: 'Small', dishCount: 1 },
      { key: 'lg', label: 'Large', dishCount: 1 },
    ]);
    // The key must be priceVariants[].key verbatim — orderScopes.js compares
    // when.variantKey against exactly this, so a slugged label never fires.
    assert.notEqual(r.body.variantOptions[0].key, 'Small');
  });

  it('offers AC and channel price keys too — real order lines carry them', async () => {
    const dish = await MenuItem.create({
      restaurantId: RID, category: 'Mains', name: 'Thali', price: 200,
      priceVariants: [
        { key: 'ac', label: 'AC', price: 220 },
        { key: 'non_ac', label: 'Non-AC', price: 200 },
      ],
    });
    const r = res();
    await ctrl.getRecipe(req({ scope: 'item', match: String(dish._id) }), r, (e) => { throw e; });
    assert.deepEqual(r.body.variantOptions.map((v) => [v.key, v.label]), [['ac', 'AC'], ['non_ac', 'Non-AC']]);
  });

  it('offers no sizes for a scope that has none', async () => {
    const r = res();
    await ctrl.getRecipe(req({ scope: 'bill', match: '-' }), r, (e) => { throw e; });
    assert.deepEqual(r.body.variantOptions, []);
  });

  it('offers no sizes for a dish that has no priceVariants at all', async () => {
    // `dish.priceVariants` is `default: undefined` on MenuItem (single-price
    // dishes never set it) — this proves the `dish?.priceVariants || []` guard
    // handles the field being entirely absent, not just empty.
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Filter Coffee', price: 40 });
    const r = res();
    await ctrl.getRecipe(req({ scope: 'item', match: String(dish._id) }), r, (e) => { throw e; });
    assert.deepEqual(r.body.variantOptions, []);
  });

  it('category rule: offers every size sold in that category, with dish counts', async () => {
    await MenuItem.create({ restaurantId: RID, category: 'Coffee', name: 'Latte', price: 120,
      priceVariants: [{ key: 'small', label: 'Small', price: 120 }, { key: 'large', label: 'Large', price: 160 }] });
    await MenuItem.create({ restaurantId: RID, category: 'Coffee', name: 'Mocha', price: 140,
      priceVariants: [{ key: 'large', label: 'Large', price: 180 }] });
    await MenuItem.create({ restaurantId: new mongoose.Types.ObjectId(), category: 'Coffee', name: 'Other outlet', price: 1,
      priceVariants: [{ key: 'jumbo', label: 'Jumbo', price: 1 }] });
    const r = res();
    await ctrl.getRecipe(req({ scope: 'category', match: 'Coffee' }), r, (e) => { throw e; });
    assert.deepEqual(r.body.variantOptions, [
      { key: 'small', label: 'Small', dishCount: 1 },
      { key: 'large', label: 'Large', dishCount: 2 },
    ]);
  });

  it('add-on rule: offers the sizes of the dishes that carry that add-on', async () => {
    await MenuItem.create({ restaurantId: RID, category: 'Shakes', name: 'Mango shake', price: 90,
      priceVariants: [{ key: 'small', label: 'Small', price: 90 }, { key: 'large', label: 'Large', price: 120 }],
      modifierGroups: [{ id: 'g', name: 'Add-ons', options: [{ id: 'o', label: 'Extra scoop', price: 30 }] }] });
    const r = res();
    await ctrl.getRecipe(req({ scope: 'option', match: 'Extra scoop' }), r, (e) => { throw e; });
    assert.deepEqual(r.body.variantOptions.map((v) => v.key), ['small', 'large']);
  });
});

describe('saveRecipe', () => {
  it('creates a rule, and reads back what it wrote', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Latte', price: 120 });
    const r = res();
    await ctrl.saveRecipe(
      req({ scope: 'item', match: String(dish._id) },
          { lines: [{ ingredientId: String(ing._id), qty: 0.2, unit: 'litre' }] }),
      r, (e) => { throw e; });
    assert.equal(r.code, 200);
    assert.equal(r.body.lines.length, 1);
    assert.equal(r.body.lines[0].name, 'Milk');
    assert.equal(await Recipe.countDocuments({ restaurantId: RID }), 1);
  });

  it('UPDATES the existing rule rather than inserting a second one', async () => {
    // The unique (restaurantId, scope, match) index is what makes the legacy
    // recipe-vs-stockLink precedence problem unrepresentable. A second document
    // for the same match must be impossible, not merely discouraged.
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Latte', price: 120 });
    const body = (qty) => ({ lines: [{ ingredientId: String(ing._id), qty, unit: 'litre' }] });
    await ctrl.saveRecipe(req({ scope: 'item', match: String(dish._id) }, body(0.2)), res(), (e) => { throw e; });
    await ctrl.saveRecipe(req({ scope: 'item', match: String(dish._id) }, body(0.3)), res(), (e) => { throw e; });
    assert.equal(await Recipe.countDocuments({ restaurantId: RID }), 1);
    const saved = await Recipe.findOne({ restaurantId: RID }).lean();
    assert.equal(saved.lines[0].qty, 0.3);
  });

  it('saves a per-variant line', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Latte', price: 120 });
    const r = res();
    await ctrl.saveRecipe(req({ scope: 'item', match: String(dish._id) }, {
      lines: [{
        ingredientId: String(ing._id), qty: 0.2, unit: 'litre',
        variants: [{ key: 'small', label: 'Small', qty: 0.15 },
                   { key: 'large', label: 'Large', qty: 0.3 }],
      }],
    }), r, (e) => { throw e; });
    assert.equal(r.body.lines[0].variants.length, 2);
    assert.equal(r.body.lines[0].variants[1].qty, 0.3);
  });

  it('saves an order-type condition on an item rule', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Box', unit: 'piece', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Burger', price: 200 });
    const r = res();
    await ctrl.saveRecipe(req({ scope: 'item', match: String(dish._id) }, {
      lines: [{ ingredientId: String(ing._id), qty: 1, unit: 'piece',
                when: { orderType: 'delivery', variantKey: null } }],
    }), r, (e) => { throw e; });
    assert.equal(r.body.lines[0].when.orderType, 'delivery');
  });

  it('REFUSES a variant condition on a bill rule — the schema hook must run', async () => {
    // pre('validate') does not fire on updateOne/findOneAndUpdate. If this test
    // passes with a 200, the write path is bypassing the hook and the editor can
    // save rules that silently never fire.
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Bag', unit: 'piece', stock: 0 });
    const r = res();
    await ctrl.saveRecipe(req({ scope: 'bill', match: '-' }, {
      lines: [{ ingredientId: String(ing._id), qty: 1, unit: 'piece',
                when: { orderType: null, variantKey: 'large' } }],
    }), r, (e) => { throw e; });
    assert.equal(r.code, 400);
    assert.match(r.body.error, /never fire/i);
    assert.equal(await Recipe.countDocuments({ restaurantId: RID }), 0);
  });

  it('REFUSES an order-type condition on an order_type rule — redundant', async () => {
    // The rule's own `match` already names the order type; `when.orderType` on
    // top of that is either a no-op or a contradiction, and the hook refuses
    // both rather than pick a winner silently.
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Box', unit: 'piece', stock: 0 });
    const r = res();
    await ctrl.saveRecipe(req({ scope: 'order_type', match: 'delivery' }, {
      lines: [{ ingredientId: String(ing._id), qty: 1, unit: 'piece',
                when: { orderType: 'delivery', variantKey: null } }],
    }), r, (e) => { throw e; });
    assert.equal(r.code, 400);
    assert.match(r.body.error, /redundant/i);
    assert.equal(await Recipe.countDocuments({ restaurantId: RID }), 0);
  });

  it('REFUSES saving a production rule at all — mixes are edited elsewhere', async () => {
    // listRecipes already excludes scope: 'production' from what it lists, on
    // the stated grounds that no tab in this editor can save one back. That
    // exclusion is only true if the write path also refuses it — otherwise a
    // caller could still create, resize, or (via an empty line list) delete a
    // mix's bill of materials through an endpoint no screen is meant to reach.
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Tea Leaves', unit: 'kg', stock: 0 });
    const mix = await Ingredient.create({ restaurantId: RID, name: 'House Chai Base', unit: 'litre', stock: 0 });
    const r = res();
    await ctrl.saveRecipe(req({ scope: 'production', match: String(mix._id) }, {
      lines: [{ ingredientId: String(ing._id), qty: 0.05, unit: 'kg' }],
    }), r, (e) => { throw e; });
    assert.equal(r.code, 400);
    assert.equal(await Recipe.countDocuments({ restaurantId: RID }), 0);
  });

  it('REFUSES wiping an existing production rule via an empty line list', async () => {
    // The empty-line-list branch below normally means "delete" — that must not
    // become a back door to erase a mix's recipe that the production-scope
    // guard above otherwise blocks from ever being written through here.
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Tea Leaves', unit: 'kg', stock: 0 });
    const mix = await Ingredient.create({ restaurantId: RID, name: 'House Chai Base', unit: 'litre', stock: 0 });
    await Recipe.create({
      restaurantId: RID, scope: 'production', match: String(mix._id),
      lines: [{ ingredientId: ing._id, qty: 0.05, unit: 'kg' }],
    });
    const r = res();
    await ctrl.saveRecipe(req({ scope: 'production', match: String(mix._id) }, { lines: [] }), r, (e) => { throw e; });
    assert.equal(r.code, 400);
    assert.equal(await Recipe.countDocuments({ restaurantId: RID, scope: 'production' }), 1);
  });

  it('refuses yield on any scope reachable through this endpoint', async () => {
    // orderScopes.js divides every deduction by `yield`. It is only meaningful
    // on a production rule, which this endpoint refuses outright above — so a
    // caller-supplied yield here has no legitimate target and must not be
    // silently accepted (and silently ignored, which is its own version of
    // this task's failure class: a value the owner set that does nothing).
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Latte', price: 120 });
    const r = res();
    await ctrl.saveRecipe(req({ scope: 'item', match: String(dish._id) }, {
      lines: [{ ingredientId: String(ing._id), qty: 0.2, unit: 'litre' }],
      yield: 5,
    }), r, (e) => { throw e; });
    assert.equal(r.code, 400);
    assert.equal(await Recipe.countDocuments({ restaurantId: RID }), 0);
  });

  it('refuses a non-positive variant quantity', async () => {
    // Unvalidated, this is stored with a 200 and then silently skipped at
    // deduction time (orderScopes.js: `if (per <= 0) continue`) — a rule the
    // owner believes is active that in fact does nothing for that size.
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Latte', price: 120 });
    const r = res();
    await ctrl.saveRecipe(req({ scope: 'item', match: String(dish._id) }, {
      lines: [{
        ingredientId: String(ing._id), qty: 0.2, unit: 'litre',
        variants: [{ key: 'small', label: 'Small', qty: 0 }],
      }],
    }), r, (e) => { throw e; });
    assert.equal(r.code, 400);
    assert.equal(await Recipe.countDocuments({ restaurantId: RID }), 0);
  });

  it('refuses a line whose ingredient belongs to another outlet', async () => {
    const OTHER = new mongoose.Types.ObjectId();
    const theirs = await Ingredient.create({ restaurantId: OTHER, name: 'Theirs', unit: 'kg', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Ours', price: 10 });
    const r = res();
    await ctrl.saveRecipe(req({ scope: 'item', match: String(dish._id) }, {
      lines: [{ ingredientId: String(theirs._id), qty: 1, unit: 'kg' }],
    }), r, (e) => { throw e; });
    assert.equal(r.code, 400);
    assert.equal(await Recipe.countDocuments({ restaurantId: RID }), 0);
  });

  it('refuses a non-positive quantity', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Latte', price: 120 });
    const r = res();
    await ctrl.saveRecipe(req({ scope: 'item', match: String(dish._id) }, {
      lines: [{ ingredientId: String(ing._id), qty: 0, unit: 'litre' }],
    }), r, (e) => { throw e; });
    assert.equal(r.code, 400);
  });

  it('REFUSES a line unit that cannot convert to the ingredient\'s stock unit — nothing written', async () => {
    // "500 g" of a piece ingredient deducts 500 pieces; "1 kg" of a g ingredient
    // deducts 1 g. toBaseQuantity falls through to factor 1 for both, silently.
    const bun = await Ingredient.create({ restaurantId: RID, name: 'Bun', unit: 'piece', stock: 0 });
    const sugar = await Ingredient.create({ restaurantId: RID, name: 'Sugar', unit: 'g', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Snacks', name: 'Burger', price: 120 });
    for (const line of [
      { ingredientId: String(bun._id), qty: 500, unit: 'g' },
      { ingredientId: String(sugar._id), qty: 1, unit: 'kg' },
      { ingredientId: String(sugar._id), qty: 1, unit: 'ml' },
    ]) {
      const r = res();
      await ctrl.saveRecipe(req({ scope: 'item', match: String(dish._id) }, { lines: [line] }), r, (e) => { throw e; });
      assert.equal(r.code, 400, `${line.unit}`);
      assert.match(r.body.error, /miscounted/);
    }
    assert.equal(await Recipe.countDocuments({ restaurantId: RID }), 0);
  });

  it('refuses the whole rule when only one of its lines has a bad unit', async () => {
    const milk = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', stock: 0 });
    const bun = await Ingredient.create({ restaurantId: RID, name: 'Bun', unit: 'piece', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Snacks', name: 'Combo', price: 120 });
    const r = res();
    await ctrl.saveRecipe(req({ scope: 'item', match: String(dish._id) }, { lines: [
      { ingredientId: String(milk._id), qty: 200, unit: 'ml' },
      { ingredientId: String(bun._id), qty: 1, unit: 'kg' },
    ] }), r, (e) => { throw e; });
    assert.equal(r.code, 400);
    assert.match(r.body.error, /Bun is counted in piece/);
    assert.equal(await Recipe.countDocuments({ restaurantId: RID }), 0);
  });

  it('accepts units that convert, the stock unit itself, and a blank unit', async () => {
    const milk = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', stock: 0 });
    const sugar = await Ingredient.create({ restaurantId: RID, name: 'Sugar', unit: 'g', stock: 0 });
    const eggs = await Ingredient.create({ restaurantId: RID, name: 'Eggs', unit: 'dozen', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Snacks', name: 'Cake', price: 120 });
    const r = res();
    await ctrl.saveRecipe(req({ scope: 'item', match: String(dish._id) }, { lines: [
      { ingredientId: String(milk._id), qty: 200, unit: 'ml' },
      { ingredientId: String(sugar._id), qty: 20, unit: 'g' },
      { ingredientId: String(eggs._id), qty: 0.5 },
    ] }), r, (e) => { throw e; });
    assert.equal(r.code, 200, JSON.stringify(r.body));
    const saved = await Recipe.findOne({ restaurantId: RID }).lean();
    assert.deepEqual(saved.lines.map((l) => l.unit), ['ml', 'g', 'dozen']);
  });

  it('an empty line list DELETES the rule rather than storing an empty one', async () => {
    // A rule with no lines is indistinguishable from no rule at deduction time,
    // but it counts as coverage — so leaving it behind would report a dish as
    // covered while it consumes nothing. That is the exact lie this slice exists
    // to remove.
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Latte', price: 120 });
    await ctrl.saveRecipe(req({ scope: 'item', match: String(dish._id) }, {
      lines: [{ ingredientId: String(ing._id), qty: 0.2, unit: 'litre' }],
    }), res(), (e) => { throw e; });
    const r = res();
    await ctrl.saveRecipe(req({ scope: 'item', match: String(dish._id) }, { lines: [] }), r, (e) => { throw e; });
    assert.equal(await Recipe.countDocuments({ restaurantId: RID }), 0);
    assert.equal(r.body.exists, false);
  });

  it('an empty line list does not delete another outlet\'s rule with the same scope+match', async () => {
    // `scope: 'bill', match: ''` is an identical key on every outlet — the
    // empty-line-list branch's Recipe.deleteOne MUST be scoped by restaurantId,
    // or the first owner to clear their "every bill" rule wipes everyone else's.
    const OTHER = new mongoose.Types.ObjectId();
    await Recipe.create({
      restaurantId: OTHER, scope: 'bill', match: '',
      lines: [{ ingredientId: new mongoose.Types.ObjectId(), qty: 1, unit: 'piece' }],
    });
    await Recipe.create({
      restaurantId: RID, scope: 'bill', match: '',
      lines: [{ ingredientId: new mongoose.Types.ObjectId(), qty: 1, unit: 'piece' }],
    });
    const r = res();
    await ctrl.saveRecipe(req({ scope: 'bill', match: '-' }, { lines: [] }), r, (e) => { throw e; });
    assert.equal(await Recipe.countDocuments({ restaurantId: RID }), 0);
    assert.equal(await Recipe.countDocuments({ restaurantId: OTHER }), 1);
  });

  it('stores an option label containing a slash verbatim, never splits or mangles it', async () => {
    // The server receives `match` pre-decoded from Express req.params, so a
    // slash character is already plain text. This test proves the server stores
    // it as-is, not mangled. (The client encodes it in the URL; the client test
    // recipesV2.test.js proves that encoding catches the slash.)
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Cheese', unit: 'kg', stock: 0 });
    const r = res();
    await ctrl.saveRecipe(req({ scope: 'option', match: 'Extra cheese/large' }, {
      lines: [{ ingredientId: String(ing._id), qty: 0.02, unit: 'kg' }],
    }), r, (e) => { throw e; });
    assert.equal(r.code, 200);
    const saved = await Recipe.findOne({ restaurantId: RID, scope: 'option' }).lean();
    assert.equal(saved.match, 'Extra cheese/large');
  });
});

describe('previewDeduction', () => {
  async function latte() {
    const milk = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', stock: 10 });
    const lcup = await Ingredient.create({ restaurantId: RID, name: 'Large cup', unit: 'piece', stock: 100 });
    const bag = await Ingredient.create({ restaurantId: RID, name: 'Carry bag', unit: 'piece', stock: 100 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Coffee', name: 'Latte', price: 120,
      priceVariants: [{ key: 'small', label: 'Small', price: 120 }, { key: 'large', label: 'Large', price: 160 }] });
    await Recipe.create({ restaurantId: RID, scope: 'item', match: String(dish._id), lines: [
      { ingredientId: milk._id, qty: 200, unit: 'ml', variants: [{ key: 'large', label: 'Large', qty: 300 }] },
    ] });
    await Recipe.create({ restaurantId: RID, scope: 'category', match: 'Coffee', lines: [
      { ingredientId: lcup._id, qty: 1, unit: 'piece', when: { variantKey: 'large' } },
    ] });
    await Recipe.create({ restaurantId: RID, scope: 'order_type', match: 'delivery', lines: [
      { ingredientId: bag._id, qty: 1, unit: 'piece' },
    ] });
    return { dish, milk, lcup, bag };
  }

  it('shows what a Large on delivery takes, including once-per-order packaging', async () => {
    const { dish } = await latte();
    const r = res();
    await ctrl.previewDeduction(req({}, { menuItemId: String(dish._id), variantKey: 'large', orderType: 'delivery' }), r, (e) => { throw e; });
    assert.deepEqual(r.body.lines.map((l) => [l.name, l.qty, l.unit]), [
      ['Carry bag', 1, 'piece'], ['Large cup', 1, 'piece'], ['Milk', 0.3, 'litre'],
    ]);
  });

  it('a Small dine-in takes no large cup and no bag', async () => {
    const { dish } = await latte();
    const r = res();
    await ctrl.previewDeduction(req({}, { menuItemId: String(dish._id), variantKey: 'small', orderType: 'dine_in' }), r, (e) => { throw e; });
    assert.deepEqual(r.body.lines.map((l) => l.name), ['Milk']);
  });

  it('writes nothing', async () => {
    const { dish } = await latte();
    const StockLogV2 = (await import('../../models/v2/StockLog.js')).default;
    const before = await StockLogV2.countDocuments({});
    await ctrl.previewDeduction(req({}, { menuItemId: String(dish._id), variantKey: 'large', orderType: 'delivery' }), res(), (e) => { throw e; });
    assert.equal(await StockLogV2.countDocuments({}), before);
    assert.equal((await Ingredient.findOne({ name: 'Milk' }).lean()).stock, 10);
  });

  it('refuses a bad order type and another outlet\'s dish', async () => {
    const { dish } = await latte();
    const r1 = res();
    await ctrl.previewDeduction(req({}, { menuItemId: String(dish._id), orderType: 'takeaway' }), r1, (e) => { throw e; });
    assert.equal(r1.code, 400);
    const other = await MenuItem.create({ restaurantId: new mongoose.Types.ObjectId(), category: 'X', name: 'Y', price: 1 });
    const r2 = res();
    await ctrl.previewDeduction(req({}, { menuItemId: String(other._id), orderType: 'dine_in' }), r2, (e) => { throw e; });
    assert.equal(r2.code, 404);
  });
});

describe('deleteRecipe', () => {
  it('removes the rule and reports the dish as uncovered again', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Latte', price: 120 });
    await Recipe.create({
      restaurantId: RID, scope: 'item', match: String(dish._id),
      lines: [{ ingredientId: ing._id, qty: 0.2, unit: 'litre' }],
    });
    const r = res();
    await ctrl.deleteRecipe(req({ scope: 'item', match: String(dish._id) }), r, (e) => { throw e; });
    assert.equal(await Recipe.countDocuments({ restaurantId: RID }), 0);
    const list = res();
    await ctrl.listRecipes(req(), list, (e) => { throw e; });
    assert.equal(list.body.coverage.uncovered.length, 1);
  });

  it('does not delete another outlet\'s rule that shares the same scope+match key', async () => {
    // Same key-collision hazard as above, for the DELETE endpoint's own
    // Recipe.deleteOne. Without restaurantId in the filter this passes today's
    // suite at 16/16 green while quietly deleting a stranger's rule.
    const OTHER = new mongoose.Types.ObjectId();
    await Recipe.create({
      restaurantId: OTHER, scope: 'bill', match: '',
      lines: [{ ingredientId: new mongoose.Types.ObjectId(), qty: 1, unit: 'piece' }],
    });
    await Recipe.create({
      restaurantId: RID, scope: 'bill', match: '',
      lines: [{ ingredientId: new mongoose.Types.ObjectId(), qty: 1, unit: 'piece' }],
    });
    const r = res();
    await ctrl.deleteRecipe(req({ scope: 'bill', match: '-' }), r, (e) => { throw e; });
    assert.equal(await Recipe.countDocuments({ restaurantId: RID }), 0);
    assert.equal(await Recipe.countDocuments({ restaurantId: OTHER }), 1);
  });

  it('REFUSES deleting a production rule — mixes are edited elsewhere', async () => {
    // saveRecipe already refuses to write or wipe a production rule. Without the
    // same guard here, this endpoint alone could still delete one outright — and
    // because listRecipes excludes production from what it shows, the mix's bill
    // of materials would vanish with nothing left anywhere for the owner to
    // notice or undo; the mix would just silently stop consuming on every batch.
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Tea Leaves', unit: 'kg', stock: 0 });
    const mix = await Ingredient.create({ restaurantId: RID, name: 'House Chai Base', unit: 'litre', stock: 0 });
    await Recipe.create({
      restaurantId: RID, scope: 'production', match: String(mix._id),
      lines: [{ ingredientId: ing._id, qty: 0.05, unit: 'kg' }],
    });
    const r = res();
    await ctrl.deleteRecipe(req({ scope: 'production', match: String(mix._id) }), r, (e) => { throw e; });
    assert.equal(r.code, 400);
    assert.equal(await Recipe.countDocuments({ restaurantId: RID, scope: 'production' }), 1);
  });
});

// A shared category rule (every Cake Bowl gets a brownie, a tub and whipped
// cream) must not stop one dish in that category from carrying extras of its
// own (the Triple Chocolate one also takes dark chocolate syrup). The engine
// stacks item + category; these pin the editor endpoints that let an owner
// reach and see both.
describe('category rule plus a dish\'s own extras', () => {
  async function cakeBowls() {
    const ing = async (name, unit) => Ingredient.create({ restaurantId: RID, name, unit, stock: 100 });
    const brownie = await ing('Brownie', 'piece');
    const tub = await ing('Bowl tub', 'piece');
    const cream = await ing('Whipped cream', 'g');
    const syrup = await ing('Dark chocolate syrup', 'ml');
    const sizes = [{ key: 'regular', label: 'Regular', price: 150 }, { key: 'large', label: 'Large', price: 220 }];
    const plain = await MenuItem.create({ restaurantId: RID, category: 'Cake Bowl', name: 'Cake Bowl', price: 150, priceVariants: sizes });
    const triple = await MenuItem.create({ restaurantId: RID, category: 'Cake Bowl', name: 'Triple Chocolate Cake Bowl', price: 180, priceVariants: sizes });
    await Recipe.create({ restaurantId: RID, scope: 'category', match: 'Cake Bowl', lines: [
      { ingredientId: brownie._id, qty: 1, unit: 'piece', variants: [{ key: 'large', label: 'Large', qty: 2 }] },
      { ingredientId: tub._id, qty: 1, unit: 'piece' },
      { ingredientId: cream._id, qty: 30, unit: 'g' },
    ] });
    return { brownie, tub, cream, syrup, plain, triple };
  }

  it('lists every dish as a rule target, so a category-covered dish can still be opened', async () => {
    const { plain, triple } = await cakeBowls();
    const r = res();
    await ctrl.listRecipes(req(), r, (e) => { throw e; });
    assert.deepEqual(r.body.coverage.uncovered, []);
    const dishes = r.body.targets.dishes;
    assert.deepEqual(dishes.map((d) => d.name), ['Cake Bowl', 'Triple Chocolate Cake Bowl']);
    assert.equal(dishes.find((d) => d.menuItemId === String(triple._id)).category, 'Cake Bowl');
    assert.equal(dishes.find((d) => d.menuItemId === String(plain._id)).hasOwnRule, false);
  });

  it('a dish rule reports the category lines that also deduct, by name', async () => {
    const { triple } = await cakeBowls();
    const r = res();
    await ctrl.getRecipe(req({ scope: 'item', match: String(triple._id) }), r, (e) => { throw e; });
    assert.equal(r.body.exists, false);
    assert.equal(r.body.fromCategory.name, 'Cake Bowl');
    assert.deepEqual(r.body.fromCategory.lines.map((l) => l.name), ['Brownie', 'Bowl tub', 'Whipped cream']);
    assert.deepEqual(r.body.fromCategory.lines[0].variants, [{ key: 'large', label: 'Large', qty: 2 }]);
  });

  it('a dish whose category has no rule reports no category lines', async () => {
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Shakes', name: 'Oreo shake', price: 120 });
    const r = res();
    await ctrl.getRecipe(req({ scope: 'item', match: String(dish._id) }), r, (e) => { throw e; });
    assert.equal(r.body.fromCategory, null);
  });

  it('saving the dish\'s extras leaves the category rule alone, and both deduct', async () => {
    const { syrup, triple, plain } = await cakeBowls();
    const r = res();
    await ctrl.saveRecipe(req({ scope: 'item', match: String(triple._id) }, {
      lines: [{ ingredientId: String(syrup._id), qty: 15, unit: 'ml', variants: [{ key: 'large', label: 'Large', qty: 25 }] }],
    }), r, (e) => { throw e; });
    assert.equal(r.code, 200);
    assert.equal((await Recipe.findOne({ scope: 'category', match: 'Cake Bowl' }).lean()).lines.length, 3);

    const t = res();
    await ctrl.previewDeduction(req({}, { menuItemId: String(triple._id), variantKey: 'large', orderType: 'dine_in' }), t, (e) => { throw e; });
    assert.deepEqual(t.body.lines.map((l) => [l.name, l.qty]), [
      ['Bowl tub', 1], ['Brownie', 2], ['Dark chocolate syrup', 25], ['Whipped cream', 30],
    ]);

    const p = res();
    await ctrl.previewDeduction(req({}, { menuItemId: String(plain._id), variantKey: 'regular', orderType: 'dine_in' }), p, (e) => { throw e; });
    assert.deepEqual(p.body.lines.map((l) => l.name), ['Bowl tub', 'Brownie', 'Whipped cream']);
  });

  it('with the category rule cleared, a dish rule keeps every per-size and conditioned line it was given', async () => {
    const { brownie, tub, cream, syrup, triple } = await cakeBowls();
    await ctrl.deleteRecipe(req({ scope: 'category', match: 'Cake Bowl' }), res(), (e) => { throw e; });
    const r = res();
    await ctrl.saveRecipe(req({ scope: 'item', match: String(triple._id) }, { lines: [
      { ingredientId: String(brownie._id), qty: 1, unit: 'piece', variants: [{ key: 'regular', label: 'Regular', qty: 1 }, { key: 'large', label: 'Large', qty: 2 }] },
      { ingredientId: String(cream._id), qty: 30, unit: 'g', when: { variantKey: 'large' } },
      { ingredientId: String(syrup._id), qty: 15, unit: 'ml' },
      { ingredientId: String(tub._id), qty: 1, unit: 'piece', when: { orderType: 'delivery' } },
    ] }), r, (e) => { throw e; });
    assert.equal(r.code, 200);
    assert.deepEqual(r.body.lines.map((l) => l.name), ['Brownie', 'Whipped cream', 'Dark chocolate syrup', 'Bowl tub']);
    assert.equal(r.body.fromCategory, null);
  });
});
