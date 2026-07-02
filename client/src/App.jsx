import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { lazy, Suspense, useState, useEffect } from 'react';
import { useAuthStore } from './store/authStore.js';
import OwnerLogin from './pages/owner/OwnerLogin.jsx';
import ForgotPasswordPage from './pages/owner/ForgotPasswordPage.jsx';
import SuperadminLogin from './pages/superadmin/SuperadminLogin.jsx';
import OnboardingWizard from './pages/owner/OnboardingWizard.jsx';
import QuickIdentity from './pages/owner/onboarding/QuickIdentity.jsx';
import MenuFirst from './pages/owner/onboarding/MenuFirst.jsx';
import Launchpad from './pages/owner/Launchpad.jsx';
import Dashboard from './pages/owner/Dashboard.jsx';
import MenuManager from './pages/owner/MenuManager.jsx';
import UpsellConfig from './pages/owner/UpsellConfig.jsx';
import MenuIntelligencePage from './pages/owner/MenuIntelligencePage.jsx';
import OwnerLayout from './layouts/OwnerLayout.jsx';
import ReportsLayout from './layouts/ReportsLayout.jsx';
import ReportsGstPage from './pages/owner/ReportsGstPage.jsx';
import ReportsPnlPage from './pages/owner/ReportsPnlPage.jsx';
import ExpenseReportPage from './pages/owner/ExpenseReportPage.jsx';
import SuperadminLayout from './layouts/SuperadminLayout.jsx';
import SuperadminDashboard from './pages/superadmin/SuperadminDashboard.jsx';
import KitchenDisplay from './pages/kitchen/KitchenDisplay.jsx';
import CaptainQueue from './pages/captain/CaptainQueue.jsx';
import RoomsPage from './pages/owner/RoomsPage.jsx';
import RoomOrdersPage from './pages/owner/RoomOrdersPage.jsx';
import ReviewsPage from './pages/owner/ReviewsPage.jsx';
import ComplaintsPage from './pages/owner/ComplaintsPage.jsx';
import CustomersPage from './pages/owner/CustomersPage.jsx';
import SupportPage from './pages/owner/SupportPage.jsx';
import RidersPage from './pages/owner/RidersPage.jsx';
import OrdersPage from './pages/owner/OrdersPage.jsx';
import ComplaintsQueue from './pages/superadmin/ComplaintsQueue.jsx';
import SupportQueuePage from './pages/superadmin/SupportQueuePage.jsx';
import AlertsPage from './pages/superadmin/AlertsPage.jsx';
import LandingPage from './pages/LandingPage.jsx';
import LeadsPage from './pages/superadmin/LeadsPage.jsx';
import CreateRestaurantPage from './pages/superadmin/CreateRestaurantPage.jsx';
import RestaurantsPage from './pages/superadmin/RestaurantsPage.jsx';
const AnalyticsPage = lazy(() => import('./pages/owner/AnalyticsPage.jsx'));
import MenuDoctor from './pages/owner/MenuDoctor.jsx';
import TableMapPage from './pages/owner/TableMapPage.jsx';
import TablesPage from './pages/owner/TablesPage.jsx';
import TakeOrderPage from './pages/owner/TakeOrderPage.jsx';
import StaffPage from './pages/owner/StaffPage.jsx';
import OffersPage from './pages/owner/OffersPage.jsx';
import ServiceSlotsPage from './pages/owner/ServiceSlotsPage.jsx';
import MarketingPage from './pages/owner/MarketingPage.jsx';
import InventoryPage from './pages/owner/InventoryPage.jsx';
import AggregatorHubPage from './pages/owner/AggregatorHubPage.jsx';
import UnifiedInventoryPage from './pages/owner/UnifiedInventoryPage.jsx';
import InventoryRouteGate from './pages/owner/InventoryRouteGate.jsx';
import InventoryHome from './pages/owner/inventory/InventoryHome.jsx';
import StockTakeToday from './pages/owner/inventory/StockTakeToday.jsx';
import AllStock from './pages/owner/inventory/AllStock.jsx';
import Restock from './pages/owner/inventory/Restock.jsx';
import OrderSupplies from './pages/owner/inventory/OrderSupplies.jsx';
import RecipesMixes from './pages/owner/inventory/RecipesMixes.jsx';
import StockLinkPage from './pages/owner/inventory/StockLinkPage.jsx';
import InventoryReports from './pages/owner/inventory/InventoryReports.jsx';
import LogWaste from './pages/owner/inventory/LogWaste.jsx';
import PackagingRules from './pages/owner/inventory/PackagingRules.jsx';
import PrepToday from './pages/owner/PrepToday.jsx';
import ShiftReportsPage from './pages/owner/ShiftReportsPage.jsx';
import ExpensesPage from './pages/owner/expenses/ExpensesPage.jsx';
import CashRegisterPage from './pages/owner/cash-register/CashRegisterPage.jsx';
import SettingsPage from './pages/owner/SettingsPage.jsx';
import SwitchGuidePage from './pages/help/SwitchGuidePage.jsx';
import QsrPosPage from './pages/owner/QsrPosPage.jsx';
import SpotMapRouteGate from './pages/owner/SpotMapRouteGate.jsx';
import SpotMapPage from './pages/owner/spotmap/SpotMapPage.jsx';
import FullScreenPos from './pages/owner/spotmap/FullScreenPos.jsx';
import ComboTemplateManager from './pages/owner/ComboTemplateManager.jsx';
import ConnectConsentPage from './pages/owner/connect/ConnectConsentPage.jsx';
import ConnectImportPage from './pages/owner/connect/ConnectImportPage.jsx';
import ConnectFirstPulsePage from './pages/owner/connect/ConnectFirstPulsePage.jsx';
import DecisionTreeBuilder from './pages/owner/DecisionTreeBuilder.jsx';
import ChangePasswordPage from './pages/superadmin/ChangePasswordPage.jsx';
import AdminManagementPage from './pages/superadmin/AdminManagementPage.jsx';
import RestaurantDetailPage from './pages/superadmin/RestaurantDetailPage.jsx';
import PaymentsPage from './pages/superadmin/PaymentsPage.jsx';
import RevenuePage from './pages/superadmin/RevenuePage.jsx';
import PipelinePage from './pages/superadmin/PipelinePage.jsx';
import DynoHealthPage from './pages/superadmin/DynoHealthPage.jsx';
const SystemHealthPage = lazy(() => import('./pages/superadmin/SystemHealthPage.jsx'));
const FinderInsightsPage = lazy(() => import('./pages/superadmin/FinderInsightsPage.jsx'));
const BrainPage = lazy(() => import('./pages/owner/BrainPage.jsx'));


function App() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    useAuthStore.getState().restoreSession().finally(() => setReady(true));
  }, []);

  if (!ready) {
    return (
      <div className="flex items-center justify-center h-screen">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-orange-500" />
      </div>
    );
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/landing" element={<LandingPage />} />
        <Route path="/login" element={<OwnerLogin />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/register" element={<QuickIdentity />} />
        <Route path="/superadmin/login" element={<SuperadminLogin />} />
        <Route path="/superadmin/change-password" element={<ChangePasswordPage />} />
        {/* Chrome-free full-screen POS — outside OwnerLayout, provides its own auth + RestaurantProvider */}
        <Route path="/pos" element={<FullScreenPos />} />
        <Route path="/" element={<OwnerLayout />}>
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="brain" element={<Suspense fallback={<div className="flex items-center justify-center h-64"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-orange-500" /></div>}><BrainPage /></Suspense>} />
          <Route path="analytics" element={<Suspense fallback={<div className="flex items-center justify-center h-64"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-orange-500" /></div>}><AnalyticsPage /></Suspense>} />
          <Route path="menu-doctor" element={<MenuDoctor />} />
          <Route path="menu" element={<MenuManager />} />
          <Route path="menu/upsell" element={<UpsellConfig />} />
          <Route path="menu/intelligence" element={<MenuIntelligencePage />} />
          <Route path="upsell-settings" element={<Navigate to="/settings/upsell" replace />} />
          <Route path="menu/service-slots" element={<ServiceSlotsPage />} />
          <Route path="offers" element={<OffersPage />} />
          <Route path="orders" element={<OrdersPage />} />
          <Route path="room-orders" element={<RoomOrdersPage />} />
          <Route path="tables" element={<TablesPage />} />
          <Route path="rooms" element={<RoomsPage />} />
          <Route path="table-map" element={<TableMapPage />} />
          <Route path="take-order" element={<TakeOrderPage />} />
          <Route path="riders" element={<RidersPage />} />
          <Route path="reviews" element={<ReviewsPage />} />
          <Route path="complaints" element={<ComplaintsPage />} />
          <Route path="customers" element={<CustomersPage />} />
          <Route path="support" element={<SupportPage />} />
          <Route path="support/:ticketId" element={<SupportPage />} />
          <Route path="marketing" element={<MarketingPage />} />
          <Route path="payments" element={<Navigate to="/settings/billing" replace />} />
          <Route path="aggregator" element={<AggregatorHubPage />} />
          <Route path="settings/integrations/dyno" element={<Navigate to="/aggregator" replace />} />
          <Route
            path="inventory"
            element={
              <InventoryRouteGate
                legacy={<InventoryPage />}
                next={<UnifiedInventoryPage />}
                home={<div className="inv-fade"><InventoryHome /></div>}
              />
            }
          />
          {/* Direction-D job screens — full-screen replacements (not nested under the home) */}
          <Route path="inventory/take"    element={<div className="inv-fade"><StockTakeToday /></div>} />
          <Route path="inventory/stock"   element={<div className="inv-fade"><AllStock /></div>} />
          <Route path="inventory/restock" element={<div className="inv-fade"><Restock /></div>} />
          <Route path="inventory/order"   element={<div className="inv-fade"><OrderSupplies /></div>} />
          <Route path="inventory/recipes" element={<div className="inv-fade"><RecipesMixes /></div>} />
          <Route path="inventory/stock-links" element={<div className="inv-fade"><StockLinkPage /></div>} />
          <Route path="inventory/reports" element={<div className="inv-fade"><InventoryReports /></div>} />
          <Route path="inventory/waste"      element={<div className="inv-fade"><LogWaste /></div>} />
          <Route path="inventory/packaging" element={<div className="inv-fade"><PackagingRules /></div>} />
          <Route path="daily-stock" element={<InventoryRouteGate legacy={<InventoryPage />} next={<UnifiedInventoryPage />} legacyQuery="tab=daily-stock" newQuery="view=register" />} />
          <Route path="prep-today" element={<PrepToday />} />
          <Route path="shift-reports" element={<Navigate to="/reports/shifts" replace />} />
          <Route path="reports" element={<ReportsLayout />}>
            <Route index element={<Navigate to="/reports/gst" replace />} />
            <Route path="gst" element={<ReportsGstPage />} />
            <Route path="pnl" element={<ReportsPnlPage />} />
            <Route path="shifts" element={<ShiftReportsPage />} />
            <Route path="expenses" element={<ExpenseReportPage />} />
          </Route>
          <Route path="expenses" element={<ExpensesPage />} />
          <Route path="cash-register" element={<CashRegisterPage />} />
          <Route path="onboarding" element={<OnboardingWizard />} />
          <Route path="onboarding/menu" element={<MenuFirst />} />
          <Route path="launchpad" element={<Launchpad />} />
          <Route path="staff" element={<StaffPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="settings/:category" element={<SettingsPage />} />
          <Route path="kitchen" element={<KitchenDisplay />} />
          <Route path="kitchen/settings" element={<Navigate to="/settings/kitchen" replace />} />
          <Route path="captain" element={<CaptainQueue />} />
          <Route path="qsr-pos" element={<SpotMapRouteGate legacy={<QsrPosPage />} spotMap={<SpotMapPage />} />} />
          <Route path="combo-templates" element={<ComboTemplateManager />} />
          <Route path="ordering-flow" element={<DecisionTreeBuilder />} />
          <Route path="help/:slug" element={<SwitchGuidePage />} />
          <Route path="connect/consent" element={<ConnectConsentPage />} />
          <Route path="connect/import" element={<ConnectImportPage />} />
          <Route path="connect/first-pulse" element={<ConnectFirstPulsePage />} />
        </Route>
        <Route path="/superadmin" element={<SuperadminLayout />}>
          <Route index element={<SuperadminDashboard />} />
          <Route path="restaurants/new" element={<CreateRestaurantPage />} />
          <Route path="restaurants" element={<RestaurantsPage />} />
          <Route path="restaurants/:id" element={<RestaurantDetailPage />} />
          <Route path="complaints" element={<ComplaintsQueue />} />
          <Route path="support" element={<SupportQueuePage />} />
          <Route path="alerts" element={<AlertsPage />} />
          <Route path="pipeline" element={<PipelinePage />} />
          <Route path="leads" element={<LeadsPage />} />
          <Route path="payments" element={<PaymentsPage />} />
          <Route path="revenue" element={<RevenuePage />} />
          <Route path="admins" element={<AdminManagementPage />} />
          <Route path="system-health" element={<Suspense fallback={<div className="flex items-center justify-center h-64"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-orange-500" /></div>}><SystemHealthPage /></Suspense>} />
          <Route path="aggregator/health" element={<DynoHealthPage />} />
          <Route path="finder-insights" element={<Suspense fallback={<div className="flex items-center justify-center h-64"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-orange-500" /></div>}><FinderInsightsPage /></Suspense>} />
        </Route>
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
