import { canAccessGroupPath, groupModuleForPath, OWNER_ONLY_MODULE } from '../config/groupModules.js';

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
export function isChainMember(user) {
  return user?.role === GROUP_MEMBER_ROLE || Boolean(user?.groupMemberId);
}

/**
 * Belt-and-braces gate for the chain owner's own routes.
 *
 * `canAccessGroupPath` already refuses executives on OWNER_ONLY paths, so this
 * is a second, independent check rather than the only one. Managing who holds
 * the CFO seat is the one power where a single gate is not enough: getting it
 * wrong lets an executive promote themselves.
 *
 * Rejects on `groupMemberId` as well as `role`, because an executive inside a
 * branch carries their BRANCH role — checking only the role is exactly how a
 * branch token escaped the chain gate earlier on this branch.
 */
export function requireChainOwner(req, res, next) {
  const u = req.user;
  // Calls isChainMember rather than repeating its two clauses. A second literal
  // copy of the classifier is how the role-only check survived here once
  // already: fixing one copy would not fix the other.
  if (u?.groupId && !isChainMember(u)) return next();
  return res.status(403).json({
    // Generic on purpose: this gate gets reused for target decisions as well as
    // member management, and "manage chain members" was a wrong answer to give
    // a CFO blocked on approving a target. Name no specific area here — say the
    // same thing for whichever owner-only path tripped it.
    error: 'Only the chain owner can do this.',
    code: 'CHAIN_OWNER_ONLY',
  });
}

export function enforceGroupPermissions(req, res, next) {
  if (!isChainMember(req.user)) return next();

  // Lowercased before ANY comparison, and before both fail-open early returns.
  // Express routes case-insensitively, so `/api/v1/GROUP/FINANCE/PNL` reaches
  // the P&L handler — but a case-sensitive check here fell through to next(),
  // handing an executive with zero finance ticks the whole chain P&L. Safe to
  // lowercase because this value only ever feeds permission decisions: module
  // keys are lowercase and ids are matched with `[^/]+`, never by value.
  //
  // Repeated slashes are collapsed to one here too, ahead of both early
  // returns below. Those returns fail OPEN (they call next(), which skips
  // enforcement entirely — not just the owner-only check, all of it), so a
  // doubled slash after the mount (`/api/v1//group/finance/pnl`) that survived
  // to the `/group` check unnormalised would fail it and wave the request
  // through with zero permissions applied. Normalising once, here, before
  // either return, keeps this gate agreeing with groupModuleForPath /
  // canAccessGroupPath in groupModules.js, which normalise the same way.
  const url = String(req.originalUrl || '').split('?')[0].toLowerCase().replace(/\/{2,}/g, '/');
  if (!url.startsWith(MOUNT)) return next();
  const path = url.slice(MOUNT.length);
  if (!path.startsWith('/group')) return next();

  if (canAccessGroupPath(req.user.groupPerms, path, req.method)) return next();

  // "Ask the chain owner to enable it" is true of every area EXCEPT the
  // owner-only ones, which no tick can ever open. Telling an executive to go
  // ask for a permission that cannot exist sends them on an errand with no end.
  const modKey = groupModuleForPath(path);
  if (modKey === OWNER_ONLY_MODULE) {
    return res.status(403).json({
      // Same wording as requireChainOwner, and for the same reason: this path
      // covers member management AND target decisions, so the message must
      // hold for both rather than naming either one.
      error: 'Only the chain owner can do this.',
      code: 'CHAIN_OWNER_ONLY',
      module: modKey,
    });
  }

  return res.status(403).json({
    error: 'Your account does not have access to this area. Ask the chain owner to enable it.',
    code: 'GROUP_FORBIDDEN',
    module: modKey,
  });
}
