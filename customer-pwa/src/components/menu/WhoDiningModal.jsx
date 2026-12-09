import { useState, useEffect } from 'react';
import { getCustomerHistory } from '../../api.js';

export default function WhoDiningModal({
  restaurantName,
  restaurantId,
  customerName,
  customerPhone,
  setCustomerName,
  setCustomerPhone,
  onContinue,
  onSkip,
  onOrderUsual,
  loading,
  error,
}) {
  const [usualHistory, setUsualHistory] = useState(null);
  const [usualLoading, setUsualLoading] = useState(false);

  useEffect(() => {
    if (!restaurantId || !customerPhone?.trim()) {
      setUsualHistory(null);
      return;
    }
    setUsualLoading(true);
    getCustomerHistory(restaurantId, customerPhone)
      .then((data) => {
        if (data?.items?.length > 0) setUsualHistory(data);
        else setUsualHistory(null);
      })
      .catch(() => setUsualHistory(null))
      .finally(() => setUsualLoading(false));
  }, [restaurantId, customerPhone]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="who-dining-title"
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-gray-200 bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="who-dining-title" className="mb-1 text-xl font-semibold text-gray-900">
          {restaurantName}
        </h2>
        <p className="mb-4 text-sm text-gray-600">Who&apos;s dining today?</p>
        {error && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
            {error}
          </div>
        )}
        <div className="space-y-3">
          <input
            type="text"
            placeholder="Your name"
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-4 py-2.5 text-gray-900"
            autoComplete="name"
          />
          <input
            type="tel"
            placeholder="Phone number"
            value={customerPhone}
            onChange={(e) => setCustomerPhone(e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-4 py-2.5 text-gray-900"
            autoComplete="tel"
          />
          {usualLoading && <p className="text-center text-xs text-gray-500">Checking your usual…</p>}
          {usualHistory && usualHistory.items?.length > 0 && !usualLoading && (
            <div className="rounded-xl border border-primary-100 bg-primary-50/50 p-3">
              <p className="mb-1 text-sm font-semibold text-gray-900">Your usual? 👋</p>
              <p className="text-xs text-gray-600">
                {usualHistory.items.map((i) => `${i.name}${i.variantLabel ? ` (${i.variantLabel})` : ''}${(i.qty || 1) > 1 ? ` × ${i.qty}` : ''}`).join(' + ')}
              </p>
              <p className="mt-0.5 text-xs font-semibold text-primary-700">₹{usualHistory.total ?? 0}</p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={() => onOrderUsual?.(usualHistory.items, usualHistory.total)}
                  className="flex-1 rounded-lg bg-primary-600 py-2 text-xs font-bold text-white"
                >
                  Order again
                </button>
                <button
                  type="button"
                  onClick={onContinue}
                  className="flex-1 rounded-lg border border-gray-300 py-2 text-xs font-semibold text-gray-700"
                >
                  Browse menu
                </button>
              </div>
            </div>
          )}
          {(!usualHistory || !usualHistory.items?.length) && (
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={onContinue}
                disabled={loading || !customerPhone?.trim()}
                className="flex-1 rounded-lg bg-primary-600 py-2.5 text-sm font-medium text-white disabled:opacity-50"
              >
                {loading ? '…' : 'Continue'}
              </button>
              <button
                type="button"
                onClick={onSkip}
                disabled={loading}
                className="flex-1 rounded-lg border border-gray-300 py-2.5 text-sm font-medium text-gray-700"
              >
                Skip
              </button>
            </div>
          )}
        </div>
        <p className="mt-4 text-center text-xs text-gray-500">
          We&apos;ll remember you next time at this restaurant.
        </p>
      </div>
    </div>
  );
}
