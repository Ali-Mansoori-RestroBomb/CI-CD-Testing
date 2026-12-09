import { useRestaurant } from '../../context/RestaurantContext.jsx';
import InventoryV2Gate from './InventoryV2Gate.jsx';

/**
 * The `/daily-stock` route's own gate (whole-slice review, Finding 1, plus a
 * follow-up regression a later re-review found in that same fix).
 *
 * `/daily-stock` needs a v2-vs-legacy switch keyed on BOTH `flags.inventoryV2`
 * and `flags.dailyRegisterV2` — the register ships dark on top of v2 itself
 * (spec §5.3/§5.4). The obvious way to get that is to hand the whole route to
 * `InventoryV2Gate` with `alsoRequiresFlag="dailyRegisterV2"`. That is exactly
 * what this slice originally did, and it was Finding 1's bug: `InventoryV2Gate`
 * also applies its plan-refusal ("Inventory is not included in your plan") to
 * the LEGACY branch. But `/inventory` — which the legacy branch redirects
 * into via `InventoryRouteGate` — carries no plan check, and before this
 * slice `/daily-stock` rendered `InventoryRouteGate` directly with no plan
 * check at all. So an outlet whose plan lacks the `inventory` feature went
 * from reaching a working page to hitting a dead end, reachable with BOTH
 * dark flags off — i.e. by every one of today's live outlets.
 *
 * Finding 1's fix decided v2-vs-legacy from `restaurant.flags` directly,
 * BEFORE `InventoryV2Gate` ever ran, and rendered `legacy` with no plan check
 * for every other case — including `restaurant === null`. That was itself a
 * second regression: `OwnerLayout` starts `restaurant` at `null` on every
 * mount, so on a hard load (refresh, bookmark, direct hit of
 * `/owner/daily-stock`) `legacy` — `InventoryRouteGate`, which with no `?tab`
 * param redirects to `/owner/inventory?tab=daily-stock` — rendered before the
 * flags that decide v2-vs-legacy had even arrived. Only warm in-app
 * navigation, where `restaurant` was already populated, ever reached v2.
 *
 * The fix: `restaurant === null` means the v2-vs-legacy question is not yet
 * answerable (the flags it depends on live on `restaurant`), so this defers
 * to `InventoryV2Gate` for that window too — not for its plan check, which
 * sits behind `InventoryV2Gate`'s own `if (!restaurant)` return and so never
 * runs while `restaurant` is null, but for its already-reviewed null/stall/
 * retry treatment (added in an earlier slice), reused here rather than
 * duplicated. `wantsV2` is computed, and the legacy-vs-v2 branch taken, only
 * once `restaurant` has resolved — matching Finding 1's intent (no plan
 * refusal, no redirect on the legacy branch) without the premature redirect.
 *
 * Same `v2`/`legacy`/`alsoRequiresFlag` prop shape as `InventoryV2Gate` so
 * this drops straight into its call site.
 */
export default function DailyStockGate({ v2, legacy, alsoRequiresFlag }) {
  const restaurant = useRestaurant();

  if (!restaurant) {
    return <InventoryV2Gate v2={v2} legacy={legacy} alsoRequiresFlag={alsoRequiresFlag} />;
  }

  const wantsV2 =
    restaurant.flags?.inventoryV2 === true &&
    (!alsoRequiresFlag || restaurant.flags?.[alsoRequiresFlag] === true);

  if (!wantsV2) return legacy;
  return <InventoryV2Gate v2={v2} legacy={legacy} alsoRequiresFlag={alsoRequiresFlag} />;
}
