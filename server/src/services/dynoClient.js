import axios from 'axios';
import { decryptSecret as decrypt } from '../utils/encryption.js';

const BASE_URL = process.env.DYNO_BASE_URL || 'https://api.dyno-apis.com';
const DEFAULT_TIMEOUT_MS = 10_000;

function headers(accessToken) {
  return {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  };
}

function buildVendorPath(vendor, resId, path) {
  const scope = resId ? `/${encodeURIComponent(resId)}` : '';
  return `/api/v1/${vendor}${scope}${path}`;
}

async function get(vendor, path, { resId, accessToken }) {
  try {
    const { data } = await axios.get(`${BASE_URL}${buildVendorPath(vendor, resId, path)}`, {
      headers: headers(accessToken),
      timeout: DEFAULT_TIMEOUT_MS,
    });
    return { ok: true, data };
  } catch (err) {
    return { ok: false, status: err.response?.status, code: err.code, error: err.message, body: err.response?.data };
  }
}

async function post(vendor, path, body, { resId, accessToken }) {
  try {
    const { data } = await axios.post(`${BASE_URL}${buildVendorPath(vendor, resId, path)}`, body || {}, {
      headers: headers(accessToken),
      timeout: DEFAULT_TIMEOUT_MS,
    });
    return { ok: true, data };
  } catch (err) {
    return { ok: false, status: err.response?.status, code: err.code, error: err.message, body: err.response?.data };
  }
}

/**
 * Resolve a restaurant's decrypted Dyno access token, or null if unavailable.
 */
export function resolveToken(restaurant) {
  const cipher = restaurant?.integrations?.dyno?.accessTokenEncrypted;
  if (!cipher) return null;
  try {
    return decrypt(cipher);
  } catch {
    return null;
  }
}

export const dynoClient = {
  get,
  post,
  acceptOrder: (vendor, resId, orderId, token) =>
    post(vendor, `/orders/accept_order`, { orderId }, { resId, accessToken: token }),
  markReady: (vendor, resId, orderId, token) =>
    post(vendor, `/mark_ready`, { orderId }, { resId, accessToken: token }),
  rejectOrder: (vendor, resId, orderId, token, reason = 'owner_rejected') =>
    post(vendor, `/reject`, { orderId, reason }, { resId, accessToken: token }),
  setItemStock: (vendor, resId, itemId, inStock, token) =>
    post(
      vendor,
      inStock ? `/items/instock` : `/items/outofstock`,
      { itemId },
      { resId, accessToken: token }
    ),
  closeOutlet: (vendor, resId, minutes, token) =>
    post(vendor, `/close_outlet`, { minutes }, { resId, accessToken: token }),
  reopenOutlet: (vendor, resId, token) =>
    post(vendor, `/reopen_outlet`, {}, { resId, accessToken: token }),
  listOrders: (vendor, resId, token) =>
    get(vendor, `/orders`, { resId, accessToken: token }),
  listOrderHistory: (vendor, resId, token, fromIso, toIso) =>
    post(vendor, `/orderHistory`, { from: fromIso, to: toIso }, { resId, accessToken: token }),
  listItems: (vendor, resId, token) =>
    get(vendor, `/items`, { resId, accessToken: token }),
};

export default dynoClient;
