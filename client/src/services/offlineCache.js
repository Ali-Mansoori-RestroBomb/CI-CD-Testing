import { idbGet, idbSet } from './offlineDb.js';

// Read GETs that must render while offline (spot map / Fast POS data).
const READ_PATTERNS = [
  /\/restaurants\/me(\?|$)/,
  /\/orders\/active-by-table/,
  /\/menu\/order-items/,
  /\/frequent-items/,
  /\/offers(\?|$)/,
  /\/tables\/[^/]+\/bill(\?|$)/, // running-order sheet items (last-known when offline)
];

export function isCacheableGet(url) {
  return READ_PATTERNS.some((re) => re.test(url || ''));
}

export const cacheReadResponse = (url, data) => idbSet('cache', url, { data, ts: Date.now() }).catch(() => {});
export const readCache = async (url) => (await idbGet('cache', url))?.data ?? null;
