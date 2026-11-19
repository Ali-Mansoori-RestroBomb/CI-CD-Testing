import { kdsCounterDisplay } from '../kitchenUtils.js';
import PressButton from './PressButton.jsx';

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
/**
 * Always rendered — empty shows a quiet placeholder — and a FIXED-height single
 * row (the board's top row) that scrolls sideways (never wraps), so the card grid below never moves
 * as orders enter or leave the strip. A card shifting under an air-mouse
 * pointer is how a tap lands on the wrong ticket.
 *
 * Served is never offered on a delivery order: a delivery leaves through
 * dispatch (out_for_delivery → delivered), not the pass.
 */
const chipLabel = (o) => { const cd = kdsCounterDisplay(o); return cd ? `#${cd.primary}` : o.orderNumber; };
const BTN = 'h-10 min-h-[40px] shrink-0 rounded-md px-3 text-sm font-bold focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-400';

export default function ReadyStrip({ orders, serveStep, readyClearMinutes, onServed, undoable, onUndo, error, servePending, tracker, isScreen }) {
  // One line in the board's top row: "Ready:" then a green chip per order (with
  // its Undo / Served when offered) and a muted note; "Ready: none" when empty.
  const clearMin = Number(readyClearMinutes) > 0 ? Number(readyClearMinutes) : 3;
  return (
    <section data-testid="kds-ready-strip" className="flex h-12 min-w-[12rem] flex-1 basis-full items-center gap-2 rounded-lg border border-green-300 bg-green-100 px-2 text-sm md:basis-auto">
      <span className="shrink-0 font-semibold text-green-900">Ready:</span>
      <div data-testid="kds-ready-row" className="flex h-full min-w-0 flex-1 flex-nowrap items-center gap-2 overflow-x-auto overflow-y-hidden">
        {orders.length === 0 && <span className="text-green-800/70">none</span>}
        {orders.map((o) => {
          const busy = !!servePending?.(o._id);
          const msg = error?.(o._id);
          return (
            <div key={o._id} className="flex shrink-0 items-center gap-1">
              <span className="rounded bg-green-600 px-2 py-0.5 font-mono font-bold text-white">{chipLabel(o)}</span>
              {undoable?.(o._id) && (
                <PressButton tracker={tracker} isScreen={isScreen} id={`${o._id}:strip-undo`} onTap={() => onUndo?.(o._id)}
                  className={`${BTN} border border-gray-300 bg-white text-gray-700 active:bg-gray-200`}>
                  Undo
                </PressButton>
              )}
              {serveStep && o.orderType !== 'delivery' && (
                // Fix round 1 item 8: aria-disabled, not native disabled, while
                // a request for this order is in flight — the control stays
                // keyboard/D-pad focusable, the click handler itself no-ops.
                <PressButton tracker={tracker} isScreen={isScreen} id={`${o._id}:served`} ignore={busy}
                  aria-disabled={busy ? 'true' : undefined} onTap={() => onServed(o)}
                  className={`${BTN} bg-green-700 text-white active:bg-green-900 aria-disabled:opacity-60`}>
                  {busy ? 'Saving…' : 'Served'}
                </PressButton>
              )}
              {msg && <span role="alert" title={msg} className="max-w-[12rem] truncate text-xs font-medium text-red-700">{msg}</span>}
            </div>
          );
        })}
        {orders.length > 0 && (
          <span className="shrink-0 text-green-800/70">{serveStep ? 'Tap Served when collected' : `Clears in ${clearMin} min`}</span>
        )}
      </div>
    </section>
  );
}
