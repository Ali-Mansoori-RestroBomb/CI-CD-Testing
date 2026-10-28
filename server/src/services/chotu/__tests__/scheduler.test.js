import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dueSlots } from '../scheduler.js';
import { zonedInstant, localParts } from '../clock.js';

const store = (settings = {}) => ({ settings: { timezone: 'Asia/Kolkata', businessDayStart: '00:00', ...settings } });
const signals = { shifts: [], lastBillAt: null, openNow: true };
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
