export function parseWebhook(raw) {
  if (!raw || !raw.orderId) {
    throw new Error('zomatoAdapter: missing orderId');
  }
  const c = raw.customerInfo || {};
  const totals = raw.orderTotal || {};
  const items = (raw.orderItems || []).map((it) => ({
    externalItemId: it.itemId,
    name: it.itemName,
    quantity: Number(it.quantity) || 1,
    priceEach: Number(it.itemPrice) || 0,
    modifiers: Array.isArray(it.modifiers) ? it.modifiers : [],
  }));
  return {
    externalOrderId: String(raw.orderId),
    customerName: c.customerName || '',
    customerPhone: c.customerPhone || '',
    deliveryAddress: c.deliveryAddress || '',
    items,
    subtotal: Number(totals.subTotal) || 0,
    deliveryCharge: Number(totals.deliveryFee) || 0,
    total: Number(totals.grandTotal) || 0,
    placedAt: raw.placedOn ? new Date(raw.placedOn) : null,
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
