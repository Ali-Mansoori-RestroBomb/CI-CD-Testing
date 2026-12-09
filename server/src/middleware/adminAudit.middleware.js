import AuditLog from '../models/AuditLog.js';

/**
 * Injects req.audit() helper into all superadmin routes.
 * Usage in controllers:
 *   await req.audit('restaurant.suspend', 'restaurant', 'restaurant', id, 'Pizza Palace', { before, after });
 */
export function injectAuditHelper(req, res, next) {
  req.audit = async (action, category, targetType = null, targetId = null, targetLabel = null, details = {}) => {
    if (!req.user) return;
    try {
      await AuditLog.create({
        adminId: req.user.id,
        adminName: req.user.displayName || req.user.email || req.user.id,
        role: req.user.role,
        action,
        category,
        targetType,
        targetId: targetId || null,
        targetLabel: targetLabel || null,
        details: {
          before: details.before ?? null,
          after: details.after ?? null,
        },
        ip: req.ip || '',
        userAgent: req.headers['user-agent'] || '',
      });
    } catch (err) {
      console.error('[audit] Failed to write audit log:', err.message);
    }
  };
  next();
}
