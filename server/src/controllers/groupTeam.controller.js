import {
  listMembers,
  createMember,
  updateMember,
  deactivateMember,
  reactivateMember,
  resetMemberPassword,
} from './groupAdmin.controller.js';
import { GROUP_ROLE_PRESETS } from '../config/groupRoles.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import Restaurant from '../models/Restaurant.js';
import GroupMember from '../models/GroupMember.js';
import Session from '../models/Session.js';
import { comparePassword, hashPassword } from '../services/auth.service.js';

/**
 * The chain owner's own Team screen.
 *
 * Every handler here is the superadmin handler with the group id taken from
 * the TOKEN instead of the URL. That is the whole difference, and it is the
 * security-relevant one: a chain owner must never be able to reach another
 * chain by editing a path. Reusing the handlers keeps one implementation of
 * the permission-sanitising rules, which is where a second copy would hurt
 * most.
 */

/**
 * Point this request's `params.id` at the caller's OWN group, whatever the URL said.
 *
 * Assigns onto the real request rather than returning `{ ...req }`. Spreading
 * an Express request is badly lossy — `req.ip`, `req.get()` and `req.headers`
 * all live on the prototype and vanish from a shallow copy (verified against a
 * live Express request). None of the six handlers below needs them today, but
 * `createLoginSession` reads `req.headers['user-agent']` and `req.ip`, so the
 * first handler that grows a session write would silently record a blank
 * device and IP. Mutating `params` is ordinary Express practice; losing half
 * the request object is not.
 *
 * @returns {object} the same req, for call-site convenience.
 */
export function groupScopedReq(req) {
  req.params = { ...req.params, id: String(req.user?.groupId || '') };
  return req;
}

const scoped = (handler) => (req, res, next) => handler(groupScopedReq(req), res, next);

export const listMyMembers = scoped(listMembers);
export const createMyMember = scoped(createMember);
export const updateMyMember = scoped(updateMember);
export const deactivateMyMember = scoped(deactivateMember);
export const reactivateMyMember = scoped(reactivateMember);
export const resetMyMemberPassword = scoped(resetMemberPassword);

/**
 * A chain member changes their OWN password.
 *
 * There is no id in the path — the identity comes from the token, so this
 * cannot be pointed at anyone else. The current password is required because
 * an attacker holding a live session must not be able to lock the real member
 * out of their own account.
 */
export async function changeMyPassword(req, res, next) {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (!newPassword || String(newPassword).length < 8) {
      return res.status(400).json({ error: 'A password of at least 8 characters is required.' });
    }
    const member = await GroupMember.findOne({ _id: req.user.id, isActive: true });
    if (!member) return res.status(404).json({ error: 'Account not found' });

    if (!(await comparePassword(String(currentPassword || ''), member.passwordHash))) {
      return res.status(401).json({ error: 'That is not your current password.' });
    }

    member.passwordHash = await hashPassword(newPassword);
    await member.save();

    // Every OTHER session goes; this one stays, so the member is not signed
    // out of the tab they just used. Mirrors staff.controller.js.
    await Session.updateMany(
      { userId: member._id, isRevoked: false, ...(req.tokenHash ? { tokenHash: { $ne: req.tokenHash } } : {}) },
      { $set: { isRevoked: true, revokedAt: new Date() } }
    );
    res.json({ ok: true });
  } catch (err) { next(err); }
}

/**
 * What the editor needs to draw itself: the presets, and this chain's branches.
 *
 * Presets stay server-side so the client can never offer a tick list the
 * server would not accept.
 */
export async function getTeamMeta(req, res, next) {
  try {
    const group = await RestaurantGroup.findById(req.user.groupId).select('branches').lean();
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const ids = (group.branches || []).map((b) => b.restaurantId);
    const restos = await Restaurant.find({ _id: { $in: ids } }).select('name city').lean();
    const byId = Object.fromEntries(restos.map((r) => [String(r._id), r]));
    res.json({
      presets: GROUP_ROLE_PRESETS,
      branches: (group.branches || []).map((b) => ({
        restaurantId: String(b.restaurantId),
        name: byId[String(b.restaurantId)]?.name || 'Unknown branch',
        access: b.access,
      })),
    });
  } catch (err) { next(err); }
}
