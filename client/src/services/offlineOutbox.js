import { idbAll, idbSet, idbDel } from './offlineDb.js';
import { getDeviceId } from './offlineDevice.js';
import { nextOrderNumber, nextToken, nextInvoiceNumber, leaseId } from './offlineLease.js';
import { useConnectionStore } from '../store/connectionStore.js';

// POST endpoints we queue while offline (url → opType). Settle/cancel capture the
// target order id from the URL (may be a tmp- id of a still-unsynced offline order).
const QUEUEABLE = [
  { test: /\/orders\/manual$/, opType: 'create_order' },
  { test: /\/orders\/([^/]+)\/settle$/, opType: 'settle', captureAs: 'order' },
  { test: /\/orders\/([^/]+)\/cancel$/, opType: 'cancel', captureAs: 'order' },
  { test: /\/tables\/([^/]+)\/bill-done$/, opType: 'bill_done', captureAs: 'table' },
  { test: /\/tables\/([^/]+)\/transfer-session$/, opType: 'transfer_session', captureAs: 'table' },
];

export function matchQueueable(config) {
  if (!config || (config.method || '').toLowerCase() !== 'post') return null;
  const url = config.url || '';
  for (const q of QUEUEABLE) {
    const m = q.test.exec(url);
    if (!m) continue;
    const out = { opType: q.opType };
    if (q.captureAs === 'order') out.targetOrderId = m[1];
    else if (q.captureAs === 'table') out.tableId = m[1];
    return out;
  }
  return null;
}

function parseBody(data) {
  if (data == null) return {};
  if (typeof data === 'string') { try { return JSON.parse(data); } catch { return {}; } }
  return data;
}

/**
 * How many times we re-send an op that keeps failing before giving up on it.
 * A backstop for failures the server did not flag as terminal.
 */
export const MAX_ATTEMPTS = 4;

/** An op we have stopped retrying. Kept in IndexedDB, never sent, never trusted by the UI. */
export const isDeadLettered = (op) => op?.deadLettered === true;

export async function refreshUnsynced() {
  const ops = await idbAll('outbox');
  const stuck = ops.filter(isDeadLettered);
  // The banner counts only what is still going to sync; stuck ops are reported
  // separately so they are visible even when the device is back online.
  useConnectionStore.getState().setUnsyncedCount(ops.length - stuck.length);
  useConnectionStore.getState().setStuckCount?.(stuck.length);
  return ops.length;
}

export const allOps = () => idbAll('outbox');

/** Ops still worth sending — excludes the dead-lettered ones. */
export async function pendingOps() {
  const ops = await idbAll('outbox');
  return ops.filter((o) => !isDeadLettered(o));
}

export async function removeOp(clientOpId) { await idbDel('outbox', clientOpId); await refreshUnsynced(); }

/**
 * Record a failed replay attempt.
 *
 * The op is NOT deleted. Discarding it would throw away a real punch or a real
 * settle, so a give-up is a dead-letter: it stops being sent and stops being
 * trusted by the UI, but stays on the device and can still be recovered.
 */
export async function markOpFailed(clientOpId, { error, terminal = false } = {}) {
  const ops = await idbAll('outbox');
  const op = ops.find((o) => o.clientOpId === clientOpId);
  if (!op || isDeadLettered(op)) return null;
  const attempts = (Number(op.attempts) || 0) + 1;
  const next = {
    ...op,
    attempts,
    lastError: String(error ?? ''),
    firstFailedAt: op.firstFailedAt || new Date().toISOString(),
    lastFailedAt: new Date().toISOString(),
    deadLettered: terminal === true || attempts >= MAX_ATTEMPTS,
  };
  await idbSet('outbox', clientOpId, next);
  await refreshUnsynced();
  return next;
}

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

  // dine-in settle: lease a GST invoice number for the offline bill; keyed by tableId.
  if (match?.opType === 'bill_done') {
    const invoiceNumber = await nextInvoiceNumber();
    const op = {
      clientOpId, opType: 'bill_done', tableId: match.tableId, invoiceNumber,
      deviceId: getDeviceId(), leaseId: await leaseId(), clientTs: new Date().toISOString(), payload: body,
    };
    await idbSet('outbox', clientOpId, op);
    await refreshUnsynced();
    const optimistic = { success: true, offlineQueued: true, session: { payment: { status: 'paid' } } };
    config._queuedOpId = clientOpId;
    config._optimistic = optimistic;
    return optimistic;
  }

  // transfer a spot's session to another table (no number lease).
  if (match?.opType === 'transfer_session') {
    const op = {
      clientOpId, opType: 'transfer_session', tableId: match.tableId, targetTableId: body?.targetTableId,
      deviceId: getDeviceId(), leaseId: await leaseId(), clientTs: new Date().toISOString(), payload: body,
    };
    await idbSet('outbox', clientOpId, op);
    await refreshUnsynced();
    const optimistic = { ok: true, offlineQueued: true };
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
