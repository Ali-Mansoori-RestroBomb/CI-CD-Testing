import { opToOrder } from './ops.js';

const asId = (v) => (v == null ? '' : String(v));

/**
 * Build the `GET /restaurants/:rid/orders` response for the Orders page.
 *
 * Shape is `{ orders, total }`, matching order.controller.js's list handler exactly —
 * not a bare array. OrdersPage tolerates either, but the branch has been bitten twice
 * by leaning on a consumer's tolerance instead of matching the cloud, so this matches.
 *
 * Two things the Orders page unlocks during an outage, and why it is worth serving:
 * staff can see what has been punched (the spot map only shows OPEN tables, so a
 * settled counter sale is otherwise invisible), and `KotReprintMenu` lives here — it
 * is the only manual way to re-print a kitchen ticket when an auto-print fails, which
 * on a hub is the difference between one lost ticket and a lost order.
 *
 * The hub computes nothing. Pre-outage orders come from the snapshot exactly as the
 * cloud sent them; this outage's punches are the op-log's own entries through the same
 * `opToOrder` every other hub surface uses, so a row here and a card on the KDS are
 * built from one function rather than two that can drift.
 *
 * Filters are deliberately NOT implemented. The cloud supports status, payment,
 * source, search, date ranges and session grouping against indexed Mongo queries; a
 * partial re-implementation on a counter PC would answer some filters and silently
 * ignore others, which is worse than plainly answering them all the same way. During
 * an outage the list is one shift long, and the page's own client-side rendering
 * handles it. `total` is the number returned, so the pager agrees with the rows.
 *
 * @param {object} snap  the stored snapshot
 * @param {Array}  entries the op-log's entries
 */
export function buildOrderList(snap, entries) {
  const menuItems = Array.isArray(snap?.menuItems) ? snap.menuItems : [];
  const snapshotOrders = Array.isArray(snap?.openOrders) ? snap.openOrders : [];
  const all = Array.isArray(entries) ? entries : [];

  // Ops that retire a punch, read first so the result never depends on log order —
  // the same two-pass rule tableState.js's overlayFromOps uses, and for the same
  // reason: a settle re-read before its create must not resurrect a closed order.
  const settledOps = new Set();
  const cancelledOps = new Set();
  for (const e of all) {
    if (e?.drainedAt) continue;
    if (!e?.targetOrderId) continue;
    const target = String(e.targetOrderId).replace(/^hub-/, '');
    if (e.opType === 'settle') settledOps.add(target);
    else if (e.opType === 'cancel') cancelledOps.add(target);
  }

  const fromOps = [];
  for (const e of all) {
    if (e?.drainedAt || e.opType !== 'create_order') continue;
    const order = opToOrder(e, menuItems);
    // A cancelled punch keeps its row rather than vanishing: the counter needs to see
    // that it happened, and the cloud shows cancelled orders too.
    if (cancelledOps.has(e.clientOpId)) order.status = 'cancelled';
    else if (settledOps.has(e.clientOpId)) order.status = 'served';
    fromOps.push(order);
  }

  // Snapshot rows first by identity, then everything sorted newest-first — the Orders
  // page's own default, so the freshest punch is the one a staffer is looking for.
  const seen = new Set(fromOps.map((o) => asId(o._id)));
  const orders = [
    ...fromOps,
    ...snapshotOrders.filter((o) => !seen.has(asId(o._id))),
  ].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

  return { orders, total: orders.length };
}
