import { useState } from 'react';
import { statusColor } from './useSpotMapData.js';
import { PlusIcon, ReceiptIcon, XIcon } from './spotIcons.jsx';
import { cancelOrder as cancelOrderApi } from '../../../api/orders.js';

const rupee = (n) => `₹${Math.round(Number(n) || 0)}`;

/**
 * Cancel confirmation modal.
 *
 * - Unsettled: shows reason textarea + "Confirm cancel" — no password field.
 * - Settled: adds a "Password" field (required by server) before allowing confirm.
 *
 * UI rules (ui-ux-pro-max):
 *   - Destructive action uses red colour (#dc2626), clearly separated from primary CTA.
 *   - Modal scrim 50% black, sheet slides up with rounded-t-2xl on mobile.
 *   - Touch targets ≥44px height; explicit text colours (no grey-on-grey).
 *   - No emoji — inline SVG only.
 */
function CancelModal({ settled, onConfirm, onDismiss, busy }) {
  const [reason, setReason] = useState('');
  const [password, setPassword] = useState('');

  function handleConfirm() {
    onConfirm({ reason: reason.trim(), password: password || undefined });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center sm:justify-center bg-black/50">
      <div
        className="bg-white w-full sm:max-w-sm rounded-t-2xl sm:rounded-2xl p-5 shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cancel-dialog-title"
      >
        {/* Header */}
        <div className="flex items-start justify-between mb-4">
          <div>
            <div id="cancel-dialog-title" className="text-base font-black text-gray-900">
              Cancel order?
            </div>
            <div className="text-xs text-gray-500 mt-0.5">
              Restores inventory
              {settled ? ' · Password required (order was settled)' : ''}
            </div>
          </div>
          <button
            onClick={onDismiss}
            aria-label="Close"
            className="ml-3 p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
            style={{ minWidth: 36, minHeight: 36 }}
          >
            <XIcon className="w-4 h-4" />
          </button>
        </div>

        {/* Password field — only for settled orders */}
        {settled && (
          <div className="mb-3">
            <label
              htmlFor="cancel-password"
              className="block text-xs font-bold text-gray-700 mb-1"
            >
              Password
            </label>
            <input
              id="cancel-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Your login password"
              className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-red-400"
              style={{ minHeight: 44 }}
              autoComplete="current-password"
            />
          </div>
        )}

        {/* Reason textarea */}
        <div className="mb-4">
          <label
            htmlFor="cancel-reason"
            className="block text-xs font-bold text-gray-700 mb-1"
          >
            Reason <span className="font-normal text-gray-400">(optional)</span>
          </label>
          <textarea
            id="cancel-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Customer changed mind"
            rows={2}
            className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm text-gray-900 placeholder-gray-400 resize-none focus:outline-none focus:ring-2 focus:ring-red-400"
          />
        </div>

        {/* Actions */}
        <div className="flex gap-2">
          <button
            onClick={onDismiss}
            disabled={busy}
            className="flex-1 py-3 rounded-xl border border-gray-300 text-sm font-extrabold text-gray-700 bg-white hover:bg-gray-50 transition-colors disabled:opacity-50"
            style={{ minHeight: 44 }}
          >
            Keep order
          </button>
          <button
            onClick={handleConfirm}
            disabled={busy || (settled && !password)}
            aria-label="Confirm cancel"
            className="flex-1 py-3 rounded-xl bg-red-600 text-white text-sm font-extrabold hover:bg-red-700 transition-colors disabled:opacity-50"
            style={{ minHeight: 44 }}
          >
            {busy ? 'Cancelling…' : 'Confirm cancel'}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * RunningOrderSheet
 *
 * Props:
 *   table         — table object from active-by-table (has runningTotal, orderId,
 *                   sessionPaymentStatus, customerName, items[])
 *   restaurantId  — string
 *   onAddItems    — () => void   — open item-grid for this spot
 *   onBill        — () => void   — open bill/settle flow
 *   onClose       — () => void   — dismiss this sheet
 *
 * items[] shape: [{ name, quantity, price, lineTotal }]
 * If table.items is absent/empty we fall back to showing only the running total row.
 *
 * Cancel flow:
 *   - Shows "Cancel order" text link at the bottom.
 *   - Unsettled (sessionPaymentStatus !== 'paid'): confirm modal without password.
 *   - Settled (sessionPaymentStatus === 'paid'): confirm modal WITH password field.
 *   - On confirm: POST /restaurants/:rid/orders/:orderId/cancel
 *   - On success: calls onClose (parent refreshes).
 */
export default function RunningOrderSheet({ table, restaurantId, onAddItems, onBill, onClose }) {
  const c = statusColor(table.status);
  const [showCancel, setShowCancel] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState('');

  const settled = table.sessionPaymentStatus === 'paid';
  const items = Array.isArray(table.items) ? table.items : [];
  const grandTotal = table.runningTotal;

  async function handleConfirmCancel({ reason, password }) {
    setCancelBusy(true);
    setCancelError('');
    try {
      await cancelOrderApi(restaurantId, table.orderId, { reason, password });
      setShowCancel(false);
      onClose();
    } catch (err) {
      const msg = err?.response?.data?.error || 'Failed to cancel order';
      setCancelError(msg);
    } finally {
      setCancelBusy(false);
    }
  }

  return (
    <>
      <div
        className="fixed inset-0 z-40 flex items-end sm:items-center sm:justify-center bg-black/30"
        onClick={onClose}
      >
        <div
          className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl overflow-hidden shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header: spot number + status badge */}
          <div
            className="flex items-center justify-between px-4 py-3"
            style={{ background: c.tint }}
          >
            <div>
              <div className="text-2xl font-black text-gray-900">
                Spot {table.tableNumber}
                {table.customerName ? ` · ${table.customerName}` : ''}
              </div>
            </div>
            <span
              className="text-white font-extrabold text-xs px-3 py-1.5 rounded-full"
              style={{ background: c.border }}
            >
              {c.label.toUpperCase()}
            </span>
          </div>

          {/* Item lines */}
          <div className="px-4 pt-3 pb-1">
            {items.length > 0 ? (
              <ul aria-label="Order items">
                {items.map((item, i) => (
                  <li
                    key={i}
                    className="flex justify-between items-center py-1.5 border-b border-slate-100 last:border-0"
                  >
                    <span className="text-sm text-gray-900">
                      {item.quantity} &times; {item.name}
                    </span>
                    <span className="text-sm text-slate-500 tabular-nums">
                      {rupee(item.lineTotal ?? item.quantity * item.price)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}

            {/* Grand total row */}
            <div className="flex justify-between items-center pt-2 pb-1">
              <span className="text-base font-black text-gray-900">Total</span>
              <span className="text-base font-black text-gray-900 tabular-nums">
                {rupee(grandTotal)}
              </span>
            </div>
          </div>

          {/* Action buttons: + Add items | Bill */}
          <div className="flex gap-2 px-3 pt-1 pb-1 border-t border-gray-100">
            <button
              onClick={onAddItems}
              className="flex-[2] flex items-center justify-center gap-2 bg-blue-600 text-white rounded-xl py-4 text-base font-extrabold"
              style={{ minHeight: 52 }}
            >
              <PlusIcon className="w-5 h-5" />
              Add items
            </button>
            <button
              onClick={onBill}
              className="flex-1 flex flex-col items-center gap-1 bg-gray-100 text-gray-900 rounded-xl py-3 text-sm font-extrabold border border-gray-200"
              style={{ minHeight: 52 }}
            >
              <ReceiptIcon className="w-5 h-5" />
              Bill
            </button>
          </div>

          {/* Cancel order link */}
          <div className="px-4 pb-4 pt-1 text-center">
            {cancelError && (
              <div className="mb-1 text-xs text-red-600 font-bold">{cancelError}</div>
            )}
            <button
              onClick={() => { setCancelError(''); setShowCancel(true); }}
              className="bg-transparent border-0 text-red-600 text-sm font-extrabold py-1.5 px-2 rounded hover:bg-red-50 transition-colors"
              style={{ minHeight: 36 }}
            >
              Cancel order
            </button>
            <div className="text-xs text-slate-400 mt-0.5">
              restores inventory · password only if settled
            </div>
          </div>
        </div>
      </div>

      {showCancel && (
        <CancelModal
          settled={settled}
          busy={cancelBusy}
          onConfirm={handleConfirmCancel}
          onDismiss={() => { setShowCancel(false); setCancelError(''); }}
        />
      )}
    </>
  );
}
