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

// HR self-marking kiosks (project B). Owner-only to mint/revoke on the server
// (hr.routes.js); GET is owner-or-manager.
export const startKioskPair = (rid, deviceLabel) =>
  axiosInstance.post(`${base(rid)}/kiosks/pair/start`, { deviceLabel }).then((r) => r.data);
export const listKiosks = (rid) => axiosInstance.get(`${base(rid)}/kiosks`).then((r) => r.data);
/** A path SEGMENT built from a value the tablet chose for itself.
 *
 * `encodeURIComponent` ALONE is not enough here, which is easy to miss: `.`
 * is an unreserved character and comes back unescaped, so
 * `encodeURIComponent('..') === '..'` and the dot segment survives. A browser
 * removes dot segments from the path before the request leaves, so
 * `DELETE .../hr/kiosks/..` arrives as `DELETE .../hr/` — 404 — and since
 * `revokeKiosk`'s `$pull` matches on `deviceId` and nothing else, that kiosk
 * could never be revoked again. Escaping the dots keeps the segment
 * syntactically non-dot; Express decodes `%2E` back to `.` in `req.params`.
 *
 * The primary fix is server-side: `claimKioskPairing` refuses to pair a `.`
 * or `..` id at all. This half exists for a row paired before that guard. */
const segment = (v) => encodeURIComponent(String(v)).replace(/\./g, '%2E');

export const revokeKiosk = (rid, deviceId) =>
  axiosInstance.delete(`${base(rid)}/kiosks/${segment(deviceId)}`).then((r) => r.data);

// The owner's review screen for what the kiosk recorded. `params` is either
// `{ date }` or `{ staffId, from, to }` — see attendanceMarks.controller.js.
export const listMarks = (rid, params) => axiosInstance.get(`${base(rid)}/marks`, { params }).then((r) => r.data);
