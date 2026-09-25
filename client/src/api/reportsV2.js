import axios from './axiosInstance.js';

/**
 * Inventory v2 report reads. Mirrors stockV2.js / recipesV2.js — the `/v2`
 * segment keeps these calls off the legacy report endpoints a flag-off
 * outlet still serves.
 */
const base = (rid) => `/restaurants/${rid}/inventory/v2/reports`;

export const stockReport = (rid, from, to) => axios.get(`${base(rid)}/stock`, { params: { from, to } });
export const varianceReport = (rid, from, to) => axios.get(`${base(rid)}/variance`, { params: { from, to } });
export const wasteReport = (rid, from, to) => axios.get(`${base(rid)}/waste`, { params: { from, to } });
