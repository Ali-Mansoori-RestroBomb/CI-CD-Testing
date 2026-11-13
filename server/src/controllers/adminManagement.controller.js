import Admin from '../models/Admin.js';
import { ADMIN_PERMISSIONS } from '../config/adminPermissions.js';
import { hashPassword, generateSecurePassword } from '../services/auth.service.js';
import { sendEmail } from '../services/email.service.js';
import { releaseAllFor } from '../services/supportChat.service.js';
import { disconnectAdmin } from '../sockets/support.socket.js';

/** GET /superadmin/admins — root only */
export async function listAdmins(req, res, next) {
  try {
    const admins = await Admin.find({}, '-passwordHash').sort({ createdAt: -1 }).lean();
    res.json(admins);
  } catch (err) {
    next(err);
  }
}

/** POST /superadmin/admins — root only */
export async function createAdmin(req, res, next) {
  try {
    const { username, email, displayName, role, permissions } = req.body;
    if (!username || !email || !displayName || !role) {
      return res.status(400).json({ error: 'username, email, displayName, role required' });
    }
    if (!['support', 'sales'].includes(role)) {
      return res.status(400).json({ error: 'role must be support or sales' });
    }
    const validatedPermissions = Array.isArray(permissions)
      ? permissions.filter((p) => ADMIN_PERMISSIONS.includes(p))
      : [];

    const tempPassword = generateSecurePassword(14);
    const passwordHash = await hashPassword(tempPassword);

    const admin = await Admin.create({
      username,
      email,
      displayName,
      role,
      permissions: validatedPermissions,
      passwordHash,
      mustChangePassword: true,
      isActive: true,
      createdBy: req.user.id,
    });

    // Email temp password
    try {
      await sendEmail({
        to: email,
        subject: 'Your RestroBomb Admin Account',
        text: `Hi ${displayName},\n\nYour admin account has been created.\n\nUsername: ${username}\nTemporary password: ${tempPassword}\n\nPlease change your password on first login.\n\nRestroBomb`,
      });
    } catch {
      console.warn('[adminMgmt] Could not email temp password to', email);
    }

    await req.audit('admin.create', 'admin', 'admin', admin._id, displayName, {
      after: { username, email, role },
    });

    res.status(201).json({
      id: admin._id,
      username: admin.username,
      email: admin.email,
      displayName: admin.displayName,
      role: admin.role,
      permissions: admin.permissions,
      isActive: admin.isActive,
      mustChangePassword: admin.mustChangePassword,
      createdAt: admin.createdAt,
    });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ error: 'Username or email already taken' });
    }
    next(err);
  }
}

/** PATCH /superadmin/admins/:id/deactivate — root only */
export async function deactivateAdmin(req, res, next) {
  try {
    const { id } = req.params;
    if (id === req.user.id) {
      return res.status(403).json({ error: 'Cannot deactivate your own account' });
    }
    const admin = await Admin.findById(id);
    if (!admin) return res.status(404).json({ error: 'Admin not found' });

    admin.isActive = false;
    await admin.save();

    // Their claimed chats go back to the pool instead of waiting on someone who has left.
    // A failure here must not undo or fail the deactivation that already happened.
    try {
      disconnectAdmin(admin._id);
    } catch (err) {
      console.error('[adminMgmt] disconnecting admin sockets failed for', String(admin._id), err.message);
    }
    try {
      await releaseAllFor(admin._id);
    } catch (err) {
      console.error('[adminMgmt] releasing support chats failed for', String(admin._id), err.message);
    }

    await req.audit('admin.deactivate', 'admin', 'admin', admin._id, admin.displayName);

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
}

/** GET /superadmin/admins/active — any admin with leads permission */
export async function listActiveAdmins(req, res, next) {
  try {
    const admins = await Admin.find({ isActive: true }, '_id displayName role').sort({ displayName: 1 }).lean();
    res.json(admins);
  } catch (err) {
    next(err);
  }
}

/** PATCH /superadmin/admins/:id/reset-password — root only */
export async function resetAdminPassword(req, res, next) {
  try {
    const { id } = req.params;
    const admin = await Admin.findById(id);
    if (!admin) return res.status(404).json({ error: 'Admin not found' });

    const tempPassword = generateSecurePassword(14);
    admin.passwordHash = await hashPassword(tempPassword);
    admin.mustChangePassword = true;
    await admin.save();

    try {
      await sendEmail({
        to: admin.email,
        subject: 'RestroBomb Admin — Password Reset',
        text: `Hi ${admin.displayName},\n\nYour password has been reset.\n\nNew temporary password: ${tempPassword}\n\nPlease change it on next login.\n\nRestroBomb`,
      });
    } catch {
      console.warn('[adminMgmt] Could not email reset password to', admin.email);
    }

    await req.audit('admin.password_reset', 'admin', 'admin', admin._id, admin.displayName);

    res.json({ success: true, tempPassword });
  } catch (err) {
    next(err);
  }
}
