import axios from './axiosInstance.js';

// Two dashboard cards (NetTodayCard, TodayReportCard) each asked for today's
// summary on load — ~850 ms aggregations measured on prod. Identical requests
// within 10 s now share one response; the cards' 30 s polls still get fresh data.
const TTL_MS = 10_000;
const recent = new Map(); // key -> { at, promise }

export function _clearTodaySummaryCache() { recent.clear(); }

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
  const key = `${restaurantId}|${JSON.stringify(params)}`;
  const hit = recent.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.promise;
  const promise = axios
    .get(`/restaurants/${restaurantId}/orders/today-summary`, { params })
    .catch((err) => { recent.delete(key); throw err; });
  recent.set(key, { at: Date.now(), promise });
  return promise;
}
