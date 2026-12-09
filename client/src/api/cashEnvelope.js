import axios from './axiosInstance.js';

//!

export function getEnvelope(restaurantId, params = {}) {
  return axios.get(`/restaurants/${restaurantId}/expenses/envelope`, { params });
}
export function startEnvelope(restaurantId, body) {
  return axios.put(`/restaurants/${restaurantId}/expenses/envelope/start`, body);
}
export function createEnvelopeDeposit(restaurantId, body) {
  return axios.post(`/restaurants/${restaurantId}/expenses/envelope/deposits`, body);
}
export function voidEnvelopeDeposit(restaurantId, id, reason) {
  return axios.post(`/restaurants/${restaurantId}/expenses/envelope/deposits/${id}/void`, { reason });
}
