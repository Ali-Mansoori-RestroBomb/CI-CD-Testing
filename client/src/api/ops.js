import axiosInstance from './axiosInstance.js';

export const getOpsToday = (rid, date) =>
  axiosInstance.get(`/restaurants/${rid}/ops/today`, { params: date ? { date } : {} }).then((r) => r.data);
export const tickOpsEntry = (rid, runId, taskId, body = {}) =>
  axiosInstance.post(`/restaurants/${rid}/ops/runs/${runId}/entries/${taskId}`, body).then((r) => r.data);
export const uploadOpsPhoto = (rid, file) => {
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
