import crypto from 'crypto';
import { encryptSecret, decryptSecret } from '../utils/encryption.js';

/**
 * Google Business Profile (GBP) OAuth + API helpers — owner connects the Google
 * profile they manage so the kit can read location info and (once allowlisted on
 * the legacy My Business v4 API) post review replies. Uses raw fetch, no SDK.
 *
 * Security: authorization-code flow with PKCE (S256); the client secret stays
 * server-side; only the refresh token is persisted, encrypted at rest (AES-256-GCM
 * via PAYMENT_ENCRYPTION_KEY). The OAuth `state` is an opaque encrypted blob that
 * carries the restaurant id AND the PKCE verifier, so both stay secret and the
 * state can't be forged (CSRF-safe) or replayed (10-min expiry).
 */

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
export const GBP_SCOPE = 'https://www.googleapis.com/auth/business.manage';
const ACCOUNTS_URL = 'https://mybusinessaccountmanagement.googleapis.com/v1/accounts';
const BIZINFO_BASE = 'https://mybusinessbusinessinformation.googleapis.com/v1';

function cfg() {
  return {
    clientId: process.env.GOOGLE_OAUTH_CLIENT_ID,
    clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET,
    redirectUri: process.env.GOOGLE_OAUTH_REDIRECT_URI,
  };
}

export function isConfigured() {
  const c = cfg();
  return !!(c.clientId && c.clientSecret && c.redirectUri);
}

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/**
 * Opaque, integrity-protected OAuth `state` carrying the restaurant id AND the PKCE
 * code_verifier — encrypted so neither is readable in the browser/URL and the state
 * can't be forged. Returns the state plus the S256 code_challenge to send to Google.
 */
export function createOAuthState(restaurantId) {
  const verifier = b64url(crypto.randomBytes(32));
  const codeChallenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const state = encryptSecret(JSON.stringify({ rid: String(restaurantId), v: verifier, exp: Date.now() + 10 * 60 * 1000 }));
  return { state, codeChallenge };
}

export function readOAuthState(state) {
  let data;
  try { data = JSON.parse(decryptSecret(state)); } catch { const e = new Error('Invalid OAuth state'); e.status = 400; throw e; }
  if (!data.rid || !data.v) { const e = new Error('Invalid OAuth state'); e.status = 400; throw e; }
  if (Date.now() > data.exp) { const e = new Error('OAuth state expired'); e.status = 400; throw e; }
  return { rid: data.rid, verifier: data.v };
}

export function buildAuthUrl(state, codeChallenge) {
  const c = cfg();
  const params = new URLSearchParams({
    client_id: c.clientId,
    redirect_uri: c.redirectUri,
    response_type: 'code',
    scope: GBP_SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    state,
  });
  return `${AUTH_URL}?${params.toString()}`;
}

export async function exchangeCode(code, codeVerifier, deps = {}) {
  const fetchFn = deps.fetch || fetch;
  const c = cfg();
  const res = await fetchFn(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code, client_id: c.clientId, client_secret: c.clientSecret,
      redirect_uri: c.redirectUri, grant_type: 'authorization_code',
      code_verifier: codeVerifier,
    }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(j.error_description || j.error || 'Token exchange failed'); e.status = 400; throw e; }
  return j; // { access_token, refresh_token, expires_in, scope, token_type }
}

export async function refreshAccessToken(refreshToken, deps = {}) {
  const fetchFn = deps.fetch || fetch;
  const c = cfg();
  const res = await fetchFn(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ refresh_token: refreshToken, client_id: c.clientId, client_secret: c.clientSecret, grant_type: 'refresh_token' }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(j.error_description || j.error || 'Token refresh failed'); e.status = 401; throw e; }
  return j.access_token;
}

/** Best-effort revoke of the grant at Google (used on disconnect). */
export async function revokeToken(refreshToken, deps = {}) {
  const fetchFn = deps.fetch || fetch;
  try {
    await fetchFn(REVOKE_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: refreshToken }) });
  } catch { /* best-effort */ }
}

/** List the connected user's GBP accounts + their locations (title + address). */
export async function listLocations(accessToken, deps = {}) {
  const fetchFn = deps.fetch || fetch;
  const accRes = await fetchFn(ACCOUNTS_URL, { headers: { Authorization: `Bearer ${accessToken}` } });
  const accJson = await accRes.json().catch(() => ({}));
  if (!accRes.ok) { const e = new Error(accJson.error?.message || 'Could not list Google accounts'); e.status = accRes.status; e.googleError = accJson.error; throw e; }
  const accounts = accJson.accounts || [];
  const locations = [];
  for (const acc of accounts) {
    const readMask = 'name,title,storefrontAddress';
    const locRes = await fetchFn(`${BIZINFO_BASE}/${acc.name}/locations?readMask=${encodeURIComponent(readMask)}&pageSize=100`, { headers: { Authorization: `Bearer ${accessToken}` } });
    const locJson = await locRes.json().catch(() => ({}));
    if (locRes.ok) {
      (locJson.locations || []).forEach((l) => locations.push({
        account: acc.name,
        name: l.name, // "locations/12345"
        title: l.title || '',
        address: (l.storefrontAddress?.addressLines || []).join(', '),
      }));
    }
  }
  return { accounts: accounts.map((a) => a.name), locations };
}

/* ---- token storage on the restaurant (encrypted refresh token) ---- */

export function storeConnection(restaurant, { refreshToken, scope, account }) {
  restaurant.settings = restaurant.settings || {};
  restaurant.settings.marketing = restaurant.settings.marketing || {};
  const prev = restaurant.settings.marketing.googleBusiness || {};
  restaurant.settings.marketing.googleBusiness = {
    ...prev,
    connected: true,
    refreshTokenEnc: encryptSecret(refreshToken),
    scope: scope || GBP_SCOPE,
    accountName: account || prev.accountName || '',
    connectedAt: new Date(),
  };
}

export function getRefreshToken(restaurant) {
  const enc = restaurant.settings?.marketing?.googleBusiness?.refreshTokenEnc;
  return enc ? decryptSecret(enc) : null;
}

export function clearConnection(restaurant) {
  if (restaurant.settings?.marketing?.googleBusiness) {
    restaurant.settings.marketing.googleBusiness = { connected: false };
  }
}
