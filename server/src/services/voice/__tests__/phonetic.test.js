import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foldToken, foldPhrase } from '../phonetic.js';

test('merges spelling/accent variants of the same word', () => {
  const groups = [
    ['coffee', 'cofee', 'kofi'],
    ['masala', 'masaala'],
    ['paneer', 'panir', 'paneir'],
    ['roti', 'rotii', 'rotti'],
    ['samosa', 'samosaa'],
    ['tikka', 'tika'],
  ];
  for (const g of groups) {
    const keys = new Set(g.map(foldToken));
    assert.equal(keys.size, 1, `${g.join('/')} did not fold to one key: ${[...keys].join(', ')}`);
  }
});

test('does NOT merge different-but-confusable words (that is a context problem)', () => {
  // punch vs paanch differ in vowel — the fold must keep them apart so the grammar's
  // whole-utterance/context rule (not the fold) decides which is meant.
  assert.notEqual(foldToken('punch'), foldToken('paanch'));
});

test('empty / non-alpha input folds to empty string', () => {
  assert.equal(foldToken(''), '');
  assert.equal(foldToken('123'), '');
  assert.equal(foldToken(null), '');
});

test('foldPhrase folds each token and rejoins', () => {
  assert.equal(foldPhrase('Masaala Chaai'), `${foldToken('masaala')} ${foldToken('chaai')}`);
});
