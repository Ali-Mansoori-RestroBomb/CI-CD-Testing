// PARITY: keep byte-identical to the server/client/pwa copies — zone-size-pricing plan.
import { describe, it, expect } from 'vitest';
import { resolveZonePrice, applyMarkup, roundRupee } from '../zonePrice.js';

describe('roundRupee', () => {
  it('rounds 110.4 down', () => expect(roundRupee(110.4)).toBe(110));
  it('rounds 110.5 up', () => expect(roundRupee(110.5)).toBe(111));
  it('handles null/undefined as 0', () => {
    expect(roundRupee(null)).toBe(0);
    expect(roundRupee(undefined)).toBe(0);
  });
});

describe('resolveZonePrice', () => {
  it('explicit hit returns zone price', () => {
    expect(
      resolveZonePrice(
        { price: 100, zonePrices: [{ zone: 'ac', price: 120 }] },
        { zone: 'ac', mode: 'explicit' }
      )
    ).toBe(120);
  });

  it('explicit miss (zone not in list) returns base', () => {
    expect(
      resolveZonePrice(
        { price: 100, zonePrices: [{ zone: 'rooftop', price: 99 }] },
        { zone: 'ac', mode: 'explicit' }
      )
    ).toBe(100);
  });

  it('inherit percent markup: base 100 + 10% = 110', () => {
    expect(
      resolveZonePrice(
        { price: 100 },
        { zone: 'ac', mode: 'inherit', globalZoneCfg: { ac: { type: 'percent', value: 10 } } }
      )
    ).toBe(110);
  });

  it('inherit flat markup: base 100 + 20 = 120', () => {
    expect(
      resolveZonePrice(
        { price: 100 },
        { zone: 'ac', mode: 'inherit', globalZoneCfg: { ac: { type: 'flat', value: 20 } } }
      )
    ).toBe(120);
  });

  it('inherit with no globalZoneCfg returns base', () => {
    expect(
      resolveZonePrice({ price: 100 }, { zone: 'ac', mode: 'inherit' })
    ).toBe(100);
  });

  it('mode none returns base regardless of zone', () => {
    expect(
      resolveZonePrice(
        { price: 100, zonePrices: [{ zone: 'ac', price: 999 }] },
        { zone: 'ac', mode: 'none' }
      )
    ).toBe(100);
  });

  it('zone null returns base', () => {
    expect(
      resolveZonePrice({ price: 100 }, { zone: null, mode: 'inherit' })
    ).toBe(100);
  });

  it('inherit percent rounding: base 99 + 10% = 108.9 -> 109', () => {
    expect(
      resolveZonePrice(
        { price: 99 },
        { zone: 'ac', mode: 'inherit', globalZoneCfg: { ac: { type: 'percent', value: 10 } } }
      )
    ).toBe(109);
  });

  it('default mode is inherit', () => {
    // No mode specified — should default to inherit
    expect(
      resolveZonePrice(
        { price: 100 },
        { zone: 'ac', globalZoneCfg: { ac: { type: 'flat', value: 5 } } }
      )
    ).toBe(105);
  });

  it('no args at all returns 0', () => {
    expect(resolveZonePrice(null)).toBe(0);
    expect(resolveZonePrice({})).toBe(0);
  });
});
