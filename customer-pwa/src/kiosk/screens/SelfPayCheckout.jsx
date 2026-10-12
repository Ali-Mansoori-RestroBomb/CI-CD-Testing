/**
 * SelfPayCheckout — what the kiosk shows behind / after the gateway's payment window.
 *
 * Presentational; KioskApp owns the payment and decides the phase:
 * - 'open'       the Razorpay window is up; this sits behind it.
 * - 'confirming' the window reported success; the server is confirming it.
 * - 'dismissed'  the window closed unpaid: Try again, or give up. Nobody answering
 *                gives up on their own after `countdownSeconds`, so a walked-away
 *                customer never leaves the tablet (or their order) stuck.
 * - 'resolving'  the give-up is being recorded on the server.
 * - 'error'      the give-up could not be recorded: retry the give-up, never a fake
 *                token, and never a second payment (the server may already have
 *                resolved the order).
 * - 'staff'      money was taken but the order is not a normal paid order (amount
 *                mismatch, or paid after it was cancelled): show it at the counter.
 * - 'cancelled'  the order was cancelled (or the payment never started): back to
 *                the cart, which still holds the items.
 *
 * `giveUpAction` ('counter' | 'cancel') only picks the give-up button's wording.
 */
import { useEffect, useRef, useState } from 'react';

function Shell({ testId, children }) {
  return (
    <div
      data-testid={testId}
      className="flex min-h-screen w-full flex-col items-center justify-center gap-6 bg-gray-50 px-6 py-10 text-center"
    >
      {children}
    </div>
  );
}

function Spinner() {
  return (
    <svg className="h-10 w-10 animate-spin text-primary-600" fill="none" viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" className="opacity-20" />
      <path d="M22 12a10 10 0 00-10-10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export default function SelfPayCheckout({
  phase,
  amount,
  giveUpAction,
  countdownSeconds = 60,
  cancelledReason,
  onRetry,
  onGiveUp,
  onBackToCart,
  onDone,
}) {
  const giveUpLabel = giveUpAction === 'counter' ? 'Pay at counter instead' : 'Cancel order';
  const [secondsLeft, setSecondsLeft] = useState(countdownSeconds);
  const firedRef = useRef(false);

  // Countdown runs only while the customer is being asked; each new 'dismissed'
  // starts it afresh.
  useEffect(() => {
    if (phase !== 'dismissed') return undefined;
    firedRef.current = false;
    setSecondsLeft(countdownSeconds);
    const id = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(id);
          if (!firedRef.current) {
            firedRef.current = true;
            onGiveUp?.();
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, countdownSeconds]);

  if (phase === 'open' || phase === 'confirming' || phase === 'resolving') {
    const text = phase === 'open'
      ? `Complete your payment of ₹${amount} in the payment window`
      : phase === 'confirming' ? 'Confirming your payment…' : 'One moment…';
    return (
      <Shell testId={phase === 'open' ? 'kiosk-checkout-waiting' : 'kiosk-checkout-busy'}>
        <Spinner />
        <p className="text-lg font-bold text-gray-900">{text}</p>
      </Shell>
    );
  }

  if (phase === 'cancelled') {
    return (
      <Shell testId="kiosk-pay-cancelled">
        <p className="text-2xl font-extrabold text-gray-900">Payment not completed</p>
        <p className="max-w-md text-base text-gray-600">
          {cancelledReason === 'start_failed'
            ? 'We could not start the payment. Your order was not placed. Please try again or ask at the counter.'
            : 'Your order was cancelled and nothing was charged. Please try again or ask at the counter.'}
        </p>
        <button
          type="button"
          data-testid="kiosk-pay-cancelled-back"
          onClick={onBackToCart}
          className="min-h-[56px] rounded-2xl bg-primary-600 px-8 text-lg font-extrabold text-white shadow-widget active:scale-95"
        >
          Back to cart
        </button>
      </Shell>
    );
  }

  if (phase === 'error') {
    return (
      <Shell testId="kiosk-pay-error">
        <p className="text-2xl font-extrabold text-gray-900">Something went wrong</p>
        <p className="max-w-md text-base text-gray-600">We could not update your order. Please try again.</p>
        <button
          type="button"
          data-testid="kiosk-pay-error-retry"
          onClick={onGiveUp}
          className="min-h-[56px] w-full max-w-md rounded-2xl bg-primary-600 text-lg font-extrabold text-white shadow-widget active:scale-95"
        >
          {giveUpLabel}
        </button>
      </Shell>
    );
  }

  if (phase === 'staff') {
    return (
      <Shell testId="kiosk-pay-staff">
        <p className="text-2xl font-extrabold text-gray-900">Payment received</p>
        <p className="max-w-md text-base text-gray-600">
          Your payment needs a quick check. Please show this screen at the counter.
        </p>
        <button
          type="button"
          data-testid="kiosk-pay-staff-done"
          onClick={onDone}
          className="min-h-[56px] rounded-2xl border border-gray-300 bg-white px-8 text-lg font-bold text-gray-800 active:scale-95"
        >
          Done
        </button>
      </Shell>
    );
  }

  // 'dismissed'
  return (
    <Shell testId="kiosk-pay-dismissed">
      <p className="text-2xl font-extrabold text-gray-900">Payment not finished</p>
      <p className="text-base text-gray-600">₹{amount} is still to pay.</p>
      <div className="flex w-full max-w-md flex-col gap-3">
        <button
          type="button"
          data-testid="kiosk-pay-retry"
          onClick={onRetry}
          className="min-h-[56px] rounded-2xl bg-primary-600 text-lg font-extrabold text-white shadow-widget active:scale-95"
        >
          Try again
        </button>
        <button
          type="button"
          data-testid="kiosk-pay-give-up"
          onClick={() => { if (!firedRef.current) { firedRef.current = true; onGiveUp?.(); } }}
          className="min-h-[56px] rounded-2xl border border-gray-300 bg-white text-lg font-bold text-gray-800 active:scale-95"
        >
          {giveUpLabel}
        </button>
      </div>
      <p data-testid="kiosk-pay-countdown" className="text-sm text-gray-500">
        {giveUpAction === 'counter' ? 'Sending to the counter' : 'Cancelling'} in {secondsLeft}s
      </p>
    </Shell>
  );
}
