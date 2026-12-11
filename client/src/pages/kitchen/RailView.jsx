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
  chefCount, counterMode, stockMap, markWaveDone, markBatchDone, updateStatus, kitchenReject, bulkStart,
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
                    <Button size="lg" className="w-full min-h-[48px] bg-green-600 hover:bg-green-700 text-white font-bold" onClick={() => markBatchDone(batch.orderIds, batch.courseOrder)}>DONE</Button>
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
                      {order.customerNote && (
                        <div className="mb-3 flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                          <span className="mt-0.5 shrink-0 text-amber-500" aria-hidden>📝</span>
                          <p className="text-xs font-medium text-amber-900">{order.customerNote}</p>
                        </div>
                      )}
                      <Button size="lg" className="w-full min-h-[48px] bg-green-600 hover:bg-green-700 text-white font-bold" onClick={() => markWaveDone(order._id, wave?.courseOrder, order.version)}>DONE</Button>
                      <button
                        className="mt-1 min-h-[44px] w-full rounded-lg border border-red-200 px-3 py-1.5 text-sm font-medium text-red-600 hover:bg-red-50"
                        onClick={() => {
                          const reason = window.prompt('Reason for rejecting this order:');
                          if (reason?.trim()) kitchenReject(order._id, reason.trim());
                        }}
                      >Reject</button>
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
                    <Button size="sm" variant="secondary" className="mt-2 w-full" onClick={() => updateStatus(order._id, 'served', order.version)}>Mark {labels.served}</Button>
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
