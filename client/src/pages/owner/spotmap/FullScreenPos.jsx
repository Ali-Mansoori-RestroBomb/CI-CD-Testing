// client/src/pages/owner/spotmap/FullScreenPos.jsx
// Chrome-free /pos route — auth guard + restaurant fetch + RestaurantProvider,
// exactly mirroring OwnerLayout's data layer, minus the dashboard chrome.
// Task 2 (browser-fullscreen toggle) adds its button into the control bar.

import { useState, useEffect, useCallback } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import axios from '../../../api/axiosInstance.js';
import { useAuthStore } from '../../../store/authStore.js';
import { RestaurantProvider } from '../../../context/RestaurantContext.jsx';
import SpotMapPage from './SpotMapPage.jsx';

export default function FullScreenPos() {
  const user = useAuthStore((s) => s.user);
  const navigate = useNavigate();
  const [restaurant, setRestaurant] = useState(null);

  const refetchRestaurant = useCallback(() => {
    axios
      .get('/restaurants/me')
      .then(({ data }) => setRestaurant(data))
      .catch(() => {});
  }, []);

  useEffect(() => {
    refetchRestaurant();
  }, [refetchRestaurant]);

  // Mirror ProtectedOwner's auth guard — replicate OwnerLayout's no-auth behaviour exactly
  if (!user) return <Navigate to="/login" replace />;
  if (!user.restaurantId) return <Navigate to="/login" replace />;

  if (!restaurant) {
    return (
      <div className="fixed inset-0 bg-white flex items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-orange-500" />
      </div>
    );
  }

  return (
    <RestaurantProvider restaurant={restaurant} refetchRestaurant={refetchRestaurant}>
      {/* Full-bleed container — no sidebar, no header, covers the entire viewport */}
      <div className="fixed inset-0 bg-white overflow-hidden">
        {/* ── Corner control bar — top-right, unobtrusive ── */}
        <div className="absolute top-2 right-2 z-10 flex items-center gap-1.5">
          {/* Placeholder: Task 2 browser-fullscreen toggle button goes here */}

          {/* Exit → back to dashboard Fast POS */}
          <button
            onClick={() => navigate('/qsr-pos')}
            aria-label="Exit full screen"
            className="flex items-center gap-1.5 min-h-[44px] rounded-lg bg-white/90 border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 shadow-sm hover:bg-slate-50 hover:text-slate-900 transition-colors cursor-pointer"
          >
            {/* ← left-arrow icon (inline SVG, no emoji) */}
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M19 12H5" />
              <path d="M12 19l-7-7 7-7" />
            </svg>
            Exit
          </button>
        </div>

        {/* SpotMapPage fills the full-bleed container */}
        <SpotMapPage fullscreen />
      </div>
    </RestaurantProvider>
  );
}
