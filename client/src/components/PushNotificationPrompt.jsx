import { useEffect, useState, useCallback } from 'react';
import axios from '../api/axiosInstance.js';
import { useAuthStore } from '../store/authStore.js';
import { useRestaurant } from '../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../config/plans.js';
import {
  subscribeDashboardPush,
  isPushSupported,
  getNotificationPermission,
  OWNER_PUSH_DEVICE_OK_KEY,
} from '../utils/ownerPush.js';

const DISMISS_KEY = 'rb-dashboard-push-dismiss-session';

/** ask = browser hasn’t decided yet; register = allowed but device not subscribed server-side; denied = blocked */
function getBannerMode(user, restaurant) {
  if (typeof sessionStorage === 'undefined' || typeof localStorage === 'undefined') return null;
  if (sessionStorage.getItem(DISMISS_KEY) === '1') return null;
  if (!user?.restaurantId && user?.role !== 'owner') return null;
  if (!restaurant || !hasPlanFeature(restaurant, 'push')) return null;
  if (!isPushSupported()) return null;

  const perm = getNotificationPermission();
  if (perm === 'denied') return 'denied';
  if (perm === 'default') return 'ask';
  if (perm === 'granted') {
    if (localStorage.getItem(OWNER_PUSH_DEVICE_OK_KEY) === '1') return null;
    return 'register';
  }
  return null;
}

/**
 * After login, nudge staff/owner to enable browser push (new orders, guest calls).
 * Previously only showed when permission was "default", so users who already allowed
 * the site never saw the prompt and never POSTed a push subscription.
 */
export default function PushNotificationPrompt() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const [mode, setMode] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refreshMode = useCallback(() => {
    setMode(getBannerMode(user, restaurant));
  }, [user, restaurant]);

  useEffect(() => {
    refreshMode();
  }, [refreshMode]);

  const onEnableSuccess = () => {
    try {
      localStorage.setItem(OWNER_PUSH_DEVICE_OK_KEY, '1');
      sessionStorage.setItem(DISMISS_KEY, '1');
    } catch (_) {
      /* ignore */
    }
    setMode(null);
  };

  const dismiss = () => {
    try {
      sessionStorage.setItem(DISMISS_KEY, '1');
    } catch (_) {
      /* ignore */
    }
    setMode(null);
  };

  if (!mode) return null;

  const title =
    mode === 'denied'
      ? 'Notifications are off for this site'
      : mode === 'register'
        ? 'Finish push setup on this device'
        : 'Enable notifications?';
  const description =
    mode === 'denied'
      ? 'Unblock notifications in your browser (lock or site icon → Permissions → Notifications), then open Settings → General → Notifications and tap Enable. Or ask on a device where the site is allowed to notify you.'
      : mode === 'register'
        ? 'You already allowed this site to notify you — register this device so new orders and guest calls can wake the dashboard when it’s in the background.'
        : 'Get alerts for new orders and when guests call for service from the table QR.';

  return (
    <div className="pointer-events-auto fixed bottom-4 left-4 right-4 z-[90] mx-auto max-w-md rounded-xl border border-primary-200 bg-white p-4 shadow-lg">
      <p className="text-sm font-medium text-gray-900">{title}</p>
      <p className="mt-1 text-xs text-gray-600">{description}</p>
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
      <div className="mt-3 flex gap-2">
        {mode !== 'denied' && (
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError('');
              const result = await subscribeDashboardPush(axios, user);
              setBusy(false);
              if (result.ok) onEnableSuccess();
              else setError(result.error || 'Could not enable notifications');
            }}
            className="flex-1 rounded-lg bg-primary-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {busy ? '…' : mode === 'register' ? 'Register this device' : 'Enable'}
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={dismiss}
          className={`rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-600 ${mode === 'denied' ? 'flex-1' : ''}`}
        >
          {mode === 'denied' ? 'Dismiss' : 'Not now'}
        </button>
      </div>
    </div>
  );
}
