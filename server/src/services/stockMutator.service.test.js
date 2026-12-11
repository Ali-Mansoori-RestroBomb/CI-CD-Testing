import { describe, it, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import {
  computeMaxServable,
  sourceToLogType,
  sourceToReferenceType,
  updateIngredientStock,
  recomputeAvailability,
} from './stockMutator.service.js';
import Ingredient from '../models/Ingredient.js';
import Recipe from '../models/Recipe.js';
import MenuItem from '../models/MenuItem.js';
import StockLog from '../models/StockLog.js';
import Restaurant from '../models/Restaurant.js';

function ingMapOf(entries) {
  return new Map(Object.entries(entries).map(([id, v]) => [id, v]));
}

describe('computeMaxServable', () => {
  it('returns min capacity across recipe ingredients', () => {
    const recipe = [
      { ingredientId: 'a', quantity: 2 },
      { ingredientId: 'b', quantity: 1 },
    ];
    const ings = ingMapOf({
      a: { currentStock: 10 }, // 5 servings
      b: { currentStock: 3 },  // 3 servings
    });
    assert.equal(computeMaxServable(recipe, ings), 3);
  });

  it('floors fractional capacity (cannot serve partial portion)', () => {
    const recipe = [{ ingredientId: 'a', quantity: 3 }];
    const ings = ingMapOf({ a: { currentStock: 7 } }); // 2.33 → 2
    assert.equal(computeMaxServable(recipe, ings), 2);
  });

  it('returns 0 when any ingredient is missing', () => {
    const recipe = [
      { ingredientId: 'a', quantity: 1 },
      { ingredientId: 'missing', quantity: 1 },
    ];
    const ings = ingMapOf({ a: { currentStock: 100 } });
    assert.equal(computeMaxServable(recipe, ings), 0);
  });

  it('returns 0 when any ingredient is inactive', () => {
    const recipe = [
      { ingredientId: 'a', quantity: 1 },
      { ingredientId: 'b', quantity: 1 },
    ];
    const ings = ingMapOf({
      a: { currentStock: 100 },
      b: { currentStock: 100, isActive: false },
    });
    assert.equal(computeMaxServable(recipe, ings), 0);
  });

  it('returns 0 when stock is zero', () => {
    const recipe = [{ ingredientId: 'a', quantity: 1 }];
    const ings = ingMapOf({ a: { currentStock: 0 } });
    assert.equal(computeMaxServable(recipe, ings), 0);
  });

  it('skips zero-quantity recipe rows instead of forcing sold-out', () => {
    // A recipe row with perUnit=0 is garbage — ignore it rather than treat as sold-out.
    const recipe = [
      { ingredientId: 'a', quantity: 0 },
      { ingredientId: 'b', quantity: 1 },
    ];
    const ings = ingMapOf({
      a: { currentStock: 0 },
      b: { currentStock: 5 },
    });
    assert.equal(computeMaxServable(recipe, ings), 5);
  });

  it('handles empty recipe (infinity → 0)', () => {
    // Fully empty recipe has no constraint — callers should treat this as "unknown", not "sold-out".
    // The current impl returns 0 (Infinity is coerced) which is acceptable since no real recipe is empty.
    const recipe = [];
    const ings = ingMapOf({});
    assert.equal(computeMaxServable(recipe, ings), 0);
  });

  it('handles undefined ingredients array', () => {
    assert.equal(computeMaxServable(undefined, ingMapOf({})), 0);
  });
});

describe('sourceToLogType', () => {
  it('maps order → consumption', () => {
    assert.equal(sourceToLogType('order'), 'consumption');
  });
  it('maps preparation → production', () => {
    assert.equal(sourceToLogType('preparation'), 'production');
  });
  it('maps purchase_order → purchase', () => {
    assert.equal(sourceToLogType('purchase_order'), 'purchase');
  });
  it('maps waste_log → waste', () => {
    assert.equal(sourceToLogType('waste_log'), 'waste');
  });
  it('maps daily_stock/stock_take/manual → adjustment', () => {
    assert.equal(sourceToLogType('daily_stock'), 'adjustment');
    assert.equal(sourceToLogType('stock_take'), 'adjustment');
    assert.equal(sourceToLogType('manual'), 'adjustment');
  });
  it('defaults to adjustment for unknown sources', () => {
    assert.equal(sourceToLogType('something-else'), 'adjustment');
  });
});

describe('sourceToReferenceType', () => {
  it('maps each source to its collection type', () => {
    assert.equal(sourceToReferenceType('order'), 'order');
    assert.equal(sourceToReferenceType('preparation'), 'preparation');
    assert.equal(sourceToReferenceType('purchase_order'), 'purchase_order');
    assert.equal(sourceToReferenceType('waste_log'), 'waste_log');
    assert.equal(sourceToReferenceType('daily_stock'), 'daily_stock');
    assert.equal(sourceToReferenceType('stock_take'), 'stock_take');
    assert.equal(sourceToReferenceType('manual'), 'manual');
  });
});

// ──────────────────────────────────────────────────────────────────────────
// updateIngredientStock — central Phase A mutator integration tests
// Mongoose models are plain objects, so mock.method() works on them directly.
// ──────────────────────────────────────────────────────────────────────────

const RID = new mongoose.Types.ObjectId().toString();
const ING1 = new mongoose.Types.ObjectId().toString();
const MI1 = new mongoose.Types.ObjectId().toString();

function lean(docs) { return { lean: async () => docs }; }
function selectLean(docs) { return { select: () => ({ lean: async () => docs }) }; }
function findByIdSelectLean(doc) { return { select: () => ({ lean: async () => doc }) }; }

describe('updateIngredientStock', () => {
  it('no-ops on empty updates', async () => {
    const result = await updateIngredientStock(RID, [], { source: 'manual' });
    assert.deepEqual(result, { affectedMenuItemIds: [], changes: [] });
  });

  it('no-ops on invalid restaurantId', async () => {
    const result = await updateIngredientStock(
      'not-an-objectid',
      [{ ingredientId: ING1, set: 5 }],
      { source: 'manual' },
    );
    assert.deepEqual(result, { affectedMenuItemIds: [], changes: [] });
  });

  it('set path: fetches prior, $set in bulkWrite, writes StockLog with signed delta', async () => {
    const capturedBulk = [];
    const capturedLogs = [];

    // First Ingredient.find = prior lookup (has .select().lean()). Later calls (recomputeAvailability)
    // also return empty since there's no recipe.
    const ingFindSpy = mock.method(Ingredient, 'find', () => selectLean([{ _id: ING1, currentStock: 10 }]));
    const ingBulkSpy = mock.method(Ingredient, 'bulkWrite', async (ops) => {
      capturedBulk.push(...ops);
      return { modifiedCount: ops.length };
    });
    const logSpy = mock.method(StockLog, 'insertMany', async (rows) => {
      capturedLogs.push(...rows);
      return rows;
    });
    const recipeSpy = mock.method(Recipe, 'find', () => lean([])); // no recipes → no availability recompute
    // stockLinkMIs query also calls MenuItem.find — mock it to return empty so no real DB call fires.
    const miFindSpy = mock.method(MenuItem, 'find', () => selectLean([]));

    try {
      await updateIngredientStock(
        RID,
        [{ ingredientId: ING1, set: 7 }],
        { source: 'manual', performedBy: new mongoose.Types.ObjectId().toString() },
      );
      // 2: the write itself, plus the negative-stock clamp op (BUG-015) this call
      // always appends — a no-op here since 7 isn't negative, see its own tests below.
      assert.equal(capturedBulk.length, 2);
      assert.equal(capturedBulk[0].updateOne.update.$set.currentStock, 7);
      assert.equal(capturedLogs.length, 1);
      assert.equal(capturedLogs[0].quantity, -3, 'signed delta = set(7) − prior(10)');
      assert.equal(capturedLogs[0].type, 'adjustment');
      assert.equal(capturedLogs[0].referenceType, 'manual');
    } finally {
      ingFindSpy.mock.restore();
      ingBulkSpy.mock.restore();
      logSpy.mock.restore();
      recipeSpy.mock.restore();
      miFindSpy.mock.restore();
    }
  });

  it('delta path: uses $inc and logs raw delta (order source → consumption)', async () => {
    const capturedBulk = [];
    const capturedLogs = [];
    const ingBulkSpy = mock.method(Ingredient, 'bulkWrite', async (ops) => {
      capturedBulk.push(...ops);
      return { modifiedCount: ops.length };
    });
    const logSpy = mock.method(StockLog, 'insertMany', async (rows) => {
      capturedLogs.push(...rows);
      return rows;
    });
    const recipeSpy = mock.method(Recipe, 'find', () => lean([]));
    // stockLinkMIs query also calls MenuItem.find — mock it to return empty so no real DB call fires.
    const miFindSpy = mock.method(MenuItem, 'find', () => selectLean([]));

    try {
      await updateIngredientStock(
        RID,
        [{ ingredientId: ING1, delta: -2 }],
        { source: 'order', referenceId: new mongoose.Types.ObjectId() },
      );
      assert.equal(capturedBulk[0].updateOne.update.$inc.currentStock, -2);
      assert.equal(capturedLogs[0].type, 'consumption');
      assert.equal(capturedLogs[0].quantity, -2);
      assert.equal(capturedLogs[0].referenceType, 'order');
    } finally {
      ingBulkSpy.mock.restore();
      logSpy.mock.restore();
      recipeSpy.mock.restore();
      miFindSpy.mock.restore();
    }
  });

  it('shadow mode (flags.unifiedInventory=false): MenuItem flips are NOT persisted', async () => {
    // Stock goes to 0 → would flip MI1 to sold-out, but shadow gate blocks MenuItem.bulkWrite.
    const ingFindSpy = mock.method(Ingredient, 'find', (filter) => {
      // Prior lookup (only `_id` + `currentStock` selected) → return stock 5
      // recomputeAvailability fetch (ingredients with isActive) → return stock 0
      // Distinguish by presence of single-entry $in for our target ingredient.
      if (filter && filter._id?.$in?.some((id) => String(id) === ING1)) {
        // Both calls match; first call (prior) happens inside updateIngredientStock,
        // second call (recompute) happens after bulkWrite — return 0 for the post-mutation read.
        const callIdx = ingFindSpy.mock.callCount();
        return selectLean([{ _id: ING1, currentStock: callIdx === 0 ? 5 : 0, isActive: true }]);
      }
      return selectLean([]);
    });
    const ingBulkSpy = mock.method(Ingredient, 'bulkWrite', async () => ({ modifiedCount: 1 }));
    const logSpy = mock.method(StockLog, 'insertMany', async () => []);
    const recipeSpy = mock.method(Recipe, 'find', () => lean([
      { menuItemId: MI1, ingredients: [{ ingredientId: ING1, quantity: 1 }] },
    ]));
    const miFindSpy = mock.method(MenuItem, 'find', () => selectLean([
      { _id: MI1, isAvailable: true, availabilityMode: 'auto' },
    ]));
    const miBulkSpy = mock.method(MenuItem, 'bulkWrite', async () => ({ modifiedCount: 1 }));
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean({ flags: { unifiedInventory: false } }));

    try {
      const result = await updateIngredientStock(
        RID,
        [{ ingredientId: ING1, set: 0 }],
        { source: 'manual' },
      );
      assert.equal(miBulkSpy.mock.callCount(), 0, 'MenuItem.bulkWrite must NOT run in shadow mode');
      assert.deepEqual(result.affectedMenuItemIds, [], 'shadow returns empty so caller skips socket emit');
    } finally {
      ingFindSpy.mock.restore();
      ingBulkSpy.mock.restore();
      logSpy.mock.restore();
      recipeSpy.mock.restore();
      miFindSpy.mock.restore();
      miBulkSpy.mock.restore();
      restSpy.mock.restore();
    }
  });

  it('live mode (flags.unifiedInventory=true): MenuItem flips ARE persisted', async () => {
    let priorCallDone = false;
    const ingFindSpy = mock.method(Ingredient, 'find', () => {
      // First call: prior lookup for `set` → stock 5
      // Second call: post-mutation recompute → stock 0
      if (!priorCallDone) {
        priorCallDone = true;
        return selectLean([{ _id: ING1, currentStock: 5 }]);
      }
      return selectLean([{ _id: ING1, currentStock: 0, isActive: true }]);
    });
    const ingBulkSpy = mock.method(Ingredient, 'bulkWrite', async () => ({ modifiedCount: 1 }));
    const logSpy = mock.method(StockLog, 'insertMany', async () => []);
    const recipeSpy = mock.method(Recipe, 'find', () => lean([
      { menuItemId: MI1, ingredients: [{ ingredientId: ING1, quantity: 1 }] },
    ]));
    const miFindSpy = mock.method(MenuItem, 'find', () => selectLean([
      { _id: MI1, isAvailable: true, availabilityMode: 'auto' },
    ]));
    let miBulkCalled = false;
    const miBulkSpy = mock.method(MenuItem, 'bulkWrite', async () => { miBulkCalled = true; return { modifiedCount: 1 }; });
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean({ flags: { unifiedInventory: true } }));

    try {
      const result = await updateIngredientStock(
        RID,
        [{ ingredientId: ING1, set: 0 }],
        { source: 'manual' },
      );
      assert.equal(miBulkCalled, true, 'MenuItem.bulkWrite must run when flag enabled');
      assert.equal(result.affectedMenuItemIds.length, 1);
      assert.equal(result.changes[0].isAvailable, false);
      assert.equal(result.changes[0].reason, 'stock');
    } finally {
      ingFindSpy.mock.restore();
      ingBulkSpy.mock.restore();
      logSpy.mock.restore();
      recipeSpy.mock.restore();
      miFindSpy.mock.restore();
      miBulkSpy.mock.restore();
      restSpy.mock.restore();
    }
  });

  it('setting mode (flag off, settings.inventory.autoDisableOnZeroStock=true): flips ARE persisted', async () => {
    let priorCallDone = false;
    const ingFindSpy = mock.method(Ingredient, 'find', () => {
      if (!priorCallDone) { priorCallDone = true; return selectLean([{ _id: ING1, currentStock: 5 }]); }
      return selectLean([{ _id: ING1, currentStock: 0, isActive: true }]);
    });
    const ingBulkSpy = mock.method(Ingredient, 'bulkWrite', async () => ({ modifiedCount: 1 }));
    const logSpy = mock.method(StockLog, 'insertMany', async () => []);
    const recipeSpy = mock.method(Recipe, 'find', () => lean([
      { menuItemId: MI1, ingredients: [{ ingredientId: ING1, quantity: 1 }] },
    ]));
    const miFindSpy = mock.method(MenuItem, 'find', () => selectLean([
      { _id: MI1, isAvailable: true, availabilityMode: 'auto' },
    ]));
    let miBulkCalled = false;
    const miBulkSpy = mock.method(MenuItem, 'bulkWrite', async () => { miBulkCalled = true; return { modifiedCount: 1 }; });
    // Platform flag OFF, but the owner enabled the Settings toggle → flips must persist.
    const restSpy = mock.method(Restaurant, 'findById', () =>
      findByIdSelectLean({ flags: { unifiedInventory: false }, settings: { inventory: { autoDisableOnZeroStock: true } } }));

    try {
      const result = await updateIngredientStock(RID, [{ ingredientId: ING1, set: 0 }], { source: 'manual' });
      assert.equal(miBulkCalled, true, 'MenuItem.bulkWrite must run when the Settings toggle is on');
      assert.equal(result.affectedMenuItemIds.length, 1);
      assert.equal(result.changes[0].isAvailable, false);
    } finally {
      ingFindSpy.mock.restore();
      ingBulkSpy.mock.restore();
      logSpy.mock.restore();
      recipeSpy.mock.restore();
      miFindSpy.mock.restore();
      miBulkSpy.mock.restore();
      restSpy.mock.restore();
    }
  });

  it('skips manual-mode menu items (respects manualUnavailableUntil)', async () => {
    let priorCallDone = false;
    const ingFindSpy = mock.method(Ingredient, 'find', () => {
      if (!priorCallDone) { priorCallDone = true; return selectLean([{ _id: ING1, currentStock: 5 }]); }
      return selectLean([{ _id: ING1, currentStock: 0, isActive: true }]);
    });
    const ingBulkSpy = mock.method(Ingredient, 'bulkWrite', async () => ({ modifiedCount: 1 }));
    const logSpy = mock.method(StockLog, 'insertMany', async () => []);
    const recipeSpy = mock.method(Recipe, 'find', () => lean([
      { menuItemId: MI1, ingredients: [{ ingredientId: ING1, quantity: 1 }] },
    ]));
    const miFindSpy = mock.method(MenuItem, 'find', () => selectLean([
      { _id: MI1, isAvailable: true, availabilityMode: 'manual', manualUnavailableUntil: null },
    ]));
    let miBulkCalled = false;
    const miBulkSpy = mock.method(MenuItem, 'bulkWrite', async () => { miBulkCalled = true; return { modifiedCount: 1 }; });
    const restSpy = mock.method(Restaurant, 'findById', () => findByIdSelectLean({ flags: { unifiedInventory: true } }));

    try {
      const result = await updateIngredientStock(
        RID,
        [{ ingredientId: ING1, set: 0 }],
        { source: 'manual' },
      );
      assert.equal(miBulkCalled, false, 'manual-mode items must NOT auto-flip');
      assert.deepEqual(result.affectedMenuItemIds, []);
    } finally {
      ingFindSpy.mock.restore();
      ingBulkSpy.mock.restore();
      logSpy.mock.restore();
      recipeSpy.mock.restore();
      miFindSpy.mock.restore();
      miBulkSpy.mock.restore();
      restSpy.mock.restore();
    }
  });

  // BUG-015 (bug tracker): "Inventory's Negative stock accepting" — a manual
  // dashboard edit, or plain consumption outrunning what was on hand, could
  // leave Ingredient.currentStock negative. "Expected: Stock quantity should
  // be shown 0 if out of stock." Both writers go through this one shared path.
  describe('negative-stock clamp (BUG-015)', () => {
    it('appends a filtered clamp op after every write, targeting every touched ingredient', async () => {
      const capturedBulk = [];
      const ingBulkSpy = mock.method(Ingredient, 'bulkWrite', async (ops) => {
        capturedBulk.push(...ops);
        return { modifiedCount: ops.length };
      });
      const logSpy = mock.method(StockLog, 'insertMany', async () => []);
      const recipeSpy = mock.method(Recipe, 'find', () => lean([]));
      const miFindSpy = mock.method(MenuItem, 'find', () => selectLean([]));

      try {
        await updateIngredientStock(
          RID,
          [{ ingredientId: ING1, delta: -50 }], // e.g. an order that outran real stock
          { source: 'order' },
        );
        assert.equal(capturedBulk.length, 2);
        const clampOp = capturedBulk[1].updateOne;
        assert.equal(clampOp.filter._id, ING1);
        assert.equal(clampOp.filter.currentStock.$lt, 0);
        assert.equal(clampOp.update.$set.currentStock, 0);
      } finally {
        ingBulkSpy.mock.restore();
        logSpy.mock.restore();
        recipeSpy.mock.restore();
        miFindSpy.mock.restore();
      }
    });

    it('end to end against a real DB: a delta that outruns stock lands at 0, not negative', async () => {
      let mongoServer2;
      try {
        mongoServer2 = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
        await mongoose.disconnect();
        await mongoose.connect(mongoServer2.getUri());

        const ing = await Ingredient.create({ restaurantId: RID, name: 'Tomato', unit: 'kg', currentStock: 3 });
        await updateIngredientStock(RID, [{ ingredientId: ing._id, delta: -10 }], { source: 'order' });

        const fresh = await Ingredient.findById(ing._id).lean();
        assert.equal(fresh.currentStock, 0, 'must floor at 0, never go negative');
      } finally {
        await mongoose.disconnect();
        if (mongoServer2) await mongoServer2.stop();
      }
    });

    it('end to end: a manual dashboard edit typed as negative also lands at 0', async () => {
      let mongoServer2;
      try {
        mongoServer2 = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
        await mongoose.disconnect();
        await mongoose.connect(mongoServer2.getUri());

        const ing = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg', currentStock: 5 });
        await updateIngredientStock(RID, [{ ingredientId: ing._id, set: -4 }], { source: 'manual' });

        const fresh = await Ingredient.findById(ing._id).lean();
        assert.equal(fresh.currentStock, 0);
      } finally {
        await mongoose.disconnect();
        if (mongoServer2) await mongoServer2.stop();
      }
    });
  });
});

// ──────────────────────────────────────────────────────────────────────────
// recomputeAvailability — variant-descriptor fix (MongoMemoryServer)
//
// Verifies that:
//  1. variantKey-only entries: dish is available when stock satisfies any variant
//  2. variantKey-only entries: dish is unavailable when no variant is servable
//  3. label-only entries (no variantKey): descriptor is NOT dropped; dish is
//     available when stock satisfies the label-matched variant quantity
// ──────────────────────────────────────────────────────────────────────────

describe('recomputeAvailability — variant-descriptor fix', () => {
  let mongoServer;
  let restaurantId;
  // variantKey-based fixture
  let keyIngId, keyMiId;
  // label-only fixture
  let labelIngId, labelMiId;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    const restaurant = await Restaurant.create({
      name: 'Variant Test Restaurant',
      slug: 'variant-test-' + Date.now(),
      owner: {
        name: 'Owner',
        email: 'vtest-' + Date.now() + '@test.com',
        phone: '9999999990',
        passwordHash: 'hash',
      },
      flags: { unifiedInventory: true }, // live mode so MenuItem.bulkWrite is called
    });
    restaurantId = restaurant._id;

    // --- variantKey fixture ---
    // Ingredient: 5 pieces (will be mutated per test)
    const keyIng = await Ingredient.create({
      restaurantId, name: 'Momo Pieces', unit: 'piece', currentStock: 5,
    });
    keyIngId = keyIng._id;

    const keyMi = await MenuItem.create({
      restaurantId, name: 'Dimsum Basket', price: 150, category: 'Snacks',
      isAvailable: false, // start unavailable so first test sees a flip to true
    });
    keyMiId = keyMi._id;

    // Recipe: variantQuantities with ONLY variantKey (no variantLabel) — the bug case
    await Recipe.create({
      restaurantId,
      menuItemId: keyMiId,
      yield: 1,
      ingredients: [{
        ingredientId: keyIngId,
        quantity: 6, // base (used as fallback if no variant matches)
        unit: 'piece',
        variantQuantities: [
          { variantKey: '4pc', quantity: 4 },
          { variantKey: '6pc', quantity: 6 },
        ],
      }],
    });

    // --- label-only fixture ---
    const labelIng = await Ingredient.create({
      restaurantId, name: 'Paneer Cubes', unit: 'piece', currentStock: 5,
    });
    labelIngId = labelIng._id;

    const labelMi = await MenuItem.create({
      restaurantId, name: 'Paneer Tikka', price: 200, category: 'Starters',
      isAvailable: false, // start unavailable so the test sees a flip to true
    });
    labelMiId = labelMi._id;

    // Recipe: variantQuantities with ONLY variantLabel (no variantKey) — the dropped-descriptor case
    await Recipe.create({
      restaurantId,
      menuItemId: labelMiId,
      yield: 1,
      ingredients: [{
        ingredientId: labelIngId,
        quantity: 6, // base fallback
        unit: 'piece',
        variantQuantities: [
          { variantLabel: 'Large', quantity: 4 }, // no variantKey — was silently dropped by the old code
        ],
      }],
    });
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  it('variantKey entries, stock=5: dish is available (4pc variant: floor(5/4)=1)', async () => {
    // Ensure ingredient stock is 5 and MenuItem starts unavailable.
    await Ingredient.updateOne({ _id: keyIngId }, { $set: { currentStock: 5 } });
    await MenuItem.updateOne({ _id: keyMiId }, { $set: { isAvailable: false } });

    const { changes } = await recomputeAvailability(restaurantId, [String(keyIngId)]);

    // Should report a flip from false → true
    const change = changes.find((c) => c.menuItemId === String(keyMiId));
    assert.ok(change, 'expected a change record for the key-variant MenuItem');
    assert.equal(change.isAvailable, true, '4pc variant is servable: floor(5/4)=1');

    // Persisted in DB too
    const mi = await MenuItem.findById(keyMiId);
    assert.equal(mi.isAvailable, true, 'DB must reflect the flip');
  });

  it('variantKey entries, stock=3: dish is unavailable (no variant servable)', async () => {
    // Stock 3: floor(3/4)=0 and floor(3/6)=0 → both variants blocked
    await Ingredient.updateOne({ _id: keyIngId }, { $set: { currentStock: 3 } });
    await MenuItem.updateOne({ _id: keyMiId }, { $set: { isAvailable: true } });

    const { changes } = await recomputeAvailability(restaurantId, [String(keyIngId)]);

    const change = changes.find((c) => c.menuItemId === String(keyMiId));
    assert.ok(change, 'expected a change record for the key-variant MenuItem');
    assert.equal(change.isAvailable, false, 'neither 4pc nor 6pc is servable with stock=3');

    const mi = await MenuItem.findById(keyMiId);
    assert.equal(mi.isAvailable, false, 'DB must reflect the flip to unavailable');
  });

  it('label-only variant (no variantKey): descriptor is not dropped; dish available with stock=5', async () => {
    // With the old code, the label-only entry was silently dropped (filter(Boolean) on variantKey).
    // variantKeys=[]; anyServable=false → dish permanently unavailable even with stock.
    // The fix collects full descriptors and passes variantLabel to resolveLineQuantity so label-based
    // matching succeeds: floor(5/4)=1 → isAvailable=true.
    await Ingredient.updateOne({ _id: labelIngId }, { $set: { currentStock: 5 } });
    await MenuItem.updateOne({ _id: labelMiId }, { $set: { isAvailable: false } });

    const { changes } = await recomputeAvailability(restaurantId, [String(labelIngId)]);

    const change = changes.find((c) => c.menuItemId === String(labelMiId));
    assert.ok(change, 'expected a change record for the label-only MenuItem');
    assert.equal(change.isAvailable, true, 'label-only variant resolved via variantLabel: floor(5/4)=1');

    const mi = await MenuItem.findById(labelMiId);
    assert.equal(mi.isAvailable, true, 'DB must reflect the flip to available');
  });
});

// ──────────────────────────────────────────────────────────────────────────
// recomputeAvailability — stockLink-only items (no recipe)
//
// Verifies the early-return bug fix: a beverage with a stockLink but NO recipe
// now gets its isAvailable recomputed when its ingredient stock changes.
// Before the fix, `if (!recipes.length) return` fired before the stockLink
// block, making auto-flip dead code for the core stockLink use case.
// ──────────────────────────────────────────────────────────────────────────

describe('recomputeAvailability — stockLink-only items (no recipe)', () => {
  let mongoServer;
  let restaurantId;
  let bevIngId;
  let bevMiId;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    const restaurant = await Restaurant.create({
      name: 'Beverage Test Restaurant',
      slug: 'bev-test-' + Date.now(),
      owner: {
        name: 'Owner',
        email: 'bevtest-' + Date.now() + '@test.com',
        phone: '9999999991',
        passwordHash: 'hash',
      },
      flags: { unifiedInventory: true }, // live mode — flips must be persisted
    });
    restaurantId = restaurant._id;

    // Ingredient: Coke Can (piece), stock = 10
    const bev = await Ingredient.create({
      restaurantId, name: 'Coke Can', unit: 'piece', currentStock: 10,
    });
    bevIngId = bev._id;

    // MenuItem: "Coke 330ml" — stockLink pointing at bevIngId, quantityPerSale=1, NO Recipe
    const mi = await MenuItem.create({
      restaurantId, name: 'Coke 330ml', price: 60, category: 'Beverages',
      isAvailable: true,
      stockLink: { ingredientId: bevIngId, quantityPerSale: 1 },
    });
    bevMiId = mi._id;
    // Intentionally create NO Recipe for this MenuItem
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  it('stock=0 (depleted): isAvailable flips to FALSE (was dead code before early-return fix)', async () => {
    await Ingredient.updateOne({ _id: bevIngId }, { $set: { currentStock: 0 } });
    await MenuItem.updateOne({ _id: bevMiId }, { $set: { isAvailable: true } });

    const { changes } = await recomputeAvailability(restaurantId, [String(bevIngId)]);

    const change = changes.find((c) => c.menuItemId === String(bevMiId));
    assert.ok(change, 'expected a change record for the stockLink-only MenuItem');
    assert.equal(change.isAvailable, false, 'stock=0 → floor(0/1)=0 → isAvailable must be false');

    const mi = await MenuItem.findById(bevMiId);
    assert.equal(mi.isAvailable, false, 'DB must reflect the flip to unavailable');
  });

  it('stock above quantityPerSale: isAvailable flips to TRUE', async () => {
    await Ingredient.updateOne({ _id: bevIngId }, { $set: { currentStock: 5 } });
    await MenuItem.updateOne({ _id: bevMiId }, { $set: { isAvailable: false } });

    const { changes } = await recomputeAvailability(restaurantId, [String(bevIngId)]);

    const change = changes.find((c) => c.menuItemId === String(bevMiId));
    assert.ok(change, 'expected a change record for the stockLink-only MenuItem');
    assert.equal(change.isAvailable, true, 'stock=5, quantityPerSale=1 → floor(5/1)=5 → available');

    const mi = await MenuItem.findById(bevMiId);
    assert.equal(mi.isAvailable, true, 'DB must reflect the flip to available');
  });
});
