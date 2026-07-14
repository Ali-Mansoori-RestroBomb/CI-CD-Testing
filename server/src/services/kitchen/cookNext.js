/**
 * Deterministic "cook next" sequencing — pure, no I/O.
 * Batches identical menu items across active (received/preparing) orders, and flags the
 * single most-urgent order to start next (least predicted remaining, tie → oldest).
 */

const ACTIVE = new Set(['received', 'preparing']);

export function computeCookNext(orders, { predictedReadyById = {}, now = Date.now() } = {}) {
  const active = (orders || []).filter((o) => ACTIVE.has(o.status));

  // Group identical items across active orders.
  const groups = new Map(); // menuItemId -> { name, totalQty, orderIds:Set }
  for (const o of active) {
    for (const it of (o.items || [])) {
      if (it.menuItemId == null || !(it.quantity > 0)) continue;
      const key = String(it.menuItemId);
      const g = groups.get(key) || { name: it.name, totalQty: 0, orderIds: new Set() };
      g.totalQty += it.quantity;
      g.orderIds.add(String(o._id));
      groups.set(key, g);
    }
  }

  const batches = [];
  for (const [menuItemId, g] of groups) {
    if (g.orderIds.size >= 2) {
      batches.push({ menuItemId, name: g.name, totalQty: g.totalQty, orderIds: [...g.orderIds] });
    }
  }

  // Largest batch an order participates in becomes its batchLabel.
  const batchLabelByOrder = new Map();
  for (const b of [...batches].sort((a, z) => z.totalQty - a.totalQty)) {
    for (const oid of b.orderIds) {
      if (!batchLabelByOrder.has(oid)) batchLabelByOrder.set(oid, `${b.totalQty}× ${b.name}`);
    }
  }

  // Full make-order: most urgent first (least predicted remaining, tie → oldest).
  const remainingOf = (o) => {
    const p = predictedReadyById[String(o._id)];
    return p && p.readyAtMs != null ? (p.readyAtMs - now) / 60000 : Infinity;
  };
  const ranked = [...active].sort((a, b) => {
    const ra = remainingOf(a);
    const rb = remainingOf(b);
    if (ra !== rb) return ra - rb;
    return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  });
  const sequence = ranked.map((o) => String(o._id));
  const nextOrderId = sequence[0] || null;

  const byOrderId = {};
  ranked.forEach((o, i) => {
    const id = String(o._id);
    byOrderId[id] = { isNext: i === 0, rank: i + 1, batchLabel: batchLabelByOrder.get(id) || null };
  });

  return { byOrderId, batches, nextOrderId, sequence };
}
