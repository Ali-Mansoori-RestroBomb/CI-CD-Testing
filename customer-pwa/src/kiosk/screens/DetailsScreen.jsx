/**
 * DetailsScreen — capture the customer's name/phone before checkout.
 *
 * Name (when `askName`) is a simple text input. Phone (when `askPhone`) has
 * no OS keyboard on a kiosk, so it's driven entirely by an on-screen numeric
 * keypad (digits 0-9 + backspace), capped at 10 digits. The keypad's last
 * cell doubles as the confirm/submit control, disabled until the phone has
 * 10 digits. When `askPhone` is false there is no keypad — a standalone
 * submit button is enabled immediately (name-only or entirely optional).
 * Submit always calls `onSubmit({ name, phone })`.
 */
import { useState } from 'react';
import KioskHeader from './KioskHeader.jsx';
import KioskDoodles from './KioskDoodles.jsx';

const KEYPAD_ROWS = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['backspace', '0', 'confirm'],
];

const PHONE_LENGTH = 10;

function BackspaceIcon() {
  return (
    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        d="M3 12l6.5-7H20a1 1 0 011 1v12a1 1 0 01-1 1H9.5L3 12z"
      />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12.5 9.5l4 5m0-5l-4 5" />
    </svg>
  );
}

function ConfirmIcon() {
  return (
    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
    </svg>
  );
}

export default function DetailsScreen({ restaurant, askName, askPhone, onSubmit, onBack, onSkip }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');

  const isValid = askPhone ? phone.length === PHONE_LENGTH : true;

  const handleSubmit = () => {
    if (!isValid) return;
    onSubmit({ name, phone });
  };

  const handleKey = (key) => {
    if (key === 'backspace') {
      setPhone((prev) => prev.slice(0, -1));
      return;
    }
    if (key === 'confirm') {
      handleSubmit();
      return;
    }
    setPhone((prev) => (prev.length < PHONE_LENGTH ? prev + key : prev));
  };

  return (
    <div data-testid="kiosk-details-screen" className="flex min-h-screen w-full flex-col bg-stone-50">
      <KioskHeader restaurant={restaurant} onBack={onBack} />

      <div className="relative flex flex-1 flex-col px-4 py-6 sm:px-6">
        <KioskDoodles />
        <div className="relative z-10 flex flex-1 flex-col">
        <p className="mb-1 text-2xl font-extrabold tracking-tight text-stone-900">Your details</p>
        <p className="mb-5 text-sm text-stone-500">So we can call your name when your order is ready.</p>

        {askName && (
          <div className="mb-4">
            <p className="mb-2 text-xs font-bold uppercase tracking-wide text-stone-400">Name (for the token)</p>
            <input
              type="text"
              data-testid="kiosk-details-name-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Enter name"
              className="min-h-[52px] w-full rounded-xl border border-stone-200 bg-white px-4 py-3 text-lg text-stone-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
            />
          </div>
        )}

        {askPhone && (
          <div className="mb-4">
            <p className="mb-2 text-xs font-bold uppercase tracking-wide text-stone-400">Phone</p>
            <p
              data-testid="kiosk-details-phone-display"
              className="min-h-[52px] w-full rounded-xl border border-stone-200 bg-white px-4 py-3 text-lg font-semibold tracking-wide text-stone-900"
            >
              {phone || <span className="text-stone-400">Enter phone number</span>}
            </p>

            <div className="mt-3 grid grid-cols-3 gap-2">
              {KEYPAD_ROWS.flat().map((key) => {
                if (key === 'backspace') {
                  return (
                    <button key={key} type="button" data-testid="kiosk-keypad-backspace" aria-label="Backspace" onClick={() => handleKey(key)} className="flex min-h-[52px] items-center justify-center rounded-xl bg-stone-100 text-stone-700 active:scale-95">
                      <BackspaceIcon />
                    </button>
                  );
                }
                if (key === 'confirm') {
                  return (
                    <button key={key} type="button" data-testid="kiosk-details-submit" aria-label="Confirm" disabled={!isValid} onClick={() => handleKey(key)} className="flex min-h-[52px] items-center justify-center rounded-xl bg-primary-600 text-white active:scale-95 disabled:opacity-40">
                      <ConfirmIcon />
                    </button>
                  );
                }
                return (
                  <button key={key} type="button" data-testid={`kiosk-keypad-${key}`} onClick={() => handleKey(key)} className="flex min-h-[52px] items-center justify-center rounded-xl bg-stone-100 text-xl font-bold text-stone-900 active:scale-95">
                    {key}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {!askPhone && (
          <button type="button" data-testid="kiosk-details-submit" disabled={!isValid} onClick={handleSubmit} className="mt-auto min-h-[56px] w-full rounded-2xl bg-primary-600 text-lg font-extrabold text-white shadow-widget transition-transform active:scale-95 disabled:opacity-40">
            Continue
          </button>
        )}

        {onSkip && (
          <button type="button" data-testid="kiosk-details-skip" onClick={onSkip} className={`min-h-[48px] w-full rounded-2xl text-base font-semibold text-stone-500 transition-colors hover:text-stone-800 ${askPhone ? 'mt-4' : 'mt-2'}`}>
            Skip for now
          </button>
        )}
        </div>
      </div>
    </div>
  );
}
