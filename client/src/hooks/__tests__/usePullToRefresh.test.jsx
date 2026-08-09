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

// A container passed via opts.scrollRef, attached to the document so real touch
// bubbling (and our document-bound listeners) can reach it.
function makeScrollable(scrollTop = 0) {
  const el = document.createElement('div');
  Object.defineProperty(el, 'scrollTop', { value: scrollTop, writable: true, configurable: true });
  document.body.appendChild(el);
  return el;
}

describe('usePullToRefresh — scrollRef container', () => {
  it('pulls past the threshold on a provided container and refreshes', async () => {
    const container = makeScrollable(0);
    const scrollRef = { current: container };
    const onRefresh = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => usePullToRefresh(onRefresh, { scrollRef }));
    act(() => { fire(document, 'touchstart', 0, 0); fire(document, 'touchmove', 0, 300); });
    expect(result.current.state).toBe('armed');
    act(() => { fire(document, 'touchend', 0, 300); });
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
    container.remove();
  });

  it('does not fire when the provided container is already scrolled down', () => {
    const container = makeScrollable(250);
    const scrollRef = { current: container };
    const onRefresh = vi.fn();
    renderHook(() => usePullToRefresh(onRefresh, { scrollRef }));
    act(() => { fire(document, 'touchstart', 0, 0); fire(document, 'touchmove', 0, 300); fire(document, 'touchend', 0, 300); });
    expect(onRefresh).not.toHaveBeenCalled();
    container.remove();
  });

  it('keeps working once the container mounts after the first render (regression)', async () => {
    // Regression construction, chosen deliberately: a screen that renders behind a
    // loading state typically starts scrollRef.current at null, and — verified by
    // running this exact scenario against the pre-fix hook — that specific transition
    // (null -> element) is NOT a discriminating regression case, because the old
    // `scrollRef?.current || document` fallback resolves to `document` when current is
    // null, which is indistinguishable from this fix's "always document" target. The
    // failure the review flagged is broader: ANY resolved element changing after the
    // effect's first run, including the more common real case of one concrete node
    // being replaced by another (a loading skeleton's container swapped for the real
    // list's container, a keyed remount, etc). That construction — confirmed empirically
    // to return 0 calls against the pre-fix hook and 1 against this fix — is what's
    // reproduced here: scrollRef.current already points at a real, mounted element
    // before the first render, then a screen re-render (data finishes loading, the
    // skeleton is swapped for the real list) repoints it at a *different* element
    // without the hook's effect ever re-running.
    const skeleton = makeScrollable(0);
    const scrollRef = { current: skeleton };
    const onRefresh = vi.fn().mockResolvedValue(undefined);
    const { result, rerender } = renderHook(() => usePullToRefresh(onRefresh, { scrollRef }));

    const list = makeScrollable(0);
    scrollRef.current = list;
    rerender();

    act(() => { fire(document, 'touchstart', 0, 0); fire(document, 'touchmove', 0, 300); });
    expect(result.current.state).toBe('armed');
    act(() => { fire(document, 'touchend', 0, 300); });
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));

    skeleton.remove();
    list.remove();
  });
});
