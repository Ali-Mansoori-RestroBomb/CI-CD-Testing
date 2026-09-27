import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, MenuItem, Recipe, coverage;
const RID = new mongoose.Types.ObjectId();
const CAT = 'Drinks';   // MenuItem.category is a String, not a ref

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'recipeCoverageTest' });
  MenuItem = (await import('../../models/MenuItem.js')).default;
  Recipe = (await import('../../models/v2/Recipe.js')).default;
  coverage = await import('./recipeCoverage.js');
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await MenuItem.deleteMany({}); await Recipe.deleteMany({}); });

const dish = (name, extra = {}) => MenuItem.create({
  restaurantId: RID, name, price: 100, category: CAT, ...extra,
});

describe('coverageFor', () => {
  it('reports a dish with no rule at all as uncovered', async () => {
    const d = await dish('Water Bottle');
    const res = await coverage.coverageFor(RID);
    assert.equal(res.covered, 0);
    assert.deepEqual(res.uncovered.map((u) => String(u.menuItemId)), [String(d._id)]);
    assert.equal(res.uncovered[0].name, 'Water Bottle');
    assert.equal(res.uncovered[0].category, 'Drinks');
  });

  it('counts an item rule as coverage', async () => {
    const d = await dish('Latte');
    await Recipe.create({ restaurantId: RID, scope: 'item', match: String(d._id), lines: [] });
    const res = await coverage.coverageFor(RID);
    assert.equal(res.covered, 1);
    assert.deepEqual(res.uncovered, []);
  });

  it('counts a CATEGORY rule as coverage for every dish in it', async () => {
    await dish('Espresso');
    await dish('Cortado');
    await Recipe.create({ restaurantId: RID, scope: 'category', match: CAT, lines: [] });
    const res = await coverage.coverageFor(RID);
    assert.equal(res.covered, 2);
    assert.deepEqual(res.uncovered, []);
  });

  it('does NOT count option, bill or order_type rules as dish coverage', async () => {
    // These fire on modifiers and once per order. A dish whose only "rule" is a
    // carry bag still consumes nothing when it sells, which is the whole point
    // of this screen.
    //
    // Two of the five rules below collide with this dish's own identity ON
    // PURPOSE: the `bill` rule's match equals the dish's CATEGORY, and one
    // `option` rule's match equals the dish's own ID. The implementation
    // filters scope in two places — the Mongo `scope: { $in: ['item',
    // 'category'] }` and the JS `.filter((r) => r.scope === 'item' | ...)` —
    // and for this fixture they are redundant, not independent: none of the
    // five rules below are scope item/category, so the Mongo query already
    // returns zero rows and the JS filter runs over an already-empty set,
    // where its own correctness can't be observed. Dropping either safeguard
    // ALONE still leaves this test green; only dropping BOTH together — so a
    // wrong-scope rule survives all the way into `byCategory`/`byItem` — flips
    // Sandwich to covered and fails it. This test proves the combined
    // behaviour holds, not which one of the two layers is doing the work; a
    // fixture that could tell them apart would need one layer to matter while
    // the other is provably absent, which two filters over the identical
    // scope set, applied in series, cannot produce.
    const d = await dish('Sandwich');
    await Recipe.create({ restaurantId: RID, scope: 'option', match: 'Extra cheese', lines: [] });
    await Recipe.create({ restaurantId: RID, scope: 'option', match: String(d._id), lines: [] });
    await Recipe.create({ restaurantId: RID, scope: 'bill', match: '', lines: [] });
    await Recipe.create({ restaurantId: RID, scope: 'bill', match: CAT, lines: [] });
    await Recipe.create({ restaurantId: RID, scope: 'order_type', match: 'delivery', lines: [] });
    const res = await coverage.coverageFor(RID);
    assert.equal(res.covered, 0);
    assert.deepEqual(res.uncovered.map((u) => u.name), ['Sandwich']);
  });

  it('ignores another outlet entirely', async () => {
    const OTHER = new mongoose.Types.ObjectId();
    await MenuItem.create({ restaurantId: OTHER, name: 'Not ours', price: 10, category: CAT });
    await dish('Ours');
    const res = await coverage.coverageFor(RID);
    assert.deepEqual(res.uncovered.map((u) => u.name), ['Ours']);
  });

  // No "skips inactive dishes" test: MenuItem has no isActive/archived field
  // (checked server/src/models/MenuItem.js — no such path exists, and
  // Mongoose strict mode silently drops unknown fields on create/save rather
  // than persisting them — confirmed empirically: creating a MenuItem with
  // `isActive: false` and reading it back, both via the Mongoose model and
  // via a raw collection.findOne, shows the field is simply absent). A dish
  // that's merely 86'd (`isAvailable: false`) IS still a normal row here and
  // is deliberately still counted (see the comment above coverageFor), so
  // there is nothing to cover on that axis either. The one thing that does
  // remove a row is menu.controller.js's deleteItem, which hard-deletes via
  // findOneAndDelete — a deleted dish is simply gone, which coverageFor's
  // plain `{ restaurantId }` query already can't see.
});

describe('size warnings', () => {
  const sized = (name, category, keys) => MenuItem.create({
    restaurantId: RID, name, category, price: 100,
    priceVariants: keys.map((k) => ({ key: k, label: k, price: 100 })),
  });
  const line = (extra = {}) => ({ ingredientId: new mongoose.Types.ObjectId(), qty: 1, unit: 'piece', ...extra });

  it('flags a sized dish whose rules ignore size', async () => {
    const d = await sized('Latte', 'Coffee', ['small', 'large']);
    await Recipe.create({ restaurantId: RID, scope: 'item', match: String(d._id), lines: [line()] });
    const out = await coverage.coverageFor(RID);
    assert.deepEqual(out.sizeBlind.map((x) => [x.name, x.sizes]), [['Latte', ['small', 'large']]]);
  });

  it('names sizes by their menu labels and points at the rule that covers the dish', async () => {
    const d = await MenuItem.create({
      restaurantId: RID, name: 'Latte', category: 'Coffee', price: 100,
      priceVariants: [{ key: 'sm', label: 'Small', price: 100 }, { key: 'half_plate', label: 'Half plate', price: 150 }],
    });
    await Recipe.create({ restaurantId: RID, scope: 'item', match: String(d._id), lines: [line()] });
    await Recipe.create({ restaurantId: RID, scope: 'category', match: 'Coffee', lines: [line()] });
    const [x] = (await coverage.coverageFor(RID)).sizeBlind;
    assert.deepEqual(x.sizes, ['Small', 'Half plate']);
    assert.deepEqual(x.sizeKeys, ['sm', 'half_plate']);
    // the dish's own rule wins — opening the category rule instead would add a
    // second set of cups on top of the item rule's
    assert.deepEqual(x.rule, { scope: 'item', match: String(d._id) });
  });

  it('points at the category rule when the dish has no rule of its own', async () => {
    await sized('Latte', 'Coffee', ['small', 'large']);
    await Recipe.create({ restaurantId: RID, scope: 'category', match: 'Coffee', lines: [line()] });
    const [x] = (await coverage.coverageFor(RID)).sizeBlind;
    assert.deepEqual(x.rule, { scope: 'category', match: 'Coffee' });
  });

  it('does not flag it once any rule line varies by size — item or category', async () => {
    const d = await sized('Latte', 'Coffee', ['small', 'large']);
    await Recipe.create({ restaurantId: RID, scope: 'item', match: String(d._id), lines: [line()] });
    await Recipe.create({ restaurantId: RID, scope: 'category', match: 'Coffee', lines: [line({ when: { variantKey: 'large' } })] });
    const out = await coverage.coverageFor(RID);
    assert.deepEqual(out.sizeBlind, []);
  });

  it('channel and AC price keys are not sizes', async () => {
    const d = await sized('Thali', 'Mains', ['dinein', 'takeaway', 'ac', 'non_ac']);
    await Recipe.create({ restaurantId: RID, scope: 'item', match: String(d._id), lines: [line()] });
    assert.deepEqual((await coverage.coverageFor(RID)).sizeBlind, []);
  });

  it('flags a size the menu no longer sells', async () => {
    const d = await sized('Latte', 'Coffee', ['small', 'big']);
    await Recipe.create({ restaurantId: RID, scope: 'item', match: String(d._id), lines: [
      line({ when: { variantKey: 'large' } }),
      line({ variants: [{ key: 'small', label: 'Small', qty: 1 }, { key: 'large', label: 'Large', qty: 2 }] }),
    ] });
    const out = await coverage.coverageFor(RID);
    assert.deepEqual(out.staleSizeKeys, [{ scope: 'item', match: String(d._id), key: 'large' }]);
  });

  it('an AC/non-AC keyed line on a zone-priced dish is live, not stale', async () => {
    const d = await sized('Thali', 'Mains', ['ac', 'non_ac']);
    await Recipe.create({ restaurantId: RID, scope: 'item', match: String(d._id), lines: [
      line({ when: { variantKey: 'ac' } }),
    ] });
    const out = await coverage.coverageFor(RID);
    assert.deepEqual(out.staleSizeKeys, []);
  });

  it('an add-on rule keyed on a size no carrying dish sells is stale', async () => {
    await MenuItem.create({
      restaurantId: RID, name: 'Mango shake', category: 'Shakes', price: 90,
      priceVariants: [{ key: 'small', label: 'Small', price: 90 }, { key: 'large', label: 'Large', price: 120 }],
      modifierGroups: [{ id: 'g', name: 'Add-ons', options: [{ id: 'o', label: 'Extra scoop', price: 30 }] }],
    });
    await Recipe.create({ restaurantId: RID, scope: 'option', match: 'Extra scoop', lines: [
      line({ when: { variantKey: 'large' } }),
      line({ when: { variantKey: 'jumbo' } }),
    ] });
    const out = await coverage.coverageFor(RID);
    assert.deepEqual(out.staleSizeKeys, [{ scope: 'option', match: 'Extra scoop', key: 'jumbo' }]);
  });

  it('a variants[] entry whose key is gone but whose label matches a sold size still resolves — not stale', async () => {
    // resolveLineQuantity falls back to a case-insensitive label match, so an
    // order for the renamed-key "Large" still picks this qty.
    const d = await MenuItem.create({
      restaurantId: RID, name: 'Latte', category: 'Coffee', price: 100,
      priceVariants: [{ key: 'sm', label: 'Small', price: 100 }, { key: 'lg', label: 'Large', price: 150 }],
    });
    await Recipe.create({ restaurantId: RID, scope: 'item', match: String(d._id), lines: [
      line({ variants: [{ key: 'sm', label: 'Small', qty: 1 }, { key: 'large', label: 'large ', qty: 2 }] }),
    ] });
    const out = await coverage.coverageFor(RID);
    assert.deepEqual(out.staleSizeKeys, []);
  });

  it('when.variantKey has no label fallback — a gone key is stale even if a sold size shares its label', async () => {
    const d = await MenuItem.create({
      restaurantId: RID, name: 'Latte', category: 'Coffee', price: 100,
      priceVariants: [{ key: 'sm', label: 'Small', price: 100 }, { key: 'lg', label: 'Large', price: 150 }],
    });
    await Recipe.create({ restaurantId: RID, scope: 'item', match: String(d._id), lines: [
      line({ when: { variantKey: 'Large' } }),
    ] });
    const out = await coverage.coverageFor(RID);
    assert.deepEqual(out.staleSizeKeys, [{ scope: 'item', match: String(d._id), key: 'Large' }]);
  });
});
