import axios from './axiosInstance.js';

/**
 * POST /restaurants/me/print-agent/pair/start
 * Body: { deviceLabel? }
 * Returns: { pairingId, shortCode: 'XXX-YYY', qrPayload, expiresAt }
 */
export async function startPairing(deviceLabel) {
  const body = deviceLabel ? { deviceLabel } : {};
  const { data } = await axios.post('/restaurants/me/print-agent/pair/start', body);
  return data;
}

/**
 * GET /restaurants/me/print-agent/status
 * Returns: { agents: [{ agentId, deviceLabel, platform, version, printerKeys, lastSeenAt, connected }], anyConnected, totalAgents }
 */
export async function getAgentStatus() {
  const { data } = await axios.get('/restaurants/me/print-agent/status');
  return data;
}

/**
 * DELETE /restaurants/me/print-agent/:agentId
 */
export async function revokeAgent(agentId) {
  const { data } = await axios.delete(`/restaurants/me/print-agent/${encodeURIComponent(agentId)}`);
  return data;
}

/**
 * Name a paired device and set which printers it drives (#30).
 * Distinct keys are what let a KOT station resolve to a physical machine —
 * every agent build reports ['bill','kot'], so unassigned devices all collide.
 */
export async function updateAgent(agentId, patch) {
  const { data } = await axios.patch(`/restaurants/me/print-agent/${agentId}`, patch);
  return data;
}
