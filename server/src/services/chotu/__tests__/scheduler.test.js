import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dueSlots, nightFireAt } from '../scheduler.js';
import { zonedInstant, localParts } from '../clock.js';

const store = (settings = {}) => ({ settings: { timezone: 'Asia/Kolkata', businessDayStart: '00:00', ...settings } });
const signals = { shifts: [], lastBillAtByDay: {}, openNow: true };
const ist = (s) => new Date(`${s}:00+05:30`);
const slots = (r, now, sig = signals) => dueSlots({ restaurant: r, now, signals: sig });
const named = (list, slot) => list.filter((s) => s.slot === slot);

describe('clock', () => {
  it('round-trips a wall time and resolves a DST gap forward', () => {
    assert.equal(zonedInstant('2026-10-27', '09:00', 'Asia/Kolkata').toISOString(), '2026-10-27T03:30:00.000Z');
    assert.equal(zonedInstant('2026-10-27', 540, 'Asia/Kolkata').toISOString(), '2026-10-27T03:30:00.000Z');
    // 2026-03-29 01:30 does not exist in London; the clock jumps 01:00Z -> 02:00 BST.
    assert.equal(zonedInstant('2026-03-29', '01:30', 'Europe/London').toISOString(), '2026-03-29T01:00:00.000Z');
    assert.deepEqual(localParts(ist('2026-10-26T09:05'), 'Asia/Kolkata'), { ymd: '2026-10-26', minute: 545, dow: 1 });
  });
});

describe('dueSlots: morning, monday, sweep', () => {
  it('morning fires 09:00-12:00 local on a Tuesday', () => {
    assert.equal(named(slots(store(), ist('2026-10-27T08:55')), 'morning').length, 0);
    const at9 = named(slots(store(), ist('2026-10-27T09:00')), 'morning');
    assert.equal(at9.length, 1);
    assert.equal(at9[0].key, '2026-10-27');
    assert.equal(named(slots(store(), ist('2026-10-27T11:59')), 'morning').length, 1);
    assert.equal(named(slots(store(), ist('2026-10-27T12:00')), 'morning').length, 0);
  });

  it('monday emits monday and never morning', () => {
    const list = slots(store(), ist('2026-10-26T09:05'));
    assert.equal(named(list, 'monday').length, 1);
    assert.equal(named(list, 'monday')[0].key, '2026-10-26');
    assert.equal(named(list, 'morning').length, 0);
  });

  it('a late business day start puts the morning on the previous business day', () => {
    const [m] = named(slots(store({ businessDayStart: '17:00' }), ist('2026-10-27T09:00')), 'morning');
    assert.equal(m.key, '2026-10-27');
    assert.equal(m.businessDay, '2026-10-26');
  });

  it('follows the store clock across the London DST change', () => {
    const london = store({ timezone: 'Europe/London' });
    assert.equal(named(slots(london, new Date('2026-10-25T09:00:00Z')), 'morning').length, 1);
    assert.equal(named(slots(london, new Date('2026-10-25T08:00:00Z')), 'morning').length, 0);
  });

  it('sweep keys the quarter-hour while open, and stays quiet when shut', () => {
    const [s] = named(slots(store(), ist('2026-10-27T19:07')), 'sweep');
    assert.equal(s.key, '2026-10-27T19:00');
    assert.equal(s.fireAt.toISOString(), ist('2026-10-27T19:00').toISOString());

    const hours = Array.from({ length: 7 }, (_, d) => ({ dayOfWeek: d, opens: '12:00', closes: '23:00' }));
    const withHours = store({ operatingHours: hours });
    const shut = { ...signals, openNow: false };
    assert.equal(named(slots(withHours, ist('2026-10-27T23:30'), shut), 'sweep').length, 0);
    assert.equal(named(slots(store(), ist('2026-10-27T23:30'), shut), 'sweep').length, 1);
  });
});

describe('nightFireAt', () => {
  const DAY = '2026-10-27'; // a Tuesday
  const week = (opens, closes) => Array.from({ length: 7 }, (_, d) => ({ dayOfWeek: d, opens, closes }));
  const hoursStore = (opens = '12:00', closes = '23:00') => store({ operatingHours: week(opens, closes) });
  const closed = (openedAt, closedAt, extra = {}) => ({
    shiftDate: ist(openedAt), openedAt: ist(openedAt), closedAt: ist(closedAt), status: 'closed', ...extra,
  });
  const open = (openedAt) => ({ shiftDate: ist(openedAt), openedAt: ist(openedAt), status: 'open' });
  const night = (r, { shifts = [], lastBillAt = null } = {}) =>
    nightFireAt({ restaurant: r, businessDay: DAY, shifts, lastBillAt });
  const is = (res, at, kase) => {
    assert.ok(res, 'expected a night');
    assert.equal(res.fireAt.toISOString(), ist(at).toISOString());
    assert.equal(res.case, kase);
  };

  it('case 1: fires 30 min after the real close, into the next business day', () => {
    const shifts = [closed('2026-10-27T11:30', '2026-10-28T00:40')];
    is(night(hoursStore(), { shifts }), '2026-10-28T01:10', 1);
    const due = named(slots(hoursStore(), ist('2026-10-28T01:12'), { shifts, lastBillAtByDay: {}, openNow: false }), 'night');
    assert.equal(due.length, 1);
    assert.equal(due[0].key, '2026-10-27');
    assert.equal(due[0].businessDay, '2026-10-27');
    assert.equal(due[0].fireAt.toISOString(), ist('2026-10-28T01:10').toISOString());
  });

  it('a lunch close never triggers the night', () => {
    is(night(hoursStore(), { shifts: [closed('2026-10-27T11:30', '2026-10-27T15:30')] }), '2026-10-27T23:30', 'gap');
    const both = [closed('2026-10-27T11:30', '2026-10-27T15:30'), closed('2026-10-27T18:00', '2026-10-27T23:20')];
    is(night(hoursStore(), { shifts: both }), '2026-10-27T23:50', 1);
  });

  it('a shift reopened after a close waits for the forced fire', () => {
    const shifts = [closed('2026-10-27T11:30', '2026-10-27T22:00'), open('2026-10-27T22:10')];
    is(night(hoursStore(), { shifts }), '2026-10-28T02:00', 3);
  });

  it('gap: a close before the floor with nothing open falls back to scheduled close + 30', () => {
    is(night(hoursStore(), { shifts: [closed('2026-10-27T11:30', '2026-10-27T20:00')] }), '2026-10-27T23:30', 'gap');
  });

  it('case 2: no shifts fires at scheduled close + 30, overnight hours included', () => {
    is(night(hoursStore()), '2026-10-27T23:30', 2);
    is(night(hoursStore('18:00', '02:00')), '2026-10-28T02:30', 2);
  });

  it('case 3: a forgotten open shift force-fires 3 h after scheduled close', () => {
    const shifts = [open('2026-10-27T11:30')];
    is(night(hoursStore(), { shifts }), '2026-10-28T02:00', 3);
    const due = named(slots(hoursStore(), ist('2026-10-27T23:35'), { shifts, lastBillAtByDay: {}, openNow: true }), 'night');
    assert.equal(due.length, 0);
  });

  it('an auto-closed shift counts as forgotten', () => {
    const shifts = [closed('2026-10-27T11:30', '2026-10-28T00:00', { autoClosed: true })];
    is(night(hoursStore(), { shifts }), '2026-10-28T02:00', 3);
  });

  it('case 4: no hours and no shifts follows the last bill', () => {
    is(night(store(), { lastBillAt: ist('2026-10-27T22:10') }), '2026-10-27T23:10', 4);
    is(night(store(), { lastBillAt: ist('2026-10-27T22:50') }), '2026-10-27T23:50', 4);
    assert.equal(night(store()), null);
    // Capped at the business day end (00:00 cut).
    is(night(store(), { lastBillAt: ist('2026-10-27T23:40') }), '2026-10-28T00:00', 4);
  });

  it('case 5: no hours but shifts uses the 21:00 floor and a 23:00 nominal close', () => {
    const bill = ist('2026-10-27T22:10');
    is(night(store(), { shifts: [closed('2026-10-27T11:30', '2026-10-27T15:30')], lastBillAt: bill }), '2026-10-27T23:10', 4);
    is(night(store(), { shifts: [closed('2026-10-27T11:30', '2026-10-27T22:40')] }), '2026-10-27T23:10', 5);
    is(night(store(), { shifts: [closed('2026-10-27T11:30', '2026-10-28T00:40')] }), '2026-10-28T01:10', 5);
    is(night(store(), { shifts: [open('2026-10-27T11:30')] }), '2026-10-28T02:00', 3);
  });

  it('hours missing for the weekday are treated as no hours', () => {
    const r = store({ operatingHours: [{ dayOfWeek: 1, opens: '12:00', closes: '23:00' }] });
    is(night(r, { lastBillAt: ist('2026-10-27T22:10') }), '2026-10-27T23:10', 4);
  });

  it('a closed day with no activity has no night; one that traded is treated as no hours', () => {
    const hours = week('12:00', '23:00').map((h) => (h.dayOfWeek === 2 ? { ...h, closed: true } : h));
    const r = store({ operatingHours: hours });
    assert.equal(night(r), null);
    is(night(r, { lastBillAt: ist('2026-10-27T20:00') }), '2026-10-27T21:00', 4);
    is(night(r, { shifts: [closed('2026-10-27T11:30', '2026-10-27T22:40')] }), '2026-10-27T23:10', 5);
  });

  it('a bill paid after the cut still closes its own day, capped at the day end', () => {
    // Tuesday's token, paid Wed 00:10: Tuesday still gets its night, at the cut.
    is(night(store(), { lastBillAt: ist('2026-10-28T00:10') }), '2026-10-28T00:00', 4);
  });

  it('a bill from another business day does not count', () => {
    assert.equal(night(store(), { lastBillAt: ist('2026-10-26T22:10') }), null);
  });

  it('each business day keeps its own last bill', () => {
    const sig = {
      shifts: [], openNow: true,
      lastBillAtByDay: { '2026-10-27': ist('2026-10-27T23:50'), '2026-10-28': ist('2026-10-28T00:05') },
    };
    const due = named(slots(store(), ist('2026-10-28T00:10'), sig), 'night');
    assert.equal(due.length, 1);
    assert.equal(due[0].key, '2026-10-27');
    assert.equal(due[0].fireAt.toISOString(), ist('2026-10-28T00:00').toISOString());
  });

  it('the bill rule never fires before 21:00', () => {
    is(night(store(), { lastBillAt: ist('2026-10-27T15:20') }), '2026-10-27T21:00', 4);
    const lunch = [closed('2026-10-27T11:30', '2026-10-27T15:30')];
    is(night(store(), { shifts: lunch, lastBillAt: ist('2026-10-27T15:40') }), '2026-10-27T21:00', 4);
    is(night(store(), { lastBillAt: ist('2026-10-27T22:10') }), '2026-10-27T23:10', 4);
  });

  it('a 24-hour entry (opens == closes) counts as no hours', () => {
    const r = store({ operatingHours: week('00:00', '00:00') });
    is(night(r, { lastBillAt: ist('2026-10-27T22:10') }), '2026-10-27T23:10', 4);
  });

  it('catch-up lasts 6 h after the fire time', () => {
    const shifts = [closed('2026-10-27T11:30', '2026-10-28T00:40')];
    const sig = { shifts, lastBillAtByDay: {}, openNow: false };
    assert.equal(named(slots(hoursStore(), ist('2026-10-28T07:09'), sig), 'night').length, 1);
    assert.equal(named(slots(hoursStore(), ist('2026-10-28T07:11'), sig), 'night').length, 0);
  });
});
