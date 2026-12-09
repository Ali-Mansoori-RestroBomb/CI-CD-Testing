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
// Owner-only. A penalty paid outside payroll (cash handed over); the server CAS refuses a voided or already-settled one.
export const markPenaltySettled = (rid, id) => axiosInstance.post(`${base(rid)}/adjustments/${id}/mark-settled`).then((r) => r.data);

// Staff-app leave / advance requests, decided from the dashboard (owner or manager).
// `status` is pending (default) | approved | rejected | cancelled | all.
export const listLeaveRequests = (rid, status) => axiosInstance.get(`${base(rid)}/leave-requests`, { params: status ? { status } : {} }).then((r) => r.data);
export const approveLeaveRequest = (rid, id, leavePaid) => axiosInstance.post(`${base(rid)}/leave-requests/${id}/approve`, { leavePaid }).then((r) => r.data);
export const rejectLeaveRequest = (rid, id, note) => axiosInstance.post(`${base(rid)}/leave-requests/${id}/reject`, { note }).then((r) => r.data);
export const listAdvanceRequests = (rid, status) => axiosInstance.get(`${base(rid)}/advance-requests`, { params: status ? { status } : {} }).then((r) => r.data);
export const approveAdvanceRequest = (rid, id, paymentMode) => axiosInstance.post(`${base(rid)}/advance-requests/${id}/approve`, paymentMode ? { paymentMode } : {}).then((r) => r.data);
export const rejectAdvanceRequest = (rid, id, note) => axiosInstance.post(`${base(rid)}/advance-requests/${id}/reject`, { note }).then((r) => r.data);

// HR self-marking kiosks (project B). Owner-only to mint/revoke on the server
// (hr.routes.js); GET is owner-or-manager.
export const startKioskPair = (rid, deviceLabel) =>
  axiosInstance.post(`${base(rid)}/kiosks/pair/start`, { deviceLabel }).then((r) => r.data);
export const listKiosks = (rid) => axiosInstance.get(`${base(rid)}/kiosks`).then((r) => r.data);
/** `deviceId` travels as a QUERY PARAMETER, not as a path segment.
 *
 * It is whatever the tablet called itself at pairing, and `.`/`..` cannot be
 * delivered in a path at all. A browser — and any conforming URL parser —
 * removes dot segments before the request leaves, so `DELETE .../hr/kiosks/..`
 * arrives as `DELETE .../hr/`: a different route, 404. `revokeKiosk`'s `$pull`
 * matches on `deviceId` and nothing else, so no other request could remove
 * that row either, and revocation is the only control we have over a stolen
 * tablet.
 *
 * ESCAPING DOES NOT FIX THIS, by either route that looks like it should.
 * `encodeURIComponent` leaves `.` alone (it is unreserved), and an explicit
 * `%2E` is no better: the WHATWG URL Standard defines a double-dot path
 * segment as `..` OR an ASCII case-insensitive match for `.%2e`, `%2e.` or
 * `%2e%2e`, so it is normalised away identically —
 * `new URL('/a/b/%2E%2E', 'https://x').pathname === '/a/'`. This file used to
 * claim otherwise; it was wrong.
 *
 * A query parameter is not a path segment and is not normalised, so it
 * carries any id at all. The server accepts both shapes (hr.routes.js mounts
 * `DELETE .../kiosks` beside `DELETE .../kiosks/:deviceId`), and
 * `__tests__/hrRevokeKiosk.test.js` asserts through a real URL parse rather
 * than against the string handed to axios — which is upstream of the parser
 * that defeats it. */
export const revokeKiosk = (rid, deviceId) =>
  axiosInstance.delete(`${base(rid)}/kiosks`, { params: { deviceId } }).then((r) => r.data);

// The owner's review screen for what the kiosk recorded. `params` is either
// `{ date }` or `{ staffId, from, to }` — see attendanceMarks.controller.js.
export const listMarks = (rid, params) => axiosInstance.get(`${base(rid)}/marks`, { params }).then((r) => r.data);
