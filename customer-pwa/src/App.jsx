import { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Routes, Route, useLocation } from 'react-router-dom';
import InstallPrompt from './InstallPrompt.jsx';
import LandingPage from './pages/LandingPage.jsx';
import PWAHomePage from './pages/PWAHomePage.jsx';
import WaitlistViewPage from './pages/WaitlistViewPage.jsx';
import MenuPreviewPage from './pages/MenuPreviewPage.jsx';
import { RouteErrorBoundary } from './RouteErrorBoundary.jsx';
import { debug } from './debug.js';
import { isStandalone } from './utils/device.js';
import ScanPage from './pages/ScanPage.jsx';
import PaymentCallback from './components/menu/PaymentCallback.jsx';
import SlugResolverPage from './pages/SlugResolverPage.jsx';

function HomeOrLanding() {
  return isStandalone() ? <PWAHomePage /> : <LandingPage />;
}

const MarketingMenuPage = lazy(() => import('./pages/marketing/MarketingMenuPage.jsx'));
const MarketingReviewPage = lazy(() => import('./pages/marketing/MarketingReviewPage.jsx'));
const EventRsvpPage = lazy(() => import('./pages/marketing/EventRsvpPage.jsx'));

const SessionRoutesDineIn = lazy(() =>
  import('./SessionRoutes.jsx')
    .then((m) => {
      debug('SessionChunk', 'dine-in chunk loaded');
      return { default: m.SessionRoutesDineIn };
    })
    .catch((err) => {
      debug('SessionChunk', 'dine-in chunk load FAILED', err);
      throw err;
    })
);
const SessionRoutesDelivery = lazy(() =>
  import('./SessionRoutes.jsx')
    .then((m) => {
      debug('SessionChunk', 'delivery chunk loaded');
      return { default: m.SessionRoutesDelivery };
    })
    .catch((err) => {
      debug('SessionChunk', 'delivery chunk load FAILED', err);
      throw err;
    })
);
const SessionRoutesCounter = lazy(() =>
  import('./SessionRoutes.jsx')
    .then((m) => {
      debug('SessionChunk', 'counter chunk loaded');
      return { default: m.SessionRoutesCounter };
    })
    .catch((err) => {
      debug('SessionChunk', 'counter chunk load FAILED', err);
      throw err;
    })
);
const SessionRoutesKiosk = lazy(() =>
  import('./SessionRoutes.jsx')
    .then((m) => {
      debug('SessionChunk', 'kiosk chunk loaded');
      return { default: m.SessionRoutesKiosk };
    })
    .catch((err) => {
      debug('SessionChunk', 'kiosk chunk load FAILED', err);
      throw err;
    })
);

function SessionFallback() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50">
      <p className="text-gray-500">Loading…</p>
    </div>
  );
}

function AppRoutes() {
  const location = useLocation();
  useEffect(() => {
    debug('Router', 'location', location.pathname);
  }, [location.pathname]);

  return (
    <Routes>
      <Route path="/order/:slug" element={<SlugResolverPage />} />
      <Route path="/w/:restaurantId" element={<WaitlistViewPage />} />
      <Route path="/r/:restaurantId/menu-preview" element={<MenuPreviewPage />} />
      <Route
        path="/menu/:restaurantId"
        element={
          <Suspense fallback={<SessionFallback />}>
            <MarketingMenuPage />
          </Suspense>
        }
      />
      <Route
        path="/e/:restaurantId/:eventId"
        element={
          <Suspense fallback={<SessionFallback />}>
            <EventRsvpPage />
          </Suspense>
        }
      />
      <Route
        path="/rev/:restaurantId"
        element={
          <Suspense fallback={<SessionFallback />}>
            <MarketingReviewPage />
          </Suspense>
        }
      />
      <Route path="/scan" element={<ScanPage />} />
      <Route path="/payment/callback" element={<PaymentCallback />} />
      <Route
        path="/r/:restaurantId/t/:tableToken/*"
        element={
          <RouteErrorBoundary>
            <Suspense fallback={<SessionFallback />}>
              <SessionRoutesDineIn />
            </Suspense>
          </RouteErrorBoundary>
        }
      />
      <Route
        path="/r/:restaurantId/delivery/*"
        element={
          <RouteErrorBoundary>
            <Suspense fallback={<SessionFallback />}>
              <SessionRoutesDelivery />
            </Suspense>
          </RouteErrorBoundary>
        }
      />
      <Route
        path="/r/:restaurantId/online/*"
        element={
          <RouteErrorBoundary>
            <Suspense fallback={<SessionFallback />}>
              <SessionRoutesDelivery />
            </Suspense>
          </RouteErrorBoundary>
        }
      />
      <Route
        path="/r/:restaurantId/counter/:tableToken/*"
        element={
          <RouteErrorBoundary>
            <Suspense fallback={<SessionFallback />}>
              <SessionRoutesCounter />
            </Suspense>
          </RouteErrorBoundary>
        }
      />
      <Route
        path="/r/:restaurantId/kiosk/*"
        element={
          <RouteErrorBoundary>
            <Suspense fallback={<SessionFallback />}>
              <SessionRoutesKiosk />
            </Suspense>
          </RouteErrorBoundary>
        }
      />
      <Route path="/" element={<HomeOrLanding />} />
      <Route path="*" element={<HomeOrLanding />} />
    </Routes>
  );
}

export default function App() {
  useEffect(() => {
    debug('App', 'mounted');
  }, []);

  return (
    <BrowserRouter
      future={{
        v7_startTransition: true,
        v7_relativeSplatPath: true,
      }}
    >
      <InstallPrompt />
      <AppRoutes />
    </BrowserRouter>
  );
}
