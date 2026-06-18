import axios from './axiosInstance.js';

export async function markItemsServed(restaurantId, entries) {
  const { data } = await axios.post(`/restaurants/${restaurantId}/orders/mark-items-served`, { entries });
  return data;
}
