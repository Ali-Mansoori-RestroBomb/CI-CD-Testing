import { describe, it, expect } from 'vitest';
import { computeChange, parseTendered, tenderSuggestions } from '../cashChange.js';

describe('computeChange', () => {
  it('the case that was asked for: ₹500 against a ₹493 bill returns ₹7', () => {
    const r = computeChange('500', 493);
    expect(r.state).toBe('change');
    expect(r.change).toBe(7);
  });

  it('exact money is change of zero, not "short"', () => {
    const r = computeChange('493', 493);
    expect(r.state).toBe('change');
    expect(r.change).toBe(0);
    expect(r.shortBy).toBe(0);
  });

  it('says how much is still owed when the note is too small', () => {
    const r = computeChange('400', 493);
    expect(r.state).toBe('short');
    expect(r.shortBy).toBe(93);
    expect(r.change).toBe(0);
  });

  it('an empty box is not an error', () => {
    expect(computeChange('', 493).state).toBe('empty');
    expect(computeChange(null, 493).state).toBe('empty');
    expect(computeChange('   ', 493).state).toBe('empty');
  });

  it('refuses text rather than reading it as zero', () => {
    // A silent 0 would print "short by ₹493" under a note already on the counter.
    expect(computeChange('abc', 493).state).toBe('invalid');
    expect(computeChange('5o0', 493).state).toBe('invalid');
    expect(computeChange('-50', 493).state).toBe('invalid');
  });

  it('is exact on paise, where floating point is not', () => {
    // 500 - 493.5 === 6.500000000000036 as JS numbers.
    expect(computeChange('500', 493.5).change).toBe(6.5);
    expect(computeChange('1000', 142.85).change).toBe(857.15);
    expect(computeChange('200', 63.02).change).toBe(136.98);
  });

  it('accepts what a counter actually types', () => {
    expect(computeChange('₹500', 493).change).toBe(7);
    expect(computeChange('1,000', 493).change).toBe(507);
    expect(computeChange(' 500 ', 493).change).toBe(7);
    expect(computeChange(500, 493).change).toBe(7);
  });

  it('treats a zero or missing bill as nothing owed', () => {
    expect(computeChange('500', 0).change).toBe(500);
    expect(computeChange('500', undefined).change).toBe(500);
  });
});

describe('parseTendered', () => {
  it('returns paise, so callers cannot reintroduce the rounding', () => {
    expect(parseTendered('500')).toBe(50000);
    expect(parseTendered('493.55')).toBe(49355);
  });

  it('is null for anything unusable', () => {
    expect(parseTendered('')).toBeNull();
    expect(parseTendered('.')).toBeNull();
    expect(parseTendered('abc')).toBeNull();
    expect(parseTendered(null)).toBeNull();
  });
});

describe('tenderSuggestions', () => {
  it('offers the exact amount first, then the notes a wallet holds', () => {
    expect(tenderSuggestions(493)).toEqual([493, 500, 1000, 2000]);
  });

  it('never offers the bill amount twice on a round bill', () => {
    // The exact-amount chip already covers ₹500; a second ₹500 would be the one
    // note the customer is least likely to need change for.
    expect(tenderSuggestions(500)).toEqual([500, 600, 1000, 2000]);
  });

  it('climbs from a small bill to real notes', () => {
    expect(tenderSuggestions(40)).toEqual([40, 100, 500, 1000]);
  });

  it('climbs sensibly on a larger bill', () => {
    expect(tenderSuggestions(1250)).toEqual([1250, 1300, 1500, 2000]);
  });

  it('has nothing to suggest for a zero bill', () => {
    expect(tenderSuggestions(0)).toEqual([]);
    expect(tenderSuggestions(undefined)).toEqual([]);
  });
});
