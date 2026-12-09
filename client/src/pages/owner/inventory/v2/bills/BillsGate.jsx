import { Link } from 'react-router-dom';
import { useRestaurant } from '../../../../../context/RestaurantContext.jsx';
import BillsPage from './BillsPage.jsx';

/** Supplier bills ship dark (spec §9): the flag decides, like PurchasingGate. */
export default function BillsGate() {
  const restaurant = useRestaurant();
  if (restaurant?.flags?.supplierBillsV2 === true) return <BillsPage />;
  return (
    <div className="mx-auto max-w-xl p-4 text-sm text-slate-600">
      Bills are off for this outlet. Record deliveries with Add stock on <Link to="/inventory/stock" className="underline">All stock</Link>.
    </div>
  );
}
