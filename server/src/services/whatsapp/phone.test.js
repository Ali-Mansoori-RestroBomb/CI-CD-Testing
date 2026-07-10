import { test } from 'node:test';
import assert from 'node:assert';
import { normalizePhone } from './phone.js';

test('prepends 91 to a 10-digit number', () => {
  assert.equal(normalizePhone('9876543210'), '919876543210');
});
test('strips leading zero and prepends 91', () => {
  assert.equal(normalizePhone('09876543210'), '919876543210');
});
test('leaves an already-prefixed number as digits', () => {
  assert.equal(normalizePhone('+91 98765 43210'), '919876543210');
});
