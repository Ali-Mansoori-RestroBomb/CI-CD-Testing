import { useEffect } from 'react';

export default function GoodbyeView({ restaurantName, onScanAgain, onStartNew }) {
  useEffect(() => {
    // With a "Start a new order" escape hatch on screen, do not yank the page away.
    if (onStartNew) return undefined;
    const t = setTimeout(onScanAgain, 4000);
    return () => clearTimeout(t);
  }, [onScanAgain, onStartNew]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
      <div className="animate-goodbye-in mx-auto max-w-sm rounded-2xl border border-gray-200 bg-white p-8 text-center shadow-lg">
        <h2 className="mb-2 text-2xl font-semibold text-gray-900">Goodbye!</h2>
        <p className="mb-6 text-gray-600">
          {restaurantName ? `Visit ${restaurantName} again` : 'Visit us again'}
        </p>
        <p className="mb-6 text-sm text-gray-500">
          Scan the table QR again to start a new session.
        </p>
        <button
          type="button"
          onClick={onScanAgain}
          className="w-full rounded-lg bg-primary-600 py-3 font-medium text-white"
        >
          Scan again to order
        </button>
        {onStartNew && (
          <button
            type="button"
            onClick={onStartNew}
            className="mt-3 w-full rounded-lg border border-gray-300 py-3 font-medium text-gray-800"
          >
            Start a new order
          </button>
        )}
      </div>
    </div>
  );
}
