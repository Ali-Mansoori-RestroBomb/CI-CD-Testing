import { useState, useEffect, useCallback } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { useSocket } from '../../hooks/useSocket.js';
import { getLabels } from '../../utils/labels.js';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Alert from '../../components/ui/Alert.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Badge from '../../components/ui/Badge.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import { SkeletonCard } from '../../components/ui/Skeleton.jsx';
import { IconOrders } from '../../components/icons/index.jsx';

function getStatusOptions(labels) {
  return [
    { value: '', label: 'All statuses' },
    { value: 'received', label: labels.received },
    { value: 'preparing', label: labels.preparing },
    { value: 'ready', label: 'Ready' },
    { value: 'out_for_delivery', label: 'Out for delivery' },
    { value: 'served', label: labels.served },
    { value: 'delivered', label: 'Delivered' },
    { value: 'cancelled', label: 'Cancelled' },
  ];
}

const DEFAULT_STATUS_OPTIONS = getStatusOptions({
  received: 'Received', preparing: 'Preparing', served: 'Served',
});
export const ROOM_ORDERS_STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'pending_approval', label: 'Pending approval' },
  { value: 'rejected', label: 'Rejected' },
  ...DEFAULT_STATUS_OPTIONS.slice(1),
];

function orderStatusVariant(status) {
  if (['served', 'delivered'].includes(status)) return 'success';
  if (['cancelled', 'rejected'].includes(status)) return 'danger';
  if (status === 'pending_approval') return 'warning';
  if (['received', 'preparing'].includes(status)) return 'warning';
  if (['ready', 'out_for_delivery'].includes(status)) return 'info';
  return 'neutral';
}

export default function OrdersPage({
  tableType,
  statusOptions,
  title = 'Orders',
  description = 'View and manage orders. Assign riders to delivery orders.',
}) {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;
  const labels = getLabels(restaurant?.segment);
  const resolvedStatusOptions = statusOptions || getStatusOptions(labels);
  const socket = useSocket();
  const [orders, setOrders] = useState([]);
  const [riders, setRiders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const fetchOrders = useCallback(() => {
    if (!restaurantId) return;
    const params = { ...(statusFilter ? { status: statusFilter } : {}), ...(tableType ? { tableType } : {}) };
    axios
      .get(`/restaurants/${restaurantId}/orders`, { params })
      .then(({ data }) => setOrders(data))
      .catch(() => setError('Failed to load orders'))
      .finally(() => setLoading(false));
  }, [restaurantId, statusFilter, tableType]);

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
    fetchRiders();
  }, [fetchRiders]);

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
    axios
      .patch(`/restaurants/${restaurantId}/orders/${orderId}/status`, { status })
      .then(() => fetchOrders())
      .catch((err) => setError(err.response?.data?.error || 'Update failed'));
  };

  const assignRider = (orderId, riderId) => {
    if (!riderId) return;
    axios
      .patch(`/restaurants/${restaurantId}/orders/${orderId}/assign-rider`, { riderId })
      .then(() => fetchOrders())
      .catch((err) => setError(err.response?.data?.error || 'Assign failed'));
  };

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title={title}
        description={description}
      />

      {error && (
        <Alert variant="error" className="mb-6">
          {error}
        </Alert>
      )}

      <div className="mb-6">
        <label htmlFor="status-filter" className="mb-2 block text-sm font-medium text-gray-700">
          Filter by status
        </label>
        <select
          id="status-filter"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-sm text-gray-900 shadow-card focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20"
        >
          {resolvedStatusOptions.map((opt) => (
            <option key={opt.value || 'all'} value={opt.value}>{opt.label}</option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="space-y-4">
          {[1, 2, 3, 4].map((i) => (
            <SkeletonCard key={i} />
          ))}
        </div>
      ) : orders.length === 0 ? (
        <EmptyState
          icon={<IconOrders />}
          title="No orders yet"
          description="New orders will appear here when customers place them."
        />
      ) : (
        <div className="space-y-4">
          {orders.map((order) => (
            <Card key={order._id} hover>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-lg font-semibold text-gray-900">#{order.orderNumber}</span>
                <div className="flex flex-wrap gap-2">
                  <Badge variant="neutral">{order.orderType?.replace(/_/g, ' ')}</Badge>
                  <Badge variant={orderStatusVariant(order.status)}>
                    {order.status?.replace(/_/g, ' ')}
                  </Badge>
                </div>
              </div>
              {order.orderType === 'delivery' && order.delivery && (
                <p className="mb-2 text-sm text-gray-600">
                  {order.delivery.address}
                  {order.delivery.riderName && (
                    <span className="ml-2 text-gray-500">· Rider: {order.delivery.riderName}</span>
                  )}
                </p>
              )}
              {(order.orderType === 'dine_in' || order.orderType === 'counter' || order.tableType === 'room') && (
                <p className="mb-2 text-sm text-gray-600">
                  {order.orderType === 'counter' ? 'Counter' : order.tableType === 'room' ? `Room ${order.tableNumber}` : `${labels.table} ${order.tableNumber}`}
                  {order.status === 'rejected' && order.captainNote && (
                    <span className="block mt-1 text-amber-700">Reason: {order.captainNote}</span>
                  )}
                </p>
              )}
              <ul className="mb-4 space-y-1 text-sm text-gray-700">
                {order.items?.map((item, i) => (
                  <li key={i}>
                    {item.quantity}x {item.name}
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-center gap-2">
                {order.orderType === 'delivery' &&
                  !order.delivery?.riderId &&
                  (order.status === 'ready' || order.status === 'preparing' || order.status === 'received') && (
                    <select
                      className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20"
                      onChange={(e) => assignRider(order._id, e.target.value)}
                      value=""
                    >
                      <option value="">Assign rider…</option>
                      {riders.map((r) => (
                        <option key={r._id} value={r._id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  )}
                {order.status === 'ready' && (order.orderType === 'dine_in' || order.orderType === 'counter') && (
                  <Button variant="secondary" size="sm" onClick={() => updateStatus(order._id, 'served')}>
                    Mark {labels.served.toLowerCase()}
                  </Button>
                )}
                {order.status === 'ready' && order.orderType === 'delivery' && order.delivery?.riderId && (
                  <Button variant="secondary" size="sm" onClick={() => updateStatus(order._id, 'out_for_delivery')}>
                    Out for delivery
                  </Button>
                )}
                {order.status === 'out_for_delivery' && (
                  <Button size="sm" onClick={() => updateStatus(order._id, 'delivered')}>Mark delivered</Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
