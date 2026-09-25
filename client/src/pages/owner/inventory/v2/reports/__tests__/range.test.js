import { describe, it, expect } from 'vitest';
import { presetRange, ymdLocal } from '../range.js';

const today = new Date(2026, 8, 25); // Fri 25 Sep 2026, local
describe('presetRange', () => {
  it('today / yesterday', () => {
    expect(presetRange('today', today)).toEqual({ from: '2026-09-25', to: '2026-09-25' });
    expect(presetRange('yesterday', today)).toEqual({ from: '2026-09-24', to: '2026-09-24' });
  });
  it('this week starts Monday', () => {
    expect(presetRange('this_week', today)).toEqual({ from: '2026-09-21', to: '2026-09-25' });
  });
  it('this month and last month', () => {
    expect(presetRange('this_month', today)).toEqual({ from: '2026-09-01', to: '2026-09-25' });
    expect(presetRange('last_month', new Date(2026, 0, 15))).toEqual({ from: '2025-12-01', to: '2025-12-31' });
  });
  it('ymdLocal pads', () => { expect(ymdLocal(new Date(2026, 0, 5))).toBe('2026-01-05'); });
});
