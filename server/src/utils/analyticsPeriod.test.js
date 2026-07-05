import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isSingleDay, comparisonYmdRange, businessDayKey, localHour } from './analyticsPeriod.js';

describe('analyticsPeriod', () => {
  it('isSingleDay', () => {
    assert.equal(isSingleDay('2026-07-05', '2026-07-05'), true);
    assert.equal(isSingleDay('2026-07-01', '2026-07-05'), false);
  });
  it('single-day comparison = same day last week', () => {
    const c = comparisonYmdRange('2026-07-05', '2026-07-05');
    assert.equal(c.from, '2026-06-28');
    assert.equal(c.to, '2026-06-28');
  });
  it('multi-day comparison = preceding same-length range', () => {
    const c = comparisonYmdRange('2026-07-01', '2026-07-07');
    assert.equal(c.to, '2026-06-30');
    assert.equal(c.from, '2026-06-24');
  });
  it('businessDayKey: IST groups a late-UTC order into the IST calendar day', () => {
    // 2026-07-05T20:00Z = 2026-07-06 01:30 IST → business day 2026-07-06 (offset 0)
    assert.equal(businessDayKey('2026-07-05T20:00:00Z', 'Asia/Kolkata', 0), '2026-07-06');
  });
  it('businessDayKey: a 6 AM business-day-start rolls a 1:30 AM order to the prior day', () => {
    // 2026-07-06 01:30 IST is before the 06:00 business-day start → prior business day 2026-07-05
    assert.equal(businessDayKey('2026-07-05T20:00:00Z', 'Asia/Kolkata', 360), '2026-07-05');
  });
  it('localHour: IST wall-clock hour', () => {
    assert.equal(localHour('2026-07-05T13:00:00Z', 'Asia/Kolkata'), 18); // 6:30 PM IST
  });
});
