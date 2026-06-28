export const DEFAULT_ITEM_PREP_SEC = 600;       // 10 min, matches MenuItem.prepTime default
export const DEFAULT_QUEUE_SEC_PER_ORDER = 120; // per active order ahead in the queue
export const DEFAULT_PREP_CONCURRENCY = 2;      // dishes a station works on at once (cafe-friendly parallelism)

/**
 * Base cook seconds for an order. Stations cook in parallel (slowest station governs),
 * and WITHIN a station, items overlap by `concurrency`: a station's time is
 * `max(slowest single item, sum ÷ concurrency)` — an order can never finish before its
 * slowest dish, but parallel cooks absorb the rest instead of summing everything serially.
 */
export function baseCookSec(items, prepSecFor, concurrency = DEFAULT_PREP_CONCURRENCY) {
  const byStation = new Map(); // station -> { sum, max }
  for (const it of (items || [])) {
    if (it.menuItemId == null || !(it.quantity > 0)) continue;
    const station = it.stationName || '_default';
    const sec = Number(prepSecFor(String(it.menuItemId))) * it.quantity;
    const cur = byStation.get(station) || { sum: 0, max: 0 };
    cur.sum += sec;
    cur.max = Math.max(cur.max, sec);
    byStation.set(station, cur);
  }
  if (byStation.size === 0) return DEFAULT_ITEM_PREP_SEC;
  const c = Math.max(1, concurrency);
  let base = 0;
  for (const { sum, max } of byStation.values()) {
    base = Math.max(base, Math.max(max, sum / c));
  }
  return base;
}

/** Predicted ready timestamp (ms epoch). queueAhead = active orders before this one. */
export function predictReadyAt({
  order,
  prepSecFor,
  queueAhead = 0,
  queueSecPerOrder = DEFAULT_QUEUE_SEC_PER_ORDER,
  concurrency = DEFAULT_PREP_CONCURRENCY,
  now = Date.now(),
}) {
  const base = baseCookSec(order.items, prepSecFor, concurrency);
  const queue = Math.max(0, queueAhead) * queueSecPerOrder;
  const startMs = order.preparingAt
    ? new Date(order.preparingAt).getTime()
    : order.createdAt
      ? new Date(order.createdAt).getTime()
      : now;
  return startMs + (base + queue) * 1000;
}
