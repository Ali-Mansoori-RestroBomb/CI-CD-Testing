import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api } from '@/api.js';
import { debug } from '../debug.js';

const KIOSK_SESSION_KEY = '__rb_kiosk_session';

/**
 * Kiosk URL: resolve counter table once, then reuse full counter customer flow (menu/cart/checkout).
 * Kiosk mode flag in sessionStorage drives TokenScreen + auto-reset after order (see CustomerSessionLayout).
 */
export default function KioskSessionLayout() {
  const { restaurantId } = useParams();
  const navigate = useNavigate();
  const [error, setError] = useState('');

  useEffect(() => {
    if (!restaurantId) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await api.get(`/public/restaurants/${restaurantId}/resolve-counter`);
        const { tableToken } = res.data;
        if (!tableToken || cancelled) return;
        try {
          sessionStorage.setItem(KIOSK_SESSION_KEY, '1');
        } catch {
          /* ignore */
        }
        navigate(`/r/${restaurantId}/counter/${tableToken}/menu`, { replace: true });
      } catch (err) {
        debug('Kiosk', 'init error', err);
        if (!cancelled) setError('Unable to load kiosk');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [restaurantId, navigate]);

  if (error) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-gray-50 px-6">
        <p className="text-lg font-medium text-red-500">{error}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-4 rounded-lg bg-primary-600 px-6 py-3 text-lg font-medium text-white"
        >
          Try Again
        </button>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50">
      <p className="text-lg text-gray-500">Starting kiosk…</p>
    </div>
  );
}

export function isKioskSession() {
  try {
    return sessionStorage.getItem(KIOSK_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

export function clearKioskSessionFlag() {
  try {
    sessionStorage.removeItem(KIOSK_SESSION_KEY);
  } catch {
    /* ignore */
  }
}
