// print-agent-desktop/src/hub/ops.js

/**
 * Turn a stored op into the order shape a screen renders.
 *
 * The hub does NOT compute anything here — no prices, no totals, no tax. The client
 * that punched the order already did all of that and put the finished order in
 * `op.payload`; this only wraps it so the KDS sees the same shape it gets from the
 * cloud's `order:new`. Recomputing would mean a second implementation of the billing
 * rules, which is the one thing this design refuses to have.
 *
 * This is the ONE place that shape gets built on the hub side. `mergeOps` on the
 * client (Task 5) builds the same shape from the same op for catch-up, and the two
 * must never drift — that drift is the exact seam that produced three separate
 * defects in the previous plan. Kept pure and exported precisely so both sides can
 * be checked against each other: see hubOps.test.js's "exact key set" test.
 *
 * @param {object} entry a stored op-log record (see opLog.js) — a client op plus
 *   `seq`/`receivedAt` (and, once drained, `drainedAt`).
 * @returns {object} the order object a screen renders.
 */
export function opToOrder(entry) {
  const payload = entry.payload || {};
  return {
    ...payload,
    _id: `hub-${entry.clientOpId}`,
    status: payload.status || 'received',
    createdAt: entry.clientTs || entry.receivedAt,
    offline: { ref: entry.ref, clientOpId: entry.clientOpId, deviceId: entry.deviceId, seq: entry.seq },
    _hubPending: true,
  };
}

/** Ops the hub accepts. Deliberately the same vocabulary the cloud's replay understands. */
export const ACCEPTED_OP_TYPES = new Set([
  'create_order', 'settle', 'cancel', 'bill_done', 'transfer_session',
]);

export function validateOp(op) {
  if (!op || typeof op !== 'object') return 'op must be an object';
  if (!op.clientOpId || typeof op.clientOpId !== 'string') return 'clientOpId is required';
  if (!op.opType || !ACCEPTED_OP_TYPES.has(op.opType)) return 'unknown opType';
  if (!op.deviceId || typeof op.deviceId !== 'string') return 'deviceId is required';
  return null;
}

/**
 * Roles allowed to WRITE through the hub (`POST /hub/ops`, `POST /hub/print`) —
 * deliberately the exact set `requireOrdersTableMap` admits on the cloud
 * (server/src/middleware/auth.middleware.js), because a hub write is the same
 * operation that route gates: punching (or printing) an order. A role the cloud
 * would refuse for that must not be granted it here just because the hub let it
 * log in to read the shop.
 *
 * `cashier` is deliberately absent even though the snapshot's own POS_ROLES filter
 * (hubSnapshot.controller.js) lets a cashier authenticate and read the hub — reading
 * and writing are different gates on the cloud, and the hub must keep them different
 * too.
 */
export const WRITE_ROLES = new Set(['owner', 'manager', 'supervisor', 'captain']);
