// customer-pwa/src/hooks/__tests__/usePullToRefresh.test.jsx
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

  it('leaves no timer behind once a fast refresh has settled', async () => {
    // The 10s cap is the losing half of a Promise.race. Without clearing it, every
    // single pull leaves a live 10-second timer behind — a till that pulls all shift
    // accumulates one per gesture, and each keeps its closure alive.
    vi.useFakeTimers();
    try {
      const onRefresh = vi.fn().mockResolvedValue(undefined);
      renderHook(() => usePullToRefresh(onRefresh));
      act(() => { fire(document, 'touchstart', 0, 0); fire(document, 'touchmove', 0, 300); fire(document, 'touchend', 0, 300); });
      await act(async () => { await vi.advanceTimersByTimeAsync(600); }); // past the 400ms floor
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('usePullToRefresh — overlays with their own scroll', () => {
  // Page-scroll mode (KDS, OrdersPage, TodayReportCard, CustomerSessionLayout,
  // DeliveriesPage) binds document-wide with no containment, gated only on
  // document.scrollingElement.scrollTop === 0. A `fixed inset-0` overlay leaves the
  // document at 0, so before this fix a drag DOWN inside the overlay — scrolling it
  // back up — committed at 8px, called preventDefault() against the overlay's own
  // scroll and fired a refetch on release. Real instances: OrderDetailDrawer's
  // `overflow-y-auto` panel, the three KDS queue columns in CafeView, and the
  // customer PWA's ItemDetailSheet.
  const attached = [];
  function attach(el) { document.body.appendChild(el); attached.push(el); return el; }
  function overlayWith(scrollTop) {
    const panel = document.createElement('div');
    Object.defineProperty(panel, 'scrollTop', { value: scrollTop, writable: true, configurable: true });
    const row = document.createElement('div');
    panel.appendChild(row);
    attach(panel);
    return row;
  }
  afterEach(() => { attached.forEach((el) => el.remove()); attached.length = 0; });

  it('does not arm when the drag starts inside a scrolled-down overlay', () => {
    const row = overlayWith(120);
    const onRefresh = vi.fn();
    const { result } = renderHook(() => usePullToRefresh(onRefresh));
    act(() => { fire(row, 'touchstart', 0, 0); fire(row, 'touchmove', 0, 300); fire(row, 'touchend', 0, 300); });
    expect(result.current.state).toBe('idle');
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('does not preventDefault the overlay\'s own scroll', () => {
    const row = overlayWith(120);
    renderHook(() => usePullToRefresh(vi.fn()));
    let moved;
    act(() => { fire(row, 'touchstart', 0, 0); moved = fire(row, 'touchmove', 0, 300); });
    expect(moved.defaultPrevented).toBe(false);
  });

  it('still arms when that same overlay is scrolled to its top', async () => {
    // The gate is "scrolled away from the top", not "inside anything scrollable" —
    // an overlay already at the top has nowhere to scroll, so the pull is the user's.
    const row = overlayWith(0);
    const onRefresh = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => usePullToRefresh(onRefresh));
    act(() => { fire(row, 'touchstart', 0, 0); fire(row, 'touchmove', 0, 300); });
    expect(result.current.state).toBe('armed');
    act(() => { fire(row, 'touchend', 0, 300); });
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
  });
});

describe('usePullToRefresh — scrollRef container', () => {
  // Elements created via attach()/makeScrollable() below are tracked here and removed
  // in afterEach, not inline at the end of each test — an assertion that throws before
  // an inline `el.remove()` would otherwise leak the element into document.body for
  // every later test in the file.
  const attached = [];
  function attach(el) {
    document.body.appendChild(el);
    attached.push(el);
    return el;
  }
  // A container passed via opts.scrollRef, attached to the document so real touch
  // bubbling (and our document-bound listeners) can reach it.
  function makeScrollable(scrollTop = 0) {
    const el = document.createElement('div');
    Object.defineProperty(el, 'scrollTop', { value: scrollTop, writable: true, configurable: true });
    return attach(el);
  }
  afterEach(() => { attached.forEach((el) => el.remove()); attached.length = 0; });

  it('pulls past the threshold on a provided container and refreshes', async () => {
    const container = makeScrollable(0);
    const scrollRef = { current: container };
    const onRefresh = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => usePullToRefresh(onRefresh, { scrollRef }));
    // touchstart must originate inside the container now that onStart checks
    // containment; touchmove/touchend have no such check and stay on document.
    act(() => { fire(container, 'touchstart', 0, 0); fire(document, 'touchmove', 0, 300); });
    expect(result.current.state).toBe('armed');
    act(() => { fire(document, 'touchend', 0, 300); });
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
  });

  it('does not fire when the provided container is already scrolled down', () => {
    const container = makeScrollable(250);
    const scrollRef = { current: container };
    const onRefresh = vi.fn();
    renderHook(() => usePullToRefresh(onRefresh, { scrollRef }));
    act(() => { fire(container, 'touchstart', 0, 0); fire(document, 'touchmove', 0, 300); fire(document, 'touchend', 0, 300); });
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('does not arm when the touchstart target is outside the container', () => {
    // The concrete failure from the round-1 fix: SpotMapPage/QsrPosPage sit beside
    // sibling UI (category rail, filter chips, cart sidebar) that is not a descendant
    // of the scroll container. A drag starting there must not arm the gesture just
    // because the container itself happens to be scrolled to top.
    const container = makeScrollable(0);
    const cartSidebar = attach(document.createElement('div'));
    const scrollRef = { current: container };
    const onRefresh = vi.fn();
    const { result } = renderHook(() => usePullToRefresh(onRefresh, { scrollRef }));
    act(() => { fire(cartSidebar, 'touchstart', 0, 0); fire(document, 'touchmove', 0, 300); fire(document, 'touchend', 0, 300); });
    expect(result.current.state).toBe('idle');
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('does not arm when scrollRef is supplied but .current is still null', () => {
    // The scenario from the Task 5 review, round 1: SpotMapPage locks body scroll
    // for its entire lifetime (`document.body.style.overflow = 'hidden'`), so
    // document.scrollingElement.scrollTop is pinned at 0 the whole time the page is
    // mounted — the scrollTop gate alone can never block a stray gesture there. Before
    // this fix, `scroller() = scrollRef?.current || document.scrollingElement` fell
    // through to `document.scrollingElement` whenever the ref hadn't resolved yet
    // (behind a loading gate, or — as on SpotMapPage — a screen with sibling branches
    // that never render the ref'd container at all, like OrderScreen/FlashHome), and
    // the old containment check (`const container = scrollRef?.current; if (container
    // && !container.contains(e.target)) return;`) was skipped outright when
    // `container` was null — so a supplied-but-unmounted scrollRef degraded silently
    // to page-scroll semantics: any drag anywhere on the page could arm it.
    const scrollRef = { current: null };
    const onRefresh = vi.fn();
    const { result } = renderHook(() => usePullToRefresh(onRefresh, { scrollRef }));
    act(() => { fire(document, 'touchstart', 0, 0); fire(document, 'touchmove', 0, 300); fire(document, 'touchend', 0, 300); });
    expect(result.current.state).toBe('idle');
    expect(onRefresh).not.toHaveBeenCalled();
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

    // touchstart now fires on `list` — it must both (a) be read fresh via scroller()
    // (round-1 fix) and (b) pass the containment check against the *current* container,
    // not the stale `skeleton` (round-2 fix).
    act(() => { fire(list, 'touchstart', 0, 0); fire(document, 'touchmove', 0, 300); });
    expect(result.current.state).toBe('armed');
    act(() => { fire(document, 'touchend', 0, 300); });
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
  });
});
