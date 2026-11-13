import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Alert from '../../../components/ui/Alert.jsx';
import { buildBoard } from './boardModel.js';
import { computeBoardPages, newOnPages, edgeTarget } from './boardPages.js';
import { measureRowText } from './measureRowText.js';
import useUnifiedKds from './useUnifiedKds.js';
import TicketCard from './TicketCard.jsx';
import ReadyStrip from './ReadyStrip.jsx';
import BatchStrip from './BatchStrip.jsx';
import PressButton from './PressButton.jsx';
import useBoardFocus from './useBoardFocus.js';
import useBoardViewport from './useBoardViewport.js';
import { boardTracker } from './kdsHealth.js';

export const CLOCK_MS = 15000;

const TOP_BTN = 'h-12 min-h-[48px] shrink-0 rounded-lg px-3 text-sm font-bold focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-400';
const PAGE_BTN = `${TOP_BTN} bg-gray-900 text-white aria-disabled:bg-gray-300 aria-disabled:text-gray-500`;
const PAGE_BTN_LIVE = 'active:bg-gray-600'; // not at the first / last page, where the button does nothing
const navIn = (el) => [...el.querySelectorAll('[data-kds-nav]:not([disabled])')];
const byAttr = (root, attr, v) => [...root.querySelectorAll(`[${attr}]`)].find((el) => el.getAttribute(attr) === v);

/**
 * What boardPages needs to size a card: each row's note length, a course
 * countdown, and the card's error line while one shows (without it the error
 * would push the last row out of the slot with no "+N more").
 */
const COUNTDOWN_PX = 44; // CourseCountdown: mt-2 + py-2 + one text-sm line
const ERROR_PX = 28;     // TicketCard error: mt-1 + py-1 + one text-xs line
const pageCard = (card, hasError) => ({
  id: String(card.order._id),
  rows: card.rows.map((r) => ({
    text: `${r.quantity}× ${r.name}${r.variantLabel ? ` ${r.variantLabel}` : ''}`,
    noteChars: r.instructions ? r.instructions.length : 0,
  })),
  extraPx: (card.waitingCourse ? COUNTDOWN_PX : 0) + (hasError ? ERROR_PX : 0),
});

/**
 * The unified kitchen board. It fits one screen and never scrolls (a scroll on a
 * TV turns an air-mouse tap into a drag): a top row (Ready strip, station tabs,
 * new-orders badge, pager), the Make-together strip when batching is on, and a
 * fixed grid of equal slots filling the rest. boardPages.js decides the grid and
 * which cards go on which page; only the current page is rendered.
 *
 * Pages are oldest first. The page on screen only ever changes because someone
 * asked (Prev / Next / a badge / D-pad off the edge / a station tab) — never
 * because an order arrived. If orders leave and the page no longer exists, the
 * board goes to the last page.
 *
 * `boardSize` overrides the measured grid size (tests: jsdom has no layout).
 */
export default function UnifiedBoard({
  orders, restaurantId, settings, railMode = false, autoFireBufferMinutes = 3,
  fetchOrders, updateStatus, readOnly = false, onReadOnlyTap, loading, error, isScreen = false,
  boardSize,
}) {
  const [station, setStation] = useState('All');
  // The board's own clock: re-runs buildBoard every CLOCK_MS so a ready order
  // leaves the strip readyClearMinutes after readyAt without waiting for a
  // fetch (sockets only fire on change — a quiet kitchen never refetches).
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => clearInterval(id);
  }, []);
  // `orders` is handed to the hook so it can prune stale errors/undo offers for ids
  // that have left the board (fix round 1 item 6) and lay a tap's reply over the
  // list — it never drives a fetch itself.
  const kds = useUnifiedKds({ restaurantId, fetchOrders, station, orders });
  const board = useMemo(
    () => buildBoard(kds.boardOrders, { settings, station, railMode, autoFireBufferMinutes, now }),
    [kds.boardOrders, settings, station, railMode, autoFireBufferMinutes, now],
  );
  const boardRef = useRef(null);
  const gridRef = useRef(null);
  const measured = useBoardViewport(gridRef);
  const size = boardSize || measured;

  const errors = kds.errors;
  const layout = useMemo(
    () => computeBoardPages({
      width: size.width, height: size.height, measure: measureRowText,
      cards: board.cards.map((c) => pageCard(c, !!errors[c.order._id])),
    }),
    [size.width, size.height, board.cards, errors],
  );
  const lastPage = layout.pages.length - 1;
  const [page, setPage] = useState(0);
  const current = Math.min(page, lastPage);
  // The page we were on is gone (its orders finished): stay on the last one, and
  // remember that, so a new order making the old page number exist again does
  // not jump the board forward.
  useEffect(() => { if (page > lastPage) setPage(lastPage); }, [page, lastPage]);
  const onPage = layout.pages[current];
  const cardById = useMemo(() => new Map(board.cards.map((c) => [String(c.order._id), c])), [board.cards]);

  // "+N new": ids the board has shown on screen (plus everything that was there
  // the first time it really showed the kitchen). An order is new until its page
  // is viewed. Primed only on the first successful, measured render — a failed
  // first fetch (empty board + error) or the one-page fallback before layout
  // would otherwise mark the whole kitchen as "seen" or as "new".
  const [seen, setSeen] = useState(null);
  useEffect(() => {
    if (loading || (!seen && (error || !layout.measured))) return;
    setSeen((prev) => {
      if (!prev) return new Set(layout.pages.flat().map((c) => c.id));
      const ids = onPage.map((c) => c.id);
      if (ids.every((id) => prev.has(id))) return prev;
      const next = new Set(prev); ids.forEach((id) => next.add(id));
      return next;
    });
  }, [loading, error, layout, onPage, seen === null]); // eslint-disable-line react-hooks/exhaustive-deps
  const freshPages = seen ? newOnPages(layout.pages, seen, current) : [];
  // ONE badge, whatever the number of pages: the total, naming the earliest page.
  const fresh = freshPages.length
    ? { page: freshPages[0].page, count: freshPages.reduce((n, f) => n + f.count, 0) }
    : null;

  // D-pad off the page edge: flip, then focus the matching card on the new page.
  const focusAfterFlip = useRef(null);
  const onEdge = useCallback((dir, cardId) => {
    const to = dir === 'right' ? current + 1 : current - 1;
    if (to < 0 || to > lastPage) return false;
    const from = onPage.find((c) => c.id === cardId);
    focusAfterFlip.current = edgeTarget(layout.pages[to], dir, from ? from.row : 0);
    setPage(to);
    return true;
  }, [current, lastPage, onPage, layout.pages]);
  // "+N more" overlay: the whole ticket over the board.
  const [moreId, setMoreId] = useState(null);
  const moreCard = moreId ? cardById.get(moreId) : null;
  useEffect(() => { if (moreId && !moreCard) setMoreId(null); }, [moreId, moreCard]);

  useBoardFocus(boardRef, board.cards.map((c) => String(c.order._id)), { isScreen, onEdge, suspended: !!moreCard });
  // Declared after useBoardFocus on purpose: its focus restoration runs first,
  // then this puts focus where the page flip meant it to go.
  useLayoutEffect(() => {
    const id = focusAfterFlip.current; const root = boardRef.current;
    if (!id || !root) return;
    focusAfterFlip.current = null;
    const el = byAttr(root, 'data-kds-card', id);
    const target = el && navIn(el)[0];
    if (target) target.focus({ preventScroll: true });
  });

  const guard = (fn) => (...args) => (readOnly ? onReadOnlyTap?.() : fn(...args));
  const goTo = (p) => setPage(Math.max(0, Math.min(lastPage, p)));
  const cardProps = (card) => ({
    card,
    colors: settings?.ticketColors,
    unpaidRing: settings?.unpaidRing === true,
    tracker: boardTracker,
    isScreen,
    pending: kds.pending[card.order._id],
    error: kds.errors[card.order._id],
    undoable: !!kds.undo[card.order._id],
    onTapRow: guard((index) => kds.done(card.order, [index])),
    onAllDone: guard(() => kds.done(card.order, 'all')),
    onUndo: guard(() => kds.undoTap(card.order._id)),
  });

  const total = board.cards.length;
  return (
    <>
      <div className="flex h-full min-h-0 w-full flex-col" ref={boardRef}>
        {error && <Alert variant="error" className="mb-2 shrink-0">{error}</Alert>}
        {/* The top row: one line, fixed height (md and up — a TV is 960 wide), every
            control a real button the D-pad top bar reaches (they sit outside every
            card). On a phone it wraps rather than pushing the pager off-screen. */}
        <div data-testid="kds-top-row" className="mb-2 flex w-full shrink-0 flex-wrap items-center gap-2 md:h-12 md:flex-nowrap">
          {/* Fix round 1 item 2: Served runs through the board hook's own
              `serve`, which carries per-order pending + error. */}
          <ReadyStrip orders={board.ready} serveStep={settings?.serveStep === true}
            readyClearMinutes={settings?.readyClearMinutes}
            onServed={guard((o) => kds.serve(o))}
            undoable={(id) => !!kds.undo[id]}
            onUndo={guard((id) => kds.undoTap(id))}
            error={(id) => kds.errors[id]}
            servePending={(id) => !!kds.pending[id]}
            tracker={boardTracker} isScreen={isScreen} />
          {board.stations.length > 0 && (
            <div className="flex min-w-0 shrink items-center gap-2 overflow-x-auto" role="tablist">
              {['All', ...board.stations].map((s) => (
                <button key={s} type="button" role="tab" data-kds-nav={`tab:${s}`} aria-selected={station === s}
                  onClick={() => { setStation(s); setPage(0); }}
                  className={`${TOP_BTN} ${station === s ? 'bg-gray-900 text-white active:bg-gray-600' : 'bg-gray-100 text-gray-800 active:bg-gray-300'}`}>
                  {s}
                </button>
              ))}
            </div>
          )}
          {fresh && (
            <PressButton tracker={boardTracker} isScreen={isScreen} id="page:new"
              onTap={() => goTo(fresh.page)}
              className={`${TOP_BTN} bg-amber-500 text-gray-900 active:bg-amber-600`}>
              +{fresh.count} new · page {fresh.page + 1}
            </PressButton>
          )}
          <div data-testid="kds-pager" className="flex shrink-0 items-center gap-2">
            <PressButton tracker={boardTracker} isScreen={isScreen} id="page:prev"
              ignore={current === 0} aria-disabled={current === 0 ? 'true' : undefined}
              onTap={() => goTo(current - 1)}
              className={`${PAGE_BTN} ${current === 0 ? '' : PAGE_BTN_LIVE}`}>
              ◀ Prev
            </PressButton>
            <span className="whitespace-nowrap text-sm font-bold text-gray-900">
              Page {current + 1} of {layout.pages.length}<span className="hidden sm:inline"> · {total} {total === 1 ? 'order' : 'orders'}</span>
            </span>
            <PressButton tracker={boardTracker} isScreen={isScreen} id="page:next"
              ignore={current === lastPage} aria-disabled={current === lastPage ? 'true' : undefined}
              onTap={() => goTo(current + 1)}
              className={`${PAGE_BTN} ${current === lastPage ? '' : PAGE_BTN_LIVE}`}>
              Next ▶
            </PressButton>
          </div>
        </div>
        {/* Rendered whenever batching is on, a fixed-height single row, so the
            grid never shifts as batches come and go. */}
        {settings?.batchSameItems === true && (
          <div className="shrink-0">
            <BatchStrip rows={board.batch} onMake={guard((entries, key) => kds.doneMany(entries, key))}
              pending={(key) => !!kds.batchPending[key]}
              tracker={boardTracker} isScreen={isScreen} />
          </div>
        )}
        <div ref={gridRef} data-testid="kds-grid-region" className="relative min-h-0 flex-1">
          {!loading && total === 0 && (
            <p className="py-16 text-center text-lg text-gray-400">Nothing to make</p>
          )}
          <div className="absolute inset-0 grid gap-2"
            style={{
              gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))`,
              ...(layout.measured
                ? { gridTemplateRows: `repeat(${layout.rows}, minmax(0, 1fr))` }
                : { gridAutoRows: 'minmax(0, 1fr)' }),
            }}>
            {onPage.map((p) => {
              const card = cardById.get(p.id);
              if (!card) return null;
              return (
                <div key={p.id} className="min-h-0 min-w-0 overflow-hidden"
                  style={{ gridColumn: `${p.col + 1}`, gridRow: `${p.row + 1}` }}>
                  <TicketCard {...cardProps(card)} fill visibleRows={p.visibleRows} moreCount={p.moreCount}
                    onMore={() => setMoreId(p.id)} />
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {moreCard && (
        // The overlay's TicketCard repeats the data-kds-nav ids of the cut card
        // behind it. Harmless: the press tracker keys a tap by id, but a pointer
        // can only press the overlay (it covers the board), and the board's D-pad
        // and focus restoration query only inside the board root (boardRef) —
        // the overlay renders outside it and walks its own controls.
        <FullTicket onClose={() => setMoreId(null)} boardRef={boardRef} id={moreId} isScreen={isScreen}>
          <TicketCard {...cardProps(moreCard)} full />
        </FullTicket>
      )}
    </>
  );
}

const CLOSE_KEYS = new Set(['Escape', 'GoBack', 'BrowserBack']);
const MOVE = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

/**
 * The whole of a ticket too long for its slot, over the board. Rows tap exactly
 * as on the board (same handlers, same press tracker).
 *
 * Focus never leaves it while it is open. On a TV the D-pad is the only way out
 * (the 1.1 app takes BACK for its host panel), and ticking a row makes that row
 * natively `disabled`, which drops focus to <body>: then the keys would land on
 * the board hidden behind. So it (1) puts focus back inside after every render
 * and on any focus loss — on the same control by data-kds-nav, else the control
 * now at the same position, else Close; (2) handles Escape / BACK and arrows at
 * the document (capture) while open, wherever focus is; and the board suspends
 * its own focus restoration meanwhile (useBoardFocus `suspended`). Closing puts
 * focus back on the card's "+N more" row, else the card's first control.
 */
function FullTicket({ children, onClose, boardRef, id, isScreen }) {
  const ref = useRef(null);
  const lastKey = useRef(null);
  const lastIdx = useRef(0);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const reclaim = useCallback(() => {
    const box = ref.current; if (!box) return;
    const active = document.activeElement;
    // A control that just went `disabled` still holds focus for a moment, then
    // Chrome drops it to <body> WITHOUT a blur/focusout event — so treat it as
    // lost now, while this render's layout effect can still act.
    if (box.contains(active) && !active.disabled) return;
    const list = navIn(box);
    const same = lastKey.current && list.find((el) => el.getAttribute('data-kds-nav') === lastKey.current);
    const target = same || list[Math.min(lastIdx.current, list.length - 1)] || byAttr(box, 'data-kds-nav', 'more:close');
    target?.focus({ preventScroll: true });
  }, []);

  // Open: first control. Close: back to the card on the board.
  useLayoutEffect(() => {
    const first = ref.current && navIn(ref.current)[0];
    first?.focus({ preventScroll: true });
    const root = boardRef.current;
    return () => {
      if (!root) return;
      const card = byAttr(root, 'data-kds-card', id);
      const back = byAttr(root, 'data-kds-nav', `${id}:more`) || (card && navIn(card)[0]) || navIn(root)[0];
      back?.focus({ preventScroll: true });
    };
  }, [boardRef, id]);
  // After every render (a ticked row just went disabled under focus).
  useLayoutEffect(() => { reclaim(); });

  useEffect(() => {
    const box = ref.current; if (!box) return undefined;
    const onFocusIn = (e) => {
      const nav = e.target.closest?.('[data-kds-nav]');
      if (!nav || !box.contains(nav)) return;
      lastKey.current = nav.getAttribute('data-kds-nav');
      lastIdx.current = Math.max(0, navIn(box).indexOf(nav));
    };
    // A browser can drop focus after React's commit (a control disabled under
    // focus): look again once the event loop turns.
    let timer = null;
    const onFocusOut = () => { clearTimeout(timer); timer = setTimeout(reclaim, 0); };
    const onKey = (e) => {
      if (CLOSE_KEYS.has(e.key)) { e.preventDefault(); e.stopPropagation(); closeRef.current(); return; }
      const step = MOVE[e.key]; if (!step) return;
      e.preventDefault(); e.stopPropagation();
      if (!box.contains(document.activeElement)) { reclaim(); return; }
      const list = navIn(box);
      const to = list[list.indexOf(document.activeElement) + step];
      if (to) { to.focus(); to.scrollIntoView?.({ block: 'nearest' }); }
    };
    box.addEventListener('focusin', onFocusIn);
    box.addEventListener('focusout', onFocusOut);
    document.addEventListener('keydown', onKey, true);
    return () => {
      clearTimeout(timer);
      box.removeEventListener('focusin', onFocusIn);
      box.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [reclaim]);

  return (
    <div role="dialog" aria-modal="true" aria-label="Full ticket"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-[3vw] py-[3vh]">
      <div ref={ref} className="flex max-h-full w-full max-w-xl flex-col gap-2 overflow-y-auto">
        {children}
        <PressButton tracker={boardTracker} isScreen={isScreen} id="more:close" onTap={onClose}
          className="min-h-[56px] w-full shrink-0 rounded-lg bg-white text-center text-lg font-bold text-gray-900 active:bg-gray-200 focus:outline-none focus-visible:ring-[6px] focus-visible:ring-primary-400">
          Close
        </PressButton>
      </div>
    </div>
  );
}
