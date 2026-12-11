import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { orderTenderBuckets, isSplitTender } from './paymentTender.js';

describe('paymentTender.orderTenderBuckets', () => {
  it('single cash order → one cash line for its total', () => {
    const o = { paymentMethod: 'cash', total: 247 };
    assert.deepEqual(orderTenderBuckets(o), [{ method: 'cash', amount: 247 }]);
  });

  it('folds manual → cash by default', () => {
    const o = { paymentMethod: 'manual', total: 100 };
    assert.deepEqual(orderTenderBuckets(o), [{ method: 'cash', amount: 100 }]);
  });

  it('keeps manual when fold disabled', () => {
    const o = { paymentMethod: 'manual', total: 100 };
    assert.deepEqual(orderTenderBuckets(o, { foldManualToCash: false }), [{ method: 'manual', amount: 100 }]);
  });

  it('null method → unpaid', () => {
    assert.deepEqual(orderTenderBuckets({ total: 50 }), [{ method: 'unpaid', amount: 50 }]);
  });

  it('split cash+upi distributes the order total by proportion', () => {
    const o = {
      paymentMethod: 'manual',
      total: 247,
      payment: { split: [{ method: 'cash', amount: 100 }, { method: 'upi', amount: 147 }] },
    };
    const b = orderTenderBuckets(o);
    assert.deepEqual(b, [{ method: 'cash', amount: 100 }, { method: 'upi', amount: 147 }]);
    assert.equal(b.reduce((s, r) => s + r.amount, 0), 247);
  });

  it('distributes a DIFFERENT amount by the split proportions (e.g. per-order share)', () => {
    // split proportions 100:147 applied to an order total of 100 → 40.49 / 59.51
    const o = {
      paymentMethod: 'manual',
      total: 100,
      payment: { split: [{ method: 'cash', amount: 100 }, { method: 'upi', amount: 147 }] },
    };
    const b = orderTenderBuckets(o);
    const sum = b.reduce((s, r) => s + r.amount, 0);
    assert.equal(sum, 100, 'parts sum exactly to the order total');
    const cash = b.find((r) => r.method === 'cash').amount;
    assert.ok(Math.abs(cash - 40.49) < 0.02, `cash ~40.49, got ${cash}`);
  });

  it('merges same-method split rows (cash + manual → one cash line)', () => {
    const o = {
      total: 300,
      payment: { split: [{ method: 'cash', amount: 100 }, { method: 'manual', amount: 50 }, { method: 'upi', amount: 150 }] },
    };
    const b = orderTenderBuckets(o);
    const cash = b.find((r) => r.method === 'cash');
    const upi = b.find((r) => r.method === 'upi');
    assert.equal(cash.amount, 150);
    assert.equal(upi.amount, 150);
    assert.equal(b.length, 2);
  });

  it('a single positive split row is NOT treated as split', () => {
    const o = { paymentMethod: 'upi', total: 80, payment: { split: [{ method: 'upi', amount: 80 }] } };
    assert.equal(isSplitTender(o), false);
    assert.deepEqual(orderTenderBuckets(o), [{ method: 'upi', amount: 80 }]);
  });

  it('isSplitTender true only for 2+ positive rows', () => {
    assert.equal(isSplitTender({ payment: { split: [{ method: 'cash', amount: 10 }, { method: 'upi', amount: 5 }] } }), true);
    assert.equal(isSplitTender({ payment: { split: [{ method: 'cash', amount: 10 }, { method: 'upi', amount: 0 }] } }), false);
    assert.equal(isSplitTender({ paymentMethod: 'cash', total: 10 }), false);
  });
});
