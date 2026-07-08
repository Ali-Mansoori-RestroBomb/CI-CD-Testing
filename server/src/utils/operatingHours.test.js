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

test('businessDayOffsetMinutes: explicit non-midnight businessDayStart wins', () => {
  assert.equal(businessDayOffsetMinutes({ settings: {} }), 0);
  assert.equal(businessDayOffsetMinutes({ settings: { businessDayStart: '05:00' } }), 300);
  assert.equal(businessDayOffsetMinutes({ settings: { businessDayStart: '05:30' } }), 330);
  // explicit 17:00 wins even when hours would derive something else
  assert.equal(businessDayOffsetMinutes({ settings: { businessDayStart: '17:00', operatingHours: [{ dayOfWeek: 1, opens: '09:00', closes: '23:00' }] } }), 1020);
});

test('businessDayOffsetMinutes: derives from operating hours when businessDayStart is midnight/unset', () => {
  // 9-Teas case: opens 09:00, businessDayStart left at 00:00 → operating-hours day = 09:00.
  assert.equal(businessDayOffsetMinutes({ settings: { businessDayStart: '00:00', operatingHours: [{ dayOfWeek: 0, opens: '09:00', closes: '00:00' }, { dayOfWeek: 1, opens: '09:00', closes: '00:00' }] } }), 540);
  // unset businessDayStart + hours → still derives.
  assert.equal(businessDayOffsetMinutes({ settings: { operatingHours: [{ dayOfWeek: 1, opens: '17:00', closes: '02:00' }] } }), 1020);
  // earliest opening across days is the boundary.
  assert.equal(businessDayOffsetMinutes({ settings: { operatingHours: [{ dayOfWeek: 1, opens: '10:00', closes: '23:00' }, { dayOfWeek: 2, opens: '06:00', closes: '23:00' }] } }), 360);
  // closed days are ignored.
  assert.equal(businessDayOffsetMinutes({ settings: { operatingHours: [{ dayOfWeek: 1, closed: true }, { dayOfWeek: 2, opens: '08:00', closes: '22:00' }] } }), 480);
  // no hours + midnight → 0 (calendar day).
  assert.equal(businessDayOffsetMinutes({ settings: { businessDayStart: '00:00' } }), 0);
});
