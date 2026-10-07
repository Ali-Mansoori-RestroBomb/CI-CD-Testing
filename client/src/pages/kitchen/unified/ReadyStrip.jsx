import KdsOrderHeadline from '../components/KdsOrderHeadline.jsx';

/**
 * Fix round 1 item 1: a failed Undo from here used to vanish — `undoTap` wrote
 * `errors[orderId]`, but a ready order has no TicketCard to show it on, and
 * this strip rendered nothing for it. Every order here now gets its own error
 * line beside its headline, same rule TicketCard already follows: the error
 * shows on the ticket that was tapped, not a page banner.
 *
 * `error(id)` / `servePending(id)` are lookup functions (not maps) so the
 * caller can hand over the raw state object without reshaping it per render.
 */
export default function ReadyStrip({ orders, serveStep, onServed, undoable, onUndo, error, servePending }) {
  if (!orders.length) return null;
  return (
    <section data-testid="kds-ready-strip" className="mb-4 rounded-xl border-2 border-green-300 bg-green-50 p-3">
      <h2 className="mb-2 text-sm font-bold uppercase tracking-wider text-green-800">Ready ({orders.length})</h2>
      <div className="flex flex-wrap gap-2">
        {orders.map((o) => {
          const busy = !!servePending?.(o._id);
          const msg = error?.(o._id);
          return (
            <div key={o._id} className="flex flex-col gap-1 rounded-lg bg-white px-3 py-2 shadow-sm">
              <div className="flex items-center gap-2">
                <KdsOrderHeadline order={o} primaryClassName="font-mono text-xl font-bold text-green-800" />
                {undoable?.(o._id) && (
                  <button type="button" onClick={() => onUndo?.(o._id)}
                    className="min-h-[56px] rounded-lg border-2 border-gray-300 bg-white px-4 font-semibold text-gray-700 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-400">
                    Undo
                  </button>
                )}
                {serveStep && (
                  // Fix round 1 item 8: aria-disabled, not native disabled, while
                  // a request for this order is in flight — the control stays
                  // keyboard/D-pad focusable, the click handler itself no-ops.
                  <button type="button" aria-disabled={busy ? 'true' : undefined}
                    onClick={() => { if (busy) return; onServed(o); }}
                    className="min-h-[56px] rounded-lg bg-green-600 px-4 font-bold text-white focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-400 aria-disabled:opacity-60">
                    {busy ? 'Saving…' : 'Served'}
                  </button>
                )}
              </div>
              {msg && <p role="alert" className="text-sm font-medium text-red-700">{msg}</p>}
            </div>
          );
        })}
      </div>
    </section>
  );
}
