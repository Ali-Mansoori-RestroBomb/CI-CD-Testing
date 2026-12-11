import mongoose from 'mongoose';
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
import ChainAuditLog from '../models/ChainAuditLog.js';
import { comparePassword, hashPassword } from '../services/auth.service.js';
import { saveGroupMemberPushSubscription, removeGroupMemberPushSubscriptions } from '../services/push.service.js';
import { listOwners } from '../services/groupOwner.service.js';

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
    // Owners and executives are both GroupMember rows (spec 2026-10-04), and
    // every chain token names its person — groupMemberId inside a branch, id
    // in the console.
    const account = await GroupMember.findOne({
      _id: req.user.groupMemberId || req.user.id, groupId: req.user.groupId, isActive: true,
    });
    if (!account) return res.status(404).json({ error: 'Account not found' });

    if (!(await comparePassword(String(currentPassword || ''), String(account.passwordHash || '')))) {
      return res.status(401).json({ error: 'That is not your current password.' });
    }

    account.passwordHash = await hashPassword(newPassword);
    await account.save();

    // Every OTHER session goes; this one stays, so the caller is not signed
    // out of the tab they just used. Mirrors staff.controller.js. Sessions are
    // keyed by the same id the token carries, for both identities.
    await Session.updateMany(
      { userId: account._id, isRevoked: false, ...(req.tokenHash ? { tokenHash: { $ne: req.tokenHash } } : {}) },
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
      owners: (await listOwners(req.user.groupId)).map((o) => ({
        _id: o._id, name: o.name || null, title: o.title || 'Owner', email: o.email || null,
        phone: o.phone || null, lastLoginAt: o.lastLoginAt || null, isActive: o.isActive !== false,
      })),
    });
  } catch (err) { next(err); }
}

/**
 * This chain's history, newest first.
 *
 * groupId comes from the token and is applied to EVERY query — `memberId`
 * only narrows within it. A filter that could widen the scope would turn a
 * convenience parameter into a cross-tenant read.
 */
export async function listMyHistory(req, res, next) {
  try {
    const limit = Math.min(Number(req.query?.limit) || 50, 200);
    const q = { groupId: req.user.groupId };
    if (req.query?.memberId) {
      // A malformed id is a 400, not a CastError surfacing as a 500 with
      // Sentry noise on a screen the customer is looking at.
      if (!mongoose.Types.ObjectId.isValid(req.query.memberId)) {
        return res.status(400).json({ error: 'Invalid member id.' });
      }
      q['target.id'] = req.query.memberId;
    }
    // Projected, not raw. `.lean()` with no projection handed the chain owner
    // every field on the row — including `ip`, which for a support action is a
    // RestroBomb engineer's address, and `actor.id`, which for the same row is
    // an internal Admin _id. The whole reason this is a separate collection
    // from the platform AuditLog is that customers read it; shipping our
    // internals inside the payload gives that away again.
    const entries = await ChainAuditLog.find(q)
      .select('-ip -actor.id')
      .sort({ at: -1 })
      .limit(limit)
      .lean();
    res.json({ entries });
  } catch (err) { next(err); }
}

/** The member a chain token names: groupMemberId inside a branch, id in the console. */
function tokenMemberId(req) {
  const id = req.user?.groupMemberId || req.user?.id;
  return id && mongoose.isValidObjectId(String(id)) ? String(id) : null;
}

function isValidSubscription(sub) {
  return !!sub && typeof sub.endpoint === 'string' && /^https:\/\//.test(sub.endpoint)
    && typeof sub.keys?.p256dh === 'string' && !!sub.keys.p256dh
    && typeof sub.keys?.auth === 'string' && !!sub.keys.auth;
}

/**
 * Register THIS device for the caller's web push (bill reminders).
 * memberId and groupId come from the token only; anything in the body naming
 * either is ignored.
 */
export async function subscribeMyPush(req, res, next) {
  try {
    const memberId = tokenMemberId(req);
    const groupId = req.user?.groupId;
    if (!memberId || !groupId) return res.status(403).json({ error: 'Forbidden' });
    const { subscription } = req.body || {};
    if (!isValidSubscription(subscription)) {
      return res.status(400).json({ error: 'A valid push subscription is required.' });
    }
    await saveGroupMemberPushSubscription(groupId, memberId, subscription);
    res.json({ ok: true });
  } catch (err) { next(err); }
}

/** Remove this member's row for one endpoint; other devices and members are untouched. */
export async function unsubscribeMyPush(req, res, next) {
  try {
    const memberId = tokenMemberId(req);
    if (!memberId) return res.status(403).json({ error: 'Forbidden' });
    const endpoint = req.body?.endpoint;
    if (typeof endpoint !== 'string' || !endpoint) {
      return res.status(400).json({ error: 'endpoint is required.' });
    }
    await removeGroupMemberPushSubscriptions(memberId, endpoint);
    res.json({ ok: true });
  } catch (err) { next(err); }
}
