import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Alert from '../../../components/ui/Alert.jsx';
import { buildBoard } from './boardModel.js';
import { computeBoardPages, newOnPages, edgeTarget } from './boardPages.js';
import useUnifiedKds from './useUnifiedKds.js';
import TicketCard from './TicketCard.jsx';
import ReadyStrip from './ReadyStrip.jsx';
import BatchStrip from './BatchStrip.jsx';
import PressButton from './PressButton.jsx';
import useBoardFocus from './useBoardFocus.js';
import useBoardViewport from './useBoardViewport.js';
import { boardTracker } from './kdsHealth.js';

export const CLOCK_MS = 15000;

const TOP_BTN = 'min-h-[56px] shrink-0 rounded-lg px-4 font-semibold focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-400';
const navIn = (el) => [...el.querySelectorAll('[data-kds-nav]:not([disabled])')];
const byAttr = (root, attr, v) => [...root.querySelectorAll(`[${attr}]`)].find((el) => el.getAttribute(attr) === v);

/** What boardPages needs to size a card: each row's text length, and a course countdown. */
const COUNTDOWN_PX = 44; // CourseCountdown: mt-2 + py-2 + one text-sm line
function pageCard(card) {
  return {
    id: String(card.order._id),
    rows: card.rows.map((r) => ({
      chars: `${r.quantity}× ${r.name}${r.variantLabel ? ` ${r.variantLabel}` : ''}`.length,
      noteChars: r.instructions ? r.instructions.length : 0,
      done: r.done,
    })),
    extraPx: card.waitingCourse ? COUNTDOWN_PX : 0,
  };
}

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
  const board = useMemo(
    () => buildBoard(orders, { settings, station, railMode, autoFireBufferMinutes, now }),
    [orders, settings, station, railMode, autoFireBufferMinutes, now],
  );
  // `orders` is handed to the hook only so it can prune stale errors/undo
  // offers for ids that have left the board (fix round 1 item 6) — it never
  // drives a fetch itself.
  const kds = useUnifiedKds({ restaurantId, fetchOrders, station, orders });
  const boardRef = useRef(null);
  const gridRef = useRef(null);
  const measured = useBoardViewport(gridRef);
  const size = boardSize || measured;

  const layout = useMemo(
    () => computeBoardPages({ width: size.width, height: size.height, cards: board.cards.map(pageCard) }),
    [size.width, size.height, board.cards],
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

  // "+N new on page K": ids the board has shown on screen (plus everything that was
  // there when it first loaded). An order is new until its page is viewed.
  const [seen, setSeen] = useState(null);
  useEffect(() => {
    if (loading) return;
    setSeen((prev) => {
      if (!prev) return new Set(layout.pages.flat().map((c) => c.id));
      const ids = onPage.map((c) => c.id);
      if (ids.every((id) => prev.has(id))) return prev;
      const next = new Set(prev); ids.forEach((id) => next.add(id));
      return next;
    });
  }, [loading, layout, onPage]);
  const fresh = seen ? newOnPages(layout.pages, seen, current) : [];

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
  useBoardFocus(boardRef, board.cards.map((c) => String(c.order._id)), { isScreen, onEdge });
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

  // "+N more" overlay: the whole ticket over the board.
  const [moreId, setMoreId] = useState(null);
  const moreCard = moreId ? cardById.get(moreId) : null;
  useEffect(() => { if (moreId && !moreCard) setMoreId(null); }, [moreId, moreCard]);

  const guard = (fn) => (...args) => (readOnly ? onReadOnlyTap?.() : fn(...args));
  const goTo = (p) => setPage(Math.max(0, Math.min(lastPage, p)));
  const cardProps = (card) => ({
    card,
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
      <div className="flex h-full min-h-0 flex-col p-2" ref={boardRef}>
        {error && <Alert variant="error" className="mb-2 shrink-0">{error}</Alert>}
        {/* The top row: one line, fixed height (md and up — a TV is 960 wide), every
            control a real button the D-pad top bar reaches (they sit outside every
            card). On a phone it wraps rather than pushing the pager off-screen. */}
        <div data-testid="kds-top-row" className="mb-2 flex shrink-0 flex-wrap items-center gap-2 md:h-16 md:flex-nowrap md:items-stretch">
          {/* Fix round 1 item 2: Served runs through the board hook's own
              `serve`, which carries per-order pending + error. */}
          <ReadyStrip orders={board.ready} serveStep={settings?.serveStep === true}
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
                  className={`${TOP_BTN} ${station === s ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-800'}`}>
                  {s}
                </button>
              ))}
            </div>
          )}
          {fresh.map((f) => (
            <PressButton key={f.page} tracker={boardTracker} isScreen={isScreen} id={`page:new:${f.page}`}
              onTap={() => goTo(f.page)}
              className={`${TOP_BTN} self-center bg-amber-500 text-white`}>
              +{f.count} new on page {f.page + 1}
            </PressButton>
          ))}
          <div data-testid="kds-pager" className="flex shrink-0 items-center gap-2">
            <PressButton tracker={boardTracker} isScreen={isScreen} id="page:prev"
              ignore={current === 0} aria-disabled={current === 0 ? 'true' : undefined}
              onTap={() => goTo(current - 1)}
              className={`${TOP_BTN} bg-gray-100 text-gray-800 aria-disabled:opacity-40`}>
              ◀ Prev
            </PressButton>
            <span className="whitespace-nowrap text-base font-semibold text-gray-700">
              Page {current + 1} of {layout.pages.length}<span className="hidden sm:inline"> · {total} {total === 1 ? 'order' : 'orders'}</span>
            </span>
            <PressButton tracker={boardTracker} isScreen={isScreen} id="page:next"
              ignore={current === lastPage} aria-disabled={current === lastPage ? 'true' : undefined}
              onTap={() => goTo(current + 1)}
              className={`${TOP_BTN} bg-gray-100 text-gray-800 aria-disabled:opacity-40`}>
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
                  style={{ gridColumn: `${p.col + 1} / span 1`, gridRow: `${p.row + 1} / span ${p.span}` }}>
                  <TicketCard {...cardProps(card)} fill visibleRows={p.visibleRows} moreCount={p.moreCount}
                    onMore={() => setMoreId(p.id)} />
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {moreCard && (
        <FullTicket onClose={() => setMoreId(null)} boardRef={boardRef} id={moreId} isScreen={isScreen}>
          <TicketCard {...cardProps(moreCard)} />
        </FullTicket>
      )}
    </>
  );
}

const CLOSE_KEYS = new Set(['Escape', 'GoBack', 'BrowserBack']);
const MOVE = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

/**
 * The whole of a ticket too long for its slots, over the board. Rows tap exactly
 * as on the board (same handlers, same press tracker). It sits outside the
 * board's focus root, so it walks its own controls: arrows step through them,
 * Escape (or a BACK key that reaches the page) closes. Closing puts focus back on
 * the card's "+N more" row.
 */
function FullTicket({ children, onClose, boardRef, id, isScreen }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const first = ref.current && navIn(ref.current)[0];
    first?.focus({ preventScroll: true });
    const root = boardRef.current;
    return () => {
      const back = root && byAttr(root, 'data-kds-nav', `${id}:more`);
      back?.focus({ preventScroll: true });
    };
  }, [boardRef, id]);
  const onKeyDown = (e) => {
    if (CLOSE_KEYS.has(e.key)) { e.preventDefault(); onClose(); return; }
    const step = MOVE[e.key]; if (!step || !ref.current) return;
    const list = navIn(ref.current);
    const i = list.indexOf(document.activeElement);
    const to = list[i + step];
    if (i >= 0 && to) { e.preventDefault(); to.focus(); to.scrollIntoView?.({ block: 'nearest' }); }
  };
  return (
    <div role="dialog" aria-modal="true" aria-label="Full ticket" onKeyDown={onKeyDown}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-[5vw] py-[5vh]">
      <div ref={ref} className="flex max-h-full w-full max-w-xl flex-col gap-2 overflow-y-auto">
        {children}
        <PressButton tracker={boardTracker} isScreen={isScreen} id="more:close" onTap={onClose}
          className="min-h-[56px] w-full shrink-0 rounded-lg bg-white text-center text-lg font-bold text-gray-900 focus:outline-none focus-visible:ring-[6px] focus-visible:ring-primary-400">
          Close
        </PressButton>
      </div>
    </div>
  );
}
