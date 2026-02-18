import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import InstallPrompt from './InstallPrompt.jsx';
import CustomerSessionLayout from './layouts/CustomerSessionLayout.jsx';
import MenuTab from './pages/customer/MenuTab.jsx';
import OrdersPage from './pages/customer/OrdersPage.jsx';
import CartPage from './pages/customer/CartPage.jsx';
import MorePage from './pages/customer/MorePage.jsx';
import LandingPage from './pages/LandingPage.jsx';
import WaitlistViewPage from './pages/WaitlistViewPage.jsx';

export default function App() {
  return (
    <BrowserRouter>
      <InstallPrompt />
      <Routes>
        <Route path="/w/:restaurantId" element={<WaitlistViewPage />} />
        <Route path="/r/:restaurantId/t/:tableToken" element={<CustomerSessionLayout />}>
          <Route index element={<Navigate to="menu" replace />} />
          <Route path="menu" element={<MenuTab />} />
          <Route path="orders" element={<OrdersPage />} />
          <Route path="cart" element={<CartPage />} />
          <Route path="more" element={<MorePage />} />
        </Route>
        <Route path="/r/:restaurantId/delivery" element={<CustomerSessionLayout deliveryOnly />}>
          <Route index element={<Navigate to="menu" replace />} />
          <Route path="menu" element={<MenuTab />} />
          <Route path="orders" element={<OrdersPage />} />
          <Route path="cart" element={<CartPage />} />
          <Route path="more" element={<MorePage />} />
        </Route>
        <Route path="*" element={<LandingPage />} />
      </Routes>
    </BrowserRouter>
  );
}

