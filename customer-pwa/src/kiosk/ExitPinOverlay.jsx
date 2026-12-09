/**
 * ExitPinOverlay — staff-PIN pad to leave kiosk mode.
 *
 * Opened by KioskApp's hidden corner long-press (3s). The kiosk tablet is
 * unauthenticated, so the pin hash itself never reaches the client — this
 * posts the entered digits to the PUBLIC verify-exit-pin endpoint (Task 12,
 * `server/src/controllers/public.controller.js:verifyKioskExitPin`) and only
 * ever receives back a boolean verdict.
 *
 * Correct pin -> onExit(). Wrong pin (or a network error, fail-closed) ->
 * shake + clear the entry, overlay stays open. Cancel (X) -> onClose()
 * without verifying anything.
 */
import { useState } from 'react';
import { api } from '../api.js';

const PIN_LENGTH = 4;
const PAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'cancel', '0', 'backspace'];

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

function CloseIcon() {
  return (
    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
    </svg>
  );
}

export default function ExitPinOverlay({ restaurantId, onExit, onClose }) {
  const [pin, setPin] = useState('');
  const [shake, setShake] = useState(false);
  const [checking, setChecking] = useState(false);

  const verify = async (candidate) => {
    setChecking(true);
    try {
      const res = await api.post(`/public/restaurants/${restaurantId}/kiosk/verify-exit-pin`, {
        pin: candidate,
      });
      if (res?.data?.ok) {
        onExit();
        return;
      }
    } catch {
      // Fail closed: a network/rate-limit error is treated the same as a
      // wrong pin — never exit kiosk mode on an unverified request.
    }
    setPin('');
    setShake(true);
    setChecking(false);
  };

  const handleKey = (key) => {
    if (checking) return;
    if (key === 'cancel') {
      onClose();
      return;
    }
    if (key === 'backspace') {
      setShake(false);
      setPin((prev) => prev.slice(0, -1));
      return;
    }
    setShake(false);
    setPin((prev) => {
      if (prev.length >= PIN_LENGTH) return prev;
      const next = prev + key;
      if (next.length === PIN_LENGTH) verify(next);
      return next;
    });
  };

  return (
    <div
      data-testid="kiosk-exitpin-overlay"
      role="dialog"
      aria-label="Staff PIN to exit kiosk"
      className="fixed inset-0 z-[80] flex flex-col items-center justify-center bg-black/80 px-6"
    >
      <p className="text-sm font-semibold text-gray-200">Staff PIN to exit kiosk</p>

      <div
        data-testid="kiosk-exitpin-dots"
        onAnimationEnd={() => setShake(false)}
        className={`mt-4 flex gap-3 ${shake ? 'animate-shake' : ''}`}
      >
        {Array.from({ length: PIN_LENGTH }).map((_, i) => (
          <span
            key={i}
            data-testid={`kiosk-exitpin-dot-${i}`}
            className={`flex h-9 w-9 items-center justify-center rounded-lg border text-lg font-bold ${
              shake
                ? 'border-danger-500 text-danger-400'
                : i < pin.length
                  ? 'border-primary-400 bg-primary-500/20 text-primary-100'
                  : 'border-gray-600 text-gray-600'
            }`}
          >
            {i < pin.length ? '•' : ''}
          </span>
        ))}
      </div>

      {shake && (
        <p data-testid="kiosk-exitpin-error" role="alert" className="mt-2 text-xs font-semibold text-danger-400">
          Incorrect PIN
        </p>
      )}

      <div className="mt-6 grid grid-cols-3 gap-3">
        {PAD_KEYS.map((key) => {
          if (key === 'cancel') {
            return (
              <button
                key={key}
                type="button"
                data-testid="kiosk-exitpin-cancel"
                aria-label="Cancel"
                onClick={() => handleKey(key)}
                className="flex h-14 w-14 items-center justify-center rounded-xl bg-gray-800 text-gray-300 active:scale-95"
              >
                <CloseIcon />
              </button>
            );
          }
          if (key === 'backspace') {
            return (
              <button
                key={key}
                type="button"
                data-testid="kiosk-exitpin-backspace"
                aria-label="Backspace"
                onClick={() => handleKey(key)}
                className="flex h-14 w-14 items-center justify-center rounded-xl bg-gray-800 text-gray-300 active:scale-95"
              >
                <BackspaceIcon />
              </button>
            );
          }
          return (
            <button
              key={key}
              type="button"
              data-testid={`kiosk-exitpin-key-${key}`}
              onClick={() => handleKey(key)}
              className="flex h-14 w-14 items-center justify-center rounded-xl bg-gray-800 text-xl font-bold text-white active:scale-95"
            >
              {key}
            </button>
          );
        })}
      </div>
    </div>
  );
}
