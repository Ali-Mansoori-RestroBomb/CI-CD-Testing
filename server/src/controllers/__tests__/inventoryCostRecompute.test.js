/**
 * Controller test — live cost re-computation in listRecipes / listPreparations.
 *
 * Verifies the core fix: when stored calculatedCost is 0 (stale), both
 * handlers recompute it live from current ingredient costPerUnit values so
 * callers always receive the correct figure.
 *
 * Uses node:test + mock.method — run with:
 *   cd server && node --test src/controllers/__tests__/inventoryCostRecompute.test.js
 */
import { describe, it, before, mock } from 'node:test';
import assert from 'node:assert/strict';

import Recipe from '../../models/Recipe.js';
import Preparation from '../../models/Preparation.js';
import Ingredient from '../../models/Ingredient.js';
import MenuItem from '../../models/MenuItem.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(data)   { this.body = data; return this; },
  };
}

function mockReq({ rid = 'r1', query = {}, role = 'owner' } = {}) {
  return {
    params: { restaurantId: rid },
    query,
    user: { role, restaurantId: rid, id: 'u1' },
  };
}

/**
 * Returns a chainable query stub that resolves .populate().sort().lean() etc.
 * to `docs` — matches the chains used by listRecipes and listPreparations.
 */
function chainedFind(docs) {
  const q = {
    populate() { return q; },
    sort()     { return q; },
    async lean() { return docs; },
  };
  return q;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('inventory.controller live cost recompute', () => {
  let listRecipes;
  let listPreparations;
  let upsertRecipe;

  before(async () => {
    ({ listRecipes, listPreparations, upsertRecipe } = await import('../inventory.controller.js'));
  });

  it('listRecipes: stale calculatedCost=0 is overridden by live Σ(qty×costPerUnit)/yield', async () => {
    // Two ingredients with real costs, populated on the ingredient subdoc objects
    // (as Mongoose .populate() would return them).
    const storedRecipe = {
      _id: 'rec1',
      restaurantId: 'r1',
      menuItemId: { _id: 'm1', name: 'Milky Tea', category: 'Drinks', price: 50 },
      ingredients: [
        {
          ingredientId: { _id: 'i1', name: 'Milk',  unit: 'litre', costPerUnit: 400 },
          quantity: 0.1,
        },
        {
          ingredientId: { _id: 'i2', name: 'Sugar', unit: 'kg',    costPerUnit: 10  },
          quantity: 0.05,
        },
      ],
      yield: 1,
      calculatedCost: 0,   // stale stored value — the fix must replace this
    };

    // Expected: (0.1 × 400 + 0.05 × 10) / 1 = 40.5
    const expectedCost = 40.5;

    const findSpy = mock.method(Recipe, 'find', () => chainedFind([storedRecipe]));
    try {
      const res = mockRes();
      await listRecipes(mockReq({ rid: 'r1' }), res, (e) => { throw e; });

      assert.equal(res.statusCode, 200);
      assert.equal(res.body.length, 1, 'should return 1 recipe');
      assert.notEqual(
        res.body[0].calculatedCost, 0,
        'calculatedCost must not be the stale stored 0',
      );
      assert.equal(
        res.body[0].calculatedCost,
        expectedCost,
        `expected live cost ${expectedCost}, got ${res.body[0].calculatedCost}`,
      );
    } finally {
      findSpy.mock.restore();
    }
  });

  it('listPreparations: stale calculatedCost=0 is overridden by live Σ(qty×costPerUnit)/yield', async () => {
    const storedPrep = {
      _id: 'prep1',
      restaurantId: 'r1',
      name: 'Green Chutney',
      ingredients: [
        {
          ingredientId: { _id: 'i3', name: 'Coriander', unit: 'kg', costPerUnit: 50 },
          quantity: 0.2,
        },
        {
          ingredientId: { _id: 'i4', name: 'Mint',      unit: 'kg', costPerUnit: 80 },
          quantity: 0.1,
        },
      ],
      yield: 2,
      calculatedCost: 0,   // stale stored value — the fix must replace this
      isActive: true,
    };

    // Expected: (0.2 × 50 + 0.1 × 80) / 2 = (10 + 8) / 2 = 9
    const expectedCost = 9;

    const findSpy = mock.method(Preparation, 'find', () => chainedFind([storedPrep]));
    try {
      const res = mockRes();
      await listPreparations(mockReq({ rid: 'r1' }), res, (e) => { throw e; });

      assert.equal(res.statusCode, 200);
      assert.equal(res.body.length, 1, 'should return 1 preparation');
      assert.notEqual(
        res.body[0].calculatedCost, 0,
        'calculatedCost must not be the stale stored 0',
      );
      assert.equal(
        res.body[0].calculatedCost,
        expectedCost,
        `expected live cost ${expectedCost}, got ${res.body[0].calculatedCost}`,
      );
    } finally {
      findSpy.mock.restore();
    }
  });

  it('upsertRecipe: stored calculatedCost uses unit-conversion (22g on kg@₹400 → 8.8, not 8800)', async () => {
    // Simulate: ingredient is measured in kg (costPerUnit = ₹400/kg),
    // but the recipe line specifies 22g. The stored cost must be 0.022 × 400 = 8.8.
    const ingId = 'ing-kg-1';

    const menuItemSpy = mock.method(MenuItem, 'findOne', () => Promise.resolve({ _id: 'mi1' }));
    const ingFindSpy  = mock.method(Ingredient, 'find', () => ({
      lean: () => Promise.resolve([{ _id: { toString: () => ingId }, unit: 'kg', costPerUnit: 400 }]),
    }));

    let capturedSet;
    const recipeSaveSpy = mock.method(Recipe, 'findOneAndUpdate', (_filter, update) => {
      capturedSet = update.$set;
      return Promise.resolve({ ...update.$set });
    });

    try {
      const req = {
        params: { restaurantId: 'r1' },
        user: { role: 'owner', restaurantId: 'r1', id: 'u1' },
        body: {
          menuItemId: 'mi1',
          ingredients: [{ ingredientId: ingId, quantity: 22, unit: 'g' }],
          yield: 1,
        },
      };
      const res = mockRes();
      await upsertRecipe(req, res, (e) => { throw e; });

      assert.ok(capturedSet, 'Recipe.findOneAndUpdate must have been called');
      assert.ok(
        Math.abs(capturedSet.calculatedCost - 8.8) < 1e-9,
        `expected stored calculatedCost 8.8, got ${capturedSet.calculatedCost}`,
      );
    } finally {
      menuItemSpy.mock.restore();
      ingFindSpy.mock.restore();
      recipeSaveSpy.mock.restore();
    }
  });
});
