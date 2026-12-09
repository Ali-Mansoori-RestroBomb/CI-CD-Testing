import { Router } from 'express';
import * as ctrl from '../controllers/notification.controller.js';
import { requireBilling } from '../middleware/auth.middleware.js';

const router = Router({ mergeParams: true });

/** Ensure the caller's restaurantId matches the route param — prevents cross-tenant reads/writes. */
function requireOwnRestaurant(req, res, next) {
  if (String(req.user?.restaurantId) !== String(req.params.restaurantId)) {
    return res.status(403).json({ error: 'Forbidden' });
  }
  next();
}

// requireBilling = [authenticate, requireRestaurantRole('owner', 'manager', 'cashier')]
// Cashier can see/act on notifications (pending approvals, bill-asked, stock alerts).
router.use(requireBilling);
router.use(requireOwnRestaurant);
router.get('/', ctrl.list);
// /settings must be registered BEFORE /:id/read so Express doesn't capture "settings" as :id
router.get('/settings', ctrl.getSettings);
router.patch('/settings', ctrl.patchSettings);
router.patch('/:id/read', ctrl.read);
router.post('/read-all', ctrl.readAll);

export default router;
