/**
 * TokenScreen — final "order placed" screen: big glanceable token number.
 *
 * Shows "Paid" (with a checkmark) when `paid`, else the pay-at-counter
 * amount. Auto-resets to Attract after `autoResetSeconds` (privacy wipe,
 * handled by the parent via `onReset`). "Order more" lets the same customer
 * add to the order before it's sent to the kitchen; "Done" resets right away.
 */
import { useEffect, useRef, useState } from 'react';

function CheckIcon() {
  return (
    <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
    </svg>
  );
}

export default function TokenScreen({ token, paid, amount, autoResetSeconds, onReset, onOrderMore }) {
  const [secondsLeft, setSecondsLeft] = useState(autoResetSeconds);
  const firedRef = useRef(false);

  useEffect(() => {
    firedRef.current = false;
    setSecondsLeft(autoResetSeconds);
    if (!autoResetSeconds || autoResetSeconds <= 0) return undefined;

    const intervalId = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(intervalId);
          if (!firedRef.current) {
            firedRef.current = true;
            onReset?.();
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(intervalId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoResetSeconds]);

  const handleDone = () => {
    if (firedRef.current) return;
    firedRef.current = true;
    onReset?.();
  };

  return (
    <div
      data-testid="kiosk-token-screen"
      className="flex min-h-screen w-full flex-col items-center justify-center gap-6 bg-gray-50 px-6 py-10 text-center"
    >
      <p className="text-xs font-bold uppercase tracking-wide text-gray-400">Your token</p>
      <p data-testid="kiosk-token-number" className="text-7xl font-black text-gray-900 sm:text-8xl">
        {token}
      </p>

      {paid ? (
        <p
          data-testid="kiosk-token-paid"
          className="flex items-center gap-2 rounded-full bg-green-100 px-4 py-2 text-sm font-bold text-green-700"
        >
          <CheckIcon />
          Paid
        </p>
      ) : (
        <p data-testid="kiosk-token-unpaid" className="rounded-full bg-amber-100 px-4 py-2 text-sm font-bold text-amber-700">
          Pay ₹{amount} at counter
        </p>
      )}

      {autoResetSeconds > 0 && (
        <p data-testid="kiosk-token-countdown" className="text-sm text-gray-500">
          Resetting in {secondsLeft}s
        </p>
      )}

      <div className="mt-4 flex w-full max-w-md flex-col gap-3 sm:flex-row">
        <button
          type="button"
          data-testid="kiosk-token-order-more"
          onClick={() => onOrderMore?.()}
          className="min-h-[56px] flex-1 rounded-2xl border border-gray-200 bg-white text-lg font-extrabold text-gray-900 shadow-widget transition-transform active:scale-95"
        >
          Order more
        </button>
        <button
          type="button"
          data-testid="kiosk-token-done"
          onClick={handleDone}
          className="min-h-[56px] flex-1 rounded-2xl bg-primary-600 text-lg font-extrabold text-white shadow-widget transition-transform active:scale-95"
        >
          Done
        </button>
      </div>
    </div>
  );
}
