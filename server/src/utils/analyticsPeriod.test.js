import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isSingleDay, comparisonRange } from './analyticsPeriod.js';

describe('analyticsPeriod', () => {
  it('isSingleDay true when from/to same calendar day', () => {
    assert.equal(isSingleDay('2026-07-05', '2026-07-05'), true);
    assert.equal(isSingleDay('2026-07-05T00:00:00Z', '2026-07-05T23:59:59Z'), true);
  });
  it('isSingleDay false across days', () => {
    assert.equal(isSingleDay('2026-07-01', '2026-07-05'), false);
  });
  it('single-day comparison = same day last week', () => {
    const c = comparisonRange('2026-07-05', '2026-07-05'); // Sun
    assert.equal(c.from.slice(0, 10), '2026-06-28');
    assert.equal(c.to.slice(0, 10), '2026-06-28');
  });
  it('multi-day comparison = preceding same-length range', () => {
    const c = comparisonRange('2026-07-01', '2026-07-07'); // 7-day span
    assert.equal(c.to.slice(0, 10), '2026-06-30');   // ends day before `from`
    assert.equal(c.from.slice(0, 10), '2026-06-24'); // 7 days earlier
  });
});
