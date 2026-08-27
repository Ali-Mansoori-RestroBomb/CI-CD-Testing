import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { areaPrintersFor } from './areaPrinters.js';

/** An outlet shaped like Kathiyawadi: two halls, three counters. */
const RESTAURANT = {
  flags: { areaPrinterRouting: true },
  settings: {
    serviceAreas: [
      { name: 'AC Hall 1', billPrinterKey: 'area-ac-hall-1', kotFallbackKey: 'area-ac-hall-1' },
      { name: 'AC Hall 2', billPrinterKey: 'area-ac-hall-2', kotFallbackKey: 'area-ac-hall-2' },
      { name: 'Toy shop', billPrinterKey: 'area-toy-shop' },
      { name: 'Main counter' },
    ],
  },
};

describe('areaPrintersFor', () => {
  test('an order from a configured area uses that area\'s printers', () => {
    const out = areaPrintersFor({ serviceArea: 'AC Hall 1' }, RESTAURANT);
    assert.equal(out.billKey, 'area-ac-hall-1');
    assert.equal(out.kotFallbackKey, 'area-ac-hall-1');
    assert.equal(out.areaName, 'AC Hall 1');
  });

  test('an area with only a bill printer keeps the global kitchen fallback', () => {
    // The toy shop bills its own sales but has no kitchen behind it.
    const out = areaPrintersFor({ serviceArea: 'Toy shop' }, RESTAURANT);
    assert.equal(out.billKey, 'area-toy-shop');
    assert.equal(out.kotFallbackKey, 'kot');
  });

  test('an area configured with neither key falls back to both globals', () => {
    const out = areaPrintersFor({ serviceArea: 'Main counter' }, RESTAURANT);
    assert.equal(out.billKey, 'bill');
    assert.equal(out.kotFallbackKey, 'kot');
    assert.equal(out.areaName, 'Main counter');
  });

  test('the flag off ignores every area — today\'s behaviour exactly', () => {
    const off = { ...RESTAURANT, flags: { areaPrinterRouting: false } };
    const out = areaPrintersFor({ serviceArea: 'AC Hall 1' }, off);
    assert.equal(out.billKey, 'bill');
    assert.equal(out.kotFallbackKey, 'kot');
    assert.equal(out.areaName, null);
  });

  test('a missing flags object is treated as off', () => {
    const none = { settings: RESTAURANT.settings };
    assert.equal(areaPrintersFor({ serviceArea: 'AC Hall 1' }, none).billKey, 'bill');
  });

  test('an order with no area uses the globals', () => {
    assert.equal(areaPrintersFor({}, RESTAURANT).billKey, 'bill');
    assert.equal(areaPrintersFor({}, RESTAURANT).areaName, null);
  });

  test('an area name matching nothing configured uses the globals', () => {
    // A table whose floorOrWing was never added to serviceAreas. Print anyway.
    const out = areaPrintersFor({ serviceArea: 'Terrace' }, RESTAURANT);
    assert.equal(out.billKey, 'bill');
    assert.equal(out.kotFallbackKey, 'kot');
    assert.equal(out.areaName, null);
  });

  test('area names match exactly, not case-insensitively', () => {
    // floorOrWing is free text and the settings UI seeds from it, so the two
    // agree by construction. Loose matching would silently merge two real areas.
    assert.equal(areaPrintersFor({ serviceArea: 'ac hall 1' }, RESTAURANT).billKey, 'bill');
  });

  test('junk cannot break resolution', () => {
    assert.equal(areaPrintersFor(null, RESTAURANT).billKey, 'bill');
    assert.equal(areaPrintersFor({ serviceArea: 'AC Hall 1' }, null).billKey, 'bill');
    assert.equal(areaPrintersFor({ serviceArea: 'AC Hall 1' }, { flags: { areaPrinterRouting: true }, settings: { serviceAreas: 'nope' } }).billKey, 'bill');
  });

  test('a blank printer key is not a routing target', () => {
    const blank = {
      flags: { areaPrinterRouting: true },
      settings: { serviceAreas: [{ name: 'Bar', billPrinterKey: '', kotFallbackKey: '   ' }] },
    };
    assert.equal(areaPrintersFor({ serviceArea: 'Bar' }, blank).billKey, 'bill');
    assert.equal(areaPrintersFor({ serviceArea: 'Bar' }, blank).kotFallbackKey, 'kot');
  });
});

/**
 * Copy printers — the halls and the main kitchen each take a full copy of every
 * order from an area, on top of whatever the stations print.
 */
describe('areaPrintersFor — copy printers', () => {
  const R = {
    flags: { areaPrinterRouting: true },
    settings: {
      serviceAreas: [
        { name: 'Non-AC', billPrinterKey: 'area-non-ac', kotCopyKeys: ['area-non-ac', 'kot-kitchen'] },
        { name: 'Sweet shop', billPrinterKey: 'area-sweet-shop', kotCopyKeys: ['area-sweet-shop'] },
        { name: 'Bar', billPrinterKey: 'area-bar' },
      ],
    },
  };

  test('returns the area\'s copy printers', () => {
    assert.deepEqual(areaPrintersFor({ serviceArea: 'Non-AC' }, R).kotCopyKeys, ['area-non-ac', 'kot-kitchen']);
  });

  test('a standalone area copies only to itself', () => {
    assert.deepEqual(areaPrintersFor({ serviceArea: 'Sweet shop' }, R).kotCopyKeys, ['area-sweet-shop']);
  });

  test('an area with no copy printers gets an empty list, not undefined', () => {
    assert.deepEqual(areaPrintersFor({ serviceArea: 'Bar' }, R).kotCopyKeys, []);
  });

  test('the flag off yields no copies', () => {
    const off = { ...R, flags: { areaPrinterRouting: false } };
    assert.deepEqual(areaPrintersFor({ serviceArea: 'Non-AC' }, off).kotCopyKeys, []);
  });

  test('an unknown area yields no copies', () => {
    assert.deepEqual(areaPrintersFor({ serviceArea: 'Terrace' }, R).kotCopyKeys, []);
    assert.deepEqual(areaPrintersFor({}, R).kotCopyKeys, []);
  });

  test('blank and junk copy keys are dropped', () => {
    const junk = {
      flags: { areaPrinterRouting: true },
      settings: { serviceAreas: [{ name: 'X', kotCopyKeys: ['  ', '', 'ok', 7, null] }] },
    };
    assert.deepEqual(areaPrintersFor({ serviceArea: 'X' }, junk).kotCopyKeys, ['ok']);
  });
});
