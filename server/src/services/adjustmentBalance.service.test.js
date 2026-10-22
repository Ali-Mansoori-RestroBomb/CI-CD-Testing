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
      { advanceOutstanding: 5000, incentiveOwed: 0, penaltyOwed: 0, overRecovered: 0 });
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
    assert.deepEqual(b, { advanceOutstanding: 900, incentiveOwed: 0, penaltyOwed: 0, overRecovered: 0 });
  });

  test('an empty ledger is three zeroes, not undefined', () => {
    assert.deepEqual(computeBalances([]), { advanceOutstanding: 0, incentiveOwed: 0, penaltyOwed: 0, overRecovered: 0 });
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

  // The clamp above keeps `advanceOutstanding` readable, but on its own it
  // DELETES the excess: the person's repaid money stops appearing anywhere.
  // `overRecovered` is that excess, kept as its own figure so nothing is lost.
  describe('over-recovery', () => {
    test('the excess repayment surfaces as overRecovered, not as a clamped zero', () => {
      const b = computeBalances([
        row({ kind: 'advance', amount: 1000 }),
        row({ kind: 'repayment', amount: 4000 }),
      ]);
      assert.equal(b.advanceOutstanding, 0);
      assert.equal(b.overRecovered, 3000, 'the business owes this back');
    });

    // The journey that loses money today: void an approved advance and its
    // approved repayments survive it. Before overRecovered existed the person
    // dropped out of the balances table entirely and nothing said the ₹2,000
    // they had already paid back was now owed to them.
    test('voiding an advance leaves its repayments standing as money owed back', () => {
      const b = computeBalances([
        row({ kind: 'advance', amount: 5000, voided: { isVoided: true } }),
        row({ kind: 'repayment', amount: 2000 }),
      ]);
      assert.equal(b.advanceOutstanding, 0);
      assert.equal(b.overRecovered, 2000);
    });

    test('is zero while the advance still covers the repayments', () => {
      const b = computeBalances([
        row({ kind: 'advance', amount: 5000 }),
        row({ kind: 'repayment', amount: 2000 }),
      ]);
      assert.equal(b.advanceOutstanding, 3000);
      assert.equal(b.overRecovered, 0);
    });

    test('never nets into the incentive the person is separately owed', () => {
      const b = computeBalances([
        row({ kind: 'advance', amount: 1000 }),
        row({ kind: 'repayment', amount: 1500 }),
        row({ kind: 'incentive', amount: 800 }),
      ]);
      assert.equal(b.overRecovered, 500);
      assert.equal(b.incentiveOwed, 800, 'two different reasons to be owed, two figures');
    });
  });

  // Binary floats do not sum to zero here: 0.10 + 0.20 - 0.30 leaves 5.55e-17,
  // which is `> 0`. Unrounded, that keeps a fully settled person in the
  // balances table for ever showing "₹0", and every later repayment is refused
  // for exceeding an outstanding balance of five hundredths of a femto-rupee.
  test('rounds to paise, so 0.10 + 0.20 − 0.30 settles to exactly zero', () => {
    const b = computeBalances([
      row({ kind: 'advance', amount: 0.10 }),
      row({ kind: 'advance', amount: 0.20 }),
      row({ kind: 'repayment', amount: 0.30 }),
    ]);
    assert.equal(b.advanceOutstanding, 0);
    assert.equal(b.overRecovered, 0);
  });

  test('rounds an incentive total to paise too', () => {
    const b = computeBalances([
      row({ kind: 'incentive', amount: 0.10 }),
      row({ kind: 'incentive', amount: 0.20 }),
    ]);
    assert.equal(b.incentiveOwed, 0.3);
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

describe('computeBalances — penalty', () => {
  test('includes unsettled approved penalties in penaltyOwed', () => {
    const b = computeBalances([
      row({ kind: 'penalty', amount: 50 }),
      row({ kind: 'penalty', amount: 20, settledAt: new Date() }),
      row({ kind: 'penalty', amount: 30, payRunId: 'run1' }),
      row({ kind: 'penalty', amount: 40, approval: { status: 'pending' } }),
      row({ kind: 'penalty', amount: 60, voided: { isVoided: true } }),
    ]);
    assert.equal(b.penaltyOwed, 50);
  });
  test('a penalty never touches advanceOutstanding', () => {
    const b = computeBalances([row({ kind: 'advance', amount: 100 }), row({ kind: 'penalty', amount: 50 })]);
    assert.equal(b.advanceOutstanding, 100);
    assert.equal(b.penaltyOwed, 50);
  });
});
