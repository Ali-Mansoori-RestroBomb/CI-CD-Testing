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

test('phoneVariants: a 10-digit number also matches its 91-prefixed form', async () => {
  const { phoneVariants } = await import('./phone.js');
  assert.deepEqual(phoneVariants('9876543210').sort(), ['919876543210', '9876543210']);
});
test('phoneVariants: a 91-prefixed number also matches its bare 10 digits', async () => {
  const { phoneVariants } = await import('./phone.js');
  assert.deepEqual(phoneVariants('+91 98765 43210').sort(), ['919876543210', '9876543210']);
});
test('phoneVariants: a non-Indian length is left alone', async () => {
  const { phoneVariants } = await import('./phone.js');
  assert.deepEqual(phoneVariants('4475551234567'), ['4475551234567']);
});
