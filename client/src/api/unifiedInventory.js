import axios from './axiosInstance.js';

export function getUnifiedInventory(restaurantId, date) {
  const params = {};
  if (date) params.date = date;
  return axios.get(`/restaurants/${restaurantId}/inventory/unified`, { params });
}

export function adjustIngredientStock(restaurantId, ingredientId, currentStock) {
  return axios.patch(
    `/restaurants/${restaurantId}/inventory/ingredients/${ingredientId}`,
    { currentStock }
  );
}

export function acceptSuggestedPar(restaurantId, ingredientId) {
  return axios.post(
    `/restaurants/${restaurantId}/inventory/ingredients/${ingredientId}/accept-suggested-par`
  );
}

export function acceptAllSuggestedPars(restaurantId, onlyUnset = true) {
  return axios.post(
    `/restaurants/${restaurantId}/inventory/accept-all-suggested-pars`,
    { onlyUnset }
  );
}
