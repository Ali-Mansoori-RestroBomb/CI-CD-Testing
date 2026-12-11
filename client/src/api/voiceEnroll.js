import axios from './axiosInstance.js';

// Voice biometric enrollments (owner/manager). The vector is a non-reversible speaker
// embedding computed on-device; raw audio never leaves the browser.

export async function listEnrollments() {
  const { data } = await axios.get('/restaurants/me/voice/enrollments');
  return data.enrollments || [];
}

/**
 * staffId is deliberately NOT sent — the server takes it from the token, so a
 * client cannot enrol a voiceprint against somebody else. `channel` says which
 * audio path this was captured on, because verification fails on channel
 * mismatch rather than bandwidth.
 */
export async function saveEnrollment({ label, vector, dim, channel = 'sco16k' }) {
  const { data } = await axios.post('/restaurants/me/voice/enrollments', {
    label, vector: Array.from(vector), dim, channel,
  });
  return data; // { id }
}

export async function deleteEnrollment(id) {
  const { data } = await axios.delete(`/restaurants/me/voice/enrollments/${id}`);
  return data;
}

/** Where Chotu speaks for the signed-in person: 'auto' | 'earpiece' | 'speaker'. */
export async function getVoiceOutput() {
  const { data } = await axios.get('/restaurants/me/voice/prefs');
  return data.output || 'auto';
}

/** Saved per person and pushed live to any phone they are running Chotu on. */
export async function setVoiceOutput(output) {
  const { data } = await axios.put('/restaurants/me/voice/prefs', { output });
  return data.output;
}
