import Restaurant from '../models/Restaurant.js';
import { authenticate } from './auth.middleware.js';

/**
 * `onboarding` (Sales) admins may follow up on stores THEY created — QR PDFs,
 * menu-from-photos — without getting `restaurants`, which also unlocks plans,
 * warnings and Dyno tokens on every store.
 */
export function creatorCheck(paramName) {
  return async (req, res, next) => {
    const u = req.user;
    if (!u || !['root', 'support', 'sales'].includes(u.role)) return res.status(403).json({ error: 'Forbidden' });
    if (u.role === 'root') return next();
    const perms = u.permissions || [];
    if (perms.includes('restaurants')) return next();
    if (!perms.includes('onboarding')) return res.status(403).json({ error: 'Insufficient permissions' });
    try {
      const r = await Restaurant.findById(req.params[paramName]).select('onboarding.createdByAdmin').lean();
      if (r && String(r.onboarding?.createdByAdmin) === String(u.id)) return next();
      return res.status(403).json({ error: 'Insufficient permissions' });
    } catch (err) { next(err); }
  };
}

export const requireRestaurantsOrCreator = (paramName) => [authenticate, creatorCheck(paramName)];
