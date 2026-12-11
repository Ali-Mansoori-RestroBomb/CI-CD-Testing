/**
 * Suggested-par accept endpoints — unit tests.
 *
 * Mocks the Ingredient mongoose model methods and the Socket.IO getter so the
 * controller runs in isolation, same pattern as brainExpectedStock.test.js.
 */
import { describe, it, before, mock } from 'node:test';
import assert from 'node:assert/strict';

import Ingredient from '../models/Ingredient.js';

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
  };
}

function mockReq({ rid = 'r1', ingredientId, body = {}, role = 'owner' } = {}) {
  return {
    params: { restaurantId: rid, ingredientId },
    body,
    user: { role, restaurantId: rid, id: 'u1' },
  };
}

describe('inventory.controller acceptSuggestedPar', () => {
  let acceptSuggestedPar;
  let acceptAllSuggestedPars;

  before(async () => {
    // getIO() returns null unless setIO is called, so socket emit is a no-op here.
    ({ acceptSuggestedPar, acceptAllSuggestedPars } = await import('./inventory.controller.js'));
  });

  it('copies suggestedMinimumStock into minimumStock and saves', async () => {
    const saved = [];
    const fakeDoc = {
      _id: 'i1',
      minimumStock: 0,
      suggestedMinimumStock: 12,
      async save() { saved.push({ ...this }); return this; },
    };
    const findOneSpy = mock.method(Ingredient, 'findOne', async () => fakeDoc);
    try {
      const res = mockRes();
      await acceptSuggestedPar(mockReq({ rid: 'r1', ingredientId: 'i1' }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      assert.equal(saved.length, 1);
      assert.equal(saved[0].minimumStock, 12);
    } finally {
      findOneSpy.mock.restore();
    }
  });

  it('404s when ingredient not found', async () => {
    const findOneSpy = mock.method(Ingredient, 'findOne', async () => null);
    try {
      const res = mockRes();
      await acceptSuggestedPar(mockReq({ rid: 'r1', ingredientId: 'missing' }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 404);
    } finally {
      findOneSpy.mock.restore();
    }
  });

  it('400s when no suggestion available', async () => {
    const findOneSpy = mock.method(Ingredient, 'findOne', async () => ({
      _id: 'i1',
      minimumStock: 0,
      suggestedMinimumStock: null,
      async save() { return this; },
    }));
    try {
      const res = mockRes();
      await acceptSuggestedPar(mockReq({ rid: 'r1', ingredientId: 'i1' }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 400);
    } finally {
      findOneSpy.mock.restore();
    }
  });

  it('rejects wrong restaurant with 403', async () => {
    const res = mockRes();
    const req = mockReq({ rid: 'r1', ingredientId: 'i1' });
    req.user.restaurantId = 'different';
    await acceptSuggestedPar(req, res, (err) => {
      assert.equal(err?.status, 403);
    });
  });
});

describe('inventory.controller acceptAllSuggestedPars', () => {
  let acceptAllSuggestedPars;

  before(async () => {
    ({ acceptAllSuggestedPars } = await import('./inventory.controller.js'));
  });

  it('bulk-updates only ingredients with no minimumStock set', async () => {
    let capturedFilter = null;
    const findSpy = mock.method(Ingredient, 'find', (filter) => {
      capturedFilter = filter;
      return {
        lean: async () => [
          { _id: 'a', suggestedMinimumStock: 5 },
          { _id: 'b', suggestedMinimumStock: 7 },
        ],
      };
    });
    let capturedOps = null;
    const bulkSpy = mock.method(Ingredient, 'bulkWrite', async (ops) => {
      capturedOps = ops;
      return { modifiedCount: ops.length };
    });
    try {
      const res = mockRes();
      await acceptAllSuggestedPars(mockReq({ rid: 'r1', body: {} }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.accepted, 2);
      assert.ok(capturedFilter.$or, 'onlyUnset=true should add $or clause');
      assert.equal(capturedOps.length, 2);
      assert.equal(capturedOps[0].updateOne.update.$set.minimumStock, 5);
    } finally {
      findSpy.mock.restore();
      bulkSpy.mock.restore();
    }
  });

  it('respects onlyUnset=false to accept every suggestion', async () => {
    let capturedFilter = null;
    const findSpy = mock.method(Ingredient, 'find', (filter) => {
      capturedFilter = filter;
      return { lean: async () => [] };
    });
    const bulkSpy = mock.method(Ingredient, 'bulkWrite', async () => ({ modifiedCount: 0 }));
    try {
      const res = mockRes();
      await acceptAllSuggestedPars(
        mockReq({ rid: 'r1', body: { onlyUnset: false } }),
        res,
        (e) => { throw e; },
      );
      assert.equal(res.statusCode, 200);
      assert.equal(capturedFilter.$or, undefined);
    } finally {
      findSpy.mock.restore();
      bulkSpy.mock.restore();
    }
  });

  it('returns 0 when there are no unset suggestions', async () => {
    const findSpy = mock.method(Ingredient, 'find', () => ({ lean: async () => [] }));
    try {
      const res = mockRes();
      await acceptAllSuggestedPars(mockReq({ rid: 'r1', body: {} }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.accepted, 0);
    } finally {
      findSpy.mock.restore();
    }
  });
});
