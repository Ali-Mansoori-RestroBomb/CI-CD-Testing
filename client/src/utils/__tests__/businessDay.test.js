import { describe, it, expect } from 'vitest';
import { businessDayOffsetMinutes, businessToday, isRestaurantOpen } from '../businessDay.js';

describe('businessDayOffsetMinutes', () => {
  it('explicit non-midnight businessDayStart wins', () => {
    expect(businessDayOffsetMinutes({ settings: { businessDayStart: '17:00' } })).toBe(1020);
    expect(businessDayOffsetMinutes({ settings: { businessDayStart: '05:30' } })).toBe(330);
  });

  // Regression: a real bug, caught live on Jalaram Kathiyawadi. This file is
  // supposed to mirror server/src/utils/operatingHours.js exactly, which has
  // NO "derive from operating hours" fallback — `businessDayStart` is the one
  // knob, explicit "00:00" means exactly that. This file used to have the old
  // fallback anyway (drifted from the server after the server dropped it), so
  // an outlet with businessDayStart explicitly set to "00:00" had that treated
  // as falsy and silently fell through to deriving from its opening hour
  // instead. During the overnight window between real midnight and that
  // derived hour, the Orders page's "Today" filter and Analytics both asked
  // for the wrong calendar day, while the Dashboard (server-resolved, not this
  // file) stayed correct the whole time — a live, visible mismatch between
  // "today" on two screens of the same dashboard.
  it('explicit "00:00" means exactly midnight — never derives from operating hours', () => {
    expect(businessDayOffsetMinutes({
      settings: { businessDayStart: '00:00', operatingHours: [{ dayOfWeek: 1, opens: '09:00', closes: '00:00' }] },
    })).toBe(0);
  });
  it('unset businessDayStart also means midnight — never derives from operating hours', () => {
    expect(businessDayOffsetMinutes({
      settings: { operatingHours: [{ dayOfWeek: 1, opens: '17:00', closes: '02:00' }] },
    })).toBe(0);
  });
  it('no hours + midnight → 0', () => {
    expect(businessDayOffsetMinutes({ settings: {} })).toBe(0);
    expect(businessDayOffsetMinutes(null)).toBe(0);
  });
});

describe('businessToday', () => {
  it('late-night (00:30) for a 17:00-start outlet resolves to the PREVIOUS calendar day', () => {
    const r = { settings: { timezone: 'Asia/Kolkata', businessDayStart: '17:00' } };
    // 2026-07-08 00:30 IST == 2026-07-07 19:00 UTC
    const now = new Date('2026-07-07T19:00:00Z');
    expect(businessToday(r, now)).toBe('2026-07-07'); // still the 7th's business day
  });
  it('evening (20:00) for a 17:00-start outlet resolves to the same calendar day', () => {
    const r = { settings: { timezone: 'Asia/Kolkata', businessDayStart: '17:00' } };
    // 2026-07-08 20:00 IST == 2026-07-08 14:30 UTC
    const now = new Date('2026-07-08T14:30:00Z');
    expect(businessToday(r, now)).toBe('2026-07-08');
  });
  it('midnight-day outlet == calendar date', () => {
    const r = { settings: { timezone: 'Asia/Kolkata' } };
    const now = new Date('2026-07-08T14:30:00Z'); // 20:00 IST
    expect(businessToday(r, now)).toBe('2026-07-08');
  });
});

describe('isRestaurantOpen', () => {
  const HOURS = [0, 1, 2, 3, 4, 5, 6].map((d) => ({ dayOfWeek: d, opens: '17:00', closes: '02:00' })); // 5pm–2am overnight
  const kebabji = { settings: { timezone: 'Asia/Kolkata', operatingHours: HOURS } };

  it('no hours configured => always open', () => {
    expect(isRestaurantOpen({ settings: {} })).toBe(true);
  });
  it('overnight 17:00-02:00: open at 20:00', () => {
    expect(isRestaurantOpen(kebabji, new Date('2026-07-08T14:30:00Z'))).toBe(true); // 20:00 IST
  });
  it('overnight tail: open at 01:00 (yesterday still running)', () => {
    expect(isRestaurantOpen(kebabji, new Date('2026-07-08T19:30:00Z'))).toBe(true); // 01:00 IST next day
  });
  it('closed at 15:00 (before 17:00 open, after 02:00 close)', () => {
    expect(isRestaurantOpen(kebabji, new Date('2026-07-08T09:30:00Z'))).toBe(false); // 15:00 IST
  });
});
