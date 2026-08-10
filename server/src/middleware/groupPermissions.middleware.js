import { canAccessGroupPath, groupModuleForPath } from '../config/groupModules.js';

const MOUNT = '/api/v1';

/** The role a chain executive signs in with. */
export const GROUP_MEMBER_ROLE = 'group_member';

/**
 * Enforce a chain member's ticks across the whole group console.
 *
 * Mounted once on the group router, so no per-route edits — and no route can
 * be added without the drift guard in groupModules.test.js noticing.
 *
 * The group OWNER bypasses this entirely and behaves exactly as before this
 * feature existed. Only `group_member` tokens are filtered.
 */
export function enforceGroupPermissions(req, res, next) {
  if (req.user?.role !== GROUP_MEMBER_ROLE) return next();

  const url = String(req.originalUrl || '').split('?')[0];
  if (!url.startsWith(MOUNT)) return next();
  const path = url.slice(MOUNT.length);
  if (!path.startsWith('/group')) return next();

  if (canAccessGroupPath(req.user.groupPerms, path, req.method)) return next();

  return res.status(403).json({
    error: 'Your account does not have access to this area. Ask the chain owner to enable it.',
    code: 'GROUP_FORBIDDEN',
    module: groupModuleForPath(path),
  });
}
