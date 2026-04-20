import { describe, it, before, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import {
  computeMaxServable,
  sourceToLogType,
  sourceToReferenceType,
  updateIngredientStock,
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

    try {
      await updateIngredientStock(
        RID,
        [{ ingredientId: ING1, set: 7 }],
        { source: 'manual', performedBy: new mongoose.Types.ObjectId().toString() },
      );
      assert.equal(capturedBulk.length, 1);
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
});
