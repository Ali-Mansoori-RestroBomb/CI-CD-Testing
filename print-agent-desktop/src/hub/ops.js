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
 * deliberately the exact set `requirePosPunch` admits on the cloud
 * (server/src/middleware/auth.middleware.js:163), because a hub write IS that
 * operation: punching (or printing) an order.
 *
 * This mirrors `requirePosPunch`, NOT `requireOrdersTableMap` — do not "fix" it back.
 * `requireOrdersTableMap` looks like the obvious match (it is literally named for
 * orders/table-map) but it is the wrong gate: per its own comment in
 * auth.middleware.js, `requirePosPunch` exists SEPARATELY "rather than widening
 * requireOrdersTableMap, which also fronts waitlist, riders and offers across seven
 * route files — none of which a cashier needs." `requirePosPunch` is what actually
 * guards the punch routes (server/src/routes/order.routes.js,
 * menu.routes.js:38-39), and it admits `cashier` where `requireOrdersTableMap` does
 * not. A cashier is the primary person standing at a counter till — refusing them
 * here breaks this feature for exactly the staff it exists to serve.
 *
 * `kitchen` is deliberately absent: it is a real role, but `requirePosPunch`
 * excludes it too, and a kitchen screen does not punch orders.
 */
export const WRITE_ROLES = new Set(['owner', 'manager', 'supervisor', 'cashier', 'captain']);
