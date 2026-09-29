import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, LegacyIngredient, LegacyPreparation, IngredientV2, StockLogV2, mig, svc;

const RID = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'migrateInvV2Test' });
  LegacyIngredient = (await import('../models/Ingredient.js')).default;
  LegacyPreparation = (await import('../models/Preparation.js')).default;
  IngredientV2 = (await import('../models/v2/Ingredient.js')).default;
  StockLogV2 = (await import('../models/v2/StockLog.js')).default;
  svc = await import('../services/v2/stockLedger.service.js');
  mig = await import('./migrate-inventory-v2.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([
    LegacyIngredient.deleteMany({}), LegacyPreparation.deleteMany({}),
    IngredientV2.deleteMany({}), StockLogV2.deleteMany({}),
  ]);
});

describe('migrateIngredients', () => {
  it('(a) copies a bought ingredient, renaming the legacy fields', async () => {
    await LegacyIngredient.create({
      restaurantId: RID, name: 'Milk', unit: 'litre',
      currentStock: 12, minimumStock: 5, costPerUnit: 60,
      purchase: { unit: 'crate', stockPerUnit: 12, packLabel: '12 L crate' },
    });
    const res = await mig.migrateIngredients(RID);
    assert.equal(res.created, 1);
    const v2 = await IngredientV2.findOne({ restaurantId: RID, name: 'Milk' }).lean();
    assert.equal(v2.stock, 12);
    assert.equal(v2.par, 5);
    assert.equal(v2.cost, 60);
    assert.equal(v2.purchaseUnit, 'crate');
    assert.equal(v2.packSize, 12);
    assert.equal(v2.packLabel, '12 L crate');
    assert.equal(v2.kind, 'bought');
    assert.equal(v2.legacySource, 'ingredient');
  });

  it('(b) writes an opening_balance row so the invariant holds', async () => {
    await LegacyIngredient.create({
      restaurantId: RID, name: 'Rice', unit: 'kg', currentStock: 30,
    });
    await mig.migrateIngredients(RID);
    const inv = await svc.verifyLedgerInvariant(RID);
    assert.equal(inv.ok, true, JSON.stringify(inv.mismatches));
    const v2 = await IngredientV2.findOne({ name: 'Rice' }).lean();
    const rows = await StockLogV2.find({ ingredientId: v2._id }).lean();
    assert.equal(rows[0].referenceType, 'opening_balance');
  });

  it('(c) converts a Preparation into a made ingredient', async () => {
    await LegacyPreparation.create({
      restaurantId: RID, name: 'Coconut chutney', yield: 10, price: 20, isActive: true,
    });
    const res = await mig.migrateIngredients(RID);
    assert.equal(res.created, 1);
    const v2 = await IngredientV2.findOne({ name: 'Coconut chutney' }).lean();
    assert.equal(v2.kind, 'made');
    assert.equal(v2.legacySource, 'preparation');
    assert.equal(v2.stock, 0, 'preparations hold no stock today');
    assert.equal(v2.price, undefined, 'Preparation.price is intentionally dropped');
  });

  it('(d) is idempotent — a second run creates nothing', async () => {
    await LegacyIngredient.create({
      restaurantId: RID, name: 'Sugar', unit: 'kg', currentStock: 4,
    });
    await mig.migrateIngredients(RID);
    const second = await mig.migrateIngredients(RID);
    assert.equal(second.created, 0);
    assert.equal(second.skipped, 1);
    assert.equal(await IngredientV2.countDocuments({ restaurantId: RID }), 1);
  });

  it('(e) does not migrate another restaurant\'s ingredients', async () => {
    await LegacyIngredient.create({
      restaurantId: new mongoose.Types.ObjectId(), name: 'Elsewhere', unit: 'kg', currentStock: 1,
    });
    const res = await mig.migrateIngredients(RID);
    assert.equal(res.created, 0);
  });

  it('(f) repairs a row left ledger-less by an interrupted previous run', async () => {
    const legacy = await LegacyIngredient.create({
      restaurantId: RID, name: 'Interrupted', unit: 'kg', currentStock: 12,
    });
    await mig.migrateIngredients(RID);
    const v2 = await IngredientV2.findOne({ legacyId: legacy._id }).lean();

    // Reproduce the crash window: document written, ledger write never happened.
    await StockLogV2.deleteMany({ ingredientId: v2._id });
    await IngredientV2.updateOne({ _id: v2._id }, { $set: { stock: 0 } });

    const res = await mig.migrateIngredients(RID);
    assert.equal(res.created, 0, 'must not create a duplicate row');
    assert.equal(res.repaired, 1);
    const healed = await IngredientV2.findById(v2._id).lean();
    assert.equal(healed.stock, 12, 'opening balance recovered');
    const inv = await svc.verifyLedgerInvariant(RID);
    assert.equal(inv.ok, true, JSON.stringify(inv.mismatches));
  });

  it('(g) a healthy re-run repairs nothing', async () => {
    await LegacyIngredient.create({
      restaurantId: RID, name: 'Healthy', unit: 'kg', currentStock: 7,
    });
    await mig.migrateIngredients(RID);
    const res = await mig.migrateIngredients(RID);
    assert.equal(res.created, 0);
    assert.equal(res.skipped, 1);
    assert.equal(res.repaired, 0, 'a complete row must never be touched again');
  });

  it('(h) an ingredient can never hold two opening balances', async () => {
    const ing = await svc.createIngredient(RID, { name: 'Guarded', unit: 'kg', stock: 5 });
    await StockLogV2.syncIndexes();
    await assert.rejects(
      StockLogV2.create({
        restaurantId: RID, ingredientId: ing._id, type: 'purchase',
        quantity: 5, referenceType: 'opening_balance',
      }),
      (err) => err.code === 11000,
      'the database must reject a second opening balance',
    );
    // Other ledger types stay unconstrained.
    await StockLogV2.create({
      restaurantId: RID, ingredientId: ing._id, type: 'consumption',
      quantity: -1, referenceType: 'order',
    });
    await StockLogV2.create({
      restaurantId: RID, ingredientId: ing._id, type: 'consumption',
      quantity: -1, referenceType: 'order',
    });
  });
});

describe('migrateRecipes', () => {
  let LegacyRecipe, MenuItem, PackagingRule, RecipeV2;

  before(async () => {
    LegacyRecipe = (await import('../models/Recipe.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    PackagingRule = (await import('../models/PackagingRule.js')).default;
    RecipeV2 = (await import('../models/v2/Recipe.js')).default;
  });

  beforeEach(async () => {
    await Promise.all([
      LegacyRecipe.deleteMany({}), MenuItem.deleteMany({}),
      PackagingRule.deleteMany({}), RecipeV2.deleteMany({}),
    ]);
  });

  async function seedIngredient(name) {
    const legacy = await LegacyIngredient.create({
      restaurantId: RID, name, unit: 'kg', currentStock: 10,
    });
    await mig.migrateIngredients(RID);
    const v2 = await IngredientV2.findOne({ restaurantId: RID, legacyId: legacy._id }).lean();
    return { legacy, v2 };
  }

  it('(a) a legacy Recipe becomes scope: item', async () => {
    const { v2 } = await seedIngredient('Batter');
    const mi = await MenuItem.create({ restaurantId: RID, category: 'Test', name: 'Masala Dosa', price: 90 });
    await LegacyRecipe.create({
      restaurantId: RID, menuItemId: mi._id,
      ingredients: [{ ingredientId: v2.legacyId, quantity: 100, unit: 'g' }],
      yield: 1,
    });
    const res = await mig.migrateRecipes(RID);
    assert.equal(res.created, 1);
    const r = await RecipeV2.findOne({ restaurantId: RID, scope: 'item' }).lean();
    assert.equal(r.match, String(mi._id));
    assert.equal(r.lines.length, 1);
    assert.equal(String(r.lines[0].ingredientId), String(v2._id), 'points at the v2 ingredient');
    assert.equal(r.lines[0].qty, 100);
    assert.equal(r.lines[0].unit, 'g');
    assert.equal(r.legacySource, 'recipe');
  });

  it('(b) a stockLink with a unit becomes a one-line scope: item recipe', async () => {
    const { v2 } = await seedIngredient('Coke bottle');
    const mi = await MenuItem.create({
      restaurantId: RID, category: 'Test', name: 'Coke', price: 40,
      stockLink: { ingredientId: v2.legacyId, quantityPerSale: 1, unit: 'piece' },
    });
    const res = await mig.migrateRecipes(RID);
    assert.equal(res.created, 1);
    const r = await RecipeV2.findOne({ scope: 'item', match: String(mi._id) }).lean();
    assert.equal(r.lines[0].qty, 1);
    assert.equal(r.lines[0].unit, 'piece');
    assert.equal(r.legacySource, 'stock_link');
  });

  it('(c) a stockLink with NO unit is flagged, not migrated', async () => {
    const { v2 } = await seedIngredient('Loose tea');
    const mi = await MenuItem.create({
      restaurantId: RID, category: 'Test', name: 'Chai', price: 20,
      stockLink: { ingredientId: v2.legacyId, quantityPerSale: 1 },
    });
    const res = await mig.migrateRecipes(RID);
    assert.equal(res.created, 0);
    assert.equal(res.flagged.length, 1);
    assert.equal(res.flagged[0].reason, 'stock_link_missing_unit');
    assert.equal(res.flagged[0].ref, String(mi._id));
    assert.equal(await RecipeV2.countDocuments({ scope: 'item' }), 0);
  });

  it('(c2) a conditional PackagingRule now migrates onto the line, instead of being flagged', async () => {
    // Superseded by Task 4: a v2 line carries its own `when`, so this dish-scoped,
    // order-type-conditioned rule converts. `packaging_rule_conditional` no longer
    // fires for anything — see the 'conditioned packaging rules' suite below.
    const { v2 } = await seedIngredient('Waffle box');
    const mi = await MenuItem.create({ restaurantId: RID, category: 'Test', name: 'Waffle', price: 150 });
    await PackagingRule.create({
      restaurantId: RID, name: 'Waffle box rule', scope: 'dish', match: String(mi._id), active: true,
      orderTypeMatch: 'dine_in',
      items: [{ ingredientId: v2.legacyId, quantity: 1 }],
    });
    const res = await mig.migrateRecipes(RID);
    assert.equal(res.created, 1);
    assert.equal(res.flagged.length, 0);
    const r = await RecipeV2.findOne({ scope: 'item', match: String(mi._id) }).lean();
    assert.ok(r, 'the rule migrated instead of being refused');
    assert.equal(r.lines[0].when.orderType, 'dine_in');
    assert.equal(r.lines[0].when.variantKey, null);
  });

  it('(c3) a link whose ingredient never migrated is dropped, not flagged', async () => {
    const orphanIngId = new mongoose.Types.ObjectId();
    const mi = await MenuItem.create({ restaurantId: RID, category: 'Test', name: 'Ghost', price: 10 });
    await LegacyRecipe.create({
      restaurantId: RID, menuItemId: mi._id,
      ingredients: [{ ingredientId: orphanIngId, quantity: 5, unit: 'g' }],
    });
    const res = await mig.migrateRecipes(RID);
    assert.equal(res.created, 0);
    assert.equal(res.flagged.length, 0);
    assert.equal(res.dropped.length, 1);
    assert.equal(res.dropped[0].reason, 'ingredient_not_migrated');
  });

  it('(d) a modifier ingredientLink becomes scope: option keyed by label', async () => {
    const { v2 } = await seedIngredient('Cheese');
    await MenuItem.create({
      restaurantId: RID, category: 'Test', name: 'Burger', price: 120,
      modifierGroups: [{
        id: 'g1', name: 'Add-ons',
        options: [{
          id: 'o1', label: 'Extra cheese', price: 30,
          ingredientLink: { ingredientId: v2.legacyId, quantity: 30, unit: 'g' },
        }],
      }],
    });
    const res = await mig.migrateRecipes(RID);
    assert.equal(res.created, 1);
    const r = await RecipeV2.findOne({ scope: 'option' }).lean();
    assert.equal(r.match, 'Extra cheese');
    assert.equal(r.lines[0].qty, 30);
    assert.equal(r.legacySource, 'ingredient_link');
  });

  it('(e) a bill-scoped PackagingRule becomes scope: bill', async () => {
    const { v2 } = await seedIngredient('Tissue');
    await PackagingRule.create({
      restaurantId: RID, name: 'Tissue rule', scope: 'bill', active: true,
      items: [{ ingredientId: v2.legacyId, quantity: 1 }],
    });
    const res = await mig.migrateRecipes(RID);
    assert.equal(res.created, 1);
    const r = await RecipeV2.findOne({ scope: 'bill' }).lean();
    assert.equal(r.match, '');
    assert.equal(r.lines[0].qty, 1);
    assert.equal(r.legacySource, 'packaging_rule');
  });

  it('(f) a productionRecipe becomes scope: production keyed by the made ingredient', async () => {
    const { v2: component } = await seedIngredient('Coconut');
    const madeLegacy = await LegacyIngredient.create({
      restaurantId: RID, name: 'Chutney', unit: 'kg', currentStock: 0, kind: 'made',
      productionRecipe: { components: [{ ingredientId: component.legacyId, quantity: 2 }], batchYield: 5 },
    });
    await mig.migrateIngredients(RID);
    const madeV2 = await IngredientV2.findOne({ legacyId: madeLegacy._id }).lean();
    const res = await mig.migrateRecipes(RID);
    const r = await RecipeV2.findOne({ scope: 'production' }).lean();
    assert.ok(res.created >= 1);
    assert.equal(r.match, String(madeV2._id));
    assert.equal(r.yield, 5);
    assert.equal(r.lines[0].qty, 2);
    assert.equal(r.legacySource, 'production_recipe');
  });

  it('(h) a preparation-linked modifier option points at the migrated mix', async () => {
    const { v2: coconut } = await seedIngredient('Coconut');
    const prep = await LegacyPreparation.create({
      restaurantId: RID, name: 'Green chutney', yield: 10, isActive: true,
      ingredients: [{ ingredientId: coconut.legacyId, quantity: 500, unit: 'g' }],
    });
    await mig.migrateIngredients(RID);
    const mix = await IngredientV2.findOne({ legacyId: prep._id }).lean();
    await MenuItem.create({
      restaurantId: RID, category: 'Test', name: 'Idli', price: 60,
      modifierGroups: [{
        id: 'g1', name: 'Sides',
        options: [{ id: 'o1', label: 'Extra chutney', price: 15, preparationId: prep._id }],
      }],
    });

    await mig.migrateRecipes(RID);
    const r = await RecipeV2.findOne({ scope: 'option', match: 'Extra chutney' }).lean();
    assert.ok(r, 'a preparation-linked option must produce a rule');
    assert.equal(String(r.lines[0].ingredientId), String(mix._id), 'points at the migrated mix');
    assert.equal(r.lines[0].qty, 1);
    assert.equal(r.legacySource, 'preparation_link');
  });

  it('(i) a Preparation BOM becomes a production rule for the mix', async () => {
    const { v2: coconut } = await seedIngredient('Coconut');
    const prep = await LegacyPreparation.create({
      restaurantId: RID, name: 'Green chutney', yield: 10, isActive: true,
      ingredients: [{ ingredientId: coconut.legacyId, quantity: 500, unit: 'g' }],
    });
    await mig.migrateIngredients(RID);
    const mix = await IngredientV2.findOne({ legacyId: prep._id }).lean();

    await mig.migrateRecipes(RID);
    const r = await RecipeV2.findOne({ scope: 'production', match: String(mix._id) }).lean();
    assert.ok(r, 'a mix without a production rule can never be produced');
    assert.equal(r.yield, 10);
    assert.equal(r.lines[0].qty, 500);
    assert.equal(r.lines[0].unit, 'g');
    assert.equal(String(r.lines[0].ingredientId), String(coconut._id));
  });

  it('(g) is idempotent', async () => {
    const { v2 } = await seedIngredient('Batter');
    const mi = await MenuItem.create({ restaurantId: RID, category: 'Test', name: 'Dosa', price: 80 });
    await LegacyRecipe.create({
      restaurantId: RID, menuItemId: mi._id,
      ingredients: [{ ingredientId: v2.legacyId, quantity: 100, unit: 'g' }],
    });
    await mig.migrateRecipes(RID);
    const second = await mig.migrateRecipes(RID);
    assert.equal(second.created, 0);
    assert.equal(second.skipped, 1);
  });

  it('(j) an option that half-resolves converts, and records the lost line', async () => {
    const { v2: cheese } = await seedIngredient('Cheese');
    const orphanPrepId = new mongoose.Types.ObjectId(); // never migrated
    await MenuItem.create({
      restaurantId: RID, name: 'Sandwich', price: 100, category: 'Snacks',
      modifierGroups: [{
        id: 'g1', name: 'Add-ons',
        options: [{
          id: 'o1', label: 'Loaded', price: 40,
          preparationId: orphanPrepId,
          ingredientLink: { ingredientId: cheese.legacyId, quantity: 30, unit: 'g' },
        }],
      }],
    });

    const res = await mig.migrateRecipes(RID);
    const r = await RecipeV2.findOne({ scope: 'option', match: 'Loaded' }).lean();
    assert.ok(r, 'the resolvable half must still convert');
    assert.equal(r.lines.length, 1);
    assert.equal(String(r.lines[0].ingredientId), String(cheese._id));

    assert.equal(res.dropped.length, 0, 'a converted rule must not also count as dropped');
    assert.equal(res.partial.length, 1);
    assert.match(res.partial[0].detail, /1 of its 2 lines/);
  });

  it('(k) a dish with both a recipe and a packaging rule keeps BOTH lines', async () => {
    const { v2: flour } = await seedIngredient('Flour');
    const { v2: box } = await seedIngredient('Takeaway box');
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Cake', price: 200, category: 'Bakery' });
    await LegacyRecipe.create({
      restaurantId: RID, menuItemId: mi._id,
      ingredients: [{ ingredientId: flour.legacyId, quantity: 100, unit: 'g' }],
    });
    await PackagingRule.create({
      restaurantId: RID, name: 'Cake box', scope: 'dish', match: String(mi._id), active: true,
      items: [{ ingredientId: box.legacyId, quantity: 1 }],
    });

    const res = await mig.migrateRecipes(RID);
    const r = await RecipeV2.findOne({ scope: 'item', match: String(mi._id) }).lean();
    assert.equal(r.lines.length, 2, 'the packaging line must not vanish');
    const ids = r.lines.map((l) => String(l.ingredientId)).sort();
    assert.deepEqual(ids, [String(flour._id), String(box._id)].sort());
    assert.equal(res.converted, 2, 'two legacy links converted into one document');
    assert.equal(res.dropped.length, 0);
  });

  it('(l) a stockLink superseded by a deducting recipe is not converted, flagged or dropped', async () => {
    const { v2: batter } = await seedIngredient('Batter');
    const mi = await MenuItem.create({
      restaurantId: RID, name: 'Dosa', price: 90, category: 'Mains',
      stockLink: { ingredientId: batter.legacyId, quantityPerSale: 1 }, // no unit — would flag if counted
    });
    await LegacyRecipe.create({
      restaurantId: RID, menuItemId: mi._id,
      ingredients: [{ ingredientId: batter.legacyId, quantity: 100, unit: 'g' }],
    });

    const res = await mig.migrateRecipes(RID);
    assert.equal(res.converted, 1, 'only the recipe converts');
    assert.equal(res.flagged.length, 0, 'a link legacy never executes must not be flagged');
    assert.equal(res.dropped.length, 0);
  });

  it('(m) a preparation with no BOM yet is not treated as a loss', async () => {
    await LegacyPreparation.create({ restaurantId: RID, name: 'Empty mix', yield: 1, isActive: true });
    await mig.migrateIngredients(RID);
    const res = await mig.migrateRecipes(RID);
    assert.equal(res.dropped.length, 0, 'a placeholder mix is not a dropped link');
    assert.equal(res.converted, 0);
  });

  it('(n) a recipe that half-resolves converts, and records the lost lines', async () => {
    const { v2: flour } = await seedIngredient('Flour');
    const orphanA = new mongoose.Types.ObjectId();
    const orphanB = new mongoose.Types.ObjectId();
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Bread', price: 40, category: 'Bakery' });
    await LegacyRecipe.create({
      restaurantId: RID, menuItemId: mi._id,
      ingredients: [
        { ingredientId: flour.legacyId, quantity: 200, unit: 'g' },
        { ingredientId: orphanA, quantity: 5, unit: 'g' },
        { ingredientId: orphanB, quantity: 2, unit: 'g' },
      ],
    });

    const res = await mig.migrateRecipes(RID);
    const r = await RecipeV2.findOne({ scope: 'item', match: String(mi._id) }).lean();
    assert.equal(r.lines.length, 1, 'the resolvable line still converts');
    assert.equal(res.dropped.length, 0, 'a converted rule must not also count as dropped');
    assert.equal(res.partial.length, 1);
    assert.match(res.partial[0].detail, /2 of its 3 lines/);
  });

  const shake = (option) => MenuItem.create({
    restaurantId: RID, category: 'Shakes', name: 'Mango shake', price: 90,
    priceVariants: [{ key: 'small', label: 'Small', price: 90 }, { key: 'large', label: 'Large', price: 120 }],
    modifierGroups: [{ id: 'g1', name: 'Add-ons', options: [{ id: 'o1', price: 20, ...option }] }],
  });
  const shape = (r) => r.lines.map((l) => [String(l.ingredientId), l.qty, l.when?.variantKey ?? null]);

  it('(o) size-specific add-on links become size-conditioned option lines', async () => {
    const s = await seedIngredient('Small mango packet');
    const l = await seedIngredient('Large mango packet');
    await shake({ label: 'Mango', variantLinks: [
      { variantKey: 'small', ingredientId: s.legacy._id, quantity: 1, unit: 'kg' },
      { variantKey: 'large', ingredientId: l.legacy._id, quantity: 1, unit: 'kg' },
    ] });
    const res = await mig.migrateRecipes(RID);
    const r = await RecipeV2.findOne({ restaurantId: RID, scope: 'option', match: 'Mango' }).lean();
    assert.ok(r, 'an option with only variantLinks must not be skipped');
    assert.deepEqual(shape(r), [[String(s.v2._id), 1, 'small'], [String(l.v2._id), 1, 'large']]);
    assert.equal(res.partial.length, 0);
  });

  it('(p) variantLinks plus a generic link: sizes migrate, the generic link is reported not converted', async () => {
    const s = await seedIngredient('Small mango packet');
    const l = await seedIngredient('Large mango packet');
    const pulp = await seedIngredient('Mango pulp');
    await shake({
      label: 'Mango',
      ingredientLink: { ingredientId: pulp.legacy._id, quantity: 50, unit: 'g' },
      variantLinks: [
        { variantKey: 'small', ingredientId: s.legacy._id, quantity: 1, unit: 'kg' },
        { variantKey: 'large', ingredientId: l.legacy._id, quantity: 1, unit: 'kg' },
      ],
    });
    const res = await mig.migrateRecipes(RID);
    const r = await RecipeV2.findOne({ restaurantId: RID, scope: 'option', match: 'Mango' }).lean();
    assert.deepEqual(shape(r), [[String(s.v2._id), 1, 'small'], [String(l.v2._id), 1, 'large']]);
    assert.equal(res.partial.length, 1);
    assert.equal(res.partial[0].reason, 'option_generic_link_with_sizes');
    assert.equal(res.partial[0].ref, 'Mango');
  });

  it('(q) an option with no links of any kind is still skipped', async () => {
    await shake({ label: 'Less sugar' });
    const res = await mig.migrateRecipes(RID);
    assert.equal(await RecipeV2.countDocuments({ restaurantId: RID, scope: 'option' }), 0);
    assert.equal(res.partial.length, 0);
    assert.equal(res.dropped.length, 0);
  });

  it('(r) a sized link pointing at an unmigrated ingredient is dropped, the other size still converts', async () => {
    const l = await seedIngredient('Large mango packet');
    const orphan = new mongoose.Types.ObjectId();
    await shake({ label: 'Mango', variantLinks: [
      { variantKey: 'small', ingredientId: orphan, quantity: 1, unit: 'kg' },
      { variantKey: 'large', ingredientId: l.legacy._id, quantity: 1, unit: 'kg' },
    ] });
    const res = await mig.migrateRecipes(RID);
    const r = await RecipeV2.findOne({ restaurantId: RID, scope: 'option', match: 'Mango' }).lean();
    assert.ok(r, 'the resolvable size line still converts');
    assert.deepEqual(shape(r), [[String(l.v2._id), 1, 'large']], 'only the mapped size survived, correctly paired');
    assert.equal(res.partial.length, 1);
    assert.equal(res.partial[0].reason, 'ingredient_not_migrated');
  });

  it('(s) a generic link plus sizes that ALL fail to map is dropped, not falsely reported as "moved"', async () => {
    const pulp = await seedIngredient('Mango pulp');
    const orphanA = new mongoose.Types.ObjectId();
    const orphanB = new mongoose.Types.ObjectId();
    await shake({
      label: 'Mango',
      ingredientLink: { ingredientId: pulp.legacy._id, quantity: 50, unit: 'g' },
      variantLinks: [
        { variantKey: 'small', ingredientId: orphanA, quantity: 1, unit: 'kg' },
        { variantKey: 'large', ingredientId: orphanB, quantity: 1, unit: 'kg' },
      ],
    });
    const res = await mig.migrateRecipes(RID);
    assert.equal(await RecipeV2.countDocuments({ restaurantId: RID, scope: 'option', match: 'Mango' }), 0,
      'no size line converted, so no rule should exist');
    assert.ok(!res.partial.some((p) => p.reason === 'option_generic_link_with_sizes'),
      'nothing actually moved, so it must not claim size-specific stock moved');
    assert.equal(res.dropped.length, 1);
    assert.equal(res.dropped[0].ref, 'Mango');
  });

  describe('conditioned packaging rules', () => {
    it('(a) a variant-conditioned dish rule migrates onto the line', async () => {
      const { legacy: ing } = await seedIngredient('Small bowl');
      const mi = await MenuItem.create({ restaurantId: RID, category: 'Test', name: 'Bowl cake', price: 150 });
      await PackagingRule.create({
        restaurantId: RID, name: 'Bowl cake small', active: true, scope: 'dish', match: String(mi._id),
        variantMatch: 'small',
        items: [{ ingredientId: ing._id, quantity: 1 }],
      });

      await mig.migrateRecipes(RID);

      const rule = await RecipeV2.findOne({ restaurantId: RID, scope: 'item', match: String(mi._id) }).lean();
      assert.ok(rule, 'the rule migrated instead of being refused');
      assert.equal(rule.lines[0].when.variantKey, 'small');
      assert.equal(rule.lines[0].when.orderType, null);
    });

    it('(b) an order-type-conditioned dish rule migrates onto the line', async () => {
      const { legacy: ing } = await seedIngredient('Carry bag');
      const mi = await MenuItem.create({ restaurantId: RID, category: 'Test', name: 'Waffle', price: 150 });
      await PackagingRule.create({
        restaurantId: RID, name: 'Waffle carry bag', active: true, scope: 'dish', match: String(mi._id),
        orderTypeMatch: 'delivery',
        items: [{ ingredientId: ing._id, quantity: 1 }],
      });

      await mig.migrateRecipes(RID);

      const rule = await RecipeV2.findOne({ restaurantId: RID, scope: 'item', match: String(mi._id) }).lean();
      assert.equal(rule.lines[0].when.orderType, 'delivery');
    });

    it('(c) the condition is copied onto EVERY line the rule converts into', async () => {
      const { legacy: bowl } = await seedIngredient('Small bowl');
      const { legacy: lid } = await seedIngredient('Small lid');
      const mi = await MenuItem.create({ restaurantId: RID, category: 'Test', name: 'Bowl cake', price: 150 });
      await PackagingRule.create({
        restaurantId: RID, name: 'Bowl cake small kit', active: true, scope: 'dish', match: String(mi._id),
        variantMatch: 'small',
        items: [
          { ingredientId: bowl._id, quantity: 1 },
          { ingredientId: lid._id, quantity: 1 },
        ],
      });

      await mig.migrateRecipes(RID);

      const rule = await RecipeV2.findOne({ restaurantId: RID, scope: 'item', match: String(mi._id) }).lean();
      assert.equal(rule.lines.length, 2);
      assert.ok(rule.lines.every((l) => l.when.variantKey === 'small'));
    });

    it('(d) an unconditioned rule still migrates with no condition', async () => {
      const { legacy: ing } = await seedIngredient('Napkin');
      const mi = await MenuItem.create({ restaurantId: RID, category: 'Test', name: 'Anything', price: 10 });
      await PackagingRule.create({
        restaurantId: RID, name: 'Napkin rule', active: true, scope: 'dish', match: String(mi._id),
        items: [{ ingredientId: ing._id, quantity: 1 }],
      });

      await mig.migrateRecipes(RID);

      const rule = await RecipeV2.findOne({ restaurantId: RID, scope: 'item', match: String(mi._id) }).lean();
      assert.equal(rule.lines[0].when.orderType, null);
      assert.equal(rule.lines[0].when.variantKey, null);
    });

    it('(e) NOTHING is flagged packaging_rule_conditional any more', async () => {
      const { legacy: ing } = await seedIngredient('Small bowl');
      const mi = await MenuItem.create({ restaurantId: RID, category: 'Test', name: 'Bowl cake', price: 150 });
      await PackagingRule.create({
        restaurantId: RID, name: 'Bowl cake small counter', active: true, scope: 'dish', match: String(mi._id),
        variantMatch: 'small', orderTypeMatch: 'counter',
        items: [{ ingredientId: ing._id, quantity: 1 }],
      });

      const res = await mig.migrateRecipes(RID);
      assert.equal(
        (res.flagged || []).some((f) => f.reason === 'packaging_rule_conditional'), false,
      );
    });

    it('(f) a variant condition on a BILL rule still refuses — the model cannot hold it', async () => {
      const { legacy: ing } = await seedIngredient('Small bag');
      await PackagingRule.create({
        restaurantId: RID, name: 'Bill bag rule', active: true, scope: 'bill', match: '',
        variantMatch: 'small',
        items: [{ ingredientId: ing._id, quantity: 1 }],
      });

      const res = await mig.migrateRecipes(RID);
      assert.ok(
        (res.flagged || []).some((f) => f.reason === 'packaging_rule_variant_on_order_scope'),
        'refused with its own reason, not silently dropped and not migrated unconditionally',
      );
      assert.equal(await RecipeV2.countDocuments({ restaurantId: RID, scope: 'bill' }), 0,
        'the bill-scope rule must not have been created unconditionally');
    });

    it('(f2) a variant condition on an ORDER_TYPE rule also refuses — the guard is not bill-only', async () => {
      // Unreachable through the app today (packagingRule.controller.js nulls
      // variantMatch/orderTypeMatch whenever scope !== 'dish'), but the guard
      // checks `scope === 'bill' || scope === 'order_type'` and only the bill
      // half was pinned by a test — this closes that gap.
      const { legacy: ing } = await seedIngredient('Delivery bag');
      await PackagingRule.create({
        restaurantId: RID, name: 'Order-type variant rule', active: true, scope: 'order_type', match: 'delivery',
        variantMatch: 'small',
        items: [{ ingredientId: ing._id, quantity: 1 }],
      });

      const res = await mig.migrateRecipes(RID);
      assert.ok(
        (res.flagged || []).some((f) => f.reason === 'packaging_rule_variant_on_order_scope'),
        'a variant condition on an order_type rule must refuse the same as on a bill rule',
      );
      assert.equal(await RecipeV2.countDocuments({ restaurantId: RID, scope: 'order_type' }), 0,
        'the order_type-scope rule must not have been created unconditionally');
    });

    it('(h) an order-type condition on an ORDER_TYPE rule refuses — redundant with its own scope', async () => {
      // Also unreachable through the app today, for the same reason as (f2).
      // An order_type rule's `match` already names the order type, so a
      // line-level order-type condition on top of it can only be redundant or
      // a silent contradiction — RecipeSchema's validator rejects it, and the
      // migration must refuse it rather than let RecipeV2.create() throw
      // uncaught mid-run.
      const { legacy: ing } = await seedIngredient('Dine-in tray');
      await PackagingRule.create({
        restaurantId: RID, name: 'Order-type redundant rule', active: true, scope: 'order_type', match: 'delivery',
        orderTypeMatch: 'delivery',
        items: [{ ingredientId: ing._id, quantity: 1 }],
      });

      const res = await mig.migrateRecipes(RID);
      assert.ok(
        (res.flagged || []).some((f) => f.reason === 'packaging_rule_order_type_on_order_type'),
        'refused with its own reason, not silently dropped and not migrated unconditionally',
      );
      assert.equal(await RecipeV2.countDocuments({ restaurantId: RID, scope: 'order_type' }), 0,
        'the order_type-scope rule must not have been created unconditionally');
    });

    it('(h2) an order-type condition on a BILL rule refuses — legacy ran it unconditionally, v2 would not', async () => {
      // Unreachable through the app today (packagingRule.controller.js nulls
      // orderTypeMatch whenever scope !== 'dish'), same caveat as (f2)/(h).
      // But legacy packaging.service.js's `bill` branch never checks
      // orderTypeMatch at all — it always ran on every order type — while the
      // v2 engine DOES honour when.orderType uniformly (conditionHolds in
      // orderScopes.js). Migrating this value would silently narrow what an
      // outlet deducts, so the migration must refuse rather than guess.
      const { legacy: ing } = await seedIngredient('Takeaway bag');
      await PackagingRule.create({
        restaurantId: RID, name: 'Bill order-type rule', active: true, scope: 'bill', match: '',
        orderTypeMatch: 'delivery',
        items: [{ ingredientId: ing._id, quantity: 1 }],
      });

      const res = await mig.migrateRecipes(RID);
      assert.ok(
        (res.flagged || []).some((f) => f.reason === 'packaging_rule_order_type_on_bill'),
        'refused with its own reason, not silently narrowed to one order type',
      );
      assert.equal(await RecipeV2.countDocuments({ restaurantId: RID, scope: 'bill' }), 0,
        'the bill-scope rule must not have been created with a narrowing condition');
    });

    it('(g) the Radhe shape migrates whole: 36 conditioned dish rules', async () => {
      const mi = await MenuItem.create({ restaurantId: RID, category: 'Test', name: 'Bowl cake', price: 150 });
      for (let i = 0; i < 36; i += 1) {
        const { legacy: ing } = await seedIngredient(`Container ${i}`);
        await PackagingRule.create({
          restaurantId: RID, name: `Container rule ${i}`, active: true, scope: 'dish', match: String(mi._id),
          variantMatch: i % 2 === 0 ? 'small' : 'medium',
          items: [{ ingredientId: ing._id, quantity: 1 }],
        });
      }

      const res = await mig.migrateRecipes(RID);
      assert.equal((res.flagged || []).filter((f) => /packaging/.test(f.reason)).length, 0);

      // All 36 rules target the same (scope: 'item', match: mi._id) key, so they
      // must MERGE into one RecipeV2 document rather than the last write winning.
      const rule = await RecipeV2.findOne({ restaurantId: RID, scope: 'item', match: String(mi._id) }).lean();
      assert.equal(rule.lines.length, 36, 'every merged call must append, not replace');
      assert.equal(rule.lines.filter((l) => l.when.variantKey === 'small').length, 18);
      assert.equal(rule.lines.filter((l) => l.when.variantKey === 'medium').length, 18);
    });
  });
});

describe('migrateLedger', () => {
  let LegacyStockLog;

  before(async () => {
    LegacyStockLog = (await import('../models/StockLog.js')).default;
    // Required: mongodb-memory-server does not build indexes eagerly, and
    // StockLogV2 carries a partial unique index enforcing one opening_balance
    // row per ingredient. Without this, a regression that inserted before
    // deleting would slip through these tests unnoticed.
    await StockLogV2.syncIndexes();
  });

  beforeEach(async () => {
    await LegacyStockLog.deleteMany({});
  });

  it('(a) copies history and keeps the invariant', async () => {
    const legacy = await LegacyIngredient.create({
      restaurantId: RID, name: 'Rice', unit: 'kg', currentStock: 30,
    });
    await LegacyStockLog.create([
      { restaurantId: RID, ingredientId: legacy._id, type: 'purchase', quantity: 50 },
      { restaurantId: RID, ingredientId: legacy._id, type: 'consumption', quantity: -25 },
    ]);
    await mig.migrateIngredients(RID);
    const res = await mig.migrateLedger(RID);

    assert.equal(res.copied, 2);
    const inv = await svc.verifyLedgerInvariant(RID);
    assert.equal(inv.ok, true, JSON.stringify(inv.mismatches));

    const v2 = await IngredientV2.findOne({ legacyId: legacy._id }).lean();
    assert.equal(v2.stock, 30, 'stock is unchanged by ledger migration');
  });

  it('(b) rewrites the opening row to absorb the difference', async () => {
    const legacy = await LegacyIngredient.create({
      restaurantId: RID, name: 'Oil', unit: 'litre', currentStock: 10,
    });
    // History sums to 4, but live stock is 10 — the 6 difference is the true opening.
    await LegacyStockLog.create([
      { restaurantId: RID, ingredientId: legacy._id, type: 'purchase', quantity: 4 },
    ]);
    await mig.migrateIngredients(RID);
    await mig.migrateLedger(RID);

    const v2 = await IngredientV2.findOne({ legacyId: legacy._id }).lean();
    const rows = await StockLogV2.find({ ingredientId: v2._id }).lean();
    const opening = rows.find((r) => r.referenceType === 'opening_balance');
    assert.equal(opening.quantity, 6, 'opening absorbs stock minus history');
    const sum = rows.reduce((s, r) => s + r.quantity, 0);
    assert.equal(sum, 10);
  });

  it('(c) drops the opening row entirely when history already explains stock', async () => {
    const legacy = await LegacyIngredient.create({
      restaurantId: RID, name: 'Salt', unit: 'kg', currentStock: 5,
    });
    await LegacyStockLog.create([
      { restaurantId: RID, ingredientId: legacy._id, type: 'purchase', quantity: 5 },
    ]);
    await mig.migrateIngredients(RID);
    await mig.migrateLedger(RID);

    const v2 = await IngredientV2.findOne({ legacyId: legacy._id }).lean();
    const rows = await StockLogV2.find({ ingredientId: v2._id }).lean();
    assert.equal(rows.filter((r) => r.referenceType === 'opening_balance').length, 0);
    assert.equal(rows.reduce((s, r) => s + r.quantity, 0), 5);
  });

  it('(d) is idempotent', async () => {
    const legacy = await LegacyIngredient.create({
      restaurantId: RID, name: 'Tea', unit: 'kg', currentStock: 3,
    });
    await LegacyStockLog.create([
      { restaurantId: RID, ingredientId: legacy._id, type: 'purchase', quantity: 3 },
    ]);
    await mig.migrateIngredients(RID);
    await mig.migrateLedger(RID);
    const second = await mig.migrateLedger(RID);
    assert.equal(second.copied, 0);
    const inv = await svc.verifyLedgerInvariant(RID);
    assert.equal(inv.ok, true);
  });

  it('(e) history exceeding stock yields an adjustment, and is reported', async () => {
    const legacy = await LegacyIngredient.create({
      restaurantId: RID, name: 'Overdrawn', unit: 'kg', currentStock: 2,
    });
    // History claims a net +9 while stock says 2 — legacy data that disagrees
    // with itself, which is exactly what this migration has to survive.
    await LegacyStockLog.create([
      { restaurantId: RID, ingredientId: legacy._id, type: 'purchase', quantity: 12 },
      { restaurantId: RID, ingredientId: legacy._id, type: 'consumption', quantity: -3 },
    ]);
    await mig.migrateIngredients(RID);
    const res = await mig.migrateLedger(RID);

    assert.equal(res.negativeOpenings, 1, 'the shortfall must be reported, not silent');

    const v2 = await IngredientV2.findOne({ legacyId: legacy._id }).lean();
    const rows = await StockLogV2.find({ ingredientId: v2._id }).lean();
    const opening = rows.find((r) => r.referenceType === 'opening_balance');
    assert.equal(opening.quantity, -7, 'stock 2 minus history 9');
    assert.equal(opening.type, 'adjustment', 'a negative opening is a correction, not a purchase');

    // The invariant must still hold — a shortfall is recorded, not swallowed.
    const inv = await svc.verifyLedgerInvariant(RID);
    assert.equal(inv.ok, true, JSON.stringify(inv.mismatches));
    assert.equal(rows.reduce((s, r) => s + r.quantity, 0), 2);
  });

  it('(f) carries the legacy row\'s referenceType onto the copied row, only when present', async () => {
    const legacy = await LegacyIngredient.create({
      restaurantId: RID, name: 'Cancelled Rice', unit: 'kg', currentStock: 8,
    });
    await LegacyStockLog.create([
      { restaurantId: RID, ingredientId: legacy._id, type: 'purchase', quantity: 10 },
      { restaurantId: RID, ingredientId: legacy._id, type: 'adjustment', quantity: 1, referenceType: 'order_cancel' },
      { restaurantId: RID, ingredientId: legacy._id, type: 'consumption', quantity: -3 },
    ]);
    await mig.migrateIngredients(RID);
    await mig.migrateLedger(RID);

    const v2 = await IngredientV2.findOne({ legacyId: legacy._id }).lean();
    const rows = await StockLogV2.find({ ingredientId: v2._id, referenceType: 'migration' }).lean();

    const cancelRow = rows.find((r) => r.type === 'adjustment' && r.quantity === 1);
    assert.equal(cancelRow.legacyReferenceType, 'order_cancel');

    // The legacy consumption row above carries no referenceType at all — the
    // copy must not invent one.
    const consumptionRow = rows.find((r) => r.type === 'consumption');
    assert.equal(consumptionRow.legacyReferenceType, undefined, 'no legacy referenceType means none is stamped');

    // The idempotency/rollback key is untouched by this.
    assert.ok(rows.every((r) => r.referenceType === 'migration'));

    const inv = await svc.verifyLedgerInvariant(RID);
    assert.equal(inv.ok, true, JSON.stringify(inv.mismatches));
  });
});

describe('runMigration', () => {
  let LegacyStockLog, RecipeV2, MenuItem, LegacyRecipe, PackagingRule;

  before(async () => {
    LegacyStockLog = (await import('../models/StockLog.js')).default;
    RecipeV2 = (await import('../models/v2/Recipe.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    LegacyRecipe = (await import('../models/Recipe.js')).default;
    PackagingRule = (await import('../models/PackagingRule.js')).default;
  });

  beforeEach(async () => {
    await Promise.all([
      LegacyStockLog.deleteMany({}), RecipeV2.deleteMany({}),
      MenuItem.deleteMany({}), LegacyRecipe.deleteMany({}),
      // The 'conditioned packaging rules' suite (nested inside migrateRecipes)
      // is the last thing to run before this describe and leaves PackagingRule
      // documents behind — nothing runs after its last test to clean them up.
      // Without this, ruleCount.expected below silently counts leftover rules
      // from a completely different test.
      PackagingRule.deleteMany({}),
    ]);
  });

  it('(a) a clean outlet migrates and verifies', async () => {
    const legacy = await LegacyIngredient.create({
      restaurantId: RID, name: 'Batter', unit: 'kg', currentStock: 20,
    });
    const mi = await MenuItem.create({ restaurantId: RID, category: 'Test', name: 'Dosa', price: 80 });
    await LegacyRecipe.create({
      restaurantId: RID, menuItemId: mi._id,
      ingredients: [{ ingredientId: legacy._id, quantity: 100, unit: 'g' }],
    });

    const res = await mig.runMigration(RID);
    assert.equal(res.ok, true, JSON.stringify(res.verification));
    assert.equal(res.rolledBack, false);
    assert.equal(res.verification.checks.ledger.ok, true);
    assert.equal(res.verification.checks.ruleCount.ok, true);
    assert.equal(res.verification.checks.ruleCount.expected, 1);
    assert.equal(res.verification.checks.ruleCount.converted, 1);
  });

  it('(a2) a dangling ingredient reference does not abort the outlet', async () => {
    await LegacyIngredient.create({
      restaurantId: RID, name: 'Batter', unit: 'kg', currentStock: 20,
    });
    const mi = await MenuItem.create({ restaurantId: RID, category: 'Test', name: 'Ghost dosa', price: 80 });
    await LegacyRecipe.create({
      restaurantId: RID, menuItemId: mi._id,
      ingredients: [{ ingredientId: new mongoose.Types.ObjectId(), quantity: 100, unit: 'g' }],
    });

    const res = await mig.runMigration(RID);
    assert.equal(res.ok, true, 'one dropped link must not abort the migration');
    assert.equal(res.verification.checks.ruleCount.dropped, 1);
    assert.equal(res.verification.checks.ruleCount.converted, 0);
    assert.equal(res.verification.checks.ruleCount.expected, 1);
  });

  it('(b) a broken invariant aborts and rolls everything back', async () => {
    const legacy = await LegacyIngredient.create({
      restaurantId: RID, name: 'Ghee', unit: 'kg', currentStock: 5,
    });
    await mig.runMigration(RID);
    // Corrupt v2 stock behind the ledger, then re-run to force a failed verify.
    await IngredientV2.updateOne({ legacyId: legacy._id }, { $set: { stock: 999 } });

    const res = await mig.runMigration(RID);
    assert.equal(res.ok, false);
    assert.equal(res.rolledBack, true);
    assert.equal(await IngredientV2.countDocuments({ restaurantId: RID }), 0);
    assert.equal(await StockLogV2.countDocuments({ restaurantId: RID }), 0);
  });

  it('(c) rollback removes only this restaurant\'s v2 rows', async () => {
    const otherRid = new mongoose.Types.ObjectId();
    await LegacyIngredient.create({ restaurantId: RID, name: 'A', unit: 'kg', currentStock: 1 });
    await LegacyIngredient.create({ restaurantId: otherRid, name: 'B', unit: 'kg', currentStock: 1 });
    await mig.runMigration(RID);
    await mig.runMigration(otherRid);

    await mig.rollback(RID);
    assert.equal(await IngredientV2.countDocuments({ restaurantId: RID }), 0);
    assert.equal(await IngredientV2.countDocuments({ restaurantId: otherRid }), 1);
  });

  it('(d) the state that actually ships is verified after migrateLedger', async () => {
    await LegacyIngredient.create({
      restaurantId: RID, name: 'Shipped', unit: 'kg', currentStock: 9,
    });
    const res = await mig.runMigration(RID);
    assert.equal(res.ok, true);

    const fin = res.verification.checks.finalLedger;
    assert.ok(fin, 'the post-migrateLedger check must be recorded in the report');
    assert.equal(fin.ok, true);
    // Without this, a check that short-circuited on zero ingredients would pass
    // and prove nothing — the gate must have actually audited something.
    assert.ok(fin.checked >= 1, 'the final check must have audited real ingredients');
  });

  it('(o) runMigration refuses outright when the outlet is already live on v2', async () => {
    const Restaurant = (await import('../models/Restaurant.js')).default;
    const liveRid = (await Restaurant.create({
      name: 'Live Outlet',
      owner: {
        name: 'Live Owner', email: `live-${Date.now()}@example.com`,
        phone: '9999999999', passwordHash: 'x',
      },
      flags: { inventoryV2: true },
    }))._id;
    await LegacyIngredient.create({
      restaurantId: liveRid, name: 'Rice', unit: 'kg', currentStock: 5,
    });

    const res = await mig.runMigration(liveRid);
    assert.equal(res.ok, false);
    assert.equal(res.refused, true);
    assert.equal(res.rolledBack, false);
    assert.equal(await IngredientV2.countDocuments({ restaurantId: liveRid }), 0,
      'a refused run must not have written anything');
  });

  it('(p) a failed re-run does NOT delete rows that predate the invocation', async () => {
    const legacy = await LegacyIngredient.create({
      restaurantId: RID, name: 'Ghee', unit: 'kg', currentStock: 5,
    });
    await mig.runMigration(RID);
    // An organic ingredient the owner created after cutover — no legacy origin.
    await svc.createIngredient(RID, { name: 'Sugar', unit: 'kg', stock: 3 });
    // Drift the invariant so verification fails on the re-run.
    await IngredientV2.updateOne({ legacyId: legacy._id }, { $set: { stock: 999 } });

    const before = await IngredientV2.countDocuments({ restaurantId: RID });
    const res = await mig.runMigration(RID);
    assert.equal(res.ok, false);
    assert.equal(res.rolledBack, false, 'must not auto-roll-back over pre-existing rows');
    assert.ok(res.rollbackSkipped, 'the operator must be told why');
    assert.equal(await IngredientV2.countDocuments({ restaurantId: RID }), before,
      'nothing may be deleted');
  });
});
