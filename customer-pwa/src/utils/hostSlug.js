/**
 * The restaurant slug a request's host names, for <slug>.restrobomb.com — or null
 * for our own hosts (order., www., app., …), bare domains, localhost and IPs.
 * A slug that turns out not to exist is the caller's problem (it falls back to
 * the generic landing page); this only decides whether to look one up.
 */
const OWN_HOSTS = new Set([
  'www', 'order', 'app', 'api', 'admin', 'superadmin', 'cms', 'preview', 'dashboard',
  'fleet', 'rider', 'finder', 'kds', 'kitchen', 'staff', 'uat', 'staging', 'dev', 'test',
]);

export function hostSlug(hostname, rootDomain = 'restrobomb.com') {
  const h = String(hostname || '').toLowerCase();
  if (!h.endsWith(`.${rootDomain}`)) return null;
  const sub = h.slice(0, -(rootDomain.length + 1));
  if (!sub || sub.includes('.') || OWN_HOSTS.has(sub)) return null;
  return /^[a-z0-9-]+$/.test(sub) ? sub : null;
}
