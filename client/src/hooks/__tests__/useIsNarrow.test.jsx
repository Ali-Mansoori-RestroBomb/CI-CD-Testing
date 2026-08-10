import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { useIsNarrow, MD_BREAKPOINT } from '../useIsNarrow.js';

/** Minimal matchMedia stand-in — jsdom ships none. */
function stubMatchMedia(matches) {
  const listeners = new Set();
  const mql = {
    matches,
    addEventListener: (_, fn) => listeners.add(fn),
    removeEventListener: (_, fn) => listeners.delete(fn),
  };
  window.matchMedia = vi.fn(() => mql);
  return {
    mql,
    fire: (next) => act(() => { mql.matches = next; listeners.forEach((fn) => fn({ matches: next })); }),
    listenerCount: () => listeners.size,
  };
}

afterEach(() => { delete window.matchMedia; });

describe('useIsNarrow', () => {
  it('is false when matchMedia is missing, so tests keep the wide layout', () => {
    // Deliberate: jsdom has no matchMedia, and defaulting to the phone layout
    // would silently change what every existing POS test renders.
    delete window.matchMedia;
    const { result } = renderHook(() => useIsNarrow());
    expect(result.current).toBe(false);
  });

  it('reports narrow when the query matches', () => {
    stubMatchMedia(true);
    const { result } = renderHook(() => useIsNarrow());
    expect(result.current).toBe(true);
  });

  it('reports wide when it does not', () => {
    stubMatchMedia(false);
    const { result } = renderHook(() => useIsNarrow());
    expect(result.current).toBe(false);
  });

  it('follows a rotation or resize', () => {
    const h = stubMatchMedia(false);
    const { result } = renderHook(() => useIsNarrow());
    expect(result.current).toBe(false);
    h.fire(true);
    expect(result.current).toBe(true);
  });

  it('detaches its listener on unmount', () => {
    const h = stubMatchMedia(true);
    const { unmount } = renderHook(() => useIsNarrow());
    expect(h.listenerCount()).toBe(1);
    unmount();
    expect(h.listenerCount()).toBe(0);
  });

  it('queries one pixel below the md breakpoint', () => {
    stubMatchMedia(false);
    renderHook(() => useIsNarrow());
    expect(window.matchMedia).toHaveBeenCalledWith(`(max-width: ${MD_BREAKPOINT - 1}px)`);
  });
});
