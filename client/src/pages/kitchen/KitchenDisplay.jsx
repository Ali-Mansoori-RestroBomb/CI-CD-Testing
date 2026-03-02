import { useState, useEffect, useCallback, useRef } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useSocket } from '../../hooks/useSocket.js';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Alert from '../../components/ui/Alert.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Badge from '../../components/ui/Badge.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { IconKitchen } from '../../components/icons/index.jsx';

const STATUS_FLOW = ['received', 'preparing', 'ready', 'served'];
const STATUS_FLOW_DELIVERY = ['received', 'preparing', 'ready', 'out_for_delivery', 'delivered'];

const DEFAULT_ETA_MIN = 15;
const TICK_MS = 10000; // 10s
const WARN_MINUTES = 5; // amber when < 5 min left

function getExpectedReadyAt(order) {
  const created = new Date(order.createdAt).getTime();
  const etaMin = order.estimatedTime != null ? Number(order.estimatedTime) : DEFAULT_ETA_MIN;
  return created + etaMin * 60 * 1000;
}

function getMinutesRemaining(order, now = Date.now()) {
  const readyAt = getExpectedReadyAt(order);
  return Math.floor((readyAt - now) / 60000);
}

function sortByUrgency(orders) {
  const now = Date.now();
  return [...orders].sort((a, b) => {
    const remA = getMinutesRemaining(a, now);
    const remB = getMinutesRemaining(b, now);
    const overdueA = remA <= 0 ? 1 : 0;
    const overdueB = remB <= 0 ? 1 : 0;
    if (overdueB !== overdueA) return overdueA - overdueB; // overdue first
    if (remA !== remB) return remA - remB; // soonest due first
    return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(); // oldest first
  });
}

function playOverdueBeep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = 800;
    osc.type = 'sine';
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.2);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.2);
  } catch (_) {}
}

export default function KitchenDisplay() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const socket = useSocket();
  const [orders, setOrders] = useState([]);
  const [riders, setRiders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const overdueBeepPlayed = useRef(new Set());

  const fetchOrders = useCallback(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/orders`, {
        params: { status: 'received,preparing,ready,out_for_delivery', view: 'kitchen' },
      })
      .then(({ data }) => setOrders(data))
      .catch(() => setError('Failed to load orders'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  const fetchRiders = useCallback(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/riders`, { params: { active: 'true' } })
      .then(({ data }) => setRiders(data))
      .catch(() => {});
  }, [restaurantId]);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  useEffect(() => {
    if (user?.role !== 'kitchen') fetchRiders();
  }, [fetchRiders, user?.role]);

  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), TICK_MS);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const now = Date.now();
    orders.forEach((order) => {
      const rem = getMinutesRemaining(order, now);
      if (rem <= 0 && !overdueBeepPlayed.current.has(order._id)) {
        overdueBeepPlayed.current.add(order._id);
        playOverdueBeep();
      }
    });
  }, [orders, tick]);

  useEffect(() => {
    if (!socket || !restaurantId) return;
    socket.on('order:new', () => fetchOrders());
    socket.on('order:updated', () => fetchOrders());
    return () => {
      socket.off('order:new');
      socket.off('order:updated');
    };
  }, [socket, restaurantId, fetchOrders]);

  const updateStatus = (orderId, status) => {
    setError('');
    axios
      .patch(`/restaurants/${restaurantId}/orders/${orderId}/status`, { status })
      .then(() => fetchOrders())
      .catch((err) => setError(err.response?.data?.error || 'Update failed'));
  };

  const getNextStatus = (current, orderType) => {
    const flow = orderType === 'delivery' ? STATUS_FLOW_DELIVERY : STATUS_FLOW;
    const i = flow.indexOf(current);
    return i < flow.length - 1 ? flow[i + 1] : null;
  };

  const assignRider = (orderId, riderId) => {
    if (!riderId) return;
    axios
      .patch(`/restaurants/${restaurantId}/orders/${orderId}/assign-rider`, { riderId })
      .then(() => fetchOrders())
      .catch(() => setError('Assign failed'));
  };

  const elapsed = (createdAt) => {
    if (!createdAt) return '0m';
    const min = Math.floor((Date.now() - new Date(createdAt).getTime()) / 60000);
    return `${min}m`;
  };

  const statusVariant = (s) => (s === 'ready' ? 'success' : s === 'preparing' || s === 'received' ? 'warning' : 'info');

  const sortedOrders = orders.length && orders[0]?.priorityLabel ? orders : sortByUrgency(orders);
  const now = Date.now();

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Kitchen" description="Active orders — do #1 first" />

      {error && (
        <Alert variant="error" className="mb-6">{error}</Alert>
      )}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-52 w-full rounded-xl" />
          ))}
        </div>
      ) : orders.length === 0 ? (
        <EmptyState
          icon={<IconKitchen />}
          title="No active orders"
          description="New orders will appear here."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {sortedOrders.map((order, index) => {
            const nextStatus = getNextStatus(order.status, order.orderType);
            const isReady = order.status === 'ready';
            const minutesRemaining = getMinutesRemaining(order, now);
            const isOverdue = minutesRemaining <= 0;
            const isUrgent = !isOverdue && minutesRemaining < WARN_MINUTES;
            const priority = index + 1;

            const flow = order.orderType === 'delivery' ? STATUS_FLOW_DELIVERY : STATUS_FLOW;
            const currentStepIndex = flow.indexOf(order.status);

            const timerClass = isOverdue
              ? 'bg-red-600 text-white font-bold'
              : isUrgent
                ? 'bg-amber-500 text-white font-semibold'
                : 'bg-gray-100 text-gray-800 font-semibold';

            return (
              <Card
                key={order._id}
                hover
                className={`border-l-4 ${isReady ? 'border-l-success-500 bg-success-50/30' : 'border-l-gray-200'} ${isOverdue ? 'animate-pulse ring-2 ring-red-500 ring-offset-2' : ''}`}
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-600 text-sm font-bold text-white" aria-label={`Priority ${priority}`}>
                      #{priority}
                    </span>
                    <span className="font-mono text-lg font-semibold text-gray-900">{order.orderNumber}</span>
                    {order.priorityLabel && (
                      <Badge variant={order.priorityLabel === 'High' ? 'error' : order.priorityLabel === 'Medium' ? 'warning' : 'success'} className="shrink-0">
                        AI Priority: {order.priorityLabel}
                      </Badge>
                    )}
                  </div>
                  <div className={`min-w-[5rem] rounded-lg px-2 py-1 text-center text-lg tabular-nums ${timerClass}`}>
                    {isOverdue ? 'OVERDUE' : `${minutesRemaining} min`}
                  </div>
                </div>

                <div className="mb-2 flex items-center gap-1" aria-label={`Stage: ${order.status}`}>
                  {flow.slice(0, order.orderType === 'delivery' ? 5 : 3).map((step, i) => {
                    const isActive = i === currentStepIndex;
                    const isPast = i < currentStepIndex;
                    return (
                      <div
                        key={step}
                        className={`h-2 flex-1 rounded-full ${isActive ? 'bg-primary-600' : isPast ? 'bg-success-500' : 'bg-gray-200'}`}
                        title={step.replace(/_/g, ' ')}
                      />
                    );
                  })}
                </div>

                <p className="mb-1 text-base font-medium text-gray-900">
                  {order.orderType === 'delivery' ? 'Delivery' : `Table ${order.tableNumber}`}
                </p>
                {order.orderType === 'delivery' && order.delivery?.address && (
                  <p className="mb-2 text-xs text-gray-500">{order.delivery.address}</p>
                )}
                <p className="mb-3 text-xs text-gray-500">
                  {new Date(order.createdAt).toLocaleTimeString()} · {elapsed(order.createdAt)} ago
                </p>
                <div className="mb-2 flex flex-wrap gap-2 text-xs">
                  {order.guestWaitingMinutes >= 20 && order.orderType === 'dine_in' && (
                    <span className="inline-flex items-center gap-1 rounded bg-blue-100 px-1.5 py-0.5 text-blue-800">
                      AI: Guest Waiting &gt; 20m
                    </span>
                  )}
                  {order.orderType === 'delivery' && order.delivery?.riderId && (
                    <span className="inline-flex items-center gap-1 rounded bg-gray-100 px-1.5 py-0.5 text-gray-700">
                      Out for delivery
                    </span>
                  )}
                  {order.isSimpleOrder && (
                    <span className="inline-flex items-center gap-1 rounded bg-green-100 px-1.5 py-0.5 text-green-800">
                      AI: Simple order
                    </span>
                  )}
                </div>

                <ul className="mb-4 space-y-2 text-sm text-gray-800">
                  {order.items?.map((item, i) => {
                    const isServiceItem = item.instructions === 'Please serve' || (item.name && (item.name.includes('Please serve') || item.name.includes('Water')));
                    return (
                      <li
                        key={i}
                        className={`flex items-start gap-2 ${isServiceItem ? 'rounded-lg bg-sky-50 border border-sky-200 p-2' : ''}`}
                      >
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gray-200 text-base font-bold text-gray-900" aria-label={`Quantity ${item.quantity}`}>
                          {item.quantity}
                        </span>
                        <span className="flex-1 font-medium">
                          {item.name}{item.variantLabel ? ` (${item.variantLabel})` : ''}
                          {isServiceItem && (
                            <span className="ml-2 inline-flex items-center rounded bg-sky-100 px-1.5 py-0.5 text-xs font-medium text-sky-800">
                              Water asked – please serve
                            </span>
                          )}
                          {item.instructions && !isServiceItem && (
                            <span className="block text-xs font-normal text-gray-500">{item.instructions}</span>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>

                <div className="flex flex-wrap items-center gap-2">
                  {user?.role !== 'kitchen' &&
                    order.orderType === 'delivery' &&
                    !order.delivery?.riderId &&
                    (order.status === 'ready' || order.status === 'preparing') && (
                      <select
                        className="rounded-lg border border-gray-300 px-2 py-1.5 text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                        onChange={(e) => assignRider(order._id, e.target.value)}
                        value=""
                      >
                        <option value="">Assign rider</option>
                        {riders.map((r) => (
                          <option key={r._id} value={r._id}>{r.name}</option>
                        ))}
                      </select>
                    )}
                  {nextStatus && (
                    <Button size="sm" variant="secondary" onClick={() => updateStatus(order._id, nextStatus)}>
                      → {nextStatus.replace(/_/g, ' ')}
                    </Button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
