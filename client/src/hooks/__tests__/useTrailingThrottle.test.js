import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import useTrailingThrottle from '../useTrailingThrottle.js';

describe('useTrailingThrottle', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-09-19T10:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); });

  it('runs the first call immediately', () => {
    const fn = vi.fn();
    const { result } = renderHook(() => useTrailingThrottle(fn, 2000));
    result.current();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('defers calls inside the window into ONE trailing run — never drops the last', () => {
    const fn = vi.fn();
    const { result } = renderHook(() => useTrailingThrottle(fn, 2000));
    result.current();            // immediate
    result.current();            // deferred
    result.current();            // collapses into the same deferred run
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2000);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('keeps a stable identity across re-renders and calls the latest fn', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { result, rerender } = renderHook(({ f }) => useTrailingThrottle(f, 2000), { initialProps: { f: first } });
    const id = result.current;
    rerender({ f: second });
    expect(result.current).toBe(id);
    result.current();
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });

  it('clears a pending run on unmount', () => {
    const fn = vi.fn();
    const { result, unmount } = renderHook(() => useTrailingThrottle(fn, 2000));
    result.current();
    result.current();
    unmount();
    vi.advanceTimersByTime(5000);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
