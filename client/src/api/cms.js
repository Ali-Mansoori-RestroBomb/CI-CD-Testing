import api from './axiosInstance.js';

const base = '/superadmin/cms';

export const listPosts = (params) => api.get(`${base}/posts`, { params }).then((r) => r.data);
export const getPost = (id) => api.get(`${base}/posts/${id}`).then((r) => r.data);
export const createPost = (data) => api.post(`${base}/posts`, data).then((r) => r.data);
export const updatePost = (id, data) => api.patch(`${base}/posts/${id}`, data).then((r) => r.data);
export const transitionPost = (id, to) => api.post(`${base}/posts/${id}/transition`, { to }).then((r) => r.data);
export const listRevisions = (id) => api.get(`${base}/posts/${id}/revisions`).then((r) => r.data);
export const restoreRevision = (id, revisionId) =>
  api.post(`${base}/posts/${id}/revisions/${revisionId}/restore`).then((r) => r.data);
export const aiDraft = (id, data) => api.post(`${base}/posts/${id}/ai-draft`, data).then((r) => r.data);
export const getLatestBuild = () => api.get(`${base}/build/latest`).then((r) => r.data);
export const listReleases = () => api.get(`${base}/releases`).then((r) => r.data);
export const rollbackTo = (name) => api.post(`${base}/releases/${name}/rollback`).then((r) => r.data);
