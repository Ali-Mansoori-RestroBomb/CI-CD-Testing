/**
 * Brain expected-stock proxy cache test.
 *
 * Uses Node's built-in test runner (same pattern as stockMutator.service.test.js).
 * Mocks the brainClient to verify that the 10-minute cache shortcuts repeat calls
 * for the same (restaurantId, ingredientIds) pair.
 */
import { describe, it, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';

import * as brainClient from '../services/brainClient.js';

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
  };
}

function mockReq({ rid = 'abc123', ingredientIds, role = 'owner' } = {}) {
  return {
    params: { restaurantId: rid },
    query: ingredientIds ? { ingredientIds } : {},
    user: { role, restaurantId: rid },
  };
}

describe('brain.controller getExpectedStock', () => {
  let getExpectedStock;
  let spy;

  before(async () => {
    spy = mock.method(brainClient.brain, 'expectedStock', async () => ({
      as_of: new Date().toISOString(),
      items: [{ ingredient_id: 'i1', expected_stock_now: 5, confidence: 'high' }],
    }));
    ({ getExpectedStock } = await import('./brain.controller.js'));
  });

  after(() => { spy?.mock?.restore?.(); });

  it('returns brain shape on first call', async () => {
    const res = mockRes();
    await getExpectedStock(mockReq({ rid: 'r-first' }), res, (err) => { throw err; });
    assert.equal(res.statusCode, 200);
    assert.ok(Array.isArray(res.body.items));
    assert.equal(res.body.items[0].expected_stock_now, 5);
  });

  it('second call within TTL hits cache — brainClient not called again', async () => {
    const callsBefore = spy.mock.calls.length;
    const res = mockRes();
    await getExpectedStock(mockReq({ rid: 'r-first' }), res, (err) => { throw err; });
    const callsAfter = spy.mock.calls.length;
    assert.equal(callsAfter, callsBefore, 'brainClient.expectedStock should be cached');
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.items[0].expected_stock_now, 5);
  });

  it('different restaurant id bypasses cache', async () => {
    const callsBefore = spy.mock.calls.length;
    const res = mockRes();
    await getExpectedStock(mockReq({ rid: 'r-second' }), res, (err) => { throw err; });
    assert.equal(spy.mock.calls.length, callsBefore + 1);
    assert.equal(res.statusCode, 200);
  });

  it('rejects ingredientIds over the 200 cap', async () => {
    const ids = Array.from({ length: 201 }, (_, i) => `id${i}`).join(',');
    const res = mockRes();
    await getExpectedStock(mockReq({ rid: 'r-third', ingredientIds: ids }), res, (err) => { throw err; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error || '', /cap/);
  });

  it('returns 503 when brain is down', async () => {
    spy.mock.mockImplementationOnce(async () => null);
    const res = mockRes();
    await getExpectedStock(mockReq({ rid: 'r-down' }), res, (err) => { throw err; });
    assert.equal(res.statusCode, 503);
  });

  it('rejects non-owner/manager', async () => {
    const res = mockRes();
    const req = mockReq({ rid: 'r-first', role: 'kitchen' });
    await getExpectedStock(req, res, (err) => {
      assert.equal(err?.status, 403);
    });
  });
});
