import { useEffect } from 'react';
import { useSearchParams, Navigate, useLocation } from 'react-router-dom';
import { useRestaurant } from '../../context/RestaurantContext.jsx';

/**
 * Routes /owner/inventory (and /owner/daily-stock) to either the legacy page or
 * the new UnifiedInventoryPage based on (in order of precedence):
 *   0. `?home=true` query param OR `restaurant.flags.inventoryHome` → Direction-D home
 *   1. `?new=true` query param   → new page (opt-in tester flag)
 *   2. `?legacy=true` query param → legacy page (escape hatch)
 *   3. `restaurant.flags.unifiedInventoryPage` (superadmin-toggled rollout)
 *   4. Default: legacy page
 *
 * When the legacy route `/daily-stock` is hit and we route to the new page, we
 * preserve the user's intent by redirecting to `?view=register`.
 */
export default function InventoryRouteGate({ legacy, next, legacyQuery, newQuery, home }) {
  const [params, setParams] = useSearchParams();
  const restaurant = useRestaurant();
  const location = useLocation();

  // Direction-D home gate — highest precedence, but the RETURN happens below,
  // after every hook has run (returning before useEffect drops a hook and crashes
  // with "Rendered fewer hooks than expected" once the restaurant loads async).
  const homeOn =
    !!restaurant?.flags?.inventoryHome || params.get('home') === 'true';

  const forceNew = params.get('new') === 'true';
  const forceLegacy = params.get('legacy') === 'true';
  const flagOn = !!restaurant?.flags?.unifiedInventoryPage;
  const useNew = forceNew || (flagOn && !forceLegacy);

  useEffect(() => {
    if (useNew && newQuery && !params.get('view')) {
      const merged = new URLSearchParams(params);
      for (const [k, v] of new URLSearchParams(newQuery)) merged.set(k, v);
      setParams(merged, { replace: true });
    }
  }, [useNew, newQuery, params, setParams]);

  // ── Conditional returns (after all hooks) ──
  if (homeOn && home) return home;
  if (useNew) return next;

  // Legacy path — if we were sent here from /daily-stock, ensure the tab is set.
  if (legacyQuery && !params.get('tab')) {
    const merged = new URLSearchParams(params);
    for (const [k, v] of new URLSearchParams(legacyQuery)) merged.set(k, v);
    const search = `?${merged.toString()}`;
    if (location.search !== search) {
      return <Navigate to={`${location.pathname.replace('/daily-stock', '/inventory')}${search}`} replace />;
    }
  }
  return legacy;
}
