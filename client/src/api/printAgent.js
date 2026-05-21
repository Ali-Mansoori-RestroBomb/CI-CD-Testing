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
