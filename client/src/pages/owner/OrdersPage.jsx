import { useState, useEffect, useCallback, useMemo } from 'react';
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
import { isBluetoothSupported, printEscPosViaBluetooth } from '../../services/bluetoothPrinter.js';
import { isWebUsbSupported, printEscPosViaUsb } from '../../services/webUsbPrinter.js';
import { printOrderReceiptViaBrowser } from '../../services/browserPrinter.js';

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

function dateRangeForPreset(preset, customStart, customEnd) {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (dt) => `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
  if (preset === 'today') {
    const t = new Date(y, m, d);
    return { start: iso(t), end: iso(t) };
  }
  if (preset === 'yesterday') {
    const t = new Date(y, m, d - 1);
    return { start: iso(t), end: iso(t) };
  }
  if (preset === 'week') {
    const day = now.getDay();
    const mondayOffset = day === 0 ? -6 : 1 - day;
    const start = new Date(y, m, d + mondayOffset);
    return { start: iso(start), end: iso(now) };
  }
  if (preset === 'month') {
    const start = new Date(y, m, 1);
    return { start: iso(start), end: iso(now) };
  }
  if (preset === 'custom' && customStart && customEnd) {
    return { start: customStart.slice(0, 10), end: customEnd.slice(0, 10) };
  }
  const t = new Date(y, m, d);
  return { start: iso(t), end: iso(t) };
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
  const [typeTab, setTypeTab] = useState('all');
  const [datePreset, setDatePreset] = useState('today');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summary, setSummary] = useState(null);
  const [printBusyKey, setPrintBusyKey] = useState('');

  const { startDate, endDate } = useMemo(
    () => dateRangeForPreset(datePreset, customStart, customEnd),
    [datePreset, customStart, customEnd]
  );

  const isRoomOnlyPage = tableType === 'room';

  const fetchOrders = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    const params = {
      limit: 100,
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(isRoomOnlyPage ? { tableType: 'room' } : typeTab !== 'all' ? { scope: typeTab } : {}),
      startDate,
      endDate,
    };
    axios
      .get(`/restaurants/${restaurantId}/orders`, { params })
      .then(({ data }) => setOrders(Array.isArray(data) ? data : data.orders || []))
      .catch(() => setError('Failed to load orders'))
      .finally(() => setLoading(false));
  }, [restaurantId, statusFilter, isRoomOnlyPage, typeTab, startDate, endDate]);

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

  const printerType = restaurant?.settings?.printerType || 'none';

  const printLanEscpos = async (orderId, type) => {
    const key = `${orderId}-lan-${type}`;
    setPrintBusyKey(key);
    setError('');
    try {
      await axios.post(`/restaurants/${restaurantId}/orders/print`, { orderId, type });
    } catch (err) {
      setError(err.response?.data?.error || 'LAN print failed');
    } finally {
      setPrintBusyKey('');
    }
  };

  const printBluetoothEscpos = async (orderId, type) => {
    if (!isBluetoothSupported()) {
      setError('Web Bluetooth is not supported. Use Chrome or Edge, or switch to LAN printer in Settings.');
      return;
    }
    const key = `${orderId}-bt-${type}`;
    setPrintBusyKey(key);
    setError('');
    try {
      const { data } = await axios.get(`/restaurants/${restaurantId}/orders/${orderId}/receipt-escpos`, {
        params: { type },
        responseType: 'arraybuffer',
      });
      await printEscPosViaBluetooth(data);
    } catch (err) {
      const msg =
        err.response?.data?.error ||
        err.message ||
        (err.name === 'NotFoundError' ? 'No Bluetooth device selected' : 'Bluetooth print failed');
      setError(typeof msg === 'string' ? msg : 'Bluetooth print failed');
    } finally {
      setPrintBusyKey('');
    }
  };

  const printBrowserReceipt = (order, type) => {
    setError('');
    try {
      printOrderReceiptViaBrowser(order, restaurant, type);
    } catch (err) {
      setError(err.message || 'Print failed');
    }
  };

  const printUsbEscpos = async (orderId, type) => {
    if (!isWebUsbSupported()) {
      setError('WebUSB is not supported in this browser. Use Chrome or Edge over HTTPS, or switch printer type in Settings.');
      return;
    }
    const key = `${orderId}-usb-${type}`;
    setPrintBusyKey(key);
    setError('');
    try {
      const { data } = await axios.get(`/restaurants/${restaurantId}/orders/${orderId}/receipt-escpos`, {
        params: { type },
        responseType: 'arraybuffer',
      });
      await printEscPosViaUsb(data);
    } catch (err) {
      const msg =
        err.response?.data?.error ||
        err.message ||
        (err.name === 'NotFoundError' ? 'No USB device selected' : 'USB print failed');
      setError(typeof msg === 'string' ? msg : 'USB print failed');
    } finally {
      setPrintBusyKey('');
    }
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

      {!isRoomOnlyPage && (
        <>
          <div className="mb-4">
            <button
              type="button"
              onClick={() => setSummaryOpen((v) => !v)}
              className="text-sm font-medium text-primary-600 hover:text-primary-800"
            >
              {summaryOpen ? 'Hide summary' : 'Show summary'}
            </button>
            {summaryOpen && summary && (
              <Card className="mt-3">
                <div className="grid gap-3 text-sm sm:grid-cols-2">
                  <p><span className="text-gray-500">Orders:</span> <strong>{summary.totalOrders}</strong></p>
                  <p><span className="text-gray-500">Revenue:</span> <strong>₹{Number(summary.totalRevenue || 0).toFixed(2)}</strong></p>
                  <p><span className="text-gray-500">Avg order:</span> <strong>₹{Number(summary.avgOrderValue || 0).toFixed(2)}</strong></p>
                  <p>
                    <span className="text-gray-500">Top item:</span>{' '}
                    <strong>{summary.topItem ? `${summary.topItem.name} (${summary.topItem.quantity})` : '—'}</strong>
                  </p>
                </div>
                <p className="mt-2 text-xs text-gray-500">
                  Dine-in: {summary.countsByTab?.dine_in ?? 0} · Delivery: {summary.countsByTab?.delivery ?? 0} · Counter: {summary.countsByTab?.counter ?? 0} · Room: {summary.countsByTab?.room ?? 0}
                </p>
              </Card>
            )}
          </div>

          <div className="mb-4 flex flex-wrap gap-2 border-b border-gray-200 pb-2">
            {[
              { id: 'all', label: 'All' },
              { id: 'dine_in', label: 'Dine-in' },
              { id: 'delivery', label: 'Delivery' },
              { id: 'counter', label: 'Counter' },
              { id: 'room', label: 'Room service' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTypeTab(tab.id)}
                className={`rounded-full px-3 py-1.5 text-sm font-medium ${
                  typeTab === tab.id ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                }`}
              >
                {tab.label}
                {summary?.countsByTab && (
                  <span className="ml-1.5 opacity-90">
                    ({tab.id === 'all' ? summary.countsByTab.all : summary.countsByTab[tab.id] ?? 0})
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="mb-6 flex flex-wrap items-end gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-600">Date range</label>
              <select
                value={datePreset}
                onChange={(e) => setDatePreset(e.target.value)}
                className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                <option value="today">Today</option>
                <option value="yesterday">Yesterday</option>
                <option value="week">This week</option>
                <option value="month">This month</option>
                <option value="custom">Custom</option>
              </select>
            </div>
            {datePreset === 'custom' && (
              <>
                <Input type="date" label="From" value={customStart} onChange={(e) => setCustomStart(e.target.value)} className="w-auto" />
                <Input type="date" label="To" value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} className="w-auto" />
              </>
            )}
          </div>
        </>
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
                <span className="font-mono text-lg font-semibold text-gray-900">
                  {order.orderType === 'counter' && order.tokenNumber ? `Token #${order.tokenNumber}` : `#${order.orderNumber}`}
                </span>
                <div className="flex flex-wrap gap-2">
                  <Badge variant="neutral">{order.orderType?.replace(/_/g, ' ')}</Badge>
                  {order.isTakeaway && <Badge variant="warning">Takeaway</Badge>}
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
                {printerType === 'lan' && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!!printBusyKey}
                      loading={printBusyKey === `${order._id}-lan-order`}
                      onClick={() => printLanEscpos(order._id, 'order')}
                    >
                      Print receipt
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!!printBusyKey}
                      loading={printBusyKey === `${order._id}-lan-bill`}
                      onClick={() => printLanEscpos(order._id, 'bill')}
                    >
                      Print bill
                    </Button>
                  </>
                )}
                {printerType === 'browser' && (
                  <>
                    <Button variant="outline" size="sm" onClick={() => printBrowserReceipt(order, 'order')}>
                      Print receipt
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => printBrowserReceipt(order, 'bill')}>
                      Print bill
                    </Button>
                  </>
                )}
                {printerType === 'usb' && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!!printBusyKey}
                      loading={printBusyKey === `${order._id}-usb-order`}
                      onClick={() => printUsbEscpos(order._id, 'order')}
                    >
                      Print receipt (USB)
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!!printBusyKey}
                      loading={printBusyKey === `${order._id}-usb-bill`}
                      onClick={() => printUsbEscpos(order._id, 'bill')}
                    >
                      Print bill (USB)
                    </Button>
                  </>
                )}
                {printerType === 'local' && (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!!printBusyKey}
                      loading={printBusyKey === `${order._id}-bt-order`}
                      onClick={() => printBluetoothEscpos(order._id, 'order')}
                    >
                      Print receipt (Bluetooth)
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!!printBusyKey}
                      loading={printBusyKey === `${order._id}-bt-bill`}
                      onClick={() => printBluetoothEscpos(order._id, 'bill')}
                    >
                      Print bill (Bluetooth)
                    </Button>
                  </>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
