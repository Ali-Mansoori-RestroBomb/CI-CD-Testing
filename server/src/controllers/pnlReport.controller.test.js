// server/src/controllers/pnlReport.controller.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { getPnlReport, createAdjustment } from './pnlReport.controller.js';

function mockRes() {
  return { statusCode: 200, body: null, headers: {},
    status(s) { this.statusCode = s; return this; },
    json(b) { this.body = b; return this; },
    setHeader(k, v) { this.headers[k] = v; },
    send(b) { this.body = b; return this; } };
}

describe('getPnlReport cross-tenant guard', () => {
  test('returns 403 when user.restaurantId differs from params.restaurantId', async () => {
    let nextErr = null;
    const res = mockRes();
    await getPnlReport(
      { params: { restaurantId: 'aaa' }, query: { from: '2026-04-01', to: '2026-04-30' }, user: { restaurantId: 'bbb' } },
      res,
      (err) => { nextErr = err; },
    );
    assert.ok(nextErr, 'next() should have been called with an error');
    assert.equal(nextErr.status, 403);
  });
});

describe('createAdjustment cross-tenant guard', () => {
  test('returns 403 when user.restaurantId differs from params.restaurantId', async () => {
    let nextErr = null;
    const res = mockRes();
    await createAdjustment(
      { params: { restaurantId: 'aaa' }, body: { label: 'Test', amount: 10, pnlGroup: 'operating', occurredAt: '2026-04-10' }, user: { restaurantId: 'bbb' } },
      res,
      (err) => { nextErr = err; },
    );
    assert.ok(nextErr, 'next() should have been called with an error');
    assert.equal(nextErr.status, 403);
  });
});

describe('getPnlReport validation', () => {
  test('rejects bad from date', async () => {
    const res = mockRes();
    await getPnlReport({ params: { restaurantId: 'x' }, query: { from: 'nope', to: '2026-04-30' }, user: { restaurantId: 'x' } }, res, () => {});
    assert.equal(res.statusCode, 400);
  });
  test('rejects from after to', async () => {
    const res = mockRes();
    await getPnlReport({ params: { restaurantId: 'x' }, query: { from: '2026-05-01', to: '2026-04-30' }, user: { restaurantId: 'x' } }, res, () => {});
    assert.equal(res.statusCode, 400);
  });
});

describe('createAdjustment validation', () => {
  test('rejects missing label', async () => {
    const res = mockRes();
    await createAdjustment({ params: { restaurantId: 'x' }, body: { amount: 10, pnlGroup: 'operating', occurredAt: '2026-04-10' }, user: { restaurantId: 'x' } }, res, () => {});
    assert.equal(res.statusCode, 400);
  });
  test('rejects invalid pnlGroup', async () => {
    const res = mockRes();
    await createAdjustment({ params: { restaurantId: 'x' }, body: { label: 'Dep', amount: 10, pnlGroup: 'bogus', occurredAt: '2026-04-10' }, user: { restaurantId: 'x' } }, res, () => {});
    assert.equal(res.statusCode, 400);
  });
});
