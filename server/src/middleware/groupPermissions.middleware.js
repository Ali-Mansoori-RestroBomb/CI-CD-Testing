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
/**
 * Is this token a chain executive, in either of the two states they can hold?
 *
 * `role === 'group_member'` is the console session. Once they enter a branch,
 * `buildBranchToken` swaps `role` to the BRANCH role ('custom', or 'owner' for
 * a CEO) — so a role check alone stops recognising them mid-session, and the
 * chain gate silently switches off. `groupMemberId` is stamped on exactly
 * those branch tokens and on nothing else, which is what makes it the reliable
 * signal. Checking only the role let an R&D exec approve chain expenses.
 */
function isChainMember(user) {
  return user?.role === GROUP_MEMBER_ROLE || Boolean(user?.groupMemberId);
}

export function enforceGroupPermissions(req, res, next) {
  if (!isChainMember(req.user)) return next();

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
