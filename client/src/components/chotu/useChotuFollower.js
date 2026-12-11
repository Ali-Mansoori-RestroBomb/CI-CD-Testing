/**
 * B6.2 (#213) — how the character behaves on a page it is not the subject of.
 *
 * A follower that is always talking is a follower that gets switched off. So
 * the rules are mostly about staying quiet:
 *
 *   PEEK   once per screen visit, for eight seconds, then back to the orb.
 *          Not on a timer that rotates forever — "alive" is not the goal,
 *          being read once is.
 *   TUCK   to the edge while somebody is scrolling or typing. A character
 *          that sits over the field you are filling is worse than no
 *          character.
 *   NEVER  on POS or the KDS, and never while a cart is open anywhere. A
 *          thing that moves while an order is being taken at a table is the
 *          fastest way to get the whole feature killed, and it only has to
 *          happen once.
 *
 * The dragged position is remembered, because a follower you had to move once
 * is a follower you will have to move every day otherwise.
 *
 * Pure-ish: every input is injected, so the rules can be tested without a DOM
 * or a router.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

/** Eight seconds: long enough to read one line, short enough not to be furniture. */
export const PEEK_MS = 8000;
/** How long after the last scroll/keystroke before it comes back out of the edge. */
export const TUCK_SETTLE_MS = 1200;
export const POS_KEY = 'chotu_follower_pos';

/**
 * Screens where the character is an orb and nothing else.
 *
 * Both are used under time pressure with both hands busy. The strips already
 * refuse these (B8.2); the follower refuses them for the same reason.
 */
export const QUIET_SCREENS = [
  '/pos', '/qsr-pos', '/take-order', '/spot-map', '/kitchen', '/pickup-board',
];

export function isQuietScreen(pathname) {
  if (typeof pathname !== 'string') return false;
  return QUIET_SCREENS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** A text field, a number field, a textarea, anything contenteditable. */
export function isTypingInto(el) {
  if (!el || typeof el !== 'object') return false;
  const tag = String(el.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  return el.isContentEditable === true;
}

/** Read the remembered position; a corrupt or off-screen one is simply ignored. */
export function readPos(storage, viewport) {
  try {
    const raw = storage?.getItem(POS_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (!Number.isFinite(p?.left) || !Number.isFinite(p?.top)) return null;
    // A window that shrank (or a different device) must not strand it off-screen.
    if (viewport && (p.left > viewport.width - 40 || p.top > viewport.height - 40 || p.left < -40 || p.top < -40)) return null;
    return { left: p.left, top: p.top };
  } catch { return null; }
}

export function writePos(storage, pos) {
  try {
    if (!pos) storage?.removeItem(POS_KEY);
    else storage?.setItem(POS_KEY, JSON.stringify({ left: Math.round(pos.left), top: Math.round(pos.top) }));
  } catch { /* a full or blocked store is not worth an error here */ }
}

/**
 * @param {{ enabled: boolean, pathname: string, cartOpen?: boolean,
 *   storage?: Storage, now?: () => number }} input
 * @returns {{ peeking: boolean, tucked: boolean, quiet: boolean,
 *   pos: {left,top}|null, savePos: Function, dismissPeek: Function }}
 */
export function useChotuFollower({
  enabled,
  pathname,
  cartOpen = false,
  storage = typeof localStorage === 'undefined' ? null : localStorage,
  viewport = typeof window === 'undefined' ? null : { width: window.innerWidth, height: window.innerHeight },
} = {}) {
  const quiet = !enabled || isQuietScreen(pathname) || cartOpen;

  const [peeking, setPeeking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pos, setPos] = useState(() => readPos(storage, viewport));
  const peekedAt = useRef(null);

  // One peek per screen VISIT. Re-entering the same screen peeks again; sitting
  // on it does not. A peek suppressed by a cart does not come back when the
  // cart closes — the moment it was for has passed.
  useEffect(() => {
    if (quiet) {
      setPeeking(false);
      // The visit is SPENT, not deferred. Leaving it unspent means the peek
      // fires the instant the cart closes — the character popping out the
      // moment an order is settled is the jump-scare this whole rule exists
      // to prevent.
      peekedAt.current = pathname;
      return undefined;
    }
    if (peekedAt.current === pathname) return undefined;
    peekedAt.current = pathname;
    setPeeking(true);
    const t = setTimeout(() => setPeeking(false), PEEK_MS);
    return () => clearTimeout(t);
  }, [pathname, quiet]);

  // Scrolling or typing tucks it away; it comes back once things settle.
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return undefined;
    let settle = null;
    const mark = () => {
      setBusy(true);
      if (settle) clearTimeout(settle);
      settle = setTimeout(() => setBusy(false), TUCK_SETTLE_MS);
    };
    const onKey = (e) => { if (isTypingInto(e.target)) mark(); };
    const onFocus = (e) => { if (isTypingInto(e.target)) setBusy(true); };
    const onBlur = (e) => { if (isTypingInto(e.target)) mark(); };
    window.addEventListener('scroll', mark, { passive: true });
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('focusin', onFocus);
    window.addEventListener('focusout', onBlur);
    return () => {
      if (settle) clearTimeout(settle);
      window.removeEventListener('scroll', mark);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('focusin', onFocus);
      window.removeEventListener('focusout', onBlur);
    };
  }, [enabled]);

  const savePos = useCallback((next) => {
    setPos(next);
    writePos(storage, next);
  }, [storage]);

  const dismissPeek = useCallback(() => setPeeking(false), []);

  return useMemo(() => ({
    // A peek never survives a tuck: the one place it must not be is over the
    // thing somebody is doing.
    peeking: peeking && !busy && !quiet,
    tucked: busy && !quiet,
    quiet,
    pos,
    savePos,
    dismissPeek,
  }), [peeking, busy, quiet, pos, savePos, dismissPeek]);
}

export default useChotuFollower;
