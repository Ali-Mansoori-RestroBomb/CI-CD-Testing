import axiosInstance from './axiosInstance.js';

const base = (rid) => `/restaurants/${rid}/hr`;

export const getDay = (rid, date) => axiosInstance.get(`${base(rid)}/attendance/${date}`).then((r) => r.data);
export const patchDay = (rid, date, entries) => axiosInstance.patch(`${base(rid)}/attendance/${date}`, { entries }).then((r) => r.data);
export const reopenDay = (rid, date) => axiosInstance.post(`${base(rid)}/attendance/${date}/reopen`).then((r) => r.data);
export const getRange = (rid, from, to) => axiosInstance.get(`${base(rid)}/attendance`, { params: { from, to } }).then((r) => r.data);
export const listPeople = (rid) => axiosInstance.get(`${base(rid)}/people`).then((r) => r.data);
export const saveEmployment = (rid, staffId, body) => axiosInstance.put(`${base(rid)}/people/${staffId}`, body).then((r) => r.data);

export const listAdjustments = (rid) => axiosInstance.get(`${base(rid)}/adjustments`).then((r) => r.data);
export const recordAdjustment = (rid, body) => axiosInstance.post(`${base(rid)}/adjustments`, body).then((r) => r.data);
export const approveAdjustment = (rid, id) => axiosInstance.post(`${base(rid)}/adjustments/${id}/approve`).then((r) => r.data);
export const rejectAdjustment = (rid, id, note) => axiosInstance.post(`${base(rid)}/adjustments/${id}/reject`, { note }).then((r) => r.data);
export const voidAdjustment = (rid, id, reason) => axiosInstance.post(`${base(rid)}/adjustments/${id}/void`, { reason }).then((r) => r.data);
export const markIncentivePaid = (rid, id) => axiosInstance.post(`${base(rid)}/adjustments/${id}/mark-paid`).then((r) => r.data);
