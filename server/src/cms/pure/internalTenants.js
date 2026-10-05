/**
 * Tenants that exist for our own purposes, never a customer's. Excluded from
 * every number and every name the website publishes — the build-time stats
 * (website/scripts/fetch-stats.mjs), the tenant table (list-tenants.mjs) and the
 * live counter behind GET /public/site-stats all read this one list, so the
 * baked-in figure and the live one cannot disagree about who counts.
 *
 * A list, not a regex. The regex this replaced matched `\btest\b`, which does
 * not match "TestBomb", and `corner cafe`, which does not match "The Corner
 * Café" — twelve Playwright fixtures were being counted as live restaurants. An
 * explicit list can be checked against `npm run tenants`; a regex cannot.
 * Names match exactly, prefixes by startsWith.
 */
export const INTERNAL_TENANTS = {
  exact: {
    TestBomb: 'internal test tenant',
    RestroBomb: 'our own account',
    'The Corner Café': 'sales-demo tenant, built from photos for pitches',
    red: 'test tenant — suspended, never ordered',
  },
  prefixes: {
    'E2E Restaurant': 'fixture created by the Playwright suite in e2e/',
    'Auth Restaurant': 'fixture created by the Playwright suite in e2e/',
  },
};

/** Why a tenant is ours (a string), or null when it is a customer. */
export function internalTenantReason(name) {
  const n = String(name || '').trim();
  if (Object.prototype.hasOwnProperty.call(INTERNAL_TENANTS.exact, n)) return INTERNAL_TENANTS.exact[n];
  for (const [prefix, why] of Object.entries(INTERNAL_TENANTS.prefixes)) {
    if (n.startsWith(prefix)) return why;
  }
  return null;
}
