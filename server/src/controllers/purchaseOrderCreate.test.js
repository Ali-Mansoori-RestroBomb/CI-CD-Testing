/**
 * 9 Teas #22 — a purchase order holds exactly the items and quantities
 * ordered. Rows the owner left blank (qty empty / 0) are not ordered and must
 * not be saved onto the PO (and so not reach its WhatsApp message or the
 * Receive sheet).
 */
import { describe, it, before, mock } from 'node:test';
import assert from 'node:assert/strict';

import PurchaseOrder from '../models/PurchaseOrder.js';

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
  };
}

const req = (body) => ({
  params: { restaurantId: 'r1' },
  body,
  user: { restaurantId: 'r1', role: 'owner', id: 'u1' },
});

describe('inventory.controller createPurchaseOrder — 9 Teas #22', () => {
  let createPurchaseOrder;
  before(async () => {
    ({ createPurchaseOrder } = await import('./inventory.controller.js'));
  });

  it('saves only the lines with a positive quantity, unchanged', async () => {
    let created;
    const spy = mock.method(PurchaseOrder, 'create', async (doc) => { created = doc; return doc; });
    try {
      const res = mockRes();
      await createPurchaseOrder(req({
        supplierId: 's1',
        items: [
          { ingredientId: 'milk', ingredientName: 'Milk', orderedQty: 10, unitCost: 50 },
          { ingredientId: 'sugar', ingredientName: 'Sugar', orderedQty: '', unitCost: 40 },
          { ingredientId: 'tea', ingredientName: 'Tea', orderedQty: 0, unitCost: 300 },
          { ingredientId: 'cups', ingredientName: 'Cups', orderedQty: '2.5', unitCost: 0 },
          { ingredientId: '', ingredientName: '', orderedQty: 4, unitCost: 1 },
        ],
      }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 201);
      assert.deepEqual(created.items, [
        { ingredientId: 'milk', ingredientName: 'Milk', orderedQty: 10, unitCost: 50 },
        { ingredientId: 'cups', ingredientName: 'Cups', orderedQty: 2.5, unitCost: 0 },
      ]);
      assert.equal(created.totalAmount, 500);
    } finally {
      spy.mock.restore();
    }
  });

  it('400s when no line has a quantity, and creates nothing', async () => {
    const spy = mock.method(PurchaseOrder, 'create', async (doc) => doc);
    try {
      const res = mockRes();
      await createPurchaseOrder(req({
        items: [{ ingredientId: 'milk', orderedQty: '' }, { ingredientId: 'tea', orderedQty: 0 }],
      }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 400);
      assert.equal(spy.mock.callCount(), 0);
    } finally {
      spy.mock.restore();
    }
  });
});
