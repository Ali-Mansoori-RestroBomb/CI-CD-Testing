import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../../config/plans.js';

/**
 * One gate for the inventory routes (spec §5.6).
 *
 * Two independent questions, in this order:
 *   1. May this outlet see inventory at all — the `inventory` plan feature and
 *      a subscription that hasn't actually expired? Until now nothing on the
 *      client asked; only the API refused, so an out-of-plan outlet reached a
 *      screen that then 403'd on every call.
 *   2. Which generation of the screen — flags.inventoryV2.
 *
 * The expiry rule below is copied from the two places that already decide
 * this: the server's `requireActivePlan` (server/src/middleware/planFeatures.js)
 * blocks only when `plan.currentPeriodEndsAt` is set and in the past, and the
 * client's own whole-dashboard lockout (OwnerLayout.jsx's `isExpired`) uses
 * that identical period-only rule. Neither reads `plan.isActive` to decide
 * access — plans.js's `isSubscriptionActive` is stricter (it also requires
 * `plan.isActive === true`) and was never used as a gate anywhere before this
 * file; using it here would let this gate deny outlets the API and the rest
 * of the dashboard would still serve, so it deliberately is not used.
 *
 * Returning null while `restaurant` is still loading matters: rendering the
 * legacy screen first and swapping would fire a round of legacy API calls on an
 * outlet that is on v2.
 */
export default function InventoryV2Gate({ v2, legacy }) {
  const restaurant = useRestaurant();

  if (!restaurant) return null;

  const periodEnd = restaurant.plan?.currentPeriodEndsAt;
  const isExpired = !!periodEnd && new Date(periodEnd) <= new Date();

  if (isExpired || !hasPlanFeature(restaurant, 'inventory')) {
    return (
      <div className="mx-auto w-full max-w-2xl px-4 py-10 text-center">
        <h1 className="text-lg font-semibold text-slate-900">Inventory</h1>
        <p className="mt-2 text-sm text-slate-600">
          Inventory is not included in your plan. Talk to us about upgrading.
        </p>
      </div>
    );
  }

  return restaurant.flags?.inventoryV2 ? v2 : legacy;
}
