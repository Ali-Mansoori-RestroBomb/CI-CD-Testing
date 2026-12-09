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
import BatchCard from './components/BatchCard.jsx';
import MadeItemsSection from './components/MadeItemsSection.jsx';
import OrderAge from './components/OrderAge.jsx';
import { kdsCounterDisplay } from './kitchenUtils.js';
import { markItemsServed } from '../../api/orders.js';

/** A refused serve must say so — an unhandled rejection left the button looking dead. */
function serveErrorMessage(err) {
  const why = err?.response?.data?.error || err?.message;
  return why ? `Could not mark served — ${why}` : 'Could not mark served — try again';
}

/** Serve these lines; on failure report through onError and resolve false. */
async function serveEntries(restaurantId, entries, onError) {
  try {
    await markItemsServed(restaurantId, entries);
    return true;
  } catch (err) {
    onError?.(serveErrorMessage(err));
    return false;
  }
}

export function ServeItemButton({ restaurantId, orderId, itemIndex, served, onServed, onError }) {
  if (served) {
    return <span className="text-xs font-bold text-green-700 line-through">Served</span>;
  }
  return (
    <button
      className="shrink-0 rounded bg-green-600 px-2 py-1 text-xs font-bold text-white hover:bg-green-700"
      onClick={async () => {
        if (await serveEntries(restaurantId, [{ orderId, itemIndex }], onError)) onServed?.();
      }}
    >Serve</button>
  );
}

function kdsCafeEntryOrderLabel(entry, orderMap) {
  const id = entry?.orderId;
  const o = id != null ? orderMap.get(id) ?? orderMap.get(String(id)) : null;
  const cd = kdsCounterDisplay(o);
  if (cd) return cd.secondary ? `#${cd.primary} · ${cd.secondary}` : `#${cd.primary}`;
  return entry?.orderNumber ?? '—';
}

export default function CafeView({
  orders, cafeMakeNext, loading, error, labels, counterMode,
  stations = [], activeStation = 'All', setActiveStation,
  markCafeItemsDone, updateStatus, kitchenReject, bulkStart,
  spotServe = false, restaurantId, fetchOrders, chefCount, boardV2 = false,
}) {
  const [orderTypeFilter, setOrderTypeFilter] = useState('all');
  const [cafeViewMode, setCafeViewMode] = useState('make_next');
  const [serveError, setServeError] = useState(null);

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

  // Guard: exclude any single/batch whose order has already transitioned to
  // a terminal status (served, delivered, cancelled, rejected) — these can
  // linger in cafeMakeNext during the race-condition window between the server
  // status flip and the next fetch completing.
  // pending_approval orders are excluded from the kitchen queue — they haven't
  // been accepted by staff yet and must not appear to the kitchen.
  const ACTIVE_STATUSES = new Set(['received', 'preparing', 'ready', 'out_for_delivery']);
  const filteredBatches = (batches || []).filter((b) => {
    // A batch is active if at least one of its source orders is still active
    const hasActiveOrder = (b.entries || []).some((e) => {
      const order = orderMap.get(e.orderId) ?? orderMap.get(String(e.orderId));
      return !order || ACTIVE_STATUSES.has(order.status);
    });
    return hasActiveOrder && batchMatchesFilter(b);
  });
  const filteredSingles = filterByOrderType(
    (singles || []).filter((s) => !s.order || ACTIVE_STATUSES.has(s.order.status)),
    (s) => s.order
  );
  const filteredQueued = filterByOrderType(
    (queued || []).filter((q) => !q.order || ACTIVE_STATUSES.has(q.order.status)),
    (q) => q.order
  );

  // Guard: exclude served/terminal orders from the Ready lane
  const readyOrders = orders.filter((o) => o.status === 'ready');

  // Station filtering happens on the SERVER now — `?station=` is sent for any board,
  // not just the rail, and the make-next payload is built from the already-filtered
  // orders. This used to re-filter here by courseOrder, which was a second mechanism
  // that could disagree with the first: it ignored an explicit `item.stationName`,
  // which the server resolver honours ahead of the course.
  const stationFilteredBatches = filteredBatches;
  const stationFilteredSingles = filteredSingles;

  const makeNowCount = stationFilteredBatches.length + stationFilteredSingles.length;

  // ── Queue Board capacity split ────────────────────────────────────────────
  // The Queue column used to render `queued` alone, which the server defines as
  // singleOrderEntries.slice(8) — orders past the EIGHTH single. A cafe rarely has
  // nine open singles, so the column read "Queue (0) / Empty" while the board was
  // full. It was showing make-next overflow, not orders waiting.
  //
  // Split on kitchen capacity instead, the same idea RailView already uses
  // (fireOrders = activeOrders.slice(0, chefCount)): as many cards as there are
  // hands, the rest queue. Batches stay in Making Now whatever the count — pooled
  // items are the thing you make first — but they still consume capacity, and at
  // least one single always gets through so a counter mid-rush is never shown a
  // board of batches and no tickets.
  //
  // Applies to Queue Board ONLY. Make Next is a "what do I make" list, not a
  // pipeline view, and still shows every single.
  // Behind flags.kitchenBoardV2. Off, the columns are exactly what they were — a
  // store that was never piloted must not find its board rearranged on a deploy,
  // even though the old split left Queue permanently empty.
  const QUEUE_BOARD_FALLBACK_HANDS = 4;   // matches RailView's own chefCount fallback
  const hands = Number(chefCount) > 0 ? Number(chefCount) : QUEUE_BOARD_FALLBACK_HANDS;
  const singlesCapacity = Math.max(1, hands - stationFilteredBatches.length);
  const nowSingles = boardV2 ? stationFilteredSingles.slice(0, singlesCapacity) : stationFilteredSingles;
  const overflowSingles = boardV2 ? stationFilteredSingles.slice(singlesCapacity) : [];
  // `singles` and `queued` are both singleOrderEntries server-side, so they share a
  // shape and the column renders them without a branch.
  const boardQueue = [...overflowSingles, ...filteredQueued];
  const boardMakeNowCount = stationFilteredBatches.length + nowSingles.length;

  return (
    <div className="mx-auto max-w-7xl">
      <div className="mb-4 flex items-center justify-between gap-4 flex-wrap">
        <PageHeader title={counterMode ? 'Make Next' : labels.kitchen} description={counterMode ? 'Batch & singles' : 'Active orders'} className="mb-0" />
        <Link to="/kitchen/settings" className="text-sm font-medium text-primary-600 hover:underline">Settings</Link>
      </div>

      {error && <Alert variant="error" className="mb-4">{error}</Alert>}
      {serveError && <Alert variant="error" className="mb-4">{serveError}</Alert>}

      {stations.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          <button
            className={`min-h-[44px] rounded-lg px-4 py-2 text-sm font-medium transition-colors ${activeStation === 'All' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
            onClick={() => setActiveStation('All')}
          >All</button>
          {stations.map((s) => (
            <button
              key={s.name}
              className={`min-h-[44px] rounded-lg px-4 py-2 text-sm font-medium transition-colors ${activeStation === s.name ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
              onClick={() => setActiveStation(s.name)}
            >{s.name}</button>
          ))}
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        {['all', 'dine_in', 'counter', 'delivery'].map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setOrderTypeFilter(f)}
            className={`min-h-[44px] rounded-lg border px-3 py-1.5 text-sm font-medium ${orderTypeFilter === f ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'}`}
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
            className={`min-h-[44px] rounded-lg border px-3 py-1.5 text-sm font-medium ${cafeViewMode === v ? 'border-gray-800 bg-gray-900 text-white' : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'}`}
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
              <h3 className="text-sm font-bold uppercase tracking-wider text-gray-600">Queue ({boardQueue.length})</h3>
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto p-3">
              {boardQueue.map((q, i) => (
                <div key={q.orderId || i} className="rounded-lg border border-gray-200 bg-white px-4 py-3">
                  <div className="flex items-center justify-between">
                    <KdsOrderHeadline order={q.order} primaryClassName="font-mono text-lg font-bold text-gray-800" />
                    {q.order?.isTakeaway && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800">TA</span>}
                  </div>
                  <OrderAge createdAt={q.order?.createdAt} />
                  {q.items && (
                    <ul className="mt-2 space-y-0.5 text-sm text-gray-600">
                      {q.items.slice(0, 3).map((item, j) => (
                        <li key={j}>
                          ×{item.quantity} {item.name}
                          {item.instructions && <span className="block text-xs font-normal text-gray-400">{item.instructions}</span>}
                        </li>
                      ))}
                      {q.items.length > 3 && <li className="text-xs text-gray-400">+{q.items.length - 3} more</li>}
                    </ul>
                  )}
                  {q.order?.customerNote && (
                    <p className="mt-1.5 flex items-center gap-1 text-xs text-amber-800">
                      <span aria-hidden>📝</span> {q.order.customerNote}
                    </p>
                  )}
                </div>
              ))}
              {boardQueue.length === 0 && <p className="py-8 text-center text-sm text-gray-400">Empty</p>}
            </div>
          </div>

          {/* Column 2: Making Now */}
          <div className="flex flex-col rounded-xl border border-blue-200 bg-blue-50/30">
            <div className="border-b border-blue-200 px-4 py-3">
              <h3 className="text-sm font-bold uppercase tracking-wider text-blue-700">Making Now ({boardMakeNowCount})</h3>
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto p-3">
              {stationFilteredBatches.map((batch, i) => (
                <BatchCard
                  key={batch.key || `b-${i}`}
                  compact
                  batch={batch}
                  orderMap={orderMap}
                  onDone={markCafeItemsDone}
                  entryLabel={(e) => kdsCafeEntryOrderLabel(e, orderMap)}
                />
              ))}
              {nowSingles.map((single, i) => (
                <div key={`s-${i}`} className="rounded-lg border-l-4 border-l-primary-500 border border-primary-200 bg-white px-4 py-3">
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <KdsOrderHeadline order={single.order} primaryClassName="font-mono text-lg font-bold text-gray-900" />
                    {single.order?.isTakeaway && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800">TA</span>}
                  </div>
                  <OrderAge createdAt={single.order?.createdAt} className="mb-2 mt-0" />
                  <ul className="space-y-1 text-sm text-gray-800">
                    {single.items?.map((item, j) => (
                      <li key={j} className="flex items-center justify-between gap-2">
                        <span>×{item.quantity} {item.name}{item.variantLabel ? ` ${item.variantLabel}` : ''}
                          {item.instructions && <span className="block text-xs font-normal text-gray-500">{item.instructions}</span>}
                        </span>
                        <button
                          className="shrink-0 rounded bg-green-100 px-2 py-0.5 text-xs font-bold text-green-700 hover:bg-green-200"
                          onClick={() => markCafeItemsDone([item])}
                        >✓</button>
                      </li>
                    ))}
                  </ul>
                  <MadeItemsSection items={single.madeItems} />
                  {single.order?.customerNote && (
                    <div className="mb-2 flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                      <span className="mt-0.5 shrink-0 text-amber-500" aria-hidden>📝</span>
                      <p className="text-xs font-medium text-amber-900">{single.order.customerNote}</p>
                    </div>
                  )}
                  <Button size="sm" className="mt-3 w-full min-h-[48px] bg-green-600 hover:bg-green-700 text-white font-bold" onClick={() => markCafeItemsDone(single.items)}>DONE ALL</Button>
                  <button
                    className="mt-1 min-h-[44px] w-full rounded-lg border border-red-200 px-3 py-1.5 text-sm font-medium text-red-600 hover:bg-red-50"
                    onClick={() => {
                      const reason = window.prompt('Reason for rejecting this order:');
                      if (reason?.trim()) kitchenReject(single.order?._id, reason.trim());
                    }}
                  >Reject</button>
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
                  {/* Food is already made here — a long wait means nobody collected it. */}
                  <OrderAge createdAt={order.createdAt} warnAfterMin={15} />
                  {spotServe ? (
                    <>
                      {order.items.map((it, i) => (
                        <div key={i} className="flex items-center justify-between gap-2 py-0.5 text-sm">
                          <span className={`min-w-0 break-words ${it.served ? 'line-through text-gray-400' : ''}`}>
                            {it.quantity}× {it.name}
                            {it.instructions && <span className="block text-xs font-normal text-gray-500">{it.instructions}</span>}
                          </span>
                          <ServeItemButton restaurantId={restaurantId} orderId={order._id} itemIndex={i} served={!!it.served} onServed={() => { setServeError(null); fetchOrders(); }} onError={setServeError} />
                        </div>
                      ))}
                      <Button size="sm" className="mt-2 w-full min-h-[44px] bg-green-600 text-white font-bold"
                        onClick={async () => {
                          const entries = order.items.map((_, i) => ({ orderId: order._id, itemIndex: i })).filter((_, i) => !order.items[i].served);
                          if (await serveEntries(restaurantId, entries, setServeError)) { setServeError(null); fetchOrders(); }
                        }}>
                        DONE ALL
                      </Button>
                    </>
                  ) : (
                    <Button size="sm" variant="secondary" className="mt-2 w-full" onClick={() => updateStatus(order._id, 'served', order.version)}>Mark {labels.served}</Button>
                  )}
                </div>
              ))}
              {readyOrders.length === 0 && <p className="py-8 text-center text-sm text-gray-400">Empty</p>}
            </div>
          </div>
        </div>
      ) : (
        /* Make Next: original vertical flow */
        <>
          {(stationFilteredBatches.length > 0 || stationFilteredSingles.length > 0) && (
            <div className="mb-6">
              <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-gray-500">MAKE NOW</h3>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {stationFilteredBatches.map((batch, i) => (
                  <BatchCard
                    key={batch.key || `b-${i}`}
                    batch={batch}
                    orderMap={orderMap}
                    onDone={markCafeItemsDone}
                    entryLabel={(e) => kdsCafeEntryOrderLabel(e, orderMap)}
                  />
                ))}
                {stationFilteredSingles.map((single, i) => (
                  <Card key={`s-${i}`} className="border-l-4 border-l-primary-500">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <KdsOrderHeadline order={single.order} primaryClassName="font-mono text-lg font-semibold text-gray-900" />
                      {single.order?.isTakeaway && <span className="inline-flex rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-800">TAKEAWAY</span>}
                    </div>
                    <ul className="mb-3 space-y-1.5 text-sm text-gray-800">
                      {single.items?.map((item, j) => (
                        <li key={j} className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-2">
                            <span className="font-bold text-gray-700">×{item.quantity}</span>
                            <span>{item.name}{item.variantLabel && <span className="font-bold text-primary-700"> {item.variantLabel}</span>}
                              {item.instructions && <span className="block text-xs font-normal text-gray-500">{item.instructions}</span>}
                            </span>
                          </span>
                          <button
                            className="shrink-0 rounded bg-green-100 px-2.5 py-1 text-xs font-bold text-green-700 hover:bg-green-200"
                            onClick={() => markCafeItemsDone([item])}
                          >✓</button>
                        </li>
                      ))}
                    </ul>
                    <MadeItemsSection items={single.madeItems} />
                    {single.order?.customerNote && (
                      <div className="mb-3 flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                        <span className="mt-0.5 shrink-0 text-amber-500" aria-hidden>📝</span>
                        <p className="text-xs font-medium text-amber-900">{single.order.customerNote}</p>
                      </div>
                    )}
                    <Button size="lg" className="w-full min-h-[48px] bg-green-600 hover:bg-green-700 text-white font-bold" onClick={() => markCafeItemsDone(single.items)}>DONE ALL</Button>
                    <button
                      className="mt-1 min-h-[44px] w-full rounded-lg border border-red-200 px-3 py-1.5 text-sm font-medium text-red-600 hover:bg-red-50"
                      onClick={() => {
                        const reason = window.prompt('Reason for rejecting this order:');
                        if (reason?.trim()) kitchenReject(single.order?._id, reason.trim());
                      }}
                    >Reject</button>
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
                    <OrderAge createdAt={q.order?.createdAt} />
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
                    <OrderAge createdAt={order.createdAt} warnAfterMin={15} />
                    {spotServe ? (
                      <>
                        {order.items.map((it, i) => (
                          <div key={i} className="flex items-center justify-between gap-2 py-0.5 text-sm">
                            <span className={`min-w-0 break-words ${it.served ? 'line-through text-gray-400' : ''}`}>
                            {it.quantity}× {it.name}
                            {it.instructions && <span className="block text-xs font-normal text-gray-500">{it.instructions}</span>}
                          </span>
                            <ServeItemButton restaurantId={restaurantId} orderId={order._id} itemIndex={i} served={!!it.served} onServed={() => { setServeError(null); fetchOrders(); }} onError={setServeError} />
                          </div>
                        ))}
                        <Button size="sm" className="mt-2 w-full min-h-[44px] bg-green-600 text-white font-bold"
                          onClick={async () => {
                          const entries = order.items.map((_, i) => ({ orderId: order._id, itemIndex: i })).filter((_, i) => !order.items[i].served);
                          if (await serveEntries(restaurantId, entries, setServeError)) { setServeError(null); fetchOrders(); }
                        }}>
                          DONE ALL
                        </Button>
                      </>
                    ) : (
                      <Button size="sm" variant="secondary" className="mt-2 w-full" onClick={() => updateStatus(order._id, 'served', order.version)}>Mark {labels.served}</Button>
                    )}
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
