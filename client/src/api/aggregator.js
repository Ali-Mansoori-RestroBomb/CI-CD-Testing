import axios from './axiosInstance.js';

const base = (rid) => `/restaurants/${rid}/aggregator`;
// 1
export const getStatus = (rid) => axios.get(`${base(rid)}/status`);
export const connect = (rid, body) => axios.post(`${base(rid)}/connect`, body);
export const testVendor = (rid, vendor) => axios.post(`${base(rid)}/test/${vendor}`);
export const getCatalog = (rid, vendor) => axios.get(`${base(rid)}/catalog/${vendor}`);
export const pauseVendor = (rid, vendor, minutes) => axios.post(`${base(rid)}/pause/${vendor}`, { minutes });
export const resumeVendor = (rid, vendor) => axios.post(`${base(rid)}/resume/${vendor}`);
export const syncHistory = (rid, hours = 24) => axios.post(`${base(rid)}/sync-history`, { hours });
export const listAlerts = (rid, status = 'open') => axios.get(`${base(rid)}/alerts`, { params: { status } });
export const dismissAlert = (rid, alertId) => axios.post(`${base(rid)}/alerts/${alertId}/dismiss`);
export const bulkExternalIds = (rid, updates) =>
  axios.patch(`/restaurants/${rid}/menu/bulk-external-ids`, { updates });
export const listAggregatorOrders = (rid, { limit = 50, sortOrder = 'desc' } = {}) =>
  axios.get(`/restaurants/${rid}/orders`, {
    params: { source: 'swiggy,zomato', limit, sortOrder },
  });
export const updateAggregatorSettings = (aggregator) =>
  axios.patch('/restaurants/me', { settings: { aggregator } });
