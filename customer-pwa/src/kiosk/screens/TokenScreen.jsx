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

function maskPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 4) return '';
  return `••• ••• ${digits.slice(-4)}`;
}

export default function TokenScreen({
  token,
  paid,
  amount,
  autoResetSeconds,
  onReset,
  onOrderMore,
  pointsPreview = 0,
  whatsappPhone = '',
  optInAvailable = false,
  optInDone = false,
  onOptIn,
  hasContact = false,
  pointsClaimed = false,
  onClaimPoints,
}) {
  const [secondsLeft, setSecondsLeft] = useState(autoResetSeconds);
  const [claimPhone, setClaimPhone] = useState('');
  const firedRef = useRef(false);
  const loyaltyBanked = hasContact || pointsClaimed;
  const showMagnet = pointsPreview > 0 && !loyaltyBanked;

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

      {showMagnet && (
        <div data-testid="kiosk-token-magnet" className="w-full max-w-md overflow-hidden rounded-3xl bg-gradient-to-br from-amber-400 to-amber-500 p-5 text-left shadow-xl shadow-amber-500/30">
          <div className="flex items-center gap-2 text-white">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M12 2 15 9l7 .5-5.5 4.5L18 21l-6-3.8L6 21l1.5-7L2 9.5 9 9z" />
            </svg>
            <p className="text-lg font-extrabold leading-tight">Grab <span className="tabular-nums">{pointsPreview}</span> points on this order</p>
          </div>
          <p className="mt-1 text-sm font-medium text-amber-50">Add your number to bank them to your wallet — redeem on your next visit.</p>
          <div className="mt-3 flex gap-2">
            <input
              type="tel"
              inputMode="numeric"
              value={claimPhone}
              onChange={(e) => setClaimPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
              placeholder="10-digit mobile"
              className="flex-1 rounded-xl border-0 bg-white/95 px-3.5 py-3 text-base font-medium text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-white"
            />
            <button
              type="button"
              data-testid="kiosk-token-claim"
              onClick={() => { if (claimPhone.length === 10) onClaimPoints?.(claimPhone); }}
              disabled={claimPhone.length !== 10}
              className="rounded-xl bg-stone-900 px-5 py-3 text-base font-bold text-white shadow-md transition-transform [touch-action:manipulation] active:scale-95 disabled:opacity-50"
            >
              Claim
            </button>
          </div>
        </div>
      )}

      {((pointsPreview > 0 && loyaltyBanked) || whatsappPhone || (optInAvailable || optInDone)) && (
        <div data-testid="kiosk-token-engagement" className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-4 text-left shadow-sm">
          {pointsPreview > 0 && loyaltyBanked && (
            <p className="flex items-center gap-2 text-sm font-medium text-stone-700">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-amber-500" aria-hidden="true">
                <path d="M12 2 15 9l7 .5-5.5 4.5L18 21l-6-3.8L6 21l1.5-7L2 9.5 9 9z" />
              </svg>
              {pointsClaimed ? `~${pointsPreview} points saved to your wallet` : `You'll earn ~${pointsPreview} points on this order`}
            </p>
          )}
          {whatsappPhone && (
            <p className={`flex items-center gap-2 text-sm text-stone-700 ${pointsPreview > 0 && loyaltyBanked ? 'mt-2' : ''}`}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-green-600" aria-hidden="true">
                <path d="M21 11.5a8.4 8.4 0 0 1-12.3 7.4L3 21l2.1-5.6A8.4 8.4 0 1 1 21 11.5Z" />
              </svg>
              We'll WhatsApp you at {maskPhone(whatsappPhone)} when it's ready
            </p>
          )}
          {optInAvailable && (
            <div className={(pointsPreview > 0 && loyaltyBanked) || whatsappPhone ? 'mt-3' : ''}>
              {optInDone ? (
                <p className="flex items-center gap-2 text-sm font-semibold text-green-700">
                  <CheckIcon />
                  You're in — we'll send you offers
                </p>
              ) : (
                <button
                  type="button"
                  onClick={() => onOptIn?.()}
                  className="w-full rounded-xl border border-primary-200 bg-primary-50 py-2.5 text-sm font-semibold text-primary-700 active:scale-[0.99]"
                >
                  Join WhatsApp for offers
                </button>
              )}
            </div>
          )}
        </div>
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
