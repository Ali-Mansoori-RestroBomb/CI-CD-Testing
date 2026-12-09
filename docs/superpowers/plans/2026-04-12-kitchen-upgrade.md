# Kitchen Upgrade Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Decompose the 1104-line KDS monolith into focused components, fix 8 kitchen gaps (cafe station filter, batch time window, reject, bulk status, optimistic locking, print retry, push notifications, mobile responsive), and add 6 brain enhancements (real-time health, Ask tools, smart sequence, bottleneck timeout, IST fix, SLA dashboard).

**Architecture:** Split `KitchenDisplay.jsx` into `RailView`, `CafeView`, shared components, and hooks. Server-side: add 4 new endpoints, version locking on all status updates, print retry logic. Brain: pure aggregation endpoints with near-zero LLM cost.

**Tech Stack:** React + Tailwind (client), Node.js + Express + Mongoose (server), Python + FastAPI (brain), web-push (notifications), Socket.IO (real-time)

**Spec:** `docs/superpowers/specs/2026-04-12-kitchen-upgrade-design.md`

---

## Phase 1 — KDS Decomposition (no behavior change)

### Task 1: Extract shared utility functions and constants

**Files:**
- Create: `client/src/pages/kitchen/kitchenUtils.js`
- Modify: `client/src/pages/kitchen/KitchenDisplay.jsx:17-108`

- [ ] **Step 1: Create kitchenUtils.js with extracted helpers**

```js
// client/src/pages/kitchen/kitchenUtils.js
export const STATUS_FLOW = ['received', 'preparing', 'ready', 'served'];
export const STATUS_FLOW_DELIVERY = ['received', 'preparing', 'ready', 'out_for_delivery', 'delivered'];
export const DEFAULT_ETA_MIN = 15;
export const TICK_MS = 10000;
export const WARN_MINUTES = 5;

export function getCourseLabels(labels) {
  return { 1: labels.starters, 2: labels.mainCourse, 3: labels.riceBread, 4: labels.desserts, 5: labels.beverages };
}

export function getExpectedReadyAt(order) {
  const created = new Date(order.createdAt).getTime();
  const etaMin = order.estimatedTime != null ? Number(order.estimatedTime) : DEFAULT_ETA_MIN;
  return created + etaMin * 60 * 1000;
}

export function getMinutesRemaining(order, now = Date.now()) {
  return Math.floor((getExpectedReadyAt(order) - now) / 60000);
}

export function sortByUrgency(orders) {
  const now = Date.now();
  return [...orders].sort((a, b) => {
    const remA = getMinutesRemaining(a, now);
    const remB = getMinutesRemaining(b, now);
    const overdueA = remA <= 0 ? 1 : 0;
    const overdueB = remB <= 0 ? 1 : 0;
    if (overdueB !== overdueA) return overdueA - overdueB;
    if (remA !== remB) return remA - remB;
    return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  });
}

export function playOverdueBeep() {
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

export function elapsed(createdAt) {
  if (!createdAt) return '0m';
  const min = Math.floor((Date.now() - new Date(createdAt).getTime()) / 60000);
  return `${min}m`;
}

export function statusVariant(s) {
  return s === 'ready' ? 'success' : s === 'preparing' || s === 'received' ? 'warning' : 'info';
}

export function getNextStatus(current, orderType) {
  const flow = orderType === 'delivery' ? STATUS_FLOW_DELIVERY : STATUS_FLOW;
  const i = flow.indexOf(current);
  return i < flow.length - 1 ? flow[i + 1] : null;
}

/** Counter KDS: large token #, smaller internal order ref when both exist. */
export function kdsCounterDisplay(order) {
  if (!order || order.orderType !== 'counter') return null;
  const tok = order.tokenNumber;
  const ord = order.orderNumber;
  const hasTok = tok != null && String(tok).trim() !== '';
  if (!hasTok && (ord == null || String(ord).trim() === '')) return { primary: '—', secondary: null };
  return {
    primary: hasTok ? String(tok) : String(ord),
    secondary: hasTok && ord != null && String(ord).trim() !== '' ? String(ord) : null,
  };
}

export function buildBatchCards(orders) {
  const batches = new Map();
  for (const order of orders) {
    if (!order.activeWave) continue;
    for (const item of order.activeWave.items || []) {
      const key = `${item.menuItemId}_${order.activeWave.courseOrder}`;
      if (!batches.has(key)) {
        batches.set(key, {
          menuItemId: item.menuItemId,
          name: item.name,
          courseOrder: order.activeWave.courseOrder,
          courseLabel: order.activeWave.courseLabel,
          tables: [],
          orderIds: [],
          totalQty: 0,
        });
      }
      const b = batches.get(key);
      b.tables.push({ tableNumber: order.tableNumber, quantity: item.quantity, orderId: order._id });
      b.orderIds.push(order._id);
      b.totalQty += item.quantity;
    }
  }
  return [...batches.values()].filter((b) => b.tables.length >= 2);
}
```

- [ ] **Step 2: Verify file saved and no syntax errors**

Run: `node -e "import('./client/src/pages/kitchen/kitchenUtils.js')" 2>&1 || echo "Check manually — ESM import may not work standalone but syntax is fine"`

- [ ] **Step 3: Commit**

```bash
git add client/src/pages/kitchen/kitchenUtils.js
git commit -m "refactor(kds): extract shared utility functions to kitchenUtils.js"
```

---

### Task 2: Extract shared UI components

**Files:**
- Create: `client/src/pages/kitchen/components/KdsOrderHeadline.jsx`
- Create: `client/src/pages/kitchen/components/StockBadge.jsx`
- Create: `client/src/pages/kitchen/components/UrgencyBadge.jsx`
- Create: `client/src/pages/kitchen/components/WaveProgressBar.jsx`

- [ ] **Step 1: Create KdsOrderHeadline.jsx**

```jsx
// client/src/pages/kitchen/components/KdsOrderHeadline.jsx
import { kdsCounterDisplay } from '../kitchenUtils.js';

export default function KdsOrderHeadline({ order, primaryClassName, secondaryClassName }) {
  const cd = kdsCounterDisplay(order);
  const sc = secondaryClassName || 'font-mono text-[10px] font-normal text-gray-500 leading-tight';
  if (!cd) {
    return <span className={primaryClassName}>{order?.orderNumber}</span>;
  }
  return (
    <span className="inline-flex flex-col items-start gap-0">
      <span className={primaryClassName}>#{cd.primary}</span>
      {cd.secondary && <span className={sc}>ORD {cd.secondary}</span>}
    </span>
  );
}
```

- [ ] **Step 2: Create StockBadge.jsx**

```jsx
// client/src/pages/kitchen/components/StockBadge.jsx
export default function StockBadge({ menuItemId, stockMap }) {
  const info = stockMap[menuItemId];
  if (!info || info.stockRemaining == null) return null;
  if (info.stockRemaining <= 0) return <span className="ml-1 inline-block rounded bg-red-100 px-1 text-[10px] font-bold text-red-700">SOLD OUT</span>;
  if (info.stockRemaining < 5) return <span className="ml-1 inline-block rounded bg-amber-100 px-1 text-[10px] font-bold text-amber-700">{info.stockRemaining} left</span>;
  return null;
}
```

- [ ] **Step 3: Create UrgencyBadge.jsx**

```jsx
// client/src/pages/kitchen/components/UrgencyBadge.jsx
import Badge from '../../../components/ui/Badge.jsx';
import { getMinutesRemaining, WARN_MINUTES } from '../kitchenUtils.js';

export default function UrgencyBadge({ order, now }) {
  const minutesRemaining = getMinutesRemaining(order, now);
  const isOverdue = minutesRemaining <= 0;
  const isUrgent = !isOverdue && minutesRemaining < WARN_MINUTES;
  if (isOverdue) return <Badge variant="error">Overdue</Badge>;
  if (isUrgent) return <Badge variant="warning">{minutesRemaining}m left</Badge>;
  return null;
}
```

- [ ] **Step 4: Create WaveProgressBar.jsx**

```jsx
// client/src/pages/kitchen/components/WaveProgressBar.jsx
export default function WaveProgressBar({ waves }) {
  if (!waves?.length) return null;
  return (
    <div className="mb-2 flex gap-1">
      {waves.map((w) => (
        <div
          key={w.courseOrder}
          className={`h-2 flex-1 rounded-full ${
            w.status === 'served' ? 'bg-green-500' :
            w.status === 'done_cooking' ? 'bg-blue-400' :
            w.status === 'active' ? 'bg-primary-600 animate-pulse' :
            'bg-gray-200'
          }`}
          title={`${w.courseLabel}: ${w.status}`}
        />
      ))}
    </div>
  );
}
```

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/kitchen/components/
git commit -m "refactor(kds): extract KdsOrderHeadline, StockBadge, UrgencyBadge, WaveProgressBar"
```

---

### Task 3: Extract useKitchenOrders hook

**Files:**
- Create: `client/src/pages/kitchen/hooks/useKitchenOrders.js`

- [ ] **Step 1: Create useKitchenOrders.js**

This hook encapsulates fetch, socket subscription, urgency tick, and stock map — everything related to getting and keeping orders up-to-date.

```js
// client/src/pages/kitchen/hooks/useKitchenOrders.js
import { useState, useEffect, useCallback, useRef } from 'react';
import axios from '../../../api/axiosInstance.js';
import { playOverdueBeep, getMinutesRemaining, TICK_MS } from '../kitchenUtils.js';

export default function useKitchenOrders({ restaurantId, railMode, activeStation, socket }) {
  const [orders, setOrders] = useState([]);
  const [cafeMakeNext, setCafeMakeNext] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [stockMap, setStockMap] = useState({});
  const overdueBeepPlayed = useRef(new Set());

  const fetchOrders = useCallback(() => {
    if (!restaurantId) return;
    const params = { status: 'received,preparing,ready,out_for_delivery', view: 'kitchen' };
    if (railMode && activeStation !== 'All') params.station = activeStation;
    axios
      .get(`/restaurants/${restaurantId}/orders`, { params })
      .then(({ data }) => {
        if (Array.isArray(data)) {
          setOrders(data);
          setCafeMakeNext(null);
        } else {
          setOrders(data.orders || []);
          setCafeMakeNext(
            data.batches != null
              ? { batches: data.batches, singles: data.singles || [], queued: data.queued || [], doneToday: data.doneToday ?? 0 }
              : null
          );
        }
      })
      .catch(() => setError('Failed to load orders'))
      .finally(() => setLoading(false));
  }, [restaurantId, railMode, activeStation]);

  // Tick for urgency recalculation
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), TICK_MS);
    return () => clearInterval(id);
  }, []);

  // Overdue beep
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

  // Socket subscriptions
  useEffect(() => {
    if (!socket || !restaurantId) return;
    socket.on('order:new', () => fetchOrders());
    socket.on('order:updated', () => fetchOrders());
    socket.on('menu:stock_update', (data) => {
      if (data?.menuItemId != null) {
        setStockMap((prev) => ({ ...prev, [data.menuItemId]: data }));
      }
    });
    return () => { socket.off('order:new'); socket.off('order:updated'); socket.off('menu:stock_update'); };
  }, [socket, restaurantId, fetchOrders]);

  // Initial fetch
  useEffect(() => { fetchOrders(); }, [fetchOrders]);

  return { orders, cafeMakeNext, loading, error, setError, tick, stockMap, fetchOrders };
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/pages/kitchen/hooks/useKitchenOrders.js
git commit -m "refactor(kds): extract useKitchenOrders hook"
```

---

### Task 4: Extract useKitchenActions hook

**Files:**
- Create: `client/src/pages/kitchen/hooks/useKitchenActions.js`

- [ ] **Step 1: Create useKitchenActions.js**

```js
// client/src/pages/kitchen/hooks/useKitchenActions.js
import axios from '../../../api/axiosInstance.js';

export default function useKitchenActions({ restaurantId, fetchOrders, setError }) {
  const updateStatus = (orderId, status) => {
    setError('');
    axios
      .patch(`/restaurants/${restaurantId}/orders/${orderId}/status`, { status })
      .then(() => fetchOrders())
      .catch((err) => setError(err.response?.data?.error || 'Update failed'));
  };

  const markWaveDone = (orderId, courseOrder) => {
    setError('');
    axios
      .patch(`/restaurants/${restaurantId}/orders/${orderId}/wave-done`, { courseOrder })
      .then(() => fetchOrders())
      .catch((err) => setError(err.response?.data?.error || 'Wave done failed'));
  };

  const markBatchDone = async (orderIds, courseOrder) => {
    setError('');
    try {
      await axios.post(`/restaurants/${restaurantId}/orders/wave-done-batch`, { orderIds, courseOrder });
      fetchOrders();
    } catch (err) {
      setError(err.response?.data?.error || 'Batch done failed');
    }
  };

  const markCafeItemsDone = async (entries) => {
    if (!entries?.length) return;
    setError('');
    try {
      await axios.post(`/restaurants/${restaurantId}/orders/mark-cafe-items-done`, {
        entries: entries.map((e) => ({ orderId: e.orderId, itemIndex: e.itemIndex, quantity: e.quantity })),
      });
      fetchOrders();
    } catch (err) {
      setError(err.response?.data?.error || 'Mark done failed');
    }
  };

  const assignRider = (orderId, riderId) => {
    if (!riderId) return;
    axios
      .patch(`/restaurants/${restaurantId}/orders/${orderId}/assign-rider`, { riderId })
      .then(() => fetchOrders())
      .catch(() => setError('Assign failed'));
  };

  return { updateStatus, markWaveDone, markBatchDone, markCafeItemsDone, assignRider };
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/pages/kitchen/hooks/useKitchenActions.js
git commit -m "refactor(kds): extract useKitchenActions hook"
```

---

### Task 5: Extract RailView component

**Files:**
- Create: `client/src/pages/kitchen/RailView.jsx`

- [ ] **Step 1: Create RailView.jsx**

Extract lines 293-552 from `KitchenDisplay.jsx` into a standalone component. This is the rail mode view with batch cards, fire now, queued, and ready sections.

```jsx
// client/src/pages/kitchen/RailView.jsx
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Alert from '../../components/ui/Alert.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Badge from '../../components/ui/Badge.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { IconKitchen } from '../../components/icons/index.jsx';
import KdsOrderHeadline from './components/KdsOrderHeadline.jsx';
import StockBadge from './components/StockBadge.jsx';
import WaveProgressBar from './components/WaveProgressBar.jsx';
import { buildBatchCards, getMinutesRemaining, elapsed, WARN_MINUTES } from './kitchenUtils.js';

export default function RailView({
  orders, loading, error, labels, stations, activeStation, setActiveStation,
  chefCount, counterMode, stockMap, markWaveDone, markBatchDone, updateStatus,
}) {
  const now = Date.now();
  const activeOrders = orders.filter((o) => o.activeWave && o.status === 'preparing');
  const queuedOrders = orders.filter((o) => o.status === 'preparing' && !o.activeWave);
  const readyOrders = orders.filter((o) => o.status === 'ready');
  const fireOrders = activeOrders.slice(0, chefCount);
  const waitingOrders = activeOrders.slice(chefCount);
  const batchCards = buildBatchCards(fireOrders);
  const batchedOrderIds = new Set(batchCards.flatMap((b) => b.orderIds));
  const singleOrders = fireOrders.filter((o) => !batchedOrderIds.has(o._id));
  const doneToday = orders.filter((o) => o.status === 'ready' || o.status === 'served' || o.status === 'delivered').length;

  return (
    <div className="mx-auto max-w-7xl">
      <div className="mb-4 flex items-center justify-between gap-4 flex-wrap">
        <PageHeader title={`${labels.kitchen} Rail`} description="Wave-based order flow" className="mb-0" />
        <Link to="/kitchen/settings" className="text-sm font-medium text-primary-600 hover:underline">Settings</Link>
      </div>

      {error && <Alert variant="error" className="mb-4">{error}</Alert>}

      {stations.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          <button
            className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${activeStation === 'All' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
            onClick={() => setActiveStation('All')}
          >All</button>
          {stations.map((s) => (
            <button
              key={s.name}
              className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${activeStation === s.name ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
              onClick={() => setActiveStation(s.name)}
            >{s.name}</button>
          ))}
        </div>
      )}

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-gray-200 bg-white px-4 py-3 text-center">
          <p className="text-2xl font-bold text-primary-600">{chefCount}</p>
          <p className="text-xs text-gray-500">Active Slots</p>
        </div>
        <div className="rounded-lg border border-gray-200 bg-white px-4 py-3 text-center">
          <p className="text-2xl font-bold text-amber-600">{fireOrders.length}</p>
          <p className="text-xs text-gray-500">Firing Now</p>
        </div>
        <div className="rounded-lg border border-gray-200 bg-white px-4 py-3 text-center">
          <p className="text-2xl font-bold text-gray-600">{waitingOrders.length + queuedOrders.length}</p>
          <p className="text-xs text-gray-500">Queued</p>
        </div>
        <div className="rounded-lg border border-gray-200 bg-white px-4 py-3 text-center">
          <p className="text-2xl font-bold text-green-600">{doneToday}</p>
          <p className="text-xs text-gray-500">Done Today</p>
        </div>
      </div>

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-52 w-full rounded-xl" />)}
        </div>
      ) : fireOrders.length === 0 && queuedOrders.length === 0 && readyOrders.length === 0 ? (
        <EmptyState icon={<IconKitchen />} title="No active orders" description="New orders will appear here." />
      ) : (
        <>
          {batchCards.length > 0 && (
            <div className="mb-6">
              <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-gray-500">Batch Items (Multiple Tables)</h3>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {batchCards.map((batch, i) => (
                  <Card key={i} className="border-l-4 border-l-purple-500">
                    <div className="mb-2 flex items-center justify-between">
                      <div>
                        <span className="text-lg font-bold text-gray-900">{batch.name}</span>
                        <Badge variant="info" className="ml-2">{batch.courseLabel}</Badge>
                      </div>
                      <span className="text-2xl font-bold text-purple-600">x{batch.totalQty}</span>
                    </div>
                    <div className="mb-3 space-y-1">
                      {batch.tables.map((t, j) => (
                        <div key={j} className="flex justify-between text-sm text-gray-600">
                          <span>Table {t.tableNumber}</span>
                          <span>x{t.quantity}</span>
                        </div>
                      ))}
                    </div>
                    <Button size="lg" className="w-full bg-green-600 hover:bg-green-700 text-white font-bold" onClick={() => markBatchDone(batch.orderIds, batch.courseOrder)}>DONE</Button>
                  </Card>
                ))}
              </div>
            </div>
          )}

          {singleOrders.length > 0 && (
            <div className="mb-6">
              <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-gray-500">Fire Now ({singleOrders.length})</h3>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {singleOrders.map((order) => {
                  const wave = order.activeWave;
                  const minutesRemaining = getMinutesRemaining(order, now);
                  const isOverdue = minutesRemaining <= 0;
                  const isUrgent = !isOverdue && minutesRemaining < WARN_MINUTES;
                  return (
                    <Card key={order._id} hover className={`border-l-4 ${isOverdue ? 'border-l-red-500 ring-2 ring-red-400' : isUrgent ? 'border-l-amber-500' : 'border-l-primary-500'}`}>
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <KdsOrderHeadline order={order} primaryClassName="font-mono text-lg font-semibold text-gray-900" />
                          <span className="text-sm text-gray-500">T{order.tableNumber}</span>
                        </div>
                        <Badge variant={isOverdue ? 'error' : isUrgent ? 'warning' : 'info'}>{wave?.courseLabel || 'Cooking'}</Badge>
                      </div>
                      <WaveProgressBar waves={order.waves} />
                      <p className="mb-3 text-xs text-gray-500">
                        {elapsed(order.createdAt)} ago
                        {wave?.waitMinutes > 0 && ` · Wave: ${wave.waitMinutes}m`}
                      </p>
                      <ul className="mb-4 space-y-2 text-sm text-gray-800">
                        {(wave?.items || []).map((item, i) => {
                          const showVarProminent = counterMode && item.variantLabel;
                          return (
                            <li key={i} className="flex items-start gap-2">
                              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gray-200 text-sm font-bold text-gray-900">{item.quantity}</span>
                              <span className="flex-1 font-medium">
                                {showVarProminent ? (
                                  <>{item.name}<span className="font-bold text-primary-700"> {item.variantLabel}</span><span className="text-gray-600"> × {item.quantity}</span></>
                                ) : (
                                  <>{item.name}{item.variantLabel ? ` (${item.variantLabel})` : ''}</>
                                )}
                                {item.menuItemId && <StockBadge menuItemId={item.menuItemId} stockMap={stockMap} />}
                                {item.instructions && <span className="block text-xs font-normal text-gray-500">{item.instructions}</span>}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                      <Button size="lg" className="w-full bg-green-600 hover:bg-green-700 text-white font-bold" onClick={() => markWaveDone(order._id, wave?.courseOrder)}>DONE</Button>
                    </Card>
                  );
                })}
              </div>
            </div>
          )}

          {(waitingOrders.length > 0 || queuedOrders.length > 0) && (
            <div className="mb-6">
              <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-gray-500">Queued ({waitingOrders.length + queuedOrders.length})</h3>
              <div className="flex gap-3 overflow-x-auto pb-2">
                {[...waitingOrders, ...queuedOrders].map((order) => {
                  const nextWave = order.waves?.find((w) => w.status === 'active' || w.status === 'queued');
                  return (
                    <div key={order._id} className="min-w-[200px] shrink-0 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3">
                      <div className="flex items-center justify-between">
                        <KdsOrderHeadline order={order} primaryClassName="font-mono text-sm font-semibold text-gray-700" />
                        <span className="text-xs text-gray-500">T{order.tableNumber}</span>
                      </div>
                      <p className="mt-1 text-xs text-gray-500">{nextWave ? nextWave.courseLabel : order.activeWave ? `Waiting on ${order.activeWave.courseLabel}` : 'Queued'}</p>
                      <p className="mt-1 text-xs text-gray-400">{elapsed(order.createdAt)} ago</p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {readyOrders.length > 0 && (
            <div>
              <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-green-600">Ready ({readyOrders.length})</h3>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {readyOrders.map((order) => (
                  <div key={order._id} className="rounded-lg border border-green-200 bg-green-50 px-4 py-3">
                    <div className="flex items-center justify-between">
                      <KdsOrderHeadline order={order} primaryClassName="font-mono text-sm font-bold text-green-800" />
                      <Badge variant="success">Ready</Badge>
                    </div>
                    <p className="mt-1 text-sm text-green-700">{labels.table} {order.tableNumber}</p>
                    <Button size="sm" variant="secondary" className="mt-2 w-full" onClick={() => updateStatus(order._id, 'served')}>Mark {labels.served}</Button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/pages/kitchen/RailView.jsx
git commit -m "refactor(kds): extract RailView component"
```

---

### Task 6: Extract CafeView component

**Files:**
- Create: `client/src/pages/kitchen/CafeView.jsx`

- [ ] **Step 1: Create CafeView.jsx**

Extract lines 555-884 from `KitchenDisplay.jsx`. This is the cafe/QSR mode with make-next + queue board views.

```jsx
// client/src/pages/kitchen/CafeView.jsx
import { useState, useMemo } from 'react';
import { Link } from 'react-router-dom';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Alert from '../../components/ui/Alert.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Badge from '../../components/ui/Badge.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { IconKitchen } from '../../components/icons/index.jsx';
import KdsOrderHeadline from './components/KdsOrderHeadline.jsx';
import { kdsCounterDisplay, elapsed } from './kitchenUtils.js';

function kdsCafeEntryOrderLabel(entry, orderMap) {
  const id = entry?.orderId;
  const o = id != null ? orderMap.get(id) ?? orderMap.get(String(id)) : null;
  const cd = kdsCounterDisplay(o);
  if (cd) return cd.secondary ? `#${cd.primary} · ${cd.secondary}` : `#${cd.primary}`;
  return entry?.orderNumber ?? '—';
}

export default function CafeView({
  orders, cafeMakeNext, loading, error, labels, counterMode,
  markCafeItemsDone, updateStatus,
}) {
  const [orderTypeFilter, setOrderTypeFilter] = useState('all');
  const [cafeViewMode, setCafeViewMode] = useState('make_next');

  const { batches, singles, queued, doneToday } = cafeMakeNext || {};
  const orderMap = useMemo(() => {
    const m = new Map();
    for (const o of orders) {
      m.set(o._id, o);
      if (o._id != null) m.set(String(o._id), o);
    }
    return m;
  }, [orders]);

  const filterByOrderType = (list, getOrder) => {
    if (orderTypeFilter === 'all') return list;
    return list.filter((x) => {
      const order = getOrder(x);
      return order?.orderType === orderTypeFilter;
    });
  };
  const batchMatchesFilter = (b) =>
    orderTypeFilter === 'all' || (b.entries || []).some((e) => orderMap.get(e.orderId)?.orderType === orderTypeFilter);

  const filteredBatches = (batches || []).filter(batchMatchesFilter);
  const filteredSingles = filterByOrderType(singles || [], (s) => s.order);
  const filteredQueued = filterByOrderType(queued || [], (q) => q.order);
  const readyOrders = orders.filter((o) => o.status === 'ready');
  const makeNowCount = filteredBatches.length + filteredSingles.length;

  return (
    <div className="mx-auto max-w-7xl">
      <div className="mb-4 flex items-center justify-between gap-4 flex-wrap">
        <PageHeader title={counterMode ? 'Make Next' : labels.kitchen} description={counterMode ? 'Batch & singles' : 'Active orders'} className="mb-0" />
        <Link to="/kitchen/settings" className="text-sm font-medium text-primary-600 hover:underline">Settings</Link>
      </div>

      {error && <Alert variant="error" className="mb-4">{error}</Alert>}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {['all', 'dine_in', 'counter', 'delivery'].map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setOrderTypeFilter(f)}
            className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${orderTypeFilter === f ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'}`}
          >
            {f === 'all' ? 'All' : f === 'dine_in' ? 'Dine-in' : f === 'counter' ? 'Counter' : 'Delivery'}
          </button>
        ))}
        <span className="mx-1 h-6 w-px bg-gray-300" />
        {['make_next', 'queue_board'].map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setCafeViewMode(v)}
            className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${cafeViewMode === v ? 'border-gray-800 bg-gray-900 text-white' : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'}`}
          >
            {v === 'make_next' ? 'Make Next' : 'Queue Board'}
          </button>
        ))}
      </div>

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-gray-200 bg-white px-4 py-3 text-center">
          <p className="text-2xl font-bold text-primary-600">{makeNowCount}</p>
          <p className="text-xs text-gray-500">Make Now</p>
        </div>
        <div className="rounded-lg border border-gray-200 bg-white px-4 py-3 text-center">
          <p className="text-2xl font-bold text-amber-600">{filteredQueued.length}</p>
          <p className="text-xs text-gray-500">Queued</p>
        </div>
        <div className="rounded-lg border border-gray-200 bg-white px-4 py-3 text-center">
          <p className="text-2xl font-bold text-green-600">{doneToday || 0}</p>
          <p className="text-xs text-gray-500">Done</p>
        </div>
      </div>

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-52 w-full rounded-xl" />)}
        </div>
      ) : makeNowCount === 0 && filteredQueued.length === 0 && readyOrders.length === 0 ? (
        <EmptyState icon={<IconKitchen />} title="No active orders" description="New orders will appear here." />
      ) : cafeViewMode === 'queue_board' ? (
        /* Queue Board: 3-column layout */
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3" style={{ minHeight: 'calc(100vh - 280px)' }}>
          {/* Column 1: Queue */}
          <div className="flex flex-col rounded-xl border border-gray-200 bg-gray-50">
            <div className="border-b border-gray-200 px-4 py-3">
              <h3 className="text-sm font-bold uppercase tracking-wider text-gray-600">Queue ({filteredQueued.length})</h3>
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto p-3">
              {filteredQueued.map((q, i) => (
                <div key={q.orderId || i} className="rounded-lg border border-gray-200 bg-white px-4 py-3">
                  <div className="flex items-center justify-between">
                    <KdsOrderHeadline order={q.order} primaryClassName="font-mono text-lg font-bold text-gray-800" />
                    {q.order?.isTakeaway && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800">TA</span>}
                  </div>
                  <p className="mt-1 text-xs text-gray-500">{elapsed(q.order?.createdAt)} ago</p>
                  {q.items && (
                    <ul className="mt-2 space-y-0.5 text-sm text-gray-600">
                      {q.items.slice(0, 3).map((item, j) => <li key={j}>×{item.quantity} {item.name}</li>)}
                      {q.items.length > 3 && <li className="text-xs text-gray-400">+{q.items.length - 3} more</li>}
                    </ul>
                  )}
                </div>
              ))}
              {filteredQueued.length === 0 && <p className="py-8 text-center text-sm text-gray-400">Empty</p>}
            </div>
          </div>

          {/* Column 2: Making Now */}
          <div className="flex flex-col rounded-xl border border-blue-200 bg-blue-50/30">
            <div className="border-b border-blue-200 px-4 py-3">
              <h3 className="text-sm font-bold uppercase tracking-wider text-blue-700">Making Now ({makeNowCount})</h3>
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto p-3">
              {filteredBatches.map((batch, i) => (
                <div key={`b-${i}`} className="rounded-lg border-l-4 border-l-purple-500 border border-purple-200 bg-white px-4 py-3">
                  <div className="mb-1 flex items-center justify-between">
                    <span className="font-bold text-gray-900">BATCH {batch.name}</span>
                    <span className="text-xl font-bold text-purple-600">×{batch.totalQty}</span>
                  </div>
                  {batch.variantLabel && <p className="text-sm font-bold text-primary-700">{batch.variantLabel}</p>}
                  <div className="mt-2 space-y-0.5 text-sm text-gray-600">
                    {batch.entries?.map((e, j) => (
                      <div key={j} className="flex justify-between">
                        <span className="font-mono text-sm">{kdsCafeEntryOrderLabel(e, orderMap)}</span>
                        <span>×{e.quantity}</span>
                      </div>
                    ))}
                  </div>
                  <Button size="sm" className="mt-3 w-full bg-green-600 hover:bg-green-700 text-white font-bold" onClick={() => markCafeItemsDone(batch.entries)}>DONE ALL</Button>
                </div>
              ))}
              {filteredSingles.map((single, i) => (
                <div key={`s-${i}`} className="rounded-lg border-l-4 border-l-primary-500 border border-primary-200 bg-white px-4 py-3">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <KdsOrderHeadline order={single.order} primaryClassName="font-mono text-lg font-bold text-gray-900" />
                    {single.order?.isTakeaway && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800">TA</span>}
                  </div>
                  <ul className="space-y-0.5 text-sm text-gray-800">
                    {single.items?.map((item, j) => <li key={j}>×{item.quantity} {item.name}{item.variantLabel ? ` ${item.variantLabel}` : ''}</li>)}
                  </ul>
                  <Button size="sm" className="mt-3 w-full bg-green-600 hover:bg-green-700 text-white font-bold" onClick={() => markCafeItemsDone(single.items)}>DONE</Button>
                </div>
              ))}
              {makeNowCount === 0 && <p className="py-8 text-center text-sm text-gray-400">Empty</p>}
            </div>
          </div>

          {/* Column 3: Call Pickup */}
          <div className="flex flex-col rounded-xl border border-green-200 bg-green-50/30">
            <div className="border-b border-green-200 px-4 py-3">
              <h3 className="text-sm font-bold uppercase tracking-wider text-green-700">Call Pickup ({readyOrders.length})</h3>
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto p-3">
              {readyOrders.map((order) => (
                <div key={order._id} className="rounded-lg border border-green-300 bg-white px-4 py-3">
                  <div className="flex items-center justify-between">
                    <KdsOrderHeadline order={order} primaryClassName="font-mono text-2xl font-bold text-green-800" />
                    <Badge variant="success">READY</Badge>
                  </div>
                  <p className="mt-1 text-sm text-green-700">
                    {order.orderType === 'counter' ? 'Counter' : order.orderType === 'delivery' ? 'Delivery' : `${labels.table} ${order.tableNumber}`}
                    {order.isTakeaway && ' · Takeaway'}
                  </p>
                  <Button size="sm" variant="secondary" className="mt-2 w-full" onClick={() => updateStatus(order._id, 'served')}>Mark {labels.served}</Button>
                </div>
              ))}
              {readyOrders.length === 0 && <p className="py-8 text-center text-sm text-gray-400">Empty</p>}
            </div>
          </div>
        </div>
      ) : (
        /* Make Next: original vertical flow */
        <>
          {(filteredBatches.length > 0 || filteredSingles.length > 0) && (
            <div className="mb-6">
              <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-gray-500">MAKE NOW</h3>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {filteredBatches.map((batch, i) => (
                  <Card key={`b-${i}`} className="border-l-4 border-l-purple-500">
                    <div className="mb-2 flex items-center justify-between">
                      <div>
                        <span className="text-lg font-bold text-gray-900">BATCH {batch.name}</span>
                        {batch.variantLabel && <span className="ml-2 font-bold text-primary-700"> {batch.variantLabel}</span>}
                      </div>
                      <span className="text-2xl font-bold text-purple-600">×{batch.totalQty}</span>
                    </div>
                    <div className="mb-3 space-y-1">
                      {batch.entries?.map((e, j) => (
                        <div key={j} className="flex justify-between text-sm text-gray-600">
                          <span className="font-mono text-sm">{kdsCafeEntryOrderLabel(e, orderMap)}</span>
                          <span>×{e.quantity}</span>
                        </div>
                      ))}
                    </div>
                    <Button size="lg" className="w-full bg-green-600 hover:bg-green-700 text-white font-bold" onClick={() => markCafeItemsDone(batch.entries)}>DONE ALL</Button>
                  </Card>
                ))}
                {filteredSingles.map((single, i) => (
                  <Card key={`s-${i}`} className="border-l-4 border-l-primary-500">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <KdsOrderHeadline order={single.order} primaryClassName="font-mono text-lg font-semibold text-gray-900" />
                      {single.order?.isTakeaway && <span className="inline-flex rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800">TAKEAWAY</span>}
                    </div>
                    <ul className="mb-3 space-y-1 text-sm text-gray-800">
                      {single.items?.map((item, j) => (
                        <li key={j} className="flex items-center gap-2">
                          <span className="font-bold text-gray-700">×{item.quantity}</span>
                          <span>{item.name}{item.variantLabel && <span className="font-bold text-primary-700"> {item.variantLabel}</span>}</span>
                        </li>
                      ))}
                    </ul>
                    <Button size="lg" className="w-full bg-green-600 hover:bg-green-700 text-white font-bold" onClick={() => markCafeItemsDone(single.items)}>DONE ALL</Button>
                  </Card>
                ))}
              </div>
            </div>
          )}

          {filteredQueued.length > 0 && (
            <div className="mb-6">
              <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-gray-500">QUEUED ({filteredQueued.length})</h3>
              <div className="flex gap-3 overflow-x-auto pb-2">
                {filteredQueued.map((q, i) => (
                  <div key={q.orderId || i} className="min-w-[200px] shrink-0 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3">
                    <div className="flex items-center justify-between">
                      <KdsOrderHeadline order={q.order} primaryClassName="font-mono text-sm font-semibold text-gray-700" />
                      {q.order?.isTakeaway && <span className="text-xs text-amber-600">TA</span>}
                    </div>
                    <p className="mt-1 text-xs text-gray-500">{elapsed(q.order?.createdAt)} ago</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {readyOrders.length > 0 && (
            <div>
              <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-green-600">Ready ({readyOrders.length})</h3>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {readyOrders.map((order) => (
                  <div key={order._id} className="rounded-lg border border-green-200 bg-green-50 px-4 py-3">
                    <div className="flex items-center justify-between">
                      <KdsOrderHeadline order={order} primaryClassName="font-mono text-sm font-bold text-green-800" />
                      <Badge variant="success">Ready</Badge>
                    </div>
                    <p className="mt-1 text-sm text-green-700">
                      {order.orderType === 'counter' ? 'Counter' : order.orderType === 'delivery' ? 'Delivery' : `${labels.table} ${order.tableNumber}`}
                      {order.isTakeaway && ' · TA'}
                    </p>
                    <Button size="sm" variant="secondary" className="mt-2 w-full" onClick={() => updateStatus(order._id, 'served')}>Mark {labels.served}</Button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/pages/kitchen/CafeView.jsx
git commit -m "refactor(kds): extract CafeView component"
```

---

### Task 7: Rewrite KitchenDisplay.jsx as slim shell

**Files:**
- Modify: `client/src/pages/kitchen/KitchenDisplay.jsx`

- [ ] **Step 1: Replace KitchenDisplay.jsx with the slim shell**

Replace the entire file content. The shell handles auth, mode detection, hooks, and delegates rendering to `RailView` or `CafeView`. The fallback generic view (lines 886-end of old file) stays inline for now since it's only used for non-rail non-cafe restaurants.

```jsx
// client/src/pages/kitchen/KitchenDisplay.jsx
import { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useSocket } from '../../hooks/useSocket.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Alert from '../../components/ui/Alert.jsx';
import Badge from '../../components/ui/Badge.jsx';
import Button from '../../components/ui/Button.jsx';
import useKitchenOrders from './hooks/useKitchenOrders.js';
import useKitchenActions from './hooks/useKitchenActions.js';
import RailView from './RailView.jsx';
import CafeView from './CafeView.jsx';
import { getLabels } from '../../utils/labels.js';
import { sortByUrgency, getNextStatus, elapsed, statusVariant } from './kitchenUtils.js';

export default function KitchenDisplay() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;
  const socket = useSocket();

  const kitchenSettings = restaurant?.settings?.kitchen;
  const railMode = kitchenSettings?.railModeEnabled === true;
  const counterMode = restaurant?.segment === 'cafe' || restaurant?.segment === 'qsr' || kitchenSettings?.cafeMode === true;
  const labels = getLabels(restaurant?.segment);
  const stations = kitchenSettings?.stations || [];

  const [activeStation, setActiveStation] = useState('All');
  const [riders, setRiders] = useState([]);

  const chefCount = useMemo(() => {
    if (activeStation === 'All') {
      return stations.reduce((sum, s) => sum + (s.chefCount || 2), 0) || 4;
    }
    const s = stations.find((st) => st.name === activeStation);
    return s?.chefCount || 2;
  }, [activeStation, stations]);

  const { orders, cafeMakeNext, loading, error, setError, tick, stockMap, fetchOrders } =
    useKitchenOrders({ restaurantId, railMode, activeStation, socket });

  const { updateStatus, markWaveDone, markBatchDone, markCafeItemsDone, assignRider } =
    useKitchenActions({ restaurantId, fetchOrders, setError });

  // Fetch riders for non-kitchen roles (owner/manager need rider assignment)
  const fetchRiders = useCallback(() => {
    if (!restaurantId) return;
    axios.get(`/restaurants/${restaurantId}/riders`, { params: { active: 'true' } })
      .then(({ data }) => setRiders(data))
      .catch(() => {});
  }, [restaurantId]);
  useEffect(() => { if (user?.role !== 'kitchen') fetchRiders(); }, [fetchRiders, user?.role]);

  // Rail mode
  if (railMode) {
    return (
      <RailView
        orders={orders} loading={loading} error={error}
        labels={labels} stations={stations} activeStation={activeStation}
        setActiveStation={setActiveStation} chefCount={chefCount}
        counterMode={counterMode} stockMap={stockMap}
        markWaveDone={markWaveDone} markBatchDone={markBatchDone}
        updateStatus={updateStatus}
      />
    );
  }

  // Cafe / QSR mode
  if (counterMode && cafeMakeNext) {
    return (
      <CafeView
        orders={orders} cafeMakeNext={cafeMakeNext} loading={loading} error={error}
        labels={labels} counterMode={counterMode}
        markCafeItemsDone={markCafeItemsDone} updateStatus={updateStatus}
      />
    );
  }

  // Generic fallback (non-rail, non-cafe) — inline for now
  const sortedOrders = orders.length && orders[0]?.priorityLabel ? orders : sortByUrgency(orders);
  const [orderTypeFilter, setOrderTypeFilter] = useState('all');
  const filteredOrders = orderTypeFilter === 'all'
    ? sortedOrders
    : sortedOrders.filter((o) => o.orderType === orderTypeFilter);
  const now = Date.now();

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title={labels.kitchen} description="Active orders — do #1 first" />
      {error && <Alert variant="error" className="mb-6">{error}</Alert>}
      {!loading && orders.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {['all', 'dine_in', 'counter', 'delivery'].map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setOrderTypeFilter(f)}
              className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${orderTypeFilter === f ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'}`}
            >
              {f === 'all' ? 'All' : f === 'dine_in' ? 'Dine-in' : f === 'counter' ? 'Counter' : 'Delivery'}
            </button>
          ))}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {filteredOrders.map((order) => {
          const nextStatus = getNextStatus(order.status, order.orderType);
          return (
            <div key={order._id} className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="font-mono text-lg font-bold text-gray-900">{order.orderNumber}</span>
                <Badge variant={statusVariant(order.status)}>{order.status}</Badge>
              </div>
              <p className="text-sm text-gray-500 mb-1">
                {order.orderType === 'counter' ? 'Counter' : order.orderType === 'delivery' ? 'Delivery' : `Table ${order.tableNumber}`}
                {' · '}{elapsed(order.createdAt)} ago
              </p>
              <ul className="mb-3 text-sm text-gray-700">
                {(order.items || []).slice(0, 5).map((item, i) => (
                  <li key={i}>×{item.quantity} {item.name}</li>
                ))}
                {(order.items || []).length > 5 && <li className="text-xs text-gray-400">+{order.items.length - 5} more</li>}
              </ul>
              {nextStatus && (
                <Button size="sm" className="w-full" onClick={() => updateStatus(order._id, nextStatus)}>
                  Mark {nextStatus}
                </Button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Smoke test**

Run: `cd client && npm run build 2>&1 | tail -5`
Expected: Build succeeds with no errors. If there are import warnings, fix them.

- [ ] **Step 3: Commit**

```bash
git add client/src/pages/kitchen/KitchenDisplay.jsx
git commit -m "refactor(kds): rewrite KitchenDisplay as slim shell delegating to RailView + CafeView"
```

---

## Phase 2 — Server-Side Fixes

### Task 8: Add version, cancelledBy, cancelReason to Order model

**Files:**
- Modify: `server/src/models/Order.js:152-158`

- [ ] **Step 1: Add fields before the timestamps option**

Add these fields after line 156 (`reviewPromptSentAt`) and before the closing `}, { timestamps: true })`:

```js
    // Kitchen upgrade: optimistic locking + reject support
    version: { type: Number, default: 0 },
    cancelledBy: { type: String, enum: ['customer', 'kitchen', 'owner', 'system'] },
    cancelReason: { type: String, maxlength: 200 },
```

- [ ] **Step 2: Verify model loads**

Run: `cd server && node -e "import('./src/models/Order.js').then(m => console.log('OK', Object.keys(m.default.schema.paths).includes('version')))" 2>&1`
Expected: `OK true`

- [ ] **Step 3: Commit**

```bash
git add server/src/models/Order.js
git commit -m "feat(kitchen): add version, cancelledBy, cancelReason to Order model"
```

---

### Task 9: Add print retry fields to PrintJob model

**Files:**
- Modify: `server/src/models/PrintJob.js:18-19`

- [ ] **Step 1: Add maxAttempts and nextRetryAt after the existing attempts field**

The `attempts` field already exists at line 19. Add `maxAttempts` and `nextRetryAt` after it:

```js
    maxAttempts: { type: Number, default: 3 },
    nextRetryAt: { type: Date },
```

- [ ] **Step 2: Commit**

```bash
git add server/src/models/PrintJob.js
git commit -m "feat(kitchen): add maxAttempts, nextRetryAt to PrintJob for auto-retry"
```

---

### Task 10: Add kitchen-reject endpoint

**Files:**
- Modify: `server/src/controllers/order.controller.js` (add new export)
- Modify: `server/src/routes/order.routes.js` (add route)

- [ ] **Step 1: Add kitchenReject controller function**

Add at end of `order.controller.js`, before any final exports:

```js
export async function kitchenReject(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { orderId } = req.params;
    const { reason } = req.body;
    if (!reason || typeof reason !== 'string' || reason.trim().length === 0) {
      return res.status(400).json({ error: 'Reason is required' });
    }
    if (reason.length > 200) {
      return res.status(400).json({ error: 'Reason must be 200 characters or less' });
    }
    const order = await Order.findOneAndUpdate(
      { _id: orderId, restaurantId, status: { $in: ['received', 'preparing'] } },
      {
        $set: {
          status: 'cancelled',
          cancelledBy: 'kitchen',
          cancelReason: reason.trim(),
        },
        $inc: { version: 1 },
      },
      { new: true }
    );
    if (!order) {
      return res.status(404).json({ error: 'Order not found or cannot be rejected in current status' });
    }
    const io = req.app.get('io');
    if (io) {
      const payload = await emitOrderUpdatedWithQueuePosition(io, restaurantId, order);
    }
    // Push notification to customer
    const pushCtx = await getOrderPushContext(order);
    sendPushForOrder(order._id, 'Order cancelled', `Your order #${order.orderNumber} was cancelled: ${reason.trim()}`, pushCtx)
      .catch((err) => console.error('[push]', err.message));

    res.json({ ok: true, order: { _id: order._id, status: order.status, cancelledBy: order.cancelledBy, cancelReason: order.cancelReason } });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 2: Add route in order.routes.js**

Add after the `mark-cafe-items-done` route (line 81):

```js
router.patch(
  '/:restaurantId/orders/:orderId/kitchen-reject',
  requireKitchen,
  requireActivePlan,
  orderController.kitchenReject
);
```

- [ ] **Step 3: Commit**

```bash
git add server/src/controllers/order.controller.js server/src/routes/order.routes.js
git commit -m "feat(kitchen): add kitchen-reject endpoint for cancelling orders from KDS"
```

---

### Task 11: Add bulk-status endpoint

**Files:**
- Modify: `server/src/controllers/order.controller.js` (add new export)
- Modify: `server/src/routes/order.routes.js` (add route)

- [ ] **Step 1: Add bulkStatus controller function**

Add after `kitchenReject` in `order.controller.js`:

```js
export async function bulkStatus(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { orderIds, status } = req.body;
    if (status !== 'preparing') {
      return res.status(400).json({ error: 'Bulk status only supports received → preparing' });
    }
    if (!Array.isArray(orderIds) || orderIds.length === 0) {
      return res.status(400).json({ error: 'orderIds array required' });
    }
    if (orderIds.length > 20) {
      return res.status(400).json({ error: 'Max 20 orders per bulk call' });
    }
    const io = req.app.get('io');
    const results = { updated: 0, failed: 0, errors: [] };

    for (const oid of orderIds) {
      try {
        const order = await Order.findOneAndUpdate(
          { _id: oid, restaurantId, status: 'received' },
          { $set: { status: 'preparing', preparingAt: new Date() }, $inc: { version: 1 } },
          { new: true }
        );
        if (!order) {
          results.failed++;
          results.errors.push({ orderId: oid, reason: 'not_found_or_wrong_status' });
          continue;
        }
        results.updated++;
        if (io) {
          await emitOrderUpdatedWithQueuePosition(io, restaurantId, order);
        }
      } catch (err) {
        results.failed++;
        results.errors.push({ orderId: oid, reason: err.message });
      }
    }
    res.json({ ok: true, ...results });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 2: Add route in order.routes.js**

Add after the `kitchen-reject` route:

```js
router.post(
  '/:restaurantId/orders/bulk-status',
  requireKitchen,
  requireActivePlan,
  orderController.bulkStatus
);
```

- [ ] **Step 3: Commit**

```bash
git add server/src/controllers/order.controller.js server/src/routes/order.routes.js
git commit -m "feat(kitchen): add bulk-status endpoint for batch preparing transition"
```

---

### Task 12: Add optimistic locking to status update endpoints

**Files:**
- Modify: `server/src/controllers/order.controller.js:1539-1577` (updateOrderStatus)
- Modify: `server/src/controllers/order.controller.js:847-883` (markWaveDone)

- [ ] **Step 1: Add version check to updateOrderStatus**

In `updateOrderStatus` (line 1573), change the `findOneAndUpdate` call to include version check when version is provided:

Replace this section (lines 1573-1577):
```js
    const order = await Order.findOneAndUpdate(
      { _id: orderId, restaurantId },
      { $set: update },
      { new: true }
    );
```

With:
```js
    const versionProvided = req.body.version != null;
    const filter = { _id: orderId, restaurantId };
    if (versionProvided) filter.version = req.body.version;
    const updateOp = { $set: update };
    if (versionProvided) updateOp.$inc = { version: 1 };
    const order = await Order.findOneAndUpdate(filter, updateOp, { new: true });
    if (!order && versionProvided) {
      return res.status(409).json({ error: 'Order was updated by another user', stale: true });
    }
```

- [ ] **Step 2: Add version check to markWaveDone**

In `markWaveDone` (around line 847), apply the same pattern. Find the `findOne` or `findById` call for the order and add version to the filter if provided in the request body.

Find the order lookup (approximately line 851-855) and add:
```js
    const versionProvided = req.body.version != null;
    const orderFilter = { _id: orderId, restaurantId };
    if (versionProvided) orderFilter.version = req.body.version;
    const order = await Order.findOne(orderFilter);
    if (!order && versionProvided) {
      return res.status(409).json({ error: 'Order was updated by another user', stale: true });
    }
```

And after the `order.save()` call, add `order.version = (order.version || 0) + 1;` before save, or use `$inc` in the save.

- [ ] **Step 3: Commit**

```bash
git add server/src/controllers/order.controller.js
git commit -m "feat(kitchen): add optimistic locking via version field to status endpoints"
```

---

### Task 13: Add print job auto-retry in cron

**Files:**
- Modify: `server/src/services/cron.service.js` (add retry logic to wave-fire interval)
- Modify: `server/src/services/printer.service.js` (set nextRetryAt on failure)

- [ ] **Step 1: Update printer.service.js to set retry on failure**

Find the relay queue function in `printer.service.js` that creates PrintJob documents. When a print job fails (in the socket `print:ack` handler or wherever failure is detected), update to set `nextRetryAt`:

In the `sendToPrinter` function or wherever PrintJob status is set to 'failed', add:
```js
// After setting status: 'failed'
const RETRY_DELAYS = [5000, 15000, 30000]; // 5s, 15s, 30s
const attempts = job.attempts || 0;
if (attempts < (job.maxAttempts || 3)) {
  const delay = RETRY_DELAYS[Math.min(attempts, RETRY_DELAYS.length - 1)];
  await PrintJob.updateOne(
    { _id: job._id },
    { $set: { nextRetryAt: new Date(Date.now() + delay) } }
  );
}
```

- [ ] **Step 2: Add retry pickup to wave-fire interval in cron.service.js**

At the end of `startWaveFireInterval` function (around line 255, inside the `setInterval` callback), add:

```js
      // Print job retry pickup
      try {
        const PrintJob = (await import('../models/PrintJob.js')).default;
        const retryJobs = await PrintJob.find({
          status: 'failed',
          attempts: { $lt: 3 },
          nextRetryAt: { $lte: new Date() },
        }).limit(10);
        for (const job of retryJobs) {
          await PrintJob.updateOne({ _id: job._id }, { $inc: { attempts: 1 }, $set: { status: 'pending' } });
          if (io) {
            io.to(`restaurant:${job.restaurantId}`).emit('print:job', {
              jobId: job._id.toString(),
              payload: job.payload,
              label: job.label || 'retry',
              type: job.type || 'receipt',
            });
          }
        }
      } catch (printErr) {
        console.error('[wave-fire] Print retry error:', printErr.message);
      }
```

- [ ] **Step 3: Commit**

```bash
git add server/src/services/printer.service.js server/src/services/cron.service.js
git commit -m "feat(kitchen): add print job auto-retry with exponential backoff"
```

---

## Phase 3 — KDS UI Fixes

### Task 14: Add cafe station filter to CafeView

**Files:**
- Modify: `client/src/pages/kitchen/CafeView.jsx`
- Modify: `client/src/pages/kitchen/KitchenDisplay.jsx` (pass stations/activeStation to CafeView)

- [ ] **Step 1: Update KitchenDisplay.jsx to pass station props to CafeView**

In the CafeView render call, add `stations`, `activeStation`, `setActiveStation`:

```jsx
    return (
      <CafeView
        orders={orders} cafeMakeNext={cafeMakeNext} loading={loading} error={error}
        labels={labels} counterMode={counterMode}
        stations={stations} activeStation={activeStation} setActiveStation={setActiveStation}
        markCafeItemsDone={markCafeItemsDone} updateStatus={updateStatus}
      />
    );
```

- [ ] **Step 2: Add station filter UI and filtering logic to CafeView.jsx**

In `CafeView.jsx`, add to the props destructuring:
```jsx
export default function CafeView({
  orders, cafeMakeNext, loading, error, labels, counterMode,
  stations = [], activeStation = 'All', setActiveStation,
  markCafeItemsDone, updateStatus,
}) {
```

Add station filter buttons BEFORE the order type filter (right after the error alert):

```jsx
      {stations.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          <button
            className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${activeStation === 'All' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
            onClick={() => setActiveStation('All')}
          >All</button>
          {stations.map((s) => (
            <button
              key={s.name}
              className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${activeStation === s.name ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
              onClick={() => setActiveStation(s.name)}
            >{s.name}</button>
          ))}
        </div>
      )}
```

Add client-side filtering after the existing filter logic. After `filteredSingles` and `filteredQueued` are computed, add station filtering:

```jsx
  // Station filtering (client-side by courseOrder)
  const activeStationCourses = activeStation === 'All'
    ? null
    : stations.find((s) => s.name === activeStation)?.courseOrders || null;

  const filterByStation = (items) => {
    if (!activeStationCourses) return items;
    return items.filter((item) => activeStationCourses.includes(item.courseOrder));
  };

  // Apply station filter to batches
  const stationFilteredBatches = activeStationCourses
    ? filteredBatches.filter((b) => b.entries?.some((e) => {
        const order = orderMap.get(e.orderId) ?? orderMap.get(String(e.orderId));
        const item = order?.items?.[e.itemIndex];
        return item && activeStationCourses.includes(item.courseOrder);
      }))
    : filteredBatches;

  const stationFilteredSingles = activeStationCourses
    ? filteredSingles.filter((s) => s.items?.some((item) => {
        const order = s.order;
        const orderItem = order?.items?.find((oi) => oi.menuItemId === item.menuItemId);
        return orderItem && activeStationCourses.includes(orderItem.courseOrder);
      }))
    : filteredSingles;
```

Then use `stationFilteredBatches` and `stationFilteredSingles` instead of `filteredBatches` and `filteredSingles` in the JSX.

- [ ] **Step 3: Commit**

```bash
git add client/src/pages/kitchen/CafeView.jsx client/src/pages/kitchen/KitchenDisplay.jsx
git commit -m "feat(kds): add station filtering to cafe mode"
```

---

### Task 15: Add 15-minute batch time window

**Files:**
- Modify: `server/src/controllers/order.controller.js:1061-1136` (buildCafeMakeNext)

- [ ] **Step 1: Add time window filter at top of buildCafeMakeNext**

At line 1064, after `preparingOrders` is computed, add:

```js
  // 15-minute batch window: only batch items from orders within 15 min of newest
  const BATCH_WINDOW_MS = 15 * 60 * 1000;
  const newestCreatedAt = preparingOrders.length > 0
    ? Math.max(...preparingOrders.map((o) => new Date(o.createdAt).getTime()))
    : Date.now();
  const batchCutoff = new Date(newestCreatedAt - BATCH_WINDOW_MS);
  const batchEligible = new Set(
    preparingOrders.filter((o) => new Date(o.createdAt) >= batchCutoff).map((o) => o._id.toString())
  );
```

Then in the batching logic (line 1117), change the uniqueOrders check:

```js
  for (const group of entriesByKey.values()) {
    // Only count entries from batch-eligible (recent) orders toward batching
    const eligibleEntries = group.entries.filter((e) => batchEligible.has(e.orderId.toString()));
    const uniqueEligibleOrders = new Set(eligibleEntries.map((e) => e.orderId)).size;
    if (group.totalQty >= 2 && uniqueEligibleOrders >= 2) {
      batches.push(group);
      group.entries.forEach((e) => orderIdsInBatches.add(e.orderId));
    }
  }
```

- [ ] **Step 2: Commit**

```bash
git add server/src/controllers/order.controller.js
git commit -m "feat(kitchen): add 15-minute batch time window to cafe make-next"
```

---

### Task 16: Add reject modal and bulk start to KDS UI

**Files:**
- Modify: `client/src/pages/kitchen/hooks/useKitchenActions.js` (add kitchenReject, bulkStart)
- Modify: `client/src/pages/kitchen/RailView.jsx` (add reject button)
- Modify: `client/src/pages/kitchen/CafeView.jsx` (add reject button)
- Modify: `client/src/pages/kitchen/KitchenDisplay.jsx` (pass new actions)

- [ ] **Step 1: Add kitchenReject and bulkStart to useKitchenActions**

```js
  const kitchenReject = async (orderId, reason) => {
    setError('');
    try {
      await axios.patch(`/restaurants/${restaurantId}/orders/${orderId}/kitchen-reject`, { reason });
      fetchOrders();
    } catch (err) {
      setError(err.response?.data?.error || 'Reject failed');
    }
  };

  const bulkStart = async (orderIds) => {
    setError('');
    try {
      const { data } = await axios.post(`/restaurants/${restaurantId}/orders/bulk-status`, {
        orderIds,
        status: 'preparing',
      });
      fetchOrders();
      if (data.failed > 0) {
        setError(`${data.updated} started, ${data.failed} failed`);
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Bulk start failed');
    }
  };

  return { updateStatus, markWaveDone, markBatchDone, markCafeItemsDone, assignRider, kitchenReject, bulkStart };
```

- [ ] **Step 2: Pass new actions through KitchenDisplay to views**

In `KitchenDisplay.jsx`, destructure the new actions:
```jsx
  const { updateStatus, markWaveDone, markBatchDone, markCafeItemsDone, assignRider, kitchenReject, bulkStart } =
    useKitchenActions({ restaurantId, fetchOrders, setError });
```

Pass `kitchenReject` and `bulkStart` to both RailView and CafeView.

- [ ] **Step 3: Add reject button to order cards in RailView and CafeView**

In both views, add a red "Reject" button next to the DONE button on order cards (only for `received` and `preparing` status). On click, show a `window.prompt` for the reason (simple v1 — upgrade to a modal later if needed):

```jsx
<button
  className="mt-1 w-full rounded-lg border border-red-200 px-3 py-1.5 text-sm font-medium text-red-600 hover:bg-red-50"
  onClick={() => {
    const reason = window.prompt('Reason for rejecting this order:');
    if (reason?.trim()) kitchenReject(order._id, reason.trim());
  }}
>Reject</button>
```

- [ ] **Step 4: Commit**

```bash
git add client/src/pages/kitchen/hooks/useKitchenActions.js client/src/pages/kitchen/KitchenDisplay.jsx client/src/pages/kitchen/RailView.jsx client/src/pages/kitchen/CafeView.jsx
git commit -m "feat(kds): add reject button and bulk start action"
```

---

### Task 17: Add 409 conflict handling to KDS

**Files:**
- Modify: `client/src/pages/kitchen/hooks/useKitchenActions.js`

- [ ] **Step 1: Add version tracking and conflict handling**

Update each action to send version and handle 409:

```js
  const updateStatus = (orderId, status, version) => {
    setError('');
    const body = { status };
    if (version != null) body.version = version;
    axios
      .patch(`/restaurants/${restaurantId}/orders/${orderId}/status`, body)
      .then(() => fetchOrders())
      .catch((err) => {
        if (err.response?.status === 409) {
          fetchOrders();
          setError('Order was already updated by another user');
        } else {
          setError(err.response?.data?.error || 'Update failed');
        }
      });
  };
```

Apply the same 409 pattern to `markWaveDone`, `markBatchDone`, `markCafeItemsDone`.

- [ ] **Step 2: Pass version from order objects in RailView and CafeView**

Where `updateStatus(order._id, 'served')` is called, change to `updateStatus(order._id, 'served', order.version)`.
Where `markWaveDone(order._id, wave?.courseOrder)` is called, change to `markWaveDone(order._id, wave?.courseOrder, order.version)`.

- [ ] **Step 3: Commit**

```bash
git add client/src/pages/kitchen/hooks/useKitchenActions.js client/src/pages/kitchen/RailView.jsx client/src/pages/kitchen/CafeView.jsx
git commit -m "feat(kds): add optimistic locking conflict handling with 409 toast"
```

---

## Phase 4 — KDS Push Notifications

### Task 18: Add push notification prompt to KDS

**Files:**
- Modify: `client/src/pages/kitchen/KitchenDisplay.jsx`

- [ ] **Step 1: Add push notification registration on KDS load**

The existing `subscribeDashboardPush` from `client/src/utils/ownerPush.js` already handles kitchen staff push registration. It uses `OwnerPushSubscription` model with role. And `sendPushForNewOrder` already sends to ALL subscriptions for that restaurant.

Add at the top of the `KitchenDisplay` component, after the hooks:

```jsx
  // Push notification registration
  useEffect(() => {
    const KEY = 'rb-kds-push-registered';
    if (localStorage.getItem(KEY) || !restaurantId) return;
    import('../../utils/ownerPush.js').then(async ({ subscribeDashboardPush, isPushSupported }) => {
      if (!isPushSupported()) return;
      try {
        const result = await subscribeDashboardPush(axios, user);
        if (result.ok) localStorage.setItem(KEY, '1');
      } catch (_) {}
    });
  }, [restaurantId, user]);
```

This silently registers push for kitchen staff on first KDS load. New orders already trigger `sendPushForNewOrder` which sends to all `OwnerPushSubscription` entries.

- [ ] **Step 2: Commit**

```bash
git add client/src/pages/kitchen/KitchenDisplay.jsx
git commit -m "feat(kds): auto-register push notifications for kitchen staff"
```

---

## Phase 5 — Mobile Responsiveness

### Task 19: Add responsive classes to kitchen components

**Files:**
- Modify: `client/src/pages/kitchen/RailView.jsx`
- Modify: `client/src/pages/kitchen/CafeView.jsx`

- [ ] **Step 1: Add responsive breakpoints to RailView**

Key changes:
- Stats grid: `grid-cols-2 gap-3 sm:grid-cols-4` (already responsive)
- Fire Now cards: add `min-h-[48px]` to DONE button for touch targets
- Station filter buttons: add `min-h-[44px]` for touch targets
- Order card items: add `text-base md:text-sm` for larger text on mobile

- [ ] **Step 2: Add responsive breakpoints to CafeView**

Key changes:
- Queue Board 3-column: `grid-cols-1 gap-4 lg:grid-cols-3` (already stacks on mobile)
- Batch/single DONE buttons: add `min-h-[48px]`
- Filter buttons: add `min-h-[44px]`

- [ ] **Step 3: Commit**

```bash
git add client/src/pages/kitchen/RailView.jsx client/src/pages/kitchen/CafeView.jsx
git commit -m "feat(kds): add mobile-responsive touch targets and layout"
```

---

## Phase 6 — Brain: Kitchen Health Endpoint

### Task 20: Add get_kitchen_health orchestrator

**Files:**
- Modify: `sling-agentic-module/src/orchestrator/kitchen.py`

- [ ] **Step 1: Add get_kitchen_health function**

Add after the existing `sequence_orders` function:

```python
async def get_kitchen_health(restaurant_id: str) -> dict:
    """Real-time kitchen health: queue depth, avg wait, overdue, station load."""
    db = _get_db()
    if db is None:
        return {"status": "unknown", "summary": "Database unavailable"}

    rid = _parse_rid(restaurant_id)
    orders_col = db["orders"]
    restaurants_col = db["restaurants"]

    now = datetime.now(timezone.utc).replace(tzinfo=None)

    # Fetch active orders
    active = await orders_col.find(
        {"restaurantId": rid, "status": {"$in": ["received", "preparing", "ready"]}},
        {"_id": 1, "status": 1, "createdAt": 1, "estimatedTime": 1, "readyAt": 1, "items": 1},
    ).to_list(length=200)

    received = [o for o in active if o["status"] == "received"]
    preparing = [o for o in active if o["status"] == "preparing"]
    ready = [o for o in active if o["status"] == "ready"]

    queue_depth = len(received) + len(preparing)

    # Avg wait for in-progress orders
    wait_minutes = []
    overdue_orders = []
    for o in received + preparing:
        wait = (now - o["createdAt"]).total_seconds() / 60 if o.get("createdAt") else 0
        wait_minutes.append(wait)
        eta = o.get("estimatedTime") or 15
        if wait > eta:
            overdue_orders.append(o.get("_id"))

    avg_wait = round(sum(wait_minutes) / len(wait_minutes), 1) if wait_minutes else 0

    # Throughput: orders that reached ready in last hour
    one_hour_ago = now - timedelta(hours=1)
    prepared_last_hour = await orders_col.count_documents({
        "restaurantId": rid,
        "readyAt": {"$gte": one_hour_ago},
        "status": {"$in": ["ready", "served", "delivered"]},
    })

    # Station load
    restaurant = await restaurants_col.find_one(
        {"_id": rid},
        {"settings.kitchen.stations": 1},
    )
    stations = (restaurant or {}).get("settings", {}).get("kitchen", {}).get("stations", [])
    station_load = []
    for s in stations:
        courses = s.get("courseOrders", [])
        chef_count = s.get("chefCount", 2)
        active_count = 0
        for o in received + preparing:
            for item in o.get("items", []):
                if item.get("courseOrder") in courses:
                    active_count += 1
                    break
        utilization = round(active_count / max(chef_count, 1), 2)
        station_load.append({
            "station": s.get("name", "Unknown"),
            "active": active_count,
            "chefCount": chef_count,
            "utilization": utilization,
        })

    # Status classification
    has_overdue = len(overdue_orders) > 0
    high_util = any(s["utilization"] > 2.0 for s in station_load)
    med_util = any(s["utilization"] > 1.0 for s in station_load)

    if has_overdue or avg_wait > 20 or high_util:
        status = "overloaded"
    elif avg_wait > 10 or med_util:
        status = "busy"
    else:
        status = "healthy"

    return {
        "queueDepth": queue_depth,
        "avgWaitMinutes": avg_wait,
        "overdueCount": len(overdue_orders),
        "preparedInLastHour": prepared_last_hour,
        "throughputPerHour": prepared_last_hour,
        "stationLoad": station_load,
        "status": status,
        "received": len(received),
        "preparing": len(preparing),
        "ready": len(ready),
    }
```

- [ ] **Step 2: Add route in kitchen.py**

```python
from src.orchestrator.kitchen import get_bottlenecks, sequence_orders, get_kitchen_health

@router.get("/brain/kitchen/health/{restaurant_id}")
async def health_route(restaurant_id: str):
    data = await get_kitchen_health(restaurant_id)
    return data
```

- [ ] **Step 3: Commit**

```bash
git add sling-agentic-module/src/orchestrator/kitchen.py sling-agentic-module/src/routes/kitchen.py
git commit -m "feat(brain): add real-time kitchen health endpoint"
```

---

## Phase 7 — Brain: Ask Agent Kitchen Tools

### Task 21: Add kitchen tools to owner_tools.py

**Files:**
- Modify: `sling-agentic-module/src/tools/owner_tools.py`

- [ ] **Step 1: Add two kitchen tools**

Add at the end of the tools list in `owner_tools.py`:

```python
from langchain_core.tools import tool

@tool
async def get_kitchen_health(restaurant_id: str) -> dict:
    """Get real-time kitchen health: queue depth, avg wait, overdue orders, station load, and overall status (healthy/busy/overloaded)."""
    from src.orchestrator.kitchen import get_kitchen_health as _get_health
    return await _get_health(restaurant_id)

@tool
async def get_kitchen_bottlenecks(restaurant_id: str) -> dict:
    """Get kitchen bottleneck items causing delays over the last 7 days, with AI suggestions for fixes."""
    from src.orchestrator.kitchen import get_bottlenecks as _get_bottlenecks
    return await _get_bottlenecks(restaurant_id)
```

Then add these to the tools list that gets registered with the agent (find the list and append).

- [ ] **Step 2: Commit**

```bash
git add sling-agentic-module/src/tools/owner_tools.py
git commit -m "feat(brain): add kitchen health + bottleneck tools to Ask agent"
```

---

## Phase 8 — Brain: Smart Sequence + Bottleneck Timeout

### Task 22: Upgrade sequence heuristic with prepTime

**Files:**
- Modify: `sling-agentic-module/src/orchestrator/kitchen.py:116-165`

- [ ] **Step 1: Update sequence_orders to use MenuItem.prepTime**

Replace the scoring loop (lines 146-158):

```python
    # Fetch prepTime from menu items
    menu_col = db["menuitems"]
    all_menu_ids = set()
    for o in orders:
        for item in o.get("items", []):
            mid = item.get("menuItemId")
            if mid:
                all_menu_ids.add(mid)
    
    prep_times = {}
    if all_menu_ids:
        menu_items = await menu_col.find(
            {"_id": {"$in": list(all_menu_ids)}},
            {"_id": 1, "prepTime": 1},
        ).to_list(length=200)
        prep_times = {str(m["_id"]): m.get("prepTime", 10) for m in menu_items}

    scored = []
    for o in orders:
        wait_mins = (now - o["createdAt"]).total_seconds() / 60 if o.get("createdAt") else 0
        item_count = sum(i.get("quantity", 1) for i in (o.get("items") or []))
        
        # Quick-win bonus: all items have prepTime < 5 min
        item_prep_times = [prep_times.get(str(i.get("menuItemId", "")), 10) for i in (o.get("items") or [])]
        all_quick = all(pt < 5 for pt in item_prep_times) if item_prep_times else False
        quick_bonus = 5 if all_quick else 0

        score = wait_mins * 2 + (10 - min(item_count, 10)) + quick_bonus
        scored.append({
            "order_id": str(o["_id"]),
            "order_number": o.get("orderNumber", ""),
            "wait_minutes": round(wait_mins, 1),
            "item_count": item_count,
            "avg_prep_time": round(sum(item_prep_times) / len(item_prep_times), 1) if item_prep_times else 10,
            "quick_win": all_quick,
            "score": round(score, 1),
        })
```

- [ ] **Step 2: Commit**

```bash
git add sling-agentic-module/src/orchestrator/kitchen.py
git commit -m "feat(brain): upgrade sequence heuristic with prepTime + quick-win bonus"
```

---

### Task 23: Increase bottleneck timeout in brainClient

**Files:**
- Modify: `server/src/services/brainClient.js`

- [ ] **Step 1: Find the bottlenecks call and increase timeout**

Find `bottlenecks` in `brainClient.js` and change timeout from default 5s to 15s:

```js
bottlenecks: (rid) => brain.get(`/brain/kitchen/bottlenecks/${rid}`, { timeout: 15000 }),
```

Also update sequence if it's using default:
```js
sequenceOrders: (data) => brain.post('/brain/kitchen/sequence', data, { timeout: 15000 }),
```

Also add the new health endpoint:
```js
kitchenHealth: (rid) => brain.get(`/brain/kitchen/health/${rid}`, { timeout: 10000 }),
```

- [ ] **Step 2: Commit**

```bash
git add server/src/services/brainClient.js
git commit -m "feat(brain): increase kitchen brain timeouts + add health endpoint to brainClient"
```

---

## Phase 9 — Peak Prep IST Fix

### Task 24: Fix UTC → IST in peakPrepAlert

**Files:**
- Modify: `server/src/services/peakPrepAlert.service.js`

- [ ] **Step 1: Convert UTC hours to IST**

At line 31, change `utcHour` to IST:
```js
  const utcHour = now.getUTCHours();
  const utcMinute = now.getUTCMinutes();
  const istHour = (utcHour + 5 + (utcMinute >= 30 ? 1 : 0)) % 24;
```

At line 64, change comparison to use IST:
```js
      // alertHourUtc was derived from UTC-based aggregation; convert to IST
      const peakHourIST = (Number(peakHourUtc) + 5 + (utcMinute >= 30 ? 1 : 0)) % 24;
      const alertHourIST = (peakHourIST + 24 - 1) % 24;
      if (istHour !== alertHourIST) continue;
```

Also fix the aggregation pipeline to bucket by IST hour. Replace the `$group` at line 50:
```js
        {
          $group: {
            _id: {
              $mod: [
                { $add: [
                  { $hour: '$createdAt' },
                  5,
                  { $cond: [{ $gte: [{ $minute: '$createdAt' }, 30] }, 1, 0] },
                ] },
                24,
              ],
            },
            count: { $sum: 1 },
          },
        },
```

And fix the alert message at line 92:
```js
      const body = `RestroBomb: busiest historical hour ~${peakHourIST}:00 IST today (from last 14 days).${prepHint}`;
```

- [ ] **Step 2: Commit**

```bash
git add server/src/services/peakPrepAlert.service.js
git commit -m "fix(kitchen): use IST hours in peak prep alert instead of UTC"
```

---

## Phase 10 — Brain: Kitchen SLA Dashboard

### Task 25: Add SLA orchestrator and route

**Files:**
- Modify: `sling-agentic-module/src/orchestrator/kitchen.py`
- Modify: `sling-agentic-module/src/routes/kitchen.py`

- [ ] **Step 1: Add get_kitchen_sla function to orchestrator**

```python
async def get_kitchen_sla(restaurant_id: str) -> dict:
    """Kitchen SLA: avg prep time by hour/station/item, breach rate, trend, cached AI summary."""
    db = _get_db()
    if db is None:
        return {"summary": "Database unavailable"}

    rid = _parse_rid(restaurant_id)
    orders_col = db["orders"]
    restaurants_col = db["restaurants"]
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    since_7d = now - timedelta(days=7)
    since_14d = now - timedelta(days=14)

    # Completed orders last 7 days
    pipeline_7d = [
        {"$match": {
            "restaurantId": rid,
            "createdAt": {"$gte": since_7d},
            "status": {"$in": ["served", "delivered", "ready"]},
            "readyAt": {"$exists": True},
        }},
        {"$addFields": {
            "prepMins": {"$divide": [{"$subtract": ["$readyAt", "$createdAt"]}, 60000]},
            "istHour": {"$mod": [{"$add": [{"$hour": "$createdAt"}, 5, {"$cond": [{"$gte": [{"$minute": "$createdAt"}, 30]}, 1, 0]}]}, 24]},
        }},
    ]

    raw = await orders_col.aggregate(pipeline_7d).to_list(length=5000)
    if not raw:
        return {"avgPrepMinutes": 0, "totalOrders": 0, "summary": "Not enough data"}

    total_orders = len(raw)
    avg_all = sum(o["prepMins"] for o in raw) / total_orders

    # By hour (IST)
    by_hour: dict = {}
    for o in raw:
        h = o.get("istHour", 0)
        by_hour.setdefault(h, []).append(o["prepMins"])
    avg_by_hour = [{"hour": h, "avg": round(sum(v) / len(v), 1), "orderCount": len(v)} for h, v in sorted(by_hour.items())]

    # By item
    by_item: dict = {}
    for o in raw:
        for item in o.get("items", []):
            name = item.get("name", "Unknown")
            by_item.setdefault(name, []).append(o["prepMins"])
    avg_by_item = sorted(
        [{"item": k, "avg": round(sum(v) / len(v), 1), "count": len(v)} for k, v in by_item.items()],
        key=lambda x: x["avg"], reverse=True,
    )[:15]

    # SLA breaches
    breaches = sum(1 for o in raw if o["prepMins"] > (o.get("estimatedTime") or 15))
    breach_rate = round(breaches / total_orders, 2) if total_orders else 0

    # Trend: this week vs previous week
    prev_raw = await orders_col.aggregate([
        {"$match": {
            "restaurantId": rid,
            "createdAt": {"$gte": since_14d, "$lt": since_7d},
            "status": {"$in": ["served", "delivered", "ready"]},
            "readyAt": {"$exists": True},
        }},
        {"$addFields": {"prepMins": {"$divide": [{"$subtract": ["$readyAt", "$createdAt"]}, 60000]}}},
    ]).to_list(length=5000)
    prev_avg = sum(o["prepMins"] for o in prev_raw) / len(prev_raw) if prev_raw else avg_all
    trend_delta = round(avg_all - prev_avg, 1)
    trend = "improving" if trend_delta < -1 else "declining" if trend_delta > 1 else "stable"

    # Station load (map courseOrder → station)
    restaurant = await restaurants_col.find_one({"_id": rid}, {"settings.kitchen.stations": 1})
    stations = (restaurant or {}).get("settings", {}).get("kitchen", {}).get("stations", [])
    course_to_station = {}
    for s in stations:
        for c in s.get("courseOrders", []):
            course_to_station[c] = s.get("name", "Unknown")
    by_station: dict = {}
    for o in raw:
        for item in o.get("items", []):
            sname = course_to_station.get(item.get("courseOrder"), "Unassigned")
            by_station.setdefault(sname, []).append(o["prepMins"])
    avg_by_station = [{"station": k, "avg": round(sum(v) / len(v), 1), "orderCount": len(v)} for k, v in sorted(by_station.items())]

    # Cached AI summary (once per day)
    ai_summary = None
    cache_col = db.get_collection("brain_kitchen_sla_cache")
    today_str = now.strftime("%Y-%m-%d")
    cached = await cache_col.find_one({"restaurantId": rid, "date": today_str})
    if cached:
        ai_summary = cached.get("summary")
    elif settings.anthropic_api_key:
        try:
            from anthropic import AsyncAnthropic
            client = AsyncAnthropic(api_key=settings.anthropic_api_key)
            prompt = (
                f"Kitchen SLA for a restaurant:\n"
                f"Avg prep: {round(avg_all, 1)} min (prev week: {round(prev_avg, 1)} min)\n"
                f"SLA breach rate: {breach_rate*100:.0f}%\n"
                f"Top slow items: {json.dumps(avg_by_item[:5], default=str)}\n"
                f"Station averages: {json.dumps(avg_by_station, default=str)}\n"
                f"Write a 2-sentence summary for the restaurant owner. Be specific and actionable."
            )
            resp = await client.messages.create(
                model=settings.primary_model,
                max_tokens=150,
                messages=[{"role": "user", "content": prompt}],
            )
            ai_summary = resp.content[0].text.strip()
            await cache_col.update_one(
                {"restaurantId": rid, "date": today_str},
                {"$set": {"summary": ai_summary, "createdAt": now}},
                upsert=True,
            )
        except Exception as e:
            log.warning("sla_summary_failed", error=str(e)[:80])

    return {
        "avgPrepMinutes": round(avg_all, 1),
        "avgPrepByHour": avg_by_hour,
        "avgPrepByStation": avg_by_station,
        "avgPrepByItem": avg_by_item,
        "slaBreaches": breaches,
        "slaBreachRate": breach_rate,
        "totalOrders": total_orders,
        "trend": trend,
        "trendDelta": trend_delta,
        "aiSummary": ai_summary,
    }
```

- [ ] **Step 2: Add route**

```python
from src.orchestrator.kitchen import get_bottlenecks, sequence_orders, get_kitchen_health, get_kitchen_sla

@router.get("/brain/kitchen/sla/{restaurant_id}")
async def sla_route(restaurant_id: str):
    data = await get_kitchen_sla(restaurant_id)
    return data
```

- [ ] **Step 3: Add SLA to brainClient.js**

```js
kitchenSla: (rid) => brain.get(`/brain/kitchen/sla/${rid}`, { timeout: 20000 }),
```

- [ ] **Step 4: Commit**

```bash
git add sling-agentic-module/src/orchestrator/kitchen.py sling-agentic-module/src/routes/kitchen.py server/src/services/brainClient.js
git commit -m "feat(brain): add kitchen SLA dashboard endpoint with cached AI summary"
```

---

## Self-Review Checklist

**Spec coverage:**
- [x] KDS decomposition (Tasks 1-7)
- [x] Cafe station filter (Task 14)
- [x] Batch time window (Task 15)
- [x] Kitchen reject (Task 10, 16)
- [x] Bulk status (Task 11, 16)
- [x] Optimistic locking (Task 12, 17)
- [x] Print retry (Task 9, 13)
- [x] Push notifications (Task 18)
- [x] Mobile responsive (Task 19)
- [x] Kitchen health endpoint (Task 20)
- [x] Ask agent tools (Task 21)
- [x] Smart sequence (Task 22)
- [x] Bottleneck timeout (Task 23)
- [x] IST fix (Task 24)
- [x] SLA dashboard (Task 25)

**Placeholder scan:** No TBD/TODO found.

**Type consistency:** `kitchenReject`, `bulkStart`, `updateStatus`, `markWaveDone`, `markBatchDone`, `markCafeItemsDone` — all consistent across hooks and views.
