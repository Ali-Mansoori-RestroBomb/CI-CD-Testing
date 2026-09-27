import Staff, { normalizeStaffPhone } from '../models/Staff.js';
import GroupMember from '../models/GroupMember.js';
import CustomRole from '../models/CustomRole.js';
import { sanitizePermissions } from '../config/modules.js';
import Restaurant from '../models/Restaurant.js';
import { hashPassword } from '../services/auth.service.js';
import { getAllowedStaffRoles } from '../config/plans.js';
import { saveOwnerPushSubscription, isPushConfigured, removeOwnerPushSubscriptionsForUser } from '../services/push.service.js';
import Session from '../models/Session.js';
import StaffEmployment from '../models/StaffEmployment.js';
import { businessDateIST } from '../services/drawerClose.service.js';

/**
 * Roles only an owner may hand out — and, it follows, only an owner may touch.
 *
 * A manager is blocked from CREATING a manager or an accountant, but nothing
 * stopped them editing an existing one: resetting an accountant's password and
 * signing in as them handed a manager the P&L they were refused at creation.
 * Deleting one had the same hole. Editing yourself is always allowed.
 */
const OWNER_ONLY_ROLES = ['manager', 'accountant'];

function assertSeniorityOver(req, staff, verb) {
  if (req.user.role === 'owner') return null;
  if (String(staff._id) === String(req.user.id)) return null;
  if (!OWNER_ONLY_ROLES.includes(staff.role)) return null;
  return `Only the owner can ${verb} a ${staff.role}`;
}

/** Shape-check for an id arriving from the client, before it reaches a query. */
const OBJECT_ID_RE = /^[a-f\d]{24}$/i;

/**
 * Are these two restaurants branches of the same chain?
 *
 * Both must carry the SAME non-null groupId. A null groupId on either side is
 * not a match — otherwise every ungrouped restaurant would count as a sibling
 * of every other, which is precisely the cross-tenant hole to avoid.
 */
async function inSameChain(restaurantIdA, restaurantIdB) {
  if (String(restaurantIdA) === String(restaurantIdB)) return false;
  const [a, b] = await Promise.all([
    Restaurant.findById(restaurantIdA).select('groupId').lean(),
    Restaurant.findById(restaurantIdB).select('groupId').lean(),
  ]);
  return !!(a?.groupId && b?.groupId && String(a.groupId) === String(b.groupId));
}

/**
 * Is either identity already spoken for by a LIVE account anywhere?
 *
 * Uniqueness is global now — one live account per phone, one per email. The old
 * per-restaurant check let the same person be created twice when they moved
 * branches, and then neither identity identified them at sign-in.
 *
 * @returns {Promise<object|null>} the account holding it, or null
 */
async function findIdentityClash({ email, phone, excludeId } = {}) {
  const or = [];
  if (email) or.push({ email });
  if (phone) or.push({ phone });
  if (!or.length) return null;

  // Chain executives share this identity space: the login resolver in
  // auth.controller.js tries Staff before GroupMember, so a branch account
  // created on an executive's email would shadow them out of their own chain
  // console. groupAdmin.controller.js already refuses the reverse; without
  // this the guard only held in one direction.
  const [staff, member] = await Promise.all([
    Staff.findOne({
      $or: or,
      isActive: { $ne: false },
      ...(excludeId ? { _id: { $ne: excludeId } } : {}),
    }).lean(),
    GroupMember.findOne({ $or: or, isActive: { $ne: false } }).select('_id name email phone').lean(),
  ]);
  return staff || member;
}

/**
 * What to tell an owner whose new member's phone or email is already in use.
 *
 * Naming the branch is only safe inside the owner's OWN chain. Telling them an
 * unrelated merchant employs this number would leak that merchant's staffing to
 * a business with no relationship to them, so across chains it stays anonymous.
 */
async function identityClashBody(clash, restaurantId) {
  if (String(clash.restaurantId) === String(restaurantId)) {
    return { error: 'Someone at this restaurant already uses that phone or email' };
  }
  if (await inSameChain(restaurantId, clash.restaurantId)) {
    const branch = await Restaurant.findById(clash.restaurantId).select('name').lean();
    return {
      error: `${clash.name || 'This person'} already works at ${branch?.name || 'another branch'}. Transfer them instead of creating a second account.`,
      code: 'STAFF_IN_CHAIN',
      transferFrom: { staffId: String(clash._id), branchName: branch?.name || null },
    };
  }
  return { error: 'That phone or email is already in use.' };
}

function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

export async function list(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const staff = await Staff.find({ restaurantId })
      .select('-passwordHash')
      .sort({ createdAt: -1 })
      .lean();
    res.json(staff);
  } catch (err) {
    next(err);
  }
}

export async function listNames(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const staff = await Staff.find({ restaurantId, isActive: { $ne: false } }).select('name role').sort({ name: 1 }).lean();
    res.json(staff.map((s) => ({ _id: s._id, name: s.name, role: s.role })));
  } catch (err) {
    next(err);
  }
}

export async function create(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const restaurant = await Restaurant.findById(restaurantId).select('plan').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    const allowedRoles = getAllowedStaffRoles(restaurant);
    const { email, password, name, role, permissions, customRoleId, phone } = req.body || {};
    const emailClean = String(email ?? '').trim().toLowerCase() || undefined;
    const phoneClean = normalizeStaffPhone(phone) || undefined;
    // Either identity alone is enough. Requiring an email pushed owners into
    // inventing addresses for staff who have none, and those invented addresses
    // are what collide between stores.
    if (!emailClean && !phoneClean) {
      return res.status(400).json({ error: 'A phone number or an email is required' });
    }
    if (phoneClean && phoneClean.length < 10) {
      return res.status(400).json({ error: 'Enter a valid 10-digit phone number' });
    }
    if (!password) {
      return res.status(400).json({ error: 'Password required' });
    }
    // The same floor updateStaff enforces. Without it here a member could be
    // created with a one-character password that they could then never change
    // to anything equally short — a rule that only applied to edits.
    if (String(password).length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }
    // A role preset supplies both the base role and the permissions (#28).
    let preset = null;
    if (customRoleId) {
      preset = await CustomRole.findOne({ _id: customRoleId, restaurantId }).lean();
      if (!preset) return res.status(400).json({ error: 'Role preset not found' });
    }
    const effectiveRole = preset ? preset.baseRole : role;
    // 'custom' inherits nothing, so it is not gated by the plan's role list.
    if (effectiveRole !== 'custom' && !allowedRoles.includes(effectiveRole)) {
      return res.status(400).json({
        error: `Role must be one of: ${allowedRoles.join(', ')}. Starter plan allows kitchen and manager only.`,
      });
    }
    // The preset's base role is checked too — otherwise a manager could mint a
    // manager by picking a preset built on one.
    if (effectiveRole === 'manager' && req.user.role !== 'owner') {
      return res.status(403).json({ error: 'Only owner can create a manager' });
    }
    if (effectiveRole === 'accountant' && req.user.role !== 'owner') {
      return res.status(403).json({ error: 'Only owner can create an accountant' });
    }
    const taken = await findIdentityClash({ email: emailClean, phone: phoneClean });
    if (taken) {
      return res.status(409).json(await identityClashBody(taken, restaurantId));
    }
    const passwordHash = await hashPassword(password);
    const createdBy = req.user.id;
    const createdByModel = req.user.role === 'owner' ? 'Restaurant' : 'Staff';
    const staff = await Staff.create({
      restaurantId,
      email: emailClean,
      phone: phoneClean,
      passwordHash,
      name: name ? String(name).trim().slice(0, 200) : undefined,
      role: effectiveRole,
      customRoleId: preset?._id || null,
      // Module ticks (#28). Absent = the preset's, or the role's usual access.
      permissions: sanitizePermissions(permissions),
      createdBy,
      createdByModel,
    });
    const out = staff.toObject();
    delete out.passwordHash;
    res.status(201).json(out);
  } catch (err) {
    next(err);
  }
}

/**
 * GET /restaurants/:restaurantId/staff/transfer-targets
 *
 * The sibling branches a member can be moved to. Empty for a restaurant that is
 * not part of a chain, which is how the client knows to hide the whole action.
 */
export async function transferTargets(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const me = await Restaurant.findById(restaurantId).select('groupId').lean();
    if (!me?.groupId) return res.json([]);
    const siblings = await Restaurant.find({ groupId: me.groupId, _id: { $ne: me._id } })
      .select('name')
      .sort({ name: 1 })
      .lean();
    res.json(siblings.map((s) => ({ _id: s._id, name: s.name })));
  } catch (err) {
    next(err);
  }
}

/**
 * POST /restaurants/:restaurantId/staff/:staffId/transfer  { toRestaurantId }
 *
 * Move a team member to another branch of the same chain.
 *
 * A move, not a copy: one person keeps one account, so their email still
 * identifies them at sign-in. Access to the old branch ends the moment this
 * saves — which is why the sessions have to go with it, since the branch is
 * baked into their token.
 *
 * Their history stays where it happened. Orders keep the staff id they were
 * punched with (and denormalise the name alongside it), so the old branch's
 * reports are unaffected by the move.
 */
export async function transfer(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { staffId } = req.params;
    const { toRestaurantId } = req.body || {};

    if (!OBJECT_ID_RE.test(String(toRestaurantId || ''))) {
      return res.status(400).json({ error: 'toRestaurantId required' });
    }
    if (String(toRestaurantId) === String(restaurantId)) {
      return res.status(400).json({ error: 'That is the branch they are already at' });
    }

    const staff = await Staff.findOne({ _id: staffId, restaurantId });
    if (!staff) return res.status(404).json({ error: 'Team member not found' });

    const denied = assertSeniorityOver(req, staff, 'transfer');
    if (denied) return res.status(403).json({ error: denied });

    // The only branches reachable from here are siblings in the same chain.
    // Without this an owner could move staff into any restaurant on the
    // platform by guessing an id.
    if (!(await inSameChain(restaurantId, toRestaurantId))) {
      return res.status(403).json({ error: 'That branch is not part of your chain' });
    }

    const target = await Restaurant.findById(toRestaurantId).select('name plan').lean();
    if (!target) return res.status(404).json({ error: 'Branch not found' });

    // The destination's plan decides which roles may exist there — a supervisor
    // moving into a starter branch would otherwise land in a role that branch
    // cannot create, and could not be edited back out of.
    const allowedRoles = getAllowedStaffRoles(target);
    if (staff.role !== 'custom' && !allowedRoles.includes(staff.role)) {
      return res.status(400).json({
        error: `${target.name} is on a plan that does not allow the ${staff.role} role. Change their role first, or upgrade that branch.`,
      });
    }

    // Belt and braces against the partial unique indexes — a clearer message
    // than the duplicate-key error the write would otherwise raise.
    const clash = await findIdentityClash({
      email: staff.email,
      phone: staff.phone,
      excludeId: staff._id,
    });
    if (clash) {
      return res.status(409).json({ error: 'That phone or email already has a live account elsewhere.' });
    }

    const fromId = staff.restaurantId;
    staff.restaurantId = toRestaurantId;
    // Role presets belong to one restaurant, so the link is meaningless at the
    // destination. They keep the base role they were already on; the receiving
    // owner re-assigns a preset there if they want one. Module ticks are
    // generic keys and travel with them.
    staff.customRoleId = null;
    await staff.save();

    await Session.updateMany(
      { userId: staff._id, userModel: 'Staff', isRevoked: false },
      { $set: { isRevoked: true, revokedAt: new Date() } }
    );

    const out = staff.toObject();
    delete out.passwordHash;
    res.json({ ...out, transferredFrom: String(fromId), transferredTo: { _id: String(toRestaurantId), name: target.name } });
  } catch (err) {
    next(err);
  }
}

export async function pushSubscribe(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const subscription = req.body?.subscription;
    if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
      return res.status(400).json({ error: 'subscription with endpoint and keys (p256dh, auth) required' });
    }
    if (!isPushConfigured()) return res.status(503).json({ error: 'Push notifications not configured' });
    await saveOwnerPushSubscription(restaurantId, req.user.id, subscription, req.user.role || null);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function pushUnsubscribe(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    await removeOwnerPushSubscriptionsForUser(restaurantId, req.user.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function remove(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { staffId } = req.params;
    const staff = await Staff.findOne({ _id: staffId, restaurantId });
    if (!staff) {
      return res.status(404).json({ error: 'Staff not found' });
    }
    if (req.user.role !== 'owner' && req.user.id === staffId) {
      return res.status(400).json({ error: 'Cannot delete yourself' });
    }
    const denied = assertSeniorityOver(req, staff, 'remove');
    if (denied) return res.status(403).json({ error: denied });
    // HR outlives the login. The person's StaffEmployment (and every
    // attendance row and pay line that hangs off it) is not deleted with the
    // Staff doc — that is history payroll still owes on. But once the Staff
    // doc is gone the People page can no longer show them, so `exitedOn` could
    // never be recorded there: they stayed "employed" indefinitely, and every
    // HR screen could only name them by id (BUG-022/023). Record both facts
    // now, while the name is still readable. Today stays INCLUSIVE — if they
    // worked this morning, today's register keeps their row (additive-only);
    // from tomorrow they are off every register. An exit already on file that
    // is earlier than today is the owner's own record and is left alone.
    // Same business-date call as the attendance register (no offset — see
    // CLAUDE.md on businessDateIST in selfMark), so "today" means one day.
    const exitDay = new Date(businessDateIST(new Date()));
    await StaffEmployment.updateOne(
      { restaurantId, staffId: staff._id },
      { $set: { formerName: staff.name || '' } }
    );
    await StaffEmployment.updateOne(
      { restaurantId, staffId: staff._id, $or: [{ exitedOn: null }, { exitedOn: { $gt: exitDay } }] },
      { $set: { exitedOn: exitDay, exitReason: 'Removed from the team' } }
    );
    await Staff.deleteOne({ _id: staffId, restaurantId });
    // `authenticate` only ever checks the Session row — it never re-reads the
    // Staff document — so deleting the record on its own leaves a removed
    // member signed in until their token expires. Every other write path here
    // (deactivate, role change, permission change) already revokes; this one
    // is the reason someone can be fired and still be holding the till.
    await Session.updateMany(
      { userId: staff._id, userModel: 'Staff', isRevoked: false },
      { $set: { isRevoked: true, revokedAt: new Date() } }
    );
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

export async function deactivateStaff(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { staffId } = req.params;

    const staff = await Staff.findOne({ _id: staffId, restaurantId });
    if (!staff) return res.status(404).json({ error: 'Staff not found' });
    if (!staff.isActive) return res.status(400).json({ error: 'Staff already deactivated' });

    staff.isActive = false;
    staff.deactivatedAt = new Date();
    await staff.save();

    // Revoke all active sessions for this staff member
    await Session.updateMany(
      { userId: staff._id, isRevoked: false },
      { isRevoked: true, revokedAt: new Date() }
    );

    const out = staff.toObject();
    delete out.passwordHash;
    res.json(out);
  } catch (err) {
    next(err);
  }
}

export async function reactivateStaff(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { staffId } = req.params;

    const staff = await Staff.findOne({ _id: staffId, restaurantId });
    if (!staff) return res.status(404).json({ error: 'Staff not found' });
    if (staff.isActive !== false) return res.status(400).json({ error: 'Staff is already active' });

    staff.isActive = true;
    staff.deactivatedAt = null;
    await staff.save();

    const out = staff.toObject();
    delete out.passwordHash;
    res.json(out);
  } catch (err) {
    next(err);
  }
}


/**
 * PATCH /restaurants/:restaurantId/staff/:staffId/permissions
 *
 * Narrow (or restore) what one team member can reach (#28). Owner only —
 * letting a manager edit access would let them widen their own.
 *
 * Existing sessions are revoked so a narrowing bites immediately. Without that
 * a removed module stays reachable until the token happens to expire, which is
 * exactly when it matters least.
 */
export async function updatePermissions(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { staffId } = req.params;
    const { permissions } = req.body || {};
    if (permissions !== null && !Array.isArray(permissions)) {
      return res.status(400).json({ error: 'permissions must be an array (or null to restore full role access)' });
    }
    const clean = permissions === null ? undefined : sanitizePermissions(permissions);

    const staff = await Staff.findOne({ _id: staffId, restaurantId });
    if (!staff) return res.status(404).json({ error: 'Team member not found' });

    staff.permissions = clean;
    await staff.save();

    // Force a fresh token on next sign-in — see the note above.
    await Session.updateMany(
      { userId: staff._id, userModel: 'Staff', isRevoked: false },
      { $set: { isRevoked: true, revokedAt: new Date() } }
    );

    const out = staff.toObject();
    delete out.passwordHash;
    res.json(out);
  } catch (err) {
    next(err);
  }
}


/**
 * PATCH /restaurants/:restaurantId/staff/:staffId
 *
 * Edit a team member: display name, role, and password reset. Email is the
 * login identity and is deliberately NOT editable — changing it silently would
 * lock the member out with no way to tell which address now works.
 *
 * Role changes revoke sessions: the role is baked into the JWT, so without this
 * a demoted member would keep their old powers until the token expired.
 */
export async function updateStaff(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { staffId } = req.params;
    const { name, role, password, customRoleId, permissions, phone } = req.body || {};

    const staff = await Staff.findOne({ _id: staffId, restaurantId });
    if (!staff) return res.status(404).json({ error: 'Team member not found' });

    const denied = assertSeniorityOver(req, staff, 'edit');
    if (denied) return res.status(403).json({ error: denied });

    let roleChanged = false;

    // Switching to (or off) a role preset (#28). null clears the link.
    if (customRoleId !== undefined) {
      if (customRoleId) {
        const preset = await CustomRole.findOne({ _id: customRoleId, restaurantId }).lean();
        if (!preset) return res.status(400).json({ error: 'Role preset not found' });
        if ((preset.baseRole === 'manager' || preset.baseRole === 'accountant') && req.user.role !== 'owner') {
          return res.status(403).json({ error: `Only owner can assign the ${preset.baseRole} role` });
        }
        if (String(staff.customRoleId || '') !== String(preset._id)) roleChanged = true;
        staff.customRoleId = preset._id;
        staff.role = preset.baseRole;
        // A preset and a per-member override would fight. The preset wins on
        // assignment; the override can be re-applied from the Access panel.
        staff.permissions = undefined;
      } else if (staff.customRoleId) {
        staff.customRoleId = null;
        roleChanged = true;
      }
    }

    // A preset dictates the base role, so a bare `role` alongside one is a
    // contradiction. Silently ignoring it returned 200 with nothing changed,
    // which reads as a save that worked.
    if (role !== undefined && role !== staff.role && staff.customRoleId) {
      return res.status(400).json({
        error: 'This member is on a role preset, which sets their role. Move them off it first.',
      });
    }

    if (role !== undefined && role !== staff.role && !staff.customRoleId) {
      const restaurant = await Restaurant.findById(restaurantId).select('plan').lean();
      const allowedRoles = getAllowedStaffRoles(restaurant);
      if (!allowedRoles.includes(role)) {
        return res.status(400).json({ error: `Role must be one of: ${allowedRoles.join(', ')}` });
      }
      // Same restriction as creation — a manager must not be able to mint
      // another manager (or an accountant) by editing an existing member.
      if ((role === 'manager' || role === 'accountant') && req.user.role !== 'owner') {
        return res.status(403).json({ error: `Only owner can assign the ${role} role` });
      }
      staff.role = role;
      roleChanged = true;
    }

    if (name !== undefined) staff.name = String(name).trim().slice(0, 200) || undefined;

    // Phone IS editable, unlike email. Every member who predates it has none,
    // so an owner has to be able to add one — and the same argument that keeps
    // email frozen (it is how they sign in) is why changing a phone revokes
    // their sessions below.
    let identityChanged = false;
    if (phone !== undefined) {
      const next = normalizeStaffPhone(phone) || undefined;
      if (next && next.length < 10) {
        return res.status(400).json({ error: 'Enter a valid 10-digit phone number' });
      }
      if (!next && !staff.email) {
        return res.status(400).json({
          error: 'They sign in with this number — give them an email first, or keep the phone.',
        });
      }
      if (next !== staff.phone) {
        if (next) {
          const clash = await findIdentityClash({ phone: next, excludeId: staff._id });
          if (clash) return res.status(409).json(await identityClashBody(clash, restaurantId));
        }
        staff.phone = next;
        identityChanged = true;
      }
    }

    // Access edited alongside the role, so Edit is one save rather than two
    // screens. null clears any override back to the role default.
    if (permissions !== undefined && !customRoleId) {
      if (permissions !== null && !Array.isArray(permissions)) {
        return res.status(400).json({ error: 'permissions must be an array (or null for the role default)' });
      }
      const next = permissions === null ? undefined : sanitizePermissions(permissions);
      const changed = JSON.stringify(staff.permissions || null) !== JSON.stringify(next || null);
      staff.permissions = next;
      if (changed) roleChanged = true;   // reuse the revoke path below
    }

    let passwordChanged = false;
    if (password) {
      if (String(password).length < 8) {
        return res.status(400).json({ error: 'Password must be at least 8 characters' });
      }
      staff.passwordHash = await hashPassword(String(password));
      passwordChanged = true;
    }

    await staff.save();

    // The role rides in the JWT, so a demotion must invalidate the old token.
    if (roleChanged || passwordChanged || identityChanged) {
      await Session.updateMany(
        { userId: staff._id, userModel: 'Staff', isRevoked: false },
        { $set: { isRevoked: true, revokedAt: new Date() } }
      );
    }

    const out = staff.toObject();
    delete out.passwordHash;
    res.json(out);
  } catch (err) {
    next(err);
  }
}
