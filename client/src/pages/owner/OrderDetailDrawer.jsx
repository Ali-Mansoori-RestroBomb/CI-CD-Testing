import { useState } from 'react';
import Badge from '../../components/ui/Badge.jsx';
import { voidOrderItem, cancelOrder, approveOrder, rejectOrder } from '../../api/orders.js';
import { useAuthStore } from '../../store/authStore.js';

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
function VoidItemForm({ item, isSettled, restaurantId, orderId, onSuccess, onCancel }) {
  const [reason, setReason]             = useState('cancelled');
  const [note,   setNote]               = useState('');
  const [password, setPassword]         = useState('');
  const [loading,  setLoading]          = useState(false);
  const [error,    setError]            = useState('');
  // needsPassword starts true for proactively-known settled orders;
  // flips true reactively when server responds 403 (session-settled case).
  const [needsPassword, setNeedsPassword] = useState(isSettled);

  async function handleConfirm() {
    setError('');
    if (needsPassword && !password.trim()) {
      setError('Password is required for settled orders.');
      return;
    }
    setLoading(true);
    try {
      const result = await voidOrderItem(restaurantId, orderId, item._id, {
        reason,
        reasonNote: note.trim() || undefined,
        password:   needsPassword ? password : undefined,
      });
      onSuccess(result);
    } catch (err) {
      const status  = err?.response?.status;
      const message = err?.response?.data?.error || '';
      if (status === 403) {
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
          htmlFor={`void-reason-${item._id}`}
          className="mb-1 block text-[11px] font-medium text-gray-500"
        >
          Reason
        </label>
        <select
          id={`void-reason-${item._id}`}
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
            htmlFor={`void-pw-${item._id}`}
            className="mb-1 block text-[11px] font-medium text-gray-500"
          >
            Password
          </label>
          <input
            id={`void-pw-${item._id}`}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Your account password"
            className="w-full rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-[13px] text-gray-700 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-red-300"
          />
        </div>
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
function CancelOrderModal({ needsPassword, busy, error, onConfirm, onDismiss }) {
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
            className="ml-3 p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100"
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

export default function OrderDetailDrawer({
  order: initialOrder,
  onClose,
  onStatusUpdate,
  onAssignRider,
  riders,
  printerActions,
}) {
  const [order,               setOrder]               = useState(initialOrder);
  const [voidingItemId,       setVoidingItemId]       = useState(null); // which item is open for voiding
  const [approvalHandled,     setApprovalHandled]     = useState(false); // 409 friendly message
  const [approvalHandledMsg,  setApprovalHandledMsg]  = useState('');

  const restaurantId = useAuthStore((s) => s.user?.restaurantId);
  // An order is considered proactively settled if its own payment OR the table
  // session payment is 'paid'. The server also enforces this check and returns
  // 403 for session-settled orders — VoidItemForm handles the reactive case too.
  const isSettled    = order?.payment?.status === 'paid' ||
                       order?.session?.payment?.status === 'paid';

  // Keep local order in sync if the parent passes a new one (e.g. after socket update)
  // We only sync when the parent order reference changes and no void-form is open.
  if (order !== initialOrder && voidingItemId === null) {
    setOrder(initialOrder);
  }

  if (!order) return null;

  function handleVoidSuccess(result) {
    // Server returns { order: <updated> } — refresh local copy
    if (result?.order) setOrder(result.order);
    setVoidingItemId(null);
  }

  // ── Whole-order cancel (with the settled-password gate) ──────────────
  const CANCEL_TERMINAL = ['cancelled', 'served', 'delivered'];
  const canCancelOrder = !CANCEL_TERMINAL.includes(order.status);
  const [showCancel,    setShowCancel]    = useState(false);
  const [cancelBusy,    setCancelBusy]    = useState(false);
  const [cancelError,   setCancelError]   = useState('');
  // Needs a password when the order is already known-settled; the server also
  // returns 403 for session-settled orders, which reveals the field reactively.
  const [cancelNeedsPw, setCancelNeedsPw] = useState(isSettled);

  async function handleConfirmCancel({ reason, password }) {
    if (cancelNeedsPw && !password) {
      setCancelError('Enter your account password to cancel a settled order.');
      return;
    }
    setCancelBusy(true);
    setCancelError('');
    try {
      const data = await cancelOrder(restaurantId, order._id, { reason, password });
      if (data?.order) setOrder(data.order);
      onStatusUpdate?.(order._id, 'cancelled');
      setShowCancel(false);
      onClose();
    } catch (err) {
      const status = err?.response?.status;
      const msg = err?.response?.data?.error || 'Failed to cancel order';
      if (status === 403) {
        setCancelNeedsPw(true);
        setCancelError('This order is settled — enter your password to cancel.');
      } else {
        setCancelError(msg); // 401 wrong password / 400 not cancellable / other
      }
    } finally {
      setCancelBusy(false);
    }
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
                {order.orderType === 'counter' && order.tokenNumber
                  ? `Token #${order.tokenNumber}`
                  : `#${order.orderNumber}`}
              </h2>
              <Badge variant={STATUS_COLORS[order.status] || 'neutral'}>
                {order.status?.replace(/_/g, ' ')}
              </Badge>
            </div>
            <p className="mt-0.5 text-[13px] text-gray-400">
              {new Date(order.createdAt).toLocaleString('en-IN', {
                day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
              })}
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

        <div className="space-y-5 px-6 pb-6 pt-4">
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
              {order.items?.map((item, i) => {
                const voided       = item.billAdjustment?.voided === true;
                const isOpen       = voidingItemId === item._id;

                return (
                  <div key={item._id || i} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-2">
                      {/* Item details */}
                      <div className={`flex-1 ${voided ? 'opacity-50' : ''}`}>
                        <p className={`text-sm font-medium ${voided ? 'text-gray-400 line-through' : 'text-gray-900'}`}>
                          {item.quantity}x {item.name}
                        </p>
                        {item.variant && (
                          <p className="text-[12px] text-gray-400">{item.variant}</p>
                        )}
                        {item.modifiers?.length > 0 && (
                          <p className="text-[12px] text-gray-400">
                            {item.modifiers.map((m) => m.name || m).join(', ')}
                          </p>
                        )}
                        {item.specialInstructions && (
                          <p className="text-[12px] italic text-amber-600">"{item.specialInstructions}"</p>
                        )}
                      </div>

                      {/* Price + action column */}
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <span className={`text-sm font-medium ${voided ? 'text-gray-400 line-through' : 'text-gray-700'}`}>
                          ₹{item.price * item.quantity}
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
                        ) : (
                          /* Cancel control — 44×44 hit area via p-2.5 (10px padding around 24px icon) */
                          <button
                            aria-label="Cancel item"
                            onClick={() => setVoidingItemId(isOpen ? null : item._id)}
                            className="flex items-center justify-center rounded-full p-2.5 text-gray-400 transition hover:bg-red-50 hover:text-red-500"
                            title="Cancel this item"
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
                        )}
                      </div>
                    </div>

                    {/* Inline void form — appears below the row */}
                    {isOpen && !voided && (
                      <VoidItemForm
                        item={item}
                        isSettled={isSettled}
                        restaurantId={restaurantId}
                        orderId={order._id}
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
              {order.appliedOffer && (
                <div className="flex justify-between text-emerald-600">
                  <span>Discount ({order.appliedOffer.label || order.appliedOffer.code})</span>
                  <span>-₹{order.appliedOffer.discountAmount}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-gray-200 pt-1 font-semibold">
                <span className="text-gray-900">Total</span>
                <span className="text-gray-900">₹{order.total}</span>
              </div>
              {order.paymentMethod && (
                <div className="flex justify-between pt-1">
                  <span className="text-gray-400">Method</span>
                  <span className="text-gray-700 capitalize">{order.paymentMethod}</span>
                </div>
              )}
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
            {printerActions?.(order)}
            {canCancelOrder && (
              <button
                onClick={() => { setCancelError(''); setCancelNeedsPw(isSettled); setShowCancel(true); }}
                className="rounded-full border border-red-200 bg-red-50 px-5 py-2 text-[13px] font-medium text-red-700 transition hover:bg-red-100"
              >
                Cancel order
              </button>
            )}
          </div>
        </div>
      </div>

      {showCancel && (
        <CancelOrderModal
          needsPassword={cancelNeedsPw}
          busy={cancelBusy}
          error={cancelError}
          onConfirm={handleConfirmCancel}
          onDismiss={() => { if (!cancelBusy) setShowCancel(false); }}
        />
      )}
    </div>
  );
}
