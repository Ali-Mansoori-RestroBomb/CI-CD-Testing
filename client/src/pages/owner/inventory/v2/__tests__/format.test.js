/**
 * fmt() — the one stock-quantity formatter shared by every v2 screen
 * (Finding 3 of the whole-branch review: this used to be six separate copies,
 * five at 2-decimal precision and one — ProduceSheet's — at 3, so the same
 * 0.125 kg ingredient read "0.13" on Count it and "0.125" on Produce).
 *
 * Assertions:
 *   1. A whole number renders with no decimal point
 *   2. Trailing zeros are trimmed (1.50 -> "1.5")
 *   3. 0.125 renders in full — the exact figure that used to drift between
 *      sheets — proving the 3-decimal precision choice actually fixes it
 *   4. A figure with more than 3 decimals is rounded to 3, matching the
 *      server's own round3()
 *   5. Non-numeric / missing input falls back to "0" rather than "NaN"
 */
import { describe, it, expect } from 'vitest';
import { fmt } from '../format.js';

describe('fmt', () => {
  it('renders a whole number with no decimal point', () => {
    expect(fmt(12)).toBe('12');
    expect(fmt(0)).toBe('0');
  });

  it('trims trailing zeros', () => {
    expect(fmt(1.5)).toBe('1.5');
    expect(fmt(4.2)).toBe('4.2');
  });

  it('renders 0.125 in full — the figure that used to drift between sheets', () => {
    expect(fmt(0.125)).toBe('0.125');
  });

  it('rounds a figure with more than 3 decimals to 3, matching the server\'s round3()', () => {
    expect(fmt(0.12345)).toBe('0.123');
  });

  it('falls back to "0" for non-numeric or missing input', () => {
    expect(fmt(undefined)).toBe('0');
    expect(fmt(null)).toBe('0');
    expect(fmt('not a number')).toBe('0');
  });
});
