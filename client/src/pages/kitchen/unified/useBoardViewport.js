import { useLayoutEffect, useRef, useState } from 'react';

/**
 * The size of the board's grid region, kept current with a ResizeObserver
 * (window resize where there is none). `{ width: 0, height: 0 }` until measured
 * — boardPages treats that as "no layout yet" and puts every card on one page,
 * which is also what jsdom (no layout at all) gets. Tests drive the real paging
 * through UnifiedBoard's `boardSize` prop and the pure module instead.
 */
export default function useBoardViewport(ref) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return undefined;
    const read = () => {
      const width = Math.floor(el.clientWidth || 0);
      const height = Math.floor(el.clientHeight || 0);
      setSize((s) => (s.width === width && s.height === height ? s : { width, height }));
    };
    read();
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(read);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', read);
    return () => window.removeEventListener('resize', read);
  }, [ref]);
  return size;
}

/**
 * Gives the element a definite height: from its own top edge down to the bottom
 * of the window, less every ancestor's bottom padding and border — so the board fills the
 * screen under whatever sits above it (KdsDeviceLayout's overscan padding on a
 * TV, the app shell's header and padding in a browser) and the page itself never
 * scrolls. Re-measured on resize, when anything on the page changes size (a banner
 * or the app shell's top bar appearing above it moves its top), and after every
 * render — so it can never be left unmeasured because the element mounted after
 * the hook first ran. Never below `min` (a very short window then scrolls the
 * page rather than squashing the board to nothing).
 */
export function useFillHeight(ref, { min = 320, enabled = true } = {}) {
  const [height, setHeight] = useState(null);
  const readRef = useRef(null);
  // Cheap (one rect + a few computed styles) and only sets state on a change.
  useLayoutEffect(() => { readRef.current?.(); });
  useLayoutEffect(() => {
    const el = ref.current; if (!enabled || !el || typeof window === 'undefined') return undefined;
    const read = () => {
      if (!el.isConnected) return;
      const top = el.getBoundingClientRect().top + (window.scrollY || 0);
      // Ancestors' bottom padding (KdsDeviceLayout's 3vh, AppLayout's pb-24 / md:pb-8)
      // sits below this element inside the window.
      let padBottom = 0;
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const cs = window.getComputedStyle(p);
        padBottom += (parseFloat(cs.paddingBottom) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
      }
      const base = Math.max(min, Math.floor(window.innerHeight - top - padBottom));
      // Whatever else is on the page (content below the board, a banner the
      // padding sum cannot see) must not turn into a page scroll because of the
      // board. Try the board at `base`; if the document still overflows, shrink
      // it by the overflow and keep only what that actually won back — an
      // overflow the board does not cause (a shell with its own min-height) is
      // left alone instead of being chased to `min`.
      const docEl = document.documentElement;
      const prevStyle = el.style.height;
      el.style.height = `${base}px`;
      let h = base;
      const over = docEl.scrollHeight - window.innerHeight;
      if (over > 0) {
        el.style.height = `${Math.max(min, base - over)}px`;
        const gained = over - (docEl.scrollHeight - window.innerHeight);
        if (gained > 0) h = Math.max(min, base - gained);
      }
      el.style.height = prevStyle;
      setHeight((prev) => (prev === h ? prev : h));
    };
    readRef.current = read;
    read();
    window.addEventListener('resize', read);
    window.addEventListener('orientationchange', read);
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(read) : null;
    ro?.observe(document.body);
    return () => {
      readRef.current = null;
      ro?.disconnect();
      window.removeEventListener('resize', read);
      window.removeEventListener('orientationchange', read);
    };
  }, [ref, min, enabled]);
  return height;
}
