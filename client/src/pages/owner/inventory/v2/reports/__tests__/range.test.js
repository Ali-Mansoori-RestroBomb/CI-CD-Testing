import { describe, it, expect } from 'vitest';
import { presetRange } from '../range.js';
const T = '2026-09-25'; // Fri
describe('presetRange (outlet day)', () => {
  it('today', () => expect(presetRange('today', T)).toEqual({ from: T, to: T }));
  it('yesterday', () => expect(presetRange('yesterday', T)).toEqual({ from: '2026-09-24', to: '2026-09-24' }));
  it('this week starts Monday', () => expect(presetRange('this_week', T)).toEqual({ from: '2026-09-21', to: T }));
  it('this month', () => expect(presetRange('this_month', T)).toEqual({ from: '2026-09-01', to: T }));
  it('last month', () => expect(presetRange('last_month', T)).toEqual({ from: '2026-08-01', to: '2026-08-31' }));
  it('year boundary', () => expect(presetRange('last_month', '2026-01-10')).toEqual({ from: '2025-12-01', to: '2025-12-31' }));
});
