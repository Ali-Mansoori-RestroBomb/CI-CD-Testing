/**
 * BUG-014 — the Restock tile count (GET /inventory/dashboard lowStockCount)
 * must count exactly the items the Restock page lists.
 */
import { describe, it, before, mock } from 'node:test';
import assert from 'node:assert/strict';

import Ingredient from '../models/Ingredient.js';
import { restockStatus } from '../utils/restockStatus.js';

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
  };
}

const ROWS = [
  { _id: 'out-no-par', name: 'Milk', currentStock: 0, minimumStock: 0, costPerUnit: 1 },
  { _id: 'negative', name: 'Sugar', currentStock: -3, minimumStock: 0, costPerUnit: 1 },
  { _id: 'at-par', name: 'Tea', currentStock: 5, minimumStock: 5, costPerUnit: 1 },
  { _id: 'low', name: 'Cups', currentStock: 2, minimumStock: 10, costPerUnit: 1 },
  { _id: 'brain-low', name: 'Lids', currentStock: 1, minimumStock: 0, suggestedMinimumStock: 4, costPerUnit: 1 },
  { _id: 'brain-ok', name: 'Straws', currentStock: 9, minimumStock: 0, suggestedMinimumStock: 4, costPerUnit: 1 },
  { _id: 'fine', name: 'Ginger', currentStock: 50, minimumStock: 10, costPerUnit: 1 },
];

describe('restockStatus', () => {
  it('OUT at zero or below, regardless of par', () => {
    assert.equal(restockStatus({ currentStock: 0, minimumStock: 0 }), 'out');
    assert.equal(restockStatus({ currentStock: -2, minimumStock: 0 }), 'out');
    assert.equal(restockStatus({ currentStock: -2, minimumStock: 5 }), 'out');
  });
  // Same definition as inventory v2's stockStatus — at par counts as low.
  it('LOW at or below par; above par is fine', () => {
    assert.equal(restockStatus({ currentStock: 4, minimumStock: 5 }), 'low');
    assert.equal(restockStatus({ currentStock: 5, minimumStock: 5 }), 'low');
    assert.equal(restockStatus({ currentStock: 6, minimumStock: 5 }), null);
    // float noise from a stock write must not lift an at-par item out of LOW
    assert.equal(restockStatus({ currentStock: 4.94 - 1.94, minimumStock: 3 }), 'low');
  });
  it('a row with no stock figure (a Preparation) is untracked, not OUT', () => {
    assert.equal(restockStatus({ name: 'Masala mix' }), null);
  });
  it('no par set means never LOW — the Brain suggestion does not count', () => {
    assert.equal(restockStatus({ currentStock: 1, minimumStock: 0, suggestedMinimumStock: 4 }), null);
    assert.equal(restockStatus({ currentStock: 6, minimumStock: 5, suggestedMinimumStock: 10 }), null);
  });
});

describe('inventory.controller stockDashboard — BUG-014', () => {
  let stockDashboard;
  before(async () => {
    ({ stockDashboard } = await import('./inventory.controller.js'));
  });

  it('counts OUT (incl. negative, no par) + LOW (at or below par), not no-par items', async () => {
    let seenFilter;
    const spy = mock.method(Ingredient, 'find', (filter) => {
      seenFilter = filter;
      return { lean: async () => ROWS };
    });
    try {
      const res = mockRes();
      await stockDashboard(
        { params: { restaurantId: 'r1' }, user: { restaurantId: 'r1', role: 'owner' } },
        res,
        (e) => { throw e; },
      );
      // Same active filter as GET /inventory/unified.
      assert.deepEqual(seenFilter, { restaurantId: 'r1', isActive: { $ne: false } });
      const ids = res.body.lowStockItems.map((i) => i._id).sort();
      assert.deepEqual(ids, ['at-par', 'low', 'negative', 'out-no-par']);
      assert.equal(res.body.lowStockCount, 4);
      // And it agrees with the shared rule row for row.
      assert.equal(res.body.lowStockCount, ROWS.filter((r) => restockStatus(r)).length);
    } finally {
      spy.mock.restore();
    }
  });
});
