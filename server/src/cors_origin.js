/**
 * cors_origin.js — Pure CORS origin-check helper (P1 security fix).
 *
 * Two complementary allow mechanisms:
 *   1. Explicit allowlist — ALLOWED_ORIGINS (comma-separated), or the individual
 *      CLIENT_URL / PWA_URL / FINDER_URL / WEBSITE_URL vars as a fallback. Exact
 *      string match — auditable, preferred for fixed origins.
 *   2. Wildcard base domain — PWA_DOMAIN (a SINGLE domain, OPT-IN; the same value
 *      qr.service.js uses to build <slug>.PWA_DOMAIN URLs). Required by the
 *      multi-tenant model where every restaurant gets its own subdomain
 *      (<slug>.restrobomb.com) that can't be enumerated. Implemented SECURELY:
 *      the Origin is parsed with `new URL()` and matched on the real parsed
 *      hostname (host === domain || host.endsWith('.' + domain)), https-only in
 *      production. This is NOT the old raw `host.endsWith` on the unparsed
 *      Origin — malformed / credentialed / non-http origins are rejected, and
 *      `evilrestrobomb.com` / `restrobomb.com.evil.com` do not match. When
 *      PWA_DOMAIN is unset, NO subdomain is trusted (strict allowlist only).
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
 * The single base domain whose subdomains are ALL trusted (multi-tenant PWA).
 * Opt-in via PWA_DOMAIN. Empty → no wildcard trust at all.
 *
 * IMPORTANT: PWA_DOMAIN is a SINGLE domain (e.g. "restrobomb.com"), NOT a list —
 * `qr.service.js` builds per-restaurant URLs as `https://<slug>.${PWA_DOMAIN}`,
 * so a comma here would corrupt every restaurant's QR/subdomain link. Additional
 * FIXED origins (e.g. the finder PWA) belong in ALLOWED_ORIGINS / FINDER_URL, not
 * here. A comma'd value won't match any real hostname → wildcard safely off.
 *
 * @param {Record<string, string|undefined>} env
 * @returns {string|null} lowercased bare domain (leading dots stripped) or null
 */
function buildWildcardDomain(env) {
  const d = (env.PWA_DOMAIN || '').trim().replace(/^\.+/, '').toLowerCase();
  return d || null;
}

/**
 * Securely test whether `origin` is the apex or a subdomain of a configured
 * PWA_DOMAIN. Parses the Origin (rejects malformed / credentialed / non-http);
 * https-only in production. Matches on the PARSED hostname, never the raw string,
 * so `evilrestrobomb.com` and `restrobomb.com.evil.com` are rejected.
 *
 * @param {string} origin
 * @param {Record<string, string|undefined>} env
 * @returns {boolean}
 */
function matchesWildcardDomain(origin, env) {
  const domain = buildWildcardDomain(env);
  if (!domain) return false;
  let url;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.username || url.password) return false; // origins never carry credentials
  if (env.NODE_ENV === 'production') {
    if (url.protocol !== 'https:') return false;
  } else if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return host === domain || host.endsWith('.' + domain);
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
  if (list.includes(origin)) return true;

  // Multi-tenant: any subdomain of an OPT-IN base domain (PWA_DOMAIN), e.g.
  // every restaurant's <slug>.restrobomb.com PWA. Off unless PWA_DOMAIN is set.
  return matchesWildcardDomain(origin, env);
}
