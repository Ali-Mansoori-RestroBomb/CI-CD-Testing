import { describe, it, expect } from 'vitest';
import {
  addDaysStr, startOfWeekStr, startOfMonthStr, endOfMonthStr, diffDaysInclusive,
  labelForRange, presetToSelection, stepSelection, DEFAULT_SELECTION,
} from '../reportDates.js';

describe('date math', () => {
  it('addDaysStr crosses months and leap days', () => {
    expect(addDaysStr('2026-06-08', -1)).toBe('2026-06-07');
    expect(addDaysStr('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDaysStr('2024-03-01', -1)).toBe('2024-02-29');
  });
  it('startOfWeekStr returns Monday', () => {
    expect(startOfWeekStr('2024-01-03')).toBe('2024-01-01'); // Wed → Mon
    expect(startOfWeekStr('2024-01-07')).toBe('2024-01-01'); // Sun → Mon
    expect(startOfWeekStr('2024-01-08')).toBe('2024-01-08'); // Mon → Mon
  });
  it('startOfMonthStr / endOfMonthStr', () => {
    expect(startOfMonthStr('2026-06-08')).toBe('2026-06-01');
    expect(endOfMonthStr('2026-06-08')).toBe('2026-06-30');
    expect(endOfMonthStr('2024-02-10')).toBe('2024-02-29');
    expect(endOfMonthStr('2026-02-10')).toBe('2026-02-28');
  });
  it('diffDaysInclusive', () => {
    expect(diffDaysInclusive('2026-06-01', '2026-06-08')).toBe(8);
    expect(diffDaysInclusive('2026-06-08', '2026-06-08')).toBe(1);
  });
});

describe('labels + presets', () => {
  it('labelForRange', () => {
    expect(labelForRange('2026-06-08', '2026-06-08')).toBe('8 Jun 2026');
    expect(labelForRange('2026-05-01', '2026-05-31')).toBe('May 2026');
    expect(labelForRange('2026-06-01', '2026-06-08')).toBe('1–8 Jun 2026');
  });
  it('presetToSelection carries unit', () => {
    expect(presetToSelection('this_month')).toMatchObject({ kind: 'preset', preset: 'this_month', unit: 'month', label: 'This month' });
    expect(presetToSelection('last_7')).toMatchObject({ unit: 'rolling7' });
    expect(DEFAULT_SELECTION).toMatchObject({ kind: 'preset', preset: 'today' });
  });
});

describe('stepSelection', () => {
  const TODAY = '2026-06-08';
  it('steps a day backward', () => {
    expect(stepSelection({ kind: 'day', unit: 'day' }, { from: '2026-06-07', to: '2026-06-07' }, TODAY, -1))
      .toMatchObject({ kind: 'day', date: '2026-06-06', unit: 'day' });
  });
  it('refuses to step into the future', () => {
    expect(stepSelection({ kind: 'day', unit: 'day' }, { from: TODAY, to: TODAY }, TODAY, 1)).toBeNull();
  });
  it('month back from current to-date yields the full previous month', () => {
    expect(stepSelection({ unit: 'month' }, { from: '2026-06-01', to: '2026-06-08' }, TODAY, -1))
      .toMatchObject({ kind: 'range', from: '2026-05-01', to: '2026-05-31', unit: 'month' });
  });
  it('month forward into current month clamps to today', () => {
    expect(stepSelection({ unit: 'month' }, { from: '2026-05-01', to: '2026-05-31' }, TODAY, 1))
      .toMatchObject({ kind: 'range', from: '2026-06-01', to: '2026-06-08', unit: 'month' });
  });
  it('week back yields a full Mon–Sun week', () => {
    expect(stepSelection({ unit: 'week' }, { from: '2024-01-08', to: '2024-01-14' }, '2024-02-01', -1))
      .toMatchObject({ kind: 'range', from: '2024-01-01', to: '2024-01-07' });
  });
  it('rolling7 shifts the window by 7 days', () => {
    expect(stepSelection({ unit: 'rolling7' }, { from: '2024-01-08', to: '2024-01-14' }, '2024-03-01', -1))
      .toMatchObject({ kind: 'range', from: '2024-01-01', to: '2024-01-07' });
  });
  it('week forward into the current partial week clamps to today (collapses to day)', () => {
    expect(stepSelection({ unit: 'week' }, { from: '2026-06-01', to: '2026-06-07' }, '2026-06-08', 1))
      .toMatchObject({ kind: 'day', date: '2026-06-08', unit: 'week' });
  });
  it('rolling30 shifts the window by 30 days', () => {
    expect(stepSelection({ unit: 'rolling30' }, { from: '2024-01-01', to: '2024-01-30' }, '2024-03-01', -1))
      .toMatchObject({ kind: 'range', from: '2023-12-02', to: '2023-12-31' });
  });
  it('custom span steps contiguously backward', () => {
    expect(stepSelection({ unit: 'custom' }, { from: '2026-06-01', to: '2026-06-08' }, '2026-07-01', -1))
      .toMatchObject({ kind: 'range', from: '2026-05-24', to: '2026-05-31' });
  });
});
