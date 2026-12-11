import axios from './axiosInstance.js';

/** List a restaurant's staff (owner/manager only; cashiers get 403 → callers fall back). */
export function listStaff(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/staff`);
}

/** List active staff names+roles for the Fast POS "Bogus punch" picker (owner/manager/supervisor/cashier). */
export function listStaffNames(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/staff/names`);
}

/**
 * Sibling branches a member can be moved to. Empty for a restaurant that is not
 * part of a chain — which is how the Team page knows to hide Transfer entirely.
 */
export function listTransferTargets(restaurantId) {
  return axios.get(`/restaurants/${restaurantId}/staff/transfer-targets`);
}

/** Move a member to another branch of the same chain. Owner only. */
export function transferStaff(restaurantId, staffId, toRestaurantId) {
  return axios.post(`/restaurants/${restaurantId}/staff/${staffId}/transfer`, { toRestaurantId });
}
