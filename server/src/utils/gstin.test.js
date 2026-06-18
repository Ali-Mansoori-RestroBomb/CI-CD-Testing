import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValidGstin, GSTIN_REGEX } from './gstin.js';

test('isValidGstin accepts a known-good GSTIN', () => {
  assert.equal(isValidGstin('27AAAPL1234C1Z9'), true); // Maharashtra, sample
});

test('isValidGstin rejects wrong length', () => {
  assert.equal(isValidGstin('27AAAPL1234C1Z'), false);
  assert.equal(isValidGstin('27AAAPL1234C1Z99'), false);
});

test('isValidGstin rejects lowercase / mixed case', () => {
  assert.equal(isValidGstin('27aaapl1234c1z9'), false);
});

test('isValidGstin rejects empty / null / undefined', () => {
  assert.equal(isValidGstin(''), false);
  assert.equal(isValidGstin(null), false);
  assert.equal(isValidGstin(undefined), false);
});

test('GSTIN_REGEX is exported as a RegExp', () => {
  assert.ok(GSTIN_REGEX instanceof RegExp);
});
