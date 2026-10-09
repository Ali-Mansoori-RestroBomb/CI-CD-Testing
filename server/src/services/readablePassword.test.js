import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateReadablePassword, READABLE_PASSWORD_BITS } from './readablePassword.js';

const SHAPE = /^([bdfghjkmnprstvwz][aeiou]){2}(-([bdfghjkmnprstvwz][aeiou]){2}){2}-\d{2}$/;

test('shape is three CVCV chunks and two digits', () => {
  for (let i = 0; i < 200; i++) assert.match(generateReadablePassword(), SHAPE);
});

test('entropy is at least 38 bits', () => {
  assert.ok(READABLE_PASSWORD_BITS >= 38, `got ${READABLE_PASSWORD_BITS}`);
});

test('no repeats in 2000 draws', () => {
  const seen = new Set();
  for (let i = 0; i < 2000; i++) seen.add(generateReadablePassword());
  assert.equal(seen.size, 2000);
});
