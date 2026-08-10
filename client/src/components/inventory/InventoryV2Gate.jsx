import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { hasPlanFeature, isSubscriptionActive } from '../../config/plans.js';

/**
 * One gate for the inventory routes (spec §5.6).
 *
 * Two independent questions, in this order:
 *   1. May this outlet see inventory at all — the `inventory` plan feature and a
 *      live subscription? Until now nothing on the client asked; only the API
 *      refused, so an out-of-plan outlet reached a screen that then 403'd on
 *      every call.
 *   2. Which generation of the screen — flags.inventoryV2.
 *
 * Returning null while `restaurant` is still loading matters: rendering the
 * legacy screen first and swapping would fire a round of legacy API calls on an
 * outlet that is on v2.
 */
export default function InventoryV2Gate({ v2, legacy }) {
  const restaurant = useRestaurant();

  if (!restaurant) return null;

  if (!isSubscriptionActive(restaurant) || !hasPlanFeature(restaurant, 'inventory')) {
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
