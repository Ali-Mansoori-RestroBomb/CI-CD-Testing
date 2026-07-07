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
  return `#${order?.checkNumber || order?.orderNumber || ''}`;
}

/** Permanent ORD-XXXX reference (for the small secondary line, links, keys). */
export function orderRefNo(order) {
  return order?.orderNumber || '';
}
