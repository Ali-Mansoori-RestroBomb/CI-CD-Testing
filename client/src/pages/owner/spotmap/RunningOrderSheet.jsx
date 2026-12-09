import { useState, useRef } from 'react';
import { statusColor, elapsedLabel } from './useSpotMapData.js';
import { PlusIcon, MinusIcon, ReceiptIcon, XIcon, ArrowRightIcon, MergeIcon } from './spotIcons.jsx';
import { cancelOrder as cancelOrderApi, voidOrderItem, addSpotItem, decrementOrderItem } from '../../../api/orders.js';
import { transferTableSession, previewTableTransfer, clearTableSession, clearAssistance } from '../../../api/spotmap.js';
import { removeOp } from '../../../services/offlineOutbox.js';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import { gstOnBase } from '../../../utils/orderBill.js';
import { rupees2 } from '../../../utils/money.js';
import { useAuthStore } from '../../../store/authStore.js';

const rupee = (n) => `₹${Math.round(Number(n) || 0)}`;

// Reason options mirror OrderDetailDrawer — keep in sync with server enum.
const VOID_REASONS = [
  { value: 'cancelled',          label: 'Cancelled' },
  { value: 'wrong_qty',          label: 'Wrong quantity' },
  { value: 'wrong_price',        label: 'Wrong price' },
  { value: 'customer_complaint', label: 'Customer complaint' },
  { value: 'other',              label: 'Other' },
];

/**
 * VoidItemForm — inline reason + optional note + optional password.
 *
 * ui-ux-pro-max guidance applied:
 *   - Progressive disclosure: expands inline rather than opening a modal (§8)
 *   - Destructive action in red, visually separated from primary CTA (§8 destructive-emphasis)
 *   - Password revealed proactively for settled orders; reactively on 403 (§8 progressive-disclosure)
 *   - Touch targets min 44px (§2 touch-target-size)
 *   - No emoji — inline SVG only (§4 no-emoji-icons)
 */
function VoidItemForm({ item, isSettled, restaurantId, onSuccess, onCancel }) {
  const [reason,       setReason]       = useState('cancelled');
  const [note,         setNote]         = useState('');
  const [password,     setPassword]     = useState('');
  const [loading,      setLoading]      = useState(false);
  const [error,        setError]        = useState('');
  // needsPassword starts true for proactively-known settled orders;
  // flips true reactively when server responds 403 (session-settled case).
  const [needsPassword, setNeedsPassword] = useState(isSettled);
  // Separate from a plain void (e.g. a goodwill comp needs no refund) — only
  // meaningful once settled, gated server-side to manager-or-higher.
  const [refund, setRefund] = useState(false);

  async function handleConfirm() {
    setError('');
    if (needsPassword && !password.trim()) {
      setError('Password is required for settled orders.');
      return;
    }
    setLoading(true);
    try {
      // A merged line can back onto several order rounds — void every underlying item.
      const refs = item.refs?.length ? item.refs : [{ orderId: item.orderId, itemId: item.itemId }];
      let result;
      for (const ref of refs) {
        result = await voidOrderItem(restaurantId, ref.orderId, ref.itemId, {
          reason,
          reasonNote: note.trim() || undefined,
          password:   needsPassword ? password : undefined,
          refund:     needsPassword && refund ? true : undefined,
        });
      }
      onSuccess(result);
    } catch (err) {
      const status  = err?.response?.status;
      const data     = err?.response?.data || {};
      const message = data.error || '';
      if (data.code === 'REFUND_ROLE_REQUIRED') {
        setRefund(false);
        setError(message || 'Only a manager or higher can approve a refund.');
      } else if (data.code === 'CANCEL_ROLE') {
        // The outlet restricts cancelling to owner and manager. No password this
        // person can type will help, so do not offer the box.
        setNeedsPassword(false);
        setError(message || 'Only the owner or a manager can cancel here.');
      } else if (status === 423) {
        // settings.cancelLock — a password on EVERY cancel, settled or not.
        setNeedsPassword(true);
        setError(data.code === 'CANCEL_PASSWORD'
          ? 'Incorrect password.'
          : 'Enter your password to cancel the item.');
      } else if (status === 403) {
        // Server says password required (order is session-settled).
        setNeedsPassword(true);
        setError('This order is settled — enter your password to cancel the item.');
      } else if (status === 401 && needsPassword) {
        setError(message || 'Incorrect password. Please try again.');
      } else {
        setError(message || 'Failed to cancel item. Try again.');
      }
    } finally {
      setLoading(false);
    }
  }

  const inputCls =
    'w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-700 ' +
    'placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-red-300';

  return (
    <div className="mt-1 mb-1 space-y-2 rounded-xl bg-red-50 px-3 py-3">
      {/* Reason select */}
      <div>
        <label
          htmlFor={`void-reason-${item.itemId}`}
          className="mb-1 block text-xs font-medium text-gray-500"
        >
          Reason
        </label>
        <select
          id={`void-reason-${item.itemId}`}
          aria-label="Reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className={inputCls}
          style={{ minHeight: 40 }}
        >
          {VOID_REASONS.map((r) => (
            <option key={r.value} value={r.value}>{r.label}</option>
          ))}
        </select>
      </div>

      {/* Optional note */}
      <input
        type="text"
        aria-label="Cancellation note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="Note (optional)"
        className={inputCls}
        style={{ minHeight: 40 }}
      />

      {/* Password — proactive for settled, reactive on 403 */}
      {needsPassword && (
        <div>
          <label
            htmlFor={`void-pw-${item.itemId}`}
            className="mb-1 block text-xs font-medium text-gray-500"
          >
            Password
          </label>
          <input
            id={`void-pw-${item.itemId}`}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Your account password"
            className={inputCls}
            style={{ minHeight: 40 }}
            autoComplete="current-password"
          />
        </div>
      )}

      {needsPassword && (
        <label className="flex items-center gap-2 text-xs text-gray-600">
          <input
            type="checkbox"
            checked={refund}
            onChange={(e) => setRefund(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-gray-300 text-red-600 focus:ring-red-300"
          />
          Refund this item to the customer (needs manager approval)
        </label>
      )}

      {error && (
        <p className="text-xs text-red-600" role="alert">{error}</p>
      )}

      <div className="flex gap-2">
        <button
          onClick={handleConfirm}
          disabled={loading}
          aria-label="Confirm cancel"
          className="flex-1 rounded-full bg-red-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-700 disabled:opacity-50"
          style={{ minHeight: 40 }}
        >
          {loading ? 'Cancelling…' : 'Confirm cancel'}
        </button>
        <button
          onClick={onCancel}
          disabled={loading}
          className="rounded-full bg-black/[0.06] px-4 py-2 text-sm text-gray-700 transition hover:bg-black/[0.11] disabled:opacity-50"
          style={{ minHeight: 40 }}
        >
          Keep
        </button>
      </div>
    </div>
  );
}

/**
 * Cancel confirmation modal (whole-order cancel).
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
/**
 * `settled` means "a password is required": either the order is session-settled,
 * or the outlet locks every cancel (settings.cancelLock). `error` is rendered
 * HERE because the sheet's own error line sits behind this overlay — a prompt
 * nobody can see is the same as no prompt.
 */
function CancelModal({ settled, onConfirm, onDismiss, busy, error }) {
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
              {settled ? ' · Password required' : ''}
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

        {error && <div className="mb-2 text-xs font-bold text-red-600">{error}</div>}

        {/* Password field — when the server has asked for one */}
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
 *   onAddItems      — () => void   — open item-grid for this spot
 *   onBill          — () => void   — open bill/settle flow
 *   onClose         — () => void   — dismiss this sheet
 *   onItemsChanged  — () => void   — re-fetch bill in-place (sheet stays open)
 *
 * items[] shape (enriched by SpotMapPage bill fetch):
 *   [{ name, quantity, price, lineTotal, orderId, itemId, voided }]
 *
 * Per-item Cancel flow:
 *   - Inline × button per non-voided line → VoidItemForm expands inline.
 *   - Unsettled: no password needed upfront; 403-reactive reveal if session settled.
 *   - Settled (sessionPaymentStatus === 'paid'): password shown proactively.
 *   - On success: calls onItemsChanged (parent re-fetches bill in-place, sheet stays open).
 *   - Voided lines: struck-through, no Cancel control.
 *
 * Cancel-order flow (whole order):
 *   - "Cancel order" link at bottom → CancelModal.
 *   - Settled orders require password.
 *   - On success: calls onClose.
 */
export default function RunningOrderSheet({ table, restaurantId, onAddItems, onBill, onClose, onItemsChanged, freeTables = [], occupiedTables = [], onTransferred }) {
  const c = statusColor(table.status);
  const restaurant = useRestaurant();
  // Server gate: requireOrderCancel (auth.middleware.js) — a captain runs the
  // floor, not the books, so cancelling a whole order or voiding a line is not theirs to do.
  const canCancel = useAuthStore((s) => s.user?.role) !== 'captain';
  const [showCancel,  setShowCancel]  = useState(false);
  const [cancelBusy,  setCancelBusy]  = useState(false);
  const [cancelError, setCancelError] = useState('');
  // Revealed when the server says a password is needed — either because the
  // order is settled, or because the outlet locks every cancel.
  const [needsCancelPassword, setNeedsCancelPassword] = useState(false);
  // Which item's VoidItemForm is currently open (by itemId). Only one at a time.
  const [voidingItemId, setVoidingItemId] = useState(null);
  // itemId currently being incremented via the + button, plus any add error.
  const [addingItemId, setAddingItemId] = useState(null);
  const [removingItemId, setRemovingItemId] = useState(null);
  const [addError, setAddError] = useState('');
  const [clearBusy, setClearBusy] = useState(false);
  // #308: attending the waiter / assistance call this table raised.
  const [assistBusy, setAssistBusy] = useState(false);
  const [assistError, setAssistError] = useState('');
  const [showTransfer, setShowTransfer] = useState(false);
  const [showMerge, setShowMerge] = useState(false);
  const [transferTarget, setTransferTarget] = useState('');
  const [transferIsMerge, setTransferIsMerge] = useState(false); // target is a running table → merge bills
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferError, setTransferError] = useState('');
  const [transferPreview, setTransferPreview] = useState(null); // { zoneChanged, targetZone, oldTotal, newTotal }
  const latestPreviewTargetRef = useRef(null); // guards against out-of-order preview responses

  const settled = table.sessionPaymentStatus === 'paid';
  const items   = Array.isArray(table.items) ? table.items : [];
  const grandTotal = table.runningTotal;
  // runningTotal is the sum of the spot's order totals, which are GST-inclusive.
  // Show what the tax inside it is, so the running figure reads the same way the
  // bill will. Item lines are pre-tax, so the two used to look inconsistent.
  const gst = gstOnBase({
    subtotal: items.reduce((s, it) => (it.voided ? s : s + (Number(it.lineTotal ?? (it.quantity * it.price)) || 0)), 0),
    exemptSubtotal: items.reduce((s, it) => (it.voided || !it.taxExempt ? s : s + (Number(it.lineTotal ?? (it.quantity * it.price)) || 0)), 0),
    storedTotal: grandTotal,
    gstRatePercent: restaurant?.settings?.gstRatePercent,
  });

  async function handleAttended() {
    setAssistBusy(true);
    setAssistError('');
    try {
      await clearAssistance(restaurantId, table.tableId);
      // Refetch rather than hide locally: the badge belongs to the session, and
      // a merged group shares one, so the whole board needs the new truth.
      onItemsChanged?.();
    } catch (err) {
      setAssistError(err?.response?.data?.error || 'Could not clear the call. Try again.');
    } finally {
      setAssistBusy(false);
    }
  }

  async function handleConfirmCancel({ reason, password }) {
    setCancelBusy(true);
    setCancelError('');
    // Offline-pending spot: the order was never sent to the server — just drop it from the
    // outbox (undo the punch) instead of cancelling a server order that doesn't exist.
    if (table.offlinePending && Array.isArray(table.offlineClientOpIds)) {
      try {
        for (const opId of table.offlineClientOpIds) await removeOp(opId);
        setShowCancel(false);
        onItemsChanged?.(); // parent refresh → tile back to Free
        onClose();
      } catch (_) {
        setCancelError('Failed to remove offline order');
      } finally {
        setCancelBusy(false);
      }
      return;
    }
    // A spot's running order can span several order rounds (each Add-items / + punch is
    // its own Order). "Cancel order" must cancel them ALL, not just table.orderId — else
    // it only clears one round and the next click hits an already-cancelled order (400).
    const orderIds = [
      ...new Set(
        items
          .flatMap((it) => (it.refs?.length ? it.refs.map((r) => r.orderId) : [it.orderId]))
          .filter(Boolean)
          .map(String)
      ),
    ];
    if (!orderIds.length && table.orderId) orderIds.push(String(table.orderId));
    try {
      for (const oid of orderIds) {
        try {
          await cancelOrderApi(restaurantId, oid, { reason, password });
        } catch (err) {
          // Already cancelled/rejected (e.g. a previously voided-out round) → skip, keep going.
          if (err?.response?.status === 400) continue;
          throw err; // 401 wrong password / 403 needs password / network → surface below
        }
      }
      setShowCancel(false);
      onClose();
    } catch (err) {
      const data = err?.response?.data || {};
      const msg = data.error || 'Failed to cancel order';
      // settings.cancelLock asks for a password on every cancel; the modal only
      // shows its field once it knows one is wanted.
      if (err?.response?.status === 423) setNeedsCancelPassword(true);
      setCancelError(data.code === 'CANCEL_PASSWORD' ? 'Incorrect password.' : msg);
    } finally {
      setCancelBusy(false);
    }
  }

  function handleVoidSuccess() {
    setVoidingItemId(null);
    // Re-fetch the bill in-place (sheet stays open, voided line renders struck-through).
    onItemsChanged?.();
  }

  // + button: add one more of an already-ordered item without opening the item grid.
  // Posts a fresh single-item round (its own KOT), then re-fetches so the merged line
  // shows the higher quantity.
  async function handleAddOne(item) {
    if (!item.menuItemId || addingItemId) return;
    setAddingItemId(item.itemId);
    setAddError('');
    try {
      await addSpotItem(restaurantId, table.tableId, item);
      onItemsChanged?.();
    } catch (err) {
      setAddError(err?.response?.data?.error || 'Failed to add item. Try again.');
    } finally {
      setAddingItemId(null);
    }
  }

  // − button: remove one unit of an item (undo an accidental extra). Decrements the
  // most-recently-added round; when a unit hits zero the server pulls it cleanly.
  async function handleRemoveOne(item) {
    if (removingItemId) return;
    const refs = item.refs?.length ? item.refs : [{ orderId: item.orderId, itemId: item.itemId }];
    const ref = refs[refs.length - 1];
    if (!ref?.orderId || !ref?.itemId) return;
    setRemovingItemId(item.itemId);
    setAddError('');
    try {
      await decrementOrderItem(restaurantId, ref.orderId, ref.itemId);
      onItemsChanged?.();
    } catch (err) {
      setAddError(err?.response?.data?.error || 'Failed to remove one. Try again.');
    } finally {
      setRemovingItemId(null);
    }
  }

  async function handleClearTable() {
    // Ends a customer's session, so confirm first (same window.confirm the
    // delete-spot action in SpotMapPage uses).
    if (!window.confirm(`Clear Spot ${table.tableNumber}? This ends the session — nothing was ordered.`)) return;
    setClearBusy(true);
    setAddError('');
    try {
      await clearTableSession(restaurantId, table.tableId);
      onTransferred?.();
      onClose();
    } catch (err) {
      setAddError(err?.response?.data?.error || 'Failed to clear table. Try again.');
    } finally {
      setClearBusy(false);
    }
  }

  async function handleTransfer() {
    if (!transferTarget) return;
    setTransferBusy(true);
    setTransferError('');
    try {
      await transferTableSession(restaurantId, table.tableId, transferTarget, { merge: transferIsMerge });
      setShowTransfer(false);
      setShowMerge(false);
      onTransferred?.();
      onClose();
    } catch (err) {
      const status = err?.response?.status;
      const msg = err?.response?.data?.error || 'Transfer failed. Try again.';
      if (status === 409 && err?.response?.data?.canMerge) {
        setTransferError('That table just got occupied — pick it under "Merge into running table" to combine the bills.');
      } else if (status === 409 && !transferIsMerge) {
        setTransferError('That table just got occupied. Choose another.');
      } else {
        setTransferError(msg);
      }
    } finally {
      setTransferBusy(false);
    }
  }

  // Shared row renderer for both target lists (free → transfer, running → merge).
  const pickTarget = async (t, isMerge) => {
    setTransferTarget(t.tableId);
    setTransferIsMerge(isMerge);
    setTransferPreview(null);
    latestPreviewTargetRef.current = t.tableId;
    try {
      const p = await previewTableTransfer(restaurantId, table.tableId, t.tableId);
      if (latestPreviewTargetRef.current === t.tableId) setTransferPreview(p);
    } catch { /* preview is best-effort; confirm still works */ }
  };

  // Determine whether each item has orderId + itemId so Cancel is available.
  const hasIds = (item) => Boolean(item.orderId && item.itemId);

  return (
    <>
      <div
        className="fixed inset-0 z-40 flex items-end sm:items-center sm:justify-center bg-black/30"
        onClick={onClose}
      >
        <div
          className="bg-white w-full sm:max-w-md rounded-t-2xl max-sm:rounded-t-[28px] sm:rounded-2xl overflow-hidden shadow-2xl max-sm:pb-[env(safe-area-inset-bottom)]"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Grab handle — mobile only */}
          <div className="sm:hidden flex justify-center pt-2.5 pb-0.5" style={{ background: c.tint }}>
            <span className="h-1.5 w-10 rounded-full bg-black/15" aria-hidden="true" />
          </div>
          {/* Header: spot number + status badge */}
          <div
            className="flex items-center justify-between px-4 pb-3 pt-1.5 sm:py-3"
            style={{ background: c.tint }}
          >
            <div>
              <div className="text-2xl font-black text-gray-900">
                Spot {table.tableNumber}
                {table.customerName ? ` · ${table.customerName}` : ''}
              </div>
              {Array.isArray(table.mergedWith) && table.mergedWith.length > 0 && (
                <div className="mt-0.5 text-xs font-bold text-purple-700">
                  Merged with {table.mergedWith.map((n) => `T${n}`).join(', ')} — one bill
                </div>
              )}
            </div>
            <span
              className="text-white font-extrabold text-xs px-3 py-1.5 rounded-full"
              style={{ background: c.border }}
            >
              {c.label.toUpperCase()}
            </span>
          </div>

          {/* #308: the open waiter / assistance call. Sits under the header
              rather than in the action row, which is already four buttons
              wide — and a call is news, not another routine action. */}
          {table.assistanceRequested && (
            <div className="flex items-center gap-2 border-y border-violet-200 bg-violet-50 px-4 py-2.5">
              <svg className="h-4 w-4 shrink-0 text-violet-700" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                <path d="M5 11a7 7 0 0 0 14 0" />
                <path d="M12 18v3" />
              </svg>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-extrabold text-violet-900">
                  {table.assistanceType === 'assistance' ? 'Assistance requested' : 'Waiter called'}
                  {table.assistanceRequestedAt ? ` · ${elapsedLabel(new Date(table.assistanceRequestedAt).getTime(), Date.now())} ago` : ''}
                </div>
                {assistError && <p className="text-xs text-red-600" role="alert">{assistError}</p>}
              </div>
              <button
                onClick={handleAttended}
                disabled={assistBusy}
                className="shrink-0 rounded-full bg-violet-600 px-3 py-1.5 text-xs font-extrabold text-white transition hover:bg-violet-700 disabled:opacity-50"
                style={{ minHeight: 36 }}
              >
                {assistBusy ? 'Clearing…' : 'Attended'}
              </button>
            </div>
          )}

          {/* Item lines */}
          <div className="px-4 pt-3 pb-1">
            {items.length > 0 ? (
              <ul aria-label="Order items">
                {items.map((item, i) => {
                  const voided   = item.voided === true;
                  const isVoiding = hasIds(item) && voidingItemId === item.itemId;

                  return (
                    <li
                      key={item.itemId ?? i}
                      className="border-b border-slate-100 last:border-0"
                    >
                      {/* Item row */}
                      <div className="flex justify-between items-start py-1.5">
                        <div
                          className={`text-sm flex-1 min-w-0 ${voided ? 'line-through text-gray-400' : 'text-gray-900'}`}
                        >
                          {/* Name + variant (variant sits beside the item) */}
                          <div className="flex items-baseline gap-1.5 flex-wrap">
                            <span className={voided ? 'line-through' : undefined}>{item.quantity} &times; {item.name}</span>
                            {item.variantLabel && (
                              <span className="text-xs font-medium text-slate-500">&middot; {item.variantLabel}</span>
                            )}
                            {voided && (
                              <span className="text-xs font-semibold text-gray-400 not-italic">Voided</span>
                            )}
                          </div>
                          {/* Extras / add-ons (choices) — in brackets, below the item */}
                          {Array.isArray(item.selectedModifiers) && item.selectedModifiers.length > 0 && (
                            <div className="mt-0.5 text-xs text-slate-400">
                              ({item.selectedModifiers.map((m) => m.label).filter(Boolean).join(', ')})
                            </div>
                          )}
                          {/* Per-item kitchen note */}
                          {item.instructions && (
                            <div className="mt-0.5 text-xs italic text-amber-700">Note: {item.instructions}</div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 ml-2">
                          <span className={`text-sm tabular-nums ${voided ? 'line-through text-gray-400' : 'text-slate-500'}`}>
                            {rupee(item.lineTotal ?? item.quantity * item.price)}
                          </span>
                          {/* − button — remove one unit (undo an accidental extra) */}
                          {!voided && hasIds(item) && (
                            <button
                              aria-label={`Remove one ${item.name}`}
                              onClick={() => handleRemoveOne(item)}
                              disabled={removingItemId === item.itemId}
                              className="p-1 rounded-lg text-slate-500 hover:bg-slate-100 transition-colors disabled:opacity-40"
                              style={{ minWidth: 32, minHeight: 32 }}
                            >
                              <MinusIcon className="w-4 h-4" />
                            </button>
                          )}
                          {/* + button — add one more of this item (skips the item grid) */}
                          {!voided && item.menuItemId && (
                            <button
                              aria-label={`Add one more ${item.name}`}
                              onClick={() => handleAddOne(item)}
                              disabled={addingItemId === item.itemId}
                              className="p-1 rounded-lg text-blue-600 hover:bg-blue-50 transition-colors disabled:opacity-40"
                              style={{ minWidth: 32, minHeight: 32 }}
                            >
                              <PlusIcon className="w-4 h-4" />
                            </button>
                          )}
                          {/* Cancel button — only for non-voided items that have ids */}
                          {!voided && canCancel && hasIds(item) && (
                            <button
                              aria-label="Cancel item"
                              onClick={() =>
                                setVoidingItemId(isVoiding ? null : item.itemId)
                              }
                              className={`p-1 rounded-lg transition-colors ${
                                isVoiding
                                  ? 'text-red-600 bg-red-50 hover:bg-red-100'
                                  : 'text-gray-400 hover:text-red-500 hover:bg-red-50'
                              }`}
                              style={{ minWidth: 32, minHeight: 32 }}
                            >
                              <XIcon className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Inline void form — appears below the row */}
                      {isVoiding && (
                        <VoidItemForm
                          item={item}
                          isSettled={settled}
                          restaurantId={restaurantId}
                          onSuccess={handleVoidSuccess}
                          onCancel={() => setVoidingItemId(null)}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : null}

            {addError && (
              <p className="pt-1 text-xs text-red-600 font-semibold" role="alert">{addError}</p>
            )}

            {/* Tax split, then grand total. Amounts here are formatted to paise:
                a ₹7.50 CGST shown as "₹8" twice makes a ₹315 bill read as ₹316. */}
            {gst && (
              <div className="space-y-0.5 pt-2 text-[13px] text-gray-500">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span className="tabular-nums">{rupees2(gst.taxableValue)}</span>
                </div>
                <div className="flex justify-between">
                  <span>CGST @ {gst.cgstPercent.toFixed(1)}%</span>
                  <span className="tabular-nums">{rupees2(gst.cgstAmount)}</span>
                </div>
                <div className="flex justify-between">
                  <span>SGST @ {gst.sgstPercent.toFixed(1)}%</span>
                  <span className="tabular-nums">{rupees2(gst.sgstAmount)}</span>
                </div>
                {gst.roundOff !== 0 && (
                  <div className="flex justify-between">
                    <span>Round off</span>
                    <span className="tabular-nums">{gst.roundOff > 0 ? '+' : ''}{gst.roundOff.toFixed(2)}</span>
                  </div>
                )}
              </div>
            )}
            <div className="flex justify-between items-center pt-2 pb-1">
              <span className="text-base font-black text-gray-900">Total</span>
              <span className="text-base font-black text-gray-900 tabular-nums">
                {rupee(grandTotal)}
              </span>
            </div>
          </div>

          {/* Action buttons: + Add items | Bill | Transfer */}
          <div className="flex gap-2 px-3 pt-1 pb-1 max-sm:pt-2 max-sm:pb-2 border-t border-gray-100">
            <button
              onClick={onAddItems}
              className="flex-[2] flex items-center justify-center gap-2 bg-blue-600 max-sm:bg-gradient-to-b max-sm:from-blue-600 max-sm:to-blue-700 text-white rounded-xl max-sm:rounded-2xl py-4 text-base font-extrabold max-sm:shadow-[0_10px_24px_-10px_rgba(37,99,235,0.6)]"
              style={{ minHeight: 52 }}
            >
              <PlusIcon className="w-5 h-5" />
              Add items
            </button>
            <button
              onClick={onBill}
              className="flex-1 flex flex-col items-center gap-1 bg-gray-100 text-gray-900 rounded-xl max-sm:rounded-2xl py-3 text-sm font-extrabold border border-gray-200 max-sm:shadow-sm"
              style={{ minHeight: 52 }}
            >
              <ReceiptIcon className="w-5 h-5" />
              Bill
            </button>
            {table.status === 'seated' && (
              <button
                onClick={handleClearTable}
                disabled={clearBusy}
                aria-label="Clear table"
                className="flex-1 flex flex-col items-center gap-1 bg-red-50 text-red-700 rounded-xl max-sm:rounded-2xl py-3 text-sm font-extrabold border border-red-200 hover:bg-red-100 transition-colors disabled:opacity-60 max-sm:shadow-sm"
                style={{ minHeight: 52 }}
              >
                <XIcon className="w-5 h-5" />
                Clear table
              </button>
            )}
            {freeTables.length > 0 && (
              <button
                onClick={() => { setShowTransfer((v) => !v); setShowMerge(false); setTransferError(''); setTransferTarget(''); setTransferIsMerge(false); setTransferPreview(null); }}
                aria-label="Transfer to another table"
                aria-expanded={showTransfer}
                className="flex-1 flex flex-col items-center gap-1 bg-orange-50 text-orange-600 rounded-xl max-sm:rounded-2xl py-3 text-sm font-extrabold border border-orange-200 hover:bg-orange-100 transition-colors max-sm:shadow-sm"
                style={{ minHeight: 52 }}
              >
                <ArrowRightIcon className="w-5 h-5" />
                Transfer
              </button>
            )}
            {(freeTables.length > 0 || occupiedTables.length > 0) && (
              <button
                onClick={() => { setShowMerge((v) => !v); setShowTransfer(false); setTransferError(''); setTransferTarget(''); setTransferIsMerge(true); setTransferPreview(null); }}
                aria-label="Merge tables"
                aria-expanded={showMerge}
                className="flex-1 flex flex-col items-center gap-1 bg-purple-50 text-purple-700 rounded-xl max-sm:rounded-2xl py-3 text-sm font-extrabold border border-purple-200 hover:bg-purple-100 transition-colors max-sm:shadow-sm"
                style={{ minHeight: 52 }}
              >
                <MergeIcon className="w-5 h-5" />
                Merge
              </button>
            )}
          </div>

          {/* Transfer picker — move the whole seating to a FREE table */}
          {showTransfer && (
            <div className="mx-3 mb-3 rounded-xl border border-orange-200 bg-orange-50 p-3">
              <div className="mb-2 text-xs font-bold text-orange-700 uppercase tracking-wide">
                Move to free table
              </div>
              <div
                className="max-h-48 overflow-y-auto space-y-1"
                role="listbox"
                aria-label="Free tables"
              >
                {freeTables.map((t) => (
                  <button
                    key={t.tableId}
                    role="option"
                    aria-selected={transferTarget === t.tableId}
                    onClick={() => pickTarget(t, false)}
                    className={`w-full text-left rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${
                      transferTarget === t.tableId
                        ? 'bg-orange-500 text-white'
                        : 'bg-white text-gray-800 hover:bg-orange-100 border border-orange-100'
                    }`}
                    style={{ minHeight: 40 }}
                  >
                    <span className="font-black">T{t.tableNumber}</span>
                    {t.label ? ` · ${t.label}` : ''}
                    {t.capacity ? <span className="ml-2 text-xs font-normal opacity-70">{t.capacity} covers</span> : null}
                  </button>
                ))}
              </div>
              {transferError && (
                <p className="mt-2 text-xs text-red-600 font-semibold" role="alert">{transferError}</p>
              )}
              {transferPreview?.zoneChanged && (
                <p className="mt-2 text-xs font-semibold text-amber-700" role="status">
                  Moving to {transferPreview.targetZone} — total ₹{transferPreview.oldTotal} → ₹{transferPreview.newTotal}
                </p>
              )}
              <div className="mt-3 flex gap-2">
                <button
                  onClick={handleTransfer}
                  disabled={!transferTarget || transferBusy}
                  className="flex-1 rounded-xl bg-orange-500 text-white text-sm font-extrabold py-2.5 hover:bg-orange-600 transition-colors disabled:opacity-40"
                  style={{ minHeight: 40 }}
                >
                  {transferBusy ? 'Moving…' : 'Confirm transfer'}
                </button>
                <button
                  onClick={() => { setShowTransfer(false); setTransferError(''); setTransferTarget(''); }}
                  disabled={transferBusy}
                  className="rounded-xl bg-white border border-gray-200 text-gray-700 text-sm font-semibold px-4 py-2.5 hover:bg-gray-50 transition-colors disabled:opacity-40"
                  style={{ minHeight: 40 }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Merge picker — join tables into ONE seating with ONE bill. Free spots
              link on; running spots combine their bill into this seating. Every
              joined table stays occupied until settle. */}
          {showMerge && (
            <div className="mx-3 mb-3 rounded-xl border border-purple-200 bg-purple-50 p-3">
              <div className="mb-2 text-xs font-bold text-purple-700 uppercase tracking-wide">
                Merge tables — one bill
              </div>
              <div
                className="max-h-48 overflow-y-auto space-y-1"
                role="listbox"
                aria-label="Tables to merge with"
              >
                {[...freeTables.map((t) => ({ ...t, _running: false })), ...occupiedTables.map((t) => ({ ...t, _running: true }))].map((t) => (
                  <button
                    key={`m-${t.tableId}`}
                    role="option"
                    aria-selected={transferTarget === t.tableId}
                    onClick={() => pickTarget(t, true)}
                    className={`w-full text-left rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${
                      transferTarget === t.tableId
                        ? 'bg-purple-600 text-white'
                        : 'bg-white text-gray-800 hover:bg-purple-100 border border-purple-100'
                    }`}
                    style={{ minHeight: 40 }}
                  >
                    <span className="font-black">T{t.tableNumber}</span>
                    {t.label ? ` · ${t.label}` : ''}
                    <span className="ml-2 text-xs font-normal opacity-70">
                      {t._running ? `₹${t.runningTotal ?? 0} running` : 'free'}
                    </span>
                  </button>
                ))}
              </div>
              {transferTarget && (
                <p className="mt-2 text-xs font-semibold text-purple-700" role="status">
                  Tables join as one seating — one bill, both spots stay occupied until settle.
                </p>
              )}
              {transferError && (
                <p className="mt-2 text-xs text-red-600 font-semibold" role="alert">{transferError}</p>
              )}
              <div className="mt-3 flex gap-2">
                <button
                  onClick={handleTransfer}
                  disabled={!transferTarget || transferBusy}
                  className="flex-1 rounded-xl bg-purple-600 text-white text-sm font-extrabold py-2.5 hover:bg-purple-700 transition-colors disabled:opacity-40"
                  style={{ minHeight: 40 }}
                >
                  {transferBusy ? 'Merging…' : 'Confirm merge'}
                </button>
                <button
                  onClick={() => { setShowMerge(false); setTransferError(''); setTransferTarget(''); setTransferIsMerge(false); }}
                  disabled={transferBusy}
                  className="rounded-xl bg-white border border-gray-200 text-gray-700 text-sm font-semibold px-4 py-2.5 hover:bg-gray-50 transition-colors disabled:opacity-40"
                  style={{ minHeight: 40 }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Cancel order link */}
          {canCancel && (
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
          )}
        </div>
      </div>

      {showCancel && (
        <CancelModal
          settled={settled || needsCancelPassword}
          error={cancelError}
          busy={cancelBusy}
          onConfirm={handleConfirmCancel}
          onDismiss={() => { setShowCancel(false); setCancelError(''); setNeedsCancelPassword(false); }}
        />
      )}
    </>
  );
}
