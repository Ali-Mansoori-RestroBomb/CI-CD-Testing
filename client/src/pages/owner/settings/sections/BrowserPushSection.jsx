/**
 * BrowserPushSection — owner browser push notification subscription.
 *
 * Source: original SettingsPage.jsx ~1042-1086
 * Gate: hasPlanFeature(r, 'push') — enforced at section level in the registry.
 *
 * Props: { restaurant, refetch, notify }
 *   Uses the original subscribeForNewOrderNotifications() call (unchanged).
 *   Replaces setSuccess/setError with notify('success'/'error', msg).
 *
 * API: POST /restaurants/me/push-subscription (via subscribeForNewOrderNotifications)
 *
 * ui-ux-pro-max guidance:
 *   - Button disabled when already granted (loading-buttons, Priority 2)
 *   - loading spinner while subscribing (loading-buttons, Priority 2)
 *   - Permission status text (forms feedback, Priority 8)
 *   - Helpful text for home-screen add (progressive-disclosure, Priority 8)
 *   - No emoji — text descriptions only (no-emoji-icons, Priority 4)
 */
import { useState } from 'react';
import axios from '../../../../api/axiosInstance.js';
import Button from '../../../../components/ui/Button.jsx';
import {
  isPushSupported,
  getNotificationPermission,
  subscribeForNewOrderNotifications,
  OWNER_PUSH_DEVICE_OK_KEY,
} from '../../../../utils/ownerPush.js';

export default function BrowserPushSection({ notify }) {
  const [pushSubscribing, setPushSubscribing] = useState(false);

  const handleSubscribe = async () => {
    setPushSubscribing(true);
    const result = await subscribeForNewOrderNotifications((path, data) =>
      axios.post(path, data),
    );
    if (result.ok) {
      try {
        localStorage.setItem(OWNER_PUSH_DEVICE_OK_KEY, '1');
      } catch {
        /* ignore */
      }
      notify(
        'success',
        "Notifications enabled! You'll get a push when new orders arrive.",
      );
    } else {
      notify('error', result.error || 'Failed to enable');
    }
    setPushSubscribing(false);
  };

  if (!isPushSupported()) {
    return (
      <p className="text-sm text-slate-500">
        Push notifications require HTTPS, a supported browser, and VAPID configuration.
        Contact support if you need help.
      </p>
    );
  }

  const permission = getNotificationPermission();

  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">
        Permission:{' '}
        <span className="font-medium capitalize">{permission}</span>
      </p>

      <Button
        variant="outline"
        onClick={handleSubscribe}
        disabled={pushSubscribing || permission === 'granted'}
        loading={pushSubscribing}
      >
        {permission === 'granted'
          ? 'Notifications enabled'
          : 'Enable new order notifications'}
      </Button>

      <p className="text-xs text-slate-500">
        Add to home screen: Use your browser&apos;s &quot;Add to Home Screen&quot; or
        &quot;Install app&quot; option for reliable push when the app is in background.
      </p>
    </div>
  );
}
