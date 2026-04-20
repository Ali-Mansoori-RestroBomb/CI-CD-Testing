import axios from './axiosInstance.js';

/**
 * Fetch today's operational report for the dashboard.
 * @param {string} restaurantId
 * @param {{ date?: string, tz?: string }} [opts]
 */
export function getTodaySummary(restaurantId, { date, tz } = {}) {
  const params = {};
  if (date) params.date = date;
  if (tz) params.tz = tz;
  return axios.get(`/restaurants/${restaurantId}/orders/today-summary`, { params });
}
