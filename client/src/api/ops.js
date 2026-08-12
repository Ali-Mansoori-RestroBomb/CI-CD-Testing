import axiosInstance from './axiosInstance.js';

export const getOpsToday = (rid, date) =>
  axiosInstance.get(`/restaurants/${rid}/ops/today`, { params: date ? { date } : {} }).then((r) => r.data);
export const tickOpsEntry = (rid, runId, taskId, body = {}) =>
  axiosInstance.post(`/restaurants/${rid}/ops/runs/${runId}/entries/${taskId}`, body).then((r) => r.data);
export const uploadOpsPhoto = (rid, file) => {
  const fd = new FormData();
  fd.append('file', file);
  return axiosInstance.post(`/restaurants/${rid}/ops/photo`, fd).then((r) => r.data);
};

export const listOpsProcesses = (rid) =>
  axiosInstance.get(`/restaurants/${rid}/ops/processes`).then((r) => r.data);
export const createOpsProcess = (rid, body) =>
  axiosInstance.post(`/restaurants/${rid}/ops/processes`, body).then((r) => r.data);
export const updateOpsProcess = (rid, pid, body) =>
  axiosInstance.patch(`/restaurants/${rid}/ops/processes/${pid}`, body).then((r) => r.data);
export const deleteOpsProcess = (rid, pid) =>
  axiosInstance.delete(`/restaurants/${rid}/ops/processes/${pid}`).then((r) => r.data);
