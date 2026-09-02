/**
 * Moving a device from the cloud dashboard to the shop's hub during an outage.
 *
 * This is a NAVIGATION, not a redirect of API calls. An HTTPS page may not call
 * http://192.168.x.x — mixed content — but it may navigate there, and once it has,
 * the hub's API is same-origin and nothing is blocked.
 */
export const HUB_URL_KEY = 'rb_hub_url';
export const HUB_FAILED_KEY = 'rb_hub_failed_at';

/** How long to leave a hub alone after a jump that did not come back. */
const COOLDOWN_MS = 5 * 60 * 1000;

/** Browsers vary on URL length; stay well under the most conservative practical limit. */
const MAX_HANDOFF_CHARS = 8000;

/**
 * Strict decimal octet: 0-255, no leading zeros. Mirrors the octet alternation in
 * server/src/utils/ipv4.js (isStrictIpv4) — the client cannot import server code, so
 * the same strictness is duplicated here rather than loosened. A leading-zero octet
 * like "010" can be read as octal by a browser's URL parser and resolve to a
 * different host than the one that was validated, so it must not pass.
 */
const OCTET = '(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';

/**
 * Only a plain-http address in a private range, built from strict octets end to end
 * (including the varying positions inside the 192.168 / 10 / 172.16-31 prefixes, so
 * "192.168.010.1" and "192.168.999.1" are both refused, not just out-of-range ones
 * in an obvious spot). This value ends up in location.assign.
 */
const PRIVATE_HTTP = new RegExp(
  '^http://('
    + `192\\.168\\.${OCTET}\\.${OCTET}`
    + `|10\\.${OCTET}\\.${OCTET}\\.${OCTET}`
    + `|172\\.(1[6-9]|2\\d|3[01])\\.${OCTET}\\.${OCTET}`
    + '|127\\.0\\.0\\.1'
    + ')(:\\d{2,5})?$',
);

export function isSafeHubUrl(url) {
  return typeof url === 'string' && PRIVATE_HTTP.test(url);
}

/**
 * The URL to jump to, carrying any in-flight cart.
 *
 * The cart rides in the FRAGMENT and never the query string, for the reason
 * BoardUrl.kt already documents for the KDS token: a fragment is never sent to a
 * server, so it cannot land in an access log. Here it also simply has to survive an
 * origin change, which nothing else the page holds does.
 */
export function buildHandoffUrl(hubUrl, pathname, cart) {
  const base = `${hubUrl}${pathname || '/'}`;
  if (!cart) return base;
  let encoded;
  try { encoded = btoa(unescape(encodeURIComponent(JSON.stringify(cart)))); }
  catch { return base; }
  const full = `${base}#rbhandoff=${encoded}`;
  // A cart too big for a URL is dropped whole rather than truncated: half a cart
  // that looks complete is worse than an empty one the captain re-punches.
  return full.length > MAX_HANDOFF_CHARS ? base : full;
}

/** The cart handed over by the previous origin, if any. */
export function readHandoff() {
  try {
    const m = (window.location.hash || '').match(/rbhandoff=([^&]+)/);
    if (!m) return null;
    return JSON.parse(decodeURIComponent(escape(atob(m[1]))));
  } catch {
    return null;
  }
}

/** Remove the handoff from the URL so it does not linger in history. */
export function clearHandoff() {
  try { window.history.replaceState(null, '', window.location.pathname + window.location.search); }
  catch { /* ignore */ }
}

/**
 * Jump to the hub. Returns false if we declined to.
 *
 * `assign`, never `replace`: an HTTPS page cannot check the hub is alive first (the
 * probe is blocked, and worse, hangs), so on the surfaces without a native shell this
 * is a blind jump. Keeping the previous entry means a dead hub costs one Back tap
 * rather than stranding the tablet on an error page.
 */
export function switchToHub({ hubUrl, pathname, cart, nav = window.location, now = Date.now() }) {
  if (!isSafeHubUrl(hubUrl)) return false;
  const failedAt = Number(localStorage.getItem(HUB_FAILED_KEY) || 0);
  if (failedAt && now - failedAt < COOLDOWN_MS) return false;
  try { localStorage.setItem(HUB_FAILED_KEY, String(now)); } catch { /* ignore */ }
  nav.assign(buildHandoffUrl(hubUrl, pathname, cart));
  return true;
}

/** Called once the hub has actually answered, so the next outage may jump again. */
export function clearHubFailure() {
  try { localStorage.removeItem(HUB_FAILED_KEY); } catch { /* ignore */ }
}
