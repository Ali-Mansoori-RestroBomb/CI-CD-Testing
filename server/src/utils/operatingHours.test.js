// server/src/utils/operatingHours.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRestaurantOpen, nextOpenTime, businessDayOffsetMinutes } from './operatingHours.js';

// Use tz 'UTC' so the now-Date's UTC h:m/day-of-week are what the util sees.
function r(hours) { return { settings: { timezone: 'UTC', operatingHours: hours } }; }

test('no hours configured => always open', () => {
  assert.equal(isRestaurantOpen({ settings: {} }), true);
  assert.equal(isRestaurantOpen({ settings: { operatingHours: [] } }), true);
});

test('overnight window 17:00-02:00 (open during evening + into next morning)', () => {
  const mon = new Date('2026-06-22T18:00:00Z');           // some weekday @ 18:00 UTC
  const dow = mon.getUTCDay();
  const shop = r([{ dayOfWeek: dow, opens: '17:00', closes: '02:00' }]);
  assert.equal(isRestaurantOpen(shop, mon), true);                                  // 18:00 => open
  assert.equal(isRestaurantOpen(shop, new Date('2026-06-22T16:00:00Z')), false);    // 16:00 => before open
  assert.equal(isRestaurantOpen(shop, new Date('2026-06-23T01:00:00Z')), true);     // next day 01:00 => yesterday's tail
  assert.equal(isRestaurantOpen(shop, new Date('2026-06-23T03:00:00Z')), false);    // next day 03:00 => closed
});

test('closed:true day is never open', () => {
  const d = new Date('2026-06-22T12:00:00Z');
  const shop = r([{ dayOfWeek: d.getUTCDay(), opens: '09:00', closes: '23:00', closed: true }]);
  assert.equal(isRestaurantOpen(shop, d), false);
});

test('nextOpenTime returns the upcoming opens time', () => {
  const d = new Date('2026-06-22T08:00:00Z');             // before a 09:00 open
  const shop = r([{ dayOfWeek: d.getUTCDay(), opens: '09:00', closes: '23:00' }]);
  assert.equal(nextOpenTime(shop, d), '09:00');
  assert.equal(nextOpenTime({ settings: {} }, d), null);
});

test('businessDayOffsetMinutes: deterministic — honours whatever businessDayStart is set', () => {
  // Any explicit start is honoured verbatim.
  assert.equal(businessDayOffsetMinutes({ settings: { businessDayStart: '05:00' } }), 300);
  assert.equal(businessDayOffsetMinutes({ settings: { businessDayStart: '05:30' } }), 330);
  assert.equal(businessDayOffsetMinutes({ settings: { businessDayStart: '17:00' } }), 1020); // overnight venue
  assert.equal(businessDayOffsetMinutes({ settings: { businessDayStart: '09:00' } }), 540);
  // Unset or explicit midnight → 0 (calendar day). NO implicit derivation from hours.
  assert.equal(businessDayOffsetMinutes({ settings: {} }), 0);
  assert.equal(businessDayOffsetMinutes({ settings: { businessDayStart: '00:00' } }), 0);
});

test('businessDayOffsetMinutes: operating hours no longer change the day boundary', () => {
  // Same operating hours, different businessDayStart → offset follows ONLY the setting.
  const hours = [{ dayOfWeek: 1, opens: '09:00', closes: '23:00' }];
  assert.equal(businessDayOffsetMinutes({ settings: { operatingHours: hours } }), 0); // unset → 0, not 540
  assert.equal(businessDayOffsetMinutes({ settings: { businessDayStart: '09:00', operatingHours: hours } }), 540);
  assert.equal(businessDayOffsetMinutes({ settings: { businessDayStart: '17:00', operatingHours: hours } }), 1020);
});
