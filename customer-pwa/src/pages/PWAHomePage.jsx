import { useNavigate } from 'react-router-dom';
import { loadLastSession } from '../orderStorage.js';

export default function PWAHomePage() {
  const navigate = useNavigate();
  const lastSession = loadLastSession();

  const handleContinue = () => {
    if (!lastSession?.restaurantId || !lastSession?.tableToken) return;
    if (lastSession.tableToken === 'delivery') {
      navigate(`/r/${lastSession.restaurantId}/delivery/menu`);
    } else {
      navigate(`/r/${lastSession.restaurantId}/t/${lastSession.tableToken}/menu`);
    }
  };

  const handleScanNewQR = () => {
    navigate('/scan');
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-gray-50 via-white to-primary-50/30 px-6">
      <div className="mx-auto max-w-sm text-center">
        <div
          className="mx-auto mb-8 flex h-24 w-24 items-center justify-center rounded-2xl bg-primary-100 shadow-inner ring-2 ring-primary-200/60"
          aria-hidden
        >
          <svg
            className="h-12 w-12 text-primary-600"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={1.8}
              d="M12 4v1m6 11h2m-6 0h-2v4m0-11v3m0 0h.01M12 12h4.01M16 20h4M4 12h4m12 0h.01M5 8h2a1 1 0 001-1V5a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1zm12 0h2a1 1 0 001-1V5a1 1 0 00-1-1h-2a1 1 0 00-1 1v2a1 1 0 001 1zM5 20h2a1 1 0 001-1v-2a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1z"
            />
          </svg>
        </div>

        {lastSession ? (
          <>
            <h1 className="mb-3 text-xl font-semibold tracking-tight text-gray-900">
              Welcome back
            </h1>
            <p className="mb-6 text-base leading-relaxed text-gray-600">
              Continue at {lastSession.restaurantName || 'your restaurant'} or scan a new table QR.
            </p>
            <div className="flex flex-col gap-3">
              <button
                type="button"
                onClick={handleContinue}
                className="w-full rounded-xl bg-primary-600 px-4 py-3 font-medium text-white shadow-md transition hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2"
              >
                Continue at {lastSession.restaurantName || 'Restaurant'}
              </button>
              <button
                type="button"
                onClick={handleScanNewQR}
                className="w-full rounded-xl border border-gray-300 bg-white px-4 py-3 font-medium text-gray-700 transition hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2"
              >
                Scan new QR
              </button>
            </div>
          </>
        ) : (
          <>
            <h1 className="mb-3 text-xl font-semibold tracking-tight text-gray-900">
              Scan to order
            </h1>
            <p className="text-base leading-relaxed text-gray-600">
              Scan the QR code at your table to open the menu and place your order.
            </p>
            <p className="mt-6 text-sm text-gray-500">
              No app download needed — order straight from your browser.
            </p>
            <button
              type="button"
              onClick={handleScanNewQR}
              className="mt-6 w-full rounded-xl bg-primary-600 px-4 py-3 font-medium text-white shadow-md transition hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2"
            >
              Scan QR code
            </button>
          </>
        )}
      </div>
    </div>
  );
}
