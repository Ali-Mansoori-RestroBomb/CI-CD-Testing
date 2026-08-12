import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseAvailability, effectiveStatus } from '../commandGrammar.js';

describe('parseAvailability', () => {
  const cases = [
    ['break pe ja raha hoon', 'break'],
    ['break le raha hoon', 'break'],
    ['chai peene ja raha hoon', 'break'],
    ['wapas aa gaya', 'free'],
    ['wapas aagaya', 'free'],
    ['main free hoon', 'free'],
  ];
  for (const [text, status] of cases) {
    it(`"${text}" -> ${status}`, () => {
      assert.equal(parseAvailability(text)?.status, status);
    });
  }

  it('ordinary kitchen talk is not a status change', () => {
    assert.equal(parseAvailability('do naan bana do'), null);
    assert.equal(parseAvailability('ho gaya'), null);
    assert.equal(parseAvailability('table 4 ka order'), null);
  });

  it('coming back wins over the word break in the same sentence', () => {
    assert.equal(parseAvailability('break se wapas aa gaya')?.status, 'free');
  });
});

describe('effectiveStatus — busy is derived, break is declared', () => {
  it('a declared break wins over having work in flight', () => {
    assert.equal(effectiveStatus('break', 3), 'break');
  });
  it('away wins too — a disconnected phone is not assignable', () => {
    assert.equal(effectiveStatus('away', 3), 'away');
  });
  it('free with questions in flight is busy without anyone saying so', () => {
    assert.equal(effectiveStatus('free', 1), 'busy');
  });
  it('free with nothing in flight stays free', () => {
    assert.equal(effectiveStatus('free', 0), 'free');
  });
  it('defaults the count so a missing argument cannot read as busy', () => {
    assert.equal(effectiveStatus('free'), 'free');
  });
});
