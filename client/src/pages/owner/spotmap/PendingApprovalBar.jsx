// client/src/pages/owner/spotmap/PendingApprovalBar.jsx
//
// Amber notification bar that appears above the spot grid when one or more
// customer-PWA orders are waiting for staff approval (status === 'pending_approval').
//
// ui-ux-pro-max notes:
//   - Orange/amber palette: amber-50 bg, amber-600 border, amber-700 accent
//   - Renders NOTHING when there are 0 pending orders (zero-height, no layout shift)
//   - Touch targets 44px min on Accept/Reject buttons
//   - No emoji — inline SVG icons only
//   - Horizontally-scrollable card row so it stays compact above the spot grid
//   - Compact header + dismiss-after-action feedback

import { useState, useEffect, useRef, useCallback } from 'react';
import axios from '../../../api/axiosInstance.js';
import { approveOrder, rejectOrder } from '../../../api/orders.js';
import LocationNotSharedTag from '../../../components/orders/LocationNotSharedTag.jsx';
import { useSocket } from '../../../hooks/useSocket.js';

// ── Inline SVG icons ──────────────────────────────────────────────────────────

function CheckIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4" aria-hidden="true">
      <path fillRule="evenodd" d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z" clipRule="evenodd" />
    </svg>
  );
}

function XMarkIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4" aria-hidden="true">
      <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z" />
    </svg>
  );
}

function BellAlertIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4" aria-hidden="true">
      <path d="M4.214 3.227a.75.75 0 0 0-1.156-.956 8.97 8.97 0 0 0-1.856 5.545.75.75 0 0 0 1.498.044 7.47 7.47 0 0 1 1.514-4.633ZM16.942 2.27a.75.75 0 0 0-1.156.957 7.47 7.47 0 0 1 1.514 4.634.75.75 0 0 0 1.498-.045 8.97 8.97 0 0 0-1.856-5.546ZM10 2a6 6 0 0 0-6 6c0 1.887-.454 3.665-1.257 5.234a.75.75 0 0 0 .515 1.076 32.91 32.91 0 0 0 3.256.508 3.5 3.5 0 0 0 6.972 0 32.915 32.915 0 0 0 3.256-.508.75.75 0 0 0 .515-1.076A11.448 11.448 0 0 1 16 8a6 6 0 0 0-6-6Zm0 14.5a2 2 0 0 1-1.95-1.557 33.54 33.54 0 0 0 3.9 0A2 2 0 0 1 10 16.5Z" />
    </svg>
  );
}

// ── Single order card ─────────────────────────────────────────────────────────

function OrderCard({ order, restaurantId, onRefetch, onChange }) {
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [flashMsg, setFlashMsg] = useState('');

  const spotLabel =
    order.tableLabel ||
    (order.tableNumber != null ? `Spot ${order.tableNumber}` : 'Counter');

  const itemsSummary = (order.items || [])
    .map((i) => `${i.quantity}× ${i.name}`)
    .join(', ');

  const total = order.total ?? order.totals?.grandTotal ?? 0;

  function flash(msg) {
    setFlashMsg(msg);
    setTimeout(() => setFlashMsg(''), 2800);
  }

  async function handleAccept() {
    if (busy) return;
    setBusy(true);
    try {
      await approveOrder(restaurantId, order._id);
      onChange?.();
      onRefetch();
    } catch (err) {
      const status = err?.response?.status;
      if (status === 409) {
        flash('Already handled');
        onRefetch();
      } else {
        flash(err?.response?.data?.error || 'Accept failed');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmReject() {
    if (!reason.trim() || busy) return;
    setBusy(true);
    try {
      await rejectOrder(restaurantId, order._id, reason.trim());
      setRejectOpen(false);
      setReason('');
      onChange?.();
      onRefetch();
    } catch (err) {
      const status = err?.response?.status;
      if (status === 409) {
        flash('Already handled');
        setRejectOpen(false);
        setReason('');
        onRefetch();
      } else {
        flash(err?.response?.data?.error || 'Reject failed');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex-shrink-0 w-60 bg-white border border-amber-200 rounded-xl p-3 shadow-sm flex flex-col gap-2">
      {/* Order header */}
      <div className="flex items-center justify-between gap-2">
        <span className="font-bold text-sm text-gray-900">{order.orderNumber}</span>
        <span className="text-xs font-medium text-amber-700 bg-amber-100 rounded-full px-2 py-0.5">
          {spotLabel}
        </span>
      </div>

      {/* flags.pwaGeofence (9 Teas #15): placed without the phone's location —
          a photo of the table QR works from anywhere, so check the table first. */}
      <LocationNotSharedTag order={order} className="self-start" />

      {/* Items summary */}
      <p className="text-xs text-gray-600 leading-tight line-clamp-2">{itemsSummary}</p>

      {/* Total */}
      <p className="text-sm font-semibold text-gray-900">
        {'₹'}{total.toLocaleString('en-IN')}
      </p>

      {/* Flash message (409 or error) */}
      {flashMsg && (
        <p className="text-xs text-amber-800 bg-amber-50 rounded px-2 py-1">{flashMsg}</p>
      )}

      {/* Reject reason input */}
      {rejectOpen && (
        <div className="flex flex-col gap-1.5 mt-0.5">
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason for rejection"
            className="text-xs border border-amber-300 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-amber-400 w-full"
            autoFocus
            onKeyDown={(e) => { if (e.key === 'Enter') handleConfirmReject(); if (e.key === 'Escape') { setRejectOpen(false); setReason(''); }}}
          />
          <div className="flex gap-1.5">
            <button
              onClick={handleConfirmReject}
              disabled={!reason.trim() || busy}
              className="flex-1 flex items-center justify-center gap-1 text-xs font-semibold bg-red-600 text-white rounded-lg py-1.5 min-h-[36px] hover:bg-red-700 disabled:opacity-50 cursor-pointer transition-colors"
              aria-label="Confirm rejection"
            >
              Confirm
            </button>
            <button
              onClick={() => { setRejectOpen(false); setReason(''); }}
              className="flex-1 flex items-center justify-center text-xs font-medium text-gray-600 bg-gray-100 rounded-lg py-1.5 min-h-[36px] hover:bg-gray-200 cursor-pointer transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Accept / Reject buttons */}
      {!rejectOpen && (
        <div className="flex gap-1.5 mt-0.5">
          <button
            onClick={handleAccept}
            disabled={busy}
            className="flex-1 flex items-center justify-center gap-1 text-xs font-bold bg-amber-600 text-white rounded-lg py-2 min-h-[40px] hover:bg-amber-700 disabled:opacity-50 cursor-pointer transition-colors"
            aria-label={`Accept order ${order.orderNumber}`}
          >
            <CheckIcon />
            Accept
          </button>
          <button
            onClick={() => setRejectOpen(true)}
            disabled={busy}
            className="flex-1 flex items-center justify-center gap-1 text-xs font-semibold text-amber-800 bg-amber-100 rounded-lg py-2 min-h-[40px] hover:bg-amber-200 disabled:opacity-50 cursor-pointer transition-colors"
            aria-label={`Reject order ${order.orderNumber}`}
          >
            <XMarkIcon />
            Reject
          </button>
        </div>
      )}
    </div>
  );
}

// ── Main bar ──────────────────────────────────────────────────────────────────

const POLL_MS = 20_000;

export default function PendingApprovalBar({ restaurantId, onChange }) {
  const [orders, setOrders] = useState([]);
  const socket = useSocket();
  const intervalRef = useRef(null);

  const fetchPending = useCallback(async () => {
    if (!restaurantId) return;
    try {
      const now = new Date();
      const start = new Date(now);
      start.setHours(0, 0, 0, 0);
      const { data } = await axios.get(`/restaurants/${restaurantId}/orders`, {
        params: {
          startDate: start.toISOString(),
          endDate: now.toISOString(),
          limit: 50,
        },
      });
      const list = Array.isArray(data) ? data : (data.orders || []);
      setOrders(list.filter((o) => o.status === 'pending_approval'));
    } catch {
      // silently ignore — don't crash the POS for a non-critical poll
    }
  }, [restaurantId]);

  // Initial fetch + polling
  useEffect(() => {
    fetchPending();
    intervalRef.current = setInterval(fetchPending, POLL_MS);
    return () => clearInterval(intervalRef.current);
  }, [fetchPending]);

  // Socket push events
  useEffect(() => {
    if (!socket) return;
    const refetch = () => fetchPending();
    socket.on('order:pending_approval', refetch);
    socket.on('order:updated', refetch);
    return () => {
      socket.off('order:pending_approval', refetch);
      socket.off('order:updated', refetch);
    };
  }, [socket, fetchPending]);

  // Render nothing when there are no pending orders
  if (orders.length === 0) return null;

  const heading =
    orders.length === 1
      ? '1 order awaiting approval'
      : `${orders.length} orders awaiting approval`;

  return (
    <div className="mb-2 rounded-xl border border-amber-400 bg-amber-50 shadow-sm overflow-hidden">
      {/* Header strip */}
      <div className="flex items-center gap-2 px-3 py-2 bg-amber-100 border-b border-amber-300">
        <span className="text-amber-700">
          <BellAlertIcon />
        </span>
        <span className="text-xs font-bold text-amber-900 tracking-wide uppercase">
          {heading}
        </span>
      </div>

      {/* Horizontally-scrollable card row */}
      <div className="flex gap-3 px-3 py-3 overflow-x-auto" style={{ scrollbarWidth: 'none' }}>
        {orders.map((order) => (
          <OrderCard
            key={order._id}
            order={order}
            restaurantId={restaurantId}
            onRefetch={fetchPending}
            onChange={onChange}
          />
        ))}
      </div>
    </div>
  );
}
