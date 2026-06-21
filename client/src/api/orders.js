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
