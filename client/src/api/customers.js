import axios from './axiosInstance.js';

export function getCustomerLoyalty(restaurantId, customerId) {
  return axios.get(`/restaurants/${restaurantId}/customers/${customerId}/loyalty`);
}

export function adjustCustomerLoyalty(restaurantId, customerId, { points, note }) {
  return axios.post(`/restaurants/${restaurantId}/customers/${customerId}/loyalty/adjust`, { points, note });
}
