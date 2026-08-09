// client/src/hooks/__tests__/usePullToRefresh.test.jsx
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import usePullToRefresh, { THRESHOLD_PX } from '../usePullToRefresh.js';

// jsdom has no TouchEvent constructor; a plain Event with touches attached is what
// the hook actually reads, and keeps cancelable so preventDefault is observable.
function fire(target, type, x, y) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  e.touches = type === 'touchend' ? [] : [{ clientX: x, clientY: y }];
  e.changedTouches = [{ clientX: x, clientY: y }];
  target.dispatchEvent(e);
  return e;
}

function installed(yes = true) {
  window.matchMedia = vi.fn((q) => ({
    matches: yes && q === '(display-mode: standalone)',
    media: q, addEventListener: () => {}, removeEventListener: () => {},
  }));
}

beforeEach(() => { installed(true); Object.defineProperty(document.scrollingElement, 'scrollTop', { value: 0, writable: true, configurable: true }); });
afterEach(() => vi.restoreAllMocks());

describe('usePullToRefresh', () => {
  it('does nothing at all in a browser tab', () => {
    installed(false);
    const onRefresh = vi.fn();
    renderHook(() => usePullToRefresh(onRefresh));
    act(() => { fire(document, 'touchstart', 0, 0); fire(document, 'touchmove', 0, 300); fire(document, 'touchend', 0, 300); });
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('refreshes when pulled past the threshold', async () => {
    const onRefresh = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => usePullToRefresh(onRefresh));
    act(() => { fire(document, 'touchstart', 0, 0); fire(document, 'touchmove', 0, 300); });
    expect(result.current.state).toBe('armed');
    act(() => { fire(document, 'touchend', 0, 300); });
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
  });

  it('does not refresh on a short pull', () => {
    const onRefresh = vi.fn();
    renderHook(() => usePullToRefresh(onRefresh));
    act(() => { fire(document, 'touchstart', 0, 0); fire(document, 'touchmove', 0, 20); fire(document, 'touchend', 0, 20); });
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('ignores the gesture when the container is already scrolled', () => {
    document.scrollingElement.scrollTop = 250;
    const onRefresh = vi.fn();
    renderHook(() => usePullToRefresh(onRefresh));
    act(() => { fire(document, 'touchstart', 0, 0); fire(document, 'touchmove', 0, 300); fire(document, 'touchend', 0, 300); });
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('yields to a horizontal swipe — the Fast POS category rail', () => {
    const onRefresh = vi.fn();
    renderHook(() => usePullToRefresh(onRefresh));
    act(() => { fire(document, 'touchstart', 0, 0); fire(document, 'touchmove', 200, 30); fire(document, 'touchend', 200, 30); });
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('ignores a second pull while already refreshing', async () => {
    let release;
    const onRefresh = vi.fn(() => new Promise((r) => { release = r; }));
    renderHook(() => usePullToRefresh(onRefresh));
    act(() => { fire(document, 'touchstart', 0, 0); fire(document, 'touchmove', 0, 300); fire(document, 'touchend', 0, 300); });
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
    act(() => { fire(document, 'touchstart', 0, 0); fire(document, 'touchmove', 0, 300); fire(document, 'touchend', 0, 300); });
    expect(onRefresh).toHaveBeenCalledTimes(1);
    act(() => release());
  });

  it('settles even when the refresh never resolves', async () => {
    vi.useFakeTimers();
    const onRefresh = vi.fn(() => new Promise(() => {}));
    const { result } = renderHook(() => usePullToRefresh(onRefresh));
    act(() => { fire(document, 'touchstart', 0, 0); fire(document, 'touchmove', 0, 300); fire(document, 'touchend', 0, 300); });
    await act(async () => { await vi.advanceTimersByTimeAsync(11000); });
    expect(result.current.state).toBe('idle');
    vi.useRealTimers();
  });

  it('reports travel that is resisted and capped', () => {
    const { result } = renderHook(() => usePullToRefresh(vi.fn()));
    act(() => { fire(document, 'touchstart', 0, 0); fire(document, 'touchmove', 0, 100); });
    expect(result.current.distance).toBe(50); // 100 * 0.5 resistance
    expect(result.current.distance).toBeLessThan(THRESHOLD_PX);
  });
});
