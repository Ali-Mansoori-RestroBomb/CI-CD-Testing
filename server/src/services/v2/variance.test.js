import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeVariance, bandFor, requiresReason, AMBER_AT, RED_AT } from './variance.js';

describe('computeVariance', () => {
  it('(a) a perfect count is green with zero variance', () => {
    const r = computeVariance({ opening: 12, purchases: 4, theoretical: 7.5, counted: 8.5 });
    assert.equal(r.actualUsage, 7.5);
    assert.equal(r.variance, 0);
    assert.equal(r.variancePercent, 0);
    assert.equal(r.band, 'green');
  });

  it('(b) using more than the recipes say is a positive variance', () => {
    const r = computeVariance({ opening: 10, purchases: 0, theoretical: 5, counted: 4 });
    assert.equal(r.actualUsage, 6);
    assert.equal(r.variance, 1);
    assert.equal(r.variancePercent, 20);
    assert.equal(r.band, 'red');
  });

  it('(c) using less than the recipes say is a negative variance', () => {
    const r = computeVariance({ opening: 10, purchases: 0, theoretical: 5, counted: 6 });
    assert.equal(r.variance, -1);
    assert.equal(r.variancePercent, -20);
    assert.equal(r.band, 'red', 'the band is on magnitude — under-use is as suspicious as over-use');
  });

  it('(d) purchases during the day are added to what was available', () => {
    const r = computeVariance({ opening: 2, purchases: 10, theoretical: 6, counted: 6 });
    assert.equal(r.actualUsage, 6);
    assert.equal(r.variance, 0);
    assert.equal(r.band, 'green');
  });

  it('(e) 2.9% is green, 3% is amber — the boundary is inclusive at the band it names', () => {
    assert.equal(computeVariance({ opening: 100, purchases: 0, theoretical: 100, counted: 2.9 }).band, 'green');
    // counted: 3 against opening/theoretical 100 is exactly -3% (actualUsage 97 vs
    // theoretical 100) — the same magnitude as the +3% case below, so per the
    // "boundary is inclusive at the band it names" rule this is amber, not green.
    assert.equal(computeVariance({ opening: 100, purchases: 0, theoretical: 100, counted: 3 }).band, 'amber');
    // 3% variance means actualUsage 103 against theoretical 100
    assert.equal(computeVariance({ opening: 103, purchases: 0, theoretical: 100, counted: 0 }).band, 'amber');
  });

  it('(f) 4.9% is amber, 5% is red', () => {
    assert.equal(computeVariance({ opening: 104.9, purchases: 0, theoretical: 100, counted: 0 }).band, 'amber');
    assert.equal(computeVariance({ opening: 105, purchases: 0, theoretical: 100, counted: 0 }).band, 'red');
  });

  it('(g) a ten-gram discrepancy on a 10 kg item is green — the legacy 0.01 tolerance called this a failure', () => {
    const r = computeVariance({ opening: 10, purchases: 0, theoretical: 5, counted: 4.99 });
    assert.equal(r.band, 'green');
    assert.ok(Math.abs(r.variancePercent) < AMBER_AT);
  });

  it('(h) theoretical 0 with a matching count is green and has no percentage', () => {
    const r = computeVariance({ opening: 3, purchases: 0, theoretical: 0, counted: 3 });
    assert.equal(r.variance, 0);
    assert.equal(r.variancePercent, null);
    assert.equal(r.band, 'green');
  });

  it('(i) theoretical 0 with stock missing is RED, not green — nothing accounts for the movement', () => {
    const r = computeVariance({ opening: 3, purchases: 0, theoretical: 0, counted: 1 });
    assert.equal(r.variance, 2);
    assert.equal(r.variancePercent, null);
    assert.equal(r.band, 'red');
  });

  it('(j) an uncounted row yields nulls, not zeros', () => {
    const r = computeVariance({ opening: 3, purchases: 0, theoretical: 1, counted: null });
    assert.deepEqual(r, { actualUsage: null, variance: null, variancePercent: null, band: null });
  });

  it('(k) results are rounded to 3 decimals, matching the ledger', () => {
    const r = computeVariance({ opening: 1 / 3, purchases: 0, theoretical: 0.1, counted: 0 });
    assert.equal(r.actualUsage, 0.333);
    assert.equal(String(r.variance).split('.')[1].length <= 3, true);
  });
});

describe('requiresReason', () => {
  it('(l) only amber and red demand a reason', () => {
    assert.equal(requiresReason('green'), false);
    assert.equal(requiresReason('amber'), true);
    assert.equal(requiresReason('red'), true);
    assert.equal(requiresReason(null), false);
  });
});

describe('bandFor', () => {
  it('(m) thresholds are the spec values', () => {
    assert.equal(AMBER_AT, 3);
    assert.equal(RED_AT, 5);
    assert.equal(bandFor(0, 0), 'green');
    assert.equal(bandFor(-4, -1), 'amber');
    assert.equal(bandFor(-9, -1), 'red');
  });
});
