import { canAccessPath, moduleForPath } from '../config/modules.js';

const MOUNT = '/api/v1/restaurants';

/**
 * The role given to members on a from-scratch custom role (#28).
 *
 * It matches no built-in guard, so requireRestaurantRole defers to this
 * middleware, which then runs as a strict allow-list.
 */
export const CUSTOM_ROLE = 'custom';

/**
 * The restaurant-scoped path a request is really addressing.
 *
 * Derived from `originalUrl` rather than `req.path`, whose value depends on how
 * deep the router is mounted — a difference that would silently stop enforcing
 * anything if a router were ever re-mounted.
 *
 * @returns {string|null} e.g. "/64ab.../inventory/ingredients", or null when the
 *   request is not restaurant-scoped at all.
 */
export function scopedPath(originalUrl) {
  // Lowercased before ANY comparison.
  //
  // Express routes case-insensitively by default, so
  // `/api/v1/RESTAURANTS/<rid>/expenses` reaches the same handler as the
  // lowercase form — but a case-sensitive prefix check here returned null for
  // it, and null means "not restaurant-scoped", which this layer treats as
  // "not ours to gate". A staff member restricted to `orders` reached
  // /expenses by upper-casing one path segment, bypassing the whole of #28.
  //
  // Lowercasing the entire path is safe because the result is used ONLY for
  // permission decisions, never to route and never to query: module and
  // segment keys are lowercase, restaurant ids are lowercase hex, and every
  // action regex matches ids with `[^/]+` rather than by value.
  const url = String(originalUrl || '').split('?')[0].toLowerCase();
  if (!url.startsWith(MOUNT)) return null;
  return url.slice(MOUNT.length) || '/';
}

/**
 * Enforce per-staff module ticks (#28).
 *
 * Appended to the shared restaurant guard arrays in auth.middleware.js, so it
 * runs AFTER `authenticate` (req.user is populated) and after the role check.
 * That ordering is the whole design: this layer only ever SUBTRACTS from what
 * the role already allows, so every existing gate on all 36 route files stays
 * untouched and a mis-mapped path can never widen access.
 */
export function enforceModulePermissions(req, res, next) {
  const perms = req.user?.modulePerms;
  // A from-scratch role is an ALLOW-LIST: nothing is implied by a built-in role
  // underneath, so an empty tick list grants nothing and unmapped paths are
  // refused rather than waved through.
  const strict = req.user?.role === CUSTOM_ROLE;

  // No ticks = the role's usual access. This is what keeps every existing staff
  // member working exactly as before — nothing changes until an owner narrows
  // someone. (Never applies in strict mode.)
  if (!strict && (!Array.isArray(perms) || perms.length === 0)) return next();

  const path = scopedPath(req.originalUrl);
  if (path === null) return next();          // not a restaurant-scoped route
  // The verb matters: opening an area permits GET and nothing else.
  if (canAccessPath(perms, path, req.method, { strict })) return next();

  return res.status(403).json({
    error: 'Your account does not have access to this area. Ask the owner to enable it.',
    code: 'MODULE_FORBIDDEN',
    module: moduleForPath(path, req.method),
  });
}
