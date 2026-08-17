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

// ---------------------------------------------------------------------------
// Kitchen screens (Android TV KDS pairing). Same shape as the print-agent
// calls above on purpose — an owner learns one pairing flow, not two.
// ---------------------------------------------------------------------------

/**
 * POST /restaurants/me/kds/pair/start
 * Body: { deviceLabel? }
 * Returns: { pairingId, shortCode: 'XXX-YYY', expiresAt }
 */
export async function startKdsPairing(deviceLabel) {
  const body = deviceLabel ? { deviceLabel } : {};
  const { data } = await axios.post('/restaurants/me/kds/pair/start', body);
  return data;
}

/**
 * GET /restaurants/me/kds-devices
 * Returns: { devices: [{ deviceId, deviceLabel, version, lastSeenAt, connected }], total }
 */
export async function listKdsDevices() {
  const { data } = await axios.get('/restaurants/me/kds-devices');
  return data;
}

/**
 * PATCH /restaurants/me/kds-devices/:deviceId — which board this screen renders.
 * @param {string} deviceId
 * @param {'kitchen'|'pickup'} screen
 */
export async function updateKdsDeviceScreen(deviceId, screen) {
  const { data } = await axios.patch(
    `/restaurants/me/kds-devices/${encodeURIComponent(deviceId)}`,
    { screen },
  );
  return data;
}

/**
 * DELETE /restaurants/me/kds-devices/:deviceId
 */
export async function revokeKdsDevice(deviceId) {
  const { data } = await axios.delete(`/restaurants/me/kds-devices/${encodeURIComponent(deviceId)}`);
  return data;
}
