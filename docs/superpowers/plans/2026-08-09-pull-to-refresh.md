# Pull to Refresh Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give installed (home-screen) apps a pull-down gesture that refetches the current screen's data, since installing removes the browser's own refresh affordance.

**Architecture:** Three small files — a display-mode gate, a gesture hook, and a presentational indicator — copied into each of the three front-end apps, following the repo's existing duplication pattern (`labels.js` already lives in two apps). Screens opt in by calling the hook with the fetch function they already own. Nothing is shared through a package; the repo has no workspaces.

**Tech Stack:** React 18, Vite, Vitest + @testing-library/react 16 (`renderHook` is available), Tailwind classes for styling.

Spec: `docs/superpowers/specs/2026-08-09-pull-to-refresh-design.md`

## Global Constraints

- **Refetch, never reload.** No `location.reload()` anywhere in this feature.
- **No new runtime dependency** in any app.
- **No flag.** Ships on for everyone; the gate is display mode only.
- **Installed display modes only:** `standalone`, `fullscreen`, `minimal-ui`, or iOS `navigator.standalone`. In a normal browser tab the hook must attach zero listeners.
- **Display mode is re-evaluated on change** — `FullScreenPos` enters fullscreen after mount.
- **Icons are inline SVG. Never emoji.** (House rule.)
- **Tuning constants:** threshold `64px`, max travel `96px`, resistance `0.5`, commit slop `8px`, minimum spin `400ms`, refresh timeout `10000ms`.
- **`touchmove` binds `{ passive: false }`**; every other listener is passive.
- Honour `prefers-reduced-motion`.
- Run client tests with `cd client && npx vitest run <path>`.

## File Structure

| File | Responsibility |
|---|---|
| `client/src/utils/displayMode.js` | `isInstalledDisplay()`, `onDisplayModeChange()` — nothing else |
| `client/src/hooks/usePullToRefresh.js` | gesture state machine; no DOM structure or styling knowledge |
| `client/src/components/ui/PullIndicator.jsx` | presentational only; renders from `state` + `distance` |
| `customer-pwa/src/utils/device.js` | widened in place — already holds `isStandalone()` |
| `customer-pwa/src/hooks/usePullToRefresh.js`, `customer-pwa/src/components/PullIndicator.jsx` | copies |
| `fleet-pwa/src/utils/displayMode.js`, `fleet-pwa/src/hooks/usePullToRefresh.js`, `fleet-pwa/src/components/PullIndicator.jsx` | copies |

The hook takes an **optional** `scrollRef`. Omitted means the page scrolls (dashboard screens — `OwnerLayout` uses `min-h-screen` with no overflow container), and the hook binds `document` and reads `document.scrollingElement`. Provided means an inner container scrolls (both POS screens).

The indicator is always `position: fixed` at top-centre, so there is no positioning branch between the two modes.

---

### Task 1: Display-mode gate

**Files:**
- Create: `client/src/utils/displayMode.js`
- Test: `client/src/utils/__tests__/displayMode.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces: `isInstalledDisplay(): boolean`, `onDisplayModeChange(cb: (installed: boolean) => void): () => void` (returns an unsubscribe function).

- [ ] **Step 1: Write the failing test**

```js
// client/src/utils/__tests__/displayMode.test.js
import { describe, it, expect, vi, afterEach } from 'vitest';
import { isInstalledDisplay, onDisplayModeChange } from '../displayMode.js';

function mockMatchMedia(matching = []) {
  const listeners = new Map();
  window.matchMedia = vi.fn((q) => ({
    matches: matching.includes(q),
    media: q,
    addEventListener: (_e, cb) => listeners.set(q, cb),
    removeEventListener: () => listeners.delete(q),
  }));
  return listeners;
}

afterEach(() => { delete window.navigator.standalone; vi.restoreAllMocks(); });

describe('isInstalledDisplay', () => {
  it('is false in an ordinary browser tab', () => {
    mockMatchMedia([]);
    expect(isInstalledDisplay()).toBe(false);
  });

  it('is true for an installed home-screen app', () => {
    mockMatchMedia(['(display-mode: standalone)']);
    expect(isInstalledDisplay()).toBe(true);
  });

  it('is true in fullscreen — the POS enters it at runtime', () => {
    mockMatchMedia(['(display-mode: fullscreen)']);
    expect(isInstalledDisplay()).toBe(true);
  });

  it('is true for minimal-ui', () => {
    mockMatchMedia(['(display-mode: minimal-ui)']);
    expect(isInstalledDisplay()).toBe(true);
  });

  it('is true on iOS, which sets navigator.standalone and no display-mode', () => {
    mockMatchMedia([]);
    window.navigator.standalone = true;
    expect(isInstalledDisplay()).toBe(true);
  });
});

describe('onDisplayModeChange', () => {
  it('reports a change when the window enters fullscreen mid-session', () => {
    const listeners = mockMatchMedia([]);
    const seen = [];
    onDisplayModeChange((v) => seen.push(v));

    mockMatchMedia(['(display-mode: fullscreen)']);
    listeners.get('(display-mode: fullscreen)')();

    expect(seen).toEqual([true]);
  });

  it('unsubscribing stops the callbacks', () => {
    const listeners = mockMatchMedia([]);
    const seen = [];
    const off = onDisplayModeChange((v) => seen.push(v));
    off();
    expect(listeners.size).toBe(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/utils/__tests__/displayMode.test.js`
Expected: FAIL — "Failed to resolve import ../displayMode.js"

- [ ] **Step 3: Write minimal implementation**

```js
// client/src/utils/displayMode.js
// Is this window an installed app rather than a browser tab?
//
// Installing removes the toolbar, and with it the refresh button and the browser's
// own pull-to-refresh. That is the only situation where we add our own gesture — in
// a normal tab Chrome and Safari already provide it, and two would read as broken.
const QUERIES = [
  '(display-mode: standalone)',
  '(display-mode: fullscreen)', // FullScreenPos enters this at runtime
  '(display-mode: minimal-ui)',
];

export function isInstalledDisplay() {
  if (typeof window === 'undefined') return false;
  // iOS Safari never sets display-mode; this is its only signal.
  if (window.navigator?.standalone === true) return true;
  if (typeof window.matchMedia !== 'function') return false;
  return QUERIES.some((q) => window.matchMedia(q).matches);
}

/**
 * Display mode is NOT fixed for the session — the POS calls enterFullscreen() after
 * mount and exitFullscreen() on the way out. Subscribe so listeners are attached and
 * dropped as the answer moves.
 * @returns {() => void} unsubscribe
 */
export function onDisplayModeChange(cb) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const mqls = QUERIES.map((q) => window.matchMedia(q));
  const handler = () => cb(isInstalledDisplay());
  mqls.forEach((m) => m.addEventListener?.('change', handler));
  return () => mqls.forEach((m) => m.removeEventListener?.('change', handler));
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/utils/__tests__/displayMode.test.js`
Expected: PASS (7 tests)

- [ ] **Step 5: Commit**

```bash
git add client/src/utils/displayMode.js client/src/utils/__tests__/displayMode.test.js
git commit -m "feat(pwa): detect an installed window, including runtime fullscreen"
```

---

### Task 2: Gesture hook

**Files:**
- Create: `client/src/hooks/usePullToRefresh.js`
- Test: `client/src/hooks/__tests__/usePullToRefresh.test.jsx`

**Interfaces:**
- Consumes: `isInstalledDisplay`, `onDisplayModeChange` from Task 1.
- Produces: default export `usePullToRefresh(onRefresh: () => Promise<any>, opts?: { scrollRef?: React.RefObject<HTMLElement> }) => { state: 'idle'|'pulling'|'armed'|'refreshing', distance: number }`, plus named exports `THRESHOLD_PX`, `MAX_PULL_PX`.

- [ ] **Step 1: Write the failing test**

```jsx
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/hooks/__tests__/usePullToRefresh.test.jsx`
Expected: FAIL — "Failed to resolve import ../usePullToRefresh.js"

- [ ] **Step 3: Write minimal implementation**

```js
// client/src/hooks/usePullToRefresh.js
// Pull down to refetch, for windows where the browser's own gesture is gone.
//
// Refetch, never reload: a reload on a POS screen would discard an unsaved cart and
// re-download the app shell on the connection least able to afford it.
import { useEffect, useRef, useState } from 'react';
import { isInstalledDisplay, onDisplayModeChange } from '../utils/displayMode.js';

export const THRESHOLD_PX = 64;   // travel needed to arm
export const MAX_PULL_PX = 96;    // travel cap
const RESISTANCE = 0.5;           // half of finger movement, so it feels rubbery
const COMMIT_SLOP_PX = 8;         // ignore the first few px so taps never engage
const MIN_SPIN_MS = 400;          // a cache-served refetch must not flash
const REFRESH_TIMEOUT_MS = 10000; // axios has no timeout; never spin forever

export default function usePullToRefresh(onRefresh, { scrollRef } = {}) {
  const [state, setState] = useState('idle');
  const [distance, setDistance] = useState(0);
  const [installed, setInstalled] = useState(isInstalledDisplay);

  const phase = useRef('idle');
  const gesture = useRef({ active: false, startX: 0, startY: 0, committed: false });
  const alive = useRef(true);
  const refreshRef = useRef(onRefresh);

  useEffect(() => { refreshRef.current = onRefresh; }, [onRefresh]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => onDisplayModeChange(setInstalled), []);

  useEffect(() => {
    if (!installed) return undefined;

    // No scrollRef means the page scrolls (dashboard screens); bind the document.
    const target = scrollRef?.current || document;
    const scroller = () => scrollRef?.current || document.scrollingElement || document.documentElement;

    const settle = () => {
      gesture.current.active = false;
      if (!alive.current) return;
      setDistance(0);
      phase.current = 'idle';
      setState('idle');
    };

    const onStart = (e) => {
      if (phase.current === 'refreshing') return;
      if ((scroller()?.scrollTop || 0) > 0) return;
      const t = e.touches[0];
      if (!t) return;
      gesture.current = { active: true, startX: t.clientX, startY: t.clientY, committed: false };
    };

    const onMove = (e) => {
      if (!gesture.current.active) return;
      const t = e.touches[0];
      if (!t) return;
      const dy = t.clientY - gesture.current.startY;
      const dx = t.clientX - gesture.current.startX;

      if (!gesture.current.committed) {
        // A horizontal swipe wins outright — this is what protects the category rail.
        if (Math.abs(dx) > Math.abs(dy)) { gesture.current.active = false; return; }
        if (dy < COMMIT_SLOP_PX) return;
        gesture.current.committed = true;
      }
      if (dy <= 0 || (scroller()?.scrollTop || 0) > 0) { settle(); return; }

      e.preventDefault(); // requires the passive:false listener below
      const travelled = Math.min(dy * RESISTANCE, MAX_PULL_PX);
      setDistance(travelled);
      phase.current = travelled >= THRESHOLD_PX ? 'armed' : 'pulling';
      setState(phase.current);
    };

    const onEnd = async () => {
      if (!gesture.current.active) return;
      gesture.current.active = false;
      if (phase.current !== 'armed') { settle(); return; }

      phase.current = 'refreshing';
      setState('refreshing');
      setDistance(THRESHOLD_PX);

      const startedAt = Date.now();
      try {
        await Promise.race([
          Promise.resolve().then(() => refreshRef.current?.()),
          new Promise((resolve) => setTimeout(resolve, REFRESH_TIMEOUT_MS)),
        ]);
      } catch {
        // Every one of these screens renders its own error state. The gesture must
        // not invent a second, competing one.
      }
      const spent = Date.now() - startedAt;
      if (spent < MIN_SPIN_MS) {
        await new Promise((resolve) => setTimeout(resolve, MIN_SPIN_MS - spent));
      }
      settle();
    };

    target.addEventListener('touchstart', onStart, { passive: true });
    target.addEventListener('touchmove', onMove, { passive: false });
    target.addEventListener('touchend', onEnd, { passive: true });
    target.addEventListener('touchcancel', settle, { passive: true });
    return () => {
      target.removeEventListener('touchstart', onStart);
      target.removeEventListener('touchmove', onMove);
      target.removeEventListener('touchend', onEnd);
      target.removeEventListener('touchcancel', settle);
    };
  }, [installed, scrollRef]);

  return { state, distance };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/hooks/__tests__/usePullToRefresh.test.jsx`
Expected: PASS (8 tests)

- [ ] **Step 5: Commit**

```bash
git add client/src/hooks/usePullToRefresh.js client/src/hooks/__tests__/usePullToRefresh.test.jsx
git commit -m "feat(pwa): pull-to-refresh gesture hook"
```

---

### Task 3: Indicator

**Files:**
- Create: `client/src/components/ui/PullIndicator.jsx`
- Test: `client/src/components/ui/__tests__/PullIndicator.test.jsx`

**Interfaces:**
- Consumes: `THRESHOLD_PX` from Task 2.
- Produces: default export `<PullIndicator state={string} distance={number} />`.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/components/ui/__tests__/PullIndicator.test.jsx
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import PullIndicator from '../PullIndicator.jsx';

describe('PullIndicator', () => {
  it('renders nothing when idle, so it never sits over the UI', () => {
    const { container } = render(<PullIndicator state="idle" distance={0} />);
    expect(container.firstChild).toBeNull();
  });

  it('follows the finger while pulling', () => {
    const { container } = render(<PullIndicator state="pulling" distance={30} />);
    expect(container.firstChild.style.transform).toContain('30px');
  });

  it('marks itself armed once past the threshold', () => {
    const { container } = render(<PullIndicator state="armed" distance={64} />);
    expect(container.firstChild.getAttribute('data-state')).toBe('armed');
  });

  it('announces refreshing to assistive tech', () => {
    const { getByRole } = render(<PullIndicator state="refreshing" distance={64} />);
    expect(getByRole('status')).toBeInTheDocument();
  });

  it('uses an inline svg, never an emoji', () => {
    const { container } = render(<PullIndicator state="pulling" distance={30} />);
    expect(container.querySelector('svg')).not.toBeNull();
    expect(container.textContent).toBe('');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/components/ui/__tests__/PullIndicator.test.jsx`
Expected: FAIL — "Failed to resolve import ../PullIndicator.jsx"

- [ ] **Step 3: Write minimal implementation**

```jsx
// client/src/components/ui/PullIndicator.jsx
// Fixed at top-centre so the same component works whether the page scrolls or an
// inner container does — no positioning branch between the two.
//
// orange-600 is #ea580c, the brand colour already in both web manifests, and it is a
// stock Tailwind token — so this file copies into all three apps unchanged.

export default function PullIndicator({ state, distance }) {
  if (state === 'idle') return null;

  const spinning = state === 'refreshing';
  const armed = state === 'armed';

  return (
    <div
      data-state={state}
      role={spinning ? 'status' : undefined}
      aria-label={spinning ? 'Refreshing' : undefined}
      className="pointer-events-none fixed left-1/2 top-0 z-50 -translate-x-1/2"
      style={{ transform: `translate(-50%, ${Math.round(distance)}px)` }}
    >
      <div className="mt-2 flex h-9 w-9 items-center justify-center rounded-full bg-white shadow-md ring-1 ring-gray-200">
        <svg
          xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24"
          fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
          aria-hidden="true"
          className={`text-orange-600 motion-safe:transition-transform ${spinning ? 'motion-safe:animate-spin' : ''}`}
          style={!spinning && armed ? { transform: 'rotate(180deg)' } : undefined}
        >
          <path d="M12 5v14" />
          <path d="m19 12-7 7-7-7" />
        </svg>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/components/ui/__tests__/PullIndicator.test.jsx`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
git add client/src/components/ui/PullIndicator.jsx client/src/components/ui/__tests__/PullIndicator.test.jsx
git commit -m "feat(pwa): pull-to-refresh indicator"
```

---

### Task 4: Wire the two page-scrolling dashboard screens

**Files:**
- Modify: `client/src/pages/owner/OrdersPage.jsx`
- Modify: `client/src/pages/kitchen/KitchenDisplay.jsx`
- Test: `client/src/pages/kitchen/__tests__/kdsPullToRefresh.test.jsx`

**Interfaces:**
- Consumes: `usePullToRefresh` (Task 2), `PullIndicator` (Task 3).
- Produces: nothing for later tasks.

`OwnerLayout` uses `min-h-screen` with no overflow container, so these screens scroll the page — call the hook with no `scrollRef`.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/kitchen/__tests__/kdsPullToRefresh.test.jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, act, waitFor } from '@testing-library/react';

const fetchOrders = vi.fn();
vi.mock('../hooks/useKitchenOrders.js', () => ({
  default: () => ({ orders: [], cafeMakeNext: null, loading: false, error: '', setError: vi.fn(), tick: 0, stockMap: {}, fetchOrders }),
}));
vi.mock('../hooks/useKitchenActions.js', () => ({
  default: () => ({ updateStatus: vi.fn(), markWaveDone: vi.fn(), markBatchDone: vi.fn(), markCafeItemsDone: vi.fn(), assignRider: vi.fn(), kitchenReject: vi.fn(), bulkStart: vi.fn() }),
}));
vi.mock('../../../hooks/useSocket.js', () => ({ useSocket: () => null }));
vi.mock('../../../hooks/useAggregatorRing.js', () => ({ default: () => ({ pendingOrder: null, secondsRemaining: 0, dismiss: vi.fn() }) }));
vi.mock('../../../context/RestaurantContext.jsx', () => ({ useRestaurant: () => ({ segment: 'restro', settings: {} }) }));
vi.mock('../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: { restaurantId: 'r1' } }) }));

import KitchenDisplay from '../KitchenDisplay.jsx';

function fire(target, type, x, y) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  e.touches = type === 'touchend' ? [] : [{ clientX: x, clientY: y }];
  e.changedTouches = [{ clientX: x, clientY: y }];
  target.dispatchEvent(e);
}

beforeEach(() => {
  fetchOrders.mockClear();
  window.matchMedia = vi.fn((q) => ({ matches: q === '(display-mode: standalone)', media: q, addEventListener: () => {}, removeEventListener: () => {} }));
});

describe('KDS pull to refresh', () => {
  it('a pull past the threshold refetches the board exactly once', async () => {
    render(<KitchenDisplay />);
    fetchOrders.mockClear(); // ignore the mount fetch
    act(() => { fire(document, 'touchstart', 0, 0); fire(document, 'touchmove', 0, 300); fire(document, 'touchend', 0, 300); });
    await waitFor(() => expect(fetchOrders).toHaveBeenCalledTimes(1));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/kitchen/__tests__/kdsPullToRefresh.test.jsx`
Expected: FAIL — `fetchOrders` called 0 times.

- [ ] **Step 3: Wire KitchenDisplay**

Add the imports beside the existing ones in `client/src/pages/kitchen/KitchenDisplay.jsx`:

```jsx
import usePullToRefresh from '../../hooks/usePullToRefresh.js';
import PullIndicator from '../../components/ui/PullIndicator.jsx';
```

After the `useKitchenOrders(...)` destructure, add:

```jsx
  // Installed tills have no browser refresh; the board is also the screen most hurt
  // by a dropped socket event on mobile data.
  const pull = usePullToRefresh(fetchOrders);
```

Then render the indicator as the first child of each returned tree (the rail, cafe and default branches each `return` their own JSX — add it to all of them):

```jsx
      <PullIndicator state={pull.state} distance={pull.distance} />
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/pages/kitchen/__tests__/kdsPullToRefresh.test.jsx`
Expected: PASS

- [ ] **Step 5: Wire OrdersPage**

`client/src/pages/owner/OrdersPage.jsx` already has `fetchOrders` as a `useCallback` at line 328. Add the same two imports (paths `../../hooks/...` and `../../components/ui/...`), then beside it:

```jsx
  const pull = usePullToRefresh(fetchOrders);
```

Render `<PullIndicator state={pull.state} distance={pull.distance} />` as the first child of the page's outermost element.

- [ ] **Step 6: Wire the dashboard's Today report**

`client/src/components/owner/TodayReportCard.jsx` owns its own loader, `fetchSummary`, a `useCallback` at line 59. Add the two imports (paths `../../hooks/...` and `../ui/...`), then:

```jsx
  const pull = usePullToRefresh(fetchSummary);
```

Render `<PullIndicator state={pull.state} distance={pull.distance} />` as the first child of the card's outermost element. The card is the only thing on `/dashboard` worth refetching, so wiring it here rather than the page keeps the gesture next to the data it reloads.

- [ ] **Step 7: Run the surrounding suites for regressions**

Run: `cd client && npx vitest run src/pages/kitchen src/pages/owner/__tests__ src/components/owner`
Expected: PASS, with no new failures versus before the task.

- [ ] **Step 8: Commit**

```bash
git add client/src/pages/kitchen client/src/pages/owner/OrdersPage.jsx client/src/components/owner/TodayReportCard.jsx
git commit -m "feat(pwa): pull to refresh on the KDS, orders list and today report"
```

---

### Task 5: Wire the two POS screens

**Files:**
- Modify: `client/src/pages/owner/spotmap/SpotMapPage.jsx` (scroll container at the `flex-1 min-h-0 overflow-y-auto` div, currently line 729)
- Modify: `client/src/pages/owner/QsrPosPage.jsx` (item grid container at `flex-1 overflow-y-auto p-3 pb-24`, currently line 978)
- Test: `client/src/pages/owner/spotmap/__tests__/spotMapPullToRefresh.test.jsx`

**Interfaces:**
- Consumes: `usePullToRefresh` (Task 2), `PullIndicator` (Task 3).
- Produces: nothing for later tasks.

These screens do **not** scroll the page — `SpotMapPage` sets `document.body.style.overflow = 'hidden'` and `FullScreenPos` renders `fixed inset-0 overflow-hidden`. Pass a `scrollRef` pointing at the inner container, or the gesture will never fire.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/spotmap/__tests__/spotMapPullToRefresh.test.jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, act, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import usePullToRefresh from '../../../../hooks/usePullToRefresh.js';
import PullIndicator from '../../../../components/ui/PullIndicator.jsx';

// Mirrors how SpotMapPage/QsrPosPage attach: an inner scroll container, not the page.
function Harness({ onRefresh }) {
  const ref = useRef(null);
  const pull = usePullToRefresh(onRefresh, { scrollRef: ref });
  return (
    <div ref={ref} data-testid="scroller" className="overflow-y-auto overscroll-contain">
      <PullIndicator state={pull.state} distance={pull.distance} />
      <div style={{ height: 2000 }} />
    </div>
  );
}

function fire(target, type, x, y) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  e.touches = type === 'touchend' ? [] : [{ clientX: x, clientY: y }];
  e.changedTouches = [{ clientX: x, clientY: y }];
  target.dispatchEvent(e);
}

beforeEach(() => {
  window.matchMedia = vi.fn((q) => ({ matches: q === '(display-mode: fullscreen)', media: q, addEventListener: () => {}, removeEventListener: () => {} }));
});

describe('POS pull to refresh', () => {
  it('refetches when the inner container is pulled from its top', async () => {
    const onRefresh = vi.fn().mockResolvedValue(undefined);
    const { getByTestId } = render(<Harness onRefresh={onRefresh} />);
    const el = getByTestId('scroller');
    act(() => { fire(el, 'touchstart', 0, 0); fire(el, 'touchmove', 0, 300); fire(el, 'touchend', 0, 300); });
    await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
  });

  it('does not fire when that container is scrolled down', () => {
    const onRefresh = vi.fn();
    const { getByTestId } = render(<Harness onRefresh={onRefresh} />);
    const el = getByTestId('scroller');
    Object.defineProperty(el, 'scrollTop', { value: 400, writable: true, configurable: true });
    act(() => { fire(el, 'touchstart', 0, 0); fire(el, 'touchmove', 0, 300); fire(el, 'touchend', 0, 300); });
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('does not fire on a horizontal swipe across the category rail', () => {
    const onRefresh = vi.fn();
    const { getByTestId } = render(<Harness onRefresh={onRefresh} />);
    const el = getByTestId('scroller');
    act(() => { fire(el, 'touchstart', 0, 0); fire(el, 'touchmove', 250, 40); fire(el, 'touchend', 250, 40); });
    expect(onRefresh).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/spotMapPullToRefresh.test.jsx`
Expected: FAIL — `onRefresh` called 0 times (the hook does not yet accept `scrollRef`, or the wiring is absent).

- [ ] **Step 3: Wire SpotMapPage**

Add imports:

```jsx
import usePullToRefresh from '../../../hooks/usePullToRefresh.js';
import PullIndicator from '../../../components/ui/PullIndicator.jsx';
```

`useSpotMapData` already returns `refresh` (see its return at line 304: `{ tables, menu, favorites, offers, loading, refresh, refreshTables }`). Add near the other hooks:

```jsx
  const spotScrollRef = useRef(null);
  const pull = usePullToRefresh(refresh, { scrollRef: spotScrollRef });
```

Attach the ref and `overscroll-contain` to the existing grid container (line ~729) and render the indicator inside it:

```jsx
      <div ref={spotScrollRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-transparent md:bg-slate-50 rounded-none md:rounded-xl px-1.5 pt-2 pb-24 md:p-3 md:pb-3 max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden">
        <PullIndicator state={pull.state} distance={pull.distance} />
```

- [ ] **Step 4: Wire QsrPosPage**

Same two imports (path `../../hooks/...` and `../../components/ui/...`), then:

```jsx
  const posScrollRef = useRef(null);
  const refreshPos = useCallback(() => Promise.all([fetchTables(), fetchIncoming()]), [fetchTables, fetchIncoming]);
  const pull = usePullToRefresh(refreshPos, { scrollRef: posScrollRef });
```

Attach `ref={posScrollRef}` and `overscroll-contain` to the item-grid container (line ~978) and render `<PullIndicator state={pull.state} distance={pull.distance} />` as its first child.

- [ ] **Step 5: Run tests**

Run: `cd client && npx vitest run src/pages/owner/spotmap src/pages/owner/__tests__`
Expected: the three new tests PASS. `src/pages/owner/spotmap` has 48 pre-existing failures on this branch — compare against a run from before this task and confirm the count is unchanged.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/spotmap client/src/pages/owner/QsrPosPage.jsx
git commit -m "feat(pwa): pull to refresh on the POS screens"
```

---

### Task 6: Customer PWA

**Files:**
- Modify: `customer-pwa/src/utils/device.js` (widen the existing `isStandalone`)
- Create: `customer-pwa/src/hooks/usePullToRefresh.js` (copy of Task 2, import path adjusted)
- Create: `customer-pwa/src/components/PullIndicator.jsx` (copy of Task 3, without the `text-primary-600` class if that token is absent — use `text-orange-600`)
- Modify: the order-status screen and the menu screen
- Test: `customer-pwa/src/hooks/__tests__/usePullToRefresh.test.jsx` (copy of Task 2's test)

**Interfaces:**
- Consumes: nothing from earlier tasks at runtime — these are copies, per the repo's duplication pattern.
- Produces: nothing for later tasks.

- [ ] **Step 1: Add the display-mode helpers to the existing device.js**

Replace the current `isStandalone` with:

```js
const DISPLAY_QUERIES = [
  '(display-mode: standalone)',
  '(display-mode: fullscreen)',
  '(display-mode: minimal-ui)',
];

export function isStandalone() {
  if (typeof window === 'undefined') return false;
  if (window.navigator?.standalone === true) return true;
  if (typeof window.matchMedia !== 'function') return false;
  return DISPLAY_QUERIES.some((q) => window.matchMedia(q).matches);
}

/** @returns {() => void} unsubscribe */
export function onDisplayModeChange(cb) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const mqls = DISPLAY_QUERIES.map((q) => window.matchMedia(q));
  const handler = () => cb(isStandalone());
  mqls.forEach((m) => m.addEventListener?.('change', handler));
  return () => mqls.forEach((m) => m.removeEventListener?.('change', handler));
}
```

`InstallPrompt.jsx` already calls `isStandalone()` and keeps working — the function only gets more permissive, and an app in fullscreen genuinely is installed.

- [ ] **Step 2: Copy the hook**

Copy `client/src/hooks/usePullToRefresh.js` to `customer-pwa/src/hooks/usePullToRefresh.js` and change only the import line to:

```js
import { isStandalone as isInstalledDisplay, onDisplayModeChange } from '../utils/device.js';
```

- [ ] **Step 3: Copy the indicator**

Copy `client/src/components/ui/PullIndicator.jsx` to `customer-pwa/src/components/PullIndicator.jsx`, adjust the hook import to `../hooks/usePullToRefresh.js`, and replace `text-primary-600` with `text-orange-600` if `primary` is not defined in this app's Tailwind config. Check with:

```bash
grep -n "primary" customer-pwa/tailwind.config.js
```

- [ ] **Step 4: Copy the hook test and run it**

Copy `client/src/hooks/__tests__/usePullToRefresh.test.jsx` to `customer-pwa/src/hooks/__tests__/usePullToRefresh.test.jsx` unchanged. This app already has vitest ^1.6.1 and a `test: vitest run` script — nothing to configure.

Run: `cd customer-pwa && npx vitest run src/hooks/__tests__/usePullToRefresh.test.jsx`
Expected: PASS (8 tests)

- [ ] **Step 5: Wire it once, in the session layout**

The screens themselves do not fetch. `customer-pwa/src/layouts/CustomerSessionLayout.jsx` is the provider for `CustomerSessionContext` and owns the loaders — including `refreshCustomerBill`, a `useCallback` at line 282. Wiring there covers the order-status and menu tabs together, instead of twice.

Add to that file:

```jsx
import usePullToRefresh from '../hooks/usePullToRefresh.js';
import PullIndicator from '../components/PullIndicator.jsx';
```

then beside the other hooks:

```jsx
  const pull = usePullToRefresh(refreshCustomerBill);
```

and render `<PullIndicator state={pull.state} distance={pull.distance} />` as the first child inside `<CustomerSessionContext.Provider>` (line ~2540). The page scrolls here, so pass no `scrollRef`.

This file is ~2,890 lines. Do not restructure it — add the three lines and leave the rest alone.

- [ ] **Step 6: Commit**

```bash
git add customer-pwa/src
git commit -m "feat(pwa): pull to refresh in the customer app"
```

---

### Task 7: Fleet PWA

**Files:**
- Create: `fleet-pwa/src/utils/displayMode.js` (exact copy of Task 1)
- Create: `fleet-pwa/src/hooks/usePullToRefresh.js` (exact copy of Task 2)
- Create: `fleet-pwa/src/components/PullIndicator.jsx` (copy of Task 3, import path `../hooks/usePullToRefresh.js`)
- Modify: the rider's deliveries list screen
- Test: `fleet-pwa/src/hooks/__tests__/usePullToRefresh.test.jsx` (copy of Task 2's test)

**Interfaces:**
- Consumes: nothing at runtime — copies.
- Produces: nothing.

- [ ] **Step 1: Copy the three files verbatim**

`displayMode.js`, `usePullToRefresh.js` and `PullIndicator.jsx` copy unchanged from `client/src` (adjusting only `PullIndicator`'s hook import to `../hooks/usePullToRefresh.js`). The indicator uses stock `text-orange-600`, so no Tailwind token needs to exist in this app.

- [ ] **Step 2: Copy the hook test and run it**

Copy `client/src/hooks/__tests__/usePullToRefresh.test.jsx` unchanged. This app already has vitest ^1.6.1 and a `test: vitest run` script.

Run: `cd fleet-pwa && npx vitest run src/hooks/__tests__/usePullToRefresh.test.jsx`
Expected: PASS (8 tests)

- [ ] **Step 3: Extract the deliveries loader**

`fleet-pwa/src/pages/DeliveriesPage.jsx` loads inside a bare `useEffect` (line 22) with no named callback, so there is nothing for the hook to call yet. Pull the body out into a `useCallback` and have the effect invoke it — behaviour identical, now reusable:

```jsx
  const loadDeliveries = useCallback(async () => {
    // ...exactly the body that is currently inside the useEffect at line 22...
  }, [/* the same dependencies the effect already lists */]);

  useEffect(() => { loadDeliveries(); }, [loadDeliveries]);
```

Add `useCallback` to the React import on line 1.

- [ ] **Step 4: Wire the deliveries list**

```jsx
  const pull = usePullToRefresh(loadDeliveries);
```

Render `<PullIndicator state={pull.state} distance={pull.distance} />` as the first child of the page's outermost element. Page-scrolling, so no `scrollRef`.

- [ ] **Step 5: Verify the extraction changed nothing**

Run: `cd fleet-pwa && npx vitest run`
Expected: PASS, with no new failures versus before the task.

- [ ] **Step 6: Commit**

```bash
git add fleet-pwa/src
git commit -m "feat(pwa): pull to refresh in the rider app"
```

---

## Manual verification

Automated tests cannot prove the gesture feels right. On a phone, with the app added to the home screen:

1. Dashboard → KDS: pull down at the top; the arrow follows, flips past ~64px, spins, board refetches.
2. Fast POS: swipe the category rail sideways — the indicator must not appear. Scroll the item grid down, then pull — nothing. Scroll to top, pull — refetch.
3. Turn airplane mode on and pull: the indicator spins for the 400ms floor and settles without an error dialog.
4. Open the dashboard in a normal mobile browser tab: our indicator must never appear; the browser's own gesture still works.
