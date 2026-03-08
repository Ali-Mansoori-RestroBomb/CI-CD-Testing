import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

/**
 * Parse a table or delivery URL and return { restaurantId, tableToken, isDelivery } or null.
 * Accepts paths like /r/123/t/abc, /r/123/delivery, or full URLs containing them.
 */
function parseTableUrl(input) {
  if (!input || typeof input !== 'string') return null;
  const trimmed = input.trim();
  const match = trimmed.match(/\/r\/([^/]+)(?:\/t\/([^/]+)|\/delivery)/);
  if (!match) return null;
  const [, restaurantId, tableToken] = match;
  const isDelivery = trimmed.includes('/delivery');
  if (isDelivery) {
    return { restaurantId, tableToken: 'delivery', isDelivery: true };
  }
  if (!tableToken) return null;
  return { restaurantId, tableToken, isDelivery: false };
}

export default function ScanPage() {
  const navigate = useNavigate();
  const [pasteValue, setPasteValue] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    const parsed = parseTableUrl(pasteValue);
    if (!parsed) {
      setError('Please enter a valid table or delivery link (e.g. …/r/123/t/abc or …/r/123/delivery)');
      return;
    }
    if (parsed.isDelivery) {
      navigate(`/r/${parsed.restaurantId}/delivery/menu`);
    } else {
      navigate(`/r/${parsed.restaurantId}/t/${parsed.tableToken}/menu`);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-b from-gray-50 via-white to-primary-50/30 px-6">
      <div className="mx-auto max-w-sm w-full text-center">
        <div
          className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-2xl bg-primary-100 shadow-inner ring-2 ring-primary-200/60"
          aria-hidden
        >
          <svg
            className="h-10 w-10 text-primary-600"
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
        <h1 className="mb-2 text-xl font-semibold tracking-tight text-gray-900">
          Scan or paste link
        </h1>
        <p className="mb-6 text-sm leading-relaxed text-gray-600">
          Point your phone camera at the table QR code, or paste the table or delivery link below.
        </p>
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <input
            type="url"
            inputMode="url"
            autoComplete="url"
            placeholder="Paste table or delivery link"
            value={pasteValue}
            onChange={(e) => setPasteValue(e.target.value)}
            className="w-full rounded-xl border border-gray-300 px-4 py-3 text-gray-900 placeholder-gray-400 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
          />
          {error && (
            <p className="text-left text-sm text-red-600" role="alert">
              {error}
            </p>
          )}
          <button
            type="submit"
            className="w-full rounded-xl bg-primary-600 px-4 py-3 font-medium text-white shadow-md transition hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2"
          >
            Open menu
          </button>
        </form>
      </div>
    </div>
  );
}
