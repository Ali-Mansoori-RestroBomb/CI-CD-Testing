import axiosInstance from './axiosInstance.js';

export async function getSessions() {
  const res = await axiosInstance.get('/restaurants/sessions');
  return res.data;
}

export async function revokeSession(sessionId) {
  const res = await axiosInstance.delete(`/restaurants/sessions/${sessionId}`);
  return res.data;
}

export async function deactivateStaff(staffId, restaurantId) {
  const res = await axiosInstance.patch(`/restaurants/${restaurantId}/staff/${staffId}/deactivate`);
  return res.data;
}

export async function reactivateStaff(staffId, restaurantId) {
  const res = await axiosInstance.patch(`/restaurants/${restaurantId}/staff/${staffId}/reactivate`);
  return res.data;
}
