// Which orders a station's screen should show.
//
// Stations used to be a rail-mode idea: the filter read `order.waveProgress`, and
// waveProgress is only written under useRail/manualRail. So a cafe asking for one
// station got `if (!o.waveProgress?.length) return true` — every order, unfiltered.
// A counter with a coffee station, a food station and a dessert station had no way
// to split its board.
//
// Resolution now goes through the same `stationForItem` that decides which PRINTER
// a dish goes to, so one concept answers both "which screen shows this" and "which
// printer prints it".

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { orderMatchesStation } from './stationFilter.js';

const STATIONS = [
  { name: 'Coffee', courseOrders: [5], chefCount: 1 },
  { name: 'Food', courseOrders: [1, 2], chefCount: 2 },
  { name: 'Desserts', courseOrders: [4], chefCount: 1 },
];

/** A counter order — no waveProgress, which is every cafe/QSR order. */
const cafeOrder = (items) => ({ _id: 'o1', items });

/** A rail order — waveProgress present, which is the only case that used to work. */
const railOrder = (waves) => ({ _id: 'o2', items: [], waveProgress: waves });

describe('no filtering asked for', () => {
  for (const station of [null, undefined, '', 'All']) {
    test(`station = ${JSON.stringify(station)} shows everything`, () => {
      assert.equal(orderMatchesStation(cafeOrder([{ courseOrder: 5 }]), station, STATIONS), true);
    });
  }

  test('a restaurant with no stations defined cannot filter', () => {
    assert.equal(orderMatchesStation(cafeOrder([{ courseOrder: 5 }]), 'Coffee', []), true);
  });
});

describe('counter orders resolve by course — the case that never worked', () => {
  test('a drink shows on the coffee station', () => {
    assert.equal(orderMatchesStation(cafeOrder([{ courseOrder: 5 }]), 'Coffee', STATIONS), true);
  });

  test('and not on the food station', () => {
    assert.equal(orderMatchesStation(cafeOrder([{ courseOrder: 5 }]), 'Food', STATIONS), false);
  });

  test('a station covering several courses catches all of them', () => {
    assert.equal(orderMatchesStation(cafeOrder([{ courseOrder: 1 }]), 'Food', STATIONS), true);
    assert.equal(orderMatchesStation(cafeOrder([{ courseOrder: 2 }]), 'Food', STATIONS), true);
  });

  test('a mixed order shows on every station it touches', () => {
    const o = cafeOrder([{ courseOrder: 5 }, { courseOrder: 2 }]);
    assert.equal(orderMatchesStation(o, 'Coffee', STATIONS), true);
    assert.equal(orderMatchesStation(o, 'Food', STATIONS), true);
    assert.equal(orderMatchesStation(o, 'Desserts', STATIONS), false);
  });

  test('an explicit stationName on the item wins over its course', () => {
    // Same precedence the printer routing uses.
    const o = cafeOrder([{ courseOrder: 5, stationName: 'Desserts' }]);
    assert.equal(orderMatchesStation(o, 'Desserts', STATIONS), true);
    assert.equal(orderMatchesStation(o, 'Coffee', STATIONS), false);
  });
});

describe('an order nothing can place shows everywhere, not nowhere', () => {
  // The same rule splitKotByPrinter uses for a dish whose station has no printer:
  // it goes on the default ticket rather than being dropped. If an order resolves
  // to no station at all and every screen is set to one, hiding it would make the
  // food invisible on every board in the kitchen.
  test('an item on an unmapped course shows on every station', () => {
    const o = cafeOrder([{ courseOrder: 99 }]);
    for (const s of ['Coffee', 'Food', 'Desserts']) {
      assert.equal(orderMatchesStation(o, s, STATIONS), true, `hidden from ${s}`);
    }
  });

  test('an order with no items at all is not hidden', () => {
    assert.equal(orderMatchesStation(cafeOrder([]), 'Coffee', STATIONS), true);
  });

  test('but an order that DOES place somewhere is filtered normally', () => {
    // Only the unplaceable get the free pass — otherwise filtering means nothing.
    assert.equal(orderMatchesStation(cafeOrder([{ courseOrder: 5 }]), 'Desserts', STATIONS), false);
  });

  test('a partly-unmapped order still filters on the part that maps', () => {
    const o = cafeOrder([{ courseOrder: 5 }, { courseOrder: 99 }]);
    assert.equal(orderMatchesStation(o, 'Coffee', STATIONS), true);
    assert.equal(orderMatchesStation(o, 'Food', STATIONS), false);
  });
});

describe('rail orders keep their exact previous behaviour', () => {
  test('an unserved wave for that station matches', () => {
    const o = railOrder([{ stationName: 'Food', status: 'cooking' }]);
    assert.equal(orderMatchesStation(o, 'Food', STATIONS), true);
  });

  test('a served wave does not', () => {
    const o = railOrder([{ stationName: 'Food', status: 'served' }]);
    assert.equal(orderMatchesStation(o, 'Food', STATIONS), false);
  });

  test('no wave for that station does not match', () => {
    const o = railOrder([{ stationName: 'Coffee', status: 'cooking' }]);
    assert.equal(orderMatchesStation(o, 'Food', STATIONS), false);
  });

  test('waveProgress wins over the items — waves are the rail truth', () => {
    const o = { _id: 'o3', items: [{ courseOrder: 5 }], waveProgress: [{ stationName: 'Food', status: 'cooking' }] };
    assert.equal(orderMatchesStation(o, 'Food', STATIONS), true);
    assert.equal(orderMatchesStation(o, 'Coffee', STATIONS), false);
  });
});

describe('junk cannot break the board', () => {
  for (const [label, o] of [
    ['null order', null],
    ['no items key', { _id: 'x' }],
    ['items not an array', { _id: 'x', items: 'nope' }],
    ['null item', { _id: 'x', items: [null] }],
    ['item with no course', { _id: 'x', items: [{}] }],
  ]) {
    test(`${label} is shown rather than throwing`, () => {
      assert.equal(orderMatchesStation(o, 'Coffee', STATIONS), true);
    });
  }

  test('junk stations list is treated as no stations', () => {
    assert.equal(orderMatchesStation(cafeOrder([{ courseOrder: 5 }]), 'Coffee', 'nope'), true);
  });
});
