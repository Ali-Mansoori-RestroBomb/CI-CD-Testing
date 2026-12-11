// client/src/pages/owner/spotmap/FullScreenPos.jsx
// Chrome-free /pos route — auth guard + restaurant fetch + RestaurantProvider,
// exactly mirroring OwnerLayout's data layer, minus the dashboard chrome.
//
// A floating bottom tab bar switches between the counter's working views —
// Expenses, Dashboard, Fast POS, Pickup board — each rendering the same
// component as its full dashboard page. Fast POS is the default; the pickup
// board tab is flag-gated per store (flags.pickupBoard). The chosen tab is
// sticky per device (localStorage) so a counter tablet survives reloads.

import { useState, useEffect, useCallback, lazy, Suspense } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import axios from '../../../api/axiosInstance.js';
import { useAuthStore } from '../../../store/authStore.js';
import BrandLoader from '../../../components/ui/BrandLoader.jsx';
import SignedInAvatar from '../../../components/ui/SignedInAvatar.jsx';
import { RestaurantProvider } from '../../../context/RestaurantContext.jsx';
import PrintFailureBanner from '../../../components/PrintFailureBanner.jsx';
import SpotMapPage from './SpotMapPage.jsx';
import CashDrawerReminderModal from '../../../components/CashDrawerReminderModal.jsx';
import { useWakeLock } from '../../../hooks/useWakeLock.js';
import { useNotifications } from '../../../hooks/useNotifications.js';
import { kitchenDisplayEnabled } from '../../../utils/kitchenDisplay.js';
import { loggedOutLandingPath } from '../../../utils/kdsDeviceToken.js';
import {
  enterFullscreen,
  exitFullscreen,
  isFullscreen,
  onFullscreenChange,
} from '../../../utils/fullscreen.js';

// Heavy sibling pages load on first tab switch, not with the POS bundle.
const ExpensesPage = lazy(() => import('../expenses/ExpensesPage.jsx'));
const Dashboard = lazy(() => import('../Dashboard.jsx'));
// The Pickup-board tab IS the KDS page (Make Next / Queue Board) — same
// component as /kitchen, so counter staff see exactly what the kitchen sees.
const KitchenDisplay = lazy(() => import('../../kitchen/KitchenDisplay.jsx'));
const OrdersPage = lazy(() => import('../OrdersPage.jsx'));

const VIEW_KEY = 'rb_pos_view';
const VIEWS = ['expenses', 'dashboard', 'orders', 'pos', 'board'];

/* Inline SVG tab icons (no emoji) */
const WalletIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 12V7H5a2 2 0 0 1 0-4h14v4" />
    <path d="M3 5v14a2 2 0 0 0 2 2h16v-5" />
    <path d="M18 12a2 2 0 0 0 0 4h4v-4Z" />
  </svg>
);
const ChartIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 3v16a2 2 0 0 0 2 2h16" />
    <path d="M7 13v4" /><path d="M12 9v8" /><path d="M17 5v12" />
  </svg>
);
const GridIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="3" width="7" height="7" rx="1" />
    <rect x="14" y="3" width="7" height="7" rx="1" />
    <rect x="3" y="14" width="7" height="7" rx="1" />
    <rect x="14" y="14" width="7" height="7" rx="1" />
  </svg>
);
const ReceiptIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z" />
    <path d="M8 7h8" /><path d="M8 11h8" /><path d="M8 15h5" />
  </svg>
);
const MonitorIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2" y="3" width="20" height="14" rx="2" />
    <path d="M8 21h8" />
    <path d="M12 17v4" />
  </svg>
);

const PageFallback = () => (
  <div className="flex h-full min-h-[60vh] items-center justify-center">
    <BrandLoader size={108} />
  </div>
);

export default function FullScreenPos() {
  useWakeLock(); // full-screen POS must never let the screen sleep
  const user = useAuthStore((s) => s.user);
  const navigate = useNavigate();
  const [restaurant, setRestaurant] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [isFs, setIsFs] = useState(() => isFullscreen());
  const [view, setView] = useState(() => {
    try {
      const stored = localStorage.getItem(VIEW_KEY);
      return VIEWS.includes(stored) ? stored : 'pos';
    } catch { return 'pos'; }
  });
  const switchView = (next) => {
    setView(next);
    try { localStorage.setItem(VIEW_KEY, next); } catch { /* private mode */ }
  };
  // Hide the tab bar while a POS flow (order screen / running sheet / settle) is
  // open — no mid-flow tab switches, no bar floating over modals.
  const [posFlowActive, setPosFlowActive] = useState(false);
  // Whether SuperFlashScreen/OrderScreen (which render their own inline
  // "Signed in as" avatar) currently own the POS tab, vs. the spot-grid home
  // screen, which has no header of its own and still needs the floating one.
  const [hasOwnHeaderAvatar, setHasOwnHeaderAvatar] = useState(false);
  // The board IS the point of a token system, so Flash POS always gets it; the
  // flag remains the opt-in for table-mode stores.
  const flashMode = restaurant?.settings?.fastOrderMode === 'takeaway';
  // The setting sits above both: an outlet on printed tickets has no board, even in
  // Flash mode, where the tab is otherwise forced on.
  const pickupBoardEnabled =
    kitchenDisplayEnabled(restaurant) && (Boolean(restaurant?.flags?.pickupBoard) || flashMode);
  // A stale saved 'board' preference on a store without the flag falls back to POS.
  const activeView = view === 'board' && !pickupBoardEnabled ? 'pos' : view;

  const refetchRestaurant = useCallback(() => {
    setLoadError(false);
    axios
      .get('/restaurants/me')
      .then(({ data }) => setRestaurant(data))
      .catch(() => setLoadError(true));
  }, []);

  useEffect(() => {
    refetchRestaurant();
  }, [refetchRestaurant]);

  // Sync isFs with the browser's actual fullscreen state (handles Esc key etc.)
  useEffect(() => {
    const unsub = onFullscreenChange(() => setIsFs(isFullscreen()));
    return unsub;
  }, []);

  // The customer-order siren. This screen sits OUTSIDE OwnerLayout (App.jsx), and
  // OwnerLayout was the only caller of useNotifications — so on /pos nothing
  // listened for `notification:new` and nothing ever rang. La Tinns had the
  // pwa_order siren switched on and heard it on every dashboard page, then
  // silence the moment the counter went full screen. SpotMapPage still showed the
  // yellow "Enable sound" prompt here, so the screen offered to unlock a sound
  // that nothing would ever play.
  //
  // Exactly one instance per screen: /pos and OwnerLayout are separate routes and
  // never mount together, and nothing under this tree renders an uncontrolled
  // NotificationBell. Two live instances would double-ring, and each one's effect
  // cleanup calls the module-global stopRing(), so one could silence the other.
  //
  // Answering the siren here is approving or rejecting the order in the pending
  // bar (api/orders.js stops the ring for that order); otherwise it gives up on
  // its own after a minute (ringAlert.js DEFAULT_MAX_MS).
  //
  // Called before the auth early-returns below (rules of hooks); every effect in
  // it guards on the id, so it is inert until the restaurant has loaded.
  useNotifications(restaurant?._id);

  // Mirror ProtectedOwner's auth guard — replicate OwnerLayout's no-auth behaviour exactly.
  // `loggedOutLandingPath` is that guard's own answer, shared rather than copied: the copy
  // had already drifted, and it is the one rule ("never a login form over a kitchen pass")
  // that must not depend on which guard happens to fire.
  if (!user) return <Navigate to={loggedOutLandingPath(user)} replace />;
  if (!user.restaurantId) return <Navigate to="/login" replace />;

  if (!restaurant) {
    return (
      <div className="fixed inset-0 bg-white flex flex-col items-center justify-center gap-4">
        {loadError ? (
          <>
            <p className="text-sm text-slate-600">Couldn't load the POS. Check your connection.</p>
            <div className="flex items-center gap-2">
              <button
                onClick={refetchRestaurant}
                className="min-h-[44px] rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-600 cursor-pointer"
              >
                Retry
              </button>
              <button
                onClick={() => navigate('/qsr-pos')}
                className="min-h-[44px] rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Back to dashboard
              </button>
            </div>
          </>
        ) : (
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-orange-500" />
        )}
      </div>
    );
  }

  const tabs = [
    { key: 'expenses', label: 'Expenses', icon: <WalletIcon /> },
    { key: 'dashboard', label: 'Dashboard', icon: <ChartIcon /> },
    { key: 'orders', label: 'Orders', icon: <ReceiptIcon /> },
    { key: 'pos', label: 'Fast POS', icon: <GridIcon /> },
    ...(pickupBoardEnabled ? [{ key: 'board', label: 'Pickup board', icon: <MonitorIcon /> }] : []),
  ];

  return (
    <RestaurantProvider restaurant={restaurant} refetchRestaurant={refetchRestaurant}>
      {/* Cash-drawer open/close popup also on the chrome-free full-screen POS */}
      <CashDrawerReminderModal restaurant={restaurant} userRole={user?.role} />
      {/* Full-bleed container — no sidebar, no header, covers the entire viewport */}
      <div className="fixed inset-0 bg-white overflow-hidden">
        {/* ── Who's signed in — top-left, so a captain handing the tablet to the
            next shift (or a manager walking past) can tell at a glance whose
            login is live without opening a menu. On the POS view it renders
            INLINE in SuperFlashScreen/OrderScreen's own header, beside the
            spot label — so it only floats as an absolute overlay here for the
            other tabs (Dashboard/Orders/Expenses/Board), which have no header
            row of their own to sit in. ── */}
        {!(activeView === 'pos' && hasOwnHeaderAvatar) && (
          <SignedInAvatar user={user} className="absolute top-2 left-2 z-[60] shadow-sm" />
        )}

        {/* ── Failed-print alert — a compact pill under the corner controls that
            expands on tap. z-[35]: above the page (SuperFlashScreen's header is
            z-30) but BELOW every sheet and modal (z-40 and up) — the POS root is
            one stacking context and the sheets do not portal, so anything higher
            would cover a settle sheet's title and close button. Renders nothing
            unless flags.printFailureAlerts is on and a printer is failing. ── */}
        <PrintFailureBanner
          floating
          className="absolute left-1/2 top-14 z-[35] w-[min(44rem,calc(100%-1rem))] -translate-x-1/2"
        />

        {/* ── Corner control bar — top-right, unobtrusive ── */}
        <div className="absolute top-2 right-2 z-[60] flex items-center gap-1.5">
          {/* Browser-fullscreen toggle — expand/compress icons; synced to fullscreenchange */}
          <button
            onClick={() => (isFs ? exitFullscreen() : enterFullscreen())}
            aria-label={isFs ? 'Exit full screen' : 'Enter full screen'}
            className="flex items-center justify-center min-h-[40px] min-w-[40px] rounded-lg bg-white border border-slate-200 px-2 py-1.5 shadow-sm hover:bg-slate-50 hover:text-slate-900 transition-colors cursor-pointer text-slate-600"
          >
            {isFs ? (
              /* Compress — exit browser fullscreen */
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M8 3v3a2 2 0 0 1-2 2H3" />
                <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
                <path d="M3 16h3a2 2 0 0 1 2 2v3" />
                <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
              </svg>
            ) : (
              /* Expand — enter browser fullscreen */
              <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M8 3H5a2 2 0 0 0-2 2v3" />
                <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
                <path d="M3 16v3a2 2 0 0 0 2 2h3" />
                <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
              </svg>
            )}
          </button>

          {/* Exit → back to dashboard Fast POS */}
          <button
            onClick={() => navigate('/qsr-pos')}
            aria-label="Back to Fast POS"
            className="flex items-center gap-1.5 min-h-[40px] rounded-lg bg-white border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 shadow-sm hover:bg-slate-50 hover:text-slate-900 transition-colors cursor-pointer"
          >
            {/* ← left-arrow icon (inline SVG, no emoji) */}
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M19 12H5" />
              <path d="M12 19l-7-7 7-7" />
            </svg>
            Exit
          </button>
        </div>

        {/* ── Active view. Inactive views unmount (SpotMap keyboard shortcuts and
            polling must stop when it's hidden). Embedded pages scroll inside a
            padded container with room for the floating tab bar. ── */}
        {activeView === 'pos' && (
          <SpotMapPage fullscreen onFlowChange={setPosFlowActive} onHeaderAvatarChange={setHasOwnHeaderAvatar} />
        )}
        {activeView === 'board' && (
          <div className="h-full overflow-y-auto bg-slate-50 px-4 pt-4 pb-28 sm:px-6">
            <Suspense fallback={<PageFallback />}><KitchenDisplay /></Suspense>
          </div>
        )}
        {activeView === 'orders' && (
          <div className="h-full overflow-y-auto bg-slate-50 px-4 pt-4 pb-28 sm:px-6">
            <Suspense fallback={<PageFallback />}><OrdersPage /></Suspense>
          </div>
        )}
        {activeView === 'expenses' && (
          <div className="h-full overflow-y-auto bg-slate-50 px-4 pt-4 pb-28 sm:px-6">
            <Suspense fallback={<PageFallback />}><ExpensesPage /></Suspense>
          </div>
        )}
        {activeView === 'dashboard' && (
          <div className="h-full overflow-y-auto bg-slate-50 px-4 pt-4 pb-28 sm:px-6">
            <Suspense fallback={<PageFallback />}><Dashboard /></Suspense>
          </div>
        )}

        {/* ── Floating bottom tab bar — sticky over every view (incl. the board's
            z-50 overlay) so the cashier can always switch back. ── */}
        {!(activeView === 'pos' && posFlowActive) && (
        <nav
          aria-label="POS views"
          // bottom-20 (mobile only, cleared at md+) when SuperFlashScreen/OrderScreen
          // owns the screen — both pin their own full-width cart/Pay bar to the very
          // bottom on mobile (no such bar exists on desktop, where their cart lives in
          // a side panel), and this pill would otherwise render on top of it.
          className={`absolute ${activeView === 'pos' && hasOwnHeaderAvatar ? 'bottom-20' : 'bottom-3'} md:bottom-3 left-1/2 z-[60] -translate-x-1/2 flex items-center gap-1 rounded-full border border-slate-200 bg-white/90 p-1.5 shadow-lg backdrop-blur`}
        >
          {tabs.map((t) => {
            const active = activeView === t.key;
            return (
              <button
                key={t.key}
                onClick={() => switchView(t.key)}
                aria-current={active ? 'page' : undefined}
                className={`flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[13px] font-semibold transition-colors cursor-pointer min-h-[40px] ${
                  active ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {t.icon}
                <span className="hidden sm:inline">{t.label}</span>
              </button>
            );
          })}
        </nav>
        )}
      </div>
    </RestaurantProvider>
  );
}
