import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { updateRunningAvg, distributeActualToItems, etaConfidence } from '../prepMath.js';

describe('updateRunningAvg', () => {
  it('seeds on first sample', () => {
    assert.deepEqual(updateRunningAvg(120, 0, 120), { avgPrepSec: 120, sampleCount: 1 });
  });
  it('averages incrementally', () => {
    // prev avg 100 over 2 samples, new sample 160 -> (100*2+160)/3 = 120
    assert.deepEqual(updateRunningAvg(100, 2, 160), { avgPrepSec: 120, sampleCount: 3 });
  });
});

describe('distributeActualToItems', () => {
  const seed = (id) => ({ a: 100, b: 300 }[id]); // seconds per unit
  it('splits actual across items weighted by seed×qty, returns per-unit', () => {
    // weights: a=100*1=100, b=300*1=300, total=400; actual=800
    // line a actual = 800*100/400 = 200 -> per unit 200; line b = 800*300/400=600 -> per unit 600
    const out = distributeActualToItems(
      [{ menuItemId: 'a', quantity: 1 }, { menuItemId: 'b', quantity: 1 }], 800, seed
    );
    assert.equal(Math.round(out.get('a')), 200);
    assert.equal(Math.round(out.get('b')), 600);
  });
  it('divides a line by its quantity for the per-unit sample', () => {
    // single item, qty 2, actual 400 -> line 400 -> per unit 200
    const out = distributeActualToItems([{ menuItemId: 'a', quantity: 2 }], 400, seed);
    assert.equal(Math.round(out.get('a')), 200);
  });
  it('skips lines without a menuItemId or quantity', () => {
    const out = distributeActualToItems([{ name: 'x', quantity: 1 }, { menuItemId: 'a', quantity: 0 }], 500, seed);
    assert.equal(out.size, 0);
  });
  it('averages correctly across 3+ duplicate menuItemId lines', () => {
    // three lines of 'a', equal weight -> equal per-unit; mean must equal that per-unit
    const out = distributeActualToItems(
      [{ menuItemId: 'a', quantity: 1 }, { menuItemId: 'a', quantity: 1 }, { menuItemId: 'a', quantity: 1 }],
      360, seed
    );
    assert.equal(out.size, 1);
    assert.equal(Math.round(out.get('a')), 120); // actual 360 split 3 ways = 120 each
  });
});

describe('etaConfidence', () => {
  it('bands by sample count', () => {
    assert.equal(etaConfidence(0), 'insufficient_data');
    assert.equal(etaConfidence(2), 'low');
    assert.equal(etaConfidence(9), 'medium');
    assert.equal(etaConfidence(10), 'high');
  });
});
