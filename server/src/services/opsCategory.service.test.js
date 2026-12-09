import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CATEGORIES,
  categoryKeyFor,
  MAX_CATEGORIES,
} from './opsCategory.service.js';

test('the three defaults keep the keys the old phase enum used', () => {
  // Not cosmetic: the migration maps a task's existing `phase` value straight
  // onto its new `category`, so these keys must be exactly the old enum.
  assert.deepEqual(DEFAULT_CATEGORIES.map((c) => c.key), ['opening', 'during', 'closing']);
  assert.deepEqual(DEFAULT_CATEGORIES.map((c) => c.order), [0, 1, 2]);
});

test('a key is slugged from the label', () => {
  assert.equal(categoryKeyFor('Supplier day', []), 'supplier-day');
  assert.equal(categoryKeyFor('  Machine  ', []), 'machine');
  assert.equal(categoryKeyFor('Prep & Dispatch', []), 'prep-dispatch');
});

test('a clashing key gets a suffix rather than colliding', () => {
  assert.equal(categoryKeyFor('Opening', ['opening']), 'opening-2');
  assert.equal(categoryKeyFor('Opening', ['opening', 'opening-2']), 'opening-3');
});

test('a label with no usable characters still produces a key', () => {
  // Emoji-only or punctuation-only labels must not yield '' — an empty key
  // would make every task in that category unreachable.
  const k = categoryKeyFor('!!!', []);
  assert.ok(k.length > 0, 'empty key generated');
  assert.equal(categoryKeyFor('!!!', [k]) === k, false, 'clash not avoided');
});

test('the cap is a number the builder can show', () => {
  assert.equal(typeof MAX_CATEGORIES, 'number');
  assert.ok(MAX_CATEGORIES >= 3);
});
