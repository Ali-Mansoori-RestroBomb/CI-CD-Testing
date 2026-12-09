import { isValidPhone, isValidCustomerName } from '../../utils/phone.js';

export default function WhoDiningView({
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
  const phoneEntered = !!customerPhone?.trim();
  const phoneOk = isValidPhone(customerPhone);
  const nameOk = !customerName?.trim() || isValidCustomerName(customerName);
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gray-50 p-6">
      <h1 className="mb-2 text-2xl font-semibold text-gray-900">{restaurantName}</h1>
      <p className="mb-6 text-gray-600">Who&apos;s dining today?</p>
      {error && (
        <div className="mb-4 w-full max-w-sm rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}
      <div className="w-full max-w-sm space-y-4">
        <input
          type="text"
          placeholder="Your name"
          value={customerName}
          onChange={(e) => setCustomerName(e.target.value)}
          className="w-full rounded-lg border border-gray-300 px-4 py-3 text-gray-900"
        />
        <input
          type="tel"
          inputMode="numeric"
          placeholder="Phone number"
          value={customerPhone}
          onChange={(e) => setCustomerPhone(e.target.value)}
          className="w-full rounded-lg border border-gray-300 px-4 py-3 text-gray-900"
        />
        {phoneEntered && !phoneOk && (
          <p className="text-sm text-red-600">Enter a valid 10-digit mobile number.</p>
        )}
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onContinue}
            disabled={loading || !phoneOk || !nameOk}
            className="flex-1 rounded-lg bg-primary-600 py-3 font-medium text-white disabled:opacity-50"
          >
            {loading ? '…' : 'Continue'}
          </button>
          <button
            type="button"
            onClick={onSkip}
            disabled={loading}
            className="flex-1 rounded-lg border border-gray-300 py-3 font-medium text-gray-700"
          >
            Skip
          </button>
        </div>
      </div>
      <p className="mt-6 text-center text-sm text-gray-500">
        We&apos;ll remember you next time at this restaurant.
      </p>
    </div>
  );
}
