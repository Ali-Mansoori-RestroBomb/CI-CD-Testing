// server/src/config/adminPermissions.js
/**
 * The exhaustive admin permission vocabulary.
 *
 * This is the ONE place a permission key is declared. `models/Admin.js` uses it
 * as the schema enum, and `config/adminPermissions.test.js` asserts that every
 * key any route gates on appears here — which is what stops a route from
 * depending on a permission Mongoose would refuse to store.
 *
 * `finder_analytics` gated 10 routes for months while missing from the enum,
 * so it could never be granted and Finder Insights was silently root-only.
 */
export const ADMIN_PERMISSIONS = [
  'dashboard',
  'leads',
  'restaurants',
  'complaints',
  'alerts',
  'support_queue',
  'payments',
  'revenue',
  'admin_management',
  'finder_analytics',
  'platform_health',
  'audit_log',
  'business_metrics',
];
