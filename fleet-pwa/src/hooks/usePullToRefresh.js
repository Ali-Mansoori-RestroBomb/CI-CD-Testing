// fleet-pwa/src/hooks/usePullToRefresh.js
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

    // Listeners always bind to the document, never to scrollRef.current directly.
    // scrollRef is a plain ref: mutating .current does not re-run this effect (deps
    // can't see it change), so caching the resolved element as the listener target
    // goes stale the moment a screen mounts its scroll container after this effect's
    // first run (e.g. behind a loading state) — the listener stays bound to whatever
    // was current at mount (often `document` via this same fallback, sometimes a
    // since-replaced node) while the scrollTop gate below moves on. Binding to
    // `document` unconditionally removes that split: touch events bubble to the
    // document regardless of which element they started on, so there is exactly one
    // resolution path left. `scroller()` still re-reads scrollRef.current on every
    // call, so the scrollTop gate always reflects whichever element is current now.
    const target = document;
    const scroller = () => scrollRef?.current || document.scrollingElement || document.documentElement;

    // Anything between the touch target and the scroll root that is itself scrolled
    // away from its top. Page-scroll mode binds document-wide with no containment, so
    // a `fixed inset-0` overlay with its own `overflow-y-auto` panel (OrderDetailDrawer,
    // the three KDS queue columns in CafeView, the customer PWA's ItemDetailSheet) sits
    // inside the same listener path while leaving document.scrollingElement.scrollTop at
    // 0. Dragging DOWN in one of those means "scroll this panel back up" — without this
    // walk the gesture committed at 8px, preventDefault()'d the panel's own scroll and
    // refetched on release. The gate is "scrolled away from the top", not "scrollable":
    // a panel already at its top has nowhere to go, so the pull belongs to us.
    const startedInsideScrolledPanel = (node) => {
      const root = scroller();
      let el = node && node.nodeType === 1 ? node : node?.parentElement || null;
      while (el && el !== root && el !== document.body && el !== document.documentElement) {
        if ((el.scrollTop || 0) > 0) return true;
        el = el.parentElement;
      }
      return false;
    };

    const settle = () => {
      gesture.current.active = false;
      if (!alive.current) return;
      setDistance(0);
      phase.current = 'idle';
      setState('idle');
    };

    const onStart = (e) => {
      if (phase.current === 'refreshing') return;
      // Listeners are document-wide (see above), so a scrollRef consumer needs its own
      // containment check to stay scoped to its container — otherwise any drag
      // anywhere on the page (a sibling cart sidebar, a filter chip row, ...) arms the
      // gesture as long as the ref'd container happens to be scrolled to top. Page-scroll
      // mode (no scrollRef at ALL) has no container to scope to, so it is intentionally
      // exempt — but a *supplied* scrollRef whose .current is still null (the container
      // hasn't mounted yet: behind a loading gate, or a sibling branch — OrderScreen,
      // FlashHome — that never renders it at all) must NOT fall through to page-scroll
      // behaviour. Opting into scrollRef mode is a declaration that only that container
      // matters, and a screen that locks body scroll for its lifetime (SpotMapPage sets
      // document.body.style.overflow = 'hidden' unconditionally) keeps
      // document.scrollingElement.scrollTop pinned at 0 the whole time it's mounted, so
      // the scrollTop gate below can never block a stray gesture on its own — containment
      // must be checked, and a null container contains nothing. Hence: mandatory
      // containment whenever scrollRef was supplied, resolved or not.
      if (scrollRef && !scrollRef.current?.contains(e.target)) return;
      if ((scroller()?.scrollTop || 0) > 0) return;
      if (startedInsideScrolledPanel(e.target)) return;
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
      // The cap is the losing half of the race on every normal pull; clear it so a
      // shift's worth of gestures doesn't leave a live 10s timer behind for each one.
      let capTimer;
      try {
        await Promise.race([
          Promise.resolve().then(() => refreshRef.current?.()),
          new Promise((resolve) => { capTimer = setTimeout(resolve, REFRESH_TIMEOUT_MS); }),
        ]);
      } catch {
        // Every one of these screens renders its own error state. The gesture must
        // not invent a second, competing one.
      } finally {
        clearTimeout(capTimer);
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
