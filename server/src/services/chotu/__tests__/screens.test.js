// B8.1 (#217): which screen a note belongs on.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { SCREENS, isScreen, screenOf, topicsFor, TOPIC_SCREEN } from '../screens.js';

describe('screens', () => {
  test('the five screens B8.2 wires, and nothing else', () => {
    assert.deepEqual([...SCREENS], ['reports', 'inventory', 'cash', 'menu', 'tables']);
    for (const s of SCREENS) assert.equal(isScreen(s), true);
    for (const s of ['pos', 'kds', 'POS', '', null, undefined, 1, {}]) assert.equal(isScreen(s), false);
  });

  test('an explicit screen wins over the topic', () => {
    assert.equal(screenOf({ screen: 'cash', topic: 'stock' }), 'cash');
  });

  test('without one, the topic decides', () => {
    assert.equal(screenOf({ screen: null, topic: 'stock' }), 'inventory');
    assert.equal(screenOf({ topic: 'sales' }), 'reports');
    assert.equal(screenOf({ topic: 'wait' }), 'tables');
  });

  test('a note naming a screen we do not wire goes nowhere, not back to its topic', () => {
    // Whoever wrote it said where it goes. Re-filing it by topic would put a
    // note meant for the KDS on the inventory page.
    assert.equal(screenOf({ screen: 'kds', topic: 'stock' }), null);
  });

  test('topics that belong to no screen show no strip', () => {
    for (const topic of ['wages', 'staff', 'unknown_topic']) {
      assert.equal(screenOf({ topic }), null, topic);
    }
  });

  test('every mapped screen is a real screen', () => {
    for (const [topic, screen] of Object.entries(TOPIC_SCREEN)) {
      assert.ok(SCREENS.includes(screen), `${topic} -> ${screen}`);
    }
  });

  test('topicsFor is the inverse', () => {
    assert.deepEqual(topicsFor('inventory'), ['stock']);
    assert.ok(topicsFor('reports').includes('sales'));
    assert.deepEqual(topicsFor('pos'), []);
    for (const s of SCREENS) for (const t of topicsFor(s)) assert.equal(screenOf({ topic: t }), s);
  });

  test('a malformed note never throws', () => {
    for (const n of [null, undefined, {}, 'x', 7]) assert.equal(screenOf(n), null);
  });
});
