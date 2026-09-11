import api from './axiosInstance.js';

const base = '/superadmin/cms/pages';

export const listPages = () => api.get(base).then((r) => r.data);
export const getPage = (id) => api.get(`${base}/${id}`).then((r) => r.data);
export const saveDraft = (id, data) => api.patch(`${base}/${id}/draft`, data).then((r) => r.data);
export const transitionPage = (id, action) => api.post(`${base}/${id}/transition`, { action }).then((r) => r.data);
export const listRevisions = (id) => api.get(`${base}/${id}/revisions`).then((r) => r.data);
export const restoreRevision = (id, revisionId) =>
  api.post(`${base}/${id}/revisions/${revisionId}/restore`).then((r) => r.data);
