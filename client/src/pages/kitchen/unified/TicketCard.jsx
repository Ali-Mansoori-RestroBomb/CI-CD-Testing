import { elapsed, kdsCounterDisplay } from '../kitchenUtils.js';
import CourseCountdown from './CourseCountdown.jsx';
import PressButton from './PressButton.jsx';
import { isPaid, ticketBand } from './ticketColors.js';

// Width is opted into per use (fix round 1 item 3: `w-full` on the shared class
// beat a later `w-auto` and squeezed All done to nothing while Undo showed).
const FOCUS = 'focus:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-primary-400';
const TYPE = { dine_in: 'Dine-in', counter: 'Counter', delivery: 'Delivery' };

/** "#51" (token) or the order number — one line, no ORD/clock sub-line on the board. */
function label(order) {
  const cd = kdsCounterDisplay(order);
  return cd ? `#${cd.primary}` : (order?.orderNumber || '');
}

/** "Takeaway · 6m", "Dine-in T4 · 5m". */
function orderTypeLabel(order) {
  const type = order.isTakeaway ? 'Takeaway' : (TYPE[order.orderType] || '');
  const table = order.orderType === 'dine_in' && order.tableNumber ? ` T${order.tableNumber}` : '';
  return `${type}${table}`;
}

function meta(order) {
  return [orderTypeLabel(order), elapsed(order.createdAt)].filter(Boolean).join(' · ');
}

const waitedMin = (createdAt) => Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 60000));

/**
 * `pending` is 'all' (All done in flight — the whole card waits) or an array of
 * row indexes in flight (only those rows wait). A slow tap must never freeze the
 * rest of the ticket: on Benne Podi's TV a stuck request made every row ignore
 * taps while still lighting up on hover (2026-10-08).
 *
 * On the board (`fill`) a card is one grid slot: every card the same rectangle,
 * one header line, item pills that wrap a long name (three lines at most, then an
 * ellipsis), All done pinned to the bottom. `visibleRows` / `moreCount` come from
 * boardPages.js — rows that do not fit hide behind a "+N more" row that opens the
 * full ticket (`onMore`). The sizes here (h-6 header, min-h-[38px] py-1 rows, h-11
 * All done, p-2, border-2) are what BOARD_DEFAULTS budgets — change one, change the other.
 *
 * A row's note sits on its own line below the item (two lines at most on the
 * board). `full` is the overlay's view: rows wrap and show notes in full.
 */
export default function TicketCard({ card, pending, error, undoable, onTapRow, onAllDone, onUndo, tracker, isScreen, colors, unpaidRing = false, fill = false, full = false, visibleRows, moreCount = 0, onMore }) {
  const allBusy = pending === 'all';
  const rowBusy = (i) => allBusy || (Array.isArray(pending) && pending.includes(i));
  const { order, waitingCourse } = card;
  const cut = moreCount > 0 && Number.isInteger(visibleRows);
  const rows = cut ? card.rows.slice(0, visibleRows) : card.rows;
  // canFinish (boardModel) also covers a card with nothing left to tap whose
  // order/course is still open — e.g. its last un-ticked line was voided.
  const showAllDone = card.canFinish ?? card.rows.some((r) => r.tappable);
  const stale = order.createdAt && waitedMin(order.createdAt) >= 30;
  const band = ticketBand(order, colors);
  // An outline, not a border or an outer ring: it takes no space, so BOARD_DEFAULTS'
  // budget holds, and the slot's overflow-hidden cannot clip it. Solid, not pulsing:
  // a board full of animation is what a cheap TV can least afford.
  const ringed = unpaidRing && !isPaid(order);
  return (
    <div data-testid={`kds-card-${order._id}`} data-kds-card={order._id} {...(ringed ? { 'data-unpaid': 'true' } : {})}
      className={`flex flex-col rounded-lg border-2 border-gray-200 bg-white p-2 ${fill ? 'h-full min-h-0 overflow-hidden' : ''} ${ringed ? 'outline outline-4 -outline-offset-4 outline-red-600' : ''}`}>
      {band ? (
        // Same height as the plain header below: h-8 replaces p-2's 8 px above plus
        // the h-6 line, so boardPages' CHROME budget does not change.
        <div data-testid="kds-ticket-band" style={{ backgroundColor: band.color }}
          className="-mx-2 -mt-2 mb-1 flex h-8 shrink-0 items-center gap-1.5 rounded-t-[5px] px-2 text-white">
          <span className="shrink-0 font-mono text-lg font-bold leading-6">{label(order)}</span>
          <span className={`shrink-0 rounded px-1 text-[11px] font-extrabold leading-4 ${band.paid ? 'bg-white text-green-800' : 'bg-amber-200 text-amber-950'}`}>
            {band.paid ? 'PAID' : 'NOT PAID'}
          </span>
          {/* Only the order type gives way when space is tight: the wait is what a
              late ticket has to show. */}
          <span className={`ml-auto flex min-w-0 text-xs ${stale ? 'font-bold' : ''}`} {...(stale ? { 'data-stale': 'true' } : {})}>
            <span className="min-w-0 truncate">{orderTypeLabel(order)}</span>
            {order.createdAt && <span data-testid="kds-ticket-wait" className="shrink-0 whitespace-pre"> · {elapsed(order.createdAt)}</span>}
          </span>
        </div>
      ) : (
        <div className="mb-1 flex h-6 shrink-0 items-center justify-between gap-2">
          <span className="shrink-0 font-mono text-lg font-bold leading-6 text-gray-900">{label(order)}</span>
          <span className={`min-w-0 truncate text-xs ${stale ? 'font-semibold text-amber-700' : 'text-gray-500'}`}
            {...(stale ? { 'data-stale': 'true' } : {})}>
            {meta(order)}
          </span>
        </div>
      )}
      <ul className={`space-y-1 ${fill ? 'min-h-0 shrink overflow-hidden' : ''}`}>
        {rows.map((r) => (
          <li key={r.index}>
            {/* Fix round 1 item 8: a row that is genuinely not tappable (already
                done, or in a later course) keeps native `disabled` — it can never
                be tapped. A row that's merely tappable-but-busy uses
                `aria-disabled` and the click handler ignores the tap: a native
                `disabled` here drops D-pad/keyboard focus to <body> on a TV. */}
            <PressButton
              tracker={tracker} isScreen={isScreen} id={`${order._id}:${r.index}`}
              disabled={!r.tappable}
              ignore={rowBusy(r.index)}
              aria-disabled={!r.tappable || rowBusy(r.index) ? 'true' : undefined}
              onTap={() => onTapRow(r.index)}
              title={full ? undefined : `${r.quantity}× ${r.name}${r.variantLabel ? ` ${r.variantLabel}` : ''}`}
              className={`${FOCUS} flex w-full items-center gap-2 rounded-md px-2 text-left text-base min-h-[38px] py-1 ${r.done ? 'bg-gray-50 text-gray-400 line-through' : rowBusy(r.index) ? 'bg-green-50 text-gray-500 line-through' : r.tappable ? 'bg-gray-100 text-gray-900 hover:bg-green-100 active:bg-green-200' : 'bg-gray-50 text-gray-400'}`}
            >
              {/* line-clamp sets its own display: adding `block` beside it silently turns the clamp off. */}
              <span className="min-w-0 flex-1">
                <span className={`break-words leading-6 ${full ? 'block' : 'line-clamp-3'}`}>
                  <span className="font-bold">{r.quantity}×</span> {r.name}
                  {r.variantLabel && <span className="font-bold text-primary-700"> {r.variantLabel}</span>}
                </span>
                {/* The note gets its own line (two at most on the board, then an
                    ellipsis; in full in the overlay) — boardPages.rowPx budgets it. */}
                {r.instructions && (
                  <span className={`text-sm font-normal leading-5 text-amber-700 no-underline ${full ? 'block' : 'line-clamp-2'}`}>{r.instructions}</span>
                )}
              </span>
              {!r.done && rowBusy(r.index) && !allBusy && (
                <span className="shrink-0 text-xs font-semibold text-green-700">Saving…</span>
              )}
            </PressButton>
          </li>
        ))}
        {cut && (
          <li>
            <PressButton tracker={tracker} isScreen={isScreen} id={`${order._id}:more`} onTap={() => onMore?.()}
              className={`${FOCUS} flex h-[38px] min-h-[38px] w-full items-center rounded-md bg-indigo-100 px-2 text-left text-base font-bold text-indigo-800 hover:bg-indigo-200 active:bg-indigo-300`}>
              +{moreCount} more
            </PressButton>
          </li>
        )}
      </ul>
      {waitingCourse && <div className="shrink-0"><CourseCountdown firesAt={waitingCourse.firesAt} /></div>}
      {error && <p role="alert" title={error} className="mt-1 shrink-0 truncate rounded-md bg-red-50 px-2 py-1 text-xs font-medium text-red-700">{error}</p>}
      <div className="mt-auto flex shrink-0 gap-2 pt-1">
        {showAllDone && (
          <PressButton tracker={tracker} isScreen={isScreen} id={`${order._id}:all`} ignore={allBusy}
            aria-disabled={allBusy ? 'true' : undefined} onTap={onAllDone}
            className={`${FOCUS} h-11 min-h-[44px] w-full flex-1 rounded-md bg-green-600 text-center text-base font-bold text-white hover:bg-green-700 active:bg-green-800 aria-disabled:opacity-60`}>
            {allBusy ? 'Saving…' : 'All done'}
          </PressButton>
        )}
        {undoable && (
          <PressButton tracker={tracker} isScreen={isScreen} id={`${order._id}:undo`} onTap={onUndo}
            className={`${FOCUS} h-11 min-h-[44px] w-auto shrink-0 rounded-md border-2 border-gray-300 bg-white px-3 text-center text-base font-semibold active:bg-gray-200 text-gray-700`}>
            Undo
          </PressButton>
        )}
      </div>
    </div>
  );
}
