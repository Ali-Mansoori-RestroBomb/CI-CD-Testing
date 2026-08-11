/**
 * The daily "Order #" shown to humans across the dashboard.
 *
 * Every order now carries a per-business-day `tokenNumber` (assigned in the
 * Order pre-save hook, resets each business day). That token is the headline
 * number staff/customers see. We fall back to the dine-in bill/check number and
 * finally the permanent `ORD-XXXX` id when no token exists (legacy rows).
 *
 * NEVER use the daily number as a lookup/dedup key — it repeats across days.
 * Use `orderRefNo` (the permanent ORD id) for links, focus params, and refs.
 */
export function orderDisplayNo(order) {
  const tok = order?.tokenNumber;
  if (tok != null && String(tok).trim() !== '') return `#${tok}`;
  // Punched offline and not yet replayed: it has no server number at all, so its device
  // reference ("A-3") is the only thing to show — and it is what the customer's slip says.
  const ref = order?.offlineRef || order?.offline?.ref;
  if (ref) return ref;
  return `#${order?.checkNumber || order?.orderNumber || ''}`;
}

/**
 * The device reference an order carried while it existed only on a disconnected device.
 * Worth showing next to the real number even after sync: the customer is holding a slip
 * that says this, and the kitchen ticket printed during the outage says it too.
 */
export function offlineRefNo(order) {
  return order?.offlineRef || order?.offline?.ref || '';
}

/** Permanent ORD-XXXX reference (for the small secondary line, links, keys). */
export function orderRefNo(order) {
  return order?.orderNumber || '';
}
