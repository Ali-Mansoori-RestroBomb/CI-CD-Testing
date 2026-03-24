import { useState, useEffect, useCallback } from 'react';
import { api } from '@/api.js';

const STEPS = [
  { key: 'received', label: 'Received', icon: '📝' },
  { key: 'preparing', label: 'Preparing', icon: '👨‍🍳' },
  { key: 'ready', label: 'Ready!', icon: '✅' },
];

const KIOSK_RESET_MS = 15000;
const SERVED_RESET_MS = 10000;

export default function TokenScreen({ order, status, onReset, kioskMode = false }) {
  const [queuePosition, setQueuePosition] = useState(null);

  const tokenDisplay = order?.tokenNumber || order?.orderNumber;
  const isTakeaway = order?.isTakeaway;
  const currentStatus = status || 'received';
  const isReady = currentStatus === 'ready';
  const isServed = currentStatus === 'served' || currentStatus === 'delivered';

  const fetchQueue = useCallback(async () => {
    if (!order?._id) return;
    try {
      const res = await api.get(`/public/orders/${order._id}/queue-position`);
      setQueuePosition(res.data);
    } catch {
      /* ignore */
    }
  }, [order?._id]);

  useEffect(() => {
    if (isReady || isServed) return;
    fetchQueue();
    const interval = setInterval(fetchQueue, 15000);
    return () => clearInterval(interval);
  }, [fetchQueue, isReady, isServed]);

  useEffect(() => {
    if (!onReset || !order?._id) return;
    if (kioskMode) {
      const t = setTimeout(onReset, KIOSK_RESET_MS);
      return () => clearTimeout(t);
    }
    if (isServed) {
      const t = setTimeout(onReset, SERVED_RESET_MS);
      return () => clearTimeout(t);
    }
  }, [kioskMode, isServed, onReset, order?._id]);

  const stepIndex =
    currentStatus === 'delivered'
      ? STEPS.length - 1
      : STEPS.findIndex((s) => s.key === currentStatus);
  const position = order?.queuePosition?.position ?? queuePosition?.position ?? 0;

  return (
    <div className="flex min-h-[80vh] flex-col items-center justify-center px-4 py-8">
      <div
        className={`rounded-3xl px-12 py-10 text-center shadow-lg transition-colors ${
          isReady
            ? 'bg-green-50 ring-2 ring-green-300'
            : isServed
              ? 'bg-gray-50'
              : 'bg-primary-50 ring-1 ring-primary-200'
        }`}
      >
        <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
          {isTakeaway ? 'Takeaway Token' : 'Your Token'}
        </p>
        <p
          className={`mt-3 text-7xl font-black tracking-tight ${
            isReady ? 'text-green-600' : isServed ? 'text-gray-400' : 'text-primary-600'
          }`}
        >
          #{tokenDisplay}
        </p>
        {isTakeaway && (
          <span className="mt-3 inline-flex items-center gap-1 rounded-full bg-orange-100 px-3 py-1 text-xs font-semibold text-orange-700">
            📦 Takeaway
          </span>
        )}
      </div>

      {!isServed && (
        <div className="mt-8 flex items-center gap-2">
          {STEPS.map((step, i) => {
            const isActive = i === stepIndex;
            const isDone = i < stepIndex;
            return (
              <div key={step.key} className="flex items-center gap-2">
                {i > 0 && (
                  <div className={`h-0.5 w-6 rounded ${isDone ? 'bg-green-400' : 'bg-gray-200'}`} />
                )}
                <div
                  className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-all ${
                    isActive
                      ? step.key === 'ready'
                        ? 'bg-green-100 text-green-700 ring-1 ring-green-300'
                        : 'animate-pulse bg-primary-100 text-primary-700 ring-1 ring-primary-300'
                      : isDone
                        ? 'bg-green-50 text-green-600'
                        : 'bg-gray-100 text-gray-400'
                  }`}
                >
                  <span>{step.icon}</span>
                  <span>{step.label}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {isServed && (
        <p className="mt-6 text-lg font-semibold text-gray-400">Picked up. Thank you!</p>
      )}

      {position > 0 && !isReady && !isServed && (
        <p className="mt-4 text-sm text-gray-500">
          {position} order{position > 1 ? 's' : ''} ahead of you
        </p>
      )}

      {order?.estimatedTime && !isReady && !isServed && (
        <p className="mt-1 text-sm text-gray-400">Est. ~{order.estimatedTime} min</p>
      )}

      {isReady && (
        <div className="mt-6 rounded-2xl bg-green-100 px-6 py-4 text-center">
          <p className="text-lg font-bold text-green-700">
            Please collect your order at the counter
          </p>
        </div>
      )}

      {order?.items?.length > 0 && (
        <div className="mt-6 w-full max-w-xs">
          <div className="border-t border-gray-200 pt-4">
            <p className="text-xs font-medium uppercase tracking-wider text-gray-400">Your order</p>
            <ul className="mt-2 space-y-1.5">
              {order.items.map((item, i) => (
                <li key={i} className="flex items-center justify-between text-sm text-gray-600">
                  <span>
                    {item.quantity}x {item.name}
                  </span>
                  {item.variantLabel && (
                    <span className="text-xs text-gray-400">{item.variantLabel}</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {!kioskMode && !isServed && (
        <button
          type="button"
          onClick={onReset}
          className="mt-8 rounded-full border border-gray-200 bg-white px-6 py-2.5 text-sm font-semibold text-gray-600 shadow-sm transition hover:bg-gray-50"
        >
          Start New Order
        </button>
      )}

      {kioskMode && (
        <p className="mt-8 animate-pulse text-xs text-gray-400">
          Screen will reset for next customer...
        </p>
      )}
    </div>
  );
}
