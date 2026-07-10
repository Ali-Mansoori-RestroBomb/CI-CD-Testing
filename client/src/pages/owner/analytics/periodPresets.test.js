import { describe, it, expect } from 'vitest';
import { resolvePreset } from './periodPresets.js';

const TODAY = '2026-07-05'; // Sunday — the outlet's business day

describe('resolvePreset (anchored on business day)', () => {
  it('today → single day, granularity day', () => {
    expect(resolvePreset('today', TODAY)).toMatchObject({ from: '2026-07-05', to: '2026-07-05', granularity: 'day' });
  });
  it('yesterday → previous day', () => {
    expect(resolvePreset('yesterday', TODAY)).toMatchObject({ from: '2026-07-04', to: '2026-07-04', granularity: 'day' });
  });
  it('week → Monday..today, range', () => {
    const r = resolvePreset('week', TODAY);
    expect(r.from).toBe('2026-06-29');
    expect(r.to).toBe('2026-07-05');
    expect(r.granularity).toBe('range');
  });
  it('month → 1st..today, range', () => {
    expect(resolvePreset('month', TODAY)).toMatchObject({ from: '2026-07-01', to: '2026-07-05', granularity: 'range' });
  });
});
