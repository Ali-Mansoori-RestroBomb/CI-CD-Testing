import { useState, useRef, useEffect } from 'react';

export default function CinematicWhoDiningView({
  restaurantName,
  customerName,
  customerPhone,
  setCustomerName,
  setCustomerPhone,
  onContinue,
  onSkip,
  loading,
  error,
}) {
  const isReturning = Boolean(customerName || customerPhone);
  // For new customers: phone field slides in after name is typed
  const [showPhone, setShowPhone] = useState(isReturning);
  const nameRef = useRef(null);
  const phoneRef = useRef(null);

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  const handleNameChange = (e) => {
    setCustomerName(e.target.value);
    if (e.target.value.trim() && !showPhone) {
      setShowPhone(true);
      // Phone field slides in but focus stays on name; user can click phone when ready
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && customerPhone?.trim()) onContinue();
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
            />
          </div>

          <button
            type="button"
            onClick={onContinue}
            disabled={loading || !customerPhone?.trim()}
            className="w-full rounded-2xl bg-primary-600 py-4 text-lg font-bold text-white shadow-md transition-opacity disabled:opacity-40"
          >
            {loading ? '…' : "Let's go →"}
          </button>
        </div>

        {!isReturning && (
          <p className="mt-5 text-center text-xs text-gray-400">
            We&apos;ll remember you next time at this restaurant.
          </p>
        )}
      </div>

      {/* Skip */}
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
    </div>
  );
}
