import mongoose from 'mongoose';
import CustomRole from '../models/CustomRole.js';
import Staff from '../models/Staff.js';
import Session from '../models/Session.js';
import Restaurant from '../models/Restaurant.js';
import { getAllowedStaffRoles } from '../config/plans.js';
import { sanitizePermissions } from '../config/modules.js';

/** Same cross-tenant guard staff.controller.js uses: the URL id must be yours. */
function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

/**
 * Owner-built role presets (#28).
 *
 * A preset is a base role plus a set of module permissions. Members LINK to it
 * rather than copying it, so editing the preset updates everyone on it — which
 * is what "role" means to anyone who has used one before. Copying would leave
 * an owner editing a role and wondering why nobody's access changed.
 */

/** Sign out everyone on this preset, so an access change bites immediately. */
async function revokeSessionsForRole(restaurantId, roleId) {
  const members = await Staff.find({ restaurantId, customRoleId: roleId }).select('_id').lean();
  if (!members.length) return 0;
  await Session.updateMany(
    { userId: { $in: members.map((m) => m._id) }, userModel: 'Staff', isRevoked: false },
    { $set: { isRevoked: true, revokedAt: new Date() } }
  );
  return members.length;
}

export async function listCustomRoles(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const roles = await CustomRole.find({ restaurantId }).sort({ name: 1 }).lean();
    // How many members each preset covers — an owner about to edit or delete
    // one needs to know how many people it moves.
    const counts = await Staff.aggregate([
      { $match: { restaurantId: new mongoose.Types.ObjectId(restaurantId), customRoleId: { $ne: null } } },
      { $group: { _id: '$customRoleId', n: { $sum: 1 } } },
    ]);
    const byId = Object.fromEntries(counts.map((c) => [String(c._id), c.n]));
    res.json(roles.map((r) => ({ ...r, memberCount: byId[String(r._id)] || 0 })));
  } catch (err) {
    next(err);
  }
}

export async function createCustomRole(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { name, baseRole, permissions } = req.body || {};

    const clean = String(name ?? '').trim();
    if (!clean) return res.status(400).json({ error: 'Role name is required' });

    const restaurant = await Restaurant.findById(restaurantId).select('plan').lean();
    // 'custom' is always available: it inherits nothing, so no plan tier can be
    // widened by choosing it.
    const allowed = [...getAllowedStaffRoles(restaurant), 'custom'];
    if (!allowed.includes(baseRole)) {
      return res.status(400).json({ error: `Base role must be one of: ${allowed.join(', ')}` });
    }
    if (baseRole === 'custom' && !(sanitizePermissions(permissions) || []).length) {
      return res.status(400).json({
        error: 'A from-scratch role grants nothing until you give it at least one area',
      });
    }

    const existing = await CustomRole.findOne({ restaurantId, name: clean });
    if (existing) return res.status(409).json({ error: 'A role with that name already exists' });

    const role = await CustomRole.create({
      restaurantId,
      name: clean,
      baseRole,
      permissions: sanitizePermissions(permissions) || [],
      createdBy: req.user.id,
    });
    res.status(201).json({ ...role.toObject(), memberCount: 0 });
  } catch (err) {
    next(err);
  }
}

export async function updateCustomRole(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { roleId } = req.params;
    const { name, baseRole, permissions } = req.body || {};

    const role = await CustomRole.findOne({ _id: roleId, restaurantId });
    if (!role) return res.status(404).json({ error: 'Role not found' });

    if (name !== undefined) {
      const clean = String(name).trim();
      if (!clean) return res.status(400).json({ error: 'Role name is required' });
      const clash = await CustomRole.findOne({ restaurantId, name: clean, _id: { $ne: role._id } });
      if (clash) return res.status(409).json({ error: 'A role with that name already exists' });
      role.name = clean;
    }

    let rippled = false;
    if (baseRole !== undefined && baseRole !== role.baseRole) {
      const restaurant = await Restaurant.findById(restaurantId).select('plan').lean();
      const allowed = [...getAllowedStaffRoles(restaurant), 'custom'];
      if (!allowed.includes(baseRole)) {
        return res.status(400).json({ error: `Base role must be one of: ${allowed.join(', ')}` });
      }
      role.baseRole = baseRole;
      // Members carry the base role on their own record (it rides in the JWT),
      // so a change here has to reach them or their token stays stale.
      await Staff.updateMany({ restaurantId, customRoleId: role._id }, { $set: { role: baseRole } });
      rippled = true;
    }

    if (permissions !== undefined) {
      role.permissions = sanitizePermissions(permissions) || [];
      rippled = true;
    }

    await role.save();
    const affected = rippled ? await revokeSessionsForRole(restaurantId, role._id) : 0;
    res.json({ ...role.toObject(), signedOut: affected });
  } catch (err) {
    next(err);
  }
}

export async function deleteCustomRole(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { roleId } = req.params;

    const role = await CustomRole.findOne({ _id: roleId, restaurantId });
    if (!role) return res.status(404).json({ error: 'Role not found' });

    // Refuse while anyone is on it. Deleting silently would drop those members
    // back to their bare base role — a quiet WIDENING of access, which is the
    // one direction this system must never move by accident.
    const inUse = await Staff.countDocuments({ restaurantId, customRoleId: role._id });
    if (inUse > 0) {
      return res.status(409).json({
        error: `${inUse} team member${inUse === 1 ? ' is' : 's are'} using this role. Move them to another role first.`,
        memberCount: inUse,
      });
    }

    await CustomRole.deleteOne({ _id: role._id });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}
