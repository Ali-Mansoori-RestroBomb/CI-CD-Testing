/**
 * The daily "Order #" shown to the customer. Every order now carries a
 * per-business-day `tokenNumber`; we prefer it, then the dine-in bill/check
 * number, then the permanent `ORD-XXXX` id (legacy rows).
 *
 * Never use the daily number as a lookup key (status polling stays on
 * orderNumber — it repeats across days).
 */
export function orderDisplayNo(order) {
  const tok = order?.tokenNumber;
  if (tok != null && String(tok).trim() !== '') return `#${tok}`;
  return `#${order?.checkNumber || order?.orderNumber || ''}`;
}
