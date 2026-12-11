import axios from './axiosInstance.js';

export async function fetchHub() {
  const { data } = await axios.get('/restaurants/me/hub');
  return data;
}

export async function saveHub({ agentId, port }) {
  const { data } = await axios.put('/restaurants/me/hub', { agentId, port });
  return data;
}

/**
 * Upload a hub's oplog.jsonl for recovery. Explicit multipart Content-Type, not left
 * to axios to infer — axiosInstance carries a default `Content-Type: application/json`
 * header, and axios silently re-serialises a FormData body to JSON under that content
 * type, so the file never leaves the browser. Same pattern as ops.js's uploadOpsPhoto.
 */
export async function recoverHub(file) {
  const fd = new FormData();
  fd.append('oplog', file);
  const { data } = await axios.post('/restaurants/me/hub/recover', fd, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return data;
}
