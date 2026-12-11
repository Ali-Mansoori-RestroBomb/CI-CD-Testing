// client/src/pages/owner/spotmap/PaidTokenSheet.jsx
//
// A PAID token that has not been handed over yet. The money is already taken —
// the only things left are handing the food across the counter and, sometimes,
// reprinting the bill. There is deliberately no settle path here: tapping one of
// these used to open the SettleSheet, which would 409 on an already-paid order.
//
// "Mark collected" sets status → served, which is what drops the token off the
// PAID · WAITING lane.
import { useState } from 'react';
import axios from '../../../api/axiosInstance.js';
import { dispatchPrint } from '../../../services/printDispatcher.js';

const money = (n) => `₹${Number(n || 0).toFixed(0)}`;

export default function PaidTokenSheet({ restaurantId, order, restaurant, onClose, onRefresh }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const token = order?.tokenNumber ? `#${order.tokenNumber}` : order?.orderNumber;
  const items = (order?.items || []).filter((i) => i?.billAdjustment?.voided !== true);

  const markCollected = async () => {
    setBusy(true); setError('');
    try {
      await axios.patch(`/restaurants/${restaurantId}/orders/${order._id}/status`, { status: 'served' });
      onRefresh?.();
      onClose?.();
    } catch (e) {
      setError(e?.response?.data?.error || 'Could not mark it collected');
      setBusy(false);
    }
  };

  const reprint = async () => {
    setBusy(true); setError('');
    try {
      await dispatchPrint({ restaurant, order, type: 'bill', source: 'bill-print' });
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || 'Could not send the bill to the printer');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end sm:items-center sm:justify-center" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} aria-hidden />

      <div className="relative z-10 flex max-h-[85vh] w-full flex-col rounded-t-3xl bg-white shadow-xl sm:max-w-sm sm:rounded-3xl">
        <div className="flex justify-center pt-2 sm:hidden" aria-hidden>
          <span className="h-1 w-10 rounded-full bg-slate-300" />
        </div>

        <div className="flex items-start justify-between gap-3 px-4 pb-2 pt-3">
          <div>
            <div className="text-2xl font-black tabular-nums tracking-tight text-slate-900">{token}</div>
            <div className="text-xs font-bold uppercase tracking-wide text-green-600">Paid · {money(order?.total)}</div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-1 rounded-lg p-2 text-slate-500 transition hover:bg-slate-100"
          >
            <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <path d="M5 5l10 10M15 5L5 15" />
            </svg>
          </button>
        </div>

        {error && <p className="px-4 pb-1 text-sm text-red-600">{error}</p>}

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
          {items.map((it, i) => (
            <div key={it._id || i} className="flex items-center gap-2 py-1 text-sm">
              <span className="flex-1 text-slate-800">{it.name}</span>
              <span className="tabular-nums text-slate-500">×{it.quantity}</span>
            </div>
          ))}
        </div>

        <div className="border-t border-slate-100 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={reprint}
              disabled={busy}
              className="min-h-[48px] flex-1 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 active:scale-[0.99] motion-reduce:transition-none"
            >
              Reprint bill
            </button>
            <button
              type="button"
              onClick={markCollected}
              disabled={busy}
              className="min-h-[48px] flex-1 rounded-xl bg-gradient-to-b from-green-600 to-green-700 px-4 text-sm font-extrabold text-white transition hover:from-green-700 hover:to-green-800 disabled:opacity-50 active:scale-[0.99] motion-reduce:transition-none"
            >
              {busy ? 'Working…' : 'Mark collected'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
