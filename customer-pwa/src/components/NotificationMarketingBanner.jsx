import { useState } from 'react';
import { getPushSubscription, getAskedKey, getSoftDeclinedKey, requestPermissionAndSubscribe, getPostDenyRecoveryMessage } from '../utils/push.js';
import { registerPushSubscription, registerMarketingPushSubscription } from '../api.js';

/**
 * Pre-permission modal: branded slide-up sheet shown when user clicks "Notify me when ready".
 * No auto-timer; only shown when visible=true (triggered from OrderConfirmation).
 */
export function NotificationPrePermissionModal({
  visible,
  onClose,
  restaurantId,
  restaurantName,
  orderId,
  onSuccess,
  metadata,
}) {
  const [loading, setLoading] = useState(false);

  const handleYes = () => {
    if (!restaurantId || typeof Notification === 'undefined') return;
    setLoading(true);
    requestPermissionAndSubscribe()
      .then((json) => {
        if (!json) {
          setLoading(false);
          onClose();
          return;
        }
        const orderPromise = orderId ? registerPushSubscription(orderId, json) : Promise.resolve();
        const marketingPayload = metadata ? { ...json, ...metadata } : json;
        const marketingPromise = registerMarketingPushSubscription(restaurantId, marketingPayload);
        return Promise.all([orderPromise, marketingPromise]).then(() => {
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem(getAskedKey(restaurantId), '1');
          }
          if (typeof onSuccess === 'function') onSuccess();
          onClose();
        });
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  const handleNotNow = () => {
    if (restaurantId && typeof localStorage !== 'undefined') {
      localStorage.setItem(getSoftDeclinedKey(restaurantId), '1');
    }
    onClose();
  };

  if (!visible) return null;

  const name = restaurantName || 'this restaurant';
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4 safe-area-inset-bottom" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-t-2xl border border-gray-200 bg-white p-5 shadow-xl">
        <p className="mb-1 text-base font-semibold text-gray-900">Stay updated on your order</p>
        <p className="mb-4 text-sm text-gray-600">We&apos;ll only send you:</p>
        <ul className="mb-5 list-inside list-disc space-y-1 text-sm text-gray-600">
          <li>When your order starts preparing</li>
          <li>When it&apos;s ready</li>
          <li>Occasional offers from {name}</li>
        </ul>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleYes}
            disabled={loading}
            className="flex-1 rounded-xl bg-primary-600 px-4 py-3 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-60"
          >
            {loading ? 'Allow…' : 'Yes, notify me'}
          </button>
          <button
            type="button"
            onClick={handleNotNow}
            disabled={loading}
            className="rounded-xl border border-gray-200 px-4 py-3 text-sm text-gray-600 hover:bg-gray-50"
          >
            Not now
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Small recovery banner when permission is denied, with "Show me how" drawer.
 */
export function NotificationRecoveryBanner({ visible, onDismiss }) {
  const [showDrawer, setShowDrawer] = useState(false);
  const message = getPostDenyRecoveryMessage();

  if (!visible) return null;

  return (
    <>
      <div className="fixed bottom-4 left-4 right-4 z-40 mx-auto max-w-md rounded-xl border border-amber-200 bg-amber-50 p-3 shadow-lg safe-area-inset-bottom">
        <p className="mb-2 text-xs text-amber-900">{message.banner}</p>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setShowDrawer(true)}
            className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700"
          >
            Show me how
          </button>
          <button type="button" onClick={onDismiss} className="rounded-lg border border-amber-300 px-3 py-1.5 text-xs text-amber-800 hover:bg-amber-100">
            Dismiss
          </button>
        </div>
      </div>
      {showDrawer && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
          <div className="max-h-[70vh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-gray-200 bg-white p-5 shadow-xl">
            <p className="mb-3 font-semibold text-gray-900">Enable notifications</p>
            <ol className="list-decimal list-inside space-y-2 text-sm text-gray-700">
              {message.steps.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ol>
            <button
              type="button"
              onClick={() => setShowDrawer(false)}
              className="mt-4 w-full rounded-xl bg-primary-600 py-2 text-sm font-medium text-white"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * Legacy export: no auto-timer. Renders nothing so parent controls flow via PrePermissionModal.
 * Kept for backward compatibility; layout should use NotificationPrePermissionModal + RecoveryBanner.
 */
export default function NotificationMarketingBanner() {
  return null;
}
