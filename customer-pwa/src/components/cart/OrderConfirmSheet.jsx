// "Confirm your order" sheet shown before an order is placed (flags.pwaOrderConfirm,
// 9 Teas #14). Catches accidental taps and wrong items/sizes before the kitchen
// sees them: where it is going, every line with its size, quantity, add-ons and
// note, and the total. Nothing is sent until "Confirm order".
import { useState } from 'react';

const rupee = (n) => `₹${Number(n || 0).toFixed(0)}`;

/** "Table 8 · AC" / "Table 3 · Non-AC" / "Takeaway" / "Counter" / "Delivery". */
export function orderDestination({ orderType, tableInfo, isCounter, isTakeaway }) {
  if (orderType === 'delivery') return 'Delivery';
  if (isCounter) return isTakeaway ? 'Takeaway' : 'Counter';
  const n = tableInfo?.tableNumber;
  if (n == null || n === '') return 'Your table';
  const zone = tableInfo?.isAc === true ? ' · AC' : tableInfo?.isAc === false ? ' · Non-AC' : '';
  return `Table ${n}${zone}`;
}

export default function OrderConfirmSheet({ lines, noteFor, destination, total, onConfirm, onBack }) {
  // The sheet closes as soon as the order is handed on, but a fast double tap can
  // land before that render — this guard makes the second tap a no-op.
  const [sent, setSent] = useState(false);
  const confirm = () => {
    if (sent) return;
    setSent(true);
    onConfirm();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onBack}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="order-confirm-title"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-md flex-col rounded-t-2xl bg-white shadow-xl sm:rounded-2xl"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="border-b border-gray-100 px-5 pb-3 pt-5">
          <h2 id="order-confirm-title" className="text-lg font-semibold text-gray-900">Confirm your order</h2>
          <p className="mt-0.5 text-sm font-medium text-primary-700">{destination}</p>
        </div>

        <ul className="flex-1 divide-y divide-gray-100 overflow-y-auto px-5">
          {lines.map((line, i) => {
            const mods = Array.isArray(line.selectedModifiers) ? line.selectedModifiers.map((m) => m.label).filter(Boolean) : [];
            const note = noteFor(line);
            return (
              <li key={i} className="flex items-start justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="font-medium text-gray-900">{line.name}{line.variantLabel ? ` (${line.variantLabel})` : ''}</p>
                  <p className="text-sm text-gray-500">{line.quantity} × {rupee(line.price)}</p>
                  {mods.length > 0 && <p className="text-xs text-gray-500">{mods.join(', ')}</p>}
                  {note && <p className="mt-0.5 text-xs italic text-gray-600">{note}</p>}
                </div>
                <span className="shrink-0 text-sm font-semibold tabular-nums text-gray-900">{rupee(line.price * line.quantity)}</span>
              </li>
            );
          })}
        </ul>

        <div className="border-t border-gray-100 px-5 pb-4 pt-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-gray-700">Total</span>
            <span className="text-lg font-bold tabular-nums text-gray-900">{rupee(total)}</span>
          </div>
          <div className="mt-4 flex gap-3">
            <button
              type="button"
              onClick={onBack}
              className="min-h-[48px] flex-1 rounded-xl border border-gray-300 px-4 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              Go back
            </button>
            <button
              type="button"
              onClick={confirm}
              disabled={sent}
              className="min-h-[48px] flex-[1.4] rounded-xl bg-primary-600 px-4 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
            >
              Confirm order · {rupee(total)}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
