import { describe, it, expect } from 'vitest';
import { categoryTint, TINTS } from '../categoryTint.js';

describe('categoryTint', () => {
  it('is deterministic for the same category', () => {
    expect(categoryTint('Starters')).toEqual(categoryTint('Starters'));
  });

  it('returns one of the known tint sets', () => {
    const t = categoryTint('Main Course');
    expect(t).toHaveProperty('bg');
    expect(t).toHaveProperty('fg');
    expect(TINTS).toContainEqual(t);
  });

  it('returns a neutral default for empty input', () => {
    expect(categoryTint('')).toEqual(categoryTint(undefined));
    expect(categoryTint('').bg).toContain('gray');
  });

  it('spreads different categories across more than one tint', () => {
    const uniq = new Set(
      ['Starters', 'Main Course', 'Desserts', 'Beverages', 'Breads', 'Rice', 'Soups', 'Salads']
        .map((c) => categoryTint(c).bg)
    );
    expect(uniq.size).toBeGreaterThan(1);
  });
});
