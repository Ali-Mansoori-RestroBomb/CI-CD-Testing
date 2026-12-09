import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { lazy, Suspense, useState, useEffect } from 'react';
import { useAuthStore } from './store/authStore.js';
import { notifyNativeSession } from './services/chotuNative.js';
import { useRestaurant } from './context/RestaurantContext.jsx';
import { kitchenDisplayEnabled } from './utils/kitchenDisplay.js';
import { captureKdsDeviceToken } from './utils/kdsDeviceToken.js';
import { PageLoader } from './components/ui/BrandLoader.jsx';
import OwnerLogin from './pages/owner/OwnerLogin.jsx';
// Eager: login, layouts, route gates, landing — needed for first paint / to host lazy children.
import SuperadminLogin from './pages/superadmin/SuperadminLogin.jsx';
import OwnerRoot from './layouts/OwnerRoot.jsx';
import GroupLayout from './layouts/GroupLayout.jsx';
import ReportsLayout from './layouts/ReportsLayout.jsx';
import SuperadminLayout from './layouts/SuperadminLayout.jsx';
import InventoryRouteGate from './pages/owner/InventoryRouteGate.jsx';
import InventoryV2Gate from './components/inventory/InventoryV2Gate.jsx';
import DailyStockGate from './components/inventory/DailyStockGate.jsx';
import SpotMapRouteGate from './pages/owner/SpotMapRouteGate.jsx';
import LandingPage from './pages/LandingPage.jsx';

// Lazy: every page is its own chunk so the initial bundle stays small (fast first load).
const ForgotPasswordPage = lazy(() => import('./pages/owner/ForgotPasswordPage.jsx'));
const SetPasswordPage = lazy(() => import('./pages/owner/SetPasswordPage.jsx'));
const OnboardingWizard = lazy(() => import('./pages/owner/OnboardingWizard.jsx'));
const QuickIdentity = lazy(() => import('./pages/owner/onboarding/QuickIdentity.jsx'));
const MenuFirst = lazy(() => import('./pages/owner/onboarding/MenuFirst.jsx'));
const Launchpad = lazy(() => import('./pages/owner/Launchpad.jsx'));
const Dashboard = lazy(() => import('./pages/owner/Dashboard.jsx'));
const MenuManager = lazy(() => import('./pages/owner/MenuManager.jsx'));
const UpsellConfig = lazy(() => import('./pages/owner/UpsellConfig.jsx'));
const MenuIntelligencePage = lazy(() => import('./pages/owner/MenuIntelligencePage.jsx'));
const ReportsSalesPage = lazy(() => import('./pages/owner/ReportsSalesPage.jsx'));
const ReportsGstPage = lazy(() => import('./pages/owner/ReportsGstPage.jsx'));
const ReportsPnlPage = lazy(() => import('./pages/owner/ReportsPnlPage.jsx'));
const ReportsGiveawaysPage = lazy(() => import('./pages/owner/ReportsGiveawaysPage.jsx'));
const ReportsOffersPage = lazy(() => import('./pages/owner/ReportsOffersPage.jsx'));
const MasterRegisterPage = lazy(() => import('./pages/owner/MasterRegisterPage.jsx'));
const ExpenseReportPage = lazy(() => import('./pages/owner/ExpenseReportPage.jsx'));
const SuperadminDashboard = lazy(() => import('./pages/superadmin/SuperadminDashboard.jsx'));
const KitchenDisplay = lazy(() => import('./pages/kitchen/KitchenDisplay.jsx'));
const KitchenDisplayOff = lazy(() => import('./pages/kitchen/KitchenDisplayOff.jsx'));
const CustomerPickupBoard = lazy(() => import('./pages/kitchen/CustomerPickupBoard.jsx'));
const CaptainQueue = lazy(() => import('./pages/captain/CaptainQueue.jsx'));
const RoomsPage = lazy(() => import('./pages/owner/RoomsPage.jsx'));
const RoomOrdersPage = lazy(() => import('./pages/owner/RoomOrdersPage.jsx'));
const ReviewsPage = lazy(() => import('./pages/owner/ReviewsPage.jsx'));
const ComplaintsPage = lazy(() => import('./pages/owner/ComplaintsPage.jsx'));
const OpsPage = lazy(() => import('./pages/owner/OpsPage.jsx'));
const VoiceEnrollPage = lazy(() => import('./pages/owner/VoiceEnrollPage.jsx'));
const AttendancePage = lazy(() => import('./pages/owner/hr/AttendancePage.jsx'));
const PeoplePage = lazy(() => import('./pages/owner/hr/PeoplePage.jsx'));
const AdjustmentsPage = lazy(() => import('./pages/owner/hr/AdjustmentsPage.jsx'));
const RequestsPage = lazy(() => import('./pages/owner/hr/RequestsPage.jsx'));
const BillsPage = lazy(() => import('./pages/owner/bills/BillsPage.jsx'));
const PayrollPage = lazy(() => import('./pages/owner/hr/PayrollPage.jsx'));
const CustomersPage = lazy(() => import('./pages/owner/CustomersPage.jsx'));
const SupportPage = lazy(() => import('./pages/owner/SupportPage.jsx'));
const RidersPage = lazy(() => import('./pages/owner/RidersPage.jsx'));
const OrdersPage = lazy(() => import('./pages/owner/OrdersPage.jsx'));
const ComplaintsQueue = lazy(() => import('./pages/superadmin/ComplaintsQueue.jsx'));
const SupportQueuePage = lazy(() => import('./pages/superadmin/SupportQueuePage.jsx'));
const SupportChatPage = lazy(() => import('./pages/superadmin/SupportChatPage.jsx'));
const AlertsPage = lazy(() => import('./pages/superadmin/AlertsPage.jsx'));
const LeadsPage = lazy(() => import('./pages/superadmin/LeadsPage.jsx'));
const CreateRestaurantPage = lazy(() => import('./pages/superadmin/CreateRestaurantPage.jsx'));
const QuickCreatePage = lazy(() => import('./pages/superadmin/QuickCreatePage.jsx'));
const QuickMenuPage = lazy(() => import('./pages/superadmin/QuickMenuPage.jsx'));
const CreateMarketingKitPage = lazy(() => import('./pages/superadmin/CreateMarketingKitPage.jsx'));
const MarketingKitLeadsPage = lazy(() => import('./pages/superadmin/MarketingKitLeadsPage.jsx'));
const RestaurantsPage = lazy(() => import('./pages/superadmin/RestaurantsPage.jsx'));
const AnalyticsPage = lazy(() => import('./pages/owner/AnalyticsPage.jsx'));
const MenuDoctor = lazy(() => import('./pages/owner/MenuDoctor.jsx'));
const TableMapPage = lazy(() => import('./pages/owner/TableMapPage.jsx'));
const WaitlistPage = lazy(() => import('./pages/owner/WaitlistPage.jsx'));
const TablesPage = lazy(() => import('./pages/owner/TablesPage.jsx'));
const TakeOrderPage = lazy(() => import('./pages/owner/TakeOrderPage.jsx'));
const StaffPage = lazy(() => import('./pages/owner/StaffPage.jsx'));
const OffersPage = lazy(() => import('./pages/owner/OffersPage.jsx'));
const ServiceSlotsPage = lazy(() => import('./pages/owner/ServiceSlotsPage.jsx'));
const MarketingPage = lazy(() => import('./pages/owner/MarketingPage.jsx'));
const MarketingHomePage = lazy(() => import('./pages/owner/marketing/MarketingHomePage.jsx'));
const MarketingReviewsPage = lazy(() => import('./pages/owner/marketing/MarketingReviewsPage.jsx'));
const MarketingRedeemPage = lazy(() => import('./pages/owner/marketing/RedeemPage.jsx'));
const MarketingCampaignsPage = lazy(() => import('./pages/owner/marketing/CampaignsPage.jsx'));
const MarketingContentPage = lazy(() => import('./pages/owner/marketing/ContentPage.jsx'));
const MarketingSettingsPage = lazy(() => import('./pages/owner/marketing/MarketingSettingsPage.jsx'));
const InventoryPage = lazy(() => import('./pages/owner/InventoryPage.jsx'));
const AggregatorHubPage = lazy(() => import('./pages/owner/AggregatorHubPage.jsx'));
const UnifiedInventoryPage = lazy(() => import('./pages/owner/UnifiedInventoryPage.jsx'));
const InventoryHome = lazy(() => import('./pages/owner/inventory/InventoryHome.jsx'));
const StockTakeToday = lazy(() => import('./pages/owner/inventory/StockTakeToday.jsx'));
const AllStock = lazy(() => import('./pages/owner/inventory/AllStock.jsx'));
const Restock = lazy(() => import('./pages/owner/inventory/Restock.jsx'));
const OrderSupplies = lazy(() => import('./pages/owner/inventory/OrderSupplies.jsx'));
const RecipesMixes = lazy(() => import('./pages/owner/inventory/RecipesMixes.jsx'));
const StockLinkPage = lazy(() => import('./pages/owner/inventory/StockLinkPage.jsx'));
const InventoryReports = lazy(() => import('./pages/owner/inventory/InventoryReports.jsx'));
const LogWaste = lazy(() => import('./pages/owner/inventory/LogWaste.jsx'));
const PackagingRules = lazy(() => import('./pages/owner/inventory/PackagingRules.jsx'));
const AllStockV2 = lazy(() => import('./pages/owner/inventory/v2/AllStockV2.jsx'));
const DailyRegisterV2 = lazy(() => import('./pages/owner/inventory/v2/DailyRegisterV2.jsx'));
const RecipesV2 = lazy(() => import('./pages/owner/inventory/v2/RecipesV2.jsx'));
const PurchasingGate = lazy(() => import('./pages/owner/inventory/v2/purchasing/PurchasingGate.jsx'));
const BillsGate = lazy(() => import('./pages/owner/inventory/v2/bills/BillsGate.jsx'));
const ReportsV2 = lazy(() => import('./pages/owner/inventory/v2/reports/ReportsV2.jsx'));
const PrepToday = lazy(() => import('./pages/owner/PrepToday.jsx'));
const ShiftReportsPage = lazy(() => import('./pages/owner/ShiftReportsPage.jsx'));
const ExpensesPage = lazy(() => import('./pages/owner/expenses/ExpensesPage.jsx'));
const CashRegisterPage = lazy(() => import('./pages/owner/cash-register/CashRegisterPage.jsx'));
const SettingsPage = lazy(() => import('./pages/owner/SettingsPage.jsx'));
const SwitchGuidePage = lazy(() => import('./pages/help/SwitchGuidePage.jsx'));
const QsrPosPage = lazy(() => import('./pages/owner/QsrPosPage.jsx'));
const SpotMapPage = lazy(() => import('./pages/owner/spotmap/SpotMapPage.jsx'));
const FullScreenPos = lazy(() => import('./pages/owner/spotmap/FullScreenPos.jsx'));
const ComboTemplateManager = lazy(() => import('./pages/owner/ComboTemplateManager.jsx'));
const ConnectConsentPage = lazy(() => import('./pages/owner/connect/ConnectConsentPage.jsx'));
const ConnectImportPage = lazy(() => import('./pages/owner/connect/ConnectImportPage.jsx'));
const ConnectFirstPulsePage = lazy(() => import('./pages/owner/connect/ConnectFirstPulsePage.jsx'));
const DecisionTreeBuilder = lazy(() => import('./pages/owner/DecisionTreeBuilder.jsx'));
const ChangePasswordPage = lazy(() => import('./pages/superadmin/ChangePasswordPage.jsx'));
const AdminManagementPage = lazy(() => import('./pages/superadmin/AdminManagementPage.jsx'));
const RestaurantDetailPage = lazy(() => import('./pages/superadmin/RestaurantDetailPage.jsx'));
const PaymentsPage = lazy(() => import('./pages/superadmin/PaymentsPage.jsx'));
const RevenuePage = lazy(() => import('./pages/superadmin/RevenuePage.jsx'));
const PipelinePage = lazy(() => import('./pages/superadmin/PipelinePage.jsx'));
const DynoHealthPage = lazy(() => import('./pages/superadmin/DynoHealthPage.jsx'));
const SystemHealthPage = lazy(() => import('./pages/superadmin/SystemHealthPage.jsx'));
const FinderInsightsPage = lazy(() => import('./pages/superadmin/FinderInsightsPage.jsx'));
const WhatsappAdminPage = lazy(() => import('./pages/superadmin/WhatsappAdminPage.jsx'));
const GroupsPage = lazy(() => import('./pages/superadmin/GroupsPage.jsx'));
const BrainPage = lazy(() => import('./pages/owner/BrainPage.jsx'));
const BrainRouteGate = lazy(() => import('./pages/owner/BrainRouteGate.jsx'));
const ChotuNotebook = lazy(() => import('./pages/owner/ChotuNotebook.jsx'));
const GroupHome = lazy(() => import('./pages/group/GroupHome.jsx'));
const GroupReports = lazy(() => import('./pages/group/GroupReports.jsx'));
const GroupFinance = lazy(() => import('./pages/group/GroupFinance.jsx'));
const GroupOperations = lazy(() => import('./pages/group/GroupOperations.jsx'));
const GroupMarketing = lazy(() => import('./pages/group/GroupMarketing.jsx'));
const GroupOffers = lazy(() => import('./pages/group/GroupOffers.jsx'));
const GroupBranches = lazy(() => import('./pages/group/GroupBranches.jsx'));
const GroupTeamPage = lazy(() => import('./pages/group/GroupTeamPage.jsx'));
const GroupHistoryPage = lazy(() => import('./pages/group/GroupHistoryPage.jsx'));
const GroupBills = lazy(() => import('./pages/group/GroupBills.jsx'));
const KioskPage = lazy(() => import('./pages/kiosk/KioskPage.jsx'));
const StaffAppRoutes = lazy(() => import('./pages/staffApp/StaffAppRoutes.jsx'));

/**
 * An outlet on printed tickets has no board. /kitchen still resolves — it is
 * bookmarked on counter tablets and bound to the `k` shortcut — but it explains
 * itself instead of rendering an empty board or bouncing somewhere unexpected.
 *
 * `.kds-board` is the one hook every KDS view (RailView, CafeView, the generic
 * fallback, KitchenDisplayOff) shares — see index.css's scoped `:focus-visible`
 * rule, which targets D-pad-navigable focus rings at this subtree only.
 */
function KitchenRoute() {
  const restaurant = useRestaurant();
  // A paired screen is told which board it renders (kds/bootstrap → device.screen).
  // 'pickup' is the customer-facing board of ready orders for a self-serve counter;
  // it reads the same counter orders, but it is not a kitchen board and none of the
  // KDS chrome applies. Absent for a logged-in human on /kitchen and for every
  // screen paired before the field existed, so both land on the kitchen board.
  if (restaurant?.device?.screen === 'pickup') {
    return (
      <div className="kds-board">
        <CustomerPickupBoard />
      </div>
    );
  }
  return (
    <div className="kds-board">
      {kitchenDisplayEnabled(restaurant) ? <KitchenDisplay /> : <KitchenDisplayOff />}
    </div>
  );
}

function App() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // The user is whatever the last session left in localStorage — which is exactly
    // the signal wanted here: a browser that belongs to a person does not take a
    // device token off a URL, however that URL reached it.
    captureKdsDeviceToken({ user: useAuthStore.getState().user });
    useAuthStore.getState().restoreSession().finally(() => setReady(true));
  }, []);

  // Inside the Chotu Android app, voice starts only once the app knows who signed
  // in. A no-op in a normal browser.
  useEffect(() => {
    notifyNativeSession(useAuthStore.getState().user);
    return useAuthStore.subscribe((s) => notifyNativeSession(s.user));
  }, []);

  if (!ready) {
    return (
      <PageLoader full />
    );
  }

  return (
    <BrowserRouter>
      <Suspense fallback={<PageLoader full />}>
      <Routes>
        <Route path="/landing" element={<LandingPage />} />
        <Route path="/login" element={<OwnerLogin />} />
        <Route path="/set-password" element={<SetPasswordPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        {/* Self-serve signup is closed: restaurants are provisioned by
            RestroBomb, so this route only ever created accounts nobody
            supported. Redirected rather than deleted so an old bookmark or a
            link in an email lands somewhere useful. */}
        <Route path="/register" element={<Navigate to="/login" replace />} />
        <Route path="/superadmin/login" element={<SuperadminLogin />} />
        <Route path="/superadmin/change-password" element={<ChangePasswordPage />} />
        {/* Deliberate redirect stub for an old bookmark: /superadmin/leads used to be a
            real nav destination, now folded into Pipeline. Kept working but deliberately
            NOT nested under SuperadminLayout, so it never needs a SUPERADMIN_NAV entry —
            the nav registry↔router tests (superadminNav.routes.test.js) only require
            routes inside the SuperadminLayout block to be registered. */}
        <Route path="/superadmin/leads" element={<LeadsPage />} />
        {/* Chrome-free full-screen POS — outside OwnerLayout, provides its own auth + RestaurantProvider */}
        <Route path="/pos" element={<FullScreenPos />} />
        {/* HR self-marking kiosk — a paired counter tablet, no staff session, no
            dashboard chrome. Carries a device token (see api/hrKiosk.js), not a JWT. */}
        <Route path="/hr/kiosk" element={<KioskPage />} />
        {/* Staff app screens (loaded by the Android shell) — own cookie session via GET /me,
            no dashboard chrome and no dashboard auth store. */}
        <Route path="/staff-app/*" element={<Suspense fallback={<PageLoader />}><StaffAppRoutes /></Suspense>} />
        {/* Group owner consolidated dashboard — cookie-based session, outside OwnerLayout */}
        <Route path="/group" element={<GroupLayout />}>
          <Route index element={<Suspense fallback={<PageLoader />}><GroupHome /></Suspense>} />
          <Route path="reports" element={<Suspense fallback={<PageLoader />}><GroupReports /></Suspense>} />
          <Route path="finance" element={<Suspense fallback={<PageLoader />}><GroupFinance /></Suspense>} />
          <Route path="operations" element={<Suspense fallback={<PageLoader />}><GroupOperations /></Suspense>} />
          <Route path="marketing" element={<Suspense fallback={<PageLoader />}><GroupMarketing /></Suspense>} />
          <Route path="offers" element={<Suspense fallback={<PageLoader />}><GroupOffers /></Suspense>} />
          <Route path="branches" element={<Suspense fallback={<PageLoader />}><GroupBranches /></Suspense>} />
          <Route path="team" element={<Suspense fallback={<PageLoader />}><GroupTeamPage /></Suspense>} />
          <Route path="history" element={<Suspense fallback={<PageLoader />}><GroupHistoryPage /></Suspense>} />
          <Route path="bills" element={<Suspense fallback={<PageLoader />}><GroupBills /></Suspense>} />
        </Route>
        {/* OwnerRoot picks the dashboard shell or, for a paired kitchen screen, the
            board's own shell. The child routes below are shared — a screen only ever
            reaches `kitchen`, which ProtectedOwner enforces. */}
        <Route path="/" element={<OwnerRoot />}>
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="brain" element={<Suspense fallback={<PageLoader />}><BrainRouteGate /></Suspense>} />
          <Route path="chotu" element={<Suspense fallback={<PageLoader />}><ChotuNotebook /></Suspense>} />
          <Route path="analytics" element={<Suspense fallback={<PageLoader />}><AnalyticsPage /></Suspense>} />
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
          <Route path="waitlist" element={<WaitlistPage />} />
          <Route path="take-order" element={<TakeOrderPage />} />
          <Route path="riders" element={<RidersPage />} />
          <Route path="reviews" element={<ReviewsPage />} />
          <Route path="complaints" element={<ComplaintsPage />} />
          <Route path="customers" element={<CustomersPage />} />
          <Route path="support" element={<SupportPage />} />
          <Route path="support/:ticketId" element={<SupportPage />} />
          <Route path="marketing" element={<MarketingPage />} />
          <Route path="marketing-kit" element={<MarketingHomePage />} />
          <Route path="marketing-kit/reviews" element={<MarketingReviewsPage />} />
          <Route path="marketing-kit/redeem" element={<MarketingRedeemPage />} />
          <Route path="marketing-kit/campaigns" element={<MarketingCampaignsPage />} />
          <Route path="marketing-kit/content" element={<MarketingContentPage />} />
          <Route path="marketing-kit/settings" element={<MarketingSettingsPage />} />
          <Route path="payments" element={<Navigate to="/settings/billing" replace />} />
          <Route path="aggregator" element={<AggregatorHubPage />} />
          <Route path="settings/integrations/dyno" element={<Navigate to="/aggregator" replace />} />
          <Route
            path="inventory"
            element={(
              <InventoryV2Gate
                v2={<Navigate to="/inventory/stock" replace />}
                legacy={(
                  <InventoryRouteGate
                    legacy={<InventoryPage />}
                    next={<UnifiedInventoryPage />}
                    home={<div className="inv-fade"><InventoryHome /></div>}
                  />
                )}
              />
            )}
          />
          {/* Slice 8a (S8): Take stock, Restock and Log waste are row actions on All
              stock for a v2 outlet (spec §5.1), so their old URLs redirect there.
              Flag-off outlets keep the legacy screens until Slice 8b. */}
          <Route
            path="inventory/stock"
            element={(
              <InventoryV2Gate
                v2={<div className="inv-fade"><AllStockV2 /></div>}
                legacy={<div className="inv-fade"><AllStock /></div>}
              />
            )}
          />
          <Route path="inventory/take"       element={<InventoryV2Gate v2={<Navigate to="/inventory/stock" replace />} legacy={<div className="inv-fade"><StockTakeToday /></div>} />} />
          <Route path="inventory/restock"    element={<InventoryV2Gate v2={<Navigate to="/inventory/stock" replace />} legacy={<div className="inv-fade"><Restock /></div>} />} />
          <Route path="inventory/waste"      element={<InventoryV2Gate v2={<Navigate to="/inventory/stock" replace />} legacy={<div className="inv-fade"><LogWaste /></div>} />} />
          <Route path="inventory/order"      element={<InventoryV2Gate v2={<div className="inv-fade"><PurchasingGate /></div>} legacy={<div className="inv-fade"><OrderSupplies /></div>} />} />
          <Route path="inventory/bills" element={<InventoryV2Gate v2={<div className="inv-fade"><BillsGate /></div>} legacy={<Navigate to="/inventory" replace />} />} />
          <Route path="inventory/recipes"    element={<InventoryV2Gate v2={<div className="inv-fade"><RecipesV2 /></div>}     legacy={<div className="inv-fade"><RecipesMixes /></div>} />} />
          {/* Retired in slice 5. A link item is not a separate concept in v2 — it is an
              `item` rule with one line — so it is edited in the recipe editor like
              everything else. Flag-off outlets keep the legacy screen; a bookmarked URL on
              a v2 outlet lands on the editor rather than 404ing. */}
          <Route path="inventory/stock-links" element={<InventoryV2Gate v2={<Navigate to="/inventory/recipes" replace />} legacy={<div className="inv-fade"><StockLinkPage /></div>} />} />
          <Route path="inventory/reports"    element={<InventoryV2Gate v2={<div className="inv-fade"><ReportsV2 /></div>} legacy={<div className="inv-fade"><InventoryReports /></div>} />} />
          {/* Packaging is a TAB of the v2 editor, not its own screen — spec §8 slice 5
              folds three screens into one. A flag-off outlet keeps the legacy page. */}
          <Route path="inventory/packaging"  element={<InventoryV2Gate v2={<Navigate to="/inventory/recipes" replace />} legacy={<div className="inv-fade"><PackagingRules /></div>} />} />
          <Route
            path="daily-stock"
            element={(
              <DailyStockGate
                alsoRequiresFlag="dailyRegisterV2"
                v2={<div className="inv-fade"><DailyRegisterV2 /></div>}
                legacy={<InventoryRouteGate legacy={<InventoryPage />} next={<UnifiedInventoryPage />} legacyQuery="tab=daily-stock" newQuery="view=register" />}
              />
            )}
          />
          <Route path="prep-today" element={<PrepToday />} />
          <Route path="ops" element={<OpsPage />} />
          <Route path="voice-enroll" element={<VoiceEnrollPage />} />
          <Route path="hr/attendance" element={<AttendancePage />} />
          <Route path="hr/people" element={<PeoplePage />} />
          <Route path="hr/adjustments" element={<AdjustmentsPage />} />
          <Route path="hr/requests" element={<RequestsPage />} />
          <Route path="bills" element={<BillsPage />} />
          <Route path="hr/payroll" element={<PayrollPage />} />
          <Route path="shift-reports" element={<Navigate to="/reports/shifts" replace />} />
          <Route path="reports" element={<ReportsLayout />}>
            <Route index element={<Navigate to="/reports/sales" replace />} />
            <Route path="sales" element={<ReportsSalesPage />} />
            <Route path="gst" element={<ReportsGstPage />} />
            <Route path="pnl" element={<ReportsPnlPage />} />
            <Route path="shifts" element={<ShiftReportsPage />} />
            <Route path="expenses" element={<ExpenseReportPage />} />
            <Route path="giveaways" element={<ReportsGiveawaysPage />} />
            <Route path="offers" element={<ReportsOffersPage />} />
            <Route path="master" element={<MasterRegisterPage />} />
          </Route>
          <Route path="expenses" element={<ExpensesPage />} />
          <Route path="cash-register" element={<CashRegisterPage />} />
          <Route path="onboarding" element={<OnboardingWizard />} />
          <Route path="onboarding/menu" element={<MenuFirst />} />
          <Route path="launchpad" element={<Launchpad />} />
          <Route path="staff" element={<StaffPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="settings/:category" element={<SettingsPage />} />
          <Route path="kitchen" element={<KitchenRoute />} />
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
          <Route path="restaurants/quick" element={<QuickCreatePage />} />
          <Route path="restaurants/quick/:id/menu" element={<QuickMenuPage />} />
          <Route path="marketing-kits/new" element={<CreateMarketingKitPage />} />
          <Route path="marketing-kits/leads" element={<MarketingKitLeadsPage />} />
          <Route path="restaurants" element={<RestaurantsPage />} />
          <Route path="restaurants/:id" element={<RestaurantDetailPage />} />
          <Route path="complaints" element={<ComplaintsQueue />} />
          <Route path="support" element={<SupportQueuePage />} />
          <Route path="support-chat" element={<SupportChatPage />} />
          <Route path="alerts" element={<AlertsPage />} />
          <Route path="pipeline" element={<PipelinePage />} />
          <Route path="payments" element={<PaymentsPage />} />
          <Route path="revenue" element={<RevenuePage />} />
          <Route path="admins" element={<AdminManagementPage />} />
          <Route path="system-health" element={<Suspense fallback={<PageLoader />}><SystemHealthPage /></Suspense>} />
          <Route path="aggregator/health" element={<DynoHealthPage />} />
          <Route path="finder-insights" element={<Suspense fallback={<PageLoader />}><FinderInsightsPage /></Suspense>} />
          <Route path="whatsapp" element={<Suspense fallback={<PageLoader />}><WhatsappAdminPage /></Suspense>} />
          <Route path="groups" element={<Suspense fallback={<PageLoader />}><GroupsPage /></Suspense>} />
        </Route>
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

export default App;
