/**
 * PhonePe Standard Checkout v2 — OAuth token module.
 * Fetches a client-credentials access_token and caches it per restaurant until
 * ~60s before its `expires_at`. The auth header for all v2 calls is
 * `O-Bearer <access_token>` (see payment.service.js phonepe handler).
 */
const cache = new Map(); // restaurantId -> { token, expiresAt(seconds) }

const OAUTH_URL = () => (process.env.NODE_ENV === 'production'
  ? 'https://api.phonepe.com/apis/identity-manager/v1/oauth/token'
  : 'https://api-preprod.phonepe.com/apis/pg-sandbox/v1/oauth/token');

/** Test-only: reset the module token cache. */
export function __clearTokenCache() { cache.clear(); }

/**
 * @param {{clientId:string, clientSecret:string, clientVersion?:string}} config
 * @param {{restaurantId:string, now?:number, fetchImpl?:Function}} opts
 * @returns {Promise<string>} a valid access_token
 */
export async function getPhonePeToken(config, { restaurantId, now = Math.floor(Date.now() / 1000), fetchImpl = fetch } = {}) {
  const hit = cache.get(restaurantId);
  if (hit && now < hit.expiresAt - 60) return hit.token;

  const body = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    client_version: String(config.clientVersion ?? '1'),
    grant_type: 'client_credentials',
  }).toString();

  const res = await fetchImpl(OAUTH_URL(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = await res.json();
  if (!res.ok || !data?.access_token) {
    throw new Error(data?.message || 'PhonePe token fetch failed');
  }
  cache.set(restaurantId, { token: data.access_token, expiresAt: Number(data.expires_at) });
  return data.access_token;
}
