import { authenticate } from './auth.middleware.js';
import { requireOutletMatch } from '../routes/ops.routes.js';
import { STAFF_ROLES } from '../models/OpsProcess.js';
import Restaurant from '../models/Restaurant.js';

/**
 * The staff phone app is for TEAM MEMBERS: a `Staff` row's token, nothing else.
 *
 * An allow-list on purpose. The token of an owner, a chain executive, an owner
 * acting as the group, a platform admin, a KDS screen or an HR kiosk all carry a
 * `restaurantId` or look enough like staff to satisfy a looser check, and each
 * would otherwise reach routes that assume `req.user.id` is a Staff _id. A chain
 * marker (`groupId` / `actingAs`) refuses even a staff-shaped role.
 */
export function requireStaffPrincipal(req, res, next) {
  const u = req.user;
  if (!u) return res.status(401).json({ error: 'Unauthorized' });
  if (!STAFF_ROLES.includes(u.role) || u.groupId || u.actingAs || !u.restaurantId) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  next();
}

/**
 * Per-outlet switch for the staff app. 404, not 403 — and it MUST run after
 * `requireOutletMatch`, or the status code tells a caller aimed at another
 * outlet whether that outlet has the app (same oracle `requireHrFlag` avoids).
 *
 * Stashes what /me and later routes need on `req.staffAppRestaurant` so they do
 * not re-read the restaurant.
 */
export async function requireStaffAppFlag(req, res, next) {
  try {
    const r = await Restaurant.findById(req.params.restaurantId)
      .select('flags.staffApp flags.hrms flags.ops flags.opsIncentives settings.hrSelfMarking.graceMinutes')
      .lean();
    if (!r?.flags?.staffApp) return res.status(404).json({ error: 'Not found' });
    req.staffAppRestaurant = r;
    next();
  } catch (err) { next(err); }
}

/** manager | supervisor — the two roles that see the team-facing screens. */
export function requireTeamRole(req, res, next) {
  if (req.user?.role !== 'manager' && req.user?.role !== 'supervisor') {
    return res.status(403).json({ error: 'Forbidden' });
  }
  next();
}

/** Deciding requests writes the register, which only a manager may do (supervisors read the queue). */
export function requireManagerRole(req, res, next) {
  if (req.user?.role !== 'manager') return res.status(403).json({ error: 'Only a manager can decide requests' });
  next();
}

/** Every staff-app route is built from this; extra middleware follows the flag check. */
export const staffAppGate = (...extra) => [
  authenticate,
  requireStaffPrincipal,
  requireOutletMatch,
  requireStaffAppFlag,
  ...extra,
];
