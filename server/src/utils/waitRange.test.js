import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { waitRange } from './waitRange.js';

describe('waitRange', () => {
  test('a 17-minute estimate reads "15-20 min"', () => {
    const r = waitRange(17);
    assert.equal(r.low, 15);
    assert.equal(r.high, 20);
    assert.equal(r.label, '15-20 min');
  });

  test('a 62-minute estimate widens with the wait', () => {
    const r = waitRange(62);
    assert.equal(r.low, 55);
    assert.equal(r.high, 70);
    assert.equal(r.label, '55-70 min');
  });

  test('the band is never narrower than 5 minutes', () => {
    // 15% of 8 is barely a minute — without the floor this collapses to "10-10 min",
    // which reads as a promise rather than an estimate.
    const r = waitRange(8);
    assert.ok(r.high - r.low >= 5, `band was ${r.low}-${r.high}`);
  });

  test('anything under 5 minutes is not given a range', () => {
    const r = waitRange(3);
    assert.equal(r.label, 'under 5 min');
  });

  test('a zero estimate says the spot is ready, not "0 min"', () => {
    const r = waitRange(0);
    assert.equal(r.label, 'ready now');
  });

  test('null / undefined / negative estimates fall back to ready now', () => {
    // These reach us straight from computeWaitEstimatesSmart, which returns
    // undefined for an entry it cannot place. Rendering "NaN-NaN min" on a
    // guest's phone is worse than saying nothing.
    for (const bad of [null, undefined, -4, NaN, 'soon']) {
      assert.equal(waitRange(bad).label, 'ready now', `input ${String(bad)}`);
    }
  });

  test('bounds always land on a 5-minute step', () => {
    for (let est = 0; est <= 180; est += 1) {
      const { low, high } = waitRange(est);
      assert.equal(low % 5, 0, `low ${low} for estimate ${est}`);
      assert.equal(high % 5, 0, `high ${high} for estimate ${est}`);
    }
  });

  test('the true estimate always sits inside the range it is shown as', () => {
    // The whole point of the band: it must not quote a window the guest will
    // fall outside of. A 62-min wait shown as "40-50 min" would be a lie.
    for (let est = 5; est <= 180; est += 1) {
      const { low, high } = waitRange(est);
      assert.ok(est >= low && est <= high, `estimate ${est} outside ${low}-${high}`);
    }
  });

  test('the range never goes backwards as the wait grows', () => {
    let prevHigh = 0;
    for (let est = 0; est <= 180; est += 1) {
      const { high } = waitRange(est);
      assert.ok(high >= prevHigh, `estimate ${est} narrowed to ${high} from ${prevHigh}`);
      prevHigh = high;
    }
  });
});
