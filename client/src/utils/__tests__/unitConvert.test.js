import { describe, it, expect } from 'vitest';
import { toBaseQuantity, subUnitFor, entryUnitOptions } from '../unitConvert.js';

describe('toBaseQuantity', () => {
  it('g → kg conversion', () => {
    expect(toBaseQuantity(22, 'g', 'kg')).toBe(0.022);
  });

  it('ml → litre conversion', () => {
    expect(toBaseQuantity(500, 'ml', 'litre')).toBe(0.5);
  });

  it('piece → piece (no conversion)', () => {
    expect(toBaseQuantity(6, 'piece', 'piece')).toBe(6);
  });

  it('same unit (kg → kg) returns quantity as-is', () => {
    expect(toBaseQuantity(2, 'kg', 'kg')).toBe(2);
  });

  it('empty entry unit → factor 1', () => {
    expect(toBaseQuantity(2, '', 'kg')).toBe(2);
  });

  it('unknown entry unit → factor 1, no throw', () => {
    expect(() => {
      expect(toBaseQuantity(2, 'scoop', 'kg')).toBe(2);
    }).not.toThrow();
  });
});

describe('subUnitFor', () => {
  it('kg → g', () => {
    expect(subUnitFor('kg')).toBe('g');
  });

  it('litre → ml', () => {
    expect(subUnitFor('litre')).toBe('ml');
  });
});

describe('entryUnitOptions', () => {
  it('kg → [g, kg]', () => {
    expect(entryUnitOptions('kg')).toEqual(['g', 'kg']);
  });
});
