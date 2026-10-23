import RestaurantGroup from '../models/RestaurantGroup.js';
import Restaurant from '../models/Restaurant.js';
import Staff, { normalizeStaffPhone } from '../models/Staff.js';
import GroupMember, { BRANCH_GRANT_ROLES } from '../models/GroupMember.js';
import Session from '../models/Session.js';
import { sanitizeGroupPermissions } from '../config/groupModules.js';
import { sanitizePermissions } from '../config/modules.js';
import { GROUP_ROLE_PRESETS } from '../config/groupRoles.js';
import { removeGroupMemberPushSubscriptions } from '../services/push.service.js';
import { hashPassword } from '../services/auth.service.js';
import { record, diffPermissions, diffBranchGrants } from '../services/chainAudit.service.js';
import { createOwnerRow, listOwners, ownerLabel } from '../services/groupOwner.service.js';

function emailRegexExact(raw) {
  const escaped = String(raw).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped}$`, 'i');
}

async function emailTaken(email) {
  const rx = emailRegexExact(email);
  const [r, s] = await Promise.all([
    Restaurant.findOne({ 'owner.email': rx }).select('_id').lean(),
    Staff.findOne({ email: rx }).select('_id').lean(),
  ]);
  return Boolean(r || s);
}

export async function listGroups(req, res, next) {
  try {
    const groups = await RestaurantGroup.find().select('name branches isActive createdAt').lean();
    const owners = await GroupMember.find({ groupId: { $in: groups.map((g) => g._id) }, isOwner: true, isActive: true })
      .select('groupId email phone name').sort({ createdAt: 1, _id: 1 }).lean();
    const byGroup = new Map();
    for (const o of owners) {
      const k = String(o.groupId);
      if (!byGroup.has(k)) byGroup.set(k, []);
      byGroup.get(k).push(o);
    }
    res.json({ groups: groups.map((g) => {
      const own = byGroup.get(String(g._id)) || [];
      return { id: String(g._id), name: g.name, ownerEmail: own[0]?.email || own[0]?.phone || null, ownerName: own[0]?.name || null, ownerCount: own.length, branchCount: g.branches?.length || 0, isActive: g.isActive, createdAt: g.createdAt };
    }) });
  } catch (err) { next(err); }
}

export async function createGroup(req, res, next) {
  try {
    const { name, ownerName, ownerEmail, ownerPhone, password } = req.body;
    if (!name || !ownerName || !ownerEmail || !ownerPhone || !password) return res.status(400).json({ error: 'Missing required fields' });
    if (String(password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
    const email = String(ownerEmail).trim().toLowerCase();
    const phone = normalizeStaffPhone(ownerPhone) || undefined;
    await assertIdentityFree(email, phone);
    const group = await RestaurantGroup.create({ name, createdBy: req.user?.id });
    let owner;
    try {
      owner = await createOwnerRow({ groupId: group._id, name: ownerName, email, phone, passwordHash: await hashPassword(password), createdBy: req.user?.id });
    } catch (err) {
      // No ownerless chain left behind by a failed first owner.
      await RestaurantGroup.deleteOne({ _id: group._id });
      throw err;
    }
    await record(req, { groupId: group._id, action: 'owner.created', target: { type: 'owner', id: owner._id, label: ownerLabel(owner) } });
    res.status(201).json({ id: String(group._id), name: group.name });
  } catch (err) {
    // app.js masks every message in production; answer identity clashes inline.
    if (err?.status >= 400 && err.status < 500) return res.status(err.status).json({ error: err.message });
    next(err);
  }
}

export async function getGroup(req, res, next) {
  try {
    const group = await RestaurantGroup.findById(req.params.id).lean();
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const ids = group.branches.map((b) => b.restaurantId);
    const restos = await Restaurant.find({ _id: { $in: ids } }).select('name city').lean();
    const byId = Object.fromEntries(restos.map((r) => [String(r._id), r]));
    res.json({ id: String(group._id), name: group.name, isActive: group.isActive,
      owners: await listOwners(group._id),
      branches: group.branches.map((b) => ({ restaurantId: String(b.restaurantId), name: byId[String(b.restaurantId)]?.name || 'Unknown', city: byId[String(b.restaurantId)]?.city || null, access: b.access })) });
  } catch (err) { next(err); }
}

export async function updateGroup(req, res, next) {
  try {
    const { name, isActive } = req.body;
    const set = {};
    if (name !== undefined) set.name = name;
    if (isActive !== undefined) set.isActive = !!isActive;
    const group = await RestaurantGroup.findByIdAndUpdate(req.params.id, { $set: set }, { new: true });
    if (!group) return res.status(404).json({ error: 'Group not found' });
    res.json({ id: String(group._id), name: group.name, isActive: group.isActive });
  } catch (err) { next(err); }
}

export async function attachBranch(req, res, next) {
  try {
    const { restaurantId, access } = req.body;
    if (!restaurantId) return res.status(400).json({ error: 'restaurantId required' });
    const resto = await Restaurant.findById(restaurantId).select('groupId').lean();
    if (!resto) return res.status(404).json({ error: 'Restaurant not found' });
    if (resto.groupId) return res.status(409).json({ error: 'Branch already belongs to a group' });
    const group = await RestaurantGroup.findById(req.params.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    if (group.branches.some((b) => String(b.restaurantId) === String(restaurantId))) return res.status(409).json({ error: 'Already attached' });
    group.branches.push({ restaurantId, access: access === 'view' ? 'view' : 'full' });
    await group.save();
    await Restaurant.updateOne({ _id: restaurantId }, { $set: { groupId: group._id } });
    res.json({ ok: true, branchCount: group.branches.length });
  } catch (err) { next(err); }
}

export async function updateBranchAccess(req, res, next) {
  try {
    const { access } = req.body;
    const group = await RestaurantGroup.findById(req.params.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const link = group.branches.find((b) => String(b.restaurantId) === String(req.params.rid));
    if (!link) return res.status(404).json({ error: 'Branch not in group' });
    link.access = access === 'view' ? 'view' : 'full';
    await group.save();
    res.json({ ok: true, access: link.access });
  } catch (err) { next(err); }
}

export async function detachBranch(req, res, next) {
  try {
    const group = await RestaurantGroup.findById(req.params.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    group.branches = group.branches.filter((b) => String(b.restaurantId) !== String(req.params.rid));
    await group.save();
    await Restaurant.updateOne({ _id: req.params.rid, groupId: group._id }, { $set: { groupId: null } });
    res.json({ ok: true, branchCount: group.branches.length });
  } catch (err) { next(err); }
}

/* ────────────────────────── Chain members (C-suite) ────────────────────────── */

/* ────────────────────────── Executive filters ────────────────────────── */

/**
 * The executive surface never sees an owner (spec 2026-10-04 §4.3). Owners have
 * their own superadmin-only routes (groupOwners.controller.js). Without this
 * filter, owner A could reset owner B's password through /group/members/:mid —
 * an account takeover between peers. 404, not 403, so the response does not
 * reveal which tier an id belongs to.
 */
export const EXECUTIVES_ONLY = { isOwner: { $ne: true } };

/**
 * Turn a request body into a storable member.
 *
 * Presets are SEEDS: if the admin also sent explicit ticks, those win, because
 * they were chosen deliberately on the screen in front of them.
 *
 * Exported for testing — the rule that must never regress is that an unknown
 * key is dropped rather than stored. A stored key that governs nothing would
 * make the audit screen lie.
 */
export function buildMemberPayload(body, groupId) {
  const preset = GROUP_ROLE_PRESETS[body.preset] || null;

  // "The admin sent a list" and "the admin sent nothing" are different answers,
  // and sanitize* collapses both to undefined (it returns undefined for an
  // empty result). Falling back to the preset on an EXPLICIT empty list meant
  // setting every module to None silently granted the whole preset instead —
  // the admin would believe they had created a locked-down executive who in
  // fact held everything. Decide on the raw body, before sanitising.
  const sentGroupPerms = Array.isArray(body.permissions);
  const permissions = sentGroupPerms
    ? (sanitizeGroupPermissions(body.permissions) ?? [])
    : (preset ? (sanitizeGroupPermissions(preset.permissions) ?? []) : []);

  const branches = (body.branches || []).map((b) => {
    const sentBranchPerms = Array.isArray(b.permissions);
    // Whitelisted here, not left to the schema enum. Mongoose skips validators
    // on findOneAndUpdate unless asked, so an unchecked role reached the
    // database on PATCH — and a branch grant naming a PLATFORM role like
    // 'root' turns enterBranch into a superadmin token that session revocation
    // cannot kill. Anything unrecognised falls back to 'custom', the most
    // restricted option, rather than being rejected loudly: the picker cannot
    // produce a bad value, so one arriving means a hand-made request.
    const requested = String(b.role || preset?.branchRole || 'custom');
    const role = BRANCH_GRANT_ROLES.includes(requested) ? requested : 'custom';
    return {
      restaurantId: b.restaurantId,
      role,
      permissions: sentBranchPerms
        ? (sanitizePermissions(b.permissions) ?? [])
        : (preset ? (sanitizePermissions(preset.branchPermissions) ?? []) : []),
      access: b.access === 'view' ? 'view' : 'full',
    };
  });

  return {
    groupId,
    name: body.name,
    email: body.email ? String(body.email).toLowerCase().trim() : undefined,
    // Canonical here, not just in the model's setter: assertIdentityFree
    // queries Staff and GroupMember with THIS value, and "+91 98765 43210"
    // would not match a stored "9876543210" — so a raw phone would sail past
    // the collision check and then be saved in the very form it collides with.
    phone: normalizeStaffPhone(body.phone) || undefined,
    title: body.title || preset?.title,
    permissions,
    branches,
  };
}

/**
 * Narrow a complete payload down to the fields the request actually sent.
 *
 * buildMemberPayload always returns a WHOLE member, defaulting `permissions`
 * to `[]`. $set-ing that on a PATCH would silently strip an executive's ticks
 * whenever the body omitted them — renaming a CFO would quietly revoke their
 * access to the books. `groupId` is never writable: a member cannot be moved
 * to another chain by editing them.
 */
export function pickProvided(body, payload) {
  const update = {};
  if ('name' in body) update.name = payload.name;
  if ('email' in body) update.email = payload.email;
  if ('phone' in body) update.phone = payload.phone;
  if ('title' in body || 'preset' in body) update.title = payload.title;
  if ('permissions' in body || 'preset' in body) update.permissions = payload.permissions;
  if ('branches' in body) update.branches = payload.branches;
  return update;
}

/**
 * Chain logins must not collide with branch logins, or the resolver in
 * auth.controller.js becomes ambiguous about who is signing in.
 *
 * Reuses this file's `emailTaken` (restaurant owners and staff) and checks every
 * GroupMember, owners included — do not write a second copy of that query.
 */
export async function assertIdentityFree(email, phone, excludeId = null) {
  if (email && (await emailTaken(email))) {
    const err = new Error('That email is already used by another account.');
    err.status = 409;
    throw err;
  }

  const or = [];
  if (email) or.push({ email });
  if (phone) or.push({ phone });
  if (!or.length) return;

  const clash = await GroupMember.findOne({
    $or: or,
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  }).select('_id').lean();

  if (clash) {
    const err = new Error('That email or phone is already used by another chain member.');
    err.status = 409;
    throw err;
  }

  if (phone) {
    const staffClash = await Staff.findOne({ phone }).select('_id').lean();
    if (staffClash) {
      const err = new Error('That phone is already used by a branch team member.');
      err.status = 409;
      throw err;
    }
  }
}

export async function listMembers(req, res, next) {
  try {
    const members = await GroupMember.find({ groupId: req.params.id, ...EXECUTIVES_ONLY })
      .select('-passwordHash -otpCode -otpExpiresAt -otpAttempts -otpLockedUntil')
      .lean();
    res.json({ members });
  } catch (err) { next(err); }
}

export async function createMember(req, res, next) {
  try {
    const payload = buildMemberPayload(req.body, req.params.id);
    await assertIdentityFree(payload.email, payload.phone);
    const password = req.body.password;
    if (!password || String(password).length < 8) {
      return res.status(400).json({ error: 'A password of at least 8 characters is required.' });
    }
    payload.passwordHash = await hashPassword(password);
    payload.createdBy = req.user?.id;
    payload.isOwner = false; // never from the body
    const member = await GroupMember.create(payload);
    await record(req, {
      groupId: req.params.id,
      action: 'member.created',
      target: { type: 'member', id: member._id, label: `${member.name || member.email}${member.title ? ` (${member.title})` : ''}` },
      // Branch grants at creation counted for nothing here, so the BIGGEST
      // grant event carried the least detail — a CFO created with full access
      // and `cash` on a branch recorded only their chain ticks, while a later
      // widening of that same grant was recorded in full.
      changes: (() => {
        const perms = diffPermissions(undefined, member.permissions);
        const branches = diffBranchGrants(undefined, member.branches);
        if (!perms && !branches) return undefined;
        return { ...(perms || {}), ...(branches ? { branches } : {}) };
      })(),
    });
    res.status(201).json({ member: { ...member.toObject(), passwordHash: undefined } });
  } catch (err) { next(err); }
}

/**
 * Kill every live session this member holds.
 *
 * `isActive: false` is only read at LOGIN. Without this, a deactivated
 * executive keeps their existing JWT — and every power it carries — until it
 * expires. Staff has done this on deactivate, role change, permission change
 * and password reset for exactly this reason (staff.controller.js); chain
 * members were the one identity that did not.
 *
 * Keyed on userId alone: a member's console session is stored under
 * userModel 'RestaurantGroup' and their branch session under 'Restaurant', so
 * filtering by model would leave one of the two alive. The member's _id is
 * theirs alone, so it cannot over-match.
 */
export async function revokeMemberSessions(memberId) {
  await Session.updateMany(
    { userId: memberId, isRevoked: false },
    { $set: { isRevoked: true, revokedAt: new Date() } }
  );
}

export async function updateMember(req, res, next) {
  try {
    const payload = buildMemberPayload(req.body, req.params.id);
    await assertIdentityFree(payload.email, payload.phone, req.params.mid);
    const update = pickProvided(req.body, payload);

    // Read before writing: the diff needs the previous tick list, and
    // findOneAndUpdate with { new: true } has already discarded it.
    // Only when a diff will actually be computed. An edit that touches neither
    // access field — a rename — needs no pre-image, and this read otherwise
    // fired on every 404 path too.
    const needsDiff = 'permissions' in update || 'branches' in update;
    const existing = needsDiff
      ? await GroupMember.findOne({ _id: req.params.mid, groupId: req.params.id, ...EXECUTIVES_ONLY })
          .select('permissions branches name email title').lean()
      : null;

    const member = await GroupMember.findOneAndUpdate(
      { _id: req.params.mid, groupId: req.params.id, ...EXECUTIVES_ONLY },
      { $set: update },
      // runValidators because Mongoose skips schema validators on update by
      // default — that is how a branch grant naming a platform role reached
      // the database. buildMemberPayload whitelists it too; this is the second
      // layer, so a future write path that skips the builder still fails.
      { new: true, runValidators: true }
    ).select('-passwordHash');
    if (!member) return res.status(404).json({ error: 'Member not found' });

    // Only when the edit actually moved access. A rename should not sign
    // someone out mid-shift, but a narrowed tick list must bite immediately —
    // the whole point of narrowing is usually that it is now urgent.
    if ('permissions' in update || 'branches' in update) {
      await revokeMemberSessions(member._id);
    }

    await record(req, {
      groupId: req.params.id,
      action: 'member.updated',
      target: { type: 'member', id: member._id, label: `${member.name || member.email}${member.title ? ` (${member.title})` : ''}` },
      // Both halves of "access", because both are. Widening a branch grant
      // from view to full and adding `cash` inside it used to record NOTHING —
      // a row identical to a rename, for a change that lets someone spend
      // money. Each half is undefined when it did not move, so a genuine
      // rename still records no access change at all.
      changes: needsDiff
        ? (() => {
            const perms = 'permissions' in update
              ? diffPermissions(existing?.permissions, member.permissions) : undefined;
            const branches = 'branches' in update
              ? diffBranchGrants(existing?.branches, member.branches) : undefined;
            if (!perms && !branches) return undefined;
            return { ...(perms || {}), ...(branches ? { branches } : {}) };
          })()
        : undefined,
    });

    res.json({ member });
  } catch (err) { next(err); }
}

export async function deactivateMember(req, res, next) {
  try {
    // Deactivate, never destroy — the audit trail on their past actions must
    // keep resolving to a name.
    const member = await GroupMember.findOneAndUpdate(
      { _id: req.params.mid, groupId: req.params.id, ...EXECUTIVES_ONLY },
      { $set: { isActive: false, deactivatedAt: new Date() } },
      { new: true }
    ).select('-passwordHash');
    if (!member) return res.status(404).json({ error: 'Member not found' });
    await record(req, {
      groupId: req.params.id,
      action: 'member.deactivated',
      target: { type: 'member', id: member._id, label: `${member.name || member.email}${member.title ? ` (${member.title})` : ''}` },
    });
    await revokeMemberSessions(member._id);
    // Best-effort: a deactivated member must stop receiving bill reminders, but a
    // cleanup failure must not turn a completed deactivation into an error.
    await removeGroupMemberPushSubscriptions(member._id)
      .catch((e) => console.error('[push] could not remove subscriptions for deactivated member', String(member._id), e.message));
    res.json({ member });
  } catch (err) { next(err); }
}

export async function reactivateMember(req, res, next) {
  try {
    const member = await GroupMember.findOneAndUpdate(
      { _id: req.params.mid, groupId: req.params.id, ...EXECUTIVES_ONLY },
      { $set: { isActive: true, deactivatedAt: null } },
      { new: true }
    ).select('-passwordHash');
    if (!member) return res.status(404).json({ error: 'Member not found' });
    await record(req, {
      groupId: req.params.id,
      action: 'member.reactivated',
      target: { type: 'member', id: member._id, label: `${member.name || member.email}${member.title ? ` (${member.title})` : ''}` },
    });
    // Sessions are deliberately NOT restored. They were revoked when the
    // member was deactivated, and a revoked session should stay revoked — a
    // token that was deliberately killed must not come back to life. The
    // member signs in again.
    res.json({ member });
  } catch (err) { next(err); }
}

/**
 * Seed data for the "start from a preset" dropdown on the member editor.
 *
 * Presets stay server-side so the client can never drift from what the
 * server would actually accept — the editor calls this to fetch the tick
 * list rather than hard-coding a copy of GROUP_ROLE_PRESETS.
 */
export async function getRolePreset(req, res) {
  const preset = GROUP_ROLE_PRESETS[req.params.key];
  if (!preset) return res.status(404).json({ error: 'Unknown role preset' });
  res.json(preset);
}

export async function resetMemberPassword(req, res, next) {
  try {
    const password = req.body.password;
    if (!password || String(password).length < 8) {
      return res.status(400).json({ error: 'A password of at least 8 characters is required.' });
    }
    const member = await GroupMember.findOneAndUpdate(
      { _id: req.params.mid, groupId: req.params.id, ...EXECUTIVES_ONLY },
      { $set: { passwordHash: await hashPassword(password) } },
      { new: true }
    ).select('-passwordHash');
    if (!member) return res.status(404).json({ error: 'Member not found' });
    await record(req, {
      groupId: req.params.id,
      action: 'member.password_reset',
      target: { type: 'member', id: member._id, label: `${member.name || member.email}${member.title ? ` (${member.title})` : ''}` },
    });
    // A password reset is usually a response to a compromise. Leaving the old
    // sessions alive would keep the attacker signed in.
    await revokeMemberSessions(member._id);
    res.json({ ok: true });
  } catch (err) { next(err); }
}
