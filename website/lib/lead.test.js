import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isValidIndianPhone, waLink } from './lead.js';

test('validates 10-digit Indian mobiles', () => {
  assert.equal(isValidIndianPhone('9876543210'), true);
  assert.equal(isValidIndianPhone('+91 98765 43210'), true);
  assert.equal(isValidIndianPhone('91-9876543210'), true);
  assert.equal(isValidIndianPhone('1234567890'), false); // starts with 1
  assert.equal(isValidIndianPhone('98765'), false);
  assert.equal(isValidIndianPhone(''), false);
});

test('waLink builds wa.me URL, null when number empty', () => {
  assert.equal(
    waLink('919876543210', 'Hi RestroBomb'),
    'https://wa.me/919876543210?text=Hi%20RestroBomb'
  );
  assert.equal(waLink('', 'Hi'), null);
  assert.equal(waLink(undefined, 'Hi'), null);
});
