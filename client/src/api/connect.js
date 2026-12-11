import axios from './axiosInstance.js';

export async function acceptConsent({ type, version }) {
  const { data } = await axios.post('/connect/consent', { type, version });
  return data;
}

export async function getDpaText(version = 'v0.1') {
  const { data } = await axios.get(`/connect/consent/dpa?version=${encodeURIComponent(version)}`, {
    responseType: 'text',
    transformResponse: [(d) => d],
  });
  return data;
}

export async function uploadImport(files) {
  const fd = new FormData();
  for (const f of files) fd.append('files', f);
  const { data } = await axios.post('/connect/imports', fd, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return data;
}

export async function getImport(importId) {
  const { data } = await axios.get(`/connect/imports/${importId}`);
  return data;
}

export async function submitMapping(importId, mapping) {
  const { data } = await axios.post(`/connect/imports/${importId}/mapping`, { mapping });
  return data;
}

export async function confirmImport(importId) {
  const { data } = await axios.post(`/connect/imports/${importId}/confirm`);
  return data;
}

export async function cancelImport(importId) {
  const { data } = await axios.delete(`/connect/imports/${importId}`);
  return data;
}

export async function getFirstPulse() {
  const { data } = await axios.get('/connect/first-pulse');
  return data;
}

/**
 * Subscribe to SSE progress for an import.
 * Returns an unsubscribe function. The browser's EventSource carries cookies
 * automatically; auth on the SSE endpoint MUST be cookie-based (rb_auth).
 */
export function subscribeProgress(importId, onEvent) {
  const baseURL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1';
  const es = new EventSource(`${baseURL}/connect/imports/${importId}/stream`, { withCredentials: true });
  es.addEventListener('progress', (e) => onEvent({ event: 'progress', data: JSON.parse(e.data) }));
  es.addEventListener('completed', (e) => onEvent({ event: 'completed', data: JSON.parse(e.data) }));
  es.addEventListener('failed', (e) => onEvent({ event: 'failed', data: JSON.parse(e.data) }));
  es.addEventListener('cancelled', (e) => onEvent({ event: 'cancelled', data: JSON.parse(e.data) }));
  return () => es.close();
}
