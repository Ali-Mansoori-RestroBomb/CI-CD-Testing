import axios from './axiosInstance.js';

/**
 * Fetch the dashboard operational report for a window.
 * One of: preset | (from & to) | date | none(=today).
 * @param {string} restaurantId
 * @param {{ date?: string, from?: string, to?: string, preset?: string, tz?: string }} [opts]
 */
export function getTodaySummary(restaurantId, { date, from, to, preset, tz } = {}) {
  const params = {};
  if (preset) params.preset = preset;
  if (from) params.from = from;
  if (to) params.to = to;
  if (date) params.date = date;
  if (tz) params.tz = tz;
  return axios.get(`/restaurants/${restaurantId}/orders/today-summary`, { params });
}
