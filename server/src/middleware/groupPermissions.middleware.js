import { canAccessGroupPath, groupModuleForPath, OWNER_ONLY_MODULE } from '../config/groupModules.js';

const MOUNT = '/api/v1';

/** The role a chain executive signs in with. */
export const GROUP_MEMBER_ROLE = 'group_member';

export const CHAIN_TIER_OWNER = 'owner';
export const CHAIN_TIER_MEMBER = 'member';

/**
 * Is this token a chain OWNER? The ONLY owner test (spec 2026-10-04 §4.2).
 *
 * Positive and explicit: the token must say chainTier 'owner'. Never decide it
 * from `role` (an executive inside a branch can carry the branch role 'owner')
 * or from a missing groupMemberId (owner branch tokens carry one now). A token
 * minted before this field existed has no tier and is therefore NOT an owner.
 */
export function isChainOwner(user) {
  return Boolean(user?.groupId) && user?.chainTier === CHAIN_TIER_OWNER;
}

/**
 * Anything in a chain that is not provably an owner is an executive, so an
 * unknown or missing tier fails CLOSED onto the tick layer below.
 */
export function isChainMember(user) {
  return Boolean(user?.groupId) && !isChainOwner(user);
}

/**
 * Belt-and-braces gate for the chain owner's own routes.
 *
 * `canAccessGroupPath` already refuses executives on OWNER_ONLY paths, so this
 * is a second, independent check rather than the only one. Managing who holds
 * the CFO seat is the one power where a single gate is not enough: getting it
 * wrong lets an executive promote themselves.
 *
 * Delegates to `isChainOwner`: a positive check on `chainTier`, never on `role`
 * or `groupMemberId` — an executive inside a branch carries their BRANCH role.
 */
export function requireChainOwner(req, res, next) {
  if (isChainOwner(req.user)) return next();
  return res.status(403).json({
    // Generic on purpose: this gate covers member management, history and
    // target decisions alike.
    error: 'Only the chain owner can do this.',
    code: 'CHAIN_OWNER_ONLY',
  });
}

/**
 * Enforce a chain member's ticks across the whole group console.
 *
 * Mounted once on the group router, so no per-route edits — and no route can
 * be added without the drift guard in groupModules.test.js noticing.
 *
 * A chain OWNER bypasses this entirely. The tick layer applies to every chain
 * token that is not an owner (isChainMember), including tokens with no tier.
 */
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
