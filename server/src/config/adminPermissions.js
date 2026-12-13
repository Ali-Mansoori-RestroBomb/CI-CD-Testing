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
// a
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
  // Added on origin/main by the website CMS work: `services/cmsAccess.js` admits
  // root, or any admin holding one of these. They must live here too — the enum
  // is sourced from this array, so a key missing here cannot be stored at all,
  // which is exactly how `finder_analytics` stayed ungrantable for months.
  'content',
  'content_publish',
  'platform_health',
  'audit_log',
  'business_metrics',
  // Instant onboarding (2026-10-02 spec): Sales can quick-create stores and
  // reach QR PDFs / menu extraction for stores they created — nothing else
  // that `restaurants` unlocks.
  'onboarding',
  // Support chat pool (2026-10-02 spec). Separate from support_queue so Sales
  // can work chats without access to the customer-complaints queue.
  'support_chat',
];
