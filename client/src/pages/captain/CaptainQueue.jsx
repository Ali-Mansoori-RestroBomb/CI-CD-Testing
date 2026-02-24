import { useState, useEffect, useCallback, useRef } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useSocket } from '../../hooks/useSocket.js';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Alert from '../../components/ui/Alert.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { IconOrders } from '../../components/icons/index.jsx';

const POLL_MS = 20000;

function playNewOrderBeep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = 600;
    osc.type = 'sine';
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.15);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.15);
  } catch (_) {}
}

function waitingMinutes(createdAt) {
  if (!createdAt) return 0;
  return Math.floor((Date.now() - new Date(createdAt).getTime()) / 60000);
}

export default function CaptainQueue() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const socket = useSocket();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [approvingId, setApprovingId] = useState(null);
  const [rejectingId, setRejectingId] = useState(null);
  const [approveNotes, setApproveNotes] = useState({});
  const [rejectReason, setRejectReason] = useState('');
  const [showRejectModal, setShowRejectModal] = useState(null);
  const prevCountRef = useRef(0);

  const fetchQueue = useCallback(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/room-service/queue`)
      .then(({ data }) => setOrders(Array.isArray(data) ? data : []))
      .catch(() => setError('Failed to load queue'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => {
    fetchQueue();
  }, [fetchQueue]);

  useEffect(() => {
    const id = setInterval(fetchQueue, POLL_MS);
    return () => clearInterval(id);
  }, [fetchQueue]);

  useEffect(() => {
    if (!socket || !restaurantId) return;
    socket.on('room:order_pending', () => fetchQueue());
    socket.on('order:updated', () => fetchQueue());
    return () => {
      socket.off('room:order_pending');
      socket.off('order:updated');
    };
  }, [socket, restaurantId, fetchQueue]);

  useEffect(() => {
    if (orders.length > prevCountRef.current && prevCountRef.current > 0) {
      playNewOrderBeep();
      if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(200);
    }
    prevCountRef.current = orders.length;
  }, [orders.length]);

  const handleApprove = (orderId) => {
    setError('');
    setApprovingId(orderId);
    const note = approveNotes[orderId]?.trim() || undefined;
    axios
      .patch(`/restaurants/${restaurantId}/room-service/orders/${orderId}/approve`, {
        captainNote: note,
      })
      .then(() => {
        setApproveNotes((prev) => { const next = { ...prev }; delete next[orderId]; return next; });
        fetchQueue();
      })
      .catch((err) => setError(err.response?.data?.error || 'Approve failed'))
      .finally(() => setApprovingId(null));
  };

  const openRejectModal = (order) => {
    setShowRejectModal(order);
    setRejectReason('');
  };

  const handleRejectConfirm = () => {
    if (!showRejectModal || !rejectReason.trim()) return;
    const orderId = showRejectModal._id;
    setError('');
    setRejectingId(orderId);
    axios
      .patch(`/restaurants/${restaurantId}/room-service/orders/${orderId}/reject`, {
        captainNote: rejectReason.trim(),
      })
      .then(() => {
        setShowRejectModal(null);
        setRejectReason('');
        fetchQueue();
      })
      .catch((err) => setError(err.response?.data?.error || 'Reject failed'))
      .finally(() => setRejectingId(null));
  };

  const roomLabel = (order) => {
    const t = order.tableId || order.table;
    const num = t?.tableNumber ?? order.tableNumber;
    const floor = t?.floorOrWing;
    if (floor) return `Room ${num} · ${floor}`;
    return `Room ${num}`;
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <PageHeader
        title="Room service"
        description="Approve or reject room orders. Approved orders go to the kitchen."
      />

      {error && (
        <Alert variant="error" className="mb-6">
          {error}
        </Alert>
      )}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-48 w-full rounded-xl" />
          ))}
        </div>
      ) : orders.length === 0 ? (
        <EmptyState
          icon={<IconOrders />}
          title="No pending room orders"
          description="New room orders will appear here for approval."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {orders.map((order) => (
            <Card key={order._id} className="border-l-4 border-l-amber-500">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="font-mono font-semibold text-gray-900">{order.orderNumber}</span>
                <span className="text-sm text-gray-500">{waitingMinutes(order.createdAt)}m waiting</span>
              </div>
              <p className="mb-1 font-medium text-gray-800">{roomLabel(order)}</p>
              {(order.customerName || order.customerPhone) && (
                <p className="mb-2 text-sm text-gray-600">
                  {order.customerName || ''}
                  {order.customerName && order.customerPhone ? ' · ' : ''}
                  {order.customerPhone || ''}
                </p>
              )}
              <ul className="mb-3 max-h-24 space-y-1 overflow-y-auto text-sm text-gray-700">
                {(order.items || []).map((item, i) => (
                  <li key={i}>
                    <span className="font-medium">{item.quantity}×</span> {item.name}
                    {item.instructions && (
                      <span className="block text-xs text-gray-500">{item.instructions}</span>
                    )}
                  </li>
                ))}
              </ul>
              <p className="mb-3 text-sm font-semibold text-gray-900">
                Total: ₹{order.total != null ? order.total : order.subtotal ?? 0}
              </p>
              <div className="flex flex-wrap gap-2">
                <div className="w-full">
                  <label className="mb-1 block text-xs font-medium text-gray-500">Delivery note (optional)</label>
                  <textarea
                    className="mb-2 w-full rounded-lg border border-gray-300 px-2 py-1.5 text-sm"
                    rows={2}
                    placeholder="e.g. Leave at door"
                    value={approveNotes[order._id] ?? ''}
                    onChange={(e) => setApproveNotes((prev) => ({ ...prev, [order._id]: e.target.value }))}
                    disabled={approvingId !== null}
                  />
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => handleApprove(order._id)}
                  disabled={approvingId !== null}
                >
                  {approvingId === order._id ? 'Approving…' : 'Approve'}
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => openRejectModal(order)}
                  disabled={rejectingId !== null}
                >
                  Reject
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {showRejectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <Card className="w-full max-w-md">
            <h3 className="mb-2 text-lg font-semibold">Reject order {showRejectModal.orderNumber}?</h3>
            <p className="mb-3 text-sm text-gray-600">Please provide a reason (guest will see it).</p>
            <textarea
              className="mb-4 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
              rows={3}
              placeholder="Reason for rejection (required)"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => { setShowRejectModal(null); setRejectReason(''); }}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={handleRejectConfirm}
                disabled={!rejectReason.trim() || rejectingId !== null}
              >
                {rejectingId ? 'Rejecting…' : 'Reject order'}
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
