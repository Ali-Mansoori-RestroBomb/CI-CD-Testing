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

// Floor bubble — the top-3 role-gated real-time signals for the current staff.
export const fetchFloorSignals = (restaurantId) =>
  axios.get(`/restaurants/${restaurantId}/floor/signals`).then((r) => r.data);

// ROI receipt — Sling's accepted upsells + revenue over a window (default 7 days).
export const fetchUpsellRoi = (restaurantId, days = 7) =>
  axios.get(`/restaurants/${restaurantId}/floor/upsell-roi`, { params: { days } }).then((r) => r.data);

// Context-aware cart upsell — re-ranks the buying-pattern candidates (candidateIds, in
// priority order) by time / weather / margin. Buying pattern stays primary.
export const fetchCartUpsell = (restaurantId, cartItemIds, candidateIds = null, hour = null) =>
  axios.post(`/restaurants/${restaurantId}/floor/cart-upsell`, { cartItemIds, candidateIds, hour }).then((r) => r.data);

// Sling speaks — TTS a short Hinglish line; returns { audioBase64 } (WAV).
export const speakLine = (restaurantId, text) =>
  axios.post(`/restaurants/${restaurantId}/floor/voice/speak`, { text }).then((r) => r.data);
