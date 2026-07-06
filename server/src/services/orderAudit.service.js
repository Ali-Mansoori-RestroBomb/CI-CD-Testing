import OrderAudit from '../models/OrderAudit.js';

/** Return only the fields that changed, as [{field, from, to}]. */
export function diffFields(before = {}, after = {}, fields = []) {
  const out = [];
  for (const f of fields) {
    const a = before?.[f];
    const b = after?.[f];
    if (JSON.stringify(a) !== JSON.stringify(b)) out.push({ field: f, from: a ?? null, to: b ?? null });
  }
  return out;
}

/** Best-effort audit write — must never throw or block the underlying mutation. */
export async function recordOrderAudit({ req, order, action, changes = [], note = '' }) {
  try {
    if (!order?._id) return;
    const u = req?.user || {};
    await OrderAudit.create({
      restaurantId: order.restaurantId,
      orderId: order._id,
      orderNumber: order.orderNumber || '',
      action,
      performedBy: { id: u.id || null, name: u.email || 'Staff', role: u.role || '' },
      changes,
      note,
    });
  } catch (err) {
    console.warn('[orderAudit] write failed (non-fatal):', err?.message);
  }
}
