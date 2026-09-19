import { idbGet, idbSet } from './offlineDb.js';

// Read GETs that must render while offline (spot map / Fast POS / Orders data).
const READ_PATTERNS = [
  /\/restaurants\/me(\?|$)/,
  /\/orders\/active-by-table/,
  /\/menu\/order-items/,
  /\/frequent-items/,
  /\/offers(\?|$)/,
  // Browser-print stores draw the receipt logo from here every bill; without a
  // cached copy an outage silently drops the logo off every receipt.
  /\/restaurants\/me\/logo-print(\?|$)/,
  /\/tables\/[^/]+\/bill(\?|$)/, // running-order sheet items (last-known when offline)
  // Fast POS in cafe spot mode has to put the order somewhere. Without this a cold
  // start with no signal loaded the menu but no spots, so nothing could be punched.
  /\/tables\/for-order(\?|$)/,
  // The Orders list. Safe ONLY because cacheKey() below folds the query params into
  // the key: the KDS and the Orders page fetch this same path with different filters,
  // and a param-blind key had them overwriting each other's payload. The trailing
  // (\?|$) keeps sub-routes like /orders/active-by-table on their own pattern.
  /\/restaurants\/[^/]+\/orders(\?|$)/,
];

export function isCacheableGet(url) {
  return READ_PATTERNS.some((re) => re.test(url || ''));
}

/**
 * The IndexedDB key for one cached read: the path plus its query params.
 *
 * axios keeps `params` off `config.url`, so keying on the URL alone made every
 * filtered fetch of a path collide with every other one. Params are sorted so an
 * equivalent request always produces the same key, and empty values are dropped so
 * a caller passing no params gets the bare URL back — which is what every existing
 * cached entry is keyed by.
 */
export function cacheKey(url, params) {
  const u = url || '';
  if (!params || typeof params !== 'object') return u;
  const entries = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (!entries.length) return u;
  const qs = entries.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  return `${u}${u.includes('?') ? '&' : '?'}${qs}`;
}

export const cacheReadResponse = (key, data) => idbSet('cache', key, { data, ts: Date.now() }).catch(() => {});
export const readCache = async (key) => (await idbGet('cache', key))?.data ?? null;
