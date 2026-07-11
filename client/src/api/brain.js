import axios from './axiosInstance.js';

export function getExpectedStock(restaurantId, ingredientIds) {
  const params = {};
  if (Array.isArray(ingredientIds) && ingredientIds.length) {
    params.ingredientIds = ingredientIds.join(',');
  }
  return axios.get(`/restaurants/${restaurantId}/brain/expected-stock`, { params });
}

export const fetchAdvisor = (restaurantId, { refresh } = {}) =>
  axios
    .get(`/restaurants/${restaurantId}/brain/advisor`, refresh ? { params: { refresh: 'true' } } : undefined)
    .then((r) => r.data);

export const confirmAdvisorAction = (restaurantId, action) =>
  axios.post(`/restaurants/${restaurantId}/brain/ask/confirm`, {
    actionId: `advisor_${action.tool}_${Date.now()}`, tool: action.tool, params: action.params, sessionId: 'advisor',
  }).then((r) => r.data);
