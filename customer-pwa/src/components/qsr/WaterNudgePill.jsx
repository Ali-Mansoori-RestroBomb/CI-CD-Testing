import { useEffect } from 'react';

const AUTO_DISMISS_MS = 10000;

export default function WaterNudgePill({ onCold, onRoomTemp, onDismiss }) {
  useEffect(() => {
    const t = setTimeout(() => onDismiss?.(), AUTO_DISMISS_MS);
    return () => clearTimeout(t);
  }, [onDismiss]);

  return (
    <div className="animate-crossfade-in flex items-center justify-between rounded-xl border border-blue-100 bg-blue-50 px-4 py-2.5">
      <span className="text-sm font-medium text-blue-900">💧 Add water?</span>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => onCold?.(true)}
          className="rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 transition active:scale-95"
        >
          Cold
        </button>
        <button
          type="button"
          onClick={() => onRoomTemp?.(false)}
          className="rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 transition active:scale-95"
        >
          Room temp
        </button>
        <button
          type="button"
          onClick={() => onDismiss?.()}
          className="rounded-lg p-1 text-blue-500 hover:bg-blue-100"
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
