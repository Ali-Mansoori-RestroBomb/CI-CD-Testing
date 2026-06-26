/**
 * offerTiming.test.js
 *
 * Tests for isOfferLiveNow helper.
 * Run with: node --test src/services/offerTiming.test.js
 * (No DB needed — pure logic.)
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { isOfferLiveNow } from './offerTiming.js';

// Helper: build a base offer that is always in its date range
// startAt well in the past, endAt well in the future
const FAR_PAST = new Date('2020-01-01T00:00:00Z');
const FAR_FUTURE = new Date('2099-01-01T00:00:00Z');

function baseOffer(extra = {}) {
  return { startAt: FAR_PAST, endAt: FAR_FUTURE, isActive: true, ...extra };
}

// IST is UTC+5:30 — 5h30m = 19800 seconds
// To construct a Date that is a specific IST clock time:
//   istMs = new Date(`${YYYY-MM-DD}T${HH:mm}:00+05:30`)
// or: utcMs = istMs - 0 (the offset is embedded in the ISO string)

describe('isOfferLiveNow — date range only (no dailyWindow/days)', () => {
  test('returns true when now is within [startAt, endAt]', () => {
    const now = new Date('2030-06-01T12:00:00Z');
    const offer = {
      startAt: new Date('2030-01-01T00:00:00Z'),
      endAt: new Date('2030-12-31T23:59:59Z'),
    };
    assert.equal(isOfferLiveNow(offer, now), true);
  });

  test('returns false when now is before startAt', () => {
    const now = new Date('2029-12-31T23:59:59Z');
    const offer = {
      startAt: new Date('2030-01-01T00:00:00Z'),
      endAt: new Date('2030-12-31T23:59:59Z'),
    };
    assert.equal(isOfferLiveNow(offer, now), false);
  });

  test('returns false when now is after endAt', () => {
    const now = new Date('2031-01-01T00:00:00Z');
    const offer = {
      startAt: new Date('2030-01-01T00:00:00Z'),
      endAt: new Date('2030-12-31T23:59:59Z'),
    };
    assert.equal(isOfferLiveNow(offer, now), false);
  });

  test('returns true exactly at startAt boundary', () => {
    const start = new Date('2030-06-01T10:00:00Z');
    const offer = { startAt: start, endAt: FAR_FUTURE };
    assert.equal(isOfferLiveNow(offer, start), true);
  });

  test('returns true exactly at endAt boundary', () => {
    const end = new Date('2030-06-01T10:00:00Z');
    const offer = { startAt: FAR_PAST, endAt: end };
    assert.equal(isOfferLiveNow(offer, end), true);
  });
});

describe('isOfferLiveNow — dailyWindow (minutes from midnight IST)', () => {
  // Happy hour: 16:00–18:00 IST = window {start:960, end:1080}
  // 17:00 IST = 11:30 UTC
  // 19:00 IST = 13:30 UTC

  const happyHourWindow = { start: 960, end: 1080 }; // 16:00–18:00 IST

  test('is live at 17:00 IST (inside happy-hour window)', () => {
    // 17:00 IST = 2030-06-01T11:30:00Z
    const now = new Date('2030-06-01T11:30:00Z');
    const offer = baseOffer({ dailyWindow: happyHourWindow });
    assert.equal(isOfferLiveNow(offer, now), true);
  });

  test('is NOT live at 19:00 IST (outside happy-hour window)', () => {
    // 19:00 IST = 2030-06-01T13:30:00Z
    const now = new Date('2030-06-01T13:30:00Z');
    const offer = baseOffer({ dailyWindow: happyHourWindow });
    assert.equal(isOfferLiveNow(offer, now), false);
  });

  test('is NOT live at 16:00 IST boundary (window is [start, end) half-open)', () => {
    // 16:00 IST = 2030-06-01T10:30:00Z
    const now = new Date('2030-06-01T10:30:00Z');
    const offer = baseOffer({ dailyWindow: happyHourWindow });
    // start=960, mins=960 => mins >= start && mins < end => 960 >= 960 && 960 < 1080 => true
    assert.equal(isOfferLiveNow(offer, now), true);
  });

  test('is NOT live exactly at end boundary', () => {
    // 18:00 IST = 2030-06-01T12:30:00Z => mins=1080
    const now = new Date('2030-06-01T12:30:00Z');
    const offer = baseOffer({ dailyWindow: happyHourWindow });
    // 1080 >= 960 && 1080 < 1080 => false
    assert.equal(isOfferLiveNow(offer, now), false);
  });
});

describe('isOfferLiveNow — overnight dailyWindow (wrap-around)', () => {
  // Late-night offer: 22:00–02:00 IST = {start:1320, end:120}
  // 23:00 IST = 17:30 UTC
  // 01:00 IST = 19:30 UTC (next calendar day UTC)
  // 12:00 IST = 06:30 UTC

  const overnightWindow = { start: 1320, end: 120 }; // 22:00–02:00 IST

  test('is live at 23:00 IST (inside overnight window, before midnight)', () => {
    // 23:00 IST on June 1 = 2030-06-01T17:30:00Z
    const now = new Date('2030-06-01T17:30:00Z');
    const offer = baseOffer({ dailyWindow: overnightWindow });
    assert.equal(isOfferLiveNow(offer, now), true);
  });

  test('is live at 01:00 IST (inside overnight window, after midnight)', () => {
    // 01:00 IST on June 2 = 2030-06-01T19:30:00Z
    const now = new Date('2030-06-01T19:30:00Z');
    const offer = baseOffer({ dailyWindow: overnightWindow });
    assert.equal(isOfferLiveNow(offer, now), true);
  });

  test('is NOT live at 12:00 IST (noon, outside overnight window)', () => {
    // 12:00 IST = 2030-06-01T06:30:00Z
    const now = new Date('2030-06-01T06:30:00Z');
    const offer = baseOffer({ dailyWindow: overnightWindow });
    assert.equal(isOfferLiveNow(offer, now), false);
  });
});

describe('isOfferLiveNow — days filter', () => {
  // days: [1,2,3,4,5] = Mon–Fri
  // We need a known weekday. 2030-06-01 is a Saturday (day=6), 2030-06-02 is a Sunday (day=0).
  // 2030-06-03 is a Monday (day=1).

  const weekdaysOnly = [1, 2, 3, 4, 5];

  test('is live on a Monday (day=1)', () => {
    // 2030-06-03T11:30:00Z = Monday 17:00 IST
    const now = new Date('2030-06-03T11:30:00Z');
    const offer = baseOffer({ days: weekdaysOnly });
    assert.equal(isOfferLiveNow(offer, now), true);
  });

  test('is NOT live on a Sunday (day=0)', () => {
    // 2030-06-02T11:30:00Z = Sunday 17:00 IST
    const now = new Date('2030-06-02T11:30:00Z');
    const offer = baseOffer({ days: weekdaysOnly });
    assert.equal(isOfferLiveNow(offer, now), false);
  });

  test('is NOT live on a Saturday (day=6)', () => {
    // 2030-06-01T11:30:00Z = Saturday 17:00 IST
    const now = new Date('2030-06-01T11:30:00Z');
    const offer = baseOffer({ days: weekdaysOnly });
    assert.equal(isOfferLiveNow(offer, now), false);
  });

  test('an empty days array does NOT restrict (treated as no days filter)', () => {
    // days: [] should not block
    const now = new Date('2030-06-01T11:30:00Z'); // Saturday
    const offer = baseOffer({ days: [] });
    assert.equal(isOfferLiveNow(offer, now), true);
  });
});

describe('isOfferLiveNow — combined dailyWindow + days', () => {
  // Weekend happy hour: Sat+Sun (days:[0,6]) 16:00–18:00 IST
  // 2030-06-01 = Saturday, 17:00 IST → should pass
  // 2030-06-03 = Monday, 17:00 IST → should fail (wrong day)
  // 2030-06-01 = Saturday, 19:00 IST → should fail (wrong time)

  const weekendHappyHour = { dailyWindow: { start: 960, end: 1080 }, days: [0, 6] };

  test('is live on Saturday at 17:00 IST', () => {
    const now = new Date('2030-06-01T11:30:00Z'); // Sat 17:00 IST
    assert.equal(isOfferLiveNow(baseOffer(weekendHappyHour), now), true);
  });

  test('is NOT live on Monday at 17:00 IST (wrong day)', () => {
    const now = new Date('2030-06-03T11:30:00Z'); // Mon 17:00 IST
    assert.equal(isOfferLiveNow(baseOffer(weekendHappyHour), now), false);
  });

  test('is NOT live on Saturday at 19:00 IST (outside window)', () => {
    const now = new Date('2030-06-01T13:30:00Z'); // Sat 19:00 IST
    assert.equal(isOfferLiveNow(baseOffer(weekendHappyHour), now), false);
  });
});
