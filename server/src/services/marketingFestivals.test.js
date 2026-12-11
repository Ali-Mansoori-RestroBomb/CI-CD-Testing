import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { festivalsInMonth, festivalOn, seasonFor } from './marketingFestivals.js';

describe('marketingFestivals', () => {
  it('festivalsInMonth returns festivals in that month', () => {
    const nov = festivalsInMonth('2026-11');
    assert.ok(nov.some((f) => f.name === 'Diwali'));
    assert.ok(nov.every((f) => f.date.startsWith('2026-11')));
  });
  it('festivalOn matches an exact date', () => {
    assert.equal(festivalOn('2026-11-08')?.name, 'Diwali');
    assert.equal(festivalOn('2026-11-07'), null);
  });
  it('seasonFor maps months to Indian seasons', () => {
    assert.equal(seasonFor('2026-07-15'), 'monsoon');
    assert.equal(seasonFor('2026-04-10'), 'summer');
    assert.equal(seasonFor('2026-01-05'), 'winter');
    assert.equal(seasonFor('2026-11-01'), 'pleasant');
  });
});
