import { describe, it, expect } from 'vitest';
import { toBaseQuantity, subUnitFor, entryUnitOptions, convertQuantity } from '../unitConvert.js';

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

describe('convertQuantity (into the ingredient stock unit)', () => {
  it('2 kg → 2000 when stock unit is g', () => {
    expect(convertQuantity(2, 'kg', 'g')).toBe(2000);
  });
  it('500 g → 0.5 when stock unit is kg', () => {
    expect(convertQuantity(500, 'g', 'kg')).toBe(0.5);
  });
  it('same unit is a no-op (2 g → 2)', () => {
    expect(convertQuantity(2, 'g', 'g')).toBe(2);
  });
  it('unknown / piece units fall back to the entered qty', () => {
    expect(convertQuantity(3, 'piece', 'piece')).toBe(3);
    expect(convertQuantity(4, 'pack', 'pack')).toBe(4);
  });
});
