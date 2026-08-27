import axiosInstance from './axiosInstance.js';

const base = (rid) => `/restaurants/${rid}/hr`;

export const getDay = (rid, date) => axiosInstance.get(`${base(rid)}/attendance/${date}`).then((r) => r.data);
export const patchDay = (rid, date, entries) => axiosInstance.patch(`${base(rid)}/attendance/${date}`, { entries }).then((r) => r.data);
export const reopenDay = (rid, date) => axiosInstance.post(`${base(rid)}/attendance/${date}/reopen`).then((r) => r.data);
export const getRange = (rid, from, to) => axiosInstance.get(`${base(rid)}/attendance`, { params: { from, to } }).then((r) => r.data);
export const listPeople = (rid) => axiosInstance.get(`${base(rid)}/people`).then((r) => r.data);
export const saveEmployment = (rid, staffId, body) => axiosInstance.put(`${base(rid)}/people/${staffId}`, body).then((r) => r.data);
