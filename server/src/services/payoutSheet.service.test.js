// server/src/services/payoutSheet.service.test.js
//
// Pure. The sheet is what the owner actually pays from, so the rules about
// what does NOT appear on it matter as much as the columns: a zero line is not
// a payment, and somebody with no bank details still has to be visible or they
// get silently skipped on payday.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildPayoutRows, PAYOUT_COLUMNS } from './payoutSheet.service.js';

const run = (lines) => ({
  _id: 'R1', period: { year: 2026, month: 9 }, lines,
});
const line = (over = {}) => ({ staffId: 'S1', name: 'Ramesh', netPay: 27500, ...over });
const emp = (over = {}) => ({ staffId: 'S1', bankAccountNumber: '123456789012', bankIfsc: 'HDFC0001234', ...over });

describe('buildPayoutRows', () => {
  test('one row per person, with the net figure and a reference', () => {
    const rows = buildPayoutRows({ run: run([line()]), employments: [emp()] });
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0], {
      name: 'Ramesh', accountNumber: '123456789012', ifsc: 'HDFC0001234',
      amount: 27500, reference: 'PAYROLL-2026-09-Ramesh',
    });
  });

  test('the columns are fixed and in a stated order', () => {
    assert.deepEqual(PAYOUT_COLUMNS, ['name', 'accountNumber', 'ifsc', 'amount', 'reference']);
  });

  test('somebody with no bank details is still listed, with the cells blank', () => {
    const rows = buildPayoutRows({ run: run([line()]), employments: [emp({ bankAccountNumber: undefined, bankIfsc: undefined })] });
    assert.equal(rows[0].accountNumber, '');
    assert.equal(rows[0].ifsc, '');
    assert.equal(rows[0].amount, 27500, 'they are still owed the money');
  });

  test('a person with an employment record missing entirely still appears', () => {
    const rows = buildPayoutRows({ run: run([line()]), employments: [] });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].accountNumber, '');
  });

  test('a zero net line is not a payment and is left off', () => {
    const rows = buildPayoutRows({
      run: run([line(), line({ staffId: 'S2', name: 'Sunita', netPay: 0 })]),
      employments: [emp()],
    });
    assert.deepEqual(rows.map((r) => r.name), ['Ramesh']);
  });

  test('the reference is unique per person within the month', () => {
    const rows = buildPayoutRows({
      run: run([line(), line({ staffId: 'S2', name: 'Sunita', netPay: 100 })]),
      employments: [emp(), emp({ staffId: 'S2' })],
    });
    assert.equal(new Set(rows.map((r) => r.reference)).size, 2);
  });

  test('two people with the same name still get distinct references', () => {
    const rows = buildPayoutRows({
      run: run([line(), line({ staffId: 'S2', netPay: 100 })]),
      employments: [emp(), emp({ staffId: 'S2' })],
    });
    assert.equal(new Set(rows.map((r) => r.reference)).size, 2);
  });
});
