import OrderAudit from '../models/OrderAudit.js';
import { isMongoId } from '../utils/mongoId.js';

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
    // Not every principal is a user. A paired kitchen screen (deviceAuth
    // middleware) carries the id `kds:<deviceId>`, which is not castable to the
    // ObjectId `performedBy.id` is typed as — so the whole row used to fail
    // validation and vanish down the catch below, and the status change landed
    // with nobody's name on it. Keep the id null and carry the screen in the
    // string fields, which is what they are for. Unchanged for every human: a
    // real user id still lands in `id`, and `name` still prefers the email.
    const isUserId = isMongoId(u.id);
    await OrderAudit.create({
      restaurantId: order.restaurantId,
      orderId: order._id,
      orderNumber: order.orderNumber || '',
      action,
      performedBy: {
        id: isUserId ? u.id : null,
        name: u.email || (!isUserId && u.id ? String(u.id) : 'Staff'),
        role: u.role || '',
      },
      changes,
      note,
    });
  } catch (err) {
    console.warn('[orderAudit] write failed (non-fatal):', err?.message);
  }
}
