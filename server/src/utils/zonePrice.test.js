// PARITY: keep byte-identical to the server/client/pwa copies — zone-size-pricing plan.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { resolveZonePrice, applyMarkup, roundRupee } from './zonePrice.js';

describe('roundRupee', () => {
  test('rounds 110.4 down', () => assert.equal(roundRupee(110.4), 110));
  test('rounds 110.5 up', () => assert.equal(roundRupee(110.5), 111));
  test('handles null/undefined as 0', () => {
    assert.equal(roundRupee(null), 0);
    assert.equal(roundRupee(undefined), 0);
  });
});

describe('resolveZonePrice', () => {
  test('explicit hit returns zone price', () => {
    assert.equal(
      resolveZonePrice(
        { price: 100, zonePrices: [{ zone: 'ac', price: 120 }] },
        { zone: 'ac', mode: 'explicit' }
      ),
      120
    );
  });

  test('explicit miss (zone not in list) returns base', () => {
    assert.equal(
      resolveZonePrice(
        { price: 100, zonePrices: [{ zone: 'rooftop', price: 99 }] },
        { zone: 'ac', mode: 'explicit' }
      ),
      100
    );
  });

  test('inherit percent markup: base 100 + 10% = 110', () => {
    assert.equal(
      resolveZonePrice(
        { price: 100 },
        { zone: 'ac', mode: 'inherit', globalZoneCfg: { ac: { type: 'percent', value: 10 } } }
      ),
      110
    );
  });

  test('inherit flat markup: base 100 + 20 = 120', () => {
    assert.equal(
      resolveZonePrice(
        { price: 100 },
        { zone: 'ac', mode: 'inherit', globalZoneCfg: { ac: { type: 'flat', value: 20 } } }
      ),
      120
    );
  });

  test('inherit with no globalZoneCfg returns base', () => {
    assert.equal(
      resolveZonePrice({ price: 100 }, { zone: 'ac', mode: 'inherit' }),
      100
    );
  });

  test('mode none returns base regardless of zone', () => {
    assert.equal(
      resolveZonePrice(
        { price: 100, zonePrices: [{ zone: 'ac', price: 999 }] },
        { zone: 'ac', mode: 'none' }
      ),
      100
    );
  });

  test('zone null returns base', () => {
    assert.equal(
      resolveZonePrice({ price: 100 }, { zone: null, mode: 'inherit' }),
      100
    );
  });

  test('inherit percent rounding: base 99 + 10% = 108.9 -> 109', () => {
    assert.equal(
      resolveZonePrice(
        { price: 99 },
        { zone: 'ac', mode: 'inherit', globalZoneCfg: { ac: { type: 'percent', value: 10 } } }
      ),
      109
    );
  });

  test('default mode is inherit', () => {
    // No mode specified — should default to inherit
    assert.equal(
      resolveZonePrice(
        { price: 100 },
        { zone: 'ac', globalZoneCfg: { ac: { type: 'flat', value: 5 } } }
      ),
      105
    );
  });

  test('no args at all returns 0', () => {
    assert.equal(resolveZonePrice(null), 0);
    assert.equal(resolveZonePrice({}), 0);
  });
});
