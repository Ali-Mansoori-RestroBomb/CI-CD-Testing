// client/src/api/finderInsights.js
// Thin getters for the Phase 1 finder moat endpoints (superadmin, cookie-auth).
import api from './axiosInstance.js';

const get = (section, params) =>
  api.get(`/superadmin/finder/${section}`, { params }).then((r) => r.data);

export const getOverview = (days = 30) => get('overview', { days });
export const getDemandGap = (days = 30) => get('demand-gap', { days });
export const getRestaurantDemand = (days = 30) => get('restaurant-demand', { days });
export const getSearchIntel = (days = 30) => get('search-intel', { days });
export const getConciergeGroup = (days = 30) => get('concierge-group', { days });
export const getFunnel = (days = 30) => get('funnel', { days });

// ── Demand-receipt dashboard (Phase 4) ──────────────────────────────────────
// week_start: optional ISO date string "YYYY-MM-DD" (Monday); omit → last complete week.
export const getReceiptFunnel = (params) => get('receipt-funnel', params);
// weeks: optional number 1–26 (default 8).
export const getAreaWeeklyTrend = (params) => get('area-trend', params);

// Push / marketing — subscriber count + the "send a push" broadcast command.
export const getPushStats = () =>
  api.get('/superadmin/finder/push/stats').then((r) => r.data);
export const sendPushBroadcast = (payload) =>
  api.post('/superadmin/finder/push/broadcast', payload).then((r) => r.data);
