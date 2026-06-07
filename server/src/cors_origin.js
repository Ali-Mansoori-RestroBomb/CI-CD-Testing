/**
 * cors_origin.js — Pure CORS origin-check helper (P1 security fix).
 *
 * Replaces the previous PWA_DOMAIN wildcard subdomain matching with an
 * explicit allowlist. The wildcard `host.endsWith('.' + pwaDomain)` allowed
 * any subdomain (including `evil.pwadomain`) to pass — this eliminates it.
 *
 * Backwards-compatible when ALLOWED_ORIGINS is not set: falls back to the
 * individual CLIENT_URL / PWA_URL / FINDER_URL / WEBSITE_URL env vars, which
 * is exactly what the previous code used (minus the wildcard).
 *
 * Deploy note: if you rely on per-restaurant subdomains (e.g.
 * myplace.restrobomb.com via PWA_DOMAIN), list every legitimate origin
 * explicitly in ALLOWED_ORIGINS (comma-separated) instead of relying on
 * PWA_DOMAIN. The PWA_DOMAIN env var is no longer read by this helper.
 */

/** Dev ports that are allowed in non-production environments. */
const DEV_PORTS = [3000, 5173, 5174, 5175, 5176, 5177, 5178, 5179, 5180, 5181];

/**
 * Build the explicit origin allowlist from environment variables.
 *
 * Priority:
 *   1. ALLOWED_ORIGINS (comma-separated, preferred — explicit and auditable)
 *   2. Individual CLIENT_URL, PWA_URL, FINDER_URL, WEBSITE_URL vars
 *      (backward-compat when ALLOWED_ORIGINS is not set)
 *
 * @param {Record<string, string|undefined>} env — defaults to process.env
 * @returns {string[]}
 */
function buildAllowlist(env) {
  if (env.ALLOWED_ORIGINS) {
    return env.ALLOWED_ORIGINS
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  // Fall back to the individual origin env vars (preserves current behavior
  // for deployments that haven't set ALLOWED_ORIGINS yet).
  const websiteUrls = (env.WEBSITE_URL || '')
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean);
  const finderUrls = (env.FINDER_URL || '')
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean);
  return [
    env.CLIENT_URL,
    env.PWA_URL,
    ...websiteUrls,
    ...finderUrls,
  ].filter(Boolean);
}

/**
 * Returns true if `origin` is permitted to make cross-origin requests.
 *
 * @param {string|null|undefined} origin — the request's Origin header value
 * @param {Record<string, string|undefined>} [env] — env vars; defaults to process.env
 * @returns {boolean}
 */
export function isAllowedOrigin(origin, env = process.env) {
  // Requests with no Origin header (same-origin, curl) bypass CORS entirely —
  // the cors() middleware only invokes this callback when Origin is present.
  // Return false here; the CORS middleware will allow the request through
  // regardless (no CORS headers needed for same-origin requests).
  if (!origin) return false;

  // Dev convenience: allow all configured dev-localhost ports.
  if (env.NODE_ENV !== 'production') {
    if (/^https?:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) {
      const port = parseInt(new URL(origin).port, 10);
      if (DEV_PORTS.includes(port)) return true;
    }
  }

  const list = buildAllowlist(env);
  return list.includes(origin);
}
