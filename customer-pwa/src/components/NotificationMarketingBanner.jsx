import { useState, useEffect } from 'react';
import { isIOS, isStandalone } from '../utils/device.js';
import { getPushSubscription, tryRegisterMarketingPush } from '../utils/push.js';
import { registerMarketingPushSubscription } from '../api.js';

const ASKED_KEY_PREFIX = 'tableos-marketing-push-asked-';

function getAskedKey(restaurantId) {
  return `${ASKED_KEY_PREFIX}${restaurantId || ''}`;
}

export default function NotificationMarketingBanner({ restaurantId, restaurantName }) {
  const [showBanner, setShowBanner] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!restaurantId) return;
    if (typeof Notification === 'undefined') return;
    if (isIOS() && !isStandalone()) return;
    const permission = Notification.permission;
    if (permission === 'granted') {
      tryRegisterMarketingPush(restaurantId);
      return;
    }
    if (permission === 'default') {
      const asked = localStorage.getItem(getAskedKey(restaurantId));
      if (!asked) {
        const t = setTimeout(() => setShowBanner(true), 4000);
        return () => clearTimeout(t);
      }
    }
  }, [restaurantId]);

  const handleAllow = () => {
    if (typeof Notification === 'undefined' || !restaurantId) return;
    setLoading(true);
    Notification.requestPermission()
      .then((p) => {
        if (p !== 'granted') {
          localStorage.setItem(getAskedKey(restaurantId), '1');
          setShowBanner(false);
          setLoading(false);
          return;
        }
        return getPushSubscription().then((json) => {
          if (!json) {
            setShowBanner(false);
            setLoading(false);
            return;
          }
          return registerMarketingPushSubscription(restaurantId, json)
            .then(() => localStorage.setItem(getAskedKey(restaurantId), '1'))
            .catch(() => {})
            .finally(() => {
              setShowBanner(false);
              setLoading(false);
            });
        });
      })
      .catch(() => setLoading(false));
  };

  const handleNotNow = () => {
    localStorage.setItem(getAskedKey(restaurantId), '1');
    setShowBanner(false);
  };

  if (!showBanner) return null;

  const name = restaurantName || 'this restaurant';
  return (
    <div className="fixed bottom-4 left-4 right-4 z-40 mx-auto max-w-md rounded-xl border border-gray-200 bg-white p-4 shadow-lg ring-1 ring-black/5 safe-area-inset-bottom">
      <p className="mb-1 text-sm font-medium text-gray-900">Stay updated</p>
      <p className="mb-4 text-xs text-gray-600">
        Get order updates and occasional offers from {name}. No spam.
      </p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={handleAllow}
          disabled={loading}
          className="flex-1 rounded-lg bg-primary-600 px-3 py-2 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-60"
        >
          {loading ? 'Allow…' : 'Allow'}
        </button>
        <button
          type="button"
          onClick={handleNotNow}
          disabled={loading}
          className="rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-500 hover:bg-gray-50"
        >
          Maybe later
        </button>
      </div>
    </div>
  );
}
