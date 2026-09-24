import { Link } from 'react-router-dom';
import { useRestaurant } from '../../../../../context/RestaurantContext.jsx';
import OrderSuppliesV2 from './OrderSuppliesV2.jsx';

/**
 * A second, narrower flag on top of `flags.inventoryV2` (spec — Slice 6).
 *
 * `InventoryV2Gate` already decided this outlet is on v2 before routing here;
 * this gate answers a different question — whether the *purchasing* rebuild
 * itself is switched on for this outlet, since it ships behind its own flag
 * so a v2 outlet can keep the legacy Order-supplies screen (already inside
 * this same route via `InventoryV2Gate`'s `legacy` branch) until purchasing
 * is ready for it.
 */
export default function PurchasingGate() {
  const restaurant = useRestaurant();

  if (restaurant?.flags?.purchasingV2 === true) {
    return <OrderSuppliesV2 />;
  }

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-10 text-center">
      <h1 className="text-lg font-semibold text-slate-900">Order supplies</h1>
      <p className="mt-2 text-sm text-slate-600">
        Purchase orders are off for this outlet. Record deliveries with Add stock on{' '}
        <Link to="/inventory/stock" className="font-medium text-slate-700 underline">All stock</Link>.
      </p>
    </div>
  );
}
