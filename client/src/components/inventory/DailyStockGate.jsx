import { useRestaurant } from '../../context/RestaurantContext.jsx';
import InventoryV2Gate from './InventoryV2Gate.jsx';

/**
 * The `/daily-stock` route's own gate (whole-slice review, Finding 1).
 *
 * `/daily-stock` needs a v2-vs-legacy switch keyed on BOTH `flags.inventoryV2`
 * and `flags.dailyRegisterV2` — the register ships dark on top of v2 itself
 * (spec §5.3/§5.4). The obvious way to get that is to hand the whole route to
 * `InventoryV2Gate` with `alsoRequiresFlag="dailyRegisterV2"`. That is exactly
 * what this slice originally did, and it was the bug: `InventoryV2Gate` also
 * applies its plan-refusal ("Inventory is not included in your plan") and its
 * null-while-loading branch, and those applied to the LEGACY branch too. But
 * `/inventory` — which the legacy branch redirects into via
 * `InventoryRouteGate` — carries neither gate, and before this slice
 * `/daily-stock` rendered `InventoryRouteGate` directly with no plan check at
 * all. So an outlet whose plan lacks the `inventory` feature went from
 * reaching a working page to hitting a dead end, and that regression is
 * reachable with BOTH dark flags off — i.e. by every one of today's live
 * outlets.
 *
 * The fix: decide v2-vs-legacy from `restaurant.flags` directly, the exact
 * fields `InventoryV2Gate` itself reads, BEFORE `InventoryV2Gate` ever runs.
 * `InventoryV2Gate` (with its plan check and loading gate, unmodified) is
 * only rendered once that decision has already landed on "v2". Every other
 * case — restaurant not loaded yet, either flag false or absent — renders the
 * `legacy` element directly: no plan refusal, no null-while-loading, the same
 * as every route that never passed through `InventoryV2Gate` at all.
 *
 * Same `v2`/`legacy`/`alsoRequiresFlag` prop shape as `InventoryV2Gate` so
 * this drops straight into its call site.
 */
export default function DailyStockGate({ v2, legacy, alsoRequiresFlag }) {
  const restaurant = useRestaurant();
  const wantsV2 =
    restaurant?.flags?.inventoryV2 === true &&
    (!alsoRequiresFlag || restaurant?.flags?.[alsoRequiresFlag] === true);

  if (!wantsV2) return legacy;
  return <InventoryV2Gate v2={v2} legacy={legacy} alsoRequiresFlag={alsoRequiresFlag} />;
}
