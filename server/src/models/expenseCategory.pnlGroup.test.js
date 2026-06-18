import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { PNL_GROUP_DEFAULTS } from './ExpenseCategory.js';

describe('PNL_GROUP_DEFAULTS', () => {
  test('Raw Material maps to cogs', () => {
    assert.equal(PNL_GROUP_DEFAULTS['Raw Material / Purchase'], 'cogs');
  });
  test('Salary maps to labour', () => {
    assert.equal(PNL_GROUP_DEFAULTS['Salary / Wages'], 'labour');
  });
  test('Owner Withdrawal maps to excluded', () => {
    assert.equal(PNL_GROUP_DEFAULTS['Owner Withdrawal / Drawings'], 'excluded');
  });
  test('Rent maps to operating', () => {
    assert.equal(PNL_GROUP_DEFAULTS['Rent'], 'operating');
  });
});
