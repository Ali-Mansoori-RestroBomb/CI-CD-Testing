import { useEffect } from 'react';

const AUTO_DISMISS_MS = 10000;

export default function WaterNudgeBanner({ onCold, onRoomTemp, onDismiss }) {
  useEffect(() => {
    const t = setTimeout(() => {
      typeof onDismiss === 'function' && onDismiss();
    }, AUTO_DISMISS_MS);
    return () => clearTimeout(t);
  }, [onDismiss]);

  return (
    <div
      className="cinematic-enter flex items-center justify-between gap-3 border-b border-blue-100 bg-blue-50 px-4 py-2.5"
      role="dialog"
      aria-label="Water preference"
    >
      <p className="text-sm font-medium text-blue-900">Would you like water?</p>
      <div className="flex shrink-0 gap-2">
        <button
          type="button"
          onClick={() => typeof onCold === 'function' && onCold(true)}
          className="rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-blue-700 shadow-sm border border-blue-200 hover:bg-blue-50"
        >
          Cold
        </button>
        <button
          type="button"
          onClick={() => typeof onRoomTemp === 'function' && onRoomTemp(false)}
          className="rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-blue-700 shadow-sm border border-blue-200 hover:bg-blue-50"
        >
          Room temp
        </button>
        <button
          type="button"
          onClick={() => typeof onDismiss === 'function' && onDismiss()}
          className="rounded-lg p-1.5 text-blue-600 hover:bg-blue-100"
          aria-label="Dismiss"
        >
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
    </div>
  );
}
