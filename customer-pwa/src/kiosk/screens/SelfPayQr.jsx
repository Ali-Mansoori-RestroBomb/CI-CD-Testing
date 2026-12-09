/**
 * SelfPayQr — self-pay sub-screen shown while a customer scans a UPI QR.
 *
 * Presentational + timer-driven only: the parent is responsible for actually
 * polling payment/order status and flipping `isPaid` to true when the
 * gateway confirms. This component just:
 * - renders the QR (from `qrValue`) + amount
 * - counts down from `timeoutSeconds`, calling `onFallback()` at 0
 * - calls `onPaid()` the moment `isPaid` becomes true
 * - offers a give-up control (`fallbackLabel`) that also calls `onFallback()`
 *
 * No `qrcode.react` dependency is present in this app, so the QR is a plain
 * placeholder box carrying the raw `qrValue` payload.
 */
import { useEffect, useRef, useState } from 'react';

function formatCountdown(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export default function SelfPayQr({ qrDataUrl, qrValue, amount, timeoutSeconds, isPaid, onPaid, onFallback, fallbackLabel = 'Cancel / pay at counter instead' }) {
  const [secondsLeft, setSecondsLeft] = useState(timeoutSeconds);
  const settledRef = useRef(false);

  // Countdown tick, independent of payment status.
  useEffect(() => {
    settledRef.current = false;
    setSecondsLeft(timeoutSeconds);
    const intervalId = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(intervalId);
          if (!settledRef.current) {
            settledRef.current = true;
            onFallback?.();
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(intervalId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeoutSeconds]);

  // Payment success, reported by the parent via `isPaid`.
  useEffect(() => {
    if (isPaid && !settledRef.current) {
      settledRef.current = true;
      onPaid?.();
    }
  }, [isPaid, onPaid]);

  const handleFallback = () => {
    if (settledRef.current) return;
    settledRef.current = true;
    onFallback?.();
  };

  return (
    <div
      data-testid="kiosk-self-pay-qr"
      className="flex min-h-screen w-full flex-col items-center justify-center gap-6 bg-gray-50 px-6 py-10 text-center"
    >
      <p className="text-lg font-bold text-gray-900">Scan to pay ₹{amount}</p>

      <div
        data-testid="kiosk-self-pay-qr-image"
        className="flex h-56 w-56 items-center justify-center break-all rounded-2xl border-2 border-gray-200 bg-white p-3 text-[10px] leading-tight text-gray-400"
      >
        {qrDataUrl ? (
          <img src={qrDataUrl} alt="Scan to pay" className="h-full w-full object-contain" />
        ) : (
          qrValue
        )}
      </div>

      <p className="text-sm text-gray-500">UPI · GPay · PhonePe · Paytm</p>

      <p data-testid="kiosk-self-pay-countdown" className="text-sm font-semibold text-gray-600">
        Waiting for payment… {formatCountdown(secondsLeft)}
      </p>

      <button
        type="button"
        data-testid="kiosk-self-pay-fallback"
        onClick={handleFallback}
        className="rounded-xl px-6 py-3 text-sm font-semibold text-gray-500 underline"
      >
        {fallbackLabel}
      </button>
    </div>
  );
}
