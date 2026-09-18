import { useState, useMemo, useRef } from 'react';
import MoveToTableModal from '../../components/owner/MoveToTableModal.jsx';
import Badge from '../../components/ui/Badge.jsx';
import { orderDisplayNo } from '../../utils/orderNumber.js';
import { voidOrderItem, approveOrder, rejectOrder } from '../../api/orders.js';
import { useAuthStore } from '../../store/authStore.js';
import CancelOrderModal from '../../components/owner/CancelOrderModal.jsx';
import { useCancelOrder, canCancelOrder } from '../../components/owner/useCancelOrder.js';
import OrderReconcilePanel from './OrderReconcilePanel.jsx';
import OrderHistoryList from './OrderHistoryList.jsx';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { orderGstBreakdown } from '../../utils/orderBill.js';

const STATUS_COLORS = {
  pending_approval: 'warning',
  rejected: 'danger',
  payment_pending: 'warning',
  received: 'info',
  preparing: 'warning',
  ready: 'success',
  served: 'neutral',
  out_for_delivery: 'info',
  delivered: 'success',
  cancelled: 'danger',
};

/**
 * ApproveRejectPanel — shown inside the drawer for pending_approval orders.
 * Accept calls PATCH .../approve immediately; Reject expands a required-reason
 * input then calls PATCH .../reject. Handles 409 ("already processed by someone
 * else") gracefully with a friendly message and auto-refresh.
 */
function ApproveRejectPanel({ restaurantId, orderId, onSuccess, onAlreadyHandled }) {
  const [rejectOpen, setRejectOpen]   = useState(false);
  const [reason,     setReason]       = useState('');
  const [reasonErr,  setReasonErr]    = useState('');
  const [busy,       setBusy]         = useState(false);
  const [apiErr,     setApiErr]       = useState('');

  async function handleApprove() {
    setBusy(true);
    setApiErr('');
    try {
      const data = await approveOrder(restaurantId, orderId);
      onSuccess(data?.order);
    } catch (err) {
      const status = err?.response?.status;
      if (status === 409) {
        onAlreadyHandled();
      } else {
        setApiErr(err?.response?.data?.error || 'Failed to accept. Try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleReject() {
    if (!reason.trim()) {
      setReasonErr('Reason is required to reject this order.');
      return;
    }
    setBusy(true);
    setApiErr('');
    setReasonErr('');
    try {
      const data = await rejectOrder(restaurantId, orderId, reason.trim());
      onSuccess(data?.order);
    } catch (err) {
      const status = err?.response?.status;
      if (status === 409) {
        onAlreadyHandled();
      } else {
        setApiErr(err?.response?.data?.error || 'Failed to reject. Try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-4 space-y-3">
      {/* Header label */}
      <div className="flex items-center gap-2">
        {/* Clock icon */}
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="text-amber-500 shrink-0">
          <circle cx="12" cy="12" r="10" />
          <path d="M12 6v6l4 2" />
        </svg>
        <p className="text-[13px] font-semibold text-amber-800">Awaiting your decision</p>
      </div>

      {apiErr && (
        <p className="text-[12px] font-medium text-red-600">{apiErr}</p>
      )}

      {!rejectOpen ? (
        <div className="flex gap-2">
          {/* Accept — primary, orange */}
          <button
            aria-label="Accept"
            onClick={handleApprove}
            disabled={busy}
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-orange-500 px-4 py-2.5 text-[13px] font-semibold text-white shadow-sm transition hover:bg-orange-600 active:scale-[0.98] disabled:opacity-50"
            style={{ minHeight: 44 }}
          >
            {/* Check icon */}
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
              <path d="M20 6 9 17l-5-5" />
            </svg>
            {busy ? 'Accepting…' : 'Accept'}
          </button>
          {/* Reject — secondary, outlined red-tint */}
          <button
            aria-label="Reject"
            onClick={() => { setRejectOpen(true); setApiErr(''); setReasonErr(''); }}
            disabled={busy}
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-[13px] font-semibold text-red-700 transition hover:bg-red-100 active:scale-[0.98] disabled:opacity-50"
            style={{ minHeight: 44 }}
          >
            {/* X icon */}
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
            Reject
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <label htmlFor="reject-reason" className="block text-[12px] font-semibold text-gray-600">
            Reason for rejection <span className="text-red-500">*</span>
          </label>
          <input
            id="reject-reason"
            type="text"
            value={reason}
            onChange={(e) => { setReason(e.target.value); setReasonErr(''); }}
            placeholder="Reason (e.g. out of stock, closed)"
            className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-[13px] text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-red-300"
            style={{ minHeight: 44 }}
            autoFocus
          />
          {reasonErr && <p className="text-[12px] text-red-600">{reasonErr}</p>}
          <div className="flex gap-2">
            <button
              onClick={handleReject}
              disabled={busy}
              className="flex-1 rounded-xl bg-red-600 px-4 py-2.5 text-[13px] font-semibold text-white transition hover:bg-red-700 disabled:opacity-50"
              style={{ minHeight: 44 }}
            >
              {busy ? 'Rejecting…' : 'Confirm reject'}
            </button>
            <button
              onClick={() => { setRejectOpen(false); setReason(''); setReasonErr(''); }}
              disabled={busy}
              className="rounded-xl bg-gray-100 px-4 py-2.5 text-[13px] font-medium text-gray-600 hover:bg-gray-200"
              style={{ minHeight: 44 }}
            >
              Back
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// Reason options for voiding a line item.
const VOID_REASONS = [
  { value: 'cancelled',           label: 'Cancelled' },
  { value: 'wrong_qty',           label: 'Wrong quantity' },
  { value: 'wrong_price',         label: 'Wrong price' },
  { value: 'customer_complaint',  label: 'Customer complaint' },
  { value: 'other',               label: 'Other' },
];

function Timeline({ order }) {
  const events = [
    { label: 'Created', time: order.createdAt },
    order.status !== 'cancelled' && { label: 'Preparing', time: order.preparingAt },
    order.status !== 'cancelled' && { label: 'Ready', time: order.readyAt },
  ].filter(Boolean);

  return (
    <div className="space-y-2">
      {events.map((e, i) => (
        <div key={i} className="flex items-center gap-3 text-sm">
          <div className={`h-2 w-2 rounded-full ${e.time ? 'bg-emerald-500' : 'bg-gray-200'}`} />
          <span className="text-gray-500">{e.label}</span>
          <span className="text-gray-400">
            {e.time
              ? new Date(e.time).toLocaleString('en-IN', {
                  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
                })
              : '—'}
          </span>
        </div>
      ))}
    </div>
  );
}

/**
 * VoidItemForm — inline reason + optional note + optional password (settled orders).
 * Renders inside the line-item row after the Cancel button is clicked.
 */
// `sources` = the underlying item(s) this display line represents: [{ itemId, orderId }].
// A consolidated line (e.g. "3x Eggs Benedict" spanning rounds) voids each underlying
// item, in its own round-order, with the same reason.
function VoidItemForm({ sources, formId, isSettled, restaurantId, onSuccess, onCancel }) {
  const [reason, setReason]             = useState('cancelled');
  const [note,   setNote]               = useState('');
  const [password, setPassword]         = useState('');
  const [loading,  setLoading]          = useState(false);
  const [error,    setError]            = useState('');
  // needsPassword starts true for proactively-known settled orders;
  // flips true reactively when server responds 403 (session-settled case).
  const [needsPassword, setNeedsPassword] = useState(isSettled);
  // "Refund" is a separate choice from a plain void (e.g. a goodwill comp
  // needs no refund) — only meaningful once the order is settled/paid, and
  // gated server-side to manager-or-higher (or a store-granted role).
  const [refund, setRefund] = useState(false);

  async function handleConfirm() {
    setError('');
    if (needsPassword && !password.trim()) {
      setError('Password is required for settled orders.');
      return;
    }
    setLoading(true);
    try {
      let result;
      for (const s of sources) {
        result = await voidOrderItem(restaurantId, s.orderId, s.itemId, {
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
        // Password was correct — the acting user just isn't allowed to
        // approve a refund. Uncheck it so a retry (plain void, or asking a
        // manager to do it) doesn't just repeat the same refusal.
        setRefund(false);
        setError(message || 'Only a manager or higher can approve a refund.');
      } else if (status === 403) {
        // Server says password required (order is session-settled).
        // Reveal the password field and prompt the user to re-submit.
        setNeedsPassword(true);
        setError('This order is settled — enter your password to cancel the item.');
      } else if (status === 401 && needsPassword) {
        // Wrong password — keep field visible, show server message.
        setError(message || 'Incorrect password. Please try again.');
      } else {
        setError(message || 'Failed to cancel item. Try again.');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mt-2 space-y-2 rounded-xl bg-red-50 px-3 py-3">
      {/* Reason select */}
      <div>
        <label
          htmlFor={`void-reason-${formId}`}
          className="mb-1 block text-[11px] font-medium text-gray-500"
        >
          Reason
        </label>
        <select
          id={`void-reason-${formId}`}
          aria-label="Reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="w-full rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-[13px] text-gray-700 focus:outline-none focus:ring-2 focus:ring-red-300"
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
        className="w-full rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-[13px] text-gray-700 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-red-300"
      />

      {/* Password — shown proactively for order-paid orders, or revealed reactively on 403 */}
      {needsPassword && (
        <div>
          <label
            htmlFor={`void-pw-${formId}`}
            className="mb-1 block text-[11px] font-medium text-gray-500"
          >
            Password
          </label>
          <input
            id={`void-pw-${formId}`}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Your account password"
            className="w-full rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-[13px] text-gray-700 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-red-300"
          />
        </div>
      )}

      {/* Refund — only meaningful once the order is settled; a manager approval
          check happens server-side, this is just the customer's own request. */}
      {needsPassword && (
        <label className="flex items-center gap-2 text-[12px] text-gray-600">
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
        <p className="text-[12px] text-red-600">{error}</p>
      )}

      <div className="flex gap-2">
        <button
          onClick={handleConfirm}
          disabled={loading}
          className="flex-1 rounded-full bg-red-600 px-4 py-1.5 text-[13px] font-medium text-white transition hover:bg-red-700 disabled:opacity-50"
        >
          {loading ? 'Cancelling…' : 'Confirm cancel'}
        </button>
        <button
          onClick={onCancel}
          disabled={loading}
          className="rounded-full bg-black/[0.05] px-4 py-1.5 text-[13px] text-gray-600 transition hover:bg-black/[0.09]"
        >
          Keep
        </button>
      </div>
    </div>
  );
}

/**
 * CancelOrderModal — whole-order cancel confirmation.
 * Unsettled: reason (optional) + Confirm. Settled (or server 403): also a password
 * field. Mirrors the Fast POS CancelModal + the server settled-password gate.
 */
export default function OrderDetailDrawer({
  order: initialOrder,
  onClose,
  onStatusUpdate,
  onAssignRider,
  riders,
  printerActions,
}) {
  const [order,               setOrder]               = useState(initialOrder);
  const [movingToTable,       setMovingToTable]       = useState(false); // #9 move-to-table picker
  const [voidingItemId,       setVoidingItemId]       = useState(null); // which item is open for voiding
  const [approvalHandled,     setApprovalHandled]     = useState(false); // 409 friendly message
  const [approvalHandledMsg,  setApprovalHandledMsg]  = useState('');
  const [view,                setView]                = useState('details'); // 'details' | 'edit' | 'history'
  const [reconcileNotice,     setReconcileNotice]     = useState(''); // "Customer owes ₹X" / "Refund ₹X"

  const restaurantId = useAuthStore((s) => s.user?.restaurantId);
  const role         = useAuthStore((s) => s.user?.role);
  const restaurant   = useRestaurant();
  // Tax rows for the Payment block. Null when the outlet runs without GST.
  const gstBreakdown = useMemo(
    () => orderGstBreakdown(order, restaurant?.settings?.gstRatePercent),
    [order, restaurant?.settings?.gstRatePercent],
  );
  const canReconcile = (role === 'owner' || role === 'manager') && order?.status !== 'cancelled';
  const canViewHistory = role === 'owner' || role === 'manager';
  // Server gate: requireOrderCancel (auth.middleware.js) — a captain runs the
  // floor, not the books, so cancelling a whole order or voiding a line is not
  // theirs to do.
  const canCancel = role !== 'captain';
  // Whole-order cancel flow (shared hook — settled-password gate + inventory restore).
  const cancel = useCancelOrder({
    restaurantId,
    onCancelled: (orderId, updatedOrder) => {
      if (updatedOrder) setOrder(updatedOrder);
      onStatusUpdate?.(orderId, 'cancelled');
      onClose();
    },
  });
  // An order is considered proactively settled if its own payment OR the table
  // session payment is 'paid'. The server also enforces this check and returns
  // 403 for session-settled orders — VoidItemForm handles the reactive case too.
  const isSettled    = order?.payment?.status === 'paid' ||
                       order?.session?.payment?.status === 'paid';

  // Keep local order in sync when the parent passes a NEW one (e.g. after socket
  // update). Track the last-synced prop in a ref — comparing against local `order`
  // instead would clobber a fresh void/reconcile response back to the stale prop
  // the moment the form closed (the "void doesn't show until reopen" bug).
  const lastSyncedOrderRef = useRef(initialOrder);
  if (initialOrder !== lastSyncedOrderRef.current && voidingItemId === null) {
    lastSyncedOrderRef.current = initialOrder;
    setOrder(initialOrder);
  }

  // Consolidate identical items into one display line (e.g. three "1x Eggs Benedict" from
  // separate rounds → "3x Eggs Benedict"). Group by name + variant + modifiers + note +
  // voided-state; keep each underlying item's { itemId, orderId } so a void hits the right
  // round-order (order.items may span rounds, each tagged with _orderId by the list merge).
  const displayItems = useMemo(() => {
    const groups = new Map();
    for (const it of order?.items || []) {
      const voided = it.billAdjustment?.voided === true;
      // Order items carry modifiers on `selectedModifiers` (e.g. ["Jain"]); older/other
      // shapes use `modifiers`. Include them in the key so a Jain item stays its own line.
      const modList = (it.selectedModifiers?.length ? it.selectedModifiers : it.modifiers) || [];
      const mods = modList.map((m) => m.label || m.name || m).join(',');
      const note = it.specialInstructions || it.instructions || '';
      const key = [it.name, it.variant || it.variantLabel || '', mods, note, voided].join('|');
      const src = { itemId: it._id, orderId: it._orderId || order?._id };
      const g = groups.get(key);
      if (g) { g.quantity += Number(it.quantity) || 0; g.sources.push(src); }
      else {
        groups.set(key, {
          key, name: it.name, variant: it.variant || it.variantLabel, modifiers: modList,
          specialInstructions: note, price: Number(it.price) || 0,
          quantity: Number(it.quantity) || 0, voided, sources: [src],
        });
      }
    }
    return [...groups.values()];
  }, [order?.items, order?._id]);

  if (!order) return null;

  function handleVoidSuccess(result) {
    // Server returns { order: <updated> } — refresh local copy
    if (result?.order) setOrder(result.order);
    setVoidingItemId(null);
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end" onClick={onClose}>
      <div className="absolute inset-0 bg-black/20 backdrop-blur-sm" />
      <div
        className="relative h-full w-full max-w-xl overflow-y-auto bg-white/95 shadow-2xl backdrop-blur-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between bg-white/80 px-6 py-5 backdrop-blur-xl border-b border-gray-100">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-3">
              <h2 className="text-lg font-semibold text-gray-900">
                {orderDisplayNo(order)}
              </h2>
              <Badge variant={STATUS_COLORS[order.status] || 'neutral'}>
                {order.status?.replace(/_/g, ' ')}
              </Badge>
            </div>
            <p className="mt-0.5 text-[13px] text-gray-400">
              {new Date(order.createdAt).toLocaleString('en-IN', {
                day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
              })}
              {order.orderNumber && (
                <span className="ml-2 font-mono text-[11px] text-gray-300">ref {order.orderNumber}</span>
              )}
            </p>
          </div>
          <button
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-full bg-black/[0.04] text-gray-400 transition hover:bg-black/[0.08] hover:text-gray-600"
          >
            <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
              <path strokeLinecap="round" d="M6 18 18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* View tabs — Edit (owner/manager, non-cancelled) + History (owner/manager) */}
        {(canReconcile || canViewHistory) && (
          <div className="flex items-center gap-1.5 border-b border-gray-100 px-6 py-2.5">
            {view !== 'details' ? (
              <button
                onClick={() => setView('details')}
                className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium text-gray-500 transition hover:bg-black/[0.05]"
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M15 18l-6-6 6-6" />
                </svg>
                Back
              </button>
            ) : (
              <>
                {canReconcile && (
                  <button
                    onClick={() => setView('edit')}
                    className="inline-flex items-center gap-1.5 rounded-full bg-black/[0.04] px-3 py-1.5 text-[12px] font-medium text-gray-600 transition hover:bg-black/[0.08]"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                    </svg>
                    Edit
                  </button>
                )}
                {canViewHistory && (
                  <button
                    onClick={() => setView('history')}
                    className="inline-flex items-center gap-1.5 rounded-full bg-black/[0.04] px-3 py-1.5 text-[12px] font-medium text-gray-600 transition hover:bg-black/[0.08]"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                      <circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />
                    </svg>
                    History
                  </button>
                )}
              </>
            )}
          </div>
        )}

        <div className="space-y-5 px-6 pb-6 pt-4">
          {reconcileNotice && (
            <div className="rounded-2xl bg-blue-50 border border-blue-100 px-4 py-3">
              <p className="text-[13px] font-medium text-blue-700">{reconcileNotice}</p>
            </div>
          )}

          {view === 'edit' && (
            <OrderReconcilePanel
              restaurantId={restaurantId}
              order={order}
              onCancel={() => setView('details')}
              onSaved={(updatedOrder, delta) => {
                setOrder(updatedOrder);
                const wasPaid = updatedOrder?.payment?.status === 'paid';
                if (wasPaid && delta) {
                  setReconcileNotice(delta > 0 ? `Customer owes ₹${delta}` : `Refund ₹${Math.abs(delta)}`);
                } else {
                  setReconcileNotice('');
                }
                setView('details');
              }}
            />
          )}

          {view === 'history' && (
            <OrderHistoryList restaurantId={restaurantId} orderId={order._id} />
          )}

          {view === 'details' && (
          <>
          {/* Customer & context info */}
          <div className="rounded-2xl bg-black/[0.02] p-4">
            <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">
              {order.orderType === 'delivery'
                ? 'Delivery Details'
                : order.tableType === 'room'
                  ? 'Room Details'
                  : 'Table Details'}
            </p>
            <div className="grid grid-cols-2 gap-2 text-sm">
              {order.customerName && (
                <div><span className="text-gray-400">Customer:</span> <span className="text-gray-700">{order.customerName}</span></div>
              )}
              {order.customerPhone && (
                <div><span className="text-gray-400">Phone:</span> <span className="text-gray-700">{order.customerPhone}</span></div>
              )}
              {order.orderType === 'dine_in' && (
                <div><span className="text-gray-400">Table:</span> <span className="text-gray-700">{order.tableNumber}</span></div>
              )}
              {order.tableType === 'room' && (
                <div><span className="text-gray-400">Room:</span> <span className="text-gray-700">{order.tableNumber}</span></div>
              )}
              {order.orderType === 'delivery' && order.delivery?.address && (
                <div className="col-span-2"><span className="text-gray-400">Address:</span> <span className="text-gray-700">{order.delivery.address}</span></div>
              )}
              {order.delivery?.riderName && (
                <div><span className="text-gray-400">Rider:</span> <span className="text-gray-700">{order.delivery.riderName}</span></div>
              )}
              <div><span className="text-gray-400">Type:</span> <span className="text-gray-700 capitalize">{order.orderType?.replace(/_/g, ' ')}</span></div>
              {order.isTakeaway && <div><span className="text-gray-400">Takeaway:</span> <span className="text-gray-700">Yes</span></div>}
              {order.source && order.source !== 'direct' && (
                <div><span className="text-gray-400">Source:</span> <span className="text-gray-700 capitalize">{order.source}</span></div>
              )}
            </div>
          </div>

          {/* Items */}
          <div>
            <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Items</p>
            <div className="rounded-2xl bg-black/[0.02] divide-y divide-gray-100">
              {displayItems.map((g) => {
                const voided = g.voided;
                const isOpen = voidingItemId === g.key;

                return (
                  <div key={g.key} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-2">
                      {/* Item details */}
                      <div className={`flex-1 ${voided ? 'opacity-50' : ''}`}>
                        <p className={`text-sm font-medium ${voided ? 'text-gray-400 line-through' : 'text-gray-900'}`}>
                          {g.quantity}x {g.name}
                        </p>
                        {g.variant && (
                          <p className="text-[12px] text-gray-400">{g.variant}</p>
                        )}
                        {g.modifiers?.length > 0 && (
                          <p className="text-[12px] text-gray-400">
                            {g.modifiers.map((m) => m.label || m.name || m).join(', ')}
                          </p>
                        )}
                        {g.specialInstructions && (
                          <p className="text-[12px] italic text-amber-600">"{g.specialInstructions}"</p>
                        )}
                      </div>

                      {/* Price + action column */}
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <span className={`text-sm font-medium ${voided ? 'text-gray-400 line-through' : 'text-gray-700'}`}>
                          ₹{g.price * g.quantity}
                        </span>

                        {voided ? (
                          /* Voided badge — text + colour, not colour alone */
                          <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-medium text-red-600">
                            {/* X icon — inline SVG, no emoji */}
                            <svg width="9" height="9" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="2">
                              <path strokeLinecap="round" d="M1 9 9 1M1 1l8 8" />
                            </svg>
                            Voided
                          </span>
                        ) : canCancel ? (
                          /* Cancel control — 44×44 hit area via p-2.5 (10px padding around 24px icon).
                             On a consolidated line this cancels every unit it represents. */
                          <button
                            aria-label={g.sources.length > 1 ? `Cancel all ${g.quantity} ${g.name}` : 'Cancel item'}
                            onClick={() => setVoidingItemId(isOpen ? null : g.key)}
                            className="flex items-center justify-center rounded-full p-2.5 text-gray-400 transition hover:bg-red-50 hover:text-red-500"
                            title={g.sources.length > 1 ? `Cancel all ${g.quantity}` : 'Cancel this item'}
                          >
                            <svg
                              width="14"
                              height="14"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              viewBox="0 0 24 24"
                              aria-hidden="true"
                            >
                              <path strokeLinecap="round" d="M6 18 18 6M6 6l12 12" />
                            </svg>
                          </button>
                        ) : null}
                      </div>
                    </div>

                    {/* Inline void form — appears below the row. Voids every underlying unit. */}
                    {isOpen && !voided && (
                      <VoidItemForm
                        sources={g.sources}
                        formId={g.key}
                        isSettled={isSettled}
                        restaurantId={restaurantId}
                        onSuccess={handleVoidSuccess}
                        onCancel={() => setVoidingItemId(null)}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Payment & totals */}
          <div className="rounded-2xl bg-black/[0.02] p-4">
            <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Payment</p>
            <div className="space-y-1 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-400">Subtotal</span>
                <span className="text-gray-700">₹{order.subtotal || order.total}</span>
              </div>
              {order.deliveryCharge > 0 && (
                <div className="flex justify-between">
                  <span className="text-gray-400">Delivery</span>
                  <span className="text-gray-700">₹{order.deliveryCharge}</span>
                </div>
              )}
              {/* Auto-applied combos — one line each (stacked). */}
              {(order.appliedCombos || []).map((c) => (
                <div key={c.offerId} className="flex justify-between text-emerald-600">
                  <span>{c.label}{c.sets > 1 ? ` ×${c.sets}` : ''}</span>
                  <span>-₹{c.discountAmount}</span>
                </div>
              ))}
              {(() => {
                // Unified discount line for the NON-combo portion (manual/preset
                // discount OR an applied offer). order.discountAmount is written on
                // settle and includes combos, so subtract the combo total here to
                // avoid double-showing. Fall back to the offer's own amount for
                // historical orders.
                const comboTotal = (order.appliedCombos || [])
                  .reduce((s, c) => s + (Number(c.discountAmount) || 0), 0);
                const discountAmt = Number(order.discountAmount) || Number(order.appliedOffer?.discountAmount) || 0;
                const nonCombo = Math.round((discountAmt - comboTotal) * 100) / 100;
                if (nonCombo <= 0) return null;
                const label = order.manualDiscount?.name
                  || order.appliedOffer?.label
                  || order.appliedOffer?.code
                  || 'Discount';
                return (
                  <div className="flex justify-between text-emerald-600">
                    <span>Discount ({label})</span>
                    <span>-₹{nonCombo}</span>
                  </div>
                );
              })()}
              {/* Extra charges (container, packaging, service) — taxed, so they belong
                  above the GST rows, not folded silently into the total. */}
              {(order.charges || []).map((c, i) => (
                <div key={`${c.name}-${i}`} className="flex justify-between">
                  <span className="text-gray-400">{c.name}</span>
                  <span className="text-gray-700">₹{c.amount}</span>
                </div>
              ))}
              {gstBreakdown && (
                <>
                  <div className="flex justify-between">
                    <span className="text-gray-400">Taxable value</span>
                    <span className="text-gray-700">₹{gstBreakdown.taxableValue.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-400">CGST @ {gstBreakdown.cgstPercent.toFixed(1)}%</span>
                    <span className="text-gray-700">₹{gstBreakdown.cgstAmount.toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-gray-400">SGST @ {gstBreakdown.sgstPercent.toFixed(1)}%</span>
                    <span className="text-gray-700">₹{gstBreakdown.sgstAmount.toFixed(2)}</span>
                  </div>
                  {gstBreakdown.roundOff !== 0 && (
                    <div className="flex justify-between">
                      <span className="text-gray-400">Round off</span>
                      <span className="text-gray-700">
                        {gstBreakdown.roundOff > 0 ? '+' : ''}{gstBreakdown.roundOff.toFixed(2)}
                      </span>
                    </div>
                  )}
                </>
              )}
              <div className="flex justify-between border-t border-gray-200 pt-1 font-semibold">
                <span className="text-gray-900">Total</span>
                <span className="text-gray-900">₹{order.total}</span>
              </div>
              {(() => {
                // Split-tender bill: show the real breakdown (Cash ₹X · UPI ₹Y) instead of the
                // bare "manual" the top-level paymentMethod collapses to for a split.
                const LABEL = { cash: 'Cash', manual: 'Cash', upi: 'UPI', card: 'Card', online: 'Online' };
                const splitRows = Array.isArray(order.payment?.split)
                  ? order.payment.split.filter((r) => r && Number(r.amount) > 0)
                  : [];
                if (splitRows.length > 1) {
                  return (
                    <>
                      <div className="flex justify-between pt-1">
                        <span className="text-gray-400">Method</span>
                        <span className="text-gray-700">Split</span>
                      </div>
                      {splitRows.map((r, i) => (
                        <div key={i} className="flex justify-between pl-3 text-[13px]">
                          <span className="text-gray-400">{LABEL[r.method] || r.method}</span>
                          <span className="text-gray-600">₹{Math.round(Number(r.amount))}</span>
                        </div>
                      ))}
                    </>
                  );
                }
                if (!order.paymentMethod) return null;
                return (
                  <div className="flex justify-between pt-1">
                    <span className="text-gray-400">Method</span>
                    <span className="text-gray-700">{LABEL[order.paymentMethod] || order.paymentMethod}</span>
                  </div>
                );
              })()}
              {order.payment?.status && (
                <div className="flex justify-between">
                  <span className="text-gray-400">Payment status</span>
                  <Badge variant={order.payment.status === 'paid' ? 'success' : order.payment.status === 'failed' ? 'danger' : 'warning'}>
                    {order.payment.status}
                  </Badge>
                </div>
              )}
            </div>
          </div>

          {/* Timeline */}
          <div>
            <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Timeline</p>
            <Timeline order={order} />
          </div>

          {/* Rejection note */}
          {order.status === 'rejected' && order.captainNote && (
            <div className="rounded-2xl bg-amber-50 px-4 py-3">
              <p className="text-[13px] font-medium text-amber-700">Rejection reason: {order.captainNote}</p>
            </div>
          )}

          {/* Approval panel — shown for pending_approval orders */}
          {order.status === 'pending_approval' && !approvalHandled && (
            <ApproveRejectPanel
              restaurantId={restaurantId}
              orderId={order._id}
              onSuccess={(updatedOrder) => {
                if (updatedOrder) setOrder(updatedOrder);
                onClose();
              }}
              onAlreadyHandled={() => {
                setApprovalHandled(true);
                setApprovalHandledMsg('This order was already handled by someone else.');
                // Refresh after a short pause so the drawer shows correct state
                setTimeout(() => { onStatusUpdate?.(order._id, 'handled'); onClose(); }, 1500);
              }}
            />
          )}

          {/* 409 friendly message */}
          {approvalHandled && approvalHandledMsg && (
            <div className="rounded-2xl bg-blue-50 border border-blue-100 px-4 py-3">
              <p className="text-[13px] font-medium text-blue-700">{approvalHandledMsg}</p>
            </div>
          )}

          {/* Actions */}
          <div className="flex flex-wrap gap-2 border-t border-gray-100 pt-4">
            {order.status === 'received' && (
              <button
                onClick={() => { onStatusUpdate(order._id, 'preparing'); onClose(); }}
                className="rounded-full bg-gray-900 px-5 py-2 text-[13px] font-medium text-white transition hover:bg-gray-800"
              >
                Start preparing
              </button>
            )}
            {order.status === 'preparing' && (
              <button
                onClick={() => { onStatusUpdate(order._id, 'ready'); onClose(); }}
                className="rounded-full bg-gray-900 px-5 py-2 text-[13px] font-medium text-white transition hover:bg-gray-800"
              >
                Mark ready
              </button>
            )}
            {order.status === 'ready' && (order.orderType === 'dine_in' || order.orderType === 'counter') && (
              <button
                onClick={() => { onStatusUpdate(order._id, 'served'); onClose(); }}
                className="rounded-full bg-gray-900 px-5 py-2 text-[13px] font-medium text-white transition hover:bg-gray-800"
              >
                Mark served
              </button>
            )}
            {order.status === 'ready' && order.orderType === 'delivery' && order.delivery?.riderId && (
              <button
                onClick={() => { onStatusUpdate(order._id, 'out_for_delivery'); onClose(); }}
                className="rounded-full bg-gray-900 px-5 py-2 text-[13px] font-medium text-white transition hover:bg-gray-800"
              >
                Out for delivery
              </button>
            )}
            {order.status === 'out_for_delivery' && (
              <button
                onClick={() => { onStatusUpdate(order._id, 'delivered'); onClose(); }}
                className="rounded-full bg-gray-900 px-5 py-2 text-[13px] font-medium text-white transition hover:bg-gray-800"
              >
                Mark delivered
              </button>
            )}
            {order.orderType === 'delivery' && !order.delivery?.riderId &&
              ['received', 'preparing', 'ready'].includes(order.status) && riders?.length > 0 && (
              <select
                className="rounded-full bg-black/[0.04] px-4 py-2 text-[13px] text-gray-600"
                onChange={(e) => { if (e.target.value) { onAssignRider(order._id, e.target.value); onClose(); } }}
                defaultValue=""
              >
                <option value="">Assign rider...</option>
                {riders.map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}
              </select>
            )}
            {/* Takeaway/counter order that has not been settled → offer a table (#9).
                Hidden once paid: the money is reconciled at the counter. */}
            {(order.orderType === 'counter' || order.isTakeaway)
              && order.payment?.status !== 'paid'
              && !['cancelled', 'rejected'].includes(order.status) && (
              <button
                onClick={() => setMovingToTable(true)}
                className="rounded-full border border-gray-300 bg-white px-5 py-2 text-[13px] font-medium text-gray-700 transition hover:bg-gray-50"
              >
                Move to table
              </button>
            )}
            {printerActions?.(order)}
            {canCancel && canCancelOrder(order) && (
              <button
                onClick={() => cancel.open(order)}
                className="rounded-full border border-red-200 bg-red-50 px-5 py-2 text-[13px] font-medium text-red-700 transition hover:bg-red-100"
              >
                Cancel order
              </button>
            )}
          </div>
          </>
          )}
        </div>
      </div>

      {movingToTable && (
        <MoveToTableModal
          restaurantId={restaurantId}
          order={order}
          onClose={() => setMovingToTable(false)}
          onMoved={(data) => setOrder(data.order)}
        />
      )}

      {cancel.target && (
        <CancelOrderModal
          needsPassword={cancel.needsPassword}
          busy={cancel.busy}
          error={cancel.error}
          onConfirm={cancel.confirm}
          onDismiss={cancel.close}
        />
      )}
    </div>
  );
}
