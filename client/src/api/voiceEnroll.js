import axios from './axiosInstance.js';

// Voice biometric enrollments (owner/manager). The vector is a non-reversible speaker
// embedding computed on-device; raw audio never leaves the browser.

export async function listEnrollments() {
  const { data } = await axios.get('/restaurants/me/voice/enrollments');
  return data.enrollments || [];
}

export async function saveEnrollment({ label, vector, dim, staffId = null }) {
  const { data } = await axios.post('/restaurants/me/voice/enrollments', {
    label, vector: Array.from(vector), dim, staffId,
  });
  return data; // { id }
}

export async function deleteEnrollment(id) {
  const { data } = await axios.delete(`/restaurants/me/voice/enrollments/${id}`);
  return data;
}
