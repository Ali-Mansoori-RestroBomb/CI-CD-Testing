import { addOrder } from '../selfOrderWallet.js';

/**
 * Map a placed counter order (server shape) into a self-order wallet entry and
 * store it, so the customer can re-open "My orders" and show their token at the
 * counter. No-op without a restaurantId or an order id.
 */
export function recordSelfOrder(restaurantId, order) {
  if (!restaurantId || !order?._id) return;
  addOrder(restaurantId, {
    orderId: order._id,
    orderNumber: order.orderNumber,
    tokenNumber: order.tokenNumber,
    items: (order.items || []).map((i) => ({ name: i.name, qty: i.quantity })),
    total: order.total,
    paymentStatus: order.payment?.status === 'paid' ? 'paid' : 'unpaid',
    orderStatus: order.status || 'received',
    placedAt: Date.now(),
  });
}
