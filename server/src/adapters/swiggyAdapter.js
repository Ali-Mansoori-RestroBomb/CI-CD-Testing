/**
 * Swiggy payload adapter. Pure functions only — no DB, no network.
 * Consumed by aggregatorSync.service.js.
 */

export function parseWebhook(raw) {
  if (!raw || !raw.order_id) {
    throw new Error('swiggyAdapter: missing order_id');
  }
  const customer = raw.customer || {};
  const items = (raw.items || []).map((it) => ({
    externalItemId: it.item_id,
    name: it.name,
    quantity: Number(it.quantity) || 1,
    priceEach: Number(it.unit_price) || 0,
    modifiers: Array.isArray(it.modifiers) ? it.modifiers : [],
  }));
  return {
    externalOrderId: String(raw.order_id),
    customerName: customer.name || '',
    customerPhone: customer.phone || '',
    deliveryAddress: customer.address || '',
    items,
    subtotal: Number(raw.subtotal) || 0,
    deliveryCharge: Number(raw.delivery_charge) || 0,
    total: Number(raw.total) || 0,
    placedAt: raw.placed_at ? new Date(raw.placed_at) : null,
  };
}

const STATUS_MAP = {
  received: { path: '/orders/accept_order', body: {} },
  ready: { path: '/mark_ready', body: {} },
  rejected: { path: '/reject', body: {} },
};

export function mapOutgoingStatus(ourStatus) {
  return STATUS_MAP[ourStatus] || null;
}

export default { parseWebhook, mapOutgoingStatus };
