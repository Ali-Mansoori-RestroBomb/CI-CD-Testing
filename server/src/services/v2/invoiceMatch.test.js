import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchLine, nameTokens } from './invoiceMatch.js';

const ING = [
  { _id: 'milk', name: 'Milk' },
  { _id: 'toned', name: 'Toned Milk' },
  { _id: 'powder', name: 'Milk Powder' },
  { _id: 'onion', name: 'Onion' },
  { _id: 'tomato', name: 'Tomato' },
  { _id: 'paneer', name: 'Paneer' },
  { _id: 'oil', name: 'Sunflower Oil' },
];

test('tokens drop sizes, filler words and plurals', () => {
  assert.deepEqual(nameTokens('Fresh Tomatoes 1 kg (Pack of 2)'), ['tomato']);
  assert.deepEqual(nameTokens('Onions - Nashik 5kg'), ['onion', 'nashik']);
  assert.deepEqual(nameTokens('Amul Taaza Toned Milk 1L x 12'), ['amul', 'taaza', 'toned', 'milk']);
});

test('a learned alias wins outright', () => {
  const aliases = [{ alias: 'amul taaza 1l x 12', ingredientId: 'milk', supplierItemId: 'si1' }];
  assert.deepEqual(matchLine('Amul  Taaza 1L x 12 ', { aliases, ingredients: ING }),
    { status: 'matched', ingredientId: 'milk', supplierItemId: 'si1', confidence: 1, by: 'alias' });
});

test('name containment: matched when unambiguous, suggested when the bill says much more', () => {
  const m = (d) => matchLine(d, { aliases: [], ingredients: ING });
  assert.deepEqual([m('Onion 5 kg').status, m('Onion 5 kg').ingredientId, m('Onion 5 kg').by], ['matched', 'onion', 'name']);
  // A one-word ingredient plus any other word is only a suggestion ("Coconut Milk" ≠ "Milk").
  assert.deepEqual([m('Onions Nashik').status, m('Onions Nashik').ingredientId], ['suggested', 'onion']);
  assert.deepEqual([m('Coconut Milk 400ml').status, m('Coconut Milk 400ml').ingredientId], ['suggested', 'milk']);
  assert.deepEqual([m('Fresh Tomatoes 1kg').status, m('Fresh Tomatoes 1kg').ingredientId], ['matched', 'tomato']);
  // "Toned Milk" (2 tokens) beats "Milk" (1 token) — more of the name matched.
  assert.deepEqual([m('Amul Taaza Toned Milk 1L').status, m('Amul Taaza Toned Milk 1L').ingredientId], ['matched', 'toned']);
  // Only "Milk" fully contained, but the bill says a lot more → ask.
  assert.deepEqual([m('Amul Gold Full Cream Milk').status, m('Amul Gold Full Cream Milk').ingredientId, m('Amul Gold Full Cream Milk').confidence], ['suggested', 'milk', 0.9]);
  // Half of a two-token name → suggested at 0.5.
  assert.deepEqual([m('Sunflower Seeds').status, m('Sunflower Seeds').ingredientId, m('Sunflower Seeds').confidence], ['suggested', 'oil', 0.5]);
  assert.deepEqual(m('Delivery charges'), { status: 'unmatched', ingredientId: null, supplierItemId: null, confidence: null, by: null });
});

test('a true tie is never matched', () => {
  const r = matchLine('Paneer', { aliases: [], ingredients: [{ _id: 'a', name: 'Paneer' }, { _id: 'b', name: 'paneer' }] });
  assert.equal(r.status, 'suggested');
});
