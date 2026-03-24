import { useEffect, useState, useCallback } from 'react';
import axios from '../api/axiosInstance.js';
import { useAuthStore } from '../store/authStore.js';
import { useRestaurant } from '../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../config/plans.js';
import { subscribeDashboardPush, isPushSupported, getNotificationPermission } from '../utils/ownerPush.js';

const DISMISS_KEY = 'rb-dashboard-push-dismiss-session';

/**
 * After login, nudge staff/owner to enable browser push (new orders, guest calls).
 */
export default function PushNotificationPrompt() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const checkVisible = useCallback(() => {
    if (typeof sessionStorage === 'undefined') return false;
    if (sessionStorage.getItem(DISMISS_KEY) === '1') return false;
    if (!user?.restaurantId && user?.role !== 'owner') return false;
    if (!restaurant || !hasPlanFeature(restaurant, 'push')) return false;
    if (!isPushSupported()) return false;
    if (getNotificationPermission() !== 'default') return false;
    return true;
  }, [user, restaurant]);

  useEffect(() => {
    setVisible(checkVisible());
  }, [checkVisible]);

  if (!visible) return null;

  return (
    <div className="pointer-events-auto fixed bottom-4 left-4 right-4 z-[90] mx-auto max-w-md rounded-xl border border-primary-200 bg-white p-4 shadow-lg">
      <p className="text-sm font-medium text-gray-900">Enable notifications?</p>
      <p className="mt-1 text-xs text-gray-600">
        Get alerts for new orders and when guests call for service from the table QR.
      </p>
      {error && <p className="mt-2 text-xs text-red-600">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError('');
            const result = await subscribeDashboardPush(axios, user);
            setBusy(false);
            if (result.ok) {
              setVisible(false);
              sessionStorage.setItem(DISMISS_KEY, '1');
            } else {
              setError(result.error || 'Could not enable notifications');
            }
          }}
          className="flex-1 rounded-lg bg-primary-600 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {busy ? '…' : 'Enable'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            sessionStorage.setItem(DISMISS_KEY, '1');
            setVisible(false);
          }}
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-600"
        >
          Not now
        </button>
      </div>
    </div>
  );
}
