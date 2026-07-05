import { idbAll, idbSet, idbDel } from './offlineDb.js';
import { getDeviceId } from './offlineDevice.js';
import { nextOrderNumber, nextToken, leaseId } from './offlineLease.js';
import { useConnectionStore } from '../store/connectionStore.js';

// POST endpoints we queue while offline (url → opType). Settle/cancel capture the
// target order id from the URL (may be a tmp- id of a still-unsynced offline order).
const QUEUEABLE = [
  { test: /\/orders\/manual$/, opType: 'create_order' },
  { test: /\/orders\/([^/]+)\/settle$/, opType: 'settle', targetGroup: 1 },
  { test: /\/orders\/([^/]+)\/cancel$/, opType: 'cancel', targetGroup: 1 },
];

export function matchQueueable(config) {
  if (!config || (config.method || '').toLowerCase() !== 'post') return null;
  const url = config.url || '';
  for (const q of QUEUEABLE) {
    const m = q.test.exec(url);
    if (m) return { opType: q.opType, targetOrderId: q.targetGroup ? m[q.targetGroup] : null };
  }
  return null;
}

function parseBody(data) {
  if (data == null) return {};
  if (typeof data === 'string') { try { return JSON.parse(data); } catch { return {}; } }
  return data;
}

export async function refreshUnsynced() {
  const ops = await idbAll('outbox');
  useConnectionStore.getState().setUnsyncedCount(ops.length);
  return ops.length;
}
export const allOps = () => idbAll('outbox');
export async function removeOp(clientOpId) { await idbDel('outbox', clientOpId); await refreshUnsynced(); }

/**
 * Persist an offline write op + return an optimistic order the UI renders now.
 * Idempotent per-config. If the lease is exhausted, orderNumber/token come back null
 * and the server assigns them at replay (graceful — the order is never lost).
 */
export async function queueWrite(config) {
  if (config._queuedOpId) return config._optimistic;
  const match = matchQueueable(config);
  const body = parseBody(config.data);
  const clientOpId = crypto?.randomUUID?.() || `op-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;

  // settle / cancel: no number lease needed — just record the action + target order.
  if (match?.opType === 'settle' || match?.opType === 'cancel') {
    const op = {
      clientOpId, opType: match.opType, targetOrderId: match.targetOrderId,
      deviceId: getDeviceId(), leaseId: await leaseId(), clientTs: new Date().toISOString(), payload: body,
    };
    await idbSet('outbox', clientOpId, op);
    await refreshUnsynced();
    const optimistic = { ok: true, _id: match.targetOrderId, opType: match.opType, offlineQueued: true };
    config._queuedOpId = clientOpId;
    config._optimistic = optimistic;
    return optimistic;
  }

  const orderNumber = await nextOrderNumber();
  const tokenNumber = await nextToken();
  const op = {
    clientOpId,
    opType: match?.opType || 'create_order',
    orderNumber,
    tokenNumber,
    deviceId: getDeviceId(),
    leaseId: await leaseId(),
    clientTs: new Date().toISOString(),
    payload: body,
  };
  await idbSet('outbox', clientOpId, op);
  await refreshUnsynced();

  const subtotal = (body.items || []).reduce((s, i) => s + (Number(i.price) || 0) * (Number(i.quantity) || 1), 0);
  const optimistic = {
    _id: `tmp-${clientOpId}`,
    tempId: `tmp-${clientOpId}`,
    orderNumber: orderNumber || 'ORD-OFFLINE',
    tokenNumber,
    status: 'received',
    orderType: body.orderType || 'counter',
    items: body.items || [],
    total: subtotal,
    customerName: body.customerName,
    customerPhone: body.customerPhone,
    payment: { status: body.paymentMethod ? 'paid' : 'unpaid', method: body.paymentMethod || null },
    createdAt: op.clientTs,
    offlineQueued: true,
  };
  config._queuedOpId = clientOpId;
  config._optimistic = optimistic;
  // NOTE: no auto-print here. Web Bluetooth requestDevice() would pop a pairing dialog on
  // every offline punch. Offline KOT/bill printing stays MANUAL (a user gesture provides the
  // pairing consent) and, in Phase 2, silent via the counter relay.
  return optimistic;
}
