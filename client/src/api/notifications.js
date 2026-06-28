import axios from './axiosInstance.js';

export async function fetchNotifications(rid, status) {
  const config = status ? { params: { status } } : undefined;
  const res = await axios.get(`/restaurants/${rid}/notifications`, config);
  return res.data.notifications;
}

export async function markRead(rid, id) {
  return axios.patch(`/restaurants/${rid}/notifications/${id}/read`);
}

export async function markAllRead(rid) {
  return axios.post(`/restaurants/${rid}/notifications/read-all`);
}

export async function fetchSettings(rid) {
  const res = await axios.get(`/restaurants/${rid}/notifications/settings`);
  return res.data.settings;
}

export async function saveSettings(rid, patch) {
  const res = await axios.patch(`/restaurants/${rid}/notifications/settings`, patch);
  return res.data.settings;
}
