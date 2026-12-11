import { useState, useRef, useEffect } from 'react';
import { getCustomerHistory } from '../../api.js';
import { isValidPhone, isValidCustomerName } from '../../utils/phone.js';

export default function CinematicWhoDiningView({
  restaurantName,
  restaurantId,
  customerName,
  customerPhone,
  setCustomerName,
  setCustomerPhone,
  onContinue,
  onSkip,
  onOrderUsual,
  sessionBasePath,
  loading,
  error,
  mandatory = false,
}) {
  const isReturning = Boolean(customerName || customerPhone);
  // Enforce a real 10-digit mobile (starts 6-9), not just "10+ digits". When capture is
  // mandatory, also require a valid name. When optional, Continue still needs a valid phone
  // (Skip is available for customers who don't want to share).
  const phoneOk = isValidPhone(customerPhone);
  const nameOk = isValidCustomerName(customerName);
  const canContinue = mandatory ? (nameOk && phoneOk) : phoneOk;
  const [showPhone, setShowPhone] = useState(isReturning);
  const [usualHistory, setUsualHistory] = useState(null);
  const [usualLoading, setUsualLoading] = useState(false);
  const nameRef = useRef(null);
  const phoneRef = useRef(null);

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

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

  const handleNameChange = (e) => {
    setCustomerName(e.target.value);
    if (e.target.value.trim() && !showPhone) {
      setShowPhone(true);
      // Phone field slides in but focus stays on name; user can click phone when ready
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && canContinue) onContinue();
  };

  return (
    <div className="cinematic-enter fixed inset-0 z-50 flex flex-col bg-gradient-to-b from-primary-50 to-white">
      {/* Progress dots */}
      <div className="flex justify-center gap-2 pt-10">
        <span className="h-2.5 w-2.5 rounded-full bg-primary-600" aria-label="Step 1 of 3" />
        <span className="h-2.5 w-2.5 rounded-full bg-gray-200" />
        <span className="h-2.5 w-2.5 rounded-full bg-gray-200" />
      </div>

      {/* Main content */}
      <div className="flex flex-1 flex-col justify-center px-6">
        <div className="mb-8">
          <h1 className="text-4xl font-bold leading-tight text-gray-900">
            {isReturning ? `Welcome back${customerName ? `, ${customerName.split(' ')[0]}` : ''}!` : 'Welcome!'}
          </h1>
          {restaurantName && (
            <p className="mt-1 text-base text-gray-500">{restaurantName}</p>
          )}
          {isReturning && (
            <p className="mt-2 text-sm text-primary-600 font-medium">We remember you 👋</p>
          )}
        </div>

        {error && (
          <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        <div className="space-y-4">
          <input
            ref={nameRef}
            type="text"
            placeholder="Your name"
            value={customerName}
            onChange={handleNameChange}
            className="w-full rounded-2xl border-2 border-gray-200 bg-white px-5 py-4 text-lg text-gray-900 outline-none transition-colors focus:border-primary-500"
            autoComplete="name"
          />

          <div className={showPhone ? 'height-reveal-in' : 'h-0 overflow-hidden opacity-0'}>
            <input
              ref={phoneRef}
              type="tel"
              placeholder="Phone number"
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              onKeyDown={handleKeyDown}
              className="w-full rounded-2xl border-2 border-gray-200 bg-white px-5 py-4 text-lg text-gray-900 outline-none transition-colors focus:border-primary-500"
              autoComplete="tel"
              inputMode="numeric"
            />
            {customerPhone?.trim() && !phoneOk && (
              <p className="mt-1.5 px-1 text-sm text-red-600">Enter a valid 10-digit mobile number.</p>
            )}
          </div>

          {usualLoading && (
            <p className="text-center text-sm text-gray-500">Checking your usual…</p>
          )}
          {usualHistory && usualHistory.items?.length > 0 && !usualLoading && (
            <div className="rounded-2xl border-2 border-primary-100 bg-primary-50/50 p-4">
              <p className="mb-2 text-sm font-semibold text-gray-900">Your usual? 👋</p>
              <p className="text-sm text-gray-600">
                {usualHistory.items.map((i) => `${i.name}${i.variantLabel ? ` (${i.variantLabel})` : ''}${(i.qty || 1) > 1 ? ` × ${i.qty}` : ''}`).join(' + ')}
              </p>
              <p className="mt-1 text-sm font-semibold text-primary-700">₹{usualHistory.total ?? 0}</p>
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={() => onOrderUsual?.(usualHistory.items, usualHistory.total)}
                  className="flex-1 rounded-xl bg-primary-600 py-3 text-sm font-bold text-white"
                >
                  Order again
                </button>
                <button
                  type="button"
                  onClick={onContinue}
                  className="flex-1 rounded-xl border-2 border-gray-300 py-3 text-sm font-semibold text-gray-700"
                >
                  Browse menu
                </button>
              </div>
            </div>
          )}

          {(!usualHistory || !usualHistory.items?.length) && (
            <button
              type="button"
              onClick={onContinue}
              disabled={loading || !canContinue}
              className="w-full rounded-2xl bg-primary-600 py-4 text-lg font-bold text-white shadow-md transition-opacity disabled:opacity-40"
            >
              {loading ? '…' : "Let's go →"}
            </button>
          )}
        </div>

        {!isReturning && (
          <p className="mt-5 text-center text-xs text-gray-400">
            We&apos;ll remember you next time at this restaurant.
          </p>
        )}
      </div>

      {/* Skip — hidden when the owner requires name + mobile */}
      {!mandatory && (
        <div className="flex justify-center pb-14 pt-2">
          <button
            type="button"
            onClick={onSkip}
            disabled={loading}
            className="text-sm text-gray-400 underline underline-offset-2"
          >
            Skip for now
          </button>
        </div>
      )}
      {mandatory && (
        <p className="px-6 pb-14 pt-2 text-center text-xs text-gray-400">
          Your name &amp; mobile number are required to order here.
        </p>
      )}
    </div>
  );
}
