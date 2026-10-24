import axios from './axiosInstance.js';

const base = (rid) => `/restaurants/${rid}/kiosk-settings`;

/**
 * GET /restaurants/:rid/kiosk-settings
 * Returns: { kiosk: { enabled, paymentMode, orderTypes, askName, askPhone, autoResetSeconds, hasExitPin }, selfPay: { ready, reason } }
 */
export async function getKioskSettings(rid) {
  const { data } = await axios.get(base(rid));
  return data;
}

/**
 * PATCH /restaurants/:rid/kiosk-settings
 * Body may include: { enabled, paymentMode, orderTypes, askName, askPhone, autoResetSeconds, exitPin }
 * (exitPin is a 4-digit string — the server hashes it; never round-tripped back.)
 * Returns: { kiosk: {...updated}, selfPay: { ready, reason } } — 400 for self/both when selfPay is not ready.
 */
export async function updateKioskSettings(rid, body) {
  const { data } = await axios.patch(base(rid), body);
  return data;
}

/**
 * Upload a kiosk background image (base64 data URL) via the shared public
 * photo-upload endpoint (same one menu/offer images use). Returns the hosted URL.
 */
export async function uploadKioskBackground(dataUrl) {
  const { data } = await axios.post('/public/upload-photo', { image: dataUrl });
  return data.url;
}
