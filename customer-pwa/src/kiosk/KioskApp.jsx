/**
 * KioskApp — flow shell for the dedicated kiosk experience
 * (`/r/:restaurantId/kiosk`, see docs/superpowers/specs/2026-07-09-kiosk-mode-design.md).
 *
 * Owns a single-page stage state machine:
 *   attract -> orderType -> menu -> cart -> details -> payment -> token -> attract
 *
 * This task builds only the shell: stage machine, config load, counter-token
 * resolution (the ordering context later stages place orders against), and a
 * minimal Attract stage + labeled placeholders for the rest. Real screens
 * (AttractScreen, OrderTypeScreen, MenuScreen, ...) land in Tasks 7-11 and
 * will replace the placeholder branches below without touching the machine.
 */
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../api.js';
import { debug } from '../debug.js';
import { useKioskCart } from './useKioskCart.js';
import { useKioskConfig } from './useKioskConfig.js';
import AttractScreen from './screens/AttractScreen.jsx';
import OrderTypeScreen from './screens/OrderTypeScreen.jsx';

const STAGES = ['attract', 'orderType', 'menu', 'cart', 'details', 'payment', 'token'];

export default function KioskApp() {
  const { restaurantId } = useParams();
  const { config, loading: configLoading, error: configError } = useKioskConfig(restaurantId);
  const cart = useKioskCart();

  const [stage, setStage] = useState('attract');
  const [orderType, setOrderType] = useState(null);
  const [customer, setCustomer] = useState({ name: '', phone: '' });
  const [counterTableToken, setCounterTableToken] = useState(null);
  const [counterError, setCounterError] = useState('');

  const goTo = useCallback((nextStage) => {
    if (!STAGES.includes(nextStage)) return;
    setStage(nextStage);
  }, []);

  // Resolve the counter table token once per restaurant — later stages place
  // kiosk orders against it, same context the old KioskSessionLayout resolved
  // before handing off to the counter flow.
  useEffect(() => {
    if (!restaurantId) return;
    let cancelled = false;
    setCounterError('');
    (async () => {
      try {
        const res = await api.get(`/public/restaurants/${restaurantId}/resolve-counter`);
        if (cancelled) return;
        setCounterTableToken(res.data?.tableToken || null);
      } catch (err) {
        debug('KioskApp', 'resolve-counter error', err);
        if (!cancelled) setCounterError('Unable to start kiosk');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [restaurantId]);

  // Privacy wipe: clears cart/customer/orderType and returns to Attract.
  // Wired to auto-reset + idle-timeout in Task 13.
  const resetToAttract = useCallback(() => {
    cart.clear();
    setOrderType(null);
    setCustomer({ name: '', phone: '' });
    setStage('attract');
  }, [cart]);

  if (configLoading) {
    return (
      <div
        className="flex min-h-screen items-center justify-center bg-gray-50"
        data-testid="kiosk-loading"
      >
        <p className="text-lg text-gray-500">Loading kiosk…</p>
      </div>
    );
  }

  if (configError || !config?.enabled) {
    return (
      <div
        className="flex min-h-screen flex-col items-center justify-center bg-gray-50 px-6"
        data-testid="kiosk-disabled"
      >
        <p className="text-lg font-medium text-gray-600">Kiosk mode isn&apos;t available here.</p>
      </div>
    );
  }

  if (counterError) {
    return (
      <div
        className="flex min-h-screen flex-col items-center justify-center bg-gray-50 px-6"
        data-testid="kiosk-error"
      >
        <p className="text-lg font-medium text-red-500">{counterError}</p>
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

  switch (stage) {
    case 'attract':
      return <AttractScreen restaurant={config?.restaurant} onStart={() => goTo('orderType')} />;
    case 'orderType':
      return (
        <div data-testid="kiosk-stage-orderType">
          <OrderTypeScreen
            orderTypes={config?.orderTypes}
            onPick={(type) => {
              setOrderType(type);
              goTo('menu');
            }}
          />
        </div>
      );
    // menu/cart/details/payment/token screens land in Tasks 8-10.
    default:
      return (
        <div
          data-testid={`kiosk-stage-${stage}`}
          className="flex min-h-screen flex-col items-center justify-center bg-gray-50 px-6"
        >
          <p className="text-lg text-gray-500">{stage} screen (placeholder)</p>
        </div>
      );
  }
}
