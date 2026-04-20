import axios from './axiosInstance.js';

export function getExpectedStock(restaurantId, ingredientIds) {
  const params = {};
  if (Array.isArray(ingredientIds) && ingredientIds.length) {
    params.ingredientIds = ingredientIds.join(',');
  }
  return axios.get(`/restaurants/${restaurantId}/brain/expected-stock`, { params });
}
