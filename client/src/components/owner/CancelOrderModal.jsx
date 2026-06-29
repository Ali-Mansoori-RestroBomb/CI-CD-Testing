// client/src/components/owner/CancelOrderModal.jsx
// Shared cancel-order confirmation modal (reason + optional settled-password gate).
// Used by OrderDetailDrawer and the Orders page row/card overflow action.
// Pairs with useCancelOrder() for the state + API flow.

import { useState } from 'react';

export default function CancelOrderModal({ needsPassword, busy, error, onConfirm, onDismiss }) {
  const [reason, setReason] = useState('');
  const [password, setPassword] = useState('');
  return (
    <div
      className="fixed inset-0 z-[60] flex items-end sm:items-center sm:justify-center bg-black/50"
      onClick={onDismiss}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="cancel-order-title"
        className="bg-white w-full sm:max-w-sm rounded-t-2xl sm:rounded-2xl p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between mb-3">
          <div>
            <div id="cancel-order-title" className="text-base font-black text-gray-900">Cancel this order?</div>
            <div className="text-xs text-gray-500 mt-0.5">
              Restores inventory{needsPassword ? ' · Password required (order was settled)' : ''}
            </div>
          </div>
          <button
            onClick={onDismiss}
            aria-label="Close"
            className="ml-3 p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500/50"
            style={{ minWidth: 36, minHeight: 36 }}
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
          </button>
        </div>
        <label htmlFor="cancel-order-reason" className="block text-xs font-bold text-gray-700 mb-1">Reason (optional)</label>
        <textarea
          id="cancel-order-reason"
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. customer left, wrong order"
          className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-900 mb-3 resize-none"
        />
        {needsPassword && (
          <div className="mb-3">
            <label htmlFor="cancel-order-password" className="block text-xs font-bold text-gray-700 mb-1">Password</label>
            <input
              id="cancel-order-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Your account password"
              autoComplete="current-password"
              className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-900"
              style={{ minHeight: 44 }}
            />
          </div>
        )}
        {error && <div className="text-xs font-semibold text-red-600 mb-3">{error}</div>}
        <div className="flex gap-2">
          <button
            onClick={() => onConfirm({ reason: reason.trim(), password: password || undefined })}
            disabled={busy}
            className="flex-1 rounded-xl bg-red-600 px-4 py-3 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-60"
            style={{ minHeight: 44 }}
          >
            {busy ? 'Cancelling…' : 'Confirm cancel'}
          </button>
          <button
            onClick={onDismiss}
            disabled={busy}
            className="rounded-xl bg-gray-100 px-4 py-3 text-sm font-bold text-gray-700 hover:bg-gray-200"
            style={{ minHeight: 44 }}
          >
            Keep
          </button>
        </div>
      </div>
    </div>
  );
}
