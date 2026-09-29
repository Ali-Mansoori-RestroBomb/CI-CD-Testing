import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, IngredientV2, RecipeV2, mod;
const RID = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'servableTest' });
  IngredientV2 = (await import('../../models/v2/Ingredient.js')).default;
  RecipeV2 = (await import('../../models/v2/Recipe.js')).default;
  mod = await import('./servable.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await IngredientV2.deleteMany({});
  await RecipeV2.deleteMany({});
});

describe('servableFromLines', () => {
  it('(a) converts units — 200 g against a 2 kg ingredient yields 10, not 0', async () => {
    const id = new mongoose.Types.ObjectId();
    const map = new Map([[String(id), { stock: 2, unit: 'kg', isActive: true }]]);
    const n = mod.servableFromLines([{ ingredientId: id, qty: 200, unit: 'g' }], map);
    assert.equal(n, 10, 'this is the 1000x bug the legacy read model has');
  });

  it('(b) takes the minimum across lines', async () => {
    const a = new mongoose.Types.ObjectId();
    const b = new mongoose.Types.ObjectId();
    const map = new Map([
      [String(a), { stock: 1, unit: 'kg', isActive: true }],   // 5 portions
      [String(b), { stock: 0.3, unit: 'kg', isActive: true }], // 3 portions
    ]);
    const n = mod.servableFromLines(
      [{ ingredientId: a, qty: 200, unit: 'g' }, { ingredientId: b, qty: 100, unit: 'g' }],
      map,
    );
    assert.equal(n, 3);
  });

  it('(c) a missing or inactive ingredient yields 0', async () => {
    const a = new mongoose.Types.ObjectId();
    const b = new mongoose.Types.ObjectId();
    assert.equal(mod.servableFromLines([{ ingredientId: a, qty: 1 }], new Map()), 0);
    const map = new Map([[String(b), { stock: 99, unit: 'kg', isActive: false }]]);
    assert.equal(mod.servableFromLines([{ ingredientId: b, qty: 1 }], map), 0);
  });

  it('(d) resolves a per-variant quantity', async () => {
    const id = new mongoose.Types.ObjectId();
    const map = new Map([[String(id), { stock: 1, unit: 'kg', isActive: true }]]);
    const line = {
      ingredientId: id, qty: 200, unit: 'g',
      variants: [{ key: 'half', label: 'Half', qty: 100 }],
    };
    assert.equal(mod.servableFromLines([line], map), 5, 'base qty when no variant');
    assert.equal(mod.servableFromLines([line], map, { variantKey: 'half' }), 10);
  });

  it('(e) a zero or negative per-unit line is ignored, not treated as sold out', async () => {
    const a = new mongoose.Types.ObjectId();
    const b = new mongoose.Types.ObjectId();
    const map = new Map([
      [String(a), { stock: 5, unit: 'kg', isActive: true }],
      [String(b), { stock: 5, unit: 'kg', isActive: true }],
    ]);
    // A garbage 0-quantity row must not force the dish sold out.
    const n = mod.servableFromLines(
      [{ ingredientId: a, qty: 1, unit: 'kg' }, { ingredientId: b, qty: 0, unit: 'kg' }],
      map,
    );
    assert.equal(n, 5);
  });

  it('(f) no lines at all yields 0, not Infinity', async () => {
    assert.equal(mod.servableFromLines([], new Map()), 0);
  });
});

describe('servableAnyVariant', () => {
  it('(j) over-deducted stock reads none, on the sized path AND the plain one', async () => {
    // Stock really can go negative — a punch that outran a stock-take, a correction
    // entered the wrong way round. "How many can I still serve" has no answer below
    // none, and this is the number the inventory page prints, so a dish 5 kg in the
    // hole must not read "-50 svg". The sized path already clamped (it folds from
    // best = 0); the plain path returned the raw ratio, and the two disagreeing on
    // the same screen was the actual defect.
    const id = new mongoose.Types.ObjectId();
    const map = new Map([[String(id), { stock: -5, unit: 'kg', isActive: true }]]);

    const plain = [{ ingredientId: id, qty: 100, unit: 'g' }];
    assert.equal(mod.servableFromLines(plain, map), -50, 'the raw ratio is unchanged');
    assert.equal(mod.servableAnyVariant(plain, map), 0, 'the dish-level answer is none');

    const sized = [{
      ingredientId: id, qty: 100, unit: 'g',
      variants: [{ key: 'half', label: 'Half', qty: 60 }],
    }];
    assert.equal(mod.servableAnyVariant(sized, map), 0, 'and the sized path agrees');
  });

  it('(k) says WHICH size the count is in, because the fold is an upper bound', async () => {
    // The number is the best size still cookable, so on a sized dish it errs high.
    // A screen that prints it has to be able to print what it is about.
    const id = new mongoose.Types.ObjectId();
    const map = new Map([[String(id), { stock: 0.26, unit: 'kg', isActive: true }]]);
    const lines = [{
      ingredientId: id, qty: 100, unit: 'g',
      variants: [
        { key: 'half', label: 'Half', qty: 60 },
        { key: 'full', label: 'Full', qty: 100 },
      ],
    }];
    assert.deepEqual(
      mod.servableAnyVariantDetail(lines, map),
      { portions: 4, variant: { variantKey: 'half', variantLabel: 'Half' } },
      '260 g is four Halves or two Fulls — four, and say Half',
    );

    // Nothing cookable in any size: there is no size the count is "about".
    const empty = new Map([[String(id), { stock: 0.01, unit: 'kg', isActive: true }]]);
    assert.deepEqual(
      mod.servableAnyVariantDetail(lines, empty), { portions: 0, variant: null },
    );

    // A dish with no sizes has nothing to qualify.
    assert.deepEqual(
      mod.servableAnyVariantDetail([{ ingredientId: id, qty: 100, unit: 'g' }], map),
      { portions: 2, variant: null },
    );
  });
});

describe('servable', () => {
  it('(g) reads the item-scope rule and its ingredients', async () => {
    const ing = await IngredientV2.create({
      restaurantId: RID, name: 'Batter', unit: 'kg', stock: 2,
    });
    const menuItemId = new mongoose.Types.ObjectId();
    await RecipeV2.create({
      restaurantId: RID, scope: 'item', match: String(menuItemId),
      lines: [{ ingredientId: ing._id, qty: 200, unit: 'g' }],
    });
    assert.equal(await mod.servable(RID, menuItemId), 10);
  });

  it('(h) an item with no rule is unconstrained, not sold out', async () => {
    const n = await mod.servable(RID, new mongoose.Types.ObjectId());
    assert.equal(n, Infinity, 'no recipe means stock does not gate this dish');
  });

  it('(i) a rule that exists but has no lines yields 0, not Infinity', async () => {
    const menuItemId = new mongoose.Types.ObjectId();
    await RecipeV2.create({
      restaurantId: RID, scope: 'item', match: String(menuItemId), lines: [],
    });
    // Distinct from (h): there IS a rule here. An empty rule can serve nothing,
    // whereas a missing rule means stock does not gate the dish at all. The
    // brief's original code collapsed both into Infinity.
    assert.equal(await mod.servable(RID, menuItemId), 0);
  });
});

describe('servableFromLines with conditions', () => {
  const ing = (id, stock, unit = 'piece') => [String(id), { stock, unit, isActive: true }];

  it('(a) a channel-conditioned line NEVER constrains — a takeaway box must not darken a dine-in menu', () => {
    const cake = new mongoose.Types.ObjectId();
    const box = new mongoose.Types.ObjectId();
    const map = new Map([ing(cake, 10, 'kg'), ing(box, 0)]);   // boxes are OUT

    const n = mod.servableFromLines([
      { ingredientId: cake, qty: 1, unit: 'kg' },
      { ingredientId: box, qty: 1, unit: 'piece', when: { orderType: 'counter' } },
    ], map);

    assert.equal(n, 10, 'the dish is still sellable to someone eating in');
  });

  it('(b) an unconditioned line still constrains — the property that must not regress', () => {
    const cake = new mongoose.Types.ObjectId();
    const box = new mongoose.Types.ObjectId();
    const map = new Map([ing(cake, 10, 'kg'), ing(box, 0)]);

    const n = mod.servableFromLines([
      { ingredientId: cake, qty: 1, unit: 'kg' },
      { ingredientId: box, qty: 1, unit: 'piece' },
    ], map);

    assert.equal(n, 0, 'no condition means it always applies, so out of boxes means sold out');
  });

  it('(c) a size-conditioned line constrains only that size', () => {
    const cake = new mongoose.Types.ObjectId();
    const smallBowl = new mongoose.Types.ObjectId();
    const map = new Map([ing(cake, 10, 'kg'), ing(smallBowl, 0)]);
    const lines = [
      { ingredientId: cake, qty: 1, unit: 'kg' },
      { ingredientId: smallBowl, qty: 1, unit: 'piece', when: { variantKey: 'small' } },
    ];

    assert.equal(mod.servableFromLines(lines, map, { variantKey: 'small' }), 0, 'no small bowls, no Smalls');
    assert.equal(mod.servableFromLines(lines, map, { variantKey: 'large' }), 10, 'Larges are unaffected');
  });

  it('(d) a size-conditioned line does not constrain an unsized ask', () => {
    const cake = new mongoose.Types.ObjectId();
    const smallBowl = new mongoose.Types.ObjectId();
    const map = new Map([ing(cake, 10, 'kg'), ing(smallBowl, 0)]);

    const n = mod.servableFromLines([
      { ingredientId: cake, qty: 1, unit: 'kg' },
      { ingredientId: smallBowl, qty: 1, unit: 'piece', when: { variantKey: 'small' } },
    ], map, {});

    assert.equal(n, 10);
  });

  it('(e) a missing ingredient on a NON-applying line does not force zero', () => {
    // The early `return 0` for a missing ingredient must come after the
    // condition check, or a deleted takeaway box would darken every channel.
    const cake = new mongoose.Types.ObjectId();
    const map = new Map([ing(cake, 10, 'kg')]);   // the box is not in the map at all

    const n = mod.servableFromLines([
      { ingredientId: cake, qty: 1, unit: 'kg' },
      { ingredientId: new mongoose.Types.ObjectId(), qty: 1, unit: 'piece', when: { orderType: 'counter' } },
    ], map);

    assert.equal(n, 10);
  });
});

describe('variantDescriptors + servableAnyVariantDetail — the Radhe shape', () => {
  // Radhe's real rules: no line anywhere declares `variants[]`. The only size
  // signal is `when.variantKey` on the packaging lines (Small Bowl / Medium
  // Bowl). Whether that reaches the fold must not depend on some unrelated
  // line happening to carry a `variants[]` array — that is an accident of
  // which dish the legacy migration mapped `variantQuantities` for, not a
  // decision about the size itself.
  const ing = (id, stock, unit = 'piece') => [String(id), { stock, unit, isActive: true }];

  function radheLines({ withUnrelatedVariants = false } = {}) {
    const cake = new mongoose.Types.ObjectId();
    const small = new mongoose.Types.ObjectId();
    const medium = new mongoose.Types.ObjectId();
    const foodLine = {
      ingredientId: cake, qty: 1, unit: 'kg',
      ...(withUnrelatedVariants
        ? { variants: [{ key: 'small', label: 'Small' }, { key: 'medium', label: 'Medium' }] }
        : {}),
    };
    return {
      cake, small, medium,
      lines: [
        foodLine,
        { ingredientId: small, qty: 1, unit: 'piece', when: { variantKey: 'small' } },
        { ingredientId: medium, qty: 1, unit: 'piece', when: { variantKey: 'medium' } },
      ],
    };
  }

  it('(l) with no variants[] anywhere, both bowl sizes out of stock darkens the dish', () => {
    const { cake, small, medium, lines } = radheLines();
    const map = new Map([ing(cake, 10, 'kg'), ing(small, 0), ing(medium, 0)]);

    assert.deepEqual(mod.servableAnyVariantDetail(lines, map), { portions: 0, variant: null });
  });

  it('(m) with no variants[] anywhere, ONE size still in stock keeps the dish available', () => {
    const { cake, small, medium, lines } = radheLines();
    // Small bowls are out, Medium bowls are not — the dish must stay
    // available, sellable as a Medium.
    const map = new Map([ing(cake, 10, 'kg'), ing(small, 0), ing(medium, 5)]);

    const detail = mod.servableAnyVariantDetail(lines, map);
    assert.equal(detail.portions, 5, 'the fold picks the size that is actually cookable');
    assert.equal(detail.variant.variantKey, 'medium');
  });

  it('(n) an unrelated line declaring variants[] changes NEITHER answer — the inconsistency this fixes', () => {
    // Same two scenarios as (l) and (m), except the food line ALSO happens to
    // carry a variants[] array (as it would post-migration for a dish whose
    // legacy recipe had per-size quantities). Before the fix, this alone
    // flipped the dish from available to unavailable and back — an accident
    // of data shape, not a decision. If it regresses, this assertion fails.
    const bothOut = radheLines({ withUnrelatedVariants: true });
    const mapBothOut = new Map([ing(bothOut.cake, 10, 'kg'), ing(bothOut.small, 0), ing(bothOut.medium, 0)]);
    assert.deepEqual(
      mod.servableAnyVariantDetail(bothOut.lines, mapBothOut),
      { portions: 0, variant: null },
    );

    const oneIn = radheLines({ withUnrelatedVariants: true });
    const mapOneIn = new Map([ing(oneIn.cake, 10, 'kg'), ing(oneIn.small, 0), ing(oneIn.medium, 5)]);
    const detail = mod.servableAnyVariantDetail(oneIn.lines, mapOneIn);
    assert.equal(detail.portions, 5);
    assert.equal(detail.variant.variantKey, 'medium');
  });
});
