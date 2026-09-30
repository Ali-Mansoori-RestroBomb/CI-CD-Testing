import axios from './axiosInstance.js';

// Superadmin: photo → menu extraction. Server: routes/menuExtraction.routes.js.
const base = (rid) => `/superadmin/restaurants/${rid}/menu-extractions`;

export const listMenuExtractions = (rid) => axios.get(base(rid)).then((r) => r.data);

/**
 * Explicit multipart Content-Type: axiosInstance carries a default
 * `Content-Type: application/json`, under which axios re-serialises a FormData
 * body to JSON and the files never leave the browser (same as api/hub.js).
 */
export const uploadMenuFiles = (rid, files) => {
  const form = new FormData();
  files.forEach((f) => form.append('files', f));
  return axios
    .post(base(rid), form, { headers: { 'Content-Type': 'multipart/form-data' } })
    .then((r) => r.data);
};
export const getMenuExtraction = (rid, jobId) => axios.get(`${base(rid)}/${jobId}`).then((r) => r.data);
export const retryMenuFile = (rid, jobId, index) => axios.post(`${base(rid)}/${jobId}/files/${index}/retry`).then((r) => r.data);
export const saveMenuDraft = (rid, jobId, rows) => axios.patch(`${base(rid)}/${jobId}/draft`, { rows }).then((r) => r.data);
export const commitMenuExtraction = (rid, jobId, rows) => axios.post(`${base(rid)}/${jobId}/commit`, { rows }).then((r) => r.data);
export const undoMenuExtraction = (rid, jobId) => axios.post(`${base(rid)}/${jobId}/undo`).then((r) => r.data);
