// client/src/api/finderInsights.js
// Thin getters for the Phase 1 finder moat endpoints (superadmin, cookie-auth).
import api from './axiosInstance.js';

const get = (section, days) =>
  api.get(`/superadmin/finder/${section}`, { params: { days } }).then((r) => r.data);

export const getOverview = (days = 30) => get('overview', days);
export const getDemandGap = (days = 30) => get('demand-gap', days);
export const getRestaurantDemand = (days = 30) => get('restaurant-demand', days);
export const getSearchIntel = (days = 30) => get('search-intel', days);
export const getConciergeGroup = (days = 30) => get('concierge-group', days);
export const getFunnel = (days = 30) => get('funnel', days);

// Push / marketing — subscriber count + the "send a push" broadcast command.
export const getPushStats = () =>
  api.get('/superadmin/finder/push/stats').then((r) => r.data);
export const sendPushBroadcast = (payload) =>
  api.post('/superadmin/finder/push/broadcast', payload).then((r) => r.data);
