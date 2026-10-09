import KdsOrderHeadline from '../components/KdsOrderHeadline.jsx';
import OrderAge from '../components/OrderAge.jsx';
import CourseCountdown from './CourseCountdown.jsx';
import PressButton from './PressButton.jsx';

// Fix round 1 item 3: BTN used to carry `w-full`, which Tailwind 3.4 resolves
// ahead of a later `w-auto` on the same element (both are in the `width`
// property group, and `w-full` wins the specificity tie by source order here)
// — so the Undo button took the whole row's width and "All done" collapsed to
// nothing for the 10s an Undo was offered. Width is now opted into per use:
// the item row and "All done" want full width, Undo deliberately does not.
const BTN = 'min-h-[56px] rounded-lg text-left focus:outline-none focus-visible:ring-[6px] focus-visible:ring-primary-400';
const TYPE = { dine_in: 'Dine-in', counter: 'Counter', delivery: 'Delivery' };

/**
 * `pending` is 'all' (All done in flight — the whole card waits) or an array of
 * row indexes in flight (only those rows wait). A slow tap must never freeze the
 * rest of the ticket: on Benne Podi's TV a stuck request made every row ignore
 * taps while still lighting up on hover (2026-10-08).
 */
export default function TicketCard({ card, pending, error, undoable, onTapRow, onAllDone, onUndo, tracker, isScreen }) {
  const allBusy = pending === 'all';
  const rowBusy = (i) => allBusy || (Array.isArray(pending) && pending.includes(i));
  const { order, rows, waitingCourse } = card;
  // canFinish (boardModel) also covers a card with nothing left to tap whose
  // order/course is still open — e.g. its last un-ticked line was voided.
  const showAllDone = card.canFinish ?? rows.some((r) => r.tappable);
  return (
    <div data-testid={`kds-card-${order._id}`} data-kds-card={order._id} className="flex flex-col rounded-xl border-2 border-gray-200 bg-white p-3 shadow-sm">
      <div className="mb-2 flex items-start justify-between gap-2">
        <KdsOrderHeadline order={order} primaryClassName="font-mono text-2xl font-bold text-gray-900" />
        <div className="text-right text-sm text-gray-600">
          <div>{order.isTakeaway ? 'Takeaway' : (TYPE[order.orderType] || '')}{order.orderType === 'dine_in' && order.tableNumber ? ` · Table ${order.tableNumber}` : ''}</div>
          <OrderAge createdAt={order.createdAt} />
        </div>
      </div>
      <ul className="flex-1 space-y-1">
        {rows.map((r) => (
          <li key={r.index}>
            {/* Fix round 1 item 8: a row that is genuinely not tappable (already
                done, or in a later course) keeps native `disabled` — it can never
                be tapped. A row that's merely tappable-but-busy (a request for
                this same order is in flight) uses `aria-disabled` instead and the
                click handler itself ignores the tap: a native `disabled` here
                drops D-pad/keyboard focus to <body> mid-interaction on a TV. */}
            <PressButton
              tracker={tracker} isScreen={isScreen} id={`${order._id}:${r.index}`}
              disabled={!r.tappable}
              ignore={rowBusy(r.index)}
              aria-disabled={!r.tappable || rowBusy(r.index) ? 'true' : undefined}
              onTap={() => onTapRow(r.index)}
              className={`${BTN} w-full flex items-center justify-between gap-3 px-3 py-2 text-lg ${r.done ? 'bg-gray-50 text-gray-400 line-through' : rowBusy(r.index) ? 'bg-green-50 text-gray-500' : r.tappable ? 'bg-gray-100 hover:bg-green-100 active:bg-green-200' : 'bg-gray-50 text-gray-400'}`}
            >
              <span className="min-w-0">
                <span className="font-bold">{r.quantity}×</span> {r.name}
                {r.variantLabel && <span className="font-bold text-primary-700"> {r.variantLabel}</span>}
                {r.instructions && <span className="block text-sm font-normal text-amber-700 no-underline">{r.instructions}</span>}
              </span>
              {!r.done && rowBusy(r.index) && !allBusy && (
                <span className="shrink-0 text-sm font-semibold text-green-700">Saving…</span>
              )}
              {r.done && (
                <svg aria-hidden="true" viewBox="0 0 20 20" className="h-6 w-6 shrink-0 text-green-600" fill="currentColor"><path d="M7.6 13.2 4.4 10l-1.4 1.4 4.6 4.6 9.4-9.4L15.6 5.2z" /></svg>
              )}
            </PressButton>
          </li>
        ))}
      </ul>
      {waitingCourse && <CourseCountdown firesAt={waitingCourse.firesAt} />}
      {error && <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{error}</p>}
      <div className="mt-2 flex gap-2">
        {showAllDone && (
          <PressButton tracker={tracker} isScreen={isScreen} id={`${order._id}:all`} ignore={allBusy}
            aria-disabled={allBusy ? 'true' : undefined} onTap={onAllDone}
            className={`${BTN} w-full flex-1 bg-green-600 text-center text-lg font-bold text-white hover:bg-green-700 aria-disabled:opacity-60`}>
            {allBusy ? 'Saving…' : 'All done'}
          </PressButton>
        )}
        {undoable && (
          <PressButton tracker={tracker} isScreen={isScreen} id={`${order._id}:undo`} onTap={onUndo}
            className={`${BTN} w-auto shrink-0 border-2 border-gray-300 bg-white px-4 text-center font-semibold text-gray-700`}>
            Undo
          </PressButton>
        )}
      </div>
    </div>
  );
}
