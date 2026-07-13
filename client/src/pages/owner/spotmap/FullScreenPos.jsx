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
import TokenDisplay from '../../../components/TokenDisplay.jsx';
import CashDrawerReminderModal from '../../../components/CashDrawerReminderModal.jsx';
import { useWakeLock } from '../../../hooks/useWakeLock.js';
import {
  enterFullscreen,
  exitFullscreen,
  isFullscreen,
  onFullscreenChange,
} from '../../../utils/fullscreen.js';

export default function FullScreenPos() {
  useWakeLock(); // full-screen POS must never let the screen sleep
  const user = useAuthStore((s) => s.user);
  const navigate = useNavigate();
  const [restaurant, setRestaurant] = useState(null);
  const [loadError, setLoadError] = useState(false);
  const [isFs, setIsFs] = useState(() => isFullscreen());
  // POS ⇄ Pickup-board switch (flag-gated per store). Sticky across reloads so a
  // counter tab left on the board stays on the board.
  const [showBoard, setShowBoard] = useState(() => {
    try { return localStorage.getItem('rb_pos_view') === 'board'; } catch { return false; }
  });
  const toggleBoard = () => {
    setShowBoard((prev) => {
      const next = !prev;
      try { localStorage.setItem('rb_pos_view', next ? 'board' : 'pos'); } catch { /* private mode */ }
      return next;
    });
  };
  const pickupBoardEnabled = Boolean(restaurant?.flags?.pickupBoard);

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

  // Mirror ProtectedOwner's auth guard — replicate OwnerLayout's no-auth behaviour exactly
  if (!user) return <Navigate to="/login" replace />;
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

  return (
    <RestaurantProvider restaurant={restaurant} refetchRestaurant={refetchRestaurant}>
      {/* Cash-drawer open/close popup also on the chrome-free full-screen POS */}
      <CashDrawerReminderModal restaurant={restaurant} userRole={user?.role} />
      {/* Full-bleed container — no sidebar, no header, covers the entire viewport */}
      <div className="fixed inset-0 bg-white overflow-hidden">
        {/* ── Corner control bar — top-right, unobtrusive. Above the pickup board's
            fixed z-50 overlay so the switch stays reachable in board mode. ── */}
        <div className="absolute top-2 right-2 z-[60] flex items-center gap-1.5">
          {/* POS ⇄ Pickup-board switch — flag-gated per store (flags.pickupBoard) */}
          {pickupBoardEnabled && (
            <button
              onClick={toggleBoard}
              aria-label={showBoard ? 'Switch to POS' : 'Switch to pickup board'}
              className="flex items-center gap-1.5 min-h-[40px] rounded-lg bg-white border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 shadow-sm hover:bg-slate-50 hover:text-slate-900 transition-colors cursor-pointer"
            >
              {showBoard ? (
                /* grid icon — back to the POS spot map */
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="3" width="7" height="7" rx="1" />
                  <rect x="14" y="3" width="7" height="7" rx="1" />
                  <rect x="3" y="14" width="7" height="7" rx="1" />
                  <rect x="14" y="14" width="7" height="7" rx="1" />
                </svg>
              ) : (
                /* monitor icon — customer-facing pickup board */
                <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="2" y="3" width="20" height="14" rx="2" />
                  <path d="M8 21h8" />
                  <path d="M12 17v4" />
                </svg>
              )}
              {showBoard ? 'POS' : 'Pickup board'}
            </button>
          )}
          {/* Browser-fullscreen toggle — expand/compress icons; synced to fullscreenchange */}
          <button
            onClick={() => (isFs ? exitFullscreen() : enterFullscreen())}
            aria-label={isFs ? 'Exit full screen' : 'Enter full screen'}
            className="flex items-center justify-center min-h-[40px] min-w-[40px] rounded-lg bg-white border border-slate-200 px-2 py-1.5 shadow-sm hover:bg-slate-50 hover:text-slate-900 transition-colors cursor-pointer text-slate-600"
          >
            {isFs ? (
              /* Compress — exit browser fullscreen */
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
                <path d="M8 3v3a2 2 0 0 1-2 2H3" />
                <path d="M21 8h-3a2 2 0 0 1-2-2V3" />
                <path d="M3 16h3a2 2 0 0 1 2 2v3" />
                <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
              </svg>
            ) : (
              /* Expand — enter browser fullscreen */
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

        {/* SpotMapPage fills the full-bleed container; the pickup board replaces it
            when switched (its own fixed inset-0 overlay). SpotMapPage unmounts in
            board mode so its keyboard shortcuts and polling stop. */}
        {pickupBoardEnabled && showBoard ? <TokenDisplay fullScreen /> : <SpotMapPage fullscreen />}
      </div>
    </RestaurantProvider>
  );
}
