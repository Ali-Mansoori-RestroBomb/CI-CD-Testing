import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { Link } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useSocket } from '../../hooks/useSocket.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Alert from '../../components/ui/Alert.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Badge from '../../components/ui/Badge.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { IconKitchen } from '../../components/icons/index.jsx';
import { getLabels } from '../../utils/labels.js';

const STATUS_FLOW = ['received', 'preparing', 'ready', 'served'];
const STATUS_FLOW_DELIVERY = ['received', 'preparing', 'ready', 'out_for_delivery', 'delivered'];

function getCourseLabels(labels) {
  return { 1: labels.starters, 2: labels.mainCourse, 3: labels.riceBread, 4: labels.desserts, 5: labels.beverages };
}

const DEFAULT_ETA_MIN = 15;

function StockBadge({ menuItemId, stockMap }) {
  const info = stockMap[menuItemId];
  if (!info || info.stockRemaining == null) return null;
  if (info.stockRemaining <= 0) return <span className="ml-1 inline-block rounded bg-red-100 px-1 text-[10px] font-bold text-red-700">SOLD OUT</span>;
  if (info.stockRemaining < 5) return <span className="ml-1 inline-block rounded bg-amber-100 px-1 text-[10px] font-bold text-amber-700">{info.stockRemaining} left</span>;
  return null;
}
const TICK_MS = 10000;
const WARN_MINUTES = 5;

function getExpectedReadyAt(order) {
  const created = new Date(order.createdAt).getTime();
  const etaMin = order.estimatedTime != null ? Number(order.estimatedTime) : DEFAULT_ETA_MIN;
  return created + etaMin * 60 * 1000;
}

function getMinutesRemaining(order, now = Date.now()) {
  return Math.floor((getExpectedReadyAt(order) - now) / 60000);
}

/** Counter KDS: large token #, smaller internal order ref when both exist (spec §7.2). */
function kdsCounterDisplay(order) {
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

function KdsOrderHeadline({ order, primaryClassName, secondaryClassName }) {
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

function kdsCafeEntryOrderLabel(entry, orderMap) {
  const id = entry?.orderId;
  const o = id != null ? orderMap.get(id) ?? orderMap.get(String(id)) : null;
  const cd = kdsCounterDisplay(o);
  if (cd) return cd.secondary ? `#${cd.primary} · ${cd.secondary}` : `#${cd.primary}`;
  return entry?.orderNumber ?? '—';
}

function sortByUrgency(orders) {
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

function buildBatchCards(orders) {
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

export default function KitchenDisplay() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;
  const socket = useSocket();
  const [orders, setOrders] = useState([]);
  const [cafeMakeNext, setCafeMakeNext] = useState(null);
  const [riders, setRiders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [activeStation, setActiveStation] = useState('All');
  const overdueBeepPlayed = useRef(new Set());

  const labels = getLabels(restaurant?.segment);
  const kitchenSettings = restaurant?.settings?.kitchen;
  const railMode = kitchenSettings?.railModeEnabled === true;
  const counterMode = restaurant?.segment === 'cafe' || restaurant?.segment === 'qsr' || kitchenSettings?.cafeMode === true;
  const isCloudKitchen = restaurant?.segment === 'cloud_kitchen';

  const SOURCE_LABELS = { direct: 'Direct', swiggy: 'Swiggy', zomato: 'Zomato', other: 'Other' };
  const stations = kitchenSettings?.stations || [];
  const [orderTypeFilter, setOrderTypeFilter] = useState('all');
  const [cafeViewMode, setCafeViewMode] = useState('make_next');
  const chefCount = useMemo(() => {
    if (activeStation === 'All') {
      return stations.reduce((sum, s) => sum + (s.chefCount || 2), 0) || 4;
    }
    const s = stations.find((st) => st.name === activeStation);
    return s?.chefCount || 2;
  }, [activeStation, stations]);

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

  const fetchRiders = useCallback(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/riders`, { params: { active: 'true' } })
      .then(({ data }) => setRiders(data))
      .catch(() => {});
  }, [restaurantId]);

  useEffect(() => { fetchOrders(); }, [fetchOrders]);
  useEffect(() => { if (user?.role !== 'kitchen') fetchRiders(); }, [fetchRiders, user?.role]);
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

  const [stockMap, setStockMap] = useState({});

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
  const now = Date.now();

  if (railMode) {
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
          <Link to="/kitchen/settings" className="text-sm font-medium text-primary-600 hover:underline">
            Settings
          </Link>
        </div>

        {error && <Alert variant="error" className="mb-4">{error}</Alert>}

        {stations.length > 0 && (
          <div className="mb-4 flex flex-wrap gap-2">
            <button
              className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${activeStation === 'All' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
              onClick={() => setActiveStation('All')}
            >
              All
            </button>
            {stations.map((s) => (
              <button
                key={s.name}
                className={`rounded-lg px-4 py-2 text-sm font-medium transition-colors ${activeStation === s.name ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
                onClick={() => setActiveStation(s.name)}
              >
                {s.name}
              </button>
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
                <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-gray-500">
                  Batch Items (Multiple Tables)
                </h3>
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
                      <Button
                        size="lg"
                        className="w-full bg-green-600 hover:bg-green-700 text-white font-bold"
                        onClick={() => markBatchDone(batch.orderIds, batch.courseOrder)}
                      >
                        DONE
                      </Button>
                    </Card>
                  ))}
                </div>
              </div>
            )}

            {singleOrders.length > 0 && (
              <div className="mb-6">
                <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-gray-500">
                  Fire Now ({singleOrders.length})
                </h3>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {singleOrders.map((order) => {
                    const wave = order.activeWave;
                    const minutesRemaining = getMinutesRemaining(order, now);
                    const isOverdue = minutesRemaining <= 0;
                    const isUrgent = !isOverdue && minutesRemaining < WARN_MINUTES;

                    return (
                      <Card
                        key={order._id}
                        hover
                        className={`border-l-4 ${isOverdue ? 'border-l-red-500 ring-2 ring-red-400' : isUrgent ? 'border-l-amber-500' : 'border-l-primary-500'}`}
                      >
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <KdsOrderHeadline
                              order={order}
                              primaryClassName="font-mono text-lg font-semibold text-gray-900"
                            />
                            <span className="text-sm text-gray-500">T{order.tableNumber}</span>
                          </div>
                          <Badge variant={isOverdue ? 'error' : isUrgent ? 'warning' : 'info'}>
                            {wave?.courseLabel || 'Cooking'}
                          </Badge>
                        </div>

                        <div className="mb-2 flex gap-1">
                          {order.waves?.map((w) => (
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

                        <p className="mb-3 text-xs text-gray-500">
                          {elapsed(order.createdAt)} ago
                          {wave?.waitMinutes > 0 && ` · Wave: ${wave.waitMinutes}m`}
                        </p>

                        <ul className="mb-4 space-y-2 text-sm text-gray-800">
                          {(wave?.items || []).map((item, i) => {
                            const showVarProminent = counterMode && item.variantLabel;
                            return (
                              <li key={i} className="flex items-start gap-2">
                                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gray-200 text-sm font-bold text-gray-900">
                                  {item.quantity}
                                </span>
                                <span className="flex-1 font-medium">
                                  {showVarProminent ? (
                                    <>
                                      {item.name}
                                      <span className="font-bold text-primary-700"> {item.variantLabel}</span>
                                      <span className="text-gray-600"> × {item.quantity}</span>
                                    </>
                                  ) : (
                                    <>
                                      {item.name}{item.variantLabel ? ` (${item.variantLabel})` : ''}
                                    </>
                                  )}
                                  {item.menuItemId && <StockBadge menuItemId={item.menuItemId} stockMap={stockMap} />}
                                  {item.instructions && <span className="block text-xs font-normal text-gray-500">{item.instructions}</span>}
                                </span>
                              </li>
                            );
                          })}
                        </ul>

                        <Button
                          size="lg"
                          className="w-full bg-green-600 hover:bg-green-700 text-white font-bold"
                          onClick={() => markWaveDone(order._id, wave?.courseOrder)}
                        >
                          DONE
                        </Button>
                      </Card>
                    );
                  })}
                </div>
              </div>
            )}

            {(waitingOrders.length > 0 || queuedOrders.length > 0) && (
              <div className="mb-6">
                <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-gray-500">
                  Queued ({waitingOrders.length + queuedOrders.length})
                </h3>
                <div className="flex gap-3 overflow-x-auto pb-2">
                  {[...waitingOrders, ...queuedOrders].map((order) => {
                    const nextWave = order.waves?.find((w) => w.status === 'active' || w.status === 'queued');
                    return (
                      <div key={order._id} className="min-w-[200px] shrink-0 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3">
                        <div className="flex items-center justify-between">
                          <KdsOrderHeadline
                            order={order}
                            primaryClassName="font-mono text-sm font-semibold text-gray-700"
                          />
                          <span className="text-xs text-gray-500">T{order.tableNumber}</span>
                        </div>
                        <p className="mt-1 text-xs text-gray-500">
                          {nextWave ? `${nextWave.courseLabel}` : order.activeWave ? `Waiting on ${order.activeWave.courseLabel}` : 'Queued'}
                        </p>
                        <p className="mt-1 text-xs text-gray-400">{elapsed(order.createdAt)} ago</p>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {readyOrders.length > 0 && (
              <div>
                <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-green-600">
                  Ready ({readyOrders.length})
                </h3>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {readyOrders.map((order) => (
                    <div key={order._id} className="rounded-lg border border-green-200 bg-green-50 px-4 py-3">
                      <div className="flex items-center justify-between">
                        <KdsOrderHeadline
                          order={order}
                          primaryClassName="font-mono text-sm font-bold text-green-800"
                        />
                        <Badge variant="success">Ready</Badge>
                      </div>
                      <p className="mt-1 text-sm text-green-700">{labels.table} {order.tableNumber}</p>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="mt-2 w-full"
                        onClick={() => updateStatus(order._id, 'served')}
                      >
                        Mark {labels.served}
                      </Button>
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

  if (counterMode && cafeMakeNext) {
    const { batches, singles, queued, doneToday } = cafeMakeNext;
    const orderMap = new Map();
    for (const o of orders) {
      orderMap.set(o._id, o);
      if (o._id != null) orderMap.set(String(o._id), o);
    }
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
    const filteredSingles = filterByOrderType(singles, (s) => s.order);
    const filteredQueued = filterByOrderType(queued, (q) => q.order);
    const readyOrders = orders.filter((o) => o.status === 'ready');
    const makeNowCount = filteredBatches.length + filteredSingles.length;

    return (
      <div className="mx-auto max-w-7xl">
        <div className="mb-4 flex items-center justify-between gap-4 flex-wrap">
          <PageHeader title={counterMode ? 'Make Next' : labels.kitchen} description={counterMode ? 'Batch & singles' : 'Active orders'} className="mb-0" />
          <Link to="/kitchen/settings" className="text-sm font-medium text-primary-600 hover:underline">
            Settings
          </Link>
        </div>

        {error && <Alert variant="error" className="mb-4">{error}</Alert>}

        <div className="mb-4 flex flex-wrap items-center gap-2">
          {['all', 'dine_in', 'counter', 'delivery'].map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setOrderTypeFilter(f)}
              className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${
                orderTypeFilter === f ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
              }`}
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
              className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${
                cafeViewMode === v ? 'border-gray-800 bg-gray-900 text-white' : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
              }`}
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
            <p className="text-2xl font-bold text-green-600">{doneToday}</p>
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
          /* ---- Queue Board: 3-column side-by-side ---- */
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
                      <KdsOrderHeadline
                        order={q.order}
                        primaryClassName="font-mono text-lg font-bold text-gray-800"
                      />
                      {q.order?.isTakeaway && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800">TA</span>}
                    </div>
                    <p className="mt-1 text-xs text-gray-500">{elapsed(q.order?.createdAt)} ago</p>
                    {q.items && (
                      <ul className="mt-2 space-y-0.5 text-sm text-gray-600">
                        {q.items.slice(0, 3).map((item, j) => (
                          <li key={j}>×{item.quantity} {item.name}</li>
                        ))}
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
                    <Button size="sm" className="mt-3 w-full bg-green-600 hover:bg-green-700 text-white font-bold" onClick={() => markCafeItemsDone(batch.entries)}>
                      DONE ALL
                    </Button>
                  </div>
                ))}
                {filteredSingles.map((single, i) => (
                  <div key={`s-${i}`} className="rounded-lg border-l-4 border-l-primary-500 border border-primary-200 bg-white px-4 py-3">
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <KdsOrderHeadline
                        order={single.order}
                        primaryClassName="font-mono text-lg font-bold text-gray-900"
                      />
                      {single.order?.isTakeaway && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800">TA</span>}
                    </div>
                    <ul className="space-y-0.5 text-sm text-gray-800">
                      {single.items?.map((item, j) => (
                        <li key={j}>×{item.quantity} {item.name}{item.variantLabel ? ` ${item.variantLabel}` : ''}</li>
                      ))}
                    </ul>
                    <Button size="sm" className="mt-3 w-full bg-green-600 hover:bg-green-700 text-white font-bold" onClick={() => markCafeItemsDone(single.items)}>
                      DONE
                    </Button>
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
                      <KdsOrderHeadline
                        order={order}
                        primaryClassName="font-mono text-2xl font-bold text-green-800"
                      />
                      <Badge variant="success">READY</Badge>
                    </div>
                    <p className="mt-1 text-sm text-green-700">
                      {order.orderType === 'counter' ? 'Counter' : order.orderType === 'delivery' ? 'Delivery' : `${labels.table} ${order.tableNumber}`}
                      {order.isTakeaway && ' · Takeaway'}
                    </p>
                    <Button size="sm" variant="secondary" className="mt-2 w-full" onClick={() => updateStatus(order._id, 'served')}>
                      Mark {labels.served}
                    </Button>
                  </div>
                ))}
                {readyOrders.length === 0 && <p className="py-8 text-center text-sm text-gray-400">Empty</p>}
              </div>
            </div>
          </div>
        ) : (
          /* ---- Make Next: original vertical flow ---- */
          <>
            {(filteredBatches.length > 0 || filteredSingles.length > 0) && (
              <div className="mb-6">
                <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-gray-500">
                  MAKE NOW
                </h3>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredBatches.map((batch, i) => (
                    <Card key={`b-${i}`} className="border-l-4 border-l-purple-500">
                      <div className="mb-2 flex items-center justify-between">
                        <div>
                          <span className="text-lg font-bold text-gray-900">BATCH {batch.name}</span>
                          {batch.variantLabel && (
                            <span className="ml-2 font-bold text-primary-700"> {batch.variantLabel}</span>
                          )}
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
                      <Button
                        size="lg"
                        className="w-full bg-green-600 hover:bg-green-700 text-white font-bold"
                        onClick={() => markCafeItemsDone(batch.entries)}
                      >
                        DONE ALL
                      </Button>
                    </Card>
                  ))}
                  {filteredSingles.map((single, i) => (
                    <Card key={`s-${i}`} className="border-l-4 border-l-primary-500">
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <KdsOrderHeadline
                          order={single.order}
                          primaryClassName="font-mono text-lg font-semibold text-gray-900"
                        />
                        {single.order?.isTakeaway && (
                          <span className="inline-flex rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800">
                            TAKEAWAY
                          </span>
                        )}
                      </div>
                      <ul className="mb-3 space-y-1 text-sm text-gray-800">
                        {single.items?.map((item, j) => (
                          <li key={j} className="flex items-center gap-2">
                            <span className="font-bold text-gray-700">×{item.quantity}</span>
                            <span>
                              {item.name}
                              {item.variantLabel && <span className="font-bold text-primary-700"> {item.variantLabel}</span>}
                            </span>
                          </li>
                        ))}
                      </ul>
                      <Button
                        size="lg"
                        className="w-full bg-green-600 hover:bg-green-700 text-white font-bold"
                        onClick={() => markCafeItemsDone(single.items)}
                      >
                        DONE ALL
                      </Button>
                    </Card>
                  ))}
                </div>
              </div>
            )}

            {filteredQueued.length > 0 && (
              <div className="mb-6">
                <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-gray-500">
                  QUEUED ({filteredQueued.length})
                </h3>
                <div className="flex gap-3 overflow-x-auto pb-2">
                  {filteredQueued.map((q, i) => (
                    <div
                      key={q.orderId || i}
                      className="min-w-[200px] shrink-0 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3"
                    >
                      <div className="flex items-center justify-between">
                        <KdsOrderHeadline
                          order={q.order}
                          primaryClassName="font-mono text-sm font-semibold text-gray-700"
                        />
                        {q.order?.isTakeaway && (
                          <span className="text-xs text-amber-600">TA</span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-gray-500">{elapsed(q.order?.createdAt)} ago</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {readyOrders.length > 0 && (
              <div>
                <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-green-600">
                  Ready ({readyOrders.length})
                </h3>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {readyOrders.map((order) => (
                    <div key={order._id} className="rounded-lg border border-green-200 bg-green-50 px-4 py-3">
                      <div className="flex items-center justify-between">
                        <KdsOrderHeadline
                          order={order}
                          primaryClassName="font-mono text-sm font-bold text-green-800"
                        />
                        <Badge variant="success">Ready</Badge>
                      </div>
                      <p className="mt-1 text-sm text-green-700">
                        {order.orderType === 'counter' ? 'Counter' : order.orderType === 'delivery' ? 'Delivery' : `${labels.table} ${order.tableNumber}`}
                        {order.isTakeaway && ' · TA'}
                      </p>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="mt-2 w-full"
                        onClick={() => updateStatus(order._id, 'served')}
                      >
                        Mark {labels.served}
                      </Button>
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

  const sortedOrders = orders.length && orders[0]?.priorityLabel ? orders : sortByUrgency(orders);
  const filteredOrders =
    orderTypeFilter === 'all'
      ? sortedOrders
      : sortedOrders.filter((o) => o.orderType === orderTypeFilter);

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
              className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${
                orderTypeFilter === f ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
              }`}
            >
              {f === 'all' ? 'All' : f === 'dine_in' ? 'Dine-in' : f === 'counter' ? 'Counter' : 'Delivery'}
            </button>
          ))}
        </div>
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
          {filteredOrders.map((order, index) => {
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
                    <KdsOrderHeadline
                      order={order}
                      primaryClassName="font-mono text-lg font-semibold text-gray-900"
                    />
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
                  {order.orderType === 'delivery'
                    ? 'Delivery'
                    : order.orderType === 'counter'
                      ? 'Counter'
                      : `${labels.table} ${order.tableNumber}`}
                  {order.isTakeaway && (
                    <span className="ml-2 inline-flex rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800">
                      TAKEAWAY
                    </span>
                  )}
                  {isCloudKitchen && order.source && (
                    <span className="ml-2 inline-flex rounded bg-blue-100 px-1.5 py-0.5 text-xs font-semibold text-blue-800">
                      {SOURCE_LABELS[order.source] || order.source}
                    </span>
                  )}
                </p>
                {isCloudKitchen && (order.customerName || order.customerPhone) && (
                  <p className="mb-1 text-sm text-gray-600">
                    {order.customerName || ''}
                    {order.customerName && order.customerPhone ? ' · ' : ''}
                    {order.customerPhone || ''}
                  </p>
                )}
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
                    const showVariantProminent = (counterMode || order.orderType === 'counter') && item.variantLabel;
                    return (
                      <li
                        key={i}
                        className={`flex items-start gap-2 ${isServiceItem ? 'rounded-lg bg-sky-50 border border-sky-200 p-2' : ''}`}
                      >
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gray-200 text-base font-bold text-gray-900" aria-label={`Quantity ${item.quantity}`}>
                          {item.quantity}
                        </span>
                        <span className="flex-1 font-medium">
                          {showVariantProminent ? (
                            <>
                              {item.name}
                              <span className="font-bold text-primary-700"> {item.variantLabel}</span>
                              <span className="text-gray-600"> × {item.quantity}</span>
                            </>
                          ) : (
                            <>
                              {item.name}{item.variantLabel ? ` (${item.variantLabel})` : ''}
                            </>
                          )}
                          {isServiceItem && (
                            <span className="ml-2 inline-flex items-center rounded bg-sky-100 px-1.5 py-0.5 text-xs font-medium text-sky-800">
                              Water asked – please serve
                            </span>
                          )}
                          {item.instructions && !isServiceItem && (
                            <span className="block text-xs font-normal text-gray-500">{item.instructions}</span>
                          )}
                          {showVariantProminent && item.instructions && (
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
