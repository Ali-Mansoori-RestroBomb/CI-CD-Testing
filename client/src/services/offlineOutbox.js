import { idbAll, idbSet, idbDel } from './offlineDb.js';
import { getDeviceId } from './offlineDevice.js';
import { nextOfflineRef } from './offlineDeviceLabel.js';
import { businessToday } from '../utils/businessDay.js';
import { readCache } from './offlineCache.js';
import { useConnectionStore } from '../store/connectionStore.js';
import { isHubOrigin } from './hubOrigin.js';
import { postOpToHub, HubRefused } from './hubOps.js';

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

/** The outlet's business day, from the cached /restaurants/me — for the per-day ref counter. */
async function currentBusinessDay() {
  try {
    const data = await readCache('/restaurants/me');
    return businessToday(data?.restaurant || data || null);
  } catch { return null; }
}

/**
 * Store one op + return the optimistic value the UI renders.
 *
 * On a hub origin the op is handed to the hub first — that's what makes the punch
 * visible to every other screen on the shop LAN instead of sitting invisibly in this
 * one device's IndexedDB. A successful hub post is NOT also written to IndexedDB: the
 * hub is now the durable copy, and double-recording it here would just be another
 * thing that could disagree with the hub's op-log. A hub post that FAILS (network
 * blip, hub down, hub 5xx) falls through to the local outbox — the same path this
 * device would take if it were never on a hub at all.
 *
 * A hub post that is REFUSED (`HubRefused` — 401/403: this session or this role may
 * not write here) is different and does NOT fall back to IndexedDB. Queuing it would
 * mean `syncNow()` later replays it against the CLOUD's replay route — a different
 * server from the one that just refused it — retried up to the attempt cap before
 * dead-lettering, with the staff member never told why. A refusal is re-thrown
 * instead, so it reaches the caller (and, through the normal axios error path, the
 * screen the staff member is looking at) immediately.
 *
 * Off a hub origin, `isHubOrigin()` is false and this is exactly the old idbSet +
 * refreshUnsynced pair.
 */
async function persistOp(op, optimistic) {
  if (isHubOrigin()) {
    let result;
    try {
      result = await postOpToHub(op);
    } catch (err) {
      if (err instanceof HubRefused) throw err;
      result = null; // an unexpected throw is treated no differently than "unreachable"
    }
    if (result) {
      // The hub, not this device, assigns the offline reference (spec §6): storage is
      // origin-scoped, so on the hub origin `nextOfflineRef()` reads an empty store and
      // `op.ref` is null. Stamping what the hub answered onto the optimistic order is
      // what puts "A-3" on the KOT and the bill this very device prints — every OTHER
      // screen already gets it from the op-log, but the punching device renders the
      // object returned here, not the op-log entry. Without this the till that took the
      // order was the one place that still printed no identifier at all.
      if (result.ref) optimistic.offlineRef = result.ref;
      return optimistic;
    }
  }
  await idbSet('outbox', op.clientOpId, op);
  await refreshUnsynced();
  return optimistic;
}

/**
 * Persist an offline write op + return an optimistic order the UI renders now.
 * Idempotent per-config.
 *
 * The device mints NO real numbers. It labels the order with its own reference ("A-3")
 * and the server assigns orderNumber/tokenNumber at replay from the live sequence. The
 * reference is what prints on the offline KOT, so it stays on the order for ever.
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
      deviceId: getDeviceId(), clientTs: new Date().toISOString(), payload: body,
    };
    const optimistic = { ok: true, _id: match.targetOrderId, opType: match.opType, offlineQueued: true };
    await persistOp(op, optimistic);
    config._queuedOpId = clientOpId;
    config._optimistic = optimistic;
    return optimistic;
  }

  // dine-in settle, keyed by tableId. No invoice number is minted here: nothing prints a
  // GST invoice during an outage (a "Settle & print" queues the op and prints on
  // reconnect), so the number is taken server-side at replay from the live series.
  if (match?.opType === 'bill_done') {
    const op = {
      clientOpId, opType: 'bill_done', tableId: match.tableId,
      deviceId: getDeviceId(), clientTs: new Date().toISOString(), payload: body,
    };
    const optimistic = { success: true, offlineQueued: true, session: { payment: { status: 'paid' } } };
    await persistOp(op, optimistic);
    config._queuedOpId = clientOpId;
    config._optimistic = optimistic;
    return optimistic;
  }

  // transfer a spot's session to another table (no number lease).
  if (match?.opType === 'transfer_session') {
    const op = {
      clientOpId, opType: 'transfer_session', tableId: match.tableId, targetTableId: body?.targetTableId,
      deviceId: getDeviceId(), clientTs: new Date().toISOString(), payload: body,
    };
    const optimistic = { ok: true, offlineQueued: true };
    await persistOp(op, optimistic);
    config._queuedOpId = clientOpId;
    config._optimistic = optimistic;
    return optimistic;
  }

  // The device's own label for this order — "A-3". Not a real order number: the server
  // assigns orderNumber and tokenNumber at replay. This is what prints on the offline KOT
  // and counter bill, so the counter and kitchen can match food to customer during the
  // outage, and it stays on the order afterwards so the paper slip remains findable.
  const ref = await nextOfflineRef(await currentBusinessDay());
  const op = {
    clientOpId,
    opType: match?.opType || 'create_order',
    ref,
    deviceId: getDeviceId(),
    clientTs: new Date().toISOString(),
    payload: body,
  };

  const subtotal = (body.items || []).reduce((s, i) => s + (Number(i.price) || 0) * (Number(i.quantity) || 1), 0);
  const optimistic = {
    _id: `tmp-${clientOpId}`,
    tempId: `tmp-${clientOpId}`,
    // No real number yet — the ref is what the slip says and what staff call out until
    // this syncs, at which point the server's orderNumber/tokenNumber take over and the
    // ref stays alongside them.
    orderNumber: null,
    tokenNumber: null,
    offlineRef: ref,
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
  await persistOp(op, optimistic);
  config._queuedOpId = clientOpId;
  config._optimistic = optimistic;

  // Phase 1's note here read: "no auto-print. Web Bluetooth requestDevice() would pop a
  // pairing dialog on every offline punch. Offline KOT/bill printing stays MANUAL ...
  // and, in Phase 2, silent via the counter relay." Phase 2 is the hub, and this is that
  // relay: `POST /hub/print` hands the bytes to the counter PC's own agent, which holds
  // the printers and needs no gesture from anybody.
  //
  // Off the hub the original reasoning is untouched — `printQueuedOrderKot` returns
  // immediately when `isHubOrigin()` is false, so device-only offline stays manual and
  // every Phase 1 store behaves exactly as it does today.
  //
  // Only `create_order`: a KOT is the ticket for a NEW order. A settle or a cancel has
  // nothing for the kitchen to cook.
  //
  // Fired as an EVENT, not a call: this module is imported by `axiosInstance`, which
  // `printDispatcher` imports in turn, so importing the printer here would close a module
  // cycle. Deliberately not awaited — the punch must return to the till at once, and a
  // slow or jammed printer must never hold up the screen.
  if (op.opType === 'create_order' && typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent('rb-offline-order-queued', {
        detail: { order: { ...optimistic, offlineRef: optimistic.offlineRef } },
      }));
    } catch { /* CustomEvent unavailable (jsdom edge) — printing is best-effort */ }
  }
  return optimistic;
}
