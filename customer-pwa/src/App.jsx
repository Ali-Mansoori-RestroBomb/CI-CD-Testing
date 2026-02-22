import { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import InstallPrompt from './InstallPrompt.jsx';
import LandingPage from './pages/LandingPage.jsx';
import WaitlistViewPage from './pages/WaitlistViewPage.jsx';

const SessionRoutesDineIn = lazy(() =>
  import('./SessionRoutes.jsx').then((m) => ({ default: m.SessionRoutesDineIn }))
);
const SessionRoutesDelivery = lazy(() =>
  import('./SessionRoutes.jsx').then((m) => ({ default: m.SessionRoutesDelivery }))
);

function SessionFallback() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50">
      <p className="text-gray-500">Loading…</p>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <InstallPrompt />
      <Routes>
        <Route path="/w/:restaurantId" element={<WaitlistViewPage />} />
        <Route
          path="/r/:restaurantId/t/:tableToken/*"
          element={
            <Suspense fallback={<SessionFallback />}>
              <SessionRoutesDineIn />
            </Suspense>
          }
        />
        <Route
          path="/r/:restaurantId/delivery/*"
          element={
            <Suspense fallback={<SessionFallback />}>
              <SessionRoutesDelivery />
            </Suspense>
          }
        />
        <Route path="*" element={<LandingPage />} />
      </Routes>
    </BrowserRouter>
  );
}
