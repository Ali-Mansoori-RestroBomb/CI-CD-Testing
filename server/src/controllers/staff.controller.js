import Staff from '../models/Staff.js';
import CustomRole from '../models/CustomRole.js';
import { sanitizePermissions } from '../config/modules.js';
import Restaurant from '../models/Restaurant.js';
import { hashPassword } from '../services/auth.service.js';
import { getAllowedStaffRoles } from '../config/plans.js';
import { saveOwnerPushSubscription, isPushConfigured, removeOwnerPushSubscriptionsForUser } from '../services/push.service.js';
import Session from '../models/Session.js';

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
    const { email, password, name, role, permissions, customRoleId } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password required' });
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
    const existing = await Staff.findOne({ restaurantId, email: email.trim().toLowerCase() });
    if (existing) {
      return res.status(409).json({ error: 'Email already used for this restaurant' });
    }
    const passwordHash = await hashPassword(password);
    const createdBy = req.user.id;
    const createdByModel = req.user.role === 'owner' ? 'Restaurant' : 'Staff';
    const staff = await Staff.create({
      restaurantId,
      email: email.trim().toLowerCase(),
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
    const { name, role, password, customRoleId, permissions } = req.body || {};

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
    if (roleChanged || passwordChanged) {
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
