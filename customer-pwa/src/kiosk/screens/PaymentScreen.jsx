/**
 * PaymentScreen — payment-mode gate before an order is placed.
 *
 * `paymentMode` is a store setting (`'counter' | 'self' | 'both'`):
 * - `'counter'` — no chooser, auto-invokes `onCounter` on mount.
 * - `'self'` — no chooser, auto-invokes `onSelfPay` on mount.
 * - `'both'` — renders a "Pay now" / "Pay at counter" chooser.
 *
 * Real order placement + gateway call happen in the parent (KioskApp) —
 * this screen only reports the customer's choice.
 */
import { useEffect } from 'react';

function SelfPayIcon() {
  return (
    <svg className="h-14 w-14" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={1.5}
        d="M7 4h10a1 1 0 011 1v14a1 1 0 01-1 1H7a1 1 0 01-1-1V5a1 1 0 011-1zM10 18h4"
      />
    </svg>
  );
}

function CounterPayIcon() {
  return (
    <svg className="h-14 w-14" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={1.5}
        d="M4 7h16v11a1 1 0 01-1 1H5a1 1 0 01-1-1V7zM4 7l1.5-3h13L20 7M9 12h6"
      />
    </svg>
  );
}

export default function PaymentScreen({ paymentMode, total, onCounter, onSelfPay }) {
  useEffect(() => {
    if (paymentMode === 'counter') {
      onCounter?.();
    } else if (paymentMode === 'self') {
      onSelfPay?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paymentMode]);

  if (paymentMode !== 'both') {
    return (
      <div
        data-testid="kiosk-payment-screen"
        className="flex min-h-screen w-full items-center justify-center bg-gray-50 px-6"
      >
        <p className="text-lg text-gray-500">Starting…</p>
      </div>
    );
  }

  return (
    <div
      data-testid="kiosk-payment-screen"
      className="flex min-h-screen w-full flex-col items-center justify-center gap-8 bg-gray-50 px-6 py-10"
    >
      <div className="text-center">
        <p className="text-xs font-bold uppercase tracking-wide text-gray-400">Total</p>
        <p className="text-3xl font-extrabold text-gray-900">₹{total}</p>
      </div>
      <p className="text-xl font-bold text-gray-900 sm:text-2xl">How would you like to pay?</p>
      <div className="grid w-full max-w-2xl grid-cols-1 gap-6 sm:grid-cols-2">
        <button
          type="button"
          data-testid="kiosk-payment-self"
          onClick={() => onSelfPay?.()}
          className="flex min-h-[220px] flex-col items-center justify-center gap-4 rounded-3xl border-2 border-primary-500 bg-primary-50 p-8 text-gray-900 shadow-widget transition-transform active:scale-95"
        >
          <span className="text-primary-600">
            <SelfPayIcon />
          </span>
          <span className="text-xl font-extrabold sm:text-2xl">Pay now</span>
          <span className="text-sm text-gray-500">UPI · Card · online</span>
        </button>
        <button
          type="button"
          data-testid="kiosk-payment-counter"
          onClick={() => onCounter?.()}
          className="flex min-h-[220px] flex-col items-center justify-center gap-4 rounded-3xl border border-gray-200 bg-white p-8 text-gray-900 shadow-widget transition-transform active:scale-95"
        >
          <span className="text-gray-700">
            <CounterPayIcon />
          </span>
          <span className="text-xl font-extrabold sm:text-2xl">Pay at counter</span>
          <span className="text-sm text-gray-500">Take a token, pay when you collect</span>
        </button>
      </div>
    </div>
  );
}
