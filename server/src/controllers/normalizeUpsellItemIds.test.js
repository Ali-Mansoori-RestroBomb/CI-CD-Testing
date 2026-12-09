// Upsell-link sanitizer: valid ObjectIds only, deduped, self excluded, max 6.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeUpsellItemIds } from './menu.controller.js';

const id = (n) => n.toString().padStart(24, 'a');

test('keeps valid ids, drops junk and duplicates, caps at 6', () => {
  const raw = [id(1), 'nonsense', id(1), id(2), null, id(3), id(4), id(5), id(6), id(7)];
  const out = normalizeUpsellItemIds(raw);
  assert.deepEqual(out, [id(1), id(2), id(3), id(4), id(5), id(6)]);
});

test('excludes the item itself (no self-upsell loop)', () => {
  const out = normalizeUpsellItemIds([id(1), id(2)], id(1));
  assert.deepEqual(out, [id(2)]);
});

test('non-array input → undefined (field untouched)', () => {
  assert.equal(normalizeUpsellItemIds('x'), undefined);
  assert.equal(normalizeUpsellItemIds(undefined), undefined);
});

test('empty array stays empty (clears the links)', () => {
  assert.deepEqual(normalizeUpsellItemIds([]), []);
});
