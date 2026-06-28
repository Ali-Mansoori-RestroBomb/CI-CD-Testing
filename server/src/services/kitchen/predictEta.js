export const DEFAULT_ITEM_PREP_SEC = 600;       // 10 min, matches MenuItem.prepTime default
export const DEFAULT_QUEUE_SEC_PER_ORDER = 120; // per active order ahead in the queue

/** Slowest station governs (stations cook in parallel); sum within a station. */
export function baseCookSec(items, prepSecFor) {
  const byStation = new Map();
  for (const it of (items || [])) {
    if (it.menuItemId == null || !(it.quantity > 0)) continue;
    const station = it.stationName || '_default';
    const sec = Number(prepSecFor(String(it.menuItemId))) * it.quantity;
    byStation.set(station, (byStation.get(station) || 0) + sec);
  }
  if (byStation.size === 0) return DEFAULT_ITEM_PREP_SEC;
  return Math.max(...byStation.values());
}

/** Predicted ready timestamp (ms epoch). queueAhead = active orders before this one. */
export function predictReadyAt({
  order,
  prepSecFor,
  queueAhead = 0,
  queueSecPerOrder = DEFAULT_QUEUE_SEC_PER_ORDER,
  now = Date.now(),
}) {
  const base = baseCookSec(order.items, prepSecFor);
  const queue = Math.max(0, queueAhead) * queueSecPerOrder;
  const startMs = order.preparingAt
    ? new Date(order.preparingAt).getTime()
    : order.createdAt
      ? new Date(order.createdAt).getTime()
      : now;
  return startMs + (base + queue) * 1000;
}
