import { useState, useEffect, useCallback } from 'react';
import { useLocation, Navigate } from 'react-router-dom';
import axios from '../api/axiosInstance.js';
import ProtectedOwner from '../components/ProtectedOwner.jsx';
import AppLayout from '../components/ui/AppLayout.jsx';
import BillRequestAlert from '../components/BillRequestAlert.jsx';
import PlanExpiryBanner from '../components/PlanExpiryBanner.jsx';
import { RestaurantProvider } from '../context/RestaurantContext.jsx';
import { useAuthStore } from '../store/authStore.js';
import { hasPlanFeature } from '../config/plans.js';

const ALL_LINKS = [
  { to: '/dashboard', label: 'Dashboard', roles: ['owner', 'manager'] },
  { to: '/analytics', label: 'Analytics', feature: 'analytics', roles: ['owner'] },
  { to: '/menu', label: 'Menu', roles: ['owner', 'manager'] },
  { to: '/menu/upsell', label: 'Waiter upsell', roles: ['owner', 'manager'] },
  { to: '/menu/service-slots', label: 'Service slots', roles: ['owner', 'manager'] },
  { to: '/offers', label: 'Offers', roles: ['owner', 'manager'] },
  { to: '/orders', label: 'Orders', roles: ['owner', 'manager', 'supervisor'] },
  { to: '/take-order', label: 'Take order', roles: ['owner', 'manager', 'supervisor'] },
  { to: '/tables', label: 'Tables', roles: ['owner', 'manager', 'cashier'] },
  { to: '/table-map', label: 'Table map', roles: ['owner', 'manager', 'supervisor', 'cashier'] },
  { to: '/riders', label: 'Riders', feature: 'delivery', roles: ['owner', 'manager'] },
  { to: '/reviews', label: 'Reviews', roles: ['owner', 'manager'] },
  { to: '/complaints', label: 'Complaints', roles: ['owner', 'manager'] },
  { to: '/marketing', label: 'Marketing', feature: 'push', roles: ['owner', 'manager'] },
  { to: '/payments', label: 'Payments', feature: 'onlinePayments', roles: ['owner', 'manager'] },
  { to: '/onboarding', label: 'Setup', roles: ['owner', 'manager'] },
  { to: '/kitchen', label: 'Kitchen', roles: ['owner', 'manager', 'supervisor', 'kitchen'] },
  { to: '/captain', label: 'Room service', feature: 'roomService', roles: ['owner', 'manager', 'captain'] },
  { to: '/rooms', label: 'Rooms', feature: 'roomService', roles: ['owner', 'manager'] },
  { to: '/room-orders', label: 'Room orders', feature: 'roomService', roles: ['owner', 'manager'] },
  { to: '/staff', label: 'Team', roles: ['owner', 'manager'] },
];

export default function OwnerLayout() {
  const location = useLocation();
  const user = useAuthStore((s) => s.user);
  const [restaurant, setRestaurant] = useState(null);
  const refetchRestaurant = useCallback(() => {
    axios.get('/restaurants/me').then(({ data }) => setRestaurant(data)).catch(() => {});
  }, []);
  useEffect(() => {
    refetchRestaurant();
  }, [refetchRestaurant]);

  const role = user?.role || 'owner';
  if (role === 'kitchen' && location.pathname !== '/kitchen') {
    return <Navigate to="/kitchen" replace />;
  }
  if (role === 'captain' && location.pathname !== '/captain') {
    return <Navigate to="/captain" replace />;
  }
  if (role === 'cashier' && location.pathname !== '/tables' && location.pathname !== '/table-map') {
    return <Navigate to="/tables" replace />;
  }

  let links = ALL_LINKS.filter((l) => l.roles.includes(role));
  links = restaurant
    ? links.filter((l) => !l.feature || hasPlanFeature(restaurant, l.feature))
    : links;
  const planLabel = role === 'owner' && restaurant?.plan?.tier
    ? `${restaurant.plan.tier}${restaurant.plan.billingInterval === 'yearly' ? ' (yearly)' : ''}`
    : null;
  const userEmail = role === 'owner' ? restaurant?.owner?.email : user?.email;

  const periodEnd = restaurant?.plan?.currentPeriodEndsAt;
  const isExpired = periodEnd && new Date(periodEnd) <= new Date();

  return (
    <ProtectedOwner>
      <BillRequestAlert
        restaurantId={restaurant?._id}
        userRole={role}
      />
      {restaurant && isExpired ? (
        <div className="flex min-h-screen flex-col items-center justify-center bg-gray-50 p-4">
          <div className="max-w-md rounded-xl border border-red-200 bg-red-50 p-6 text-center">
            <h2 className="text-xl font-semibold text-red-900">Plan expired</h2>
            <p className="mt-2 text-red-800">
              Your subscription has ended. Please renew to continue using the dashboard.
            </p>
            <a
              href="mailto:support@restrobomb.com"
              className="mt-4 inline-block rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
            >
              Contact us to renew
            </a>
          </div>
        </div>
      ) : (
        <RestaurantProvider restaurant={restaurant} refetchRestaurant={refetchRestaurant}>
          {restaurant && <PlanExpiryBanner restaurant={restaurant} />}
          <AppLayout
            sidebarLinks={links}
            brandName="TableOS"
            userEmail={userEmail}
            planLabel={planLabel}
          />
        </RestaurantProvider>
      )}
    </ProtectedOwner>
  );
}
