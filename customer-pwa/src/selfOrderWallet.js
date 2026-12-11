// Client-side "wallet" of a self-order-QR customer's recent orders, kept per
// restaurant in localStorage so they can re-open and show their token/receipt at
// the counter. Sessionless (the counter flow creates no TableSession); a rolling
// 24h window may hold several orders (multi-session QR — customers "order more").
// Every function fails soft — a storage error must never block ordering.

const PREFIX = 'tableos_selforder_';
const TTL_MS = 24 * 60 * 60 * 1000;
const key = (rid) => `${PREFIX}${rid}`;

function read(rid) {
  try {
    const raw = localStorage.getItem(key(rid));
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function write(rid, list) {
  try {
    localStorage.setItem(key(rid), JSON.stringify(list));
  } catch {
    /* fail soft — storage full/unavailable */
  }
}

function fresh(list) {
  const cutoff = Date.now() - TTL_MS;
  return list.filter((e) => typeof e.placedAt === 'number' && e.placedAt >= cutoff);
}

/**
 * Prepend an order entry; de-dupe by orderId (an existing entry is replaced and
 * moved to the front). Entry shape:
 *   { orderId, orderNumber, tokenNumber, items:[{name,qty}], total,
 *     paymentStatus:'paid'|'unpaid', orderStatus, placedAt:number(ms) }
 */
export function addOrder(rid, entry) {
  if (!rid || !entry?.orderId) return;
  const list = fresh(read(rid)).filter((e) => e.orderId !== entry.orderId);
  write(rid, [entry, ...list]);
}

/** Non-expired entries, newest first. Persists the prune as a side effect. */
export function getOrders(rid) {
  const list = fresh(read(rid));
  write(rid, list);
  return list;
}

/** Drop entries older than the 24h window. */
export function pruneExpired(rid) {
  write(rid, fresh(read(rid)));
}

/** Patch the matching entry (e.g. { orderStatus, paymentStatus }). */
export function updateOrderStatus(rid, orderId, patch = {}) {
  const list = read(rid).map((e) => (e.orderId === orderId ? { ...e, ...patch } : e));
  write(rid, list);
}
