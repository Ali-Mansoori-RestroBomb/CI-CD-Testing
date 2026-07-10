import axios from './axiosInstance.js';

/** List a restaurant's staff (owner/manager only; cashiers get 403 → callers fall back). */
export function listStaff(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/staff`);
}

/** List active staff names+roles for the Fast POS "Bogus punch" picker (owner/manager/supervisor/cashier). */
export function listStaffNames(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/staff/names`);
}
