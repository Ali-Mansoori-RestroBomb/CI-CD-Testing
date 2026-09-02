import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { computeBalances, countsTowardBalance } from './adjustmentBalance.service.js';

const row = (over = {}) => ({
  kind: 'advance',
  amount: 1000,
  approval: { status: 'approved' },
  voided: { isVoided: false },
  paidAt: null,
  ...over,
});

describe('countsTowardBalance', () => {
  test('an approved, unvoided row counts', () => {
    assert.equal(countsTowardBalance(row()), true);
  });
  test('a pending row does not — it is a request, not a debt', () => {
    assert.equal(countsTowardBalance(row({ approval: { status: 'pending' } })), false);
  });
  test('a rejected row does not', () => {
    assert.equal(countsTowardBalance(row({ approval: { status: 'rejected' } })), false);
  });
  test('a voided row does not, even though it was approved', () => {
    assert.equal(countsTowardBalance(row({ voided: { isVoided: true } })), false);
  });
});

describe('computeBalances', () => {
  test('an advance is owed BY the person', () => {
    assert.deepEqual(computeBalances([row({ kind: 'advance', amount: 5000 })]),
      { advanceOutstanding: 5000, incentiveOwed: 0 });
  });

  test('a repayment reduces what they owe', () => {
    const b = computeBalances([
      row({ kind: 'advance', amount: 5000 }),
      row({ kind: 'repayment', amount: 2000 }),
    ]);
    assert.equal(b.advanceOutstanding, 3000);
  });

  test('an unpaid incentive is owed TO the person, and never nets against an advance', () => {
    const b = computeBalances([
      row({ kind: 'advance', amount: 5000 }),
      row({ kind: 'incentive', amount: 1500 }),
    ]);
    assert.equal(b.advanceOutstanding, 5000, 'an incentive must not reduce a debt');
    assert.equal(b.incentiveOwed, 1500);
  });

  test('an incentive already paid out is no longer owed', () => {
    const b = computeBalances([row({ kind: 'incentive', amount: 1500, paidAt: new Date() })]);
    assert.equal(b.incentiveOwed, 0);
  });

  test('excludes pending, rejected and voided rows independently', () => {
    const b = computeBalances([
      row({ kind: 'advance', amount: 1000, approval: { status: 'pending' } }),
      row({ kind: 'advance', amount: 2000, approval: { status: 'rejected' } }),
      row({ kind: 'advance', amount: 4000, voided: { isVoided: true } }),
      row({ kind: 'incentive', amount: 500, approval: { status: 'pending' } }),
      row({ kind: 'advance', amount: 900 }),
    ]);
    assert.deepEqual(b, { advanceOutstanding: 900, incentiveOwed: 0 });
  });

  test('an empty ledger is two zeroes, not undefined', () => {
    assert.deepEqual(computeBalances([]), { advanceOutstanding: 0, incentiveOwed: 0 });
  });

  // Over-recovery is refused at the API, but the maths must not invent a
  // negative debt if a bad row ever reaches it.
  test('never reports a negative outstanding', () => {
    const b = computeBalances([
      row({ kind: 'advance', amount: 1000 }),
      row({ kind: 'repayment', amount: 4000 }),
    ]);
    assert.equal(b.advanceOutstanding, 0);
  });

  test('throws on a non-finite amount, naming the row', () => {
    assert.throws(
      () => computeBalances([
        row({ kind: 'advance', amount: 5000 }),
        row({ kind: 'advance', amount: undefined, _id: 'row123' }),
      ]),
      /Invalid amount in adjustment row/,
      'must throw on undefined amount'
    );
  });

  test('an advance with paidAt set still counts toward advanceOutstanding', () => {
    const b = computeBalances([
      row({ kind: 'advance', amount: 3000, paidAt: new Date() }),
    ]);
    assert.equal(b.advanceOutstanding, 3000, 'paidAt does not affect advances');
  });

  test('a repayment with paidAt set still reduces advanceOutstanding', () => {
    const b = computeBalances([
      row({ kind: 'advance', amount: 5000 }),
      row({ kind: 'repayment', amount: 1000, paidAt: new Date() }),
    ]);
    assert.equal(b.advanceOutstanding, 4000, 'paidAt does not affect repayments');
  });
});
