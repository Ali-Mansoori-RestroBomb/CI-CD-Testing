import axios from './axiosInstance.js';

export async function markItemsServed(restaurantId, entries) {
  const { data } = await axios.post(`/restaurants/${restaurantId}/orders/mark-items-served`, { entries });
  return data;
}

/**
 * Cancel an order.
 * For unsettled orders, only reason is required.
 * For settled orders, password is also required (server enforces this).
 */
export async function cancelOrder(restaurantId, orderId, { reason = '', password } = {}) {
  const body = { reason };
  if (password) body.password = password;
  const { data } = await axios.post(`/restaurants/${restaurantId}/orders/${orderId}/cancel`, body);
  return data;
}

/**
 * Approve a pending_approval order. Returns { order }.
 */
export async function approveOrder(restaurantId, orderId) {
  const { data } = await axios.patch(`/restaurants/${restaurantId}/orders/${orderId}/approve`, {});
  return data;
}

/**
 * Reject a pending_approval order.
 * @param {string} reason - required rejection reason (captainNote)
 * Returns { order }.
 */
export async function rejectOrder(restaurantId, orderId, reason) {
  const { data } = await axios.patch(`/restaurants/${restaurantId}/orders/${orderId}/reject`, { captainNote: reason });
  return data;
}

/**
 * Void a single line item from an order.
 * @param {string} restaurantId
 * @param {string} orderId
 * @param {string} itemId  - order.items[n]._id
 * @param {{ reason: string, reasonNote?: string, password?: string }} body
 *   reason: 'cancelled'|'wrong_qty'|'wrong_price'|'customer_complaint'|'other'
 *   password: required by server when order.payment.status === 'paid'
 */
export async function voidOrderItem(restaurantId, orderId, itemId, { reason, reasonNote, password } = {}) {
  const body = { reason };
  if (reasonNote) body.reasonNote = reasonNote;
  if (password) body.password = password;
  const { data } = await axios.post(
    `/restaurants/${restaurantId}/orders/${orderId}/items/${itemId}/cancel`,
    body
  );
  return data;
}
