import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import axios, { isNetworkError } from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { useSocket } from '../../hooks/useSocket.js';
import { getLabels } from '../../utils/labels.js';
import { sumMoney } from '../../utils/money.js';
import { orderDisplayNo } from '../../utils/orderNumber.js';
import { businessToday } from '../../utils/businessDay.js';
import { hasPlanFeature } from '../../config/plans.js';
import { getCustomerLoyalty } from '../../api/customers.js';
import { approveOrder, rejectOrder } from '../../api/orders.js';
import LocationNotSharedTag from '../../components/orders/LocationNotSharedTag.jsx';
import Badge from '../../components/ui/Badge.jsx';
import Alert from '../../components/ui/Alert.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import { SkeletonCard } from '../../components/ui/Skeleton.jsx';
import { IconOrders } from '../../components/icons/index.jsx';
import usePullToRefresh from '../../hooks/usePullToRefresh.js';
import PullIndicator from '../../components/ui/PullIndicator.jsx';
import { dispatchPrint } from '../../services/printDispatcher.js';
import { queuedOrders } from '../../services/offlineOrders.js';
import OrderDetailDrawer from './OrderDetailDrawer.jsx';
import KotReprintMenu from '../../components/owner/KotReprintMenu.jsx';
import CancelOrderModal from '../../components/owner/CancelOrderModal.jsx';
import { useCancelOrder, canCancelOrder } from '../../components/owner/useCancelOrder.js';
import useAggregatorRing from '../../hooks/useAggregatorRing.js';
import AggregatorRingModal from '../../components/aggregator/AggregatorRingModal.jsx';
import AudioUnlockBanner from '../../components/aggregator/AudioUnlockBanner.jsx';
import DynoSyncStatus from '../../components/aggregator/DynoSyncStatus.jsx';
import SettleSheet from './spotmap/SettleSheet.jsx';
import OrdersActionBar from '../../components/owner/OrdersActionBar.jsx';
import OrdersFilterChips from '../../components/owner/OrdersFilterChips.jsx';
import MobileSheet from '../../components/mobile/MobileSheet.jsx';
import { ACTION_PRESETS, activePreset, presetLabel, PAYMENT_LABEL, METHOD_LABEL, METHOD_OPTIONS, SOURCE_LABEL } from './ordersFilters.js';

const PAGE_SIZE = 25;

/**
 * Did this read fail because the device has no connection?
 *
 * Two shapes reach here: the request interceptor's synthetic ERR_OFFLINE (app knows
 * it is offline and refused to touch the network) and a genuine network error that
 * got past it (wifi dropped mid-flight). Neither is a reason to tell the user the
 * orders failed to load.
 */
const isOfflineError = (err) => err?.code === 'ERR_OFFLINE' || isNetworkError(err);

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

// `todayYmd` is the outlet's BUSINESS day (businessToday) — anchoring on it (not the
// calendar date) keeps late-night hours on the right day. All math is on the ymd
// string in UTC so it never drifts with the browser timezone.
function dateRangeForPreset(preset, customStart, customEnd, todayYmd) {
  const [Y, M, D] = String(todayYmd).slice(0, 10).split('-').map(Number);
  const base = new Date(Date.UTC(Y, M - 1, D));
  const iso = (dt) => dt.toISOString().slice(0, 10);
  if (preset === 'today') return { startDate: todayYmd, endDate: todayYmd };
  if (preset === 'yesterday') { const t = iso(new Date(Date.UTC(Y, M - 1, D - 1))); return { startDate: t, endDate: t }; }
  if (preset === 'week') {
    const day = base.getUTCDay(); const off = day === 0 ? -6 : 1 - day;
    return { startDate: iso(new Date(Date.UTC(Y, M - 1, D + off))), endDate: todayYmd };
  }
  if (preset === 'month') return { startDate: iso(new Date(Date.UTC(Y, M - 1, 1))), endDate: todayYmd };
  if (preset === 'custom' && customStart && customEnd) return { startDate: customStart.slice(0, 10), endDate: customEnd.slice(0, 10) };
  return { startDate: todayYmd, endDate: todayYmd };
}

function formatOrderDate(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const time = d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true });
  if (sameDay) return time;
  const date = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
  return `${date} · ${time}`;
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

export function getNextAction(order) {
  // Kitchen-prep transitions (received→preparing, preparing→ready) are owned by the
  // KDS — intentionally NOT surfaced here. The Orders page keeps front-of-house actions.
  if (order.status === 'ready' && (order.orderType === 'dine_in' || order.orderType === 'counter'))
    return { label: 'Served ✓', next: 'served' };
  // Naming a rider no longer sends the food out — dispatch is its own act.
  if (order.orderType === 'delivery' && order.delivery?.riderId && !order.delivery?.dispatchedAt
      && (order.status === 'ready' || order.status === 'preparing'))
    return { label: 'Send out', kind: 'dispatch', early: order.status === 'preparing' };
  if (order.status === 'out_for_delivery') return { label: 'Delivered ✓', next: 'delivered' };
  return null;
}

/** One size for every control in the desktop table's Action column (#312). */
const ROW_PILL = 'inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-full px-3 text-[11px]';

const INTERNAL_REASON_LABEL = {
  staff_meal: 'Staff meal', complimentary: 'Complimentary', tasting: 'Tasting', owner: 'Owner', remake: 'Remake',
};

/**
 * Marks a row that exists only on this device. Without it a queued punch is
 * indistinguishable from a synced order, and staff reading the list have no way to
 * tell what the kitchen and the accounts have actually received.
 */
function OfflineBadge({ order }) {
  if (!order?.offlineQueued) return null;
  return (
    <span
      title="Punched offline — will sync when this device reconnects"
      className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-700"
    >
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
        strokeLinecap="round" aria-hidden="true">
        <path d="M12 6v6l4 2" /><circle cx="12" cy="12" r="9" />
      </svg>
      Not synced
    </span>
  );
}

function InternalBadge({ order }) {
  if (!order?.internal?.isInternal) return null;
  const reason = INTERNAL_REASON_LABEL[order.internal.reason] || 'Internal';
  const staff = order.internal.staffName ? ` · ${order.internal.staffName}` : '';
  return (
    <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">
      Internal · {reason}{staff}
    </span>
  );
}

// For a bogus/internal order the real total is ₹0 (free); show its menu value (what it
// would have sold for) so the Orders list conveys what was given away.
function TotalCell({ order }) {
  if (order?.internal?.isInternal) {
    const v = Number(order.internal?.menuValue) || 0;
    return (
      <span title="Bogus punch — menu value (not a sale)" className="whitespace-nowrap">
        <span className="text-sm font-semibold text-gray-500">₹{v.toLocaleString('en-IN')}</span>
        <span className="ml-1 text-[10px] font-bold uppercase tracking-wide text-amber-600">value</span>
      </span>
    );
  }
  return <span className="text-sm font-semibold text-gray-900">₹{order.total}</span>;
}

// A dine-in table's rounds share one session (one bill). On the Orders list we show the whole
// table as ONE row (one order number, combined items + total) — the underlying per-round orders
// stay separate for the kitchen/KDS. Counter/delivery/room-service and internal punches are
// never merged.
const STATUS_RANK = { pending_approval: -1, received: 0, preparing: 1, ready: 2, out_for_delivery: 3, payment_pending: 3, served: 4, delivered: 4, cancelled: 9, rejected: 9 };
function pickGroupStatus(rounds) {
  const active = rounds.filter((r) => r.status !== 'cancelled' && r.status !== 'rejected');
  const list = active.length ? active : rounds;
  return list.reduce((min, r) => ((STATUS_RANK[r.status] ?? 5) < (STATUS_RANK[min.status] ?? 5) ? r : min), list[0]).status;
}
/**
 * The rounds a merged table row should move when it is advanced to `status`:
 * only live rounds that are BEHIND it. Patching every round blindly re-stamped
 * rounds already there and could move one backwards (a "ready" round dragged to
 * "preparing" because a later round was still "received"). BUG-024.
 */
export function roundsToAdvance(rounds, status) {
  const target = STATUS_RANK[status];
  if (target === undefined) return [];
  return (rounds || []).filter((r) => r.status !== 'cancelled' && r.status !== 'rejected'
    && (STATUS_RANK[r.status] ?? 5) < target);
}

/** A merged table row's "Edited" flag, from its rounds. */
export function mergeEditFlags(rounds) {
  const edited = (rounds || []).filter((r) => r.editedAt);
  if (!edited.length) return {};
  return {
    editCount: edited.reduce((s, r) => s + (Number(r.editCount) || 1), 0),
    editedAt: edited.map((r) => r.editedAt).sort().at(-1),
    editKinds: [...new Set(edited.flatMap((r) => r.editKinds || []))],
  };
}

export function mergeDineInBySession(orders) {
  const groups = new Map();
  const out = [];
  for (const o of orders) {
    const groupable = o.sessionId && !o.internal?.isInternal
      && (o.orderType === 'dine_in' || o.tableType === 'dine_in' || o.tableType === 'room');
    if (!groupable) { out.push(o); continue; }
    const k = String(o.sessionId);
    if (!groups.has(k)) { groups.set(k, []); out.push({ __groupKey: k }); }
    groups.get(k).push(o);
  }
  return out.map((e) => {
    if (!e.__groupKey) return e;
    const rounds = [...groups.get(e.__groupKey)].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    // Cancelled/rejected rounds keep a stale total but carry no items — exclude them from
    // the bill's items/subtotal/total/discount so the Total stays consistent with what was
    // actually served. (A round that only had its item cancelled shouldn't inflate the bill.)
    const active = rounds.filter((r) => r.status !== 'cancelled' && r.status !== 'rejected');
    const contributing = active.length ? active : rounds;
    if (contributing.length === 1) {
      // One meaningful round — show it directly; its own total/subtotal are already correct.
      return { ...contributing[0], _rounds: rounds };
    }
    const first = contributing[0];
    return {
      ...first,
      _isGroup: true,
      _rounds: rounds,
      _roundCount: contributing.length,
      checkNumber: first.checkNumber || first.orderNumber,
      // Tag each item with its round's order id so the detail drawer can void the correct
      // round-order (the merged bill's own _id is only the first round).
      items: contributing.flatMap((r) => (r.items || []).map((it) => ({ ...it, _orderId: r._id }))),
      subtotal: sumMoney(contributing, (r) => r.subtotal ?? r.total),
      total: sumMoney(contributing, (r) => r.total),
      discountAmount: sumMoney(contributing, (r) => {
        // discountAmount (set on settle) already includes combos; for punch
        // orders it's absent, so fall back to the offer + combo amounts.
        const comboTotal = sumMoney(r.appliedCombos, (c) => c.discountAmount);
        return r.discountAmount != null
          ? Number(r.discountAmount) || 0
          : (Number(r.appliedOffer?.discountAmount) || 0) + comboTotal;
      }),
      status: pickGroupStatus(rounds),
      // Edited if ANY round was: counts add up, latest edit wins, kinds union.
      ...mergeEditFlags(rounds),
    };
  });
}
const EDIT_KIND_LABEL = { edited: 'edited', item_removed: 'items removed' };
const fmtEditedAt = (d) => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** "Edited 2× · items removed · last 4 Oct, 9:31 pm" — the badge's tooltip. */
export function editSummary(order) {
  if (!order?.editedAt) return '';
  const n = Number(order.editCount) || 1;
  const kinds = (order.editKinds || []).map((k) => EDIT_KIND_LABEL[k]).filter(Boolean);
  return [`Edited ${n}×`, ...kinds, `last ${fmtEditedAt(order.editedAt)}`].join(' · ');
}

/** Changed after punching — Edit panel or an item removed (Order.editedAt). */
function EditedBadge({ order }) {
  if (!order?.editedAt) return null;
  const summary = editSummary(order);
  return (
    <span
      title={summary}
      aria-label={summary}
      data-testid="order-edited-badge"
      className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-700 ring-1 ring-inset ring-amber-200"
    >
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
      </svg>
      Edited
    </span>
  );
}

function RoundsTag({ order }) {
  if (!order?._isGroup) return null;
  return (
    <span className="inline-flex items-center rounded-full bg-gray-100 px-1.5 py-0.5 text-[10px] font-bold text-gray-500">
      {order._roundCount} rounds
    </span>
  );
}

function isCounterOrder(order) {
  return order.orderType === 'counter';
}
function isCounterPaid(order) {
  return order.payment?.status === 'paid';
}

/**
 * Badge for a self-order-QR order (customer's phone via the printed QR).
 * Paid-online → PAID; pay-at-counter → COLLECT ₹total. null for other intakes.
 */
export function selfOrderBadge(order) {
  if (order?.intake !== 'self_qr') return null;
  return order.payment?.status === 'paid'
    ? { label: 'PAID', tone: 'success' }
    : { label: `COLLECT ₹${order.total ?? 0}`, tone: 'warning' };
}

/** Per-row overflow (⋮) menu — currently holds Cancel order (when allowed). */
function OrderRowMenu({ order, onCancel }) {
  const [open, setOpen] = useState(false);
  if (!canCancelOrder(order)) return null;
  return (
    <div className="relative">
      <button
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
        aria-label="More actions"
        aria-haspopup="menu"
        className="flex items-center justify-center min-h-[28px] min-w-[28px] rounded-full text-gray-500 hover:bg-gray-100 hover:text-gray-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-400/50 cursor-pointer"
      >
        <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="12" cy="19" r="1.6" /></svg>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={(e) => { e.stopPropagation(); setOpen(false); }} />
          <div role="menu" className="absolute right-0 z-20 mt-1 w-40 rounded-xl border border-gray-200 bg-white py-1 shadow-lg">
            <button
              role="menuitem"
              onClick={(e) => { e.stopPropagation(); setOpen(false); onCancel(order); }}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] font-medium text-red-700 hover:bg-red-50 cursor-pointer"
            >
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
              Cancel order
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export default function OrdersPage({ tableType, statusOptions, title = 'Orders', description = 'View and manage orders. Assign riders to delivery orders.' }) {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;
  const labels = getLabels(restaurant?.segment);
  const resolvedStatusOptions = statusOptions || getStatusOptions(labels);
  const socket = useSocket();
  const { pendingOrder, secondsRemaining, dismiss } = useAggregatorRing({ screen: 'orders' });

  const [searchParams] = useSearchParams();
  const focusParam = searchParams.get('focus') || '';
  const focusConsumedRef = useRef(false);

  const [orders, setOrders] = useState([]);
  const [queued, setQueued] = useState([]); // punched offline, not yet replayed
  const [total, setTotal] = useState(0);
  const [riders, setRiders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [paymentFilter, setPaymentFilter] = useState(''); // '' | 'paid' | 'unpaid'
  const [methodFilter, setMethodFilter] = useState('');   // '' | 'cash' | 'upi' | 'card' | 'online'
  const [discountedOnly, setDiscountedOnly] = useState(false);
  const [editedOnly, setEditedOnly] = useState(false);
  const [sourceFilter, setSourceFilter] = useState(''); // '' | 'direct' | 'swiggy' | 'zomato'
  const [typeTab, setTypeTab] = useState('all');
  const [datePreset, setDatePreset] = useState('today');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [search, setSearch] = useState(focusParam);
  const [page, setPage] = useState(0);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summary, setSummary] = useState(null);
  const [viewMode, setViewMode] = useState('table');
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [printBusyKey, setPrintBusyKey] = useState('');
  const [sortOrder, setSortOrder] = useState('desc');
  const [settleSheetOrder, setSettleSheetOrder] = useState(null);
  const [settleSheetLoyalty, setSettleSheetLoyalty] = useState(null);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false); // mobile filters bottom sheet
  // Inline reject state for the pending-approval banner
  const [bannerRejectOrderId, setBannerRejectOrderId] = useState(null);
  const [bannerRejectReason,  setBannerRejectReason]  = useState('');

  const discounts = restaurant?.settings?.discounts || [];
  const upiId = restaurant?.paymentConfig?.upiId || null;

  const isRoomOnlyPage = tableType === 'room';

  const { startDate, endDate } = useMemo(
    () => dateRangeForPreset(datePreset, customStart, customEnd, businessToday(restaurant)),
    [datePreset, customStart, customEnd, restaurant]
  );

  // Orders this device punched while offline. They exist only in the outbox until it
  // reconnects, so they are re-read on every fetch and whenever the outbox drains.
  const refreshQueued = useCallback(() => {
    queuedOrders(restaurantId).then(setQueued).catch(() => setQueued([]));
  }, [restaurantId]);

  // Returns the promise: this is the callback handed to usePullToRefresh below, and
  // the gesture races it against the 10s cap. Returning undefined settled the arrow
  // on the 400ms floor while the list was still loading.
  const fetchOrders = useCallback(() => {
    if (!restaurantId) return Promise.resolve();
    setLoading(true);
    const params = {
      limit: PAGE_SIZE,
      skip: page * PAGE_SIZE,
      // Page by BILL, not by order row. Without this the server pages raw rounds,
      // and mergeDineInBySession below can only join the ones that happen to share
      // a page — so a busy table shows as several "split" rows and `total` counts
      // rounds instead of bills. The response may exceed PAGE_SIZE rows; they
      // collapse to PAGE_SIZE bills once merged.
      groupBySession: 1,
      ...(statusFilter ? { status: statusFilter } : {}),
      ...(paymentFilter ? { paymentStatus: paymentFilter } : {}),
      ...(methodFilter ? { paymentMethod: methodFilter } : {}),
      ...(discountedOnly ? { discounted: 'true' } : {}),
      ...(editedOnly ? { edited: 'true' } : {}),
      ...(sourceFilter ? { source: sourceFilter } : {}),
      ...(isRoomOnlyPage ? { tableType: 'room' } : typeTab !== 'all' ? { scope: typeTab } : {}),
      ...(search ? { search } : {}),
      startDate, endDate,
      sortOrder,
    };
    return axios.get(`/restaurants/${restaurantId}/orders`, { params })
      .then(({ data }) => {
        if (Array.isArray(data)) { setOrders(data); setTotal(data.length); }
        else { setOrders(data.orders || []); setTotal(data.total || 0); }
        setError('');
      })
      // Being offline is not a load failure. The cached copy of this exact query (or,
      // failing that, the queued-order overlay) is what the screen shows, and
      // "Failed to load orders" printed over a list that is about to render the
      // punches this device just took reads as data loss.
      .catch((err) => { if (!isOfflineError(err)) setError('Failed to load orders'); })
      .finally(() => { setLoading(false); refreshQueued(); });
  }, [restaurantId, statusFilter, paymentFilter, methodFilter, discountedOnly, editedOnly, sourceFilter, isRoomOnlyPage, typeTab, startDate, endDate, search, page, sortOrder]);

  const pull = usePullToRefresh(fetchOrders);

  // Whole-order cancel (shared hook — settled-password gate + inventory restore).
  const cancel = useCancelOrder({ restaurantId, onCancelled: () => fetchOrders() });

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

  // Deep-link focus: when a push notification carries ?focus=ORD-XXXX, seed search
  // and auto-open the matching order's detail drawer on first load.
  useEffect(() => {
    if (!focusParam || focusConsumedRef.current || loading || orders.length === 0) return;
    const match = orders.find((o) => o.orderNumber === focusParam);
    if (match) {
      focusConsumedRef.current = true;
      setSelectedOrder(match);
    } else if (!loading) {
      // Orders loaded but no exact match (order may be on a different date or page).
      // Mark consumed so we don't loop; the search filter is already set.
      focusConsumedRef.current = true;
    }
  }, [focusParam, orders, loading]);

  // The outbox drained: the queued rows are now real orders on the server. Re-fetch so
  // they arrive with their server-side totals, and drop the overlay that stood in for
  // them. Only the spot map used to listen for this, so an operator sitting on the
  // Orders tab when the wifi came back kept seeing the pre-outage list — the reconnect
  // burst races the socket's own reconnect, so `order:new` cannot be relied on here.
  useEffect(() => {
    const onSynced = () => { fetchOrders(); fetchSummary(); refreshQueued(); };
    window.addEventListener('rb-offline-synced', onSynced);
    return () => window.removeEventListener('rb-offline-synced', onSynced);
  }, [fetchOrders, fetchSummary, refreshQueued]);

  useEffect(() => {
    if (!socket || !restaurantId) return;
    // One trailing reload per burst: a 40-order bulk settle used to reload the
    // list + summary 80 times back to back on every open Orders screen.
    let timer = null;
    const refresh = () => {
      if (timer) return;
      timer = setTimeout(() => { timer = null; fetchOrders(); fetchSummary(); }, 400);
    };
    socket.on('order:new', refresh);
    socket.on('order:updated', refresh);
    socket.on('order:pending_approval', refresh);
    return () => {
      if (timer) clearTimeout(timer);
      socket.off('order:new', refresh);
      socket.off('order:updated', refresh);
      socket.off('order:pending_approval', refresh);
    };
  }, [socket, restaurantId, fetchOrders, fetchSummary]);

  // Reset page when filters change
  useEffect(() => { setPage(0); }, [statusFilter, paymentFilter, methodFilter, discountedOnly, editedOnly, sourceFilter, typeTab, datePreset, customStart, customEnd, search, sortOrder]);

  const updateStatus = (orderId, status) => {
    axios.patch(`/restaurants/${restaurantId}/orders/${orderId}/status`, { status })
      .then(() => { fetchOrders(); fetchSummary(); })
      .catch((err) => setError(err.response?.data?.error || 'Update failed'));
  };

  // Advance a row's status — for a merged dine-in table this advances every round it contains.
  const advanceOrder = (order, status) => {
    if (order?._isGroup) {
      Promise.all(roundsToAdvance(order._rounds, status).map((r) => axios.patch(`/restaurants/${restaurantId}/orders/${r._id}/status`, { status })))
        .then(() => { fetchOrders(); fetchSummary(); })
        .catch((err) => setError(err.response?.data?.error || 'Update failed'));
      return;
    }
    updateStatus(order._id, status);
  };

  /**
   * Queued orders belong in the operational view only: today, unfiltered, first page.
   * A status/payment/date-filtered query is a question about what the SERVER holds,
   * and injecting rows it has never seen would answer that question wrongly. The type
   * tab is honoured rather than suppressed, so an offline delivery punch still shows
   * under Delivery.
   */
  const visibleQueued = useMemo(() => {
    const unfiltered = page === 0 && !statusFilter && !paymentFilter && !methodFilter
      && !discountedOnly && !editedOnly && !sourceFilter && !search && datePreset === 'today' && !isRoomOnlyPage;
    if (!unfiltered) return [];
    if (typeTab === 'all') return queued;
    return queued.filter((o) => (o.orderType || 'counter') === typeTab);
  }, [queued, page, statusFilter, paymentFilter, methodFilter, discountedOnly, editedOnly,
      sourceFilter, search, datePreset, isRoomOnlyPage, typeTab]);

  // Orders list with a dine-in table's rounds merged into one row.
  // Group dine-in rounds into one bill, then sort by each row's own createdAt. A grouped
  // row's createdAt is its FIRST round (open time) — the same instant its Order # was set —
  // so the list reads in Order-# order instead of jumping when an old bill gets a late round.
  const displayOrders = useMemo(() => {
    const merged = mergeDineInBySession(orders);
    // A queued row whose create has already replayed is now in `orders` too. The server
    // copy wins: it carries the real total and the id every action needs.
    const syncedOpIds = new Set(orders.map((o) => o.offline?.clientOpId).filter(Boolean));
    const pending = visibleQueued.filter((q) => !syncedOpIds.has(q.clientOpId));
    const dir = sortOrder === 'asc' ? 1 : -1;
    return [...merged, ...pending].sort((a, b) => dir * (new Date(a.createdAt) - new Date(b.createdAt)));
  }, [orders, visibleQueued, sortOrder]);

  const assignRider = (orderId, riderId) => {
    // riderId === null unassigns; '' is the placeholder option and means "no change".
    if (riderId === '') return;
    axios.patch(`/restaurants/${restaurantId}/orders/${orderId}/assign-rider`, { riderId })
      .then(() => fetchOrders())
      .catch((err) => setError(err.response?.data?.error || 'Assign failed'));
  };

  const dispatchOrder = (order, early) => {
    if (early && !window.confirm("The kitchen hasn't marked this ready. Send it out anyway?")) return;
    axios.post(`/restaurants/${restaurantId}/orders/${order._id}/dispatch`, early ? { force: true } : {})
      .then(() => { fetchOrders(); fetchSummary(); })
      .catch((err) => setError(err.response?.data?.error || 'Dispatch failed'));
  };

  const settleOrder = (orderId, payment) => {
    return axios.post(`/restaurants/${restaurantId}/orders/${orderId}/settle`, payment)
      .then(() => { setSettleSheetOrder(null); setSettleSheetLoyalty(null); fetchOrders(); fetchSummary(); })
      .catch((err) => setError(err.response?.data?.error || 'Settle failed'));
  };

  const openSettleSheet = useCallback(async (order) => {
    setSettleSheetOrder(order);
    setSettleSheetLoyalty(null);
    const loyaltyOn =
      restaurant?.settings?.loyalty?.enabled === true &&
      hasPlanFeature(restaurant, 'loyaltyProgram');
    if (!loyaltyOn) return;
    const customerId = order._customerId || order.customerId;
    if (!customerId) return;
    try {
      const { data } = await getCustomerLoyalty(restaurantId, customerId);
      setSettleSheetLoyalty({
        enabled: true,
        balance: data?.balance ?? 0,
        redeemValuePerPoint: restaurant.settings.loyalty.redeemValuePerPoint ?? 0,
        minRedeemPoints: restaurant.settings.loyalty.minRedeemPoints ?? 0,
      });
    } catch {
      // best-effort: loyalty unavailable should not block settle
    }
  }, [restaurant, restaurantId]);

  // ── Pending-approval inline actions ──────────────────────────────────────────

  async function approveOrderInline(orderId) {
    try {
      await approveOrder(restaurantId, orderId);
      fetchOrders();
      fetchSummary();
    } catch (err) {
      const status = err?.response?.status;
      if (status === 409) {
        setSuccess('');
        setError('This order was already handled by someone else.');
        fetchOrders();
      } else {
        setError(err?.response?.data?.error || 'Failed to accept order.');
      }
    }
  }

  async function rejectOrderInline(orderId, reason) {
    if (!reason?.trim()) return;
    try {
      await rejectOrder(restaurantId, orderId, reason.trim());
      setBannerRejectOrderId(null);
      setBannerRejectReason('');
      fetchOrders();
      fetchSummary();
    } catch (err) {
      const status = err?.response?.status;
      if (status === 409) {
        setError('This order was already handled by someone else.');
        fetchOrders();
      } else {
        setError(err?.response?.data?.error || 'Failed to reject order.');
      }
    }
  }

  // Pending orders derived from the current page (today scope).
  const pendingApprovalOrders = useMemo(
    () => orders.filter((o) => o.status === 'pending_approval'),
    [orders]
  );

  const printerType = restaurant?.settings?.printerType || 'none';

  const renderPrintButtons = (order) => {
    const buttons = [];
    const addBtn = (label, type, key) => buttons.push(
      <button key={key} disabled={!!printBusyKey} onClick={(e) => {
        e.stopPropagation();
        setPrintBusyKey(key);
        setError('');
        dispatchPrint({ restaurant, order, type, source: 'receipt-print' })
          .catch((err) => setError(err.message || 'Print failed'))
          .finally(() => setPrintBusyKey(''));
      }}
        className="rounded-full bg-black/[0.04] px-3 py-1 text-[11px] font-medium text-gray-500 transition hover:bg-black/[0.06] disabled:opacity-50">
        {printBusyKey === key ? 'Printing…' : label}
      </button>
    );
    if (printerType !== 'none') {
      addBtn('Print receipt', 'order', `${order._id}-print-order`);
      addBtn('Print bill', 'bill', `${order._id}-print-bill`);
    }
    buttons.push(
      <KotReprintMenu
        key={`${order._id}-kot`}
        order={{ ...order, restaurantId: order.restaurantId || restaurantId }}
        restaurant={restaurant}
        onSuccess={() => {}}
        onError={(msg) => setError(msg)}
      />
    );
    return buttons;
  };

  const totalPages = Math.ceil(total / PAGE_SIZE);

  // Action bar ↔ filters. A preset sets (status, payment); tapping the active one clears it.
  const currentPreset = activePreset(statusFilter, paymentFilter);
  const applyPreset = (key) => {
    const p = ACTION_PRESETS.find((x) => x.key === key);
    if (!p) return;
    if (currentPreset === key) { setStatusFilter(''); setPaymentFilter(''); }
    else { setStatusFilter(p.status); setPaymentFilter(p.payment); }
  };

  // Active-filter chips — one per non-default filter, each with its own clear().
  const statusLabelFor = (v) => resolvedStatusOptions.find((o) => o.value === v)?.label || v;
  const DATE_LABEL = { yesterday: 'Yesterday', week: 'This week', month: 'This month', custom: 'Custom range' };
  // Header / filter-sheet count: every bill the list can show in this window
  // (listTotal), not just the settled ones — an unpaid table is still an order.
  // With a list filter on (status, payment, Edited…), the window-wide summary
  // count no longer describes the list — show the filtered list's own total.
  const listFiltered = !!(statusFilter || paymentFilter || methodFilter || discountedOnly || editedOnly || sourceFilter || search);
  const listCount = listFiltered || !summary ? total : (summary.listTotal ?? summary.totalOrders);
  const TYPE_LABEL = { dine_in: 'Dine-in', delivery: 'Delivery', counter: 'Counter', room: 'Room service', internal: 'Internal' };
  const filterChips = [];
  if (currentPreset) {
    filterChips.push({ key: 'preset', label: presetLabel(currentPreset), clear: () => { setStatusFilter(''); setPaymentFilter(''); } });
  } else {
    if (statusFilter) filterChips.push({ key: 'status', label: statusLabelFor(statusFilter), clear: () => setStatusFilter('') });
    if (paymentFilter) filterChips.push({ key: 'payment', label: PAYMENT_LABEL[paymentFilter], clear: () => setPaymentFilter('') });
  }
  if (methodFilter) filterChips.push({ key: 'method', label: METHOD_LABEL[methodFilter], clear: () => setMethodFilter('') });
  if (discountedOnly) filterChips.push({ key: 'discounted', label: 'Discounted', clear: () => setDiscountedOnly(false) });
  if (editedOnly) filterChips.push({ key: 'edited', label: 'Edited', clear: () => setEditedOnly(false) });
  if (sourceFilter) filterChips.push({ key: 'source', label: SOURCE_LABEL[sourceFilter], clear: () => setSourceFilter('') });
  if (!isRoomOnlyPage && typeTab !== 'all') filterChips.push({ key: 'type', label: TYPE_LABEL[typeTab] || typeTab, clear: () => setTypeTab('all') });
  if (datePreset !== 'today') filterChips.push({ key: 'date', label: DATE_LABEL[datePreset] || datePreset, clear: () => setDatePreset('today') });
  const clearAllFilters = () => {
    setStatusFilter(''); setPaymentFilter(''); setMethodFilter(''); setDiscountedOnly(false); setEditedOnly(false); setSourceFilter('');
    if (!isRoomOnlyPage) setTypeTab('all');
    setDatePreset('today');
  };
  const showSource = !!restaurant?.integrations?.dyno?.enabled;
  const selectCls = 'h-9 rounded-full bg-black/[0.04] px-3 pr-7 text-[13px] font-medium text-gray-500 focus:outline-none';
  const selectArrow = { appearance: 'none', backgroundImage: `url("data:image/svg+xml,%3Csvg width='10' height='6' viewBox='0 0 10 6' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1L5 5L9 1' stroke='%239CA3AF' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`, backgroundRepeat: 'no-repeat', backgroundPosition: 'right 10px center' };

  return (
    <div className="px-0 py-0 md:min-h-screen md:px-8 md:py-8 lg:px-12 lg:py-10">
      <PullIndicator state={pull.state} distance={pull.distance} />
      {/* Header — on mobile the app bar already shows the page title + the layout gives the
          gutter, so the big <h1> and its column collapse (max-md:hidden); search goes full-width. */}
      <div className="flex flex-col items-stretch gap-3 md:flex-row md:items-end md:justify-between md:gap-0">
        <div className="max-md:hidden">
          <h1 className="text-[28px] font-semibold tracking-tight text-gray-900">{title}</h1>
          <p className="mt-1 text-[15px] text-gray-400">{loading ? 'Loading…' : `${listCount} order${listCount !== 1 ? 's' : ''}`}</p>
        </div>
        <div className="flex items-center gap-3 max-md:flex-col max-md:items-stretch">
          {/* Search */}
          <div className="relative max-md:w-full">
            <input
              type="text"
              placeholder="Search orders…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-9 w-56 rounded-full bg-black/[0.04] pl-9 pr-3 text-[13px] text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10 max-md:h-11 max-md:w-full max-md:rounded-2xl max-md:bg-white max-md:shadow-[0_1px_2px_rgba(12,10,9,0.05),0_8px_18px_-12px_rgba(12,10,9,0.3)]"
            />
            <svg className="absolute left-3 top-2.5 h-4 w-4 text-gray-400 max-md:top-3.5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
              <path strokeLinecap="round" d="M21 21l-4.35-4.35M11 19a8 8 0 100-16 8 8 0 000 16z" />
            </svg>
          </div>
          {/* Mobile-only order count (the <h1> column is hidden on mobile) */}
          <p className="md:hidden px-1 text-[13px] text-gray-400">
            {loading ? 'Loading…' : `${listCount} order${listCount !== 1 ? 's' : ''}`}
          </p>
          {/* View toggle — desktop/tablet only; mobile always uses cards (a 7-col table can't
              fit a phone). */}
          {!isRoomOnlyPage && (
            <div className="flex overflow-hidden rounded-lg border border-gray-200 max-md:hidden">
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
      {success && <Alert variant="success" className="mt-4">{success}</Alert>}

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
                // Settled bills only — the basis Revenue and Avg Order are counted on.
                { label: 'Settled bills', value: summary.totalOrders },
                { label: 'Revenue', value: `₹${Number(summary.totalRevenue || 0).toLocaleString('en-IN')}` },
                { label: 'Avg Order', value: `₹${Number(summary.avgOrderValue || 0).toFixed(0)}` },
                { label: 'Top Item', value: summary.topItem ? `${summary.topItem.name} (${summary.topItem.quantity})` : '—' },
              ].map((m) => (
                <div key={m.label} className="min-w-0 rounded-2xl bg-white p-4 shadow-sm">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-gray-400">{m.label}</p>
                  <p className="mt-1 break-words text-xl font-semibold text-gray-900">{m.value}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Pending-approval banner — shown when there are orders awaiting staff decision */}
      {pendingApprovalOrders.length > 0 && (
        <div className="mt-4 rounded-2xl border border-orange-200 bg-orange-50 px-4 py-3 space-y-2">
          {/* Banner header */}
          <div className="flex items-center gap-2">
            {/* Bell icon */}
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="text-orange-500 shrink-0">
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
            <span className="text-[13px] font-bold text-orange-800">
              Pending approval ({pendingApprovalOrders.length})
            </span>
          </div>

          {/* Each pending order as a compact row */}
          {pendingApprovalOrders.map((order) => (
            <div key={order._id} className="rounded-xl bg-white border border-orange-100 px-3 py-2.5 space-y-2">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="min-w-0">
                  <span className="font-mono text-sm font-semibold text-gray-900">
                    {orderDisplayNo(order)}
                  </span>
                  {order.customerName && (
                    <span className="ml-2 text-[12px] text-gray-500">{order.customerName}</span>
                  )}
                  {order.tableNumber && (
                    <span className="ml-2 text-[12px] text-gray-400">· Table {order.tableNumber}</span>
                  )}
                  <LocationNotSharedTag order={order} className="ml-2 align-middle" />
                  <p className="text-[12px] text-gray-400 mt-0.5 line-clamp-2 break-words" title={truncateItems(order.items, Infinity)}>{truncateItems(order.items)}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0 max-md:w-full max-md:flex-wrap max-md:justify-end" onClick={(e) => e.stopPropagation()}>
                  <TotalCell order={order} />
                  {/* Inline Accept */}
                  <button
                    aria-label="Accept"
                    onClick={() => approveOrderInline(order._id)}
                    className="inline-flex items-center gap-1 rounded-lg bg-orange-500 px-3 py-1.5 text-[12px] font-semibold text-white transition hover:bg-orange-600 active:scale-[0.97] max-md:min-h-[40px] max-md:px-4"
                    style={{ minHeight: 32 }}
                  >
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                      <path d="M20 6 9 17l-5-5" />
                    </svg>
                    Accept
                  </button>
                  {/* Inline Reject */}
                  {bannerRejectOrderId !== order._id ? (
                    <button
                      aria-label="Reject"
                      onClick={() => { setBannerRejectOrderId(order._id); setBannerRejectReason(''); }}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-[12px] font-semibold text-red-700 transition hover:bg-red-100 active:scale-[0.97] max-md:min-h-[40px] max-md:px-4"
                      style={{ minHeight: 32 }}
                    >
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                        <path d="M18 6 6 18M6 6l12 12" />
                      </svg>
                      Reject
                    </button>
                  ) : null}
                  {/* Open drawer */}
                  <button
                    aria-label="View details"
                    onClick={() => setSelectedOrder(order)}
                    className="rounded-lg bg-black/[0.04] px-3 py-1.5 text-[12px] font-medium text-gray-500 transition hover:bg-black/[0.07] max-md:min-h-[40px] max-md:px-4"
                    style={{ minHeight: 32 }}
                  >
                    View
                  </button>
                </div>
              </div>
              {/* Inline reject reason input */}
              {bannerRejectOrderId === order._id && (
                <div className="flex flex-wrap items-center gap-2 pt-1" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="text"
                    value={bannerRejectReason}
                    onChange={(e) => setBannerRejectReason(e.target.value)}
                    placeholder="Reason for rejection"
                    className="min-w-0 flex-1 basis-40 rounded-lg border border-gray-200 bg-gray-50 px-3 py-1.5 text-[12px] text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-red-200"
                    style={{ minHeight: 32 }}
                    autoFocus
                  />
                  <button
                    onClick={() => rejectOrderInline(order._id, bannerRejectReason)}
                    className="rounded-lg bg-red-600 px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-red-700"
                    style={{ minHeight: 32 }}
                  >
                    Confirm reject
                  </button>
                  <button
                    onClick={() => { setBannerRejectOrderId(null); setBannerRejectReason(''); }}
                    className="rounded-lg bg-gray-100 px-3 py-1.5 text-[12px] font-medium text-gray-600 hover:bg-gray-200"
                    style={{ minHeight: 32 }}
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Needs-you-now action bar — tap to filter by what needs doing. On mobile the row
          scrolls horizontally instead of wrapping into a tall wall. */}
      <div className="mt-5 max-md:overflow-x-auto max-md:-mx-4 max-md:px-4 max-md:[&::-webkit-scrollbar]:hidden">
        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-gray-400">Needs you now</p>
        <OrdersActionBar
          counts={summary?.countsByAction}
          active={currentPreset}
          onSelect={applyPreset}
          wrapClassName="flex gap-2 flex-wrap max-md:flex-nowrap"
        />
      </div>

      {/* Tabs — wrap on desktop, scroll horizontally on mobile */}
      {!isRoomOnlyPage && (
        <div className="mt-4 flex flex-wrap gap-2 max-md:flex-nowrap max-md:overflow-x-auto max-md:-mx-4 max-md:px-4 max-md:[&::-webkit-scrollbar]:hidden">
          {[
            { id: 'all', label: 'All' },
            { id: 'dine_in', label: 'Dine-in' },
            { id: 'delivery', label: 'Delivery' },
            { id: 'counter', label: 'Counter' },
            { id: 'room', label: 'Room service' },
            { id: 'internal', label: 'Internal' },
          ].map((tab) => (
            <button key={tab.id} type="button" onClick={() => setTypeTab(tab.id)}
              className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[13px] font-medium transition ${
                typeTab === tab.id ? 'bg-gray-900 text-white' : 'bg-black/[0.04] text-gray-500 hover:bg-black/[0.06]'
              }`}>
              {tab.label}
              <span className="ml-1.5 opacity-80">
                ({(summary?.listCountsByTab ?? summary?.countsByTab)?.[tab.id] ?? '—'})
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Mobile filter control row — date pill inline (high-frequency) + a single Filters
          button that opens the bottom sheet with the rest. The full inline row below is
          hidden on mobile (max-md:hidden) and unchanged on desktop. */}
      <div className="mt-4 flex items-center gap-2 md:hidden">
        <select value={datePreset} onChange={(e) => setDatePreset(e.target.value)}
          aria-label="Date range"
          className="h-11 flex-1 rounded-2xl bg-white px-3 pr-7 text-[13px] font-medium text-gray-600 shadow-[0_1px_2px_rgba(12,10,9,0.05),0_8px_18px_-12px_rgba(12,10,9,0.3)] focus:outline-none"
          style={{ appearance: 'none', backgroundImage: `url("data:image/svg+xml,%3Csvg width='10' height='6' viewBox='0 0 10 6' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1L5 5L9 1' stroke='%239CA3AF' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`, backgroundRepeat: 'no-repeat', backgroundPosition: 'right 12px center' }}>
          <option value="today">Today</option>
          <option value="yesterday">Yesterday</option>
          <option value="week">This week</option>
          <option value="month">This month</option>
          <option value="custom">Custom</option>
        </select>
        <button
          type="button"
          onClick={() => setFilterSheetOpen(true)}
          className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-2xl bg-white px-4 text-[13px] font-semibold text-gray-700 shadow-[0_1px_2px_rgba(12,10,9,0.05),0_8px_18px_-12px_rgba(12,10,9,0.3)]"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M22 3H2l8 9.46V19l4 2v-8.54L22 3z" />
          </svg>
          Filters
          {(() => { const n = filterChips.filter((c) => c.key !== 'date' && c.key !== 'type').length; return n > 0 ? (
            <span className="ml-0.5 inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-blue-600 px-1.5 text-[11px] font-bold tabular-nums text-white">{n}</span>
          ) : null; })()}
        </button>
      </div>
      {datePreset === 'custom' && (
        <div className="mt-2 flex gap-2 md:hidden">
          <input type="date" value={customStart} onChange={(e) => setCustomStart(e.target.value)}
            className="h-11 min-w-0 flex-1 rounded-2xl border border-gray-200 bg-white px-3 text-[13px] text-gray-700 focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
          <input type="date" value={customEnd} onChange={(e) => setCustomEnd(e.target.value)}
            className="h-11 min-w-0 flex-1 rounded-2xl border border-gray-200 bg-white px-3 text-[13px] text-gray-700 focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
        </div>
      )}

      {/* Filters row (desktop/tablet) */}
      <div className="mt-4 flex flex-wrap items-end gap-3 max-md:hidden">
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

        {/* Payment */}
        <select value={paymentFilter} onChange={(e) => setPaymentFilter(e.target.value)} className={selectCls} style={selectArrow} aria-label="Payment">
          <option value="">Any payment</option>
          <option value="paid">Paid</option>
          <option value="unpaid">Unpaid</option>
        </select>

        {/* Payment method — how the bill was tendered. A split bill matches every method it used. */}
        <select value={methodFilter} onChange={(e) => setMethodFilter(e.target.value)} className={selectCls} style={selectArrow} aria-label="Payment method">
          <option value="">Any method</option>
          {METHOD_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>

        {/* Source (only when the aggregator is connected) */}
        {showSource && (
          <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} className={selectCls} style={selectArrow} aria-label="Source">
            <option value="">Any source</option>
            <option value="direct">Direct</option>
            <option value="swiggy">Swiggy</option>
            <option value="zomato">Zomato</option>
          </select>
        )}

        {/* Discounted toggle */}
        <button
          type="button"
          aria-pressed={discountedOnly}
          onClick={() => setDiscountedOnly((v) => !v)}
          className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium transition ${discountedOnly ? 'bg-gray-900 text-white' : 'bg-black/[0.04] text-gray-500 hover:bg-black/[0.06]'}`}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M15 3l-6 6m0-6 6 6" />
          </svg>
          Discounted
        </button>

        {/* Edited toggle — changed after punching (Edit panel or an item removed) */}
        <button
          type="button"
          aria-pressed={editedOnly}
          onClick={() => setEditedOnly((v) => !v)}
          className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium transition ${editedOnly ? 'bg-gray-900 text-white' : 'bg-black/[0.04] text-gray-500 hover:bg-black/[0.06]'}`}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
          </svg>
          Edited
        </button>
      </div>

      {/* Active filters */}
      <OrdersFilterChips chips={filterChips} onClearAll={clearAllFilters} />

      {/* Content */}
      <div className="mt-6">
        {loading ? (
          <div className="space-y-4">
            {[1, 2, 3, 4].map((i) => <SkeletonCard key={i} />)}
          </div>
        ) : displayOrders.length === 0 ? (
          // displayOrders, not orders: during an outage the server list is empty but the
          // queued punches are real orders, and "No orders yet" over them is a lie.
          filterChips.length > 0 || search ? (
            <EmptyState
              icon={<IconOrders />}
              title="No orders match these filters"
              description="Try clearing a filter or widening the date range to see more."
            />
          ) : (
            <EmptyState icon={<IconOrders />} title="No orders yet" description="New orders will appear here when customers place them." />
          )
        ) : (
          <>
          {/* TABLE VIEW — desktop/tablet only; mobile always renders the card list below */}
          {viewMode === 'table' && (
          <div className="hidden md:block overflow-x-auto rounded-2xl bg-white shadow-sm">
            <table className="w-full">
              <thead>
                <tr className="border-b border-gray-100 bg-gray-50/50">
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Order #</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">
                    <button
                      type="button"
                      onClick={() => setSortOrder((s) => (s === 'desc' ? 'asc' : 'desc'))}
                      className="inline-flex items-center gap-1 uppercase tracking-wider text-gray-400 transition hover:text-gray-700"
                      aria-label={`Sort by date ${sortOrder === 'desc' ? 'descending' : 'ascending'}`}
                    >
                      Date
                      <span aria-hidden className="text-[10px]">{sortOrder === 'desc' ? '↓' : '↑'}</span>
                    </button>
                  </th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Customer</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Items</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Total</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Status</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {displayOrders.map((order) => {
                  const action = getNextAction(order);
                  return (
                    <tr key={order._id} onClick={() => setSelectedOrder(order)}
                      className="cursor-pointer transition hover:bg-gray-50/50">
                      <td className="px-4 py-3">
                        <span className="font-mono text-sm font-semibold text-gray-900">
                          {orderDisplayNo(order)}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span className="text-[12px] text-gray-500">{formatOrderDate(order.createdAt)}</span>
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-sm font-medium text-gray-900">{order.customerName || '—'}</p>
                        <p className="text-[12px] text-gray-400">{getOrderContext(order, labels)}</p>
                      </td>
                      <td className="max-w-[200px] px-4 py-3">
                        <p className="line-clamp-2 break-words text-[12px] text-gray-500" title={truncateItems(order.items, Infinity)}>{truncateItems(order.items)}</p>
                      </td>
                      <td className="px-4 py-3">
                        <TotalCell order={order} />
                      </td>
                      <td className="px-4 py-3">
                        {/* #312: the status badge always leads on its own line; any extra
                            tags go on one line beneath it, instead of sitting inline when
                            they happen to fit and wrapping when they don't. With no extras
                            the second line is :empty and hidden, so the badge stays centred. */}
                        <div className="flex flex-col items-start gap-1">
                          <Badge variant={STATUS_COLORS[order.status] || 'neutral'} className="whitespace-nowrap">
                            {order.status?.replace(/_/g, ' ')}
                          </Badge>
                          <div className="flex flex-wrap items-center gap-1 empty:hidden">
                            <InternalBadge order={order} /><OfflineBadge order={order} /><RoundsTag order={order} /><EditedBadge order={order} />
                            <DynoSyncStatus order={order} />
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {/* #312: the ⋮ used to trail whatever controls the row had, so it
                            landed at a different x on every row. Controls sit left on one
                            line at one height; the ⋮ gets its own fixed slot on the right,
                            reserved even when a row has no menu. The controls wrap between
                            pills, never inside one, so a narrow screen stacks them instead
                            of widening the table. */}
                        <div className="flex items-center justify-between gap-3" onClick={(e) => e.stopPropagation()}>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {order.intake === 'self_qr' && (
                              <span className={`${ROW_PILL} border border-indigo-200 bg-indigo-50 font-semibold text-indigo-700`}>
                                Self-order
                              </span>
                            )}
                            {action && (
                              <button onClick={() => (action.kind === 'dispatch' ? dispatchOrder(order, action.early) : advanceOrder(order, action.next))}
                                className={`${ROW_PILL} bg-gray-900 font-medium text-white transition hover:bg-gray-800`}>
                                {action.label}
                              </button>
                            )}
                            {isCounterOrder(order) && !isCounterPaid(order) && (
                              <button
                                onClick={() => openSettleSheet(order)}
                                className={`${ROW_PILL} bg-green-600 font-medium text-white transition hover:bg-green-700`}
                              >
                                Settle / Pay
                              </button>
                            )}
                            {isCounterPaid(order) && (
                              <span className={`${ROW_PILL} gap-1 border border-green-200 bg-green-50 font-semibold text-green-700`}>
                                <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <path d="m9 12 2 2 4-4" />
                                  <circle cx="12" cy="12" r="10" />
                                </svg>
                                Paid
                              </span>
                            )}
                            {order.orderType === 'delivery' && !order.delivery?.riderId &&
                              ['received', 'preparing', 'ready'].includes(order.status) && (
                              <select
                                className="h-7 shrink-0 rounded-full bg-black/[0.04] px-2 text-[11px] text-gray-500"
                                onChange={(e) => assignRider(order._id, e.target.value)}
                                defaultValue="">
                                <option value="">Assign rider</option>
                                {riders.map((r) => <option key={r._id} value={r._id}>{r.name}</option>)}
                              </select>
                            )}
                            {order.orderType === 'delivery' && order.delivery?.riderId && !order.delivery?.dispatchedAt && (
                              <span className={`${ROW_PILL} gap-1 bg-amber-50 text-amber-700`}>
                                {order.delivery.riderName}
                                <button
                                  type="button"
                                  onClick={() => assignRider(order._id, null)}
                                  aria-label={`Unassign ${order.delivery.riderName}`}
                                  className="text-amber-500 hover:text-amber-800">
                                  <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                                    <path d="M18 6 6 18M6 6l12 12" />
                                  </svg>
                                </button>
                              </span>
                            )}
                          </div>
                          <div className="flex h-7 w-7 shrink-0 items-center justify-center">
                            <OrderRowMenu order={order} onCancel={cancel.open} />
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          )}
          {/* CARD VIEW — always shown on mobile; on desktop only when the card toggle is active */}
          <div className={viewMode === 'table' ? 'md:hidden' : ''}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 max-sm:gap-3">
            {displayOrders.map((order) => {
              const action = getNextAction(order);
              return (
                <div key={order._id} onClick={() => setSelectedOrder(order)}
                  className="min-w-0 cursor-pointer rounded-2xl bg-white p-4 shadow-sm transition hover:shadow-md max-md:shadow-[0_1px_2px_rgba(12,10,9,0.05),0_12px_26px_-16px_rgba(12,10,9,0.3)] max-md:hover:shadow-[0_1px_2px_rgba(12,10,9,0.05),0_12px_26px_-16px_rgba(12,10,9,0.3)] max-md:active:scale-[0.99]">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-sm font-semibold tabular-nums text-gray-900">
                      {orderDisplayNo(order)}
                    </span>
                    <div className="flex flex-col items-end gap-1">
                      <Badge variant={STATUS_COLORS[order.status] || 'neutral'}>
                        {order.status?.replace(/_/g, ' ')}
                      </Badge>
                      <InternalBadge order={order} /><OfflineBadge order={order} /><RoundsTag order={order} /><EditedBadge order={order} />
                      <DynoSyncStatus order={order} />
                    </div>
                  </div>
                  <p className="mt-1 text-[11px] text-gray-400">{formatOrderDate(order.createdAt)}</p>
                  <p className="mt-2 text-sm font-medium text-gray-900">{order.customerName || '—'}</p>
                  <p className="text-[12px] text-gray-400">{getOrderContext(order, labels)}</p>
                  <p className="mt-2 line-clamp-2 break-words text-[12px] text-gray-500" title={truncateItems(order.items, Infinity)}>{truncateItems(order.items)}</p>
                  <div className="mt-3 flex items-center justify-between max-md:mt-4">
                    <span className="max-md:tabular-nums max-md:tracking-tight"><TotalCell order={order} /></span>
                    <div className="flex gap-1 max-md:flex-wrap max-md:justify-end max-md:gap-2" onClick={(e) => e.stopPropagation()}>
                      {order.intake === 'self_qr' && (
                        <span className="inline-flex items-center rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 border border-indigo-200">
                          Self-order
                        </span>
                      )}
                      {action && (
                        <button onClick={() => (action.kind === 'dispatch' ? dispatchOrder(order, action.early) : advanceOrder(order, action.next))}
                          className="rounded-full bg-gray-900 px-3 py-1 text-[11px] font-medium text-white transition hover:bg-gray-800 max-md:rounded-xl max-md:bg-gradient-to-b max-md:from-blue-600 max-md:to-blue-700 max-md:px-4 max-md:py-2 max-md:text-[13px] max-md:font-semibold max-md:shadow-[0_4px_12px_-4px_rgba(37,99,235,0.6)]">
                          {action.label}
                        </button>
                      )}
                      {isCounterOrder(order) && !isCounterPaid(order) && (
                        <button
                          onClick={() => openSettleSheet(order)}
                          className="rounded-full bg-green-600 px-3 py-1 text-[11px] font-medium text-white transition hover:bg-green-700 max-md:rounded-xl max-md:bg-gradient-to-b max-md:from-green-600 max-md:to-green-700 max-md:px-4 max-md:py-2 max-md:text-[13px] max-md:font-semibold max-md:shadow-[0_4px_12px_-4px_rgba(22,163,74,0.5)]"
                          style={{ minHeight: 28 }}
                        >
                          Settle / Pay
                        </button>
                      )}
                      {isCounterPaid(order) && (
                        <span className="inline-flex items-center rounded-full bg-green-50 px-2.5 py-0.5 text-[11px] font-semibold text-green-700 border border-green-200">
                          <svg className="mr-1 w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <path d="m9 12 2 2 4-4" />
                            <circle cx="12" cy="12" r="10" />
                          </svg>
                          Paid
                        </span>
                      )}
                      <OrderRowMenu order={order} onCancel={cancel.open} />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          </div>
          </>
        )}
      </div>

      {/* Pagination — full numbered pager on desktop; Prev · "Page x of y" · Next (thumb-sized)
          on mobile. */}
      {totalPages > 1 && (
        <div className="mt-6 flex items-center justify-between max-md:gap-2">
          <span className="text-[13px] text-gray-400 max-md:hidden">
            Showing {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, total)} of {total}
          </span>
          <div className="flex gap-1 max-md:w-full max-md:items-center max-md:gap-2">
            <button onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0}
              className="rounded-lg bg-black/[0.04] px-3 py-1.5 text-[12px] font-medium text-gray-500 transition hover:bg-black/[0.06] disabled:opacity-40 max-md:flex-1 max-md:rounded-xl max-md:py-2.5 max-md:text-[14px]">
              ← Prev
            </button>
            <span className="hidden text-[13px] font-medium tabular-nums text-gray-500 max-md:inline-block">
              Page {page + 1} of {totalPages}
            </span>
            {Array.from({ length: Math.min(totalPages, 5) }, (_, i) => {
              const pageNum = totalPages <= 5 ? i : Math.max(0, Math.min(page - 2, totalPages - 5)) + i;
              return (
                <button key={pageNum} onClick={() => setPage(pageNum)}
                  className={`rounded-lg px-3 py-1.5 text-[12px] font-medium transition max-md:hidden ${
                    page === pageNum ? 'bg-gray-900 text-white' : 'bg-black/[0.04] text-gray-500 hover:bg-black/[0.06]'
                  }`}>
                  {pageNum + 1}
                </button>
              );
            })}
            <button onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))} disabled={page >= totalPages - 1}
              className="rounded-lg bg-black/[0.04] px-3 py-1.5 text-[12px] font-medium text-gray-500 transition hover:bg-black/[0.06] disabled:opacity-40 max-md:flex-1 max-md:rounded-xl max-md:py-2.5 max-md:text-[14px]">
              Next →
            </button>
          </div>
        </div>
      )}

      {/* Cancel-order modal (row overflow → Cancel) */}
      {cancel.target && (
        <CancelOrderModal
          needsPassword={cancel.needsPassword}
          busy={cancel.busy}
          error={cancel.error}
          onConfirm={cancel.confirm}
          onDismiss={cancel.close}
        />
      )}

      {/* Order detail drawer */}
      {selectedOrder && (
        <OrderDetailDrawer
          order={selectedOrder}
          onClose={() => setSelectedOrder(null)}
          onStatusUpdate={(orderId, status) => {
            // A merged table row's _id is only its FIRST round. Advancing it from the
            // drawer used to move round 1 alone, so the row (which shows the slowest
            // round) never left "received" — BUG-024. Advance the whole table instead.
            if (selectedOrder?._isGroup && String(orderId) === String(selectedOrder._id)
              && ['preparing', 'ready', 'served', 'out_for_delivery', 'delivered'].includes(status)) {
              advanceOrder(selectedOrder, status);
            } else {
              updateStatus(orderId, status);
            }
            setSelectedOrder(null);
          }}
          onAssignRider={(orderId, riderId) => { assignRider(orderId, riderId); setSelectedOrder(null); }}
          riders={riders}
          printerActions={(order) => renderPrintButtons(order)}
        />
      )}

      {/* Settle / Pay sheet for unpaid counter orders */}
      {settleSheetOrder && (
        <SettleSheet
          mode="order"
          restaurantId={restaurantId}
          table={{
            tableId: null,
            tableNumber: orderDisplayNo(settleSheetOrder),
          }}
          lineItems={(settleSheetOrder.items || []).map((it) => ({
            name: it.name,
            quantity: it.quantity,
            price: it.price,
          }))}
          total={settleSheetOrder.total}
          orderDiscountApplied={settleSheetOrder.discountAmount || 0}
          discounts={discounts}
          upiId={upiId}
          primaryLabel="Pay & print bill"
          loyalty={settleSheetLoyalty || undefined}
          customerName={settleSheetOrder.customerName || undefined}
          customerPhone={settleSheetOrder.customerPhone || undefined}
          ebillEnabled={restaurant?.settings?.whatsapp?.ebillEnabled ?? false}
          offers={restaurant?.offers || []}
          onConfirm={(payment, manualDiscount, offerPayload) => {
            const extra = offerPayload?.offerId
              ? { offerId: offerPayload.offerId, ...(offerPayload.offerCode ? { offerCode: offerPayload.offerCode } : {}) }
              : manualDiscount
                ? { manualDiscount }
                : {};
            settleOrder(settleSheetOrder._id, { ...payment, ...extra });
          }}
          onClose={() => { setSettleSheetOrder(null); setSettleSheetLoyalty(null); }}
        />
      )}

      {/* Mobile filters bottom sheet — status / payment / source / discounted. Date preset
          stays inline (Step 4). Filters apply live, so the primary button just closes. */}
      <MobileSheet open={filterSheetOpen} onClose={() => setFilterSheetOpen(false)} title="Filters">
        <div className="space-y-4 px-4 py-4">
          <div>
            <label className="mb-1.5 block text-[12px] font-semibold uppercase tracking-wide text-gray-400">Status</label>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}
              className="h-11 w-full rounded-2xl bg-gray-50 px-3 pr-8 text-[14px] font-medium text-gray-700 focus:outline-none focus:ring-2 focus:ring-gray-900/10"
              style={selectArrow}>
              {resolvedStatusOptions.map((opt) => (
                <option key={opt.value || 'all'} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-[12px] font-semibold uppercase tracking-wide text-gray-400">Payment</label>
            <select value={paymentFilter} onChange={(e) => setPaymentFilter(e.target.value)}
              className="h-11 w-full rounded-2xl bg-gray-50 px-3 pr-8 text-[14px] font-medium text-gray-700 focus:outline-none focus:ring-2 focus:ring-gray-900/10"
              style={selectArrow}>
              <option value="">Any payment</option>
              <option value="paid">Paid</option>
              <option value="unpaid">Unpaid</option>
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-[12px] font-semibold uppercase tracking-wide text-gray-400">Payment method</label>
            <select value={methodFilter} onChange={(e) => setMethodFilter(e.target.value)}
              className="h-11 w-full rounded-2xl bg-gray-50 px-3 pr-8 text-[14px] font-medium text-gray-700 focus:outline-none focus:ring-2 focus:ring-gray-900/10"
              style={selectArrow}>
              <option value="">Any method</option>
              {METHOD_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          {showSource && (
            <div>
              <label className="mb-1.5 block text-[12px] font-semibold uppercase tracking-wide text-gray-400">Source</label>
              <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)}
                className="h-11 w-full rounded-2xl bg-gray-50 px-3 pr-8 text-[14px] font-medium text-gray-700 focus:outline-none focus:ring-2 focus:ring-gray-900/10"
                style={selectArrow}>
                <option value="">Any source</option>
                <option value="direct">Direct</option>
                <option value="swiggy">Swiggy</option>
                <option value="zomato">Zomato</option>
              </select>
            </div>
          )}
          <button
            type="button"
            aria-pressed={discountedOnly}
            onClick={() => setDiscountedOnly((v) => !v)}
            className={`flex w-full items-center justify-between rounded-2xl px-4 py-3 text-[14px] font-semibold transition ${discountedOnly ? 'bg-gray-900 text-white' : 'bg-gray-50 text-gray-600'}`}
          >
            <span className="inline-flex items-center gap-2">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M15 3l-6 6m0-6 6 6" />
              </svg>
              Discounted only
            </span>
            <span className={`inline-flex h-6 w-10 items-center rounded-full p-0.5 transition ${discountedOnly ? 'bg-white/30' : 'bg-gray-300'}`}>
              <span className={`h-5 w-5 rounded-full bg-white shadow transition ${discountedOnly ? 'translate-x-4' : ''}`} />
            </span>
          </button>
          <button
            type="button"
            aria-pressed={editedOnly}
            onClick={() => setEditedOnly((v) => !v)}
            className={`flex w-full items-center justify-between rounded-2xl px-4 py-3 text-[14px] font-semibold transition ${editedOnly ? 'bg-gray-900 text-white' : 'bg-gray-50 text-gray-600'}`}
          >
            <span className="inline-flex items-center gap-2">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
              </svg>
              Edited only
            </span>
            <span className={`inline-flex h-6 w-10 items-center rounded-full p-0.5 transition ${editedOnly ? 'bg-white/30' : 'bg-gray-300'}`}>
              <span className={`h-5 w-5 rounded-full bg-white shadow transition ${editedOnly ? 'translate-x-4' : ''}`} />
            </span>
          </button>
          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={clearAllFilters}
              className="shrink-0 rounded-2xl px-4 py-3 text-[14px] font-semibold text-gray-500 hover:text-gray-800"
            >
              Clear all
            </button>
            <button
              type="button"
              onClick={() => setFilterSheetOpen(false)}
              className="flex-1 rounded-2xl bg-gradient-to-b from-blue-600 to-blue-700 py-3 text-center text-[15px] font-bold text-white shadow-[0_6px_16px_-6px_rgba(37,99,235,0.6)] active:scale-[0.99]"
            >
              Show {listCount} order{listCount !== 1 ? 's' : ''}
            </button>
          </div>
        </div>
      </MobileSheet>

      <AudioUnlockBanner />
      <AggregatorRingModal
        order={pendingOrder}
        secondsRemaining={secondsRemaining}
        onResolved={dismiss}
        onReject={() => setSuccess("Reject sent to Dyno — confirm in Dyno's app if the order doesn't clear within 1 minute.")}
      />
    </div>
  );
}
