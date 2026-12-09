// client/src/pages/kitchen/components/BatchCard.jsx
//
// A BATCH groups the same dish across several orders — three Masala Chai for
// tables 4, 7 and 9 land on one card so the counter makes them in one go.
//
// Marking used to be all-or-nothing: one DONE ALL button for the whole batch.
// But a batch finishes unevenly — table 4's cup is poured while table 9's is
// still steeping — and calling the whole batch done marks orders ready that
// are not. So each line carries a checkbox: tick the ones that are actually
// out and the button marks only those.
//
// Nothing ticked still means DONE ALL, so the common case stays a single tap.
//
// Rendered by BOTH the Make Next grid and the Queue Board column. One
// component, because two copies of this drift.

import { useState } from 'react';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';

/** Identity of a line WITHIN a batch. Index would break the moment a sibling
 *  entry is marked done and the list re-flows under the selection. */
export const entryKey = (e) => `${e?.orderId}:${e?.itemIndex}`;

export default function BatchCard({
  batch,
  orderMap,
  onDone,
  entryLabel,
  compact = false,
}) {
  const [ticked, setTicked] = useState(() => new Set());
  const entries = batch?.entries || [];

  // Derived, not stored: a line that vanished after a refresh drops out of the
  // selection on its own, so the count can never claim more than is on screen.
  const chosen = entries.filter((e) => ticked.has(entryKey(e)));
  const some = chosen.length > 0;

  const toggle = (e) => {
    const k = entryKey(e);
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k); else next.add(k);
      return next;
    });
  };

  const submit = () => {
    onDone?.(some ? chosen : entries);
    setTicked(new Set());
  };

  const tableOf = (e) => {
    const o = orderMap?.get(e.orderId) ?? orderMap?.get(String(e.orderId));
    return o?.tableNumber;
  };

  const body = (
    <>
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <span className={compact ? 'font-bold text-gray-900' : 'text-lg font-bold text-gray-900'}>
            BATCH {batch.name}
          </span>
          {batch.variantLabel && (
            <span className={compact ? 'block text-sm font-bold text-primary-700' : 'ml-2 font-bold text-primary-700'}>
              {batch.variantLabel}
            </span>
          )}
        </div>
        <span className={`shrink-0 font-bold text-purple-600 ${compact ? 'text-xl' : 'text-2xl'}`}>
          {'×'}{batch.totalQty}
        </span>
      </div>

      <ul className="mb-3">
        {entries.map((e) => {
          const k = entryKey(e);
          const on = ticked.has(k);
          const table = tableOf(e);
          return (
            <li key={k}>
              <label
                className={`flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-lg px-2 -mx-2 transition-colors ${
                  on ? 'bg-green-50' : 'hover:bg-gray-50'
                }`}
              >
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => toggle(e)}
                  aria-label={`Mark ${batch.name} for ${entryLabel(e)} done`}
                  className="h-5 w-5 shrink-0 accent-green-600"
                />
                <span className="min-w-0 flex-1 font-mono text-sm text-gray-700">
                  {entryLabel(e)}
                  {table != null && table !== '' && (
                    <span className="ml-1.5 rounded bg-gray-100 px-1.5 py-0.5 font-sans text-[11px] font-semibold text-gray-600">
                      T{table}
                    </span>
                  )}
                </span>
                <span className="shrink-0 text-sm font-semibold text-gray-700">{'×'}{e.quantity}</span>
              </label>
            </li>
          );
        })}
      </ul>

      <Button
        size={compact ? 'sm' : 'lg'}
        className={`w-full min-h-[48px] font-bold text-white ${some ? 'bg-green-700 hover:bg-green-800' : 'bg-green-600 hover:bg-green-700'}`}
        onClick={submit}
      >
        {some ? `DONE (${chosen.length})` : 'DONE ALL'}
      </Button>
    </>
  );

  if (compact) {
    return (
      <div className="rounded-lg border border-purple-200 border-l-4 border-l-purple-500 bg-white px-4 py-3">
        {body}
      </div>
    );
  }
  return <Card className="border-l-4 border-l-purple-500">{body}</Card>;
}
