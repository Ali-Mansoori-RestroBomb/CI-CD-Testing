import api from './axiosInstance.js';

const base = '/superadmin/cms/pages';

export const listPages = () => api.get(base).then((r) => r.data);
export const getPage = (id) => api.get(`${base}/${id}`).then((r) => r.data);
export const saveDraft = (id, data) => api.patch(`${base}/${id}/draft`, data).then((r) => r.data);
/** `draftRevision` pins the action to the draft the caller saw; approve and reject require it. */
export const transitionPage = (id, action, draftRevision) =>
  api.post(`${base}/${id}/transition`, { action, draftRevision }).then((r) => r.data);
export const listRevisions = (id) => api.get(`${base}/${id}/revisions`).then((r) => r.data);
export const restoreRevision = (id, revisionId) =>
  api.post(`${base}/${id}/revisions/${revisionId}/restore`).then((r) => r.data);
/** Queue a fresh preview build of this page's draft. */
export const requestPreview = (id) => api.post(`${base}/${id}/preview`).then((r) => r.data);
