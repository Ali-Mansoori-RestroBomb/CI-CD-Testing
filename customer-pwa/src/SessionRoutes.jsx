import { Routes, Route, Navigate, useParams } from 'react-router-dom';
import CustomerSessionLayout from './layouts/CustomerSessionLayout.jsx';
import KioskApp from './kiosk/KioskApp.jsx';
import { useKioskConfig } from './kiosk/useKioskConfig.js';
import { resolveCounterExperience } from './kiosk/kioskMode.js';
import MenuTab from './pages/customer/MenuTab.jsx';
import OrdersPage from './pages/customer/OrdersPage.jsx';
import CartPage from './pages/customer/CartPage.jsx';
import MorePage from './pages/customer/MorePage.jsx';
import { debug } from './debug.js';

/**
 * Session route trees in one module so they load in a single chunk.
 * Lazy-loaded from App to avoid "Cannot access before initialization" (circular deps).
 * Index route uses absolute path to avoid v7_relativeSplatPath appending "menu" repeatedly.
 */

export function SessionRoutesDineIn() {
  const pathname = window.location?.pathname ?? '';
  const { restaurantId, tableToken } = useParams();
  const indexRedirectTo =
    restaurantId && tableToken ? `/r/${restaurantId}/t/${tableToken}/menu` : 'menu';
  debug('SessionRoutes', 'SessionRoutesDineIn render', { pathname });
  return (
    <Routes>
      <Route path="*" element={<CustomerSessionLayout />}>
        <Route index element={<Navigate to={indexRedirectTo} replace />} />
        <Route path="menu" element={<MenuTab />} />
        <Route path="orders" element={<OrdersPage />} />
        <Route path="cart" element={<CartPage />} />
        <Route path="more" element={<MorePage />} />
      </Route>
    </Routes>
  );
}

export function SessionRoutesDelivery() {
  const { restaurantId } = useParams();
  const indexRedirectTo = restaurantId ? `/r/${restaurantId}/delivery/menu` : 'menu';
  debug('SessionRoutes', 'SessionRoutesDelivery render');
  return (
    <Routes>
      <Route path="*" element={<CustomerSessionLayout deliveryOnly />}>
        <Route index element={<Navigate to={indexRedirectTo} replace />} />
        <Route path="menu" element={<MenuTab />} />
        <Route path="orders" element={<OrdersPage />} />
        <Route path="cart" element={<CartPage />} />
        <Route path="more" element={<MorePage />} />
      </Route>
    </Routes>
  );
}

export function SessionRoutesCounter() {
  const { restaurantId, tableToken } = useParams();
  const { config, loading } = useKioskConfig(restaurantId);
  const indexRedirectTo =
    restaurantId && tableToken ? `/r/${restaurantId}/counter/${tableToken}/menu` : 'menu';
  debug('SessionRoutes', 'SessionRoutesCounter render');
  // Brief blank while the store's self-order experience resolves — avoids
  // flashing the standard menu before switching to the kiosk-style UI.
  if (loading) return <div className="min-h-screen bg-gray-50" aria-busy="true" />;
  // Store opted the self-order QR into the branded kiosk-style, phone-adapted UI.
  if (resolveCounterExperience(config) === 'kiosk') return <KioskApp mode="phone" />;
  return (
    <Routes>
      <Route path="*" element={<CustomerSessionLayout counterOnly />}>
        <Route index element={<Navigate to={indexRedirectTo} replace />} />
        <Route path="menu" element={<MenuTab />} />
        <Route path="orders" element={<OrdersPage />} />
        <Route path="cart" element={<CartPage />} />
      </Route>
    </Routes>
  );
}

export function SessionRoutesKiosk() {
  debug('SessionRoutes', 'SessionRoutesKiosk render');
  return (
    <Routes>
      <Route path="*" element={<KioskApp />} />
    </Routes>
  );
}
