import { useEffect, useState } from 'react';
import { useRestaurant, useRefetchRestaurant } from '../../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../../config/plans.js';

// Long enough that a normal load never shows it (an ordinary /restaurants/me
// round-trip is well under a second), short enough that a genuinely stuck
// fetch doesn't look like a frozen page for long.
const STALL_MS = 6000;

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
 * `alsoRequiresFlag` is an optional second flag name (e.g. `dailyRegisterV2`)
 * that must also be `true` for the v2 branch to render. It exists because a
 * v2 screen can ship dark on top of `flags.inventoryV2` itself — an outlet
 * already on v2 for everything else still gets the legacy screen for a route
 * gated this way until its own flag is set. Every call site that omits the
 * prop keeps switching on `flags.inventoryV2` alone, unchanged.
 *
 * Returning null while `restaurant` is still loading matters: rendering the
 * legacy screen first and swapping would fire a round of legacy API calls on an
 * outlet that is on v2. That silence is only meant to cover a normal load,
 * though — OwnerLayout's own `/restaurants/me` fetch swallows its error
 * (`.catch(() => {})`), so a genuine failure (network blip, 401, server
 * down) also leaves `restaurant` null forever, and before this slice the
 * legacy inventory pages fetched independently and degraded on their own.
 * Silence past STALL_MS would make v2 outlets strictly worse than that, so
 * past the grace window this renders a retry instead of staying blank.
 */
export default function InventoryV2Gate({ v2, legacy, alsoRequiresFlag }) {
  const restaurant = useRestaurant();
  const refetchRestaurant = useRefetchRestaurant();
  const [stalled, setStalled] = useState(false);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    if (restaurant) {
      setStalled(false);
      return undefined;
    }
    const timer = setTimeout(() => setStalled(true), STALL_MS);
    return () => clearTimeout(timer);
    // retryTick re-arms the timer on each manual retry, since `restaurant`
    // itself does not change if the retry fails again.
  }, [restaurant, retryTick]);

  if (!restaurant) {
    if (!stalled) return null;
    return (
      <div className="mx-auto w-full max-w-2xl px-4 py-10 text-center">
        <h1 className="text-lg font-semibold text-slate-900">Inventory</h1>
        <p className="mt-2 text-sm text-slate-600">
          We could not load this outlet's details. Check your connection and try again.
        </p>
        <button
          type="button"
          onClick={() => { setStalled(false); setRetryTick((t) => t + 1); refetchRestaurant(); }}
          className="mt-4 min-h-[44px] rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700"
        >
          Retry
        </button>
      </div>
    );
  }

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

  const onV2 = restaurant.flags?.inventoryV2 === true;
  const extraOk = !alsoRequiresFlag || restaurant.flags?.[alsoRequiresFlag] === true;
  return onV2 && extraOk ? v2 : legacy;
}
