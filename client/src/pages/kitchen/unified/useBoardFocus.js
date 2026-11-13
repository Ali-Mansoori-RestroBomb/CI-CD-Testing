import { useEffect, useLayoutEffect, useRef } from 'react';
import { nextCardIndex } from './boardFocus.js';

const DIRS = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
const navIn = (el) => [...el.querySelectorAll('[data-kds-nav]:not([disabled])')];

/**
 * D-pad on the unified board. Up/down walk the controls inside a card; left/right
 * (and up/down past a card's edge) jump cards by screen position. The highlight
 * is anchored to an IDENTITY (data-kds-nav), so a refetch, a new order, or the
 * focused order leaving never drops focus to <body> — which on a TV makes the
 * remote look dead. Pointer hover never moves it.
 * Controls outside cards (the Ready strip and the station tabs, `tab:<name>`) form a top bar:
 * left/right walk it, down enters the first card, up from a card's top row (no card above) jumps to the nearest control by horizontal centre.
 * preventDefault only when focus actually moves.
 * `suspended` turns restoration off while an overlay holds focus.
 * Left/Right with no card that way calls `onEdge(dir, cardId)`; the board flips
 * the page (and focuses the new page itself) and returns true, or returns false
 * when there is no page that way.
 *
 * Restoring focus is for a paired screen only (`isScreen`). In a desktop or
 * tablet browser a clicked row keeps focus, and putting focus back after it falls
 * to <body> would leave a row armed, so a later Space or Enter (typed for
 * something else) marks it done. Arrow keys work either way.
 */
export default function useBoardFocus(containerRef, cardIds, { isScreen = false, onEdge, suspended = false } = {}) {
  const keyRef = useRef(null);      // last focused data-kds-nav
  const cardRef = useRef(null);     // its card id
  const orderRef = useRef(cardIds); // card order at the time of focus
  const edgeRef = useRef(onEdge);
  useEffect(() => { orderRef.current = cardIds; edgeRef.current = onEdge; });

  useEffect(() => {
    const root = containerRef.current; if (!root) return undefined;
    const onFocus = (e) => {
      const nav = e.target.closest?.('[data-kds-nav]'); if (!nav) return;
      keyRef.current = nav.getAttribute('data-kds-nav');
      cardRef.current = nav.closest('[data-kds-card]')?.getAttribute('data-kds-card') ?? null;
    };
    const onKey = (e) => {
      const dir = DIRS[e.key]; if (!dir) return;
      const nav = e.target.closest?.('[data-kds-nav]'); if (!nav) return;
      // preventDefault only when focus really moves, so a dead-end arrow is
      // left to the browser (scrolling) rather than swallowed.
      const go = (el) => {
        if (!el || el === nav) return;
        e.preventDefault();
        el.focus();
        el.scrollIntoView?.({ block: 'nearest' });
      };
      const cards = [...root.querySelectorAll('[data-kds-card]')];
      const topBar = [...root.querySelectorAll('[data-kds-nav]:not([disabled])')].filter((el) => !el.closest('[data-kds-card]'));
      const cardEl = nav.closest('[data-kds-card]');
      if (!cardEl) {
        // Top bar: station tabs + Ready strip, one row of controls.
        const t = topBar.indexOf(nav);
        if (dir === 'left') go(topBar[t - 1]);
        else if (dir === 'right') go(topBar[t + 1]);
        else if (dir === 'down') go(cards.map(navIn).find((l) => l.length)?.[0]);
        return;
      }
      const inCard = navIn(cardEl); const i = inCard.indexOf(nav);
      if (dir === 'down' && i < inCard.length - 1) { go(inCard[i + 1]); return; }
      if (dir === 'up' && i > 0) { go(inCard[i - 1]); return; }
      const rects = cards.map((el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
      const j = nextCardIndex(rects, cards.indexOf(cardEl), dir);
      if (j != null) {
        const target = navIn(cards[j]);
        if (target.length) go(dir === 'up' ? target[target.length - 1] : target[0]);
        return;
      }
      // Off the edge of the page sideways: the board may flip to the next or
      // previous page (it moves focus itself). Only when it did is the key consumed.
      if ((dir === 'left' || dir === 'right') && edgeRef.current?.(dir, cardEl.getAttribute('data-kds-card'))) {
        e.preventDefault();
        return;
      }
      if (dir === 'up' && i === 0 && topBar.length) {
        // Nearest top-bar control by horizontal centre; DOM-first when there is no layout.
        const cx = (el) => { const r = el.getBoundingClientRect(); return r.left + r.width / 2; };
        const mine = cx(cardEl);
        let best = topBar[0]; let bestD = Infinity;
        topBar.forEach((el) => { const d = Math.abs(cx(el) - mine); if (d < bestD) { bestD = d; best = el; } });
        go(best);
      }
    };
    root.addEventListener('focusin', onFocus);
    root.addEventListener('keydown', onKey);
    return () => { root.removeEventListener('focusin', onFocus); root.removeEventListener('keydown', onKey); };
  }, [containerRef]);

  // After every render: if focus fell to <body>, put it back by identity, else on
  // the nearest surviving card (by the order cards had when focus was taken).
  useLayoutEffect(() => {
    // `suspended`: something over the board (the full-ticket overlay) owns focus.
    // Pulling it back onto a card behind the overlay would leave the D-pad driving
    // a board nobody can see, with the overlay's Close unreachable.
    if (!isScreen || suspended) return;
    const root = containerRef.current; if (!root || !keyRef.current) return;
    if (document.activeElement && document.activeElement !== document.body) return; // focus is somewhere on purpose
    // Attribute match by loop, not a selector: ids are Mongo ids today, but
    // CSS.escape is missing in jsdom and a selector built from data is fragile.
    const byAttr = (attr, v) => [...root.querySelectorAll(`[${attr}]`)].find((el) => el.getAttribute(attr) === v);
    const same = byAttr('data-kds-nav', keyRef.current);
    if (same && !same.disabled) { same.focus({ preventScroll: true }); return; }
    const sameCard = cardRef.current && byAttr('data-kds-card', cardRef.current);
    const pick = (el) => navIn(el)[0];
    if (sameCard && pick(sameCard)) { pick(sameCard).focus({ preventScroll: true }); return; }
    const old = orderRef.current; const at = old.indexOf(cardRef.current);
    const cards = [...root.querySelectorAll('[data-kds-card]')];
    const byId = new Map(cards.map((el) => [el.getAttribute('data-kds-card'), el]));
    for (let d = 1; d <= old.length; d += 1) {
      for (const k of [at - d, at + d]) { const el = byId.get(old[k]); if (el && pick(el)) { pick(el).focus({ preventScroll: true }); return; } }
    }
    if (cards[0] && pick(cards[0])) pick(cards[0]).focus({ preventScroll: true });
  });
}
