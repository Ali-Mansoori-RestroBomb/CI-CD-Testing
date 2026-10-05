import axiosInstance from './axiosInstance.js';
import { compressImage } from '../utils/compressImage.js';

export const getOpsToday = (rid, date) =>
  axiosInstance.get(`/restaurants/${rid}/ops/today`, { params: date ? { date } : {} }).then((r) => r.data);
export const tickOpsEntry = (rid, runId, taskId, body = {}) =>
  axiosInstance.post(`/restaurants/${rid}/ops/runs/${runId}/entries/${taskId}`, body).then((r) => r.data);
/** Put a done checklist entry back to pending (9T-23). Server decides who may. */
export const undoOpsEntry = (rid, runId, taskId) =>
  axiosInstance.post(`/restaurants/${rid}/ops/runs/${runId}/entries/${taskId}/undo`).then((r) => r.data);
export const uploadOpsPhoto = async (rid, original) => {
  // Shrunk first: phone photos are 2-5 MB and prod's nginx refuses bodies over
  // ~1 MB, which surfaced as "Could not complete this task." on Mark done.
  const file = await compressImage(original);
  const fd = new FormData();
  fd.append('file', file);
  // Explicit header, not left to axios to infer (task-7 review, Critical 1):
  // axiosInstance.js's instance carries a default `Content-Type:
  // application/json` header, and axios's own transformRequest silently
  // re-serialises a FormData body to a JSON string of its (empty) own
  // enumerable properties when the resolved content type is JSON — the file
  // never leaves the browser. Same pattern as expenses.js's uploadReceipt and
  // connect.js's uploadImport, the two other FormData uploads in this client.
  return axiosInstance
    .post(`/restaurants/${rid}/ops/photo`, fd, { headers: { 'Content-Type': 'multipart/form-data' } })
    .then((r) => r.data);
};

export const listOpsProcesses = (rid) =>
  axiosInstance.get(`/restaurants/${rid}/ops/processes`).then((r) => r.data);
export const createOpsProcess = (rid, body) =>
  axiosInstance.post(`/restaurants/${rid}/ops/processes`, body).then((r) => r.data);
export const updateOpsProcess = (rid, pid, body) =>
  axiosInstance.patch(`/restaurants/${rid}/ops/processes/${pid}`, body).then((r) => r.data);
export const deleteOpsProcess = (rid, pid) =>
  axiosInstance.delete(`/restaurants/${rid}/ops/processes/${pid}`).then((r) => r.data);

// ── Assigned tasks ─────────────────────────────────────────────────────────
// A job, as opposed to a checklist tick: assigned to a person or a role,
// submitted with proof, reviewed, and flagged back if it is wrong.

export const listOpsTasks = (rid, date) =>
  axiosInstance.get(`/restaurants/${rid}/ops/tasks`, { params: date ? { date } : {} }).then((r) => r.data);
export const createOpsTask = (rid, body) =>
  axiosInstance.post(`/restaurants/${rid}/ops/tasks`, body).then((r) => r.data);
export const submitOpsTask = (rid, taskId, body) =>
  axiosInstance.post(`/restaurants/${rid}/ops/tasks/${taskId}/submit`, body).then((r) => r.data);
export const reviewOpsTask = (rid, taskId, body) =>
  axiosInstance.post(`/restaurants/${rid}/ops/tasks/${taskId}/review`, body).then((r) => r.data);

export const listOpsTaskTemplates = (rid) =>
  axiosInstance.get(`/restaurants/${rid}/ops/task-templates`).then((r) => r.data);
export const saveOpsTaskTemplate = (rid, body, tplId) =>
  (tplId
    ? axiosInstance.patch(`/restaurants/${rid}/ops/task-templates/${tplId}`, body)
    : axiosInstance.post(`/restaurants/${rid}/ops/task-templates`, body)
  ).then((r) => r.data);
export const deleteOpsTaskTemplate = (rid, tplId) =>
  axiosInstance.delete(`/restaurants/${rid}/ops/task-templates/${tplId}`).then((r) => r.data);

/** Compliance over a date range. Defaults to the last 30 days server-side. */
export const getOpsReport = (rid, from, to) =>
  axiosInstance.get(`/restaurants/${rid}/ops/report`, {
    params: { ...(from ? { from } : {}), ...(to ? { to } : {}) },
  }).then((r) => r.data);

/** Recorded recognition. Silent — the employee is not notified. */
export const listOpsAwards = (rid, from, to) =>
  axiosInstance.get(`/restaurants/${rid}/ops/awards`, {
    params: { ...(from ? { from } : {}), ...(to ? { to } : {}) },
  }).then((r) => r.data);
export const createOpsAward = (rid, body) =>
  axiosInstance.post(`/restaurants/${rid}/ops/awards`, body).then((r) => r.data);

/** Change an unfinished task. Refused once it has been handed in. */
export const updateOpsTask = (rid, taskId, body) =>
  axiosInstance.patch(`/restaurants/${rid}/ops/tasks/${taskId}`, body).then((r) => r.data);
