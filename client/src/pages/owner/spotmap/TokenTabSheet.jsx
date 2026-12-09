// client/src/pages/owner/spotmap/TokenTabSheet.jsx
//
// One open Flash POS token: its rounds, its label, and the three things the
// counter does with it — add another round, void a mis-punched line, or settle.
//
// Deliberately NOT a fork of RunningOrderSheet: that component carries the
// table/session machinery (transfer, merge, session bill) which a token has no
// concept of. A token is one order and one bill.
//
// Mobile: top-anchored bottom sheet with its actions pinned inside the sheet's
// own bottom bar (safe-area padded, matching OrderScreen's mobile cart footer).
// Desktop: the same panel, centred.
import { useState } from 'react';
import axios from '../../../api/axiosInstance.js';
import { useAuthStore } from '../../../store/authStore.js';

const money = (n) => `₹${Number(n || 0).toFixed(0)}`;

/** Group non-empty rounds in order: 1, 2, 3… (an unstamped line is round 1). */
function groupByRound(items) {
  const rounds = new Map();
  for (const it of items || []) {
    const r = Number(it.roundSeq) || 1;
    if (!rounds.has(r)) rounds.set(r, []);
    rounds.get(r).push(it);
  }
  return [...rounds.entries()].sort((a, b) => a[0] - b[0]);
}

export default function TokenTabSheet({ restaurantId, order, onAddItems, onSettle, onClose, onRefresh }) {
  const [label, setLabel] = useState(order?.customerName || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Server gate: requireOrderCancel (auth.middleware.js) — a captain runs the
  // floor, not the books, so voiding a line is not theirs to do.
  const canCancel = useAuthStore((s) => s.user?.role) !== 'captain';

  const rounds = groupByRound(order?.items);

  const saveLabel = async () => {
    const next = label.trim();
    if (next === (order?.customerName || '')) return; // nothing changed — no write
    setBusy(true); setError('');
    try {
      await axios.patch(`/restaurants/${restaurantId}/orders/${order._id}/customer`, { customerName: next });
      onRefresh?.();
    } catch (e) {
      setError(e?.response?.data?.error || 'Could not save the label');
    } finally { setBusy(false); }
  };

  const voidLine = async (item) => {
    setBusy(true); setError('');
    try {
      await axios.post(
        `/restaurants/${restaurantId}/orders/${order._id}/items/${item._id}/cancel`,
        { reason: 'other', reasonNote: 'flash_pos_void' },
      );
      onRefresh?.();
    } catch (e) {
      setError(e?.response?.data?.error || 'Could not remove that item');
    } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end sm:items-center sm:justify-center" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} aria-hidden />

      <div className="relative z-10 flex max-h-[90vh] w-full flex-col rounded-t-3xl bg-white shadow-xl sm:max-w-md sm:rounded-3xl">
        {/* Drag handle (mobile affordance) */}
        <div className="flex justify-center pt-2 sm:hidden" aria-hidden>
          <span className="h-1 w-10 rounded-full bg-slate-300" />
        </div>

        <div className="flex items-start justify-between gap-3 px-4 pb-2 pt-3">
          <div>
            <div className="text-2xl font-black tabular-nums tracking-tight text-slate-900">
              {order?.tokenNumber ? `#${order.tokenNumber}` : order?.orderNumber}
            </div>
            <div className="text-xs font-bold uppercase tracking-wide text-amber-600">Open tab</div>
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

        <div className="px-4">
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            onBlur={saveLabel}
            disabled={busy}
            aria-label="Label this token"
            placeholder="Name or note (e.g. blue shirt)"
            className="h-11 w-full rounded-xl border border-slate-200 px-3 text-sm focus:border-blue-500 focus:outline-none"
          />
        </div>

        {error && <p className="px-4 pt-2 text-sm text-red-600">{error}</p>}

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {rounds.map(([roundNo, items]) => (
            <div key={roundNo} className="mb-3">
              <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-slate-400">Round {roundNo}</p>
              <div className="space-y-1">
                {items.map((it) => {
                  const voided = it.billAdjustment?.voided === true;
                  return (
                    <div key={it._id} className="flex items-center gap-2 rounded-lg px-1 py-1.5">
                      <span className={`flex-1 text-sm ${voided ? 'text-slate-400 line-through' : 'text-slate-800'}`}>
                        {it.name}
                        {it.variantLabel ? <span className="text-slate-400"> · {it.variantLabel}</span> : null}
                      </span>
                      <span className={`tabular-nums text-sm ${voided ? 'text-slate-400 line-through' : 'text-slate-600'}`}>
                        ×{it.quantity}
                      </span>
                      <span className={`w-14 text-right tabular-nums text-sm ${voided ? 'text-slate-400 line-through' : 'font-semibold text-slate-800'}`}>
                        {money((Number(it.price) || 0) * (Number(it.quantity) || 0))}
                      </span>
                      {!voided && canCancel && (
                        <button
                          type="button"
                          onClick={() => voidLine(it)}
                          disabled={busy}
                          aria-label={`Remove ${it.name}`}
                          className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-400 transition hover:bg-red-50 hover:text-red-600"
                        >
                          <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                            <path d="M5 5l10 10M15 5L5 15" />
                          </svg>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        <div className="sticky bottom-0 border-t border-slate-100 bg-white px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-sm text-slate-500">Running total</span>
            <span className="text-lg font-black tabular-nums text-slate-900">{money(order?.total)}</span>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => onAddItems(order)}
              className="min-h-[48px] flex-1 rounded-xl border border-slate-300 bg-white px-4 text-sm font-bold text-slate-700 transition hover:bg-slate-50 active:scale-[0.99] motion-reduce:transition-none"
            >
              + Add items
            </button>
            <button
              type="button"
              onClick={() => onSettle(order)}
              className="min-h-[48px] flex-1 rounded-xl bg-gradient-to-b from-blue-600 to-blue-700 px-4 text-sm font-extrabold text-white transition hover:from-blue-700 hover:to-blue-800 active:scale-[0.99] motion-reduce:transition-none"
            >
              Bill &amp; pay
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
