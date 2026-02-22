import { Routes, Route, Navigate } from 'react-router-dom';
import CustomerSessionLayout from './layouts/CustomerSessionLayout.jsx';
import MenuTab from './pages/customer/MenuTab.jsx';
import OrdersPage from './pages/customer/OrdersPage.jsx';
import CartPage from './pages/customer/CartPage.jsx';
import MorePage from './pages/customer/MorePage.jsx';

/**
 * Session route trees in one module so they load in a single chunk.
 * Lazy-loaded from App to avoid "Cannot access before initialization" (circular deps).
 */

export function SessionRoutesDineIn() {
  return (
    <Routes>
      <Route path="/r/:restaurantId/t/:tableToken" element={<CustomerSessionLayout />}>
        <Route index element={<Navigate to="menu" replace />} />
        <Route path="menu" element={<MenuTab />} />
        <Route path="orders" element={<OrdersPage />} />
        <Route path="cart" element={<CartPage />} />
        <Route path="more" element={<MorePage />} />
      </Route>
    </Routes>
  );
}

export function SessionRoutesDelivery() {
  return (
    <Routes>
      <Route path="/r/:restaurantId/delivery" element={<CustomerSessionLayout deliveryOnly />}>
        <Route index element={<Navigate to="menu" replace />} />
        <Route path="menu" element={<MenuTab />} />
        <Route path="orders" element={<OrdersPage />} />
        <Route path="cart" element={<CartPage />} />
        <Route path="more" element={<MorePage />} />
      </Route>
    </Routes>
  );
}
