import Restaurant from '../models/Restaurant.js';
import { verifyUnlockGrant, isInventoryLocked } from '../services/inventoryLock.service.js';

/**
 * Gate inventory mutations behind a password (#5, Radhe Dessert).
 *
 * Server-side on purpose. The dashboard shows a prompt, but that is UX only —
 * without this middleware anyone could skip it by calling the API directly, which
 * is exactly the "unauthorised change" the feature is meant to stop.
 *
 * No-ops entirely when the outlet has not enabled the lock, so stores that do not
 * want the friction pay nothing — not even the settings read, which is one
 * projected lookup.
 *
 * Responds 423 Locked (not 401/403) so the client can tell "you need to unlock"
 * apart from "you are logged out" or "you lack the role", and prompt instead of
 * bouncing the user to the login screen.
 */
export async function requireInventoryUnlock(req, res, next) {
  try {
    const restaurantId = req.user?.restaurantId;
    if (!restaurantId) return next();

    const restaurant = await Restaurant.findById(restaurantId)
      .select('settings.inventoryLock').lean();

    if (!isInventoryLocked(restaurant)) return next();

    const token = req.get('x-inventory-unlock') || req.body?.inventoryUnlockToken;
    if (!token) {
      return res.status(423).json({
        error: 'Inventory is password protected. Unlock to make changes.',
        code: 'INVENTORY_LOCKED',
      });
    }

    if (!verifyUnlockGrant(token, { restaurantId: String(restaurantId), userId: String(req.user.id) })) {
      return res.status(423).json({
        error: 'That unlock has expired. Enter the password again.',
        code: 'INVENTORY_LOCK_EXPIRED',
      });
    }

    return next();
  } catch (err) {
    return next(err);
  }
}
