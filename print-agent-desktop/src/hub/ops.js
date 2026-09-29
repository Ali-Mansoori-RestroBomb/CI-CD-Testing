// print-agent-desktop/src/hub/ops.js

/**
 * Resolve each punched line to a dish name, from a menu.
 *
 * The punch payload carries `menuItemId`/`quantity`/`price` and NO `name` — stated
 * outright at client/src/services/offlineOrders.js:23-28 ("the server stamps `name`
 * from the menu when it saves") and true at all three producers (QsrPosPage.jsx,
 * spotmap/ItemGridCart.jsx, TakeOrderPage). Offline there is no server to stamp it, so
 * whoever renders the order has to look it up.
 *
 * The precedence — `it.name || nameById[...] || 'Item'` — is copied exactly from the
 * two places in this repo that already do it (offlineOrders.js's `opItems` and
 * useSpotMapData.js:26), NOT re-invented: a name the payload does carry (an open item,
 * typed at the till, with no menuItemId at all) must win, and an id the menu no longer
 * knows must land on "Item" rather than a blank.
 *
 * Resolved HERE rather than by adding `name` to the punch payload: three producers
 * build that payload and the cloud re-stamps `name` from the real menu at replay
 * anyway, so widening it would touch more code and buy nothing.
 *
 * @param {Array} items the payload's item lines
 * @param {Array} menuItems the snapshot's menu
 */
function withNames(items, menuItems) {
  if (!Array.isArray(items)) return items;
  const nameById = new Map();
  for (const m of (menuItems || [])) {
    const id = m?._id ?? m?.id;
    if (id != null) nameById.set(String(id), m.name);
  }
  return items.map((it) => ({
    ...it,
    name: it?.name || nameById.get(String(it?.menuItemId)) || 'Item',
  }));
}

/**
 * Turn a stored op into the order shape a screen renders.
 *
 * The hub does NOT compute anything here — no prices, no totals, no tax. The client
 * that punched the order already did all of that and put the finished order in
 * `op.payload`; this only wraps it so the KDS sees the same shape it gets from the
 * cloud's `order:new`. Recomputing would mean a second implementation of the billing
 * rules, which is the one thing this design refuses to have.
 *
 * Resolving dish names is not a computation in that sense — it is a lookup of
 * something the cloud would have stamped at save time and cannot, because there is no
 * cloud. Without it the KDS rendered `×2 ` and the KOT printed `2 x `: a ticket the
 * kitchen cannot cook from (Critical #3 of the final review).
 *
 * This is the ONE place that shape gets built on the hub side. `mergeOps` on the
 * client (Task 5) builds the same shape from the same op for catch-up, and the two
 * must never drift — that drift is the exact seam that produced three separate
 * defects in the previous plan. Kept pure and exported precisely so both sides can
 * be checked against each other: see hubOps.test.js's "exact key set" test.
 *
 * @param {object} entry a stored op-log record (see opLog.js) — a client op plus
 *   `seq`/`receivedAt` (and, once drained, `drainedAt`).
 * @param {Array} [menuItems] the snapshot's menu, for resolving item names. Optional so
 *   a caller with no menu to hand still gets an order (items land on "Item") rather
 *   than a throw — this runs inside the process that does every store's printing.
 * @returns {object} the order object a screen renders.
 */
export function opToOrder(entry, menuItems) {
  const payload = entry.payload || {};
  return {
    ...payload,
    ...(Array.isArray(payload.items) ? { items: withNames(payload.items, menuItems) } : {}),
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
