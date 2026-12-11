import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, scoreMatch, bestMatches } from './itemMatcher.service.js';

describe('itemMatcher.normalize', () => {
  it('lowercases and strips punctuation', () => {
    assert.equal(normalize('  Masala-Dosa!  '), 'masala dosa');
  });
  it('collapses whitespace', () => {
    assert.equal(normalize('Chicken    Biryani'), 'chicken biryani');
  });
  it('preserves non-latin letters (Devanagari, Tamil)', () => {
    assert.equal(normalize('दाल मखनी'), 'दाल मखनी');
    assert.equal(normalize('மசாலா தோசை!'), 'மசாலா தோசை');
  });
});

describe('itemMatcher.scoreMatch', () => {
  it('returns 100 for identical normalized strings', () => {
    assert.equal(scoreMatch('Masala Dosa', 'masala-dosa'), 100);
  });
  it('scores close variants high', () => {
    const s = scoreMatch('Filter Coffee', 'Filter Coffe');
    assert.ok(s >= 85 && s < 100, `expected 85-99, got ${s}`);
  });
  it('scores unrelated items low', () => {
    const s = scoreMatch('Masala Dosa', 'Chicken Biryani');
    assert.ok(s < 50, `expected < 50, got ${s}`);
  });
  it('handles empty strings', () => {
    assert.equal(scoreMatch('', 'anything'), 0);
    assert.equal(scoreMatch('anything', ''), 0);
  });
  it('scores identical non-latin strings as 100', () => {
    assert.equal(scoreMatch('दाल मखनी', 'दाल मखनी'), 100);
  });
});

describe('itemMatcher.bestMatches', () => {
  const ourMenu = [
    { _id: '1', name: 'Masala Dosa' },
    { _id: '2', name: 'Filter Coffee' },
    { _id: '3', name: 'Idli Sambar' },
  ];
  const dynoCatalog = [
    { id: 'sw_1', name: 'Masala Dosa (₹120)' },
    { id: 'sw_2', name: 'Filter Coffe' },
    { id: 'sw_3', name: 'Chicken Biryani' },
  ];

  it('auto-matches high-score pairs', () => {
    const out = bestMatches(ourMenu, dynoCatalog);
    const dosa = out.find((r) => r.menuItemId === '1');
    assert.equal(dosa.externalItemId, 'sw_1');
    assert.ok(dosa.score >= 85);
    assert.equal(dosa.confidence, 'auto');
  });
  it('flags medium-score pairs for confirmation', () => {
    const out = bestMatches(ourMenu, dynoCatalog);
    const coffee = out.find((r) => r.menuItemId === '2');
    assert.equal(coffee.externalItemId, 'sw_2');
    assert.equal(coffee.confidence, 'confirm');
  });
  it('returns null externalItemId when no good match', () => {
    const out = bestMatches(ourMenu, dynoCatalog);
    const idli = out.find((r) => r.menuItemId === '3');
    assert.equal(idli.externalItemId, null);
    assert.equal(idli.confidence, 'manual');
  });
});
