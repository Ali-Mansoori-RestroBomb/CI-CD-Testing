# Orders Overhaul + Customer Module Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the broken Orders page with a hybrid table/card layout, proper pagination, search, and working summary — then build a full Customer module for owners to view/manage their customer data.

**Architecture:** Part 1 rewrites OrdersPage.jsx as a hybrid table/card view with an OrderDetailDrawer, adding minor backend support for pagination and search in the existing order controller. Part 2 adds a new Customer backend (controller + routes + model enhancements) and frontend (CustomersPage + CustomerDetailDrawer) following existing patterns.

**Tech Stack:** React, Tailwind CSS, Zustand, Express, Mongoose, existing UI components (Card, Button, Badge, PageHeader, EmptyState, SkeletonCard)

---

## File Structure

### Part 1: Orders Page Overhaul

| File | Action | Responsibility |
|------|--------|---------------|
| `server/src/controllers/order.controller.js` | Modify (lines 1138-1199) | Add `skip`, `search`, total count to `listOrders` |
| `client/src/pages/owner/OrdersPage.jsx` | Rewrite | Hybrid table/card orders page with pagination, search, summary |
| `client/src/pages/owner/OrderDetailDrawer.jsx` | Create | Right-side drawer showing full order detail |

### Part 2: Customer Module

| File | Action | Responsibility |
|------|--------|---------------|
| `server/src/models/Customer.js` | Modify | Add `tags`, `notes`, `totalSpend` fields |
| `server/src/controllers/customer.controller.js` | Create | List, detail, update, notes, export endpoints |
| `server/src/routes/customer.routes.js` | Create | Mount customer routes with auth |
| `server/src/app.js` | Modify (line ~193) | Mount customer routes |
| `client/src/pages/owner/CustomersPage.jsx` | Create | Customer list page with search, filters, pagination |
| `client/src/pages/owner/CustomerDetailDrawer.jsx` | Create | Customer detail drawer with orders, notes, tags |
| `client/src/layouts/OwnerLayout.jsx` | Modify (line ~57-62) | Add "Customers" nav link in Guests section |
| `client/src/App.jsx` | Modify (line ~88) | Add `/customers` route |

---

## Task 1: Add pagination and search to listOrders backend

**Files:**
- Modify: `server/src/controllers/order.controller.js:1138-1199`

- [ ] **Step 1: Add `skip`, `search`, and total count to `listOrders`**

Open `server/src/controllers/order.controller.js` and find the `listOrders` function at line 1138. Replace the query param destructuring and the query execution section:

Find this block (line 1141):
```javascript
const { status, limit = 50, view, tableType, station, scope: scopeFromQuery, orderType, startDate, endDate } =
      req.query;
```

Replace with:
```javascript
const { status, limit = 25, skip = 0, search, view, tableType, station, scope: scopeFromQuery, orderType, startDate, endDate } =
      req.query;
```

Then find this block (lines 1172-1175):
```javascript
    let orders = await Order.find(filter)
      .sort({ createdAt: -1 })
      .limit(Math.min(Number(limit) || 50, 100))
      .lean();
```

Replace with:
```javascript
    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(escaped, 'i');
      filter.$or = [
        { customerName: re },
        { customerPhone: re },
        { orderNumber: re },
      ];
    }

    const parsedLimit = Math.min(Number(limit) || 25, 100);
    const parsedSkip = Math.max(Number(skip) || 0, 0);

    const [orders_raw, total] = await Promise.all([
      Order.find(filter)
        .sort({ createdAt: -1 })
        .skip(parsedSkip)
        .limit(parsedLimit)
        .lean(),
      Order.countDocuments(filter),
    ]);
    let orders = orders_raw;
```

Then find the final `res.json(orders)` at line 1199 and replace with:
```javascript
    res.json({ orders, total });
```

Also update the cafe kitchen early return at line 1196. Find:
```javascript
        return res.json({ orders, ...cafeMakeNext });
```
Replace with:
```javascript
        return res.json({ orders, total, ...cafeMakeNext });
```

- [ ] **Step 2: Verify server starts without errors**

Run:
```bash
cd server && node --check server.js
```
Expected: No syntax errors.

- [ ] **Step 3: Commit**

```bash
git add server/src/controllers/order.controller.js
git commit -m "feat(orders): add pagination (skip), search, and total count to listOrders API"
```

---

## Task 2: Create OrderDetailDrawer component

**Files:**
- Create: `client/src/pages/owner/OrderDetailDrawer.jsx`

- [ ] **Step 1: Create the OrderDetailDrawer**

```jsx
import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import Badge from '../../components/ui/Badge.jsx';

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
            {e.time ? new Date(e.time).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—'}
          </span>
        </div>
      ))}
    </div>
  );
}

export default function OrderDetailDrawer({ order, onClose, onStatusUpdate, onAssignRider, riders, printerActions }) {
  if (!order) return null;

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
              {order.orderType === 'delivery' ? 'Delivery Details' : order.tableType === 'room' ? 'Room Details' : 'Table Details'}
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
              {order.items?.map((item, i) => (
                <div key={i} className="flex items-start justify-between px-4 py-3">
                  <div className="flex-1">
                    <p className="text-sm font-medium text-gray-900">{item.quantity}x {item.name}</p>
                    {item.variant && <p className="text-[12px] text-gray-400">{item.variant}</p>}
                    {item.modifiers?.length > 0 && (
                      <p className="text-[12px] text-gray-400">
                        {item.modifiers.map((m) => m.name || m).join(', ')}
                      </p>
                    )}
                    {item.specialInstructions && (
                      <p className="text-[12px] italic text-amber-600">"{item.specialInstructions}"</p>
                    )}
                  </div>
                  <span className="text-sm font-medium text-gray-700">₹{item.price * item.quantity}</span>
                </div>
              ))}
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
          </div>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/pages/owner/OrderDetailDrawer.jsx
git commit -m "feat(orders): create OrderDetailDrawer component"
```

---

## Task 3: Rewrite OrdersPage with hybrid table/card layout

**Files:**
- Rewrite: `client/src/pages/owner/OrdersPage.jsx`

- [ ] **Step 1: Rewrite the full OrdersPage**

Replace the entire contents of `client/src/pages/owner/OrdersPage.jsx` with:

```jsx
import { useState, useEffect, useCallback, useMemo } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { useSocket } from '../../hooks/useSocket.js';
import { getLabels } from '../../utils/labels.js';
import Badge from '../../components/ui/Badge.jsx';
import Alert from '../../components/ui/Alert.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import { SkeletonCard } from '../../components/ui/Skeleton.jsx';
import { IconOrders } from '../../components/icons/index.jsx';
import { isBluetoothSupported, printEscPosViaBluetooth } from '../../services/bluetoothPrinter.js';
import { isWebUsbSupported, printEscPosViaUsb } from '../../services/webUsbPrinter.js';
import { printOrderReceiptViaBrowser } from '../../services/browserPrinter.js';
import OrderDetailDrawer from './OrderDetailDrawer.jsx';

const PAGE_SIZE = 25;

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

export const ROOM_ORDERS_STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'pending_approval', label: 'Pending approval' },
  { value: 'rejected', label: 'Rejected' },
  ...getStatusOptions({ received: 'Received', preparing: 'Preparing', served: 'Served' }).slice(1),
];

const STATUS_COLORS = {
  pending_approval: 'warning', rejected: 'danger', payment_pending: 'warning',
  received: 'info', preparing: 'warning', ready: 'success',
  served: 'neutral', out_for_delivery: 'info', delivered: 'success', cancelled: 'danger',
};

const NEXT_STATUS = {
  received: 'preparing',
  preparing: 'ready',
};

function dateRangeForPreset(preset, customStart, customEnd) {
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (dt) => `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
  if (preset === 'today') { const t = new Date(y, m, d); return { start: iso(t), end: iso(t) }; }
  if (preset === 'yesterday') { const t = new Date(y, m, d - 1); return { start: iso(t), end: iso(t) }; }
  if (preset === 'week') {
    const day = now.getDay(); const off = day === 0 ? -6 : 1 - day;
    return { start: iso(new Date(y, m, d + off)), end: iso(now) };
  }
  if (preset === 'month') return { start: iso(new Date(y, m, 1)), end: iso(now) };
  if (preset === 'custom' && customStart && customEnd) return { start: customStart.slice(0, 10), end: customEnd.slice(0, 10) };
  return { start: iso(new Date(y, m, d)), end: iso(new Date(y, m, d)) };
}

function truncateItems(items, max = 3) {
  if (!items?.length) return '—';
  const shown = items.slice(0, max).map((it) => `${it.name}${it.quantity > 1 ? ` ×${it.quantity}` : ''}`);
  const rest = items.length - max;
  return shown.join(', ') + (rest > 0 ? `, +${rest} more` : '');
}

function getOrderContext(order, labels) {
  if (order.orderType === 'delivery') {
    const addr = order.delivery?.address;
    return `Delivery${addr ? ` · ${addr.length > 30 ? addr.slice(0, 30) + '…' : addr}` : ''}`;
  }
  if (order.tableType === 'room') return `Room ${order.tableNumber}`;
  if (order.orderType === 'counter') return `Counter${order.isTakeaway ? ' · Takeaway' : ''}`;
  return `${labels.table} ${order.tableNumber} · Dine-in`;
}

function getNextAction(order) {
  if (order.status === 'received') return { label: 'Start prep', next: 'preparing' };
  if (order.status === 'preparing') return { label: 'Ready ✓', next: 'ready' };
  if (order.status === 'ready' && (order.orderType === 'dine_in' || order.orderType === 'counter'))
    return { label: 'Served ✓', next: 'served' };
  if (order.status === 'ready' && order.orderType === 'delivery' && order.delivery?.riderId)
    return { label: 'Out for delivery', next: 'out_for_delivery' };
  if (order.status === 'out_for_delivery') return { label: 'Delivered ✓', next: 'delivered' };
  return null;
}

export default function OrdersPage({ tableType, statusOptions, title = 'Orders', description = 'View and manage orders. Assign riders to delivery orders.' }) {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;
  const labels = getLabels(restaurant?.segment);
  const resolvedStatusOptions = statusOptions || getStatusOptions(labels);
  const socket = useSocket();

  const [orders, setOrders] = useState([]);
  const [total, setTotal] = useState(0);
  const [riders, setRiders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [typeTab, setTypeTab] = useState('all');
  const [datePreset, setDatePreset] = useState('today');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summary, setSummary] = useState(null);
  const [viewMode, setViewMode] = useState('table');
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [printBusyKey, setPrintBusyKey] = useState('');

  const isRoomOnlyPage = tableType === 'room';

  const { startDate, endDate } = useMemo(
    () => dateRangeForPreset(datePreset, customStart, customEnd),
    [datePreset, customStart, customEnd]
  );

  const fetchOrders = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    const params = {
      limit: PAGE_SIZE,
      skip: page * PAGE_SIZE,
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(isRoomOnlyPage ? { tableType: 'room' } : typeTab !== 'all' ? { scope: typeTab } : {}),
      ...(search ? { search } : {}),
      startDate, endDate,
    };
    axios.get(`/restaurants/${restaurantId}/orders`, { params })
      .then(({ data }) => {
        if (Array.isArray(data)) { setOrders(data); setTotal(data.length); }
        else { setOrders(data.orders || []); setTotal(data.total || 0); }
      })
      .catch(() => setError('Failed to load orders'))
      .finally(() => setLoading(false));
  }, [restaurantId, statusFilter, isRoomOnlyPage, typeTab, startDate, endDate, search, page]);

  const fetchSummary = useCallback(() => {
    if (!restaurantId || isRoomOnlyPage) return;
    axios.get(`/restaurants/${restaurantId}/orders/summary`, { params: { startDate, endDate } })
      .then(({ data }) => setSummary(data))
      .catch(() => {});
  }, [restaurantId, startDate, endDate, isRoomOnlyPage]);

  const fetchRiders = useCallback(() => {
    if (!restaurantId) return;
    axios.get(`/restaurants/${restaurantId}/riders`, { params: { active: 'true' } })
      .then(({ data }) => setRiders(data))
      .catch(() => {});
  }, [restaurantId]);

  useEffect(() => { fetchOrders(); }, [fetchOrders]);
  useEffect(() => { fetchSummary(); }, [fetchSummary]);
  useEffect(() => { fetchRiders(); }, [fetchRiders]);

  useEffect(() => {
    if (!socket || !restaurantId) return;
    const refresh = () => { fetchOrders(); fetchSummary(); };
    socket.on('order:new', refresh);
    socket.on('order:updated', refresh);
    return () => { socket.off('order:new', refresh); socket.off('order:updated', refresh); };
  }, [socket, restaurantId, fetchOrders, fetchSummary]);

  // Reset page when filters change
  useEffect(() => { setPage(0); }, [statusFilter, typeTab, datePreset, customStart, customEnd, search]);

  const updateStatus = (orderId, status) => {
    axios.patch(`/restaurants/${restaurantId}/orders/${orderId}/status`, { status })
      .then(() => { fetchOrders(); fetchSummary(); })
      .catch((err) => setError(err.response?.data?.error || 'Update failed'));
  };

  const assignRider = (orderId, riderId) => {
    if (!riderId) return;
    axios.patch(`/restaurants/${restaurantId}/orders/${orderId}/assign-rider`, { riderId })
      .then(() => fetchOrders())
      .catch((err) => setError(err.response?.data?.error || 'Assign failed'));
  };

  const printerType = restaurant?.settings?.printerType || 'none';

  const printLanEscpos = async (orderId, type) => {
    const key = `${orderId}-lan-${type}`;
    setPrintBusyKey(key); setError('');
    try { await axios.post(`/restaurants/${restaurantId}/orders/print`, { orderId, type }); }
    catch (err) { setError(err.response?.data?.error || 'LAN print failed'); }
    finally { setPrintBusyKey(''); }
  };

  const printBluetoothEscpos = async (orderId, type) => {
    if (!isBluetoothSupported()) { setError('Web Bluetooth not supported. Use Chrome/Edge.'); return; }
    const key = `${orderId}-bt-${type}`;
    setPrintBusyKey(key); setError('');
    try {
      const { data } = await axios.get(`/restaurants/${restaurantId}/orders/${orderId}/receipt-escpos`, { params: { type }, responseType: 'arraybuffer' });
      await printEscPosViaBluetooth(data);
    } catch (err) { setError(typeof err.response?.data?.error === 'string' ? err.response.data.error : 'Bluetooth print failed'); }
    finally { setPrintBusyKey(''); }
  };

  const printUsbEscpos = async (orderId, type) => {
    if (!isWebUsbSupported()) { setError('WebUSB not supported. Use Chrome/Edge over HTTPS.'); return; }
    const key = `${orderId}-usb-${type}`;
    setPrintBusyKey(key); setError('');
    try {
      const { data } = await axios.get(`/restaurants/${restaurantId}/orders/${orderId}/receipt-escpos`, { params: { type }, responseType: 'arraybuffer' });
      await printEscPosViaUsb(data);
    } catch (err) { setError(typeof err.response?.data?.error === 'string' ? err.response.data.error : 'USB print failed'); }
    finally { setPrintBusyKey(''); }
  };

  const printBrowserReceipt = (order, type) => {
    setError('');
    try { printOrderReceiptViaBrowser(order, restaurant, type); }
    catch (err) { setError(err.message || 'Print failed'); }
  };

  const renderPrintButtons = (order) => {
    if (printerType === 'none') return null;
    const buttons = [];
    const addBtn = (label, handler, key) => buttons.push(
      <button key={key} disabled={!!printBusyKey} onClick={(e) => { e.stopPropagation(); handler(); }}
        className="rounded-full bg-black/[0.04] px-3 py-1 text-[11px] font-medium text-gray-500 transition hover:bg-black/[0.06] disabled:opacity-50">
        {printBusyKey === key ? 'Printing…' : label}
      </button>
    );
    if (printerType === 'lan') {
      addBtn('Print receipt', () => printLanEscpos(order._id, 'order'), `${order._id}-lan-order`);
      addBtn('Print bill', () => printLanEscpos(order._id, 'bill'), `${order._id}-lan-bill`);
    } else if (printerType === 'browser') {
      addBtn('Print receipt', () => printBrowserReceipt(order, 'order'), `${order._id}-br-order`);
      addBtn('Print bill', () => printBrowserReceipt(order, 'bill'), `${order._id}-br-bill`);
    } else if (printerType === 'usb') {
      addBtn('Print (USB)', () => printUsbEscpos(order._id, 'order'), `${order._id}-usb-order`);
    } else if (printerType === 'local') {
      addBtn('Print (BT)', () => printBluetoothEscpos(order._id, 'order'), `${order._id}-bt-order`);
    }
    return buttons;
  };

  const totalPages = Math.ceil(total / PAGE_SIZE);

  return (
    <div className="min-h-screen px-8 py-8 lg:px-12 lg:py-10">
      {/* Header */}
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight text-gray-900">{title}</h1>
          <p className="mt-1 text-[15px] text-gray-400">{loading ? 'Loading…' : `${total} order${total !== 1 ? 's' : ''}`}</p>
        </div>
        <div className="flex items-center gap-3">
          {/* Search */}
          <div className="relative">
            <input
              type="text"
              placeholder="Search orders…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-9 w-56 rounded-full bg-black/[0.04] pl-9 pr-3 text-[13px] text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
            />
            <svg className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
              <path strokeLinecap="round" d="M21 21l-4.35-4.35M11 19a8 8 0 100-16 8 8 0 000 16z" />
            </svg>
          </div>
          {/* View toggle */}
          {!isRoomOnlyPage && (
            <div className="flex overflow-hidden rounded-lg border border-gray-200">
              <button onClick={() => setViewMode('table')}
                className={`px-3 py-1.5 text-[12px] font-medium ${viewMode === 'table' ? 'bg-gray-900 text-white' : 'bg-white text-gray-500 hover:bg-gray-50'}`}>
                Table
              </button>
              <button onClick={() => setViewMode('card')}
                className={`px-3 py-1.5 text-[12px] font-medium ${viewMode === 'card' ? 'bg-gray-900 text-white' : 'bg-white text-gray-500 hover:bg-gray-50'}`}>
                Cards
              </button>
            </div>
          )}
        </div>
      </div>

      {error && <Alert variant="error" className="mt-4">{error}</Alert>}

      {/* Summary */}
      {!isRoomOnlyPage && (
        <div className="mt-4">
          <button type="button" onClick={() => setSummaryOpen((v) => !v)}
            className="text-sm font-medium text-primary-600 hover:text-primary-800">
            {summaryOpen ? 'Hide summary' : 'Show summary'}
          </button>
          {summaryOpen && summary && (
            <div className="mt-3 grid grid-cols-2 gap-4 lg:grid-cols-5">
              {[
                { label: 'Total Orders', value: summary.totalOrders },
                { label: 'Revenue', value: `₹${Number(summary.totalRevenue || 0).toLocaleString('en-IN')}` },
                { label: 'Avg Order', value: `₹${Number(summary.avgOrderValue || 0).toFixed(0)}` },
                { label: 'Top Item', value: summary.topItem ? `${summary.topItem.name} (${summary.topItem.quantity})` : '—' },
              ].map((m) => (
                <div key={m.label} className="rounded-2xl bg-white p-4 shadow-sm">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-gray-400">{m.label}</p>
                  <p className="mt-1 text-xl font-semibold text-gray-900">{m.value}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tabs */}
      {!isRoomOnlyPage && (
        <div className="mt-4 flex flex-wrap gap-2">
          {[
            { id: 'all', label: 'All' },
            { id: 'dine_in', label: 'Dine-in' },
            { id: 'delivery', label: 'Delivery' },
            { id: 'counter', label: 'Counter' },
            { id: 'room', label: 'Room service' },
          ].map((tab) => (
            <button key={tab.id} type="button" onClick={() => setTypeTab(tab.id)}
              className={`rounded-full px-3 py-1.5 text-[13px] font-medium transition ${
                typeTab === tab.id ? 'bg-gray-900 text-white' : 'bg-black/[0.04] text-gray-500 hover:bg-black/[0.06]'
              }`}>
              {tab.label}
              <span className="ml-1.5 opacity-80">
                ({tab.id === 'all' ? (summary?.countsByTab?.all ?? '—') : (summary?.countsByTab?.[tab.id] ?? '—')})
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Filters row */}
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <select value={datePreset} onChange={(e) => setDatePreset(e.target.value)}
          className="h-9 rounded-full bg-black/[0.04] px-3 pr-7 text-[13px] font-medium text-gray-500 focus:outline-none"
          style={{ appearance: 'none', backgroundImage: `url("data:image/svg+xml,%3Csvg width='10' height='6' viewBox='0 0 10 6' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1L5 5L9 1' stroke='%239CA3AF' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`, backgroundRepeat: 'no-repeat', backgroundPosition: 'right 10px center' }}>
          <option value="today">Today</option>
          <option value="yesterday">Yesterday</option>
          <option value="week">This week</option>
          <option value="month">This month</option>
          <option value="custom">Custom</option>
        </select>
        {datePreset === 'custom' && (
          <>
            <input type="date" value={customStart} onChange={(e) => setCustomStart(e.target.value)}
              className="h-9 rounded-lg border border-gray-200 bg-white px-3 text-[13px] text-gray-700 focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
            <input type="date" value={customEnd} onChange={(e) => setCustomEnd(e.target.value)}
              className="h-9 rounded-lg border border-gray-200 bg-white px-3 text-[13px] text-gray-700 focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
          </>
        )}
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}
          className="h-9 rounded-full bg-black/[0.04] px-3 pr-7 text-[13px] font-medium text-gray-500 focus:outline-none"
          style={{ appearance: 'none', backgroundImage: `url("data:image/svg+xml,%3Csvg width='10' height='6' viewBox='0 0 10 6' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1L5 5L9 1' stroke='%239CA3AF' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`, backgroundRepeat: 'no-repeat', backgroundPosition: 'right 10px center' }}>
          {resolvedStatusOptions.map((opt) => (
            <option key={opt.value || 'all'} value={opt.value}>{opt.label}</option>
          ))}
        </select>
      </div>

      {/* Content */}
      <div className="mt-6">
        {loading ? (
          <div className="space-y-4">
            {[1, 2, 3, 4].map((i) => <SkeletonCard key={i} />)}
          </div>
        ) : orders.length === 0 ? (
          <EmptyState icon={<IconOrders />} title="No orders yet" description="New orders will appear here when customers place them." />
        ) : viewMode === 'table' ? (
          /* TABLE VIEW */
          <div className="overflow-x-auto rounded-2xl bg-white shadow-sm">
            <table className="w-full">
              <thead>
                <tr className="border-b border-gray-100 bg-gray-50/50">
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Order #</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Customer</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Items</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Total</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Status</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {orders.map((order) => {
                  const action = getNextAction(order);
                  return (
                    <tr key={order._id} onClick={() => setSelectedOrder(order)}
                      className="cursor-pointer transition hover:bg-gray-50/50">
                      <td className="px-4 py-3">
                        <span className="font-mono text-sm font-semibold text-gray-900">
                          {order.orderType === 'counter' && order.tokenNumber ? `Token #${order.tokenNumber}` : `#${order.orderNumber}`}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-sm font-medium text-gray-900">{order.customerName || '—'}</p>
                        <p className="text-[12px] text-gray-400">{getOrderContext(order, labels)}</p>
                      </td>
                      <td className="max-w-[200px] px-4 py-3">
                        <p className="truncate text-[12px] text-gray-500">{truncateItems(order.items)}</p>
                      </td>
                      <td className="px-4 py-3">
                        <span className="text-sm font-semibold text-gray-900">₹{order.total}</span>
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={STATUS_COLORS[order.status] || 'neutral'}>
                          {order.status?.replace(/_/g, ' ')}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                          {action && (
                            <button onClick={() => updateStatus(order._id, action.next)}
                              className="rounded-full bg-gray-900 px-3 py-1 text-[11px] font-medium text-white transition hover:bg-gray-800">
                              {action.label}
                            </button>
                          )}
                          {order.orderType === 'delivery' && !order.delivery?.riderId &&
                            ['received', 'preparing', 'ready'].includes(order.status) && (
                            <select
                              className="rounded-full bg-black/[0.04] px-2 py-1 text-[11px] text-gray-500"
                              onChange={(e) => assignRider(order._id, e.target.value)}
                              defaultValue="">
                              <option value="">Assign rider</option>
                              {riders.map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}
                            </select>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          /* CARD VIEW */
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {orders.map((order) => {
              const action = getNextAction(order);
              return (
                <div key={order._id} onClick={() => setSelectedOrder(order)}
                  className="cursor-pointer rounded-2xl bg-white p-4 shadow-sm transition hover:shadow-md">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-sm font-semibold text-gray-900">
                      {order.orderType === 'counter' && order.tokenNumber ? `Token #${order.tokenNumber}` : `#${order.orderNumber}`}
                    </span>
                    <Badge variant={STATUS_COLORS[order.status] || 'neutral'}>
                      {order.status?.replace(/_/g, ' ')}
                    </Badge>
                  </div>
                  <p className="mt-2 text-sm font-medium text-gray-900">{order.customerName || '—'}</p>
                  <p className="text-[12px] text-gray-400">{getOrderContext(order, labels)}</p>
                  <p className="mt-2 truncate text-[12px] text-gray-500">{truncateItems(order.items)}</p>
                  <div className="mt-3 flex items-center justify-between">
                    <span className="text-sm font-semibold text-gray-900">₹{order.total}</span>
                    <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
                      {action && (
                        <button onClick={() => updateStatus(order._id, action.next)}
                          className="rounded-full bg-gray-900 px-3 py-1 text-[11px] font-medium text-white transition hover:bg-gray-800">
                          {action.label}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="mt-6 flex items-center justify-between">
          <span className="text-[13px] text-gray-400">
            Showing {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, total)} of {total}
          </span>
          <div className="flex gap-1">
            <button onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0}
              className="rounded-lg bg-black/[0.04] px-3 py-1.5 text-[12px] font-medium text-gray-500 transition hover:bg-black/[0.06] disabled:opacity-40">
              ← Prev
            </button>
            {Array.from({ length: Math.min(totalPages, 5) }, (_, i) => {
              const pageNum = totalPages <= 5 ? i : Math.max(0, Math.min(page - 2, totalPages - 5)) + i;
              return (
                <button key={pageNum} onClick={() => setPage(pageNum)}
                  className={`rounded-lg px-3 py-1.5 text-[12px] font-medium transition ${
                    page === pageNum ? 'bg-gray-900 text-white' : 'bg-black/[0.04] text-gray-500 hover:bg-black/[0.06]'
                  }`}>
                  {pageNum + 1}
                </button>
              );
            })}
            <button onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))} disabled={page >= totalPages - 1}
              className="rounded-lg bg-black/[0.04] px-3 py-1.5 text-[12px] font-medium text-gray-500 transition hover:bg-black/[0.06] disabled:opacity-40">
              Next →
            </button>
          </div>
        </div>
      )}

      {/* Order detail drawer */}
      {selectedOrder && (
        <OrderDetailDrawer
          order={selectedOrder}
          onClose={() => setSelectedOrder(null)}
          onStatusUpdate={(orderId, status) => { updateStatus(orderId, status); setSelectedOrder(null); }}
          onAssignRider={(orderId, riderId) => { assignRider(orderId, riderId); setSelectedOrder(null); }}
          riders={riders}
          printerActions={(order) => renderPrintButtons(order)}
        />
      )}
    </div>
  );
}
```

- [ ] **Step 2: Verify the dev server compiles without errors**

Run:
```bash
cd client && npx vite build --mode development 2>&1 | head -20
```
Expected: No import errors or compilation failures.

- [ ] **Step 3: Commit**

```bash
git add client/src/pages/owner/OrdersPage.jsx
git commit -m "feat(orders): rewrite OrdersPage with hybrid table/card layout, pagination, search, summary"
```

---

## Task 4: Update Customer model with tags, notes, totalSpend

**Files:**
- Modify: `server/src/models/Customer.js`

- [ ] **Step 1: Add new fields to Customer schema**

Open `server/src/models/Customer.js`. Find the schema definition (line 10-20) and add the new fields after `lastOrderId`:

```javascript
const CustomerSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    phone: { type: String, required: true },
    name: { type: String, default: '' },
    firstSeenAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
    orderCount: { type: Number, default: 0 },
    lastOrderAt: { type: Date },
    lastOrderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    totalSpend: { type: Number, default: 0 },
    tags: { type: [String], default: [] },
    notes: [
      {
        body: { type: String, required: true },
        addedBy: { type: Schema.Types.ObjectId, ref: 'Staff' },
        addedByName: { type: String },
        timestamp: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true }
);
```

- [ ] **Step 2: Verify server starts**

Run:
```bash
cd server && node --check server.js
```
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add server/src/models/Customer.js
git commit -m "feat(customer): add tags, notes, totalSpend fields to Customer model"
```

---

## Task 5: Create customer controller

**Files:**
- Create: `server/src/controllers/customer.controller.js`

- [ ] **Step 1: Create the customer controller**

```javascript
import Customer from '../models/Customer.js';
import Order from '../models/Order.js';

function computeSegment(customer) {
  if (!customer.lastSeenAt || (Date.now() - new Date(customer.lastSeenAt).getTime()) > 60 * 24 * 60 * 60 * 1000) return 'churned';
  if (customer.orderCount >= 6) return 'vip';
  if (customer.orderCount >= 2) return 'regular';
  return 'new';
}

const SEGMENT_FILTERS = {
  new: (q) => { q.orderCount = 1; },
  regular: (q) => { q.orderCount = { $gte: 2, $lte: 5 }; },
  vip: (q) => { q.orderCount = { $gte: 6 }; },
  churned: (q) => { q.lastSeenAt = { $lt: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000) }; },
};

export async function listCustomers(req, res, next) {
  try {
    const restaurantId = req.params.restaurantId;
    const { page = 1, limit = 25, search, sort = 'lastSeenAt', order = 'desc', segment, tag } = req.query;

    const filter = { restaurantId };

    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(escaped, 'i');
      filter.$or = [{ name: re }, { phone: re }];
    }

    if (segment && SEGMENT_FILTERS[segment]) {
      SEGMENT_FILTERS[segment](filter);
    }

    if (tag) {
      filter.tags = tag;
    }

    const parsedLimit = Math.min(Number(limit) || 25, 100);
    const skip = (Math.max(Number(page) || 1, 1) - 1) * parsedLimit;
    const sortDir = order === 'asc' ? 1 : -1;
    const allowedSorts = ['lastSeenAt', 'orderCount', 'totalSpend', 'name', 'firstSeenAt'];
    const sortField = allowedSorts.includes(sort) ? sort : 'lastSeenAt';

    const [customers, total] = await Promise.all([
      Customer.find(filter).sort({ [sortField]: sortDir }).skip(skip).limit(parsedLimit).lean(),
      Customer.countDocuments(filter),
    ]);

    const enriched = customers.map((c) => ({ ...c, segment: computeSegment(c) }));

    // Compute summary counts
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const churned60 = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);

    const [totalAll, newThisMonth, vipCount, churnedCount] = await Promise.all([
      Customer.countDocuments({ restaurantId }),
      Customer.countDocuments({ restaurantId, firstSeenAt: { $gte: monthStart } }),
      Customer.countDocuments({ restaurantId, orderCount: { $gte: 6 } }),
      Customer.countDocuments({ restaurantId, lastSeenAt: { $lt: churned60 } }),
    ]);

    res.json({
      customers: enriched,
      total,
      page: Math.floor(skip / parsedLimit) + 1,
      pages: Math.ceil(total / parsedLimit),
      summary: { total: totalAll, newThisMonth, vip: vipCount, churned: churnedCount },
    });
  } catch (err) {
    next(err);
  }
}

export async function getCustomerDetail(req, res, next) {
  try {
    const { restaurantId, customerId } = req.params;

    const customer = await Customer.findOne({ _id: customerId, restaurantId }).lean();
    if (!customer) return res.status(404).json({ error: 'Customer not found' });

    const orders = await Order.find({ customerId, restaurantId })
      .sort({ createdAt: -1 })
      .limit(20)
      .select('orderNumber tokenNumber orderType tableNumber status total items createdAt paymentMethod')
      .lean();

    // Favorite items: top 5 by frequency across all orders
    const itemFreq = {};
    const allOrders = await Order.find({ customerId, restaurantId, status: { $in: ['received', 'preparing', 'ready', 'served', 'delivered'] } })
      .select('items')
      .lean();
    for (const o of allOrders) {
      for (const item of (o.items || [])) {
        const key = item.name;
        if (!itemFreq[key]) itemFreq[key] = { name: key, count: 0 };
        itemFreq[key].count += item.quantity || 1;
      }
    }
    const favoriteItems = Object.values(itemFreq).sort((a, b) => b.count - a.count).slice(0, 5);

    const totalSpend = allOrders.reduce((sum, o) => sum + (o.items || []).reduce((s, it) => s + (it.price || 0) * (it.quantity || 1), 0), 0);
    const avgOrderValue = customer.orderCount ? Math.round(totalSpend / customer.orderCount) : 0;
    const daysSinceLastVisit = customer.lastSeenAt
      ? Math.floor((Date.now() - new Date(customer.lastSeenAt).getTime()) / (24 * 60 * 60 * 1000))
      : null;

    res.json({
      customer: { ...customer, segment: computeSegment(customer) },
      orders,
      favoriteItems,
      stats: {
        totalOrders: customer.orderCount,
        totalSpend: customer.totalSpend || totalSpend,
        avgOrderValue,
        daysSinceLastVisit,
      },
    });
  } catch (err) {
    next(err);
  }
}

export async function updateCustomer(req, res, next) {
  try {
    const { restaurantId, customerId } = req.params;
    const { tags } = req.body;

    const customer = await Customer.findOneAndUpdate(
      { _id: customerId, restaurantId },
      { $set: { tags: tags || [] } },
      { new: true }
    ).lean();

    if (!customer) return res.status(404).json({ error: 'Customer not found' });
    res.json({ ...customer, segment: computeSegment(customer) });
  } catch (err) {
    next(err);
  }
}

export async function addCustomerNote(req, res, next) {
  try {
    const { restaurantId, customerId } = req.params;
    const { body } = req.body;
    if (!body?.trim()) return res.status(400).json({ error: 'Note body is required' });

    const customer = await Customer.findOneAndUpdate(
      { _id: customerId, restaurantId },
      {
        $push: {
          notes: {
            body: body.trim(),
            addedBy: req.user.id,
            addedByName: req.user.name || req.user.email,
            timestamp: new Date(),
          },
        },
      },
      { new: true }
    ).lean();

    if (!customer) return res.status(404).json({ error: 'Customer not found' });
    res.json({ ...customer, segment: computeSegment(customer) });
  } catch (err) {
    next(err);
  }
}

export async function exportCustomers(req, res, next) {
  try {
    const restaurantId = req.params.restaurantId;
    const customers = await Customer.find({ restaurantId }).sort({ lastSeenAt: -1 }).lean();

    const header = 'Name,Phone,Orders,Total Spend,Last Visit,Segment,Tags\n';
    const rows = customers.map((c) => {
      const seg = computeSegment(c);
      const lastVisit = c.lastSeenAt ? new Date(c.lastSeenAt).toLocaleDateString('en-IN') : '';
      const tags = (c.tags || []).join('; ');
      return `"${(c.name || '').replace(/"/g, '""')}","${c.phone}",${c.orderCount},${c.totalSpend || 0},"${lastVisit}","${seg}","${tags}"`;
    }).join('\n');

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename=customers.csv');
    res.send(header + rows);
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 2: Commit**

```bash
git add server/src/controllers/customer.controller.js
git commit -m "feat(customer): create customer controller with list, detail, update, notes, export"
```

---

## Task 6: Create customer routes and mount in app.js

**Files:**
- Create: `server/src/routes/customer.routes.js`
- Modify: `server/src/app.js`

- [ ] **Step 1: Create customer routes**

```javascript
import express from 'express';
import { requireOwnerOrManager } from '../middleware/auth.middleware.js';
import { requireActivePlan } from '../middleware/planFeatures.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as customerController from '../controllers/customer.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId', 'customerId'));

router.get('/:restaurantId/customers', requireOwnerOrManager, requireActivePlan, customerController.listCustomers);
router.get('/:restaurantId/customers/export', requireOwnerOrManager, requireActivePlan, customerController.exportCustomers);
router.get('/:restaurantId/customers/:customerId', requireOwnerOrManager, requireActivePlan, customerController.getCustomerDetail);
router.patch('/:restaurantId/customers/:customerId', requireOwnerOrManager, requireActivePlan, customerController.updateCustomer);
router.post('/:restaurantId/customers/:customerId/notes', requireOwnerOrManager, requireActivePlan, customerController.addCustomerNote);

export default router;
```

- [ ] **Step 2: Mount in app.js**

Open `server/src/app.js`. Find line 39 (the last route import, `qsrAiRoutes`):

```javascript
import qsrAiRoutes from './routes/qsrAi.routes.js';
```

Add after it:
```javascript
import customerRoutes from './routes/customer.routes.js';
```

Then find line 193 (the last `app.use('/api/v1/restaurants'` line):

```javascript
app.use('/api/v1/restaurants', qsrAiRoutes);
```

Add after it:
```javascript
app.use('/api/v1/restaurants', customerRoutes);
```

- [ ] **Step 3: Verify server starts**

Run:
```bash
cd server && node --check server.js
```
Expected: No errors.

- [ ] **Step 4: Commit**

```bash
git add server/src/routes/customer.routes.js server/src/app.js
git commit -m "feat(customer): add customer routes and mount in app.js"
```

---

## Task 7: Create CustomerDetailDrawer component

**Files:**
- Create: `client/src/pages/owner/CustomerDetailDrawer.jsx`

- [ ] **Step 1: Create the CustomerDetailDrawer**

```jsx
import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import Badge from '../../components/ui/Badge.jsx';

const SEGMENT_STYLES = {
  new: 'bg-blue-500/10 text-blue-600',
  regular: 'bg-emerald-500/10 text-emerald-600',
  vip: 'bg-amber-500/10 text-amber-700',
  churned: 'bg-red-500/10 text-red-600',
};

function elapsed(d) {
  if (!d) return '';
  const ms = Date.now() - new Date(d).getTime();
  const hours = Math.floor(ms / 3600000);
  if (hours < 1) return `${Math.max(1, Math.floor(ms / 60000))}m ago`;
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

export default function CustomerDetailDrawer({ customerId, restaurantId, onClose }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [noteBody, setNoteBody] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [saving, setSaving] = useState(false);

  const fetchDetail = () => {
    axios.get(`/restaurants/${restaurantId}/customers/${customerId}`)
      .then(({ data }) => setData(data))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => { fetchDetail(); }, [customerId]);

  const handleAddNote = async () => {
    if (!noteBody.trim()) return;
    setSaving(true);
    try {
      await axios.post(`/restaurants/${restaurantId}/customers/${customerId}/notes`, { body: noteBody });
      setNoteBody('');
      fetchDetail();
    } catch {}
    finally { setSaving(false); }
  };

  const handleAddTag = async () => {
    if (!tagInput.trim() || !data?.customer) return;
    const newTags = [...new Set([...(data.customer.tags || []), tagInput.trim()])];
    setSaving(true);
    try {
      await axios.patch(`/restaurants/${restaurantId}/customers/${customerId}`, { tags: newTags });
      setTagInput('');
      fetchDetail();
    } catch {}
    finally { setSaving(false); }
  };

  const handleRemoveTag = async (tag) => {
    if (!data?.customer) return;
    const newTags = (data.customer.tags || []).filter((t) => t !== tag);
    try {
      await axios.patch(`/restaurants/${restaurantId}/customers/${customerId}`, { tags: newTags });
      fetchDetail();
    } catch {}
  };

  const customer = data?.customer;
  const orders = data?.orders || [];
  const favoriteItems = data?.favoriteItems || [];
  const stats = data?.stats || {};

  return (
    <div className="fixed inset-0 z-50 flex justify-end" onClick={onClose}>
      <div className="absolute inset-0 bg-black/20 backdrop-blur-sm" />
      <div className="relative h-full w-full max-w-xl overflow-y-auto bg-white/95 shadow-2xl backdrop-blur-xl" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between bg-white/80 px-6 py-5 backdrop-blur-xl border-b border-gray-100">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-3">
              <h2 className="truncate text-lg font-semibold text-gray-900">{customer?.name || customer?.phone || 'Customer'}</h2>
              {customer?.segment && (
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium capitalize ${SEGMENT_STYLES[customer.segment] || 'bg-gray-100 text-gray-500'}`}>
                  {customer.segment}
                </span>
              )}
            </div>
            {customer?.phone && <p className="mt-0.5 text-[13px] text-gray-400">{customer.phone}</p>}
          </div>
          <div className="flex items-center gap-2">
            {customer?.phone && (
              <>
                <a href={`https://wa.me/${customer.phone}`} target="_blank" rel="noreferrer"
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600 transition hover:bg-emerald-500/20"
                  title="WhatsApp">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z"/><path d="M12 2C6.477 2 2 6.477 2 12c0 1.89.525 3.66 1.438 5.168L2 22l4.832-1.438A9.955 9.955 0 0012 22c5.523 0 10-4.477 10-10S17.523 2 12 2zm0 18a7.96 7.96 0 01-4.106-1.138l-.294-.176-2.872.854.854-2.872-.176-.294A7.963 7.963 0 014 12c0-4.411 3.589-8 8-8s8 3.589 8 8-3.589 8-8 8z"/></svg>
                </a>
                <a href={`tel:${customer.phone}`}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-500/10 text-blue-600 transition hover:bg-blue-500/20"
                  title="Call">
                  <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07 19.5 19.5 0 01-6-6 19.79 19.79 0 01-3.07-8.67A2 2 0 014.11 2h3a2 2 0 012 1.72 12.84 12.84 0 00.7 2.81 2 2 0 01-.45 2.11L8.09 9.91a16 16 0 006 6l1.27-1.27a2 2 0 012.11-.45 12.84 12.84 0 002.81.7A2 2 0 0122 16.92z"/></svg>
                </a>
              </>
            )}
            <button onClick={onClose}
              className="flex h-8 w-8 items-center justify-center rounded-full bg-black/[0.04] text-gray-400 transition hover:bg-black/[0.08] hover:text-gray-600">
              <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M6 18 18 6M6 6l12 12" /></svg>
            </button>
          </div>
        </div>

        {loading ? (
          <div className="flex h-64 items-center justify-center">
            <div className="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-gray-800" />
          </div>
        ) : !customer ? (
          <div className="p-6 text-center text-gray-400">Customer not found</div>
        ) : (
          <div className="space-y-5 px-6 pb-6 pt-4">
            {/* Stats */}
            <div className="grid grid-cols-4 gap-3">
              {[
                { label: 'Orders', value: stats.totalOrders || 0 },
                { label: 'Total Spend', value: `₹${(stats.totalSpend || 0).toLocaleString('en-IN')}` },
                { label: 'Avg Order', value: `₹${stats.avgOrderValue || 0}` },
                { label: 'Last Visit', value: stats.daysSinceLastVisit != null ? `${stats.daysSinceLastVisit}d ago` : '—' },
              ].map((s) => (
                <div key={s.label} className="rounded-xl bg-black/[0.02] p-3 text-center">
                  <p className="text-[10px] font-medium uppercase tracking-wider text-gray-400">{s.label}</p>
                  <p className="mt-1 text-sm font-semibold text-gray-900">{s.value}</p>
                </div>
              ))}
            </div>

            {/* Tags */}
            <div>
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Tags</p>
              <div className="flex flex-wrap gap-1.5">
                {(customer.tags || []).map((tag) => (
                  <span key={tag} className="inline-flex items-center gap-1 rounded-full bg-gray-900/5 px-2.5 py-1 text-[11px] font-medium text-gray-700">
                    {tag}
                    <button onClick={() => handleRemoveTag(tag)} className="text-gray-400 hover:text-gray-600">×</button>
                  </span>
                ))}
                <div className="flex gap-1">
                  <input type="text" placeholder="Add tag…" value={tagInput} onChange={(e) => setTagInput(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleAddTag()}
                    className="w-24 rounded-full bg-black/[0.03] px-2.5 py-1 text-[11px] text-gray-600 placeholder:text-gray-400 focus:outline-none focus:ring-1 focus:ring-gray-900/10" />
                  {tagInput && (
                    <button onClick={handleAddTag} disabled={saving}
                      className="rounded-full bg-gray-900 px-2.5 py-1 text-[11px] font-medium text-white">Add</button>
                  )}
                </div>
              </div>
            </div>

            {/* Favorite items */}
            {favoriteItems.length > 0 && (
              <div>
                <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Favorite Items</p>
                <div className="flex flex-wrap gap-2">
                  {favoriteItems.map((item) => (
                    <span key={item.name} className="rounded-full bg-amber-50 px-3 py-1 text-[12px] text-amber-700">
                      {item.name} ({item.count}×)
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Order history */}
            <div>
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Order History</p>
              {orders.length > 0 ? (
                <div className="space-y-2">
                  {orders.map((o) => (
                    <div key={o._id} className="rounded-xl bg-black/[0.02] p-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[12px] font-semibold text-gray-900">
                            {o.orderType === 'counter' && o.tokenNumber ? `Token #${o.tokenNumber}` : `#${o.orderNumber}`}
                          </span>
                          <Badge variant={o.status === 'served' || o.status === 'delivered' ? 'success' : o.status === 'cancelled' ? 'danger' : 'neutral'}>
                            {o.status?.replace(/_/g, ' ')}
                          </Badge>
                        </div>
                        <span className="text-[12px] font-semibold text-gray-700">₹{o.total}</span>
                      </div>
                      <p className="mt-1 truncate text-[11px] text-gray-400">
                        {(o.items || []).slice(0, 3).map((it) => it.name).join(', ')}
                        {(o.items || []).length > 3 ? `, +${o.items.length - 3} more` : ''}
                      </p>
                      <p className="mt-0.5 text-[11px] text-gray-300">
                        {new Date(o.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                        {o.paymentMethod && ` · ${o.paymentMethod}`}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[13px] text-gray-300">No orders found</p>
              )}
            </div>

            {/* Notes */}
            <div>
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Notes</p>
              {(customer.notes || []).length > 0 && (
                <div className="mb-3 space-y-2">
                  {[...customer.notes].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)).map((n, i) => (
                    <div key={i} className="rounded-xl bg-amber-50 p-3">
                      <p className="text-sm text-gray-700">{n.body}</p>
                      <p className="mt-1 text-[11px] text-gray-400">{n.addedByName} · {elapsed(n.timestamp)}</p>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex gap-2">
                <input type="text" value={noteBody} onChange={(e) => setNoteBody(e.target.value)} placeholder="Add note…"
                  onKeyDown={(e) => e.key === 'Enter' && handleAddNote()}
                  className="flex-1 rounded-full bg-black/[0.04] px-4 py-2 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
                <button onClick={handleAddNote} disabled={saving || !noteBody.trim()}
                  className="rounded-full bg-gray-900 px-4 py-2 text-[13px] font-medium text-white disabled:opacity-50">Add</button>
              </div>
            </div>

            {/* Contact info */}
            <div className="rounded-2xl bg-black/[0.02] p-4">
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Details</p>
              <div className="grid grid-cols-2 gap-2 text-sm">
                {customer.name && <div><span className="text-gray-400">Name:</span> <span className="text-gray-700">{customer.name}</span></div>}
                <div><span className="text-gray-400">Phone:</span> <span className="text-gray-700">{customer.phone}</span></div>
                <div><span className="text-gray-400">First visit:</span> <span className="text-gray-700">{new Date(customer.firstSeenAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</span></div>
                <div><span className="text-gray-400">Last visit:</span> <span className="text-gray-700">{customer.lastSeenAt ? new Date(customer.lastSeenAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</span></div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/pages/owner/CustomerDetailDrawer.jsx
git commit -m "feat(customer): create CustomerDetailDrawer component"
```

---

## Task 8: Create CustomersPage

**Files:**
- Create: `client/src/pages/owner/CustomersPage.jsx`

- [ ] **Step 1: Create the CustomersPage**

```jsx
import { useState, useEffect, useCallback } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import Badge from '../../components/ui/Badge.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import { SkeletonCard } from '../../components/ui/Skeleton.jsx';
import CustomerDetailDrawer from './CustomerDetailDrawer.jsx';

const PAGE_SIZE = 25;

const SEGMENT_STYLES = {
  new: { bg: 'bg-blue-500/10 text-blue-600', label: 'New' },
  regular: { bg: 'bg-emerald-500/10 text-emerald-600', label: 'Regular' },
  vip: { bg: 'bg-amber-500/10 text-amber-700', label: 'VIP' },
  churned: { bg: 'bg-red-500/10 text-red-600', label: 'Churned' },
};

export default function CustomersPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;

  const [customers, setCustomers] = useState([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [segment, setSegment] = useState('');
  const [sort, setSort] = useState('lastSeenAt');
  const [selectedId, setSelectedId] = useState(null);

  const fetchCustomers = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    const params = { page, limit: PAGE_SIZE, sort, order: 'desc' };
    if (search) params.search = search;
    if (segment) params.segment = segment;

    axios.get(`/restaurants/${restaurantId}/customers`, { params })
      .then(({ data }) => {
        setCustomers(data.customers || []);
        setTotal(data.total || 0);
        setSummary(data.summary || null);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [restaurantId, page, search, segment, sort]);

  useEffect(() => { fetchCustomers(); }, [fetchCustomers]);
  useEffect(() => { setPage(1); }, [search, segment, sort]);

  const handleExport = () => {
    if (!restaurantId) return;
    axios.get(`/restaurants/${restaurantId}/customers/export`, { responseType: 'blob' })
      .then(({ data }) => {
        const url = URL.createObjectURL(data);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'customers.csv';
        a.click();
        URL.revokeObjectURL(url);
      })
      .catch(() => {});
  };

  const totalPages = Math.ceil(total / PAGE_SIZE);

  return (
    <div className="min-h-screen px-8 py-8 lg:px-12 lg:py-10">
      {/* Header */}
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight text-gray-900">Customers</h1>
          <p className="mt-1 text-[15px] text-gray-400">{loading ? 'Loading…' : `${total} customer${total !== 1 ? 's' : ''}`}</p>
        </div>
        <button onClick={handleExport}
          className="rounded-full bg-gray-900 px-5 py-2 text-[13px] font-medium text-white transition hover:bg-gray-800">
          Export CSV
        </button>
      </div>

      {/* Summary */}
      {summary && (
        <div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[
            { label: 'Total Customers', value: summary.total },
            { label: 'New This Month', value: summary.newThisMonth },
            { label: 'VIP', value: summary.vip },
            { label: 'Churned', value: summary.churned },
          ].map((m) => (
            <div key={m.label} className="rounded-2xl bg-white p-4 shadow-sm">
              <p className="text-[11px] font-medium uppercase tracking-wider text-gray-400">{m.label}</p>
              <p className="mt-1 text-xl font-semibold text-gray-900">{m.value}</p>
            </div>
          ))}
        </div>
      )}

      {/* Filters */}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <div className="relative">
          <input type="text" placeholder="Search by name or phone…" value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 w-64 rounded-full bg-black/[0.04] pl-9 pr-3 text-[13px] text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
          <svg className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
            <path strokeLinecap="round" d="M21 21l-4.35-4.35M11 19a8 8 0 100-16 8 8 0 000 16z" />
          </svg>
        </div>
        {['', 'new', 'regular', 'vip', 'churned'].map((seg) => (
          <button key={seg || 'all'} onClick={() => setSegment(seg)}
            className={`h-9 rounded-full px-3 text-[13px] font-medium transition ${
              segment === seg ? 'bg-gray-900 text-white' : 'bg-black/[0.04] text-gray-500 hover:bg-black/[0.06]'
            }`}>
            {seg ? SEGMENT_STYLES[seg]?.label : 'All'}
          </button>
        ))}
        <select value={sort} onChange={(e) => setSort(e.target.value)}
          className="h-9 rounded-full bg-black/[0.04] px-3 pr-7 text-[13px] font-medium text-gray-500 focus:outline-none"
          style={{ appearance: 'none', backgroundImage: `url("data:image/svg+xml,%3Csvg width='10' height='6' viewBox='0 0 10 6' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1L5 5L9 1' stroke='%239CA3AF' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`, backgroundRepeat: 'no-repeat', backgroundPosition: 'right 10px center' }}>
          <option value="lastSeenAt">Last visit</option>
          <option value="orderCount">Orders</option>
          <option value="totalSpend">Spend</option>
          <option value="name">Name</option>
        </select>
      </div>

      {/* Table */}
      <div className="mt-6">
        {loading ? (
          <div className="space-y-4">{[1, 2, 3, 4].map((i) => <SkeletonCard key={i} />)}</div>
        ) : customers.length === 0 ? (
          <EmptyState title="No customers yet" description="Customers will appear here after they place their first order." />
        ) : (
          <div className="overflow-x-auto rounded-2xl bg-white shadow-sm">
            <table className="w-full">
              <thead>
                <tr className="border-b border-gray-100 bg-gray-50/50">
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Name</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Phone</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Orders</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Total Spend</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Last Visit</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Segment</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Tags</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {customers.map((c) => (
                  <tr key={c._id} onClick={() => setSelectedId(c._id)}
                    className="cursor-pointer transition hover:bg-gray-50/50">
                    <td className="px-4 py-3 text-sm font-medium text-gray-900">{c.name || '—'}</td>
                    <td className="px-4 py-3 text-sm text-gray-500">{c.phone}</td>
                    <td className="px-4 py-3 text-sm font-semibold text-gray-900">{c.orderCount}</td>
                    <td className="px-4 py-3 text-sm font-semibold text-gray-900">₹{(c.totalSpend || 0).toLocaleString('en-IN')}</td>
                    <td className="px-4 py-3 text-[12px] text-gray-400">
                      {c.lastSeenAt ? new Date(c.lastSeenAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '—'}
                    </td>
                    <td className="px-4 py-3">
                      {c.segment && (
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium capitalize ${SEGMENT_STYLES[c.segment]?.bg || 'bg-gray-100 text-gray-500'}`}>
                          {SEGMENT_STYLES[c.segment]?.label || c.segment}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {(c.tags || []).slice(0, 3).map((tag) => (
                          <span key={tag} className="rounded-full bg-gray-900/5 px-2 py-0.5 text-[10px] font-medium text-gray-600">{tag}</span>
                        ))}
                        {(c.tags || []).length > 3 && (
                          <span className="text-[10px] text-gray-400">+{c.tags.length - 3}</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="mt-6 flex items-center justify-between">
          <span className="text-[13px] text-gray-400">
            Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total}
          </span>
          <div className="flex gap-1">
            <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1}
              className="rounded-lg bg-black/[0.04] px-3 py-1.5 text-[12px] font-medium text-gray-500 transition hover:bg-black/[0.06] disabled:opacity-40">
              ← Prev
            </button>
            {Array.from({ length: Math.min(totalPages, 5) }, (_, i) => {
              const pageNum = totalPages <= 5 ? i + 1 : Math.max(1, Math.min(page - 2, totalPages - 4)) + i;
              return (
                <button key={pageNum} onClick={() => setPage(pageNum)}
                  className={`rounded-lg px-3 py-1.5 text-[12px] font-medium transition ${
                    page === pageNum ? 'bg-gray-900 text-white' : 'bg-black/[0.04] text-gray-500 hover:bg-black/[0.06]'
                  }`}>
                  {pageNum}
                </button>
              );
            })}
            <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page >= totalPages}
              className="rounded-lg bg-black/[0.04] px-3 py-1.5 text-[12px] font-medium text-gray-500 transition hover:bg-black/[0.06] disabled:opacity-40">
              Next →
            </button>
          </div>
        </div>
      )}

      {/* Customer detail drawer */}
      {selectedId && (
        <CustomerDetailDrawer
          customerId={selectedId}
          restaurantId={restaurantId}
          onClose={() => { setSelectedId(null); fetchCustomers(); }}
        />
      )}
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/pages/owner/CustomersPage.jsx
git commit -m "feat(customer): create CustomersPage with search, filters, pagination, export"
```

---

## Task 9: Add Customers route and nav link

**Files:**
- Modify: `client/src/App.jsx`
- Modify: `client/src/layouts/OwnerLayout.jsx`

- [ ] **Step 1: Add import and route in App.jsx**

Open `client/src/App.jsx`. Find the import for `ComplaintsPage` (around line 17-25 area) and add after it:

```javascript
import CustomersPage from './pages/owner/CustomersPage.jsx';
```

Then find the route for `complaints` (line 88):
```javascript
          <Route path="complaints" element={<ComplaintsPage />} />
```

Add after it:
```javascript
          <Route path="customers" element={<CustomersPage />} />
```

- [ ] **Step 2: Add nav link in OwnerLayout.jsx**

Open `client/src/layouts/OwnerLayout.jsx`. Find the `Guests` section (line 57-62):

```javascript
  { section: 'Guests', links: [
    { to: '/reviews', label: 'Reviews', roles: ['owner', 'manager'] },
    { to: '/complaints', label: 'Complaints', roles: ['owner', 'manager'] },
    { to: '/support', label: 'Help & Support', roles: ['owner', 'manager'] },
    { to: '/marketing', label: 'Marketing', feature: 'push', roles: ['owner', 'manager'] },
  ]},
```

Add the Customers link as the first item in the Guests section:

```javascript
  { section: 'Guests', links: [
    { to: '/customers', label: 'Customers', roles: ['owner', 'manager'] },
    { to: '/reviews', label: 'Reviews', roles: ['owner', 'manager'] },
    { to: '/complaints', label: 'Complaints', roles: ['owner', 'manager'] },
    { to: '/support', label: 'Help & Support', roles: ['owner', 'manager'] },
    { to: '/marketing', label: 'Marketing', feature: 'push', roles: ['owner', 'manager'] },
  ]},
```

- [ ] **Step 3: Verify the client builds**

Run:
```bash
cd client && npx vite build --mode development 2>&1 | tail -5
```
Expected: Build succeeds with no errors.

- [ ] **Step 4: Commit**

```bash
git add client/src/App.jsx client/src/layouts/OwnerLayout.jsx
git commit -m "feat(customer): add Customers route and nav link in owner sidebar"
```

---

## Task 10: Final verification

- [ ] **Step 1: Verify server starts**

```bash
cd server && node --check server.js
```

- [ ] **Step 2: Verify client builds**

```bash
cd client && npx vite build --mode development 2>&1 | tail -5
```

- [ ] **Step 3: Manual smoke test checklist**

1. Start server (`cd server && npm run dev`)
2. Start client (`cd client && npm run dev`)
3. Login as owner
4. Go to Orders page — verify table view loads with data, summary works, search works, pagination works, card toggle works, clicking order opens drawer
5. Go to Customers page (sidebar → Guests → Customers) — verify customer list loads, search works, segment filter works, clicking customer opens drawer with order history and notes
6. Test adding a tag and note to a customer
7. Test CSV export button

- [ ] **Step 4: Final commit with all changes verified**

```bash
git log --oneline -10
```
Verify all commits are present for Tasks 1-9.
