import axios from './axiosInstance.js';

/** List a restaurant's staff (owner/manager only; cashiers get 403 → callers fall back). */
export function listStaff(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/staff`);
}
