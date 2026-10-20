// Punch acknowledgement for Flash and Super Flash POS (flags.flashTilesPunchAck).
//
// A successful punch used to be silent: the cart emptied and that was all, so a
// cashier in a rush could not tell "it went through" from "the cart got wiped".
// After a punch this shows "Order punched" with the token big enough to call out,
// and beeps once. It closes itself after 3 s or on a tap, so it never blocks the
// next order. Failures keep their own error path and never reach this.
import { useCallback, useEffect, useRef, useState } from 'react';
import { playTone } from '../../../services/notificationSounds.js';

const ACK_MS = 3000;

/** What the cashier calls out: the server's token, else the order number. */
export function punchAckToken(data) {
  // A new punch answers with the order; an add-items round with { order }.
  const order = data?.order ?? data;
  if (order?.tokenNumber != null) return String(order.tokenNumber);
  if (order?.orderNumber) return String(order.orderNumber);
  return '';
}

export function punchAckOn(restaurant) {
  return restaurant?.flags?.flashTilesPunchAck === true;
}

function PunchAckPopup({ token, onClose }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-6 pointer-events-none">
      <button
        type="button"
        role="status"
        aria-live="assertive"
        onClick={onClose}
        className="pointer-events-auto w-full max-w-xs rounded-3xl bg-emerald-600 px-6 py-6 text-center text-white shadow-2xl ring-4 ring-emerald-200 focus-visible:outline-none"
      >
        <span className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-white/20" aria-hidden="true">
          <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
        </span>
        <span className="block text-lg font-bold">Order punched</span>
        {token && (
          <>
            <span className="mt-3 block text-xs font-semibold uppercase tracking-widest text-emerald-100">Token</span>
            <span data-testid="punch-ack-token" className="block text-6xl font-black leading-none tabular-nums">{token}</span>
          </>
        )}
        <span className="mt-4 block text-xs text-emerald-100">Tap to close</span>
      </button>
    </div>
  );
}

/**
 * `notify(order)` after a successful punch; render `popup` anywhere on the page.
 * With `enabled` false both are inert, so the screen is unchanged at every store
 * without the switch.
 */
export function usePunchAck(enabled) {
  const [ack, setAck] = useState(null);
  const timer = useRef(null);

  const close = useCallback(() => {
    clearTimeout(timer.current);
    setAck(null);
  }, []);

  const notify = useCallback((order) => {
    if (!enabled) return;
    clearTimeout(timer.current);
    // A fresh object every time, so a second punch inside the window re-renders
    // even when it carries the same token (an add-round on an open token).
    setAck({ token: punchAckToken(order) });
    playTone('triple', { volume: 1 });
    timer.current = setTimeout(() => setAck(null), ACK_MS);
  }, [enabled]);

  useEffect(() => () => clearTimeout(timer.current), []);

  const popup = ack ? <PunchAckPopup token={ack.token} onClose={close} /> : null;
  return { popup, notify };
}
