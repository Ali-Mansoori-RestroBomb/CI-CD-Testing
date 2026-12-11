import { laneForOrder, laneMeta, resolveActiveLanes } from './kdsLanes.js';

export const DEFAULT_PREP_MINUTES = 15;

function etaInfo(order, now, predicted, smart) {
  const created = new Date(order.createdAt).getTime();
  let dueAt;
  let etaSource;
  let etaConfidence = null;
  if (smart && predicted && predicted.readyAtMs != null) {
    dueAt = predicted.readyAtMs;
    etaSource = 'predicted';
    etaConfidence = predicted.confidence || 'low';
  } else {
    const prepMin = order.estimatedTime != null ? Number(order.estimatedTime) : DEFAULT_PREP_MINUTES;
    dueAt = created + prepMin * 60000;
    etaSource = 'static';
  }
  return {
    elapsedMin: Math.floor((now - created) / 60000),
    remainingMin: Math.floor((dueAt - now) / 60000),
    etaSource,
    etaConfidence,
  };
}

function slaState(remainingMin, targets) {
  const amberMin = targets?.amberMin ?? 5;
  if (remainingMin <= 0) return 'red';
  if (remainingMin <= amberMin) return 'amber';
  return 'green';
}

function toTicket(order, now, targets, predicted, smart, cook) {
  const { elapsedMin, remainingMin, etaSource, etaConfidence } = etaInfo(order, now, predicted, smart);
  return {
    id: String(order._id),
    orderNumber: order.orderNumber ?? null,
    tokenNumber: order.tokenNumber ?? null,
    tableNumber: order.tableNumber ?? null,
    status: order.status,
    orderType: order.orderType ?? null,
    source: order.source ?? null,
    isTakeaway: !!order.isTakeaway,
    items: (order.items || []).map((it) => ({ name: it.name, quantity: it.quantity })),
    createdAt: order.createdAt,
    elapsedMin,
    remainingMin,
    sla: slaState(remainingMin, targets),
    etaSource,
    etaConfidence,
    isNext: smart ? !!(cook && cook.isNext) : false,
    batchLabel: smart ? (cook && cook.batchLabel) || null : null,
    queueRank: smart && cook && cook.rank != null ? cook.rank : null,
  };
}

function sortTickets(a, b) {
  const oa = a.remainingMin <= 0 ? 0 : 1;
  const ob = b.remainingMin <= 0 ? 0 : 1;
  if (oa !== ob) return oa - ob;
  if (a.remainingMin !== b.remainingMin) return a.remainingMin - b.remainingMin;
  return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
}

/**
 * Build the full board plan: orders bucketed into fulfillment lanes, each
 * lane urgency-sorted with time-based SLA state. Pure; no I/O.
 */
export function buildKdsPlan({ orders = [], restaurant = {}, now = Date.now(), predictedReadyById = {}, cookNextById = {}, alerts = [] }) {
  const { lanes: activeLanes, primaryKey } = resolveActiveLanes(restaurant);
  const targets = restaurant?.settings?.kds?.targets || {};
  const smart = restaurant?.settings?.kds?.mode === 'smart';

  const buckets = new Map();
  for (const order of orders) {
    const key = laneForOrder(order);
    if (!buckets.has(key)) buckets.set(key, []);
    const predicted = predictedReadyById[String(order._id)] || null;
    const cook = cookNextById[String(order._id)] || null;
    buckets.get(key).push(toTicket(order, now, targets, predicted, smart, cook));
  }

  // Active lanes first (in their resolved order), then any extra lane that has
  // tickets but is not in the active set — so no order is ever hidden.
  const orderedKeys = activeLanes.map((l) => l.key);
  for (const key of buckets.keys()) {
    if (!orderedKeys.includes(key)) orderedKeys.push(key);
  }

  const lanes = orderedKeys.map((key) => {
    const meta = laneMeta(key) || { key, identifier: 'order', label: key };
    const tickets = (buckets.get(key) || []).sort(sortTickets);
    return { ...meta, isPrimary: key === primaryKey, count: tickets.length, tickets };
  });

  return { lanes, primaryKey, generatedAt: now, alerts };
}
