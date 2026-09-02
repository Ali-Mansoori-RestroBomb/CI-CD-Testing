import axios from './axiosInstance.js';

export async function fetchHub() {
  const { data } = await axios.get('/restaurants/me/hub');
  return data;
}

export async function saveHub({ agentId, port }) {
  const { data } = await axios.put('/restaurants/me/hub', { agentId, port });
  return data;
}
