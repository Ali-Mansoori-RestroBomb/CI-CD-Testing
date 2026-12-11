import Restaurant from '../models/Restaurant.js';
import { verifyOwnAccountPassword } from '../services/accountPassword.service.js';

/** Who may cancel at all once the lock is on. Narrower than requireOrderCancel. */
const CANCEL_ROLES = new Set(['owner', 'manager']);

/**
 * Gate order and item cancellation behind the caller's own password.
 *
 * La Tinns asked for this on 2026-11-13. The thing it has to stop is a cancel
 * nobody meant to happen — a void that quietly removes a paid order from the
 * day. So two rules, and both matter:
 *
 *   1. Only an owner or a manager, even though the route itself still allows a
 *      supervisor and a cashier. Narrowing HERE rather than on the route keeps
 *      every outlet that has not enabled the lock exactly as it is today.
 *   2. The password every single time. No grant, no window — unlike the
 *      inventory lock, which issues a 15-minute token. A window is precisely the
 *      hole this feature exists to close: one unlock would cover a whole shift.
 *
 * Server-side, like the inventory lock, because a client-side prompt is only UX
 * and is bypassed by calling the API directly.
 *
 * No-ops entirely when the outlet has not enabled it, so stores that do not want
 * the friction pay one projected settings read and nothing else.
 *
 * 423 Locked, not 401: the client must tell "type the password" apart from "you
 * are logged out" and prompt rather than bounce the user to the login screen.
 */
export async function requireCancelPassword(req, res, next) {
  try {
    const restaurantId = req.user?.restaurantId || req.params?.restaurantId;
    if (!restaurantId) return next();

    const restaurant = await Restaurant.findById(restaurantId).select('settings.cancelLock').lean();
    if (restaurant?.settings?.cancelLock?.enabled !== true) return next();

    if (!CANCEL_ROLES.has(req.user?.role)) {
      return res.status(403).json({
        error: 'Only the owner or a manager can cancel an order here.',
        code: 'CANCEL_ROLE',
      });
    }

    const supplied = req.get('x-cancel-password') || req.body?.password;
    if (!supplied) {
      return res.status(423).json({
        error: 'Enter your password to cancel.',
        code: 'CANCEL_LOCKED',
      });
    }

    if (!await verifyOwnAccountPassword(req.user, supplied)) {
      return res.status(423).json({
        error: 'Incorrect password.',
        code: 'CANCEL_PASSWORD',
      });
    }

    // The password deliberately stays on the body. cancelOrder has its own,
    // older gate for SETTLED orders that reads req.body.password, and stripping
    // it here made every settled cancel fail with "Password required" at any
    // outlet that switched this lock on. Two gates now check the same field:
    // this one for every cancel, that one for settled orders specifically.
    return next();
  } catch (err) {
    return next(err);
  }
}
