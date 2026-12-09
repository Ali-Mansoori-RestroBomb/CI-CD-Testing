/**
 * Who may use the website CMS, and who may use nothing else.
 *
 * The CMS lives in its own app (cms-app/, cms.restrobomb.com). An admin whose
 * every permission is a website one signs in there and is refused by the
 * platform admin login, so an SEO credential is worth nothing on
 * app.restrobomb.com. Spec: docs/superpowers/specs/2026-09-20-cms-app-design.md.
 *
 * Root is decided by role, never by permission list: root's token carries a
 * stale hardcoded list that omits both website permissions.
 */
export const CMS_PERMISSIONS = ['content', 'content_publish'];

export function canUseCms(admin) {
  if (admin?.role === 'root') return true;
  return (admin?.permissions || []).some((p) => CMS_PERMISSIONS.includes(p));
}

export function isCmsOnlyAdmin(admin) {
  if (admin?.role === 'root') return false;
  const perms = admin?.permissions || [];
  // An empty list is not "CMS-only": superadminLogin backfills it with the
  // role's platform defaults, and refusing it would lock those admins out.
  return perms.length > 0 && perms.every((p) => CMS_PERMISSIONS.includes(p));
}
