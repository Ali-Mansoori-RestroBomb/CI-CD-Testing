// Prod CPU profile, 2026-09-19 lunch: 35% of ALL CPU (58% of busy time) was
// getSmartAvgDining → localHour, which built a new Intl.DateTimeFormat for every
// one of ~2,600 sessions on every /orders/active-by-table poll. Constructing a
// formatter is the expensive part; formatting with one is cheap.
import { test, describe, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { localHour, businessDayKey } from './analyticsPeriod.js';

const RealDTF = Intl.DateTimeFormat;
let constructed = 0;
function countConstructions() {
  constructed = 0;
  // eslint-disable-next-line func-names
  const Counting = function (...args) { constructed += 1; return new RealDTF(...args); };
  Counting.prototype = RealDTF.prototype;
  Counting.supportedLocalesOf = RealDTF.supportedLocalesOf;
  Intl.DateTimeFormat = Counting;
}
afterEach(() => { Intl.DateTimeFormat = RealDTF; });

describe('analyticsPeriod formatter reuse', () => {
  test('localHour gives the wall-clock hour in the outlet\'s timezone', () => {
    const d = new Date('2026-09-19T07:30:00Z');
    assert.equal(localHour(d, 'Asia/Kolkata'), 13);
    assert.equal(localHour(d, 'UTC'), 7);
    assert.equal(localHour(d, 'America/New_York'), 3);
    assert.equal(localHour('2026-09-18T18:45:00Z', 'Asia/Kolkata'), 0, 'midnight is 0, not 24');
  });

  test('businessDayKey respects timezone and business-day offset', () => {
    const d = new Date('2026-09-18T20:30:00Z'); // 02:00 IST on the 19th
    assert.equal(businessDayKey(d, 'Asia/Kolkata'), '2026-09-19');
    assert.equal(businessDayKey(d, 'Asia/Kolkata', 360), '2026-09-18', '6 AM day start → prior evening');
    assert.equal(businessDayKey(d, 'UTC'), '2026-09-18');
  });

  test('a formatter is built once per timezone, not once per call', () => {
    countConstructions();
    for (let i = 0; i < 1000; i += 1) {
      localHour(new Date(Date.UTC(2026, 8, 1) + i * 3600e3), 'Asia/Kolkata');
      businessDayKey(new Date(Date.UTC(2026, 8, 1) + i * 3600e3), 'Asia/Kolkata', 360);
    }
    localHour(new Date(), 'Europe/London');
    assert.ok(constructed <= 3, `built ${constructed} formatters for 2001 calls`);
  });
});
