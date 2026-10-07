import KdsOrderHeadline from '../components/KdsOrderHeadline.jsx';
import OrderAge from '../components/OrderAge.jsx';
import CourseCountdown from './CourseCountdown.jsx';

const BTN = 'min-h-[56px] w-full rounded-lg text-left focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-400';
const TYPE = { dine_in: 'Dine-in', counter: 'Counter', delivery: 'Delivery' };

export default function TicketCard({ card, pending, error, undoable, onTapRow, onAllDone, onUndo }) {
  const { order, rows, waitingCourse } = card;
  const anyTappable = rows.some((r) => r.tappable);
  return (
    <div data-testid={`kds-card-${order._id}`} className="flex flex-col rounded-xl border-2 border-gray-200 bg-white p-3 shadow-sm">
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
            <button
              type="button"
              disabled={!r.tappable || pending}
              onClick={() => onTapRow(r.index)}
              className={`${BTN} flex items-center justify-between gap-3 px-3 py-2 text-lg ${r.done ? 'bg-gray-50 text-gray-400 line-through' : r.tappable ? 'bg-gray-100 hover:bg-green-100 active:bg-green-200' : 'bg-gray-50 text-gray-400'}`}
            >
              <span className="min-w-0">
                <span className="font-bold">{r.quantity}×</span> {r.name}
                {r.variantLabel && <span className="font-bold text-primary-700"> {r.variantLabel}</span>}
                {r.instructions && <span className="block text-sm font-normal text-amber-700 no-underline">{r.instructions}</span>}
              </span>
              {r.done && (
                <svg aria-hidden="true" viewBox="0 0 20 20" className="h-6 w-6 shrink-0 text-green-600" fill="currentColor"><path d="M7.6 13.2 4.4 10l-1.4 1.4 4.6 4.6 9.4-9.4L15.6 5.2z" /></svg>
              )}
            </button>
          </li>
        ))}
      </ul>
      {waitingCourse && <CourseCountdown firesAt={waitingCourse.firesAt} />}
      {error && <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700">{error}</p>}
      <div className="mt-2 flex gap-2">
        {anyTappable && (
          <button type="button" disabled={pending} onClick={onAllDone}
            className={`${BTN} flex-1 bg-green-600 text-center text-lg font-bold text-white hover:bg-green-700 disabled:opacity-60`}>
            {pending ? 'Saving…' : 'All done'}
          </button>
        )}
        {undoable && (
          <button type="button" onClick={onUndo}
            className={`${BTN} w-auto shrink-0 border-2 border-gray-300 bg-white px-4 text-center font-semibold text-gray-700`}>
            Undo
          </button>
        )}
      </div>
    </div>
  );
}
