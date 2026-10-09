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
 * Controls outside a card (the Ready strip) are left to native focus handling.
 */
export default function useBoardFocus(containerRef, cardIds) {
  const keyRef = useRef(null);      // last focused data-kds-nav
  const cardRef = useRef(null);     // its card id
  const orderRef = useRef(cardIds); // card order at the time of focus
  useEffect(() => { orderRef.current = cardIds; });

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
      const cardEl = nav.closest('[data-kds-card]');
      if (!cardEl) return; // e.g. the Ready strip: arrows do nothing there
      const inCard = navIn(cardEl); const i = inCard.indexOf(nav);
      e.preventDefault();
      if (dir === 'down' && i < inCard.length - 1) { inCard[i + 1].focus(); return; }
      if (dir === 'up' && i > 0) { inCard[i - 1].focus(); return; }
      const cards = [...root.querySelectorAll('[data-kds-card]')];
      const rects = cards.map((el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
      const j = nextCardIndex(rects, cards.indexOf(cardEl), dir);
      if (j == null) return;
      const target = navIn(cards[j]); if (!target.length) return;
      (dir === 'up' ? target[target.length - 1] : target[0]).focus();
      target[0].scrollIntoView?.({ block: 'nearest' });
    };
    root.addEventListener('focusin', onFocus);
    root.addEventListener('keydown', onKey);
    return () => { root.removeEventListener('focusin', onFocus); root.removeEventListener('keydown', onKey); };
  }, [containerRef]);

  // After every render: if focus fell to <body>, put it back by identity, else on
  // the nearest surviving card (by the order cards had when focus was taken).
  useLayoutEffect(() => {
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
