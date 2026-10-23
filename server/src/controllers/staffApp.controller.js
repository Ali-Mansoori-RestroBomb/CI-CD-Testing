import Staff from '../models/Staff.js';
import { getRestaurantPlan } from '../services/authCache.js';
import { hasPlanFeature } from '../config/plans.js';

const DEFAULT_GRACE_MINUTES = 10;

/**
 * GET /:restaurantId/staff-app/me — who is signed in and which sections to show.
 * Runs behind `staffAppGate()`, which leaves the restaurant on
 * `req.staffAppRestaurant`.
 */
export async function me(req, res, next) {
  try {
    const r = req.staffAppRestaurant;
    const staff = await Staff.findOne({ _id: req.user.id, restaurantId: req.params.restaurantId })
      .select('name role isActive')
      .lean();
    if (!staff || staff.isActive === false) return res.status(401).json({ error: 'Unauthorized' });

    // `hr` mirrors requireHrFlag + requirePlanFeature('hr'): both must be on.
    const plan = r.flags?.hrms ? await getRestaurantPlan(req.params.restaurantId) : null;
    const hr = !!(r.flags?.hrms && plan && hasPlanFeature(plan, 'hr'));

    res.json({
      id: String(staff._id),
      name: staff.name || null,
      role: staff.role,
      isManager: staff.role === 'manager' || staff.role === 'supervisor',
      sections: { hr, ops: r.flags?.ops === true },
      grace: r.settings?.hrSelfMarking?.graceMinutes ?? DEFAULT_GRACE_MINUTES,
    });
  } catch (err) { next(err); }
}
