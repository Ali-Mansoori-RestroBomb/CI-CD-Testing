// Pickup board time display: staff need to see BOTH when the order landed
// and how long it has been waiting. A ghost order that has sat for five hours
// must read as "5h 02m", not "302m" — an unreadable number is why they go unnoticed.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { elapsed, arrivedAt } from '../kitchenUtils.js';

afterEach(() => vi.useRealTimers());

function at(iso) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(iso));
}

describe('elapsed', () => {
  it('returns 0m for a missing timestamp', () => {
    expect(elapsed(null)).toBe('0m');
    expect(elapsed(undefined)).toBe('0m');
  });

  it('reads in whole minutes under an hour', () => {
    at('2026-08-09T10:45:00Z');
    expect(elapsed('2026-08-09T10:45:00Z')).toBe('0m');
    expect(elapsed('2026-08-09T10:38:00Z')).toBe('7m');
    expect(elapsed('2026-08-09T09:46:00Z')).toBe('59m');
  });

  it('switches to hours and minutes at the hour mark', () => {
    at('2026-08-09T10:45:00Z');
    expect(elapsed('2026-08-09T09:45:00Z')).toBe('1h 00m');
    expect(elapsed('2026-08-09T09:40:00Z')).toBe('1h 05m');
    expect(elapsed('2026-08-09T05:43:00Z')).toBe('5h 02m');
  });

  it('never reads negative for a clock-skewed future timestamp', () => {
    at('2026-08-09T10:45:00Z');
    expect(elapsed('2026-08-09T10:50:00Z')).toBe('0m');
  });
});

describe('arrivedAt', () => {
  it('returns an empty string for a missing timestamp', () => {
    expect(arrivedAt(null)).toBe('');
  });

  it('renders a short local clock time', () => {
    // Asia/Kolkata is UTC+5:30 — 03:10 UTC is 08:40 in the outlet's day.
    const out = arrivedAt('2026-08-09T03:10:02.853Z', 'en-IN', 'Asia/Kolkata');
    expect(out).toMatch(/8:40/);
    expect(out.toLowerCase()).toContain('am');
  });

  it('does not throw on an unusable timezone', () => {
    expect(() => arrivedAt('2026-08-09T03:10:00Z', 'en-IN', 'Not/AZone')).not.toThrow();
  });
});
